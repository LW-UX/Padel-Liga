const test = require('node:test');
const assert = require('node:assert/strict');
const modulePromise = import('../supabase/functions/receive-court-booking/handler.ts');
const recipient = 'buchungen@kiroimyon.resend.app';
const id = '00000000-0000-0000-0000-000000000001';
const text = 'Reservierungsdaten\nName Testgruppe\nDatum 06.10.26\nZeit 12:30-13:30\nClub Lucky Star Padel @ Das Anders , Indoor H2\nInfos über die Bezahlung';
const mail = () => ({ from: { address: 'no-reply@playtomic.io' }, date: '2026-10-01T08:55:40Z',
  subject: 'Playtomic - Buchungsbestätigung / Ticket', text, attachments: [] });

async function setup(overrides = {}) {
  const { createBookingWebhook } = await modulePromise;
  const writes = [], manualWrites = [], invitationWrites = [], requests = [];
  const received = { to: [recipient], from: 'Forwarder <booker@example.com>',
    authentication: { dmarc: 'pass' }, raw: { download_url: 'https://download.example.com/mail' } };
  const config = { apiKey: 'test-key', signingSecret: 'test-secret', recipient, forwarders: ['booker@example.com'] };
  const deps = {
    verify: body => JSON.parse(body),
    parseMime: async () => mail(),
    record: async params => { writes.push(params); return { status: 'active' }; },
    recordManualConfirmation: async params => { manualWrites.push(params); return { status: 'active' }; },
    recordInvitation: async params => { invitationWrites.push(params); return { status: 'active' }; },
    fetch: async (url, options) => {
      requests.push({ url, options });
      return new Response(url.startsWith('https://api.resend.com/') ? JSON.stringify(received) : 'raw mail');
    },
    ...overrides.deps,
  };
  const handler = createBookingWebhook({ ...config, ...overrides.config }, deps);
  const send = async (event = { type: 'email.received', data: { email_id: id } }) => {
    const response = await handler(new Request('https://project.example.com/webhook', {
      method: 'POST', body: JSON.stringify(event), headers: { 'svix-id': 'test-event' },
    }));
    return { status: response.status, body: await response.json() };
  };
  return { handler, send, writes, manualWrites, invitationWrites, requests, received };
}

test('signierter Eingang lädt Mail und schreibt ausschließlich normalisierte RPC-Werte', async () => {
  const ctx = await setup();
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.deepEqual(ctx.writes, [{ p_provider_booking_id: null, p_court_resource_id: null,
    p_court_name: 'Indoor H2', p_organizer: 'Testgruppe', p_starts_at: '2026-10-06T10:30:00.000Z',
    p_ends_at: '2026-10-06T11:30:00.000Z', p_cancelled: false, p_source_occurred_at: '2026-10-01T08:55:40.000Z',
    p_source_precision_seconds: 1, p_forwarder_email: 'booker@example.com', p_match_number: null, p_season_hint: null }]);
  assert.equal(ctx.requests[0].options.headers.Authorization, 'Bearer test-key');
  assert.equal(ctx.requests[1].options.headers, undefined, 'kein API-Key am Download');
});

test('fehlende Konfiguration und falsche Signatur lesen und schreiben nichts', async () => {
  for (const options of [{ config: { signingSecret: '' } }, { config: { recipient: '' } },
    { deps: { verify: () => { throw new Error('invalid signature'); } } }]) {
    const ctx = await setup(options);
    assert.ok((await ctx.send()).status >= 400);
    assert.equal(ctx.requests.length, 0);
    assert.equal(ctx.writes.length, 0);
  }
});

test('fremder Empfänger, fehlender Absender und fehlende DMARC-Bestätigung ändern nichts', async () => {
  for (const change of [received => { received.to = ['other@example.com']; },
    received => { received.from = ''; },
    received => { received.authentication.dmarc = 'fail'; }, received => { delete received.authentication; }]) {
    const ctx = await setup(); change(ctx.received);
    assert.notEqual((await ctx.send()).body.status, 'processed');
    assert.equal(ctx.requests.length, 1, 'kein Rohmailabruf für fremden Eingang');
    assert.equal(ctx.writes.length, 0);
  }
});

test('andere Events und ungültige Mail-IDs werden nicht abgerufen', async () => {
  const ctx = await setup();
  assert.equal((await ctx.send({ type: 'email.sent' })).body.status, 'ignored');
  assert.equal((await ctx.send({ type: 'email.received', data: { email_id: '../keys' } })).status, 400);
  assert.equal(ctx.requests.length, 0);
});

