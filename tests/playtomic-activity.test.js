const test = require('node:test');
const assert = require('node:assert/strict');
const activity = import('../supabase/functions/_shared/playtomic-activity.ts');
const lookup = import('../supabase/functions/send-match-notifications/provider-lookup.ts');

// Nachgebildete Struktur der Aktivitätsübersicht ohne echte IDs oder Namen.
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const entry = (n, text) => `<li><a class="card" href="/app_tabs/profile/activity/bookings/${id(n)}"><div><span>${text}</span></div></a></li>`;
const html = [
  entry(1, 'Wed, Dec 23, 1:00 – 2:00 PM</span><span>Indoor H2 - aktuell ungeheizt</span><span>Lucky Star Padel @ Das Anders'),
  entry(2, 'Thu, Dec 17, 12:00 – 1:00 PM Indoor H2 - aktuell ungeheizt Lucky Star Padel @ Das Anders'),
  entry(3, 'Open Thu, Dec 10, 11:30 AM – 1:00 PM CUPRA Indoor H1 Lucky Star Padel @ Das Anders'),
  entry(4, 'Tue, Dec 23, 2025, 1:00 – 2:00 PM Indoor H2 Lucky Star Padel @ Das Anders'),
].join('\n');

test('Aktivitätsübersicht liefert Nummer nur bei exaktem Platz, Tag, Beginn und Ende', async () => {
  const { parsePlaytomicActivity, findPlaytomicBookingId } = await activity;
  const entries = parsePlaytomicActivity(html);
  assert.equal(entries.length, 4);
  const find = (courtName, startsAt, endsAt) => findPlaytomicBookingId(entries, { courtName, startsAt, endsAt });
  assert.equal(find('Indoor H2', '2026-12-23T12:00:00.000Z', '2026-12-23T13:00:00.000Z'), id(1));
  assert.equal(find('CUPRA Indoor H1', '2026-12-10T10:30:00Z', '2026-12-10T12:00:00Z'), id(3), 'AM/PM und 90 Minuten');
  assert.equal(find('Indoor H2', '2025-12-23T12:00:00Z', '2025-12-23T13:00:00Z'), id(4), 'Vorjahr über Wochentag und Jahr');
  for (const [court, start, end] of [
    ['Indoor H3', '2026-12-23T12:00:00Z', '2026-12-23T13:00:00Z'],
    ['Indoor H2', '2026-12-23T12:30:00Z', '2026-12-23T13:30:00Z'],
    ['Indoor H2', '2026-12-23T12:00:00Z', '2026-12-23T13:30:00Z'],
    ['Indoor H2', '2026-12-24T12:00:00Z', '2026-12-24T13:00:00Z'],
    ['Indoor H2', '2027-12-23T12:00:00Z', '2027-12-23T13:00:00Z'],
  ]) assert.equal(find(court, start, end), null, `${court} ${start}`);
});

test('doppelte, widersprüchliche oder fremde Einträge liefern keine Nummer', async () => {
  const { parsePlaytomicActivity, findPlaytomicBookingId } = await activity;
  const slot = { courtName: 'Indoor H2', startsAt: '2026-12-23T12:00:00Z', endsAt: '2026-12-23T13:00:00Z' };
  const twice = `${html}\n${entry(9, 'Wed, Dec 23, 1:00 – 2:00 PM Indoor H2 Lucky Star Padel @ Das Anders')}`;
  assert.equal(findPlaytomicBookingId(parsePlaytomicActivity(twice), slot), null);
  const contradicting = `${html}\n${entry(1, 'Wed, Dec 23, 3:00 – 4:00 PM Indoor H2 Lucky Star Padel @ Das Anders')}`;
  assert.equal(findPlaytomicBookingId(parsePlaytomicActivity(contradicting), slot), null);
  const sameIdRepeated = `${html}\n${entry(1, 'Wed, Dec 23, 1:00 – 2:00 PM Indoor H2 - aktuell ungeheizt Lucky Star Padel @ Das Anders')}`;
  assert.equal(findPlaytomicBookingId(parsePlaytomicActivity(sameIdRepeated), slot), id(1));
  assert.deepEqual(parsePlaytomicActivity(entry(5, 'Wed, Dec 23, 1:00 – 2:00 PM Indoor H2 Anderer Club')), []);
  assert.deepEqual(parsePlaytomicActivity('<a href="/app_tabs/profile/activity/bookings/not-an-id">x</a>'), []);
});

test('Lesen der Übersicht nutzt nur einen festen GET ohne Weiterleitung', async () => {
  const { readPlaytomicActivity } = await activity;
  const token = exp => `pt_auth_access_token=a.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.c`;
  const calls = [];
  const fetcher = async (url, options) => { calls.push({ url, options });
    return new Response('<html></html>', { headers: { 'content-type': 'text/html' } }); };
  assert.equal(await readPlaytomicActivity(token(4102444800), fetcher), '<html></html>');
  assert.equal(calls[0].url, 'https://app.playtomic.com/app_tabs/profile/activity');
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.redirect, 'error');
  await assert.rejects(readPlaytomicActivity(token(1), fetcher), { reason: 'login_required' });
  await assert.rejects(readPlaytomicActivity(token(4102444800), async () => new Response('{}',
    { headers: { 'content-type': 'application/json' } })), { reason: 'unavailable' });
});

test('Versandlauf trägt nur eindeutig gefundene Nummern nach und ruft ohne Bedarf nichts ab', async () => {
  const { resolveMissingBookingIds } = await lookup;
  let reads = 0;
  const stored = [];
  const slot = { booking_id: 21, court_name: 'Indoor H2', starts_at: '2026-12-23T12:00:00+00:00', ends_at: '2026-12-23T13:00:00+00:00' };
  const missing = { ...slot, booking_id: 22, court_name: 'Indoor H3' };
  const deps = slots => ({ claim: async () => slots, cookie: async () => 'cookie',
    read: async () => { reads++; return html; }, store: async (row, providerId) => { stored.push([row.booking_id, providerId]); return true; } });
  assert.deepEqual(await resolveMissingBookingIds(deps([])), { checked: 0, resolved: 0 });
  assert.equal(reads, 0);
  assert.deepEqual(await resolveMissingBookingIds(deps([slot, missing])), { checked: 2, resolved: 1 });
  assert.equal(reads, 1, 'eine Übersicht für alle Buchungen');
  assert.deepEqual(stored, [[21, id(1)]]);
  const failing = { ...deps([slot]), read: async () => { const { AccessCodeReadError } = await import('../supabase/functions/_shared/playtomic-access-code.ts'); throw new AccessCodeReadError('login_required'); } };
  assert.deepEqual(await resolveMissingBookingIds(failing), { checked: 1, resolved: 0, failure: 'login_required' });
});
