const assert = require('node:assert/strict');
const test = require('node:test');
const status = require('../js/service-status.js');

const handlerModule = import('../supabase/functions/service-status-check/handler.ts');
const alertsModule = import('../supabase/functions/send-match-notifications/court-access-alerts.ts');
const recorderModule = import('../supabase/functions/court-availability/status.ts');
const receiptModule = import('../supabase/functions/receive-court-booking/handler.ts');

const at = value => Date.parse(value);

test('Berliner Kalendertage berücksichtigen die Zeitumstellung', () => {
  assert.equal(status.berlinTime('2026-12-17'), at('2026-12-16T23:00:00Z'));
  assert.equal(status.berlinTime('2026-07-01', 13), at('2026-07-01T11:00:00Z'));
  const days = status.dayList(at('2026-03-30T12:00:00Z'), 3);
  assert.deepEqual(days.map(day => day.date), ['2026-03-28', '2026-03-29', '2026-03-30']);
  assert.equal(days[1].end - days[1].start, 23 * 60 * 60 * 1000, 'der Tag der Umstellung hat 23 Stunden');
});

test('Tagesbalken und Verfügbarkeit folgen den Störungszeiträumen statt der Nutzung', () => {
  const now = at('2026-12-17T12:00:00Z');
  const service = {
    observedDays: ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'],
    incidents: [
      { start: '2026-12-15T09:00:00Z', end: '2026-12-15T09:30:00Z' },
      { start: '2026-12-16T20:00:00Z', end: '2026-12-16T23:30:00Z' },
      { start: '2026-12-17T11:00:00Z', end: null },
    ],
  };
  const days = status.serviceDays(service, now, 5);
  assert.deepEqual(days.map(day => day.state), ['none', 'ok', 'minor', 'major', 'major']);
  assert.equal(days[3].outageMs, 3 * 60 * 60 * 1000, 'nur der Anteil bis Mitternacht Berliner Zeit');
  assert.equal(days[4].outageMs, 90 * 60 * 1000, 'Rest der Vortagsstörung plus offene Störung bis jetzt');
  assert.deepEqual(days[4].periods, [
    { start: at('2026-12-16T23:00:00Z'), end: at('2026-12-16T23:30:00Z'), category: undefined, backup: false, ongoing: false },
    { start: at('2026-12-17T11:00:00Z'), end: now, category: undefined, backup: false, ongoing: true },
  ]);
  assert.equal(status.dayLabel(days[2]).endsWith('Störung 30 Min.'), true);
  assert.equal(status.dayLabel(days[0]).endsWith('keine Prüfung'), true);
  const percent = status.availabilityPercent(days);
  const observed = days.slice(1).reduce((sum, day) => sum + day.durationMs, 0);
  assert.equal(percent, 1 - (30 + 210 + 60) * 60000 / observed);
  assert.equal(status.availabilityPercent(status.serviceDays({}, now, 5)), null);
  assert.equal(status.formatPercent(null), '–');
  assert.equal(status.formatPercent(1), '100 %');
  assert.equal(status.formatPercent(0.99987), '99,9 %', 'abgerundet, damit eine Störung nie als 100 % erscheint');
});

test('Supabase-Verlauf erkennt ausgefallene Prüfläufe', () => {
  const now = at('2026-12-17T13:00:00Z');
  const runs = ['2026-12-15T06:00:05Z', '2026-12-15T10:00:04Z', '2026-12-15T14:00:03Z',
    '2026-12-16T06:00:02Z', '2026-12-16T14:00:01Z', '2026-12-17T06:00:00Z', '2026-12-17T10:00:03Z'];
  const days = status.supabaseDays(runs, now, 4);
  assert.deepEqual(days.map(day => day.state), ['none', 'ok', 'minor', 'ok']);
  assert.deepEqual(days.slice(1).map(day => [day.runs, day.expected]), [[3, 3], [2, 3], [2, 2]]);
  assert.equal(status.formatPercent(status.availabilityPercent(days)), '87,5 %');
  assert.equal(status.supabaseDays(runs.slice(0, -1), now, 1)[0].state, 'minor', 'der fehlende 11-Uhr-Lauf fällt auf');
  assert.deepEqual(status.supabaseDays([], now, 2).map(day => day.state), ['none', 'none']);
});