test('Umleitung übernimmt Originalabsender, Empfänger und sekundengenauen Zeitpunkt', async () => {
  const ctx = await setup({ config: { forwarders: ['no-reply@playtomic.io'], originalRecipients: ['booker@example.com'] },
    deps: { parseMime: async () => ({ ...mail(), to: [{ name: 'Test', address: 'Booker@example.com' }] }) } });
  ctx.received.from = 'Playtomic <no-reply@playtomic.io>';
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.equal(ctx.writes[0].p_source_occurred_at, '2026-10-01T08:55:40.000Z');
  assert.equal(ctx.writes[0].p_source_precision_seconds, 1);
});

test('Umleitung nimmt keine Buchung für fremde Empfänger oder direkt an Resend an', async () => {
  for (const recipients of [undefined, [{ address: 'other@example.com' }], [{ address: recipient }]]) {
    const ctx = await setup({ config: { forwarders: ['no-reply@playtomic.io'], originalRecipients: ['booker@example.com'] },
      deps: { parseMime: async () => ({ ...mail(), to: recipients }) } });
    ctx.received.from = 'no-reply@playtomic.io';
    assert.equal((await ctx.send()).body.reason, 'original_recipient');
    assert.equal(ctx.writes.length, 0);
  }
});

const assignmentAlias = { mailbox: 'bookings@gmail.com', account: 'admin@example.com' };

test('Gmail-Umleitungen importieren Bestätigung und Stornierung mit Originalzeit und ohne Partieanweisung', async () => {
  const cancellation = [
    'Buchung storniert',
    'Testgruppe hat ein Match von Padel abgebrochen',
    '*********',
    '',
    'Die Reservierung wurde vom Veranstalter abgesagt und ist nicht mehr verfügbar.',
    '',
    'Sport Padel',
    'Datum und Uhrzeit 06.10.26, 12:30',
    'Ort Lucky Star Padel @ Das Anders',
    'Court  Indoor H2 - aktuell ungeheizt',
    'Dauer 60 Minuten',
  ].join('\n');
  for (const cancelled of [false, true]) {
    const date = cancelled ? '2026-10-05T09:21:00.000Z' : '2026-10-01T08:55:40.000Z';
    const ctx = await setup({ config: { forwarders: ['no-reply@playtomic.io'], assignmentAlias },
      deps: { parseMime: async () => ({ ...mail(), date, to: [{ address: assignmentAlias.mailbox }],
        ...(cancelled ? { subject: 'Buchung storniert', text: cancellation } : { text: `${text}\nPartie 99` }) }) } });
    ctx.received.from = 'Playtomic <no-reply@playtomic.io>';
    ctx.received.to = [assignmentAlias.mailbox];
    ctx.received.received_for = [recipient];
    assert.equal((await ctx.send()).body.status, 'processed');
    assert.equal(ctx.writes[0].p_cancelled, cancelled);
    assert.equal(ctx.writes[0].p_source_occurred_at, date);
    assert.equal(ctx.writes[0].p_court_name, cancelled ? 'Indoor H2 - aktuell ungeheizt' : 'Indoor H2');
    assert.equal(ctx.writes[0].p_forwarder_email, null);
    assert.equal(ctx.writes[0].p_match_number, null);
  }
});

test('manuelle Gmail-Weiterleitung übergibt die äußere Partieanweisung für das zugeordnete Konto', async () => {
  for (const header of [
    '---------- Forwarded message ---------\nFrom: Playtomic <no-reply@playtomic.io>\nDate: Thu, Oct 1, 2026 at 10:56 AM\nSubject: Playtomic - Buchungsbestätigung / Ticket\nTo: <bookings@gmail.com>',
    '---------- Weitergeleitete Nachricht ---------\nVon: Playtomic <no-reply@playtomic.io>\nDatum: Do., 1. Okt. 2026 um 10:56 Uhr\nBetreff: Playtomic - Buchungsbestätigung / Ticket\nAn: <bookings@gmail.com>',
  ]) {
    const forwarded = { ...mail(), from: { address: assignmentAlias.mailbox }, subject: 'Fwd: Playtomic',
      text: `Partie 12 | Winter 2026\n\n${header}\n\n${text}\nPartie 99` };
    const ctx = await setup({ config: { assignmentAlias }, deps: { parseMime: async () => forwarded } });
    ctx.received.from = assignmentAlias.mailbox;
    assert.equal((await ctx.send()).body.status, 'processed');
    assert.equal(ctx.writes[0].p_forwarder_email, assignmentAlias.account);
    assert.equal(ctx.writes[0].p_source_occurred_at, '2026-10-01T08:56:00.000Z');
    assert.equal(ctx.writes[0].p_source_precision_seconds, 60);
    assert.equal(ctx.writes[0].p_match_number, 12);
    assert.equal(ctx.writes[0].p_season_hint, 'Winter 2026');
    ctx.received.authentication.dmarc = 'fail';
    assert.equal((await ctx.send()).body.reason, 'sender_authentication');
    ctx.received.authentication.dmarc = 'pass';
    forwarded.from.address = 'other@gmail.com';
    assert.equal((await ctx.send()).body.reason, 'sender_authentication');
    ctx.received.from = 'other@gmail.com';
    assert.equal((await ctx.send()).body.status, 'processed');
    assert.equal(ctx.writes.length, 1);
    assert.equal(ctx.manualWrites.length, 1);
  }
});

