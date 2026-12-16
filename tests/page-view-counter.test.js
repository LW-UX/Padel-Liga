const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const routePromise = import('../supabase/functions/nutzung/route.ts');

test('page view paths map to fixed sections without ids; unknown and account paths are ignored', async () => {
  const { normalizePageView, isBot } = await routePromise;
  assert.deepEqual(normalizePageView('/'), { area: 'liga', season: '', page: 'start' });
  assert.deepEqual(normalizePageView('/statistik/'), { area: 'liga', season: '', page: 'statistik' });
  assert.deepEqual(normalizePageView('/so26/spieler/ludwig_w/'), { area: 'liga', season: 'so26', page: 'spieler' });
  assert.deepEqual(normalizePageView('/cup27/live/halbfinale-1/'), { area: 'liga', season: 'cup27', page: 'live' });
  assert.deepEqual(normalizePageView('/tipp/test/uebersicht/'), { area: 'tipp', season: 'test', page: 'uebersicht' });
  assert.deepEqual(normalizePageView('/tipp/'), { area: 'tipp', season: '', page: 'start' });
  for (const ignored of ['/konto/', '/tipp/statistik/', '/irgendwas/', 'statistik', '/' + 'a'.repeat(250), 42, null]) {
    assert.equal(normalizePageView(ignored), null, String(ignored));
  }
  assert.equal(isBot('Mozilla/5.0 (compatible; Googlebot/2.1)'), true);
  assert.equal(isBot(''), true);
  assert.equal(isBot('Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1'), false);
});

test('page view counter counts per day and visitor, rotates the salt and stays private', {
  skip: !process.env.PADEL_PGLITE_MODULE && 'Requires local PGlite',
}, async () => {
  const { PGlite } = await import(pathToFileURL(process.env.PADEL_PGLITE_MODULE).href);
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema cron; create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';`);
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261202190000_page_view_counter.sql'), 'utf8'));
    const visitorA = 'a'.repeat(64);
    const visitorB = 'b'.repeat(64);
    const record = (page, fingerprint, season = '') => db.query(
      'select public.record_page_view($1, $2, $3, $4)', ['liga', season, page, fingerprint]);

    await record('statistik', visitorA);
    await record('statistik', visitorA);
    await record('statistik', visitorB);
    await record('infos', visitorA, 'wi26');
    const { rows } = await db.query(`select page, season, sum(views)::int as views, count(*)::int as visitors
      from private.page_view_daily group by page, season order by page`);
    assert.deepEqual(rows, [
      { page: 'infos', season: 'wi26', views: 1, visitors: 1 },
      { page: 'statistik', season: '', views: 3, visitors: 2 },
    ]);
    const hashes = (await db.query('select distinct visitor_hash from private.page_view_daily')).rows;
    assert.equal(hashes.length, 2);
    assert.ok(hashes.every(({ visitor_hash }) => visitor_hash !== visitorA && visitor_hash !== visitorB));

    // Ein altes Salz wird beim nächsten Aufruf entfernt, sodass Vortage nicht verknüpfbar bleiben.
    await db.exec(`insert into private.page_view_salts values (current_date - 3, 'alt')`);
    await record('start', visitorA);
    assert.equal((await db.query('select count(*)::int as n from private.page_view_salts')).rows[0].n, 1);

    await assert.rejects(record('start', 'keine-kennung'), /invalid fingerprint/);
    await assert.rejects(record('<script>', visitorA), /check constraint/);
    await assert.rejects(db.exec(`set role anon; select public.record_page_view('liga', '', 'start', '${visitorA}');`), /permission denied/);
  } finally {
    await db.close();
  }
});