test('Gesamtzustand nennt gestörte Dienste und den Ausfall der Statusabfrage', () => {
  assert.deepEqual(status.summary([{ id: 'mail', state: 'operational' }, { id: 'outlook', state: 'not_configured' }], false),
    { state: 'ok', text: 'Alle Dienste laufen' });
  assert.equal(status.summary([{ id: 'court_access', state: 'outage' }], false).text, 'Störung: Hallencode');
  assert.equal(status.summary([], true).text, 'Supabase ist nicht erreichbar');
  assert.deepEqual(status.summary([{ id: 'court_access', state: 'outage' }, { id: 'court_availability', state: 'degraded' }], false),
    { state: 'minor', text: 'Störung: Hallencode · Betriebsbereit (Backup): Freie Plätze' });
});

test('Freie Plätze: gültiges Backup kennzeichnet nur die gestörte Live-Abfrage', () => {
  const now = at('2026-12-17T12:00:00Z');
  const outage = { id: 'court_availability', state: 'outage', category: 'playtomic_access_denied', incidents: [] };
  const backup = { fetchedAt: '2026-12-17T10:10:05Z', validUntil: '2026-12-17T12:40:00Z', days: {} };
  const [degraded] = status.withBackup([outage], backup, now);
  assert.equal(degraded.state, 'degraded');
  assert.equal(status.summary([degraded], false).state, 'degraded');
  assert.equal(degraded.backupFetchedAt, '2026-12-17T10:10:05.000Z');
  assert.equal(degraded.category, 'playtomic_access_denied');
  assert.equal(outage.state, 'outage', 'die Statusdaten selbst bleiben unverändert');
  assert.equal(status.withBackup([outage], { ...backup, validUntil: '2026-12-17T11:40:00Z' }, now)[0].state, 'outage', 'abgelaufen');
  assert.equal(status.withBackup([outage], null, now)[0].state, 'outage', 'keine Datei');
  assert.equal(status.withBackup([{ ...outage, state: 'operational' }], backup, now)[0].state, 'operational');
  assert.equal(status.withBackup([{ ...outage, id: 'court_access' }], backup, now)[0].state, 'outage');
  assert.equal(status.STATES.degraded, 'Betriebsbereit (Backup)');
  assert.match(status.BACKUP_URL, /^https:\/\/raw\.githubusercontent\.com\/LW-UX\/Padel-Liga\/lucky-star-backup\/lucky-star-backup\.json$/);
});

test('Freie Plätze: Backup-Zeit zählt als verfügbar, Ausfälle haben im Tagesverlauf Vorrang', () => {
  const now = at('2026-12-17T21:00:00Z');
  const service = { id: 'court_availability', state: 'outage', category: 'playtomic_access_denied',
    observedDays: ['2026-12-15', '2026-12-16', '2026-12-17'],
    incidents: [
      { start: '2026-12-15T08:00:00Z', end: '2026-12-15T08:30:00Z', category: 'playtomic_timeout' },
      { start: '2026-12-16T06:00:00Z', end: '2026-12-16T16:00:00Z', category: 'playtomic_access_denied' },
      { start: '2026-12-17T08:00:00Z', end: null, category: 'playtomic_access_denied' }] };
  const backup = { fetchedAt: '2026-12-17T20:10:00Z', validUntil: '2026-12-18T06:40:00Z', days: {},
    coverage: [{ start: '2026-12-16T06:10:00Z', end: '2026-12-16T16:00:00Z' }, { start: '2026-12-17T10:10:00Z', end: '2026-12-18T06:40:00Z' }] };
  const [entry] = status.withBackup([service], backup, now);
  assert.equal(entry.state, 'degraded');
  assert.deepEqual(entry.incidents.map(incident => [incident.start, incident.end]), [
    ['2026-12-15T08:00:00.000Z', '2026-12-15T08:30:00.000Z'],
    ['2026-12-16T06:00:00.000Z', '2026-12-16T06:10:00.000Z'],
    ['2026-12-17T08:00:00.000Z', '2026-12-17T10:10:00.000Z']], 'nur Zeit ohne gültiges Backup zählt als Ausfall');
  assert.deepEqual(entry.degradedIncidents.map(incident => [incident.start, incident.end]), [
    ['2026-12-16T06:10:00.000Z', '2026-12-16T16:00:00.000Z'],
    ['2026-12-17T10:10:00.000Z', '2026-12-17T21:00:00.000Z']]);
  const days = status.serviceDays(entry, now, 3);
  assert.deepEqual(days.map(day => day.state), ['minor', 'minor', 'major']);
  assert.deepEqual(days[1].periods.map(period => [period.backup, period.category]), [
    [false, 'playtomic_access_denied'], [true, 'backup_active'],
  ]);
  assert.equal(status.dayLabel(days[1]).endsWith('Störung 10 Min., Backup 9 Std. 50 Min.'), true);
  const observed = days.reduce((sum, day) => sum + day.durationMs, 0);
  assert.equal(status.availabilityPercent(days), 1 - (30 + 10 + 130) * 60000 / observed, 'nur Ausfallzeit senkt die Verfügbarkeit');

  const recovered = status.withBackup([{ ...service, state: 'operational',
    incidents: [{ start: '2026-12-16T06:10:00Z', end: '2026-12-16T16:00:00Z' }] }], { ...backup, validUntil: '2026-12-17T16:40:00Z' }, now)[0];
  assert.equal(recovered.state, 'operational');
  assert.equal(recovered.degradedIncidents.length, 1, 'abgelaufene Datei liefert weiter die Backup-Zeiten');
  assert.deepEqual(status.serviceDays(recovered, now, 3).map(day => day.state), ['ok', 'degraded', 'ok']);
  const legacy = status.withBackup([service], { fetchedAt: '2026-12-17T20:10:00Z', validUntil: '2026-12-18T06:40:00Z', days: {} }, now)[0];
  assert.deepEqual(legacy.degradedIncidents.map(incident => incident.start), ['2026-12-17T20:10:00.000Z'], 'Datei ohne Zeiträume');
});