test('Umleitung verlangt weiter DMARC und lehnt normale Weiterleitung im Umleitungsmodus ab', async () => {
  const ctx = await setup({ config: { forwarders: ['no-reply@playtomic.io'], originalRecipients: ['booker@example.com'] },
    deps: { parseMime: async () => ({ ...mail(), to: [{ address: 'booker@example.com' }] }) } });
  assert.equal((await ctx.send()).body.reason, 'sender_authentication');
  ctx.received.from = 'no-reply@playtomic.io';
  ctx.received.authentication.dmarc = 'fail';
  assert.equal((await ctx.send()).body.reason, 'sender_authentication');
  assert.equal(ctx.writes.length, 0);
});

test('Originalmail als Anlage liefert ursprüngliches Datum statt Weiterleitungszeit', async () => {
  let parses = 0;
  const ctx = await setup({ deps: { parseMime: async () => ++parses === 1 ? {
    ...mail(), from: { address: 'booker@example.com' }, date: '2026-11-06T00:00:00Z',
    attachments: [{ filename: 'original.eml', mimeType: 'message/rfc822', content: 'original' }],
  } : mail() } });
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.equal(ctx.writes[0].p_source_occurred_at, '2026-10-01T08:55:40.000Z');
  assert.equal(parses, 2);
});

test('Inline-Weiterleitung ohne verlässliche Originalzeit wird zur Prüfung zurückgestellt', async () => {
  const ctx = await setup({ deps: { parseMime: async () => ({ ...mail(), from: { address: 'booker@example.com' } }) } });
  assert.equal((await ctx.send()).body.status, 'needs_review');
  assert.equal(ctx.writes.length, 0);
});

test('deutscher Outlook-Weiterleitungskopf liefert Originaldatum und minütliche Genauigkeit', async () => {
  const forwarded = { ...mail(), from: { address: 'booker@example.com' }, subject: 'WG: Padel',
    date: '2026-11-06T00:00:00Z', text: `Testsignatur\nVon: Playtomic <no-reply@playtomic.io>\nDatum: Donnerstag, 1. Oktober 2026 um 10:56\nAn: Test <booker@example.com>\nBetreff: Playtomic - Buchungsbestätigung / Ticket\n\n${text}` };
  const ctx = await setup({ deps: { parseMime: async () => forwarded } });
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.equal(ctx.writes[0].p_source_occurred_at, '2026-10-01T08:56:00.000Z');
  assert.equal(ctx.writes[0].p_source_precision_seconds, 60);
});

test('weitergeleitete Match-Einladung nutzt den Einladungsimport mit Trainingsvorrang und Partiezuordnung', async () => {
  const invitation = 'Testperson hat dich für ein Spiel von Padel angemeldet\n\nSport Padel\nDatum und Uhrzeit 23.12.26, 13:00\nOrt Lucky Star Padel @ Das Anders\nCourt Indoor H2 - aktuell ungeheizt\nDauer 60 Minuten';
  const forwarded = { ...mail(), from: { address: 'booker@example.com' }, subject: 'WG: Match-Einladung',
    date: '2026-12-17T16:44:00Z', text: `Testsignatur\nVon: Playtomic <no-reply@playtomic.io>\nDatum: Donnerstag, 17. Dezember 2026 um 17:41\nAn: Test <booker@example.com>\nBetreff: Match-Einladung\n\n${invitation}` };
  const ctx = await setup({ deps: { parseMime: async () => forwarded } });
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.equal(ctx.writes.length, 0);
  assert.deepEqual(ctx.invitationWrites, [{ p_court_name: 'Indoor H2 - aktuell ungeheizt', p_organizer: 'Testperson',
    p_starts_at: '2026-12-23T12:00:00.000Z', p_ends_at: '2026-12-23T13:00:00.000Z',
    p_source_occurred_at: '2026-12-17T16:41:00.000Z', p_source_precision_seconds: 60,
    p_forwarder_email: 'booker@example.com', p_match_number: null, p_season_hint: null }]);

  const instructed = await setup({ deps: { parseMime: async () => ({ ...forwarded, text: `Partie 12 | Winter 2026\n\n${forwarded.text}` }) } });
  assert.equal((await instructed.send()).body.status, 'processed');
  assert.equal(instructed.invitationWrites[0].p_match_number, 12);

  const anonymous = await setup({ config: { forwarders: [] }, deps: { parseMime: async () => forwarded,
    hasRegisteredEmail: async () => false } });
  assert.equal((await anonymous.send()).body.status, 'processed');
  assert.equal(anonymous.invitationWrites.length, 0, 'private Absender behalten den manuellen Eingang');
  assert.equal(anonymous.manualWrites.length, 1);
});

