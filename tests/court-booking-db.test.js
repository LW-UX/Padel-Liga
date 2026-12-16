const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

test('PostgreSQL: booking order, rebooking, precision, permissions and shared cancellation', {
  skip: !process.env.PADEL_PGLITE_MODULE && 'Set PADEL_PGLITE_MODULE to the installed @electric-sql/pglite module',
}, async () => {
  const { PGlite } = await import(pathToFileURL(process.env.PADEL_PGLITE_MODULE).href);
  const db = new PGlite();
  const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/court-booking-schema.sql'), 'utf8');
  const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261106190000_court_booking_workflow.sql'), 'utf8');
  const assignmentMigration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261107120000_booking_mail_match_assignment.sql'), 'utf8');
  try {
    await db.exec(fixture);
    await db.exec(migration);
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261117140000_booking_import_ignore_organizer.sql'), 'utf8'));
    await db.exec(`alter table auth.users add column email text, add column email_confirmed_at timestamptz;
      alter table public.seasons add column label text;`);
    await db.exec(assignmentMigration);
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261117150000_admin_booking_cancellation_tasks.sql'), 'utf8'));
    await db.exec(`insert into private.court_bookings (provider_booking_id, court_name, organizer, starts_at, ends_at, source_occurred_at)
      values ('renamed', 'CUPRA Indoor H4 - aktuell ungeheizt', 'Testgruppe',
        '2099-10-06T10:30:00Z', '2099-10-06T11:30:00Z', '2099-10-05T08:00:00Z')`);
    const renamed = (await db.query("select id from private.court_bookings where provider_booking_id = 'renamed'")).rows[0];
    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261209110000_lucky_star_court_names.sql'), 'utf8'));
    await db.exec("set request.jwt.claim.role = 'service_role'");
    const record = async (id, cancelled, occurred, precision = 1, duration = 60, court = 'Indoor H2', organizer = 'Testgruppe') => {
      const result = await db.query(`select public.record_court_booking($1, null, $2, $7,
        '2099-10-06T10:30:00Z', '2099-10-06T10:30:00Z'::timestamptz + $3 * interval '1 minute', $4, $5, $6) as value`,
      [id, court, duration, cancelled, occurred, precision, organizer]);
      return result.rows[0].value;
    };
    assert.deepEqual((await db.query('select court_name from private.court_bookings where id = $1', [renamed.id])).rows,
      [{ court_name: 'CUPRA Indoor H4' }]);
    assert.deepEqual(await record('renamed', false, '2099-10-05T09:00:00Z', 1, 60, 'CUPRA Indoor H4 - aktuell ungeheizt'),
      { bookingId: renamed.id, status: 'active' });
    assert.deepEqual(await record(null, true, '2099-10-05T10:00:00Z', 1, 60, 'CUPRA Indoor H4'),
      { bookingId: renamed.id, status: 'cancelled' });
    // A cancellation arriving first must survive an older confirmation.
    assert.equal((await record(null, true, '2099-10-05T09:21:00Z', 60)).status, 'cancelled');
    assert.equal((await record('old', false, '2099-10-01T08:56:00Z', 60, 60, 'Indoor H2', 'Anderer Bucher')).status, 'cancelled');
    assert.equal((await db.query('select count(*)::int as n from private.court_bookings where cancelled_at is null')).rows[0].n, 0);
    // A clearly later rebooking with its own ID stays active despite old mail.
    const active = await record('new', false, '2099-10-05T10:00:00Z', 60);
    assert.equal(active.status, 'active');
    assert.equal((await record(null, true, '2099-10-05T09:21:00Z', 60, 60, 'Indoor H2', 'Anderer Bucher')).status, 'active');
    assert.equal((await record('different', false, '2099-10-05T11:00:00Z', 60)).status, 'needs_review');
    assert.equal((await record(null, true, '2099-10-05T10:00:10Z')).status, 'needs_review');
    assert.equal((await record(null, true, '2099-10-05T11:00:00Z', 60)).status, 'cancelled');
    assert.equal((await record('new', false, '2099-10-05T12:00:00Z')).status, 'cancelled');
    const ninety = await record('ninety', false, '2099-10-05T10:00:00Z', 1, 90, 'Indoor H1');
    assert.equal(ninety.status, 'active');
    assert.equal((await record(null, true, '2099-10-05T11:00:00Z', 1, 90, 'Indoor H1')).status, 'cancelled');
    await assert.rejects(record('bad-duration', false, '2099-10-05T12:00:00Z', 1, 120));
    await db.exec("set request.jwt.claim.role = 'authenticated'");
    await assert.rejects(record('unauthorized', false, '2099-10-05T12:00:00Z'));
    await db.exec("set request.jwt.claim.role = 'service_role'");
    for (const role of ['anon', 'authenticated']) {
      const { rows: [permissions] } = await db.query(`select
        has_function_privilege($1, 'public.record_court_booking(text,text,text,text,timestamptz,timestamptz,boolean,timestamptz,integer)', 'execute') as record,
        has_function_privilege($1, 'public.record_court_booking_with_match(text,text,text,text,timestamptz,timestamptz,boolean,timestamptz,integer,text,integer,text)', 'execute') as assign,
        has_table_privilege($1, 'private.court_bookings', 'select') as read`, [role]);
      assert.deepEqual(permissions, { record: false, assign: false, read: false }, role);
    }
    // An assigned booking creates one shared task, resolved by any participant.
    await db.exec(`insert into auth.users (id, email, email_confirmed_at) values
        ('00000000-0000-0000-0000-000000000001', 'p1@example.com', now()),
        ('00000000-0000-0000-0000-000000000002', 'p2@example.com', now());
      insert into public.profiles values ('00000000-0000-0000-0000-000000000001', 'p1', 'player'),
        ('00000000-0000-0000-0000-000000000002', 'p2', 'player');
      insert into public.seasons (id, label, results_entry_enabled) values ('test', 'Test', true);
      insert into public.leagues values ('test', 'liga', 'Testliga');
      insert into public.matches (id, season_id, league_id, display_label) values ('test-partie-1', 'test', 'liga', 'Partie 1');
      insert into public.match_players values ('test-partie-1', 'p1', 1), ('test-partie-1', 'p2', 2),
        ('test-partie-1', 'p3', 1), ('test-partie-1', 'p4', 2);`);
    const assigned = await record('assigned', false, '2099-10-05T13:00:00Z', 1, 90, 'Indoor H3');
    await db.exec("set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'");
    await db.query("select public.schedule_match('test-partie-1', '2099-10-06 12:30'::timestamp, $1)", [assigned.bookingId]);
    assert.equal((await record('assigned', false, '2099-10-05T13:01:00Z', 1, 90, 'Indoor H3', 'Headsquare')).status, 'active');
    const cancellation = await record(null, true, '2099-10-05T14:00:00Z', 1, 90, 'Indoor H3', 'Headsquare United');
    assert.equal(cancellation.bookingId, assigned.bookingId);
    assert.equal(cancellation.status, 'cancelled');
    assert.equal((await db.query("select * from public.get_my_court_bookings('2099-10-06'::date)")).rows.some(row => row.booking_id === assigned.bookingId), false);
    assert.equal((await db.query('select * from public.get_my_court_booking_cancellation_tasks()')).rows.length, 1);
    await db.exec(`insert into auth.users (id, email, email_confirmed_at) values
      ('00000000-0000-0000-0000-000000000003', 'admin@example.com', now()),
      ('00000000-0000-0000-0000-000000000004', 'other@example.com', now()),
      ('00000000-0000-0000-0000-000000000005', 'tipper@example.com', now());
      insert into public.profiles values
      ('00000000-0000-0000-0000-000000000003', null, 'admin'),
      ('00000000-0000-0000-0000-000000000004', 'other', 'player'),
      ('00000000-0000-0000-0000-000000000005', null, 'tipper');
      set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';`);
    assert.equal((await db.query('select * from public.get_my_court_booking_cancellation_tasks()')).rows.length, 1);
    await db.exec("update public.profiles set player_id = 'p1' where app_role = 'admin'");
    assert.equal((await db.query('select * from public.get_my_court_booking_cancellation_tasks()')).rows.length, 1, 'participating admin sees no duplicates');
    await db.exec("update public.profiles set player_id = null where app_role = 'admin'");
    for (const user of ['00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000005']) {
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
      assert.equal((await db.query('select * from public.get_my_court_booking_cancellation_tasks()')).rows.length, 0);
      await assert.rejects(db.query('select public.confirm_court_booking_cancellation($1)', [assigned.bookingId]));
    }
    await db.exec("set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002'");
    assert.equal((await db.query('select * from public.get_my_court_booking_cancellation_tasks()')).rows.length, 1);
    await db.exec("set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003'");
    assert.equal((await db.query('select public.confirm_court_booking_cancellation($1) as result', [assigned.bookingId])).rows[0].result.status, 'unscheduled');
    await db.exec("set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002'");
    assert.equal((await db.query('select * from public.get_my_court_booking_cancellation_tasks()')).rows.length, 0);
    assert.equal((await db.query('select match_at from public.matches where id = $1', ['test-partie-1'])).rows[0].match_at, null);
    await db.exec("set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'");
    assert.equal((await db.query('select * from public.get_my_court_booking_cancellation_tasks()')).rows.length, 0);
    assert.equal((await db.query('select public.confirm_court_booking_cancellation($1) as result', [assigned.bookingId])).rows[0].result.status, 'already_resolved');

    // A repeated authenticated forward assigns atomically, while unrelated and
    // ambiguous references leave the imported booking in the shared inbox.
    const autoAssign = async (id, email, number, season = null, court = 'Indoor H4') => (await db.query(`
      select public.record_court_booking_with_match(
        $1, null, $2, 'Testgruppe', '2099-11-06T10:30:00Z', '2099-11-06T11:30:00Z', false,
        '2099-11-01T08:00:00Z', 1, $3, $4, $5
      ) as result`, [id, court, email, number, season])).rows[0].result;
    const automaticallyAssigned = await autoAssign('auto', 'P1@example.com', 1, 'Test');
    assert.equal(automaticallyAssigned.assignment, 'assigned');
    assert.equal(automaticallyAssigned.matchId, 'test-partie-1');
    assert.equal((await db.query("select match_at from public.matches where id = 'test-partie-1'")).rows[0].match_at.toISOString(), '2099-11-06T10:30:00.000Z');
    assert.equal((await db.query("select match_id from private.court_bookings where provider_booking_id = 'auto'")).rows[0].match_id, 'test-partie-1');
    assert.equal((await autoAssign('auto', 'p1@example.com', 1, 'test')).assignment, 'already_assigned');
    const unauthorized = await autoAssign('foreign', 'p2@example.com', 2, 'Test', 'Indoor H1');
    assert.equal(unauthorized.assignment, 'match_not_found');
    assert.equal((await db.query("select match_id from private.court_bookings where provider_booking_id = 'foreign'")).rows[0].match_id, null);
    await db.exec(`insert into public.matches (id, season_id, league_id, display_label) values
        ('test-partie-2a', 'test', 'liga', 'Partie 2'), ('test-partie-2b', 'test', 'liga', 'Partie 2');
      insert into public.match_players values
        ('test-partie-2a', 'p1', 1), ('test-partie-2a', 'p2', 2), ('test-partie-2a', 'p3', 1), ('test-partie-2a', 'p4', 2),
        ('test-partie-2b', 'p1', 1), ('test-partie-2b', 'p2', 2), ('test-partie-2b', 'p3', 1), ('test-partie-2b', 'p4', 2);`);
    assert.equal((await autoAssign('ambiguous', 'p1@example.com', 2, null, 'Indoor H2')).assignment, 'ambiguous_match');
  } finally { await db.close(); }
});
