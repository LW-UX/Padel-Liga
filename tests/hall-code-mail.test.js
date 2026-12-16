const assert = require('node:assert/strict');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const test = require('node:test');

const mailModule = import('../supabase/functions/send-match-notifications/hall-code-mail.ts');
const actor = id => `00000000-0000-0000-0000-${String(id).padStart(12, '0')}`;

test('code mail renders the code in the body and prepares separate, protected fingerprints', async () => {
  const { dispatchHallCodeMails } = await mailModule;
  const jobs = [false, true].map((is_correction, index) => ({
    job_id: actor(index + 1), starts_at: '2099-12-03T17:00:00Z', booking_id: '1', phase: 1,
    recipient_email: `player${index + 1}@example.test`, label: '<Training>', season_id: '2026-test',
    has_poster: true, is_correction
  }));
  const sent = [];
  const completed = [];
  const reports = await dispatchHallCodeMails({
    claim: async () => jobs,
    read: async job => {
      assert.equal(job, jobs[0], 'all recipients share one resolved booking');
      return { code: '2468#', courtNumber: 'H2' };
    },
    fingerprintKey: 'fixture-secret',
    siteUrl: new URL('https://league.invalid/?saison=2026-test#home-match-posters'),
    prepare: async (job, _token, digest, payloadDigest) => {
      assert.match(digest, /^[a-f0-9]{64}$/);
      assert.match(payloadDigest, /^[a-f0-9]{64}$/);
      assert.notEqual(digest, payloadDigest);
      return job.job_id;
    },
    send: async (job, id, mail) => { sent.push({ job, id, mail }); return true; },
    complete: async (job, _token, mailId, success) => completed.push([job.job_id, mailId, success])
  });
  assert.deepEqual(reports, { claimed: 2, sent: 2, failed: 0 });
  assert.deepEqual(sent.map(row => row.mail.subject).sort(), ['Aktualisierter Hallencode', 'Mach dich bereit!']);
  for (const { mail } of sent) {
    assert.match(mail.html, /Hallencode[\s\S]*2468#[\s\S]*&lt;Training&gt;[\s\S]*Indoor H2/);
    assert.match(mail.text, /18:00 Uhr/);
    assert.match(mail.html, /href="https:\/\/league\.invalid\/"[^>]*>Zur PadelLiga<\/a>/);
    assert.match(mail.text, /Zur PadelLiga: https:\/\/league\.invalid\/\n/);
    assert.doesNotMatch(mail.subject, /2468/);
  }
  assert.equal(completed.length, 2);
});

test('missing Playtomic code or current authorization suppresses sending', async () => {
  const { dispatchHallCodeMails } = await mailModule;
  const job = {
    job_id: actor(1), starts_at: '2099-12-03T17:00:00Z', booking_id: '1', phase: 1,
    recipient_email: 'player@example.test', label: 'Partie 1', season_id: 'winter',
    has_poster: true, is_correction: true
  };
  for (const code of [null, { code: '2468#', courtNumber: 'H2' }]) {
    const reports = await dispatchHallCodeMails({
      claim: async () => [job], read: async () => code,
      fingerprintKey: 'fixture-secret', siteUrl: new URL('https://league.invalid/'),
      prepare: async () => null, send: async () => assert.fail('obsolete mail'),
      complete: async (_, __, mailId, success) => assert.deepEqual([mailId, success], [null, false])
    });
    assert.equal(reports.sent, 0);
  }
});

test('PostgreSQL requires opt-in and rechecks booking, participant and changed code before delivery', {
  skip: !process.env.PADEL_PGLITE_MODULE && 'Requires local PGlite'
}, async () => {
  const { PGlite } = await import(pathToFileURL(process.env.PADEL_PGLITE_MODULE).href);
  const db = new PGlite();
  try {
    await db.exec(fs.readFileSync(require.resolve('./fixtures/court-booking-schema.sql'), 'utf8'));
    await db.exec(`
      alter table auth.users add column email text, add column email_confirmed_at timestamptz;
      alter table public.seasons add column tournament_mode text;
      create table private.email_notification_preferences (
        user_id uuid primary key references auth.users, updated_at timestamptz,
        result_entry_enabled boolean not null default true, calendar_invitation_enabled boolean not null default true
      );
      create function private.email_notification_enabled(p_user_id uuid, kind text) returns boolean language sql stable as $$
        select coalesce((select result_entry_enabled from private.email_notification_preferences where user_id = p_user_id), true)
      $$;
      create table public.training_sessions (
        id bigint primary key, played_on date, display_time time, player_ids text[], status text, guest_names jsonb not null
      );
      create function private.training_session_at(day date, start_time time) returns timestamptz
        language sql as $$ select (day + start_time) at time zone 'Europe/Berlin' $$;
      create table private.court_bookings (id bigint primary key, provider_booking_id uuid, starts_at timestamptz,
        ends_at timestamptz, court_name text, cancelled_at timestamptz, match_id text, training_session_id bigint);
      create function private.test_now() returns timestamptz language sql stable as $$
        select coalesce(nullif(current_setting('padel.test_now', true), '')::timestamptz, now())
      $$;
    `);
    for (const migration of ['20261106230000_court_access_code_subject.sql', '20261107000000_court_access_health_alerts.sql',
      '20261202170000_shared_matchday_hall_codes.sql', '20261203210000_matchday_hall_code_75_minutes.sql',
      '20261203200000_hall_code_email.sql']) {
      const sql = fs.readFileSync(require.resolve(`../supabase/migrations/${migration}`), 'utf8');
      await db.exec(sql.replaceAll('now()', 'private.test_now()'));
    }
    const cacheDefinition = await db.query("select pg_get_functiondef('private.claim_court_access_code_for_subject(jsonb,uuid)'::regprocedure) as definition");
    assert.match(cacheDefinition.rows[0].definition, /greatest\(booking.ends_at, booking.starts_at \+ interval '75 minutes'\)/);
    const now = async time => db.exec(`set padel.test_now = '2099-12-03T${time}Z'`);
    const status = async (name, args = []) => (await db.query(
      `select public.${name}(${args.map((_, index) => '$' + (index + 1)).join(',')}) as value`, args,
    )).rows[0].value;
    const claim = async token => (await db.query('select * from public.claim_hall_code_mail($1, 16)', [token])).rows;
    const prepare = (job, token, digest, payloadDigest) => status('prepare_hall_code_mail',
      [job.job_id, token, job.booking_id, job.phase, job.recipient_email, digest, payloadDigest]);
    const read = (job, token, lease, finish = false, code = null) => status('read_hall_code_for_mail',
      [job.job_id, token, job.booking_id, lease, finish, code, null, finish ? actor(99) : null]);
    const finish = (job, token, mailId, success) => status('complete_hall_code_mail', [job.job_id, token, mailId, success]);
    await now('16:05:00');
    await db.exec(`
      insert into auth.users select ('00000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid, 'p' || i || '@example.test',
        case when i <> 4 then private.test_now() end
      from generate_series(1, 5) as i;
    `);
    for (let i = 1; i <= 5; i++) {
      await db.query('insert into public.profiles values ($1, $2, $3)', [actor(i), 'p' + i, 'player']);
    }
    await db.exec(`
      insert into public.seasons (id, tournament_mode) values ('cup', 'knockout_redraw');
      insert into public.matches (id, season_id, match_at, display_label) values
        ('m1', 'cup', '2099-12-03T17:00:00Z', 'Partie 1');
      insert into public.match_players values ('m1','p1',1), ('m1','p2',1), ('m1','p3',2), ('m1','p4',2);
      insert into public.training_sessions values
        (7, '2099-12-03', '18:00', array['p1','p2','p3','g1'], 'scheduled', '{"g1":"Gast"}');
      insert into private.court_bookings values
        (1, '${actor(99)}', '2099-12-03T17:00:00Z', '2099-12-03T18:00:00Z', 'Indoor H1', null, 'm1', null),
        (2, '${actor(99)}', '2099-12-03T17:00:00Z', '2099-12-03T18:00:00Z', 'Outdoor C1', null, null, 7);
      insert into private.email_notification_preferences (user_id, result_entry_enabled, hall_code_mail_enabled) values
        ('${actor(1)}', false, false), ('${actor(4)}', true, true), ('${actor(5)}', true, true);
      set request.jwt.claim.role = 'service_role';
      set request.jwt.claim.sub = '${actor(1)}';
    `);
    assert.equal((await status('get_my_email_notification_preferences')).hallCodeMail, false);
    assert.deepEqual(await claim(actor(15)), []);
    const preference = await status('update_my_hall_code_mail_preference', [true]);
    assert.deepEqual([preference.hallCodeMail, preference.resultEntry], [true, false]);
    const [first] = await claim(actor(15));
    assert.deepEqual([first.phase, first.is_correction, first.has_poster], [0, false, false]);
    assert.deepEqual(await claim(actor(16)), []);
    assert.equal((await read(first, actor(15), actor(21))).state, 'read');
    assert.equal((await read(first, actor(15), actor(21), true, '2468#')).code, '2468#');
    assert.equal(await status('get_court_access_code_subject', ['m1', actor(1)]), null, 'mail does not grant access to the website resolver');
    const firstId = await prepare(first, actor(15), 'digest-1', 'payload-1');
    await finish(first, actor(15), firstId, false);
    assert.equal((await claim(actor(16)))[0].job_id, first.job_id);
    assert.equal(await prepare(first, actor(16), 'digest-1', 'payload-1'), firstId);
    await finish(first, actor(16), firstId, true);
    assert.deepEqual(await claim(actor(17)), []);

    await now('16:52:00');
    await db.exec('begin; savepoint unchanged_code');
    const [revision] = await claim(actor(17));
    assert.deepEqual([revision.phase, revision.is_correction], [1, true]);
    assert.equal((await read(revision, actor(17), actor(22))).state, 'read', 'refreshes the shared pre-start cache');
    assert.equal((await read(revision, actor(17), actor(22), true, '2468#')).code, '2468#');
    assert.equal(await prepare(revision, actor(17), 'digest-1', 'payload-2'), null, 'same code suppresses correction');
    assert.deepEqual(await claim(actor(18)), []);
    await db.exec('rollback to unchanged_code');
    const [changed] = await claim(actor(17));
    assert.equal((await read(changed, actor(17), actor(22))).state, 'read');
    assert.equal((await read(changed, actor(17), actor(22), true, '1357#')).code, '1357#');
    const updatedId = await prepare(changed, actor(17), 'digest-updated', 'payload-updated');
    assert.ok(updatedId && updatedId !== firstId, 'a changed code on the same booking creates a correction');
    await finish(changed, actor(17), updatedId, true);
    assert.deepEqual(await claim(actor(18)), []);
    await db.exec('commit');

    await db.exec(`update private.court_bookings set cancelled_at = private.test_now() where id = 1;
      insert into private.court_bookings values
        (3, '${actor(99)}', '2099-12-03T17:00:00Z', '2099-12-03T18:00:00Z', 'Indoor H3', null, 'm1', null);
      update private.court_bookings set court_name = 'Indoor H2' where id = 2;`);
    const replaced = await claim(actor(18));
    const match = replaced.find(job => job.booking_id === '3');
    const training = replaced.find(job => job.booking_id === '2');
    assert.equal(training.label, 'Training');
    assert.equal(training.is_correction, false);
    assert.equal(match.is_correction, true);
    const correctionId = await prepare(match, actor(18), 'digest-2', 'payload-3');
    assert.ok(correctionId && correctionId !== firstId);
    await finish(match, actor(18), correctionId, true);

    await status('update_my_hall_code_mail_preference', [false]);
    assert.equal(await prepare(training, actor(18), 'digest-3', 'payload-4'), null);
    await finish(training, actor(18), null, false);
    assert.deepEqual(await claim(actor(19)), []);
    assert.equal((await status('get_my_email_notification_preferences')).hallCodeMail, false);
    for (const role of ['anon', 'authenticated']) {
      assert.equal((await db.query("select has_function_privilege($1, 'public.claim_hall_code_mail(uuid,integer)', 'execute') as allowed", [role])).rows[0].allowed, false);
    }
    await now('17:00:00');
    await status('update_my_hall_code_mail_preference', [true]);
    assert.deepEqual(await claim(actor(20)), []);
  } finally { await db.close(); }
});