test('Gmail-Weiterleitung mit identischem eingebettetem und angehängtem Kalender liefert die Buchungsnummer', async () => {
  const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:00000000-0000-0000-0000-0000000000aa@playtomic.io\r\nDTSTART:20261006T103000Z\r\nDTEND:20261006T113000Z\r\nDTSTAMP:20261001T085540Z\r\nLOCATION:Lucky Star Padel @ Das Anders\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
  const withCalendars = attachments => async () => ({ ...mail(), attachments });
  const ctx = await setup({ deps: { parseMime: withCalendars([{ mimeType: 'text/calendar', content: ics },
    { filename: 'calendar.ics', mimeType: 'application/ics', content: new TextEncoder().encode(ics) }]) } });
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.equal(ctx.writes[0].p_provider_booking_id, '00000000-0000-0000-0000-0000000000aa');

  const differing = await setup({ deps: { parseMime: withCalendars([{ mimeType: 'text/calendar', content: ics },
    { filename: 'calendar.ics', mimeType: 'application/ics', content: ics.replace('0000000000aa', '0000000000bb') }]) } });
  assert.deepEqual((await differing.send()).body, { status: 'needs_review', reason: 'multiple_calendars' });
  assert.equal(differing.writes.length, 0);
});

test('Gmail-Weiterleitungskopf ohne Komma und ohne „Uhr“ liefert die Originalzeit', async () => {
  const forwarded = { ...mail(), from: { address: 'booker@example.com' }, subject: 'Fwd: Playtomic - Buchungsbestätigung / Ticket',
    date: '2026-12-17T17:19:00Z', text: `------- Weitergeleitete Nachricht ------\nVon: Playtomic <no-reply@playtomic.io>\nDatum: Do. 17. Dez. 2026 um 17:41\nBetreff: Playtomic - Buchungsbestätigung / Ticket\nAn: <booker@example.com>\n\n\n[image: Playtomic]\nBuchungsbestätigung / Ticket ${text}` };
  const ctx = await setup({ deps: { parseMime: async () => forwarded } });
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.equal(ctx.writes[0].p_source_occurred_at, '2026-12-17T16:41:00.000Z');
  assert.equal(ctx.writes[0].p_source_precision_seconds, 60);
  for (const date of ['Fr. 17. Dez. 2026 um 17:41', 'Do 17. Dez. 2026 um 17:41 Uhr extra']) {
    const wrong = await setup({ deps: { parseMime: async () => ({ ...forwarded, text: forwarded.text.replace('Do. 17. Dez. 2026 um 17:41', date) }) } });
    assert.equal((await wrong.send()).body.status, 'needs_review');
  }
});

test('Outlook-Weiterleitung mit englischer Datumsreihenfolge und Partie 5 wird importiert', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-20T07:55:00Z') });
  const forwarded = { ...mail(), from: { address: 'booker@example.com' },
    subject: 'Fw: Playtomic - Buchungsbestätigung / Ticket', date: '2026-11-20T07:55:00Z',
    text: `Partie 5\n\nVon: Playtomic <no-reply@playtomic.io>\nGesendet: Freitag, November 20, 2026 8:48 AM\nAn: Test <booker@example.com>\nBetreff: Playtomic - Buchungsbestätigung / Ticket\n\n${text.replace('06.10.26', '26.11.26')}`,
    attachments: [{ filename: 'calendar.ics', mimeType: 'text/calendar', content: [
      'BEGIN:VEVENT', `UID:${id}@playtomic.io`, 'DTSTART:20261126T113000Z',
      'DTEND:20261126T123000Z', 'DTSTAMP:20261120T074800Z',
      'LOCATION:Lucky Star Padel @ Das Anders', 'END:VEVENT',
    ].join('\n') }] };
  const ctx = await setup({ deps: { parseMime: async () => forwarded } });
  const response = await ctx.send();
  assert.deepEqual(response.body, { status: 'processed', result: { status: 'active' } });
  assert.equal(ctx.writes[0].p_match_number, 5);
  assert.equal(ctx.writes[0].p_season_hint, null);
  assert.equal(ctx.writes[0].p_provider_booking_id, id);
  assert.equal(ctx.writes[0].p_source_occurred_at, '2026-11-20T07:48:00.000Z');
  assert.equal(ctx.writes[0].p_source_precision_seconds, 60);
});