function fakeDeps(overrides = {}) {
  const calls = [];
  const deps = {
    authorized: header => header === 'Bearer service',
    recordRun: async () => { calls.push(['run']); },
    checkWebsite: async () => null,
    recordWebsite: async (startedAt, reason) => { calls.push(['website', reason]); },
    wait: async milliseconds => { calls.push(['wait', milliseconds]); },
    checkAvailability: async () => null,
    recordAvailability: async (startedAt, reason) => { calls.push(['availability', reason]); },
    hallSubject: async () => ({ providerId: 'booking', startsAt: '2026-12-17T17:00:00Z' }),
    hallCookie: async () => 'pt_auth_access_token=a',
    readCode: async () => '1234#',
    recordHall: async (startedAt, reason) => { calls.push(['hall', reason]); },
    checkOutlook: async () => 'not_configured',
    recordOutlook: async (startedAt, value) => { calls.push(['outlook', value]); },
    checkMail: async () => { calls.push(['mail']); },
    claimAlerts: async () => { calls.push(['claim']); return []; },
    completeAlert: async (alert, token, success) => { calls.push(['complete', alert.user_id, success]); },
    sendMail: async () => true,
    renderAlert: alert => ({ subject: alert.service + ':' + alert.reason, html: '', text: '' }),
    now: () => at('2026-12-17T12:00:00Z'),
    claimToken: () => 'token',
    ...overrides,
  };
  return { deps, calls };
}
const post = (authorization = 'Bearer service') => new Request('https://example.test', { method: 'POST', headers: { authorization } });

test('Feste Prüfung: nur mit Service-Schlüssel, Hallencode wird verworfen, Mail direkt verschickt', async () => {
  const { createStatusCheck } = await handlerModule;
  let { deps, calls } = fakeDeps();
  assert.equal((await createStatusCheck(deps)(post('Bearer anon'))).status, 401);
  assert.equal(calls.length, 0);

  const response = await createStatusCheck(deps)(post());
  const body = await response.json();
  assert.deepEqual(body, { run: 'recorded', website: 'operational', availability: 'operational', hallCode: 'operational',
    outlook: 'not_configured', mail: 'checked', alerts: { claimed: 0, sent: 0, failed: 0 } });
  assert.equal(JSON.stringify(body).includes('1234'), false);
  assert.deepEqual(calls.filter(call => call[0] === 'hall'), [['hall', null]]);

  ({ deps, calls } = fakeDeps({
    checkAvailability: async () => { throw new Error('private'); },
    claimAlerts: async () => { calls.push(['claim']); return [
      { service: 'mail', incident_id: 1, user_id: 'a', recipient_email: 'a@x', reason: 'dispatch_stalled', idempotency_key: 'k' },
      { service: 'website', incident_id: 1, user_id: 'b', recipient_email: 'b@x', reason: 'http_error', idempotency_key: 'l' }]; },
    sendMail: async (alert, mail) => {
      calls.push(['send', mail.subject]);
      if (alert.user_id === 'b') throw new Error('provider body');
      return true;
    },
    recordOutlook: async () => { throw new Error('rpc'); },
  }));
  const failing = await (await createStatusCheck(deps)(post())).json();
  assert.equal(failing.availability, 'outage');
  assert.deepEqual(calls.find(call => call[0] === 'availability'), ['availability', 'availability_unavailable']);
  assert.equal(failing.outlook, 'unavailable', 'ein Fehler bei einem Dienst bricht die übrigen Prüfungen nicht ab');
  assert.deepEqual(failing.alerts, { claimed: 2, sent: 1, failed: 1 });
  assert.deepEqual(calls.filter(call => call[0] === 'send'), [['send', 'mail:dispatch_stalled'], ['send', 'website:http_error']]);
  assert.deepEqual(calls.filter(call => call[0] === 'complete'), [['complete', 'a', true], ['complete', 'b', false]]);
  const claimIndex = calls.findIndex(call => call[0] === 'claim');
  for (const step of ['availability', 'mail', 'website']) {
    assert.ok(claimIndex > calls.findIndex(call => call[0] === step), `Warnmails erst nach ${step}`);
  }
});

