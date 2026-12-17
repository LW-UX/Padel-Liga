const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const migration = name => fs.readFileSync(path.join(__dirname, '../supabase/migrations', name), 'utf8');

test('Match-Einladungen bevorzugen Trainings zur gleichen Zeit und werden sonst Partien zugeordnet', {
  skip: !process.env.PADEL_PGLITE_MODULE && 'Requires local PGlite',
}, async () => {
  const { PGlite } = await import(pathToFileURL(process.env.PADEL_PGLITE_MODULE).href);
  const db = new PGlite();
  try {
    await db.exec(fs.readFileSync(path.join(__dirname, 'fixtures/court-booking-schema.sql'), 'utf8'));
    await db.exec(`alter table auth.users add column email text, add column email_confirmed_at timestamptz;
      alter table public.seasons add column label text, add column is_active boolean default true, add column tournament_mode text default 'none';
      alter table public.matches add column competition_stage text default 'league';
      create table public.training_sessions (id bigint primary key, played_on date, display_time time,
        status text, created_by uuid, player_ids text[]);
      create function private.training_session_at(date, time) returns timestamptz language sql immutable
        as $$ select ($1 + $2) at time zone 'Europe/Berlin' $$;`);
    for (const name of ['20261106190000_court_booking_workflow.sql', '20261107120000_booking_mail_match_assignment.sql',
      '20261111140000_training_court_bookings.sql', '20261113140000_auto_assign_league_court_bookings.sql',
      '20261209110000_lucky_star_court_names.sql', '20261209120000_manual_court_booking_confirmations.sql',
      '20261209130000_auto_assign_private_training_bookings.sql', '20261209140000_training_participant_court_bookings.sql',
      '20261217180000_court_booking_invitations.sql']) await db.exec(migration(name));
    await db.exec(`set request.jwt.claim.role = 'service_role';
      set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
      insert into auth.users values ('00000000-0000-0000-0000-000000000001', 'p1@example.com', now());
      insert into public.profiles values ('00000000-0000-0000-0000-000000000001', 'p1', 'player');
      insert into public.seasons (id, results_entry_enabled, label) values ('test', true, 'Test');
      insert into public.leagues values ('test', 'liga', 'Liga');`);

    const addMatch = async (number, time) => {
      const id = `test-partie-${number}`;
      await db.query(`insert into public.matches (id, season_id, league_id, display_label, match_at)
        values ($1, 'test', 'liga', $2, $3)`, [id, `Partie ${number}`, time]);
      for (let i = 1; i <= 4; i++) await db.query('insert into public.match_players values ($1, $2, $3)', [id, `p${i}`, i % 2 + 1]);
      return id;
    };
    const invite = async (start, court = 'H1', opts = {}) => (await db.query(`select public.record_court_booking_invitation(
        $1, 'Privater Bucher', $2, $2::timestamptz + interval '60 minutes', '2026-12-17T16:41:00Z', 60, $3, $4, null) as value`,
    [court, start, opts.forwarder ?? null, opts.number ?? null])).rows[0].value;
    const booking = async id => (await db.query(
      'select match_id, training_session_id, league_account_invited from private.court_bookings where id = $1', [id])).rows[0];
    const schedule = (id, time) => db.query('select public.schedule_match($1, $2::timestamp, null)', [id, time]);
    await db.exec(`insert into public.training_sessions (id, played_on, display_time, status) values
      (201, '2099-12-20', '12:30', 'scheduled'),
      (202, '2099-12-21', '12:30', 'scheduled'),
      (203, '2099-12-21', '12:30', 'scheduled'),
      (204, '2099-12-22', '12:30', 'scheduled');`);

    // Training und Partie zur gleichen Zeit: das Training gewinnt.
    const match20 = await addMatch(20, '2099-12-20T11:30:00Z');
    const trainingFirst = await invite('2099-12-20T11:30:00Z');
    assert.equal(trainingFirst.assignment, 'training_assigned');
    assert.deepEqual(await booking(trainingFirst.bookingId), { match_id: null, training_session_id: 201, league_account_invited: true });
    // Ein weiterer Platz zur gleichen Zeit geht an die Partie, weil das Training schon gebucht ist.
    const secondCourt = await invite('2099-12-20T11:30:00Z', 'H2');
    assert.equal((await booking(secondCourt.bookingId)).match_id, match20);

    // Mehrere Trainings zur gleichen Zeit bleiben unverknüpft, auch wenn eine Partie passt.
    await addMatch(21, '2099-12-21T11:30:00Z');
    const ambiguous = await invite('2099-12-21T11:30:00Z');
    assert.equal(ambiguous.assignment, 'ambiguous_training');
    assert.deepEqual(await booking(ambiguous.bookingId), { match_id: null, training_session_id: null, league_account_invited: true });

    // Ohne Training zur gleichen Zeit greift die Partiezuordnung innerhalb ±15 Minuten.
    const match22 = await addMatch(22, '2099-12-23T11:30:00Z');
    const nearby = await invite('2099-12-23T11:15:00Z');
    assert.equal((await booking(nearby.bookingId)).match_id, match22);
    // Ein Training zu anderer Uhrzeit verhindert die Partiezuordnung nicht.
    const match23 = await addMatch(23, '2099-12-22T12:00:00Z');
    const otherTime = await invite('2099-12-22T12:00:00Z');
    assert.deepEqual(await booking(otherTime.bookingId), { match_id: match23, training_session_id: null, league_account_invited: true });

    // Eine bereits bekannte, freie Buchung wird durch die Einladung markiert und zugeordnet.
    const known = (await db.query(`select public.record_court_booking_with_match('known', null, 'H1', 'Privat',
      '2099-12-24T11:30:00Z', '2099-12-24T12:30:00Z', false, '2026-12-10T08:00:00Z', 1, null, null, null) as value`)).rows[0].value;
    assert.equal(known.assignment, 'not_requested', 'private Bucher bleiben ohne Einladung unverknüpft');
    const match24 = await addMatch(24, '2099-12-24T11:30:00Z');
    assert.equal((await booking(known.bookingId)).match_id, null);
    const knownInvite = await invite('2099-12-24T11:30:00Z');
    assert.equal(knownInvite.bookingId, known.bookingId);
    assert.equal((await booking(known.bookingId)).match_id, match24);

    // Einladung vor dem Termin: das spätere Terminieren übernimmt die Buchung.
    const match25 = await addMatch(25, null);
    const early = await invite('2099-12-26T11:30:00Z');
    assert.equal(early.assignment, 'not_requested');
    await schedule(match25, '2099-12-26 12:30');
    assert.equal((await booking(early.bookingId)).match_id, match25);

    // Eine ausdrückliche Partieangabe behält ihre Regeln und markiert die Buchung.
    const match26 = await addMatch(26, '2099-12-27T15:00:00Z');
    const instructed = await invite('2099-12-27T11:30:00Z', 'H1', { number: 26, forwarder: 'p1@example.com' });
    assert.equal(instructed.assignment, 'assigned');
    assert.deepEqual(await booking(instructed.bookingId), { match_id: match26, training_session_id: null, league_account_invited: true });

    for (const role of ['anon', 'authenticated']) {
      const { rows } = await db.query(`select has_function_privilege($1,
        'public.record_court_booking_invitation(text,text,timestamptz,timestamptz,timestamptz,integer,text,integer,text)',
        'execute') as allowed`, [role]);
      assert.equal(rows[0].allowed, false);
    }
  } finally {
    await db.close();
  }
});