test('englischer Outlook-Kopf liefert Originalzeit und trennt zitierte Partieangaben ab', async () => {
  const forwarded = { ...mail(), from: { address: 'booker@example.com' },
    subject: 'Fw: Playtomic - Buchungsbestätigung / Ticket',
    text: `Partie 5\n\nFrom: Playtomic <no-reply@playtomic.io>\nSent: Thursday, October 1, 2026 10:56 AM\nTo: Test <booker@example.com>\nSubject: Playtomic - Buchungsbestätigung / Ticket\n\n${text}\nPartie 99` };
  const ctx = await setup({ deps: { parseMime: async () => forwarded } });
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.equal(ctx.writes[0].p_match_number, 5);
  assert.equal(ctx.writes[0].p_source_occurred_at, '2026-10-01T08:56:00.000Z');
});

test('äußerer Betreff oder eigene Zeile ordnet eine erneut weitergeleitete Buchung eindeutig zu', async () => {
  const { readMatchAssignmentReference } = await modulePromise;
  assert.deepEqual(readMatchAssignmentReference('WG: Playtomic · Partie 12 | Winter 2026', ''), {
    matchNumber: 12, seasonHint: 'Winter 2026'
  });
  assert.deepEqual(readMatchAssignmentReference('WG: Playtomic', `Partie Nr. 7 | 2026-winter\n\nVon: Playtomic <no-reply@playtomic.io>\nPartie 99`), {
    matchNumber: 7, seasonHint: '2026-winter'
  });
  assert.deepEqual(readMatchAssignmentReference('Partie 7', 'Partie 7 | Winter 2026'), {
    matchNumber: 7, seasonHint: 'Winter 2026'
  });

  const forwarded = { ...mail(), from: { address: 'booker@example.com' },
    subject: 'WG: Playtomic - Buchungsbestätigung · Partie 12 | Winter 2026',
    text: `Von: Playtomic <no-reply@playtomic.io>\nDatum: Donnerstag, 1. Oktober 2026 um 10:56\nAn: Test <booker@example.com>\nBetreff: Playtomic - Buchungsbestätigung / Ticket\n\n${text}` };
  const syncs = [];
  const ctx = await setup({ deps: {
    parseMime: async () => forwarded,
    record: async params => {
      ctx.writes.push(params);
      return { bookingId: 4, status: 'active', assignment: 'assigned', matchId: 'winter-2026-partie-12',
        actorUserId: '00000000-0000-0000-0000-000000000012' };
    },
    syncRacket: async (...args) => { syncs.push(args); return { state: 'booked' }; },
  } });
  const response = await ctx.send();
  assert.equal(ctx.writes[0].p_forwarder_email, 'booker@example.com');
  assert.equal(ctx.writes[0].p_match_number, 12);
  assert.equal(ctx.writes[0].p_season_hint, 'Winter 2026');
  assert.deepEqual(syncs, [['winter-2026-partie-12', '00000000-0000-0000-0000-000000000012']]);
  assert.equal(response.body.result.actorUserId, undefined, 'interne Konto-ID verlässt den Webhook nicht');
  assert.equal(response.body.racket.state, 'booked');
});

test('widersprüchliche Partienummern importieren nur die Buchung und lösen keine Zuordnung aus', async () => {
  const forwarded = { ...mail(), from: { address: 'booker@example.com' }, subject: 'Partie 12 | Winter 2026',
    text: `Partie 13 | Winter 2026\nVon: Playtomic <no-reply@playtomic.io>\nDatum: Donnerstag, 1. Oktober 2026 um 10:56\nAn: Test <booker@example.com>\nBetreff: Playtomic - Buchungsbestätigung / Ticket\n\n${text}` };
  const ctx = await setup({ deps: { parseMime: async () => forwarded,
    record: async params => { ctx.writes.push(params); return { status: 'active', assignment: 'not_requested' }; } } });
  const response = await ctx.send();
  assert.equal(ctx.writes[0].p_match_number, -1);
  assert.equal(response.body.result.assignment, 'invalid_reference');
});