test('Website-Prüfung: ein einzelner Aussetzer zählt nicht, zwei Fehlversuche sind eine Störung', async () => {
  const { runWebsiteCheck, websiteFailureReason, WEBSITE_RETRY_DELAY } = await handlerModule;
  let attempts = ['unreachable', null];
  let { deps, calls } = fakeDeps({ checkWebsite: async () => attempts.shift() });
  assert.equal(await runWebsiteCheck(deps), 'operational');
  assert.deepEqual(calls, [['wait', WEBSITE_RETRY_DELAY], ['website', null]]);
  assert.equal(WEBSITE_RETRY_DELAY, 30_000);

  attempts = ['http_error', 'invalid_content'];
  ({ deps, calls } = fakeDeps({ checkWebsite: async () => attempts.shift() }));
  assert.equal(await runWebsiteCheck(deps), 'outage');
  assert.deepEqual(calls, [['wait', WEBSITE_RETRY_DELAY], ['website', 'invalid_content']], 'der zweite Versuch bestimmt die Kategorie');

  ({ deps, calls } = fakeDeps({ checkWebsite: async () => { throw new Error('dns'); } }));
  assert.equal(await runWebsiteCheck(deps), 'outage');
  assert.deepEqual(calls.at(-1), ['website', 'unreachable']);

  ({ deps, calls } = fakeDeps());
  await runWebsiteCheck(deps);
  assert.deepEqual(calls, [['website', null]], 'ohne Fehler kein zweiter Versuch');

  assert.equal(websiteFailureReason(200, '<title>PadelLiga</title>'), null);
  assert.equal(websiteFailureReason(404, ''), 'http_error');
  assert.equal(websiteFailureReason(503, 'PadelLiga'), 'http_error');
  assert.equal(websiteFailureReason(200, '<title>Site not found</title>'), 'invalid_content');
});

test('Hallencode-Prüfung: ohne Buchung keine Prüfung, fehlender Code nur am Spieltag eine Störung', async () => {
  const { runHallCheck, hallFailureReason } = await handlerModule;
  let { deps, calls } = fakeDeps({ hallSubject: async () => null });
  assert.equal(await runHallCheck(deps), 'not_checked');
  assert.equal(calls.length, 0);

  const missing = async () => { throw Object.assign(new Error('x'), { reason: 'code_unavailable' }); };
  ({ deps, calls } = fakeDeps({ readCode: missing, hallSubject: async () => ({ providerId: 'b', startsAt: '2026-12-19T17:00:00Z' }) }));
  assert.equal(await runHallCheck(deps), 'not_checked');
  assert.equal(calls.length, 0);
  ({ deps, calls } = fakeDeps({ readCode: missing }));
  assert.equal(await runHallCheck(deps), 'outage');
  assert.deepEqual(calls, [['hall', 'code_unavailable']]);

  ({ deps, calls } = fakeDeps({ hallCookie: async () => undefined }));
  await runHallCheck(deps);
  assert.deepEqual(calls, [['hall', 'configuration']]);
  ({ deps, calls } = fakeDeps({ readCode: async () => { throw Object.assign(new Error('x'), { reason: 'login_required' }); },
    hallSubject: async () => ({ providerId: 'b', startsAt: '2026-12-20T17:00:00Z' }) }));
  await runHallCheck(deps);
  assert.deepEqual(calls, [['hall', 'login_required']], 'Anmeldefehler zählen auch vor dem Spieltag');
  ({ deps, calls } = fakeDeps({ readCode: missing,
    hallSubject: async () => ({ providerId: 'b', startsAt: '2026-12-20T17:00:00Z', hall: false }) }));
  assert.equal(await runHallCheck(deps), 'operational');
  assert.deepEqual(calls, [['hall', null]], 'Außenplatz: geladene Buchungsseite ohne Code bestätigt die Anmeldung');
  ({ deps, calls } = fakeDeps({ readCode: async () => { throw Object.assign(new Error('x'), { reason: 'login_required' }); },
    hallSubject: async () => ({ providerId: 'b', startsAt: '2026-12-20T17:00:00Z', hall: false }) }));
  assert.equal(await runHallCheck(deps), 'outage');
  assert.deepEqual(calls, [['hall', 'login_required']], 'Außenplatz: Anmeldefehler bleiben eine Störung');
  assert.equal(hallFailureReason(new Error('socket')), 'unavailable');
  assert.equal(hallFailureReason({ reason: 'invalid_request' }), 'configuration');
});