test('Outlook-Stornierung und Buchung stimmen trotz verspäteter Weiterleitung im Slot überein', async () => {
  const body = `Testgruppe hat ein Match von Padel abgebrochen\n\nDie Reservierung wurde vom Veranstalter abgesagt und ist nicht mehr verfügbar.\n\nSport Padel\nDatum und Uhrzeit 06.10.26, 12:30\nOrt Lucky Star Padel @ Das Anders\nCourt Indoor H2\nDauer 60 Minuten`;
  const ctx = await setup({ deps: { parseMime: async () => ({ ...mail(), from: { address: 'booker@example.com' },
    subject: 'WG: Buchung storniert', date: '2026-11-06T00:00:00Z',
    text: `Von: Playtomic <no-reply@playtomic.io>\nDatum: Montag, 5. Oktober 2026 um 11:21\nAn: Test <booker@example.com>\nBetreff: Buchung storniert\n\n${body}` }) } });
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.equal(ctx.writes[0].p_cancelled, true);
  assert.equal(ctx.writes[0].p_source_occurred_at, '2026-10-05T09:21:00.000Z');
  assert.equal(ctx.writes[0].p_starts_at, '2026-10-06T10:30:00.000Z');
});

test('uneindeutige, beschädigte und mehrfach zitierte Outlook-Datumszeilen ändern nichts', async () => {
  const { readOutlookForward } = await import('../supabase/functions/receive-court-booking/outlook-forward.ts');
  const header = date => `Von: Playtomic <no-reply@playtomic.io>\nDatum: ${date}\nAn: Test <test@example.com>\nBetreff: Buchung storniert\n\nBody`;
  for (const date of ['Montag, 31. Februar 2026 um 11:21', 'Dienstag, 5. Oktober 2026 um 11:21',
    'Sonntag, 25. Oktober 2026 um 02:30', 'Sonntag, 29. März 2026 um 02:30', 'Montag, 5. Oktober 2026 um 25:21',
    'Freitag, November 20, 2026 0:48 AM', 'Donnerstag, November 20, 2026 8:48 AM']) {
    assert.throws(() => readOutlookForward(header(date)));
  }
  assert.throws(() => readOutlookForward(header('Montag, 5. Oktober 2026 um 11:21') + '\n' + header('Montag, 5. Oktober 2026 um 11:21')));
  assert.throws(() => readOutlookForward(header('Montag, 5. Oktober 2026 um 11:21') + '\nFrom: Playtomic <no-reply@playtomic.io>'));
  assert.throws(() => readOutlookForward(header('Montag, 5. Oktober 2026 um 11:21').replace('no-reply@playtomic.io', 'attacker@example.com')));
  assert.equal(readOutlookForward(header('Montag, 5. Januar 2026 um 11:21')).occurredAt, '2026-01-05T10:21:00.000Z');
  assert.equal(readOutlookForward(header('Freitag, November 20, 2026 12:48 AM')).occurredAt, '2026-11-19T23:48:00.000Z');
  assert.equal(readOutlookForward(header('Freitag, November 20, 2026 12:48 PM')).occurredAt, '2026-11-20T11:48:00.000Z');
});

test('90-Minuten-Buchung wird nicht auf eine Stunde gekürzt', async () => {
  const ctx = await setup({ deps: { parseMime: async () => ({ ...mail(), text: text.replace('12:30-13:30', '12:30-14:00') }) } });
  const result = await ctx.send();
  assert.equal(result.body.status, 'processed');
  assert.equal(ctx.writes.length, 1);
  assert.equal(ctx.writes[0].p_starts_at, '2026-10-06T10:30:00.000Z');
  assert.equal(ctx.writes[0].p_ends_at, '2026-10-06T12:00:00.000Z');
});

test('nur 60 und 90 Minuten werden importiert, andere Dauern benötigen Prüfung', async () => {
  for (const end of ['13:00', '14:30']) {
    const ctx = await setup({ deps: { parseMime: async () => ({ ...mail(), text: text.replace('12:30-13:30', `12:30-${end}`) }) } });
    assert.equal((await ctx.send()).body.reason, 'unsupported_duration');
    assert.equal(ctx.writes.length, 0);
  }
});

test('Stornierung übergibt den Originalzeitpunkt und den Stornierungsstatus', async () => {
  for (const duration of [60, 90]) {
  const ctx = await setup({ deps: { parseMime: async () => ({ ...mail(), subject: 'Buchung storniert',
    date: '2026-10-05T09:21:17Z', text: `Testgruppe hat ein Match von Padel abgebrochen\n\nDie Reservierung wurde vom Veranstalter abgesagt und ist nicht mehr verfügbar.\n\nSport Padel\nDatum und Uhrzeit 06.10.26, 12:30\nOrt Lucky Star Padel @ Das Anders\nCourt Indoor H2\nDauer ${duration} Minuten` }) } });
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.equal(ctx.writes[0].p_cancelled, true);
  assert.equal(ctx.writes[0].p_source_occurred_at, '2026-10-05T09:21:17.000Z');
  assert.equal(Date.parse(ctx.writes[0].p_ends_at) - Date.parse(ctx.writes[0].p_starts_at), duration * 60000);
  }
});

test('Sommer/Winterzeit korrekt, doppelte oder fehlende Zeitumstellungsstunde wird abgewiesen', async () => {
  const { bookingInstants } = await modulePromise;
  const input = { timezone: 'Europe/Berlin', duration: 60, date: '2026-11-13', time: '12:00' };
  assert.equal(bookingInstants(input).start, '2026-11-13T11:00:00.000Z');
  assert.equal(bookingInstants({ ...input, date: '2026-07-01' }).start, '2026-07-01T10:00:00.000Z');
  for (const date of ['2026-10-25', '2026-03-29']) assert.throws(() => bookingInstants({ ...input, date, time: '02:30' }));
});

test('temporärer Datenbankfehler fordert Wiederholung an ohne Fehlerdetails preiszugeben', async () => {
  const ctx = await setup({ deps: { record: async () => { throw new Error('private-token-or-mail'); } } });
  const result = await ctx.send();
  assert.equal(result.status, 503);
  assert.equal(JSON.stringify(result).includes('private-token'), false);
});

test('überlange Anfrage wird vor Signaturprüfung und API-Abruf abgewiesen', async () => {
  let verified = false;
  const ctx = await setup({ deps: { verify: () => { verified = true; } } });
  const response = await ctx.handler(new Request('https://project.example.com/webhook', { method: 'POST', body: 'a'.repeat(150000) }));
  assert.equal(response.status, 400);
  assert.equal(verified, false);
  assert.equal(ctx.requests.length, 0);
});

test('private Absender importieren Bestätigungen ohne Kontofreigabe oder Partieanweisung', async () => {
  const registered = new Set(['member@example.com']);
  const forwarded = { ...mail(), from: { address: 'member@example.com' },
    text: `Partie 12 | Winter 2026\nVon: Playtomic <no-reply@playtomic.io>\nDatum: Donnerstag, 1. Oktober 2026 um 10:56\nAn: Test <member@example.com>\nBetreff: Playtomic - Buchungsbestätigung / Ticket\n\n${text}` };
  const ctx = await setup({ config: { forwarders: [] }, deps: {
    hasRegisteredEmail: async emails => emails.some(email => registered.has(email)),
    parseMime: async () => forwarded,
  } });
  ctx.received.from = 'Member <MEMBER@example.com>';
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.equal(ctx.writes[0].p_match_number, 12);
  registered.clear();
  assert.equal((await ctx.send()).body.status, 'processed');
  assert.equal(ctx.writes.length, 1);
  assert.deepEqual(ctx.manualWrites, [{
    p_provider_booking_id: null, p_court_resource_id: null, p_court_name: 'Indoor H2', p_organizer: 'Testgruppe',
    p_starts_at: '2026-10-06T10:30:00.000Z', p_ends_at: '2026-10-06T11:30:00.000Z',
    p_source_occurred_at: '2026-10-01T08:56:00.000Z', p_source_precision_seconds: 60,
  }]);
  forwarded.from.address = 'other@example.com';
  assert.equal((await ctx.send()).body.reason, 'sender_authentication');
  assert.equal(ctx.manualWrites.length, 1);
});

test('eine Stornierung von einer privaten Adresse wird nicht importiert', async () => {
  const cancellation = 'Testgruppe hat ein Match von Padel abgebrochen\n\nDie Reservierung wurde vom Veranstalter abgesagt und ist nicht mehr verfügbar.\n\nSport Padel\nDatum und Uhrzeit 06.10.26, 12:30\nOrt Lucky Star Padel @ Das Anders\nCourt Indoor H2\nDauer 60 Minuten';
  const ctx = await setup({ config: { forwarders: [] }, deps: {
    parseMime: async () => ({ ...mail(), from: { address: 'booker@example.com' },
      text: `Von: Playtomic <no-reply@playtomic.io>\nDatum: Donnerstag, 1. Oktober 2026 um 10:56\nAn: Test <booker@example.com>\nBetreff: Buchung storniert\n\n${cancellation}` }),
  } });
  assert.equal((await ctx.send()).body.reason, 'cancellation_sender');
  assert.equal(ctx.writes.length + ctx.manualWrites.length, 0);
});

test('neue registrierte Originalempfänger sind bei Umleitungen ohne statischen Eintrag erlaubt', async () => {
  const ctx = await setup({ config: { forwarders: ['no-reply@playtomic.io'], originalRecipients: [] }, deps: {
    hasRegisteredEmail: async emails => emails.includes('new@example.com'),
    parseMime: async () => ({ ...mail(), to: [{ group: [{ address: 'NEW@example.com' }] }] }),
  } });
  ctx.received.from = 'no-reply@playtomic.io';
  assert.equal((await ctx.send()).body.status, 'processed');
});