test('Warnmails für freie Plätze und Mailversand verlinken die Statusseite ohne private Angaben', async () => {
  const { renderCourtAvailabilityAlert, renderMailAlert, renderWebsiteAlert, countMailResults } = await alertsModule;
  const website = renderWebsiteAlert('http_error', 'https://padelliga.envidual.com/');
  assert.equal(website.subject, 'PadelLiga: Website prüfen');
  assert.match(website.text, /GitHub Pages/);
  assert.match(website.html, /href="https:\/\/padelliga\.envidual\.com\/"/, 'die Website-Warnung verlinkt die Startseite');
  assert.doesNotMatch(website.html, /status\//);
  const availability = renderCourtAvailabilityAlert('playtomic_rate_limited', 'https://padelliga.envidual.com');
  assert.equal(availability.subject, 'PadelLiga: Abfrage der freien Plätze prüfen');
  assert.match(availability.text, /begrenzt gerade/);
  assert.match(availability.html, /https:\/\/padelliga\.envidual\.com\/status\//);
  const stalled = renderMailAlert('dispatch_stalled', 'https://padelliga.envidual.com/');
  assert.match(stalled.text, /Seit mehr als 15 Minuten/);
  assert.match(renderMailAlert('send_failed', 'https://padelliga.envidual.com/').text, /keine einzige Mail angenommen/);
  assert.deepEqual(countMailResults({ sent: 2, failed: 1 }, { unavailable: true }, { claimed: 1, sent: 1, failed: 0 }, null),
    { sent: 3, failed: 1 });
});

test('Platzabfrage schreibt ihren Zustand gedrosselt und ohne Einfluss auf die Antwort', async () => {
  const { createAvailabilityStatusRecorder } = await recorderModule;
  let clock = 0;
  const written = [];
  let fail = false;
  const record = createAvailabilityStatusRecorder(async (startedAt, reason) => {
    if (fail) throw new Error('db');
    written.push(reason);
  }, () => clock);
  assert.equal(await record('t', null), true);
  clock = 30_000;
  assert.equal(await record('t', null), false, 'gleicher Zustand innerhalb einer Minute');
  assert.equal(await record('t', 'playtomic_timeout'), true, 'ein Zustandswechsel wird sofort geschrieben');
  clock = 95_000;
  assert.equal(await record('t', 'playtomic_timeout'), true);
  fail = true;
  assert.equal(await record('t', null), false);
  fail = false;
  assert.equal(await record('t', null), true, 'nach einem fehlgeschlagenen Schreiben wird es erneut versucht');
  assert.deepEqual(written, [null, 'playtomic_timeout', 'playtomic_timeout', null]);
});

test('Buchungseingang zählt nur signaturgeprüfte Verarbeitungen', async () => {
  const { withReceiptStatus } = await receiptModule;
  const recorded = [];
  for (const [statusCode, expected] of [[200, [true]], [503, [false]], [400, []], [405, []]]) {
    recorded.length = 0;
    const handler = withReceiptStatus(async () => new Response('{}', { status: statusCode }), async ok => { recorded.push(ok); });
    assert.equal((await handler(new Request('https://example.test'))).status, statusCode);
    assert.deepEqual(recorded, expected, `HTTP ${statusCode}`);
  }
  const broken = withReceiptStatus(async () => new Response('{}', { status: 200 }), async () => { throw new Error('db'); });
  assert.equal((await broken(new Request('https://example.test'))).status, 200, 'ein Statusfehler ändert die Webhook-Antwort nicht');
});