test('Kontoprüfung erfolgt erst nach Signatur, Empfangsadresse und DMARC; anonyme Originalempfänger bleiben gesperrt', async () => {
  for (const change of [ctx => { ctx.received.to = ['elsewhere@example.com']; },
    ctx => { ctx.received.authentication.dmarc = 'fail'; }]) {
    const ctx = await setup({ deps: { hasRegisteredEmail: async () => assert.fail('Kein Kontolookup vor Authentifizierung') } });
    change(ctx);
    assert.notEqual((await ctx.send()).body.status, 'processed');
    assert.equal(ctx.writes.length, 0);
  }
  const ctx = await setup({ config: { forwarders: ['no-reply@playtomic.io'], originalRecipients: [] }, deps: {
    hasRegisteredEmail: async () => false,
    parseMime: async () => ({ ...mail(), to: [{ address: 'stranger@example.com' }] }),
  } });
  ctx.received.from = 'no-reply@playtomic.io';
  assert.equal((await ctx.send()).body.reason, 'original_recipient');
  assert.equal(ctx.writes.length, 0);
});

test('Fehler bei der Kontoprüfung führen zur Wiederholung und geben keine privaten Details aus', async () => {
  const ctx = await setup({ deps: { hasRegisteredEmail: async () => { throw Error('private-account-data'); } } });
  ctx.received.from = 'member@example.com';
  const response = await ctx.send();
  assert.equal(response.status, 503);
  assert.equal(ctx.writes.length, 0);
  assert.equal(ctx.requests.length, 1);
  assert.equal(ctx.manualWrites.length, 0);
  assert.equal(JSON.stringify(response).includes('private-account-data'), false);
});

test('eine Kontofreigabe ersetzt weder Playtomic-Mailformat noch die explizite Umleitungsquelle', async () => {
  const ctx = await setup({ config: { forwarders: [] }, deps: {
    hasRegisteredEmail: async () => true,
    parseMime: async () => ({ from: { address: 'member@example.com' }, subject: 'Hallo', text: 'Beliebige Mail', attachments: [] }),
  } });
  ctx.received.from = 'member@example.com';
  assert.equal((await ctx.send()).body.status, 'needs_review');
  assert.equal(ctx.writes.length, 0);
  ctx.received.from = 'no-reply@playtomic.io';
  assert.equal((await ctx.send()).body.reason, 'sender_authentication');
  assert.equal(ctx.writes.length, 0);
});

test('zurückgestellte Playtomic-Mails echter Absender lösen genau einen Admin-Hinweis aus', async () => {
  const notices = [];
  const notifyReview = async review => { notices.push(review); };
  const unknownFormat = async () => ({ ...mail(), subject: 'Playtomic - Buchungsbestätigung / Ticket', text: 'Unbekannt' });
  const ctx = await setup({ deps: { notifyReview, parseMime: unknownFormat } });
  Object.assign(ctx.received, { subject: 'Fwd: Playtomic - Buchungsbestätigung / Ticket', created_at: '2026-12-17T17:19:29Z' });
  assert.deepEqual((await ctx.send()).body, { status: 'needs_review', reason: 'mail_format_or_original_date' });
  assert.deepEqual(notices, [{ emailId: id, reason: 'mail_format_or_original_date', sender: 'booker@example.com',
    subject: 'Fwd: Playtomic - Buchungsbestätigung / Ticket', receivedAt: '2026-12-17T17:19:29Z' }]);

  // Widerspruch in der Datenbank zählt ebenfalls; ein Fehler beim Hinweis ändert die Antwort nicht.
  const conflict = await setup({ deps: { notifyReview: async () => { throw new Error('mail down'); },
    record: async () => ({ status: 'needs_review' }) } });
  conflict.received.subject = 'Playtomic - Buchungsbestätigung / Ticket';
  const answer = await conflict.send();
  assert.equal(answer.status, 200);
  assert.equal(answer.body.result.status, 'needs_review');

  const flagged = [];
  for (const change of [received => { received.authentication.dmarc = 'fail'; received.subject = 'Playtomic'; },
    received => { received.subject = 'Gewinnspiel'; }]) {
    const other = await setup({ deps: { notifyReview: async review => flagged.push(review), parseMime: unknownFormat } });
    change(other.received);
    await other.send();
  }
  const fine = await setup({ deps: { notifyReview: async review => flagged.push(review) } });
  fine.received.subject = 'Playtomic - Buchungsbestätigung / Ticket';
  assert.equal((await fine.send()).body.status, 'processed');
  assert.deepEqual(flagged, [], 'kein Hinweis bei Spam, fremden Betreffen oder erfolgreichem Import');
});
