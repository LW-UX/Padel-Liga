const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const readMigration = name => fs.readFileSync(path.join(__dirname, '../supabase/migrations', name), 'utf8');

async function createNotificationDb(t) {
  const { PGlite } = require(process.env.PGLITE_MODULE);
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create schema private;
    create function auth.jwt() returns jsonb language sql as $$ select '{"role":"service_role"}'::jsonb $$;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
    create table profiles(id uuid primary key, display_name text, player_id text);
    create table seasons(id text primary key, label text, predictions_enabled boolean, counts_for_profile boolean);
    create table matches(
      id text primary key, season_id text, match_at timestamptz, betting_open boolean default true,
      display_label text, matchday integer, team_one_label text, team_two_label text,
      actual_sets text, winner text, cancelled_at timestamptz, match_type text, format text
    );
    create table match_players(match_id text, player_id text, team integer);
    create table predictions(match_id text, user_id uuid);
    create table result_proposals(
      id bigint primary key, match_id text, status text, match_at timestamptz, actual_sets text,
      result_details text, proposed_by_team integer, created_at timestamptz
    );
    create table training_sessions(
      id bigint primary key, played_on date, display_time text, status text,
      player_ids text[], guest_names jsonb, created_by uuid
    );
    create table players(id text, display_name text);
    create function private.training_session_at(date, text) returns timestamptz language sql as $$ select null::timestamptz $$;
    create function private.email_notification_enabled(uuid, text) returns boolean language sql as $$ select true $$;
    create function private.match_forecast_mode(text) returns text language sql as $$ select 'preview'::text $$;
  `);
  const original = readMigration('20261029120000_account_email_notifications.sql');
  await db.exec(original.match(/create table private\.email_notification_queue \([\s\S]*?\n\);/)[0]);
  await db.exec(original.match(/create or replace function public\.complete_email_notification\([\s\S]*?\n\$\$;/)[0]);
  await db.exec(readMigration('20261029210000_test_prediction_reminders_only_test_accounts.sql'));
  await db.exec(`
    alter table private.email_notification_queue add column training_session_id bigint;
    create function private.queue_due_email_notifications() returns jsonb
      language sql as $$ select private.queue_due_reminder_notifications() $$;
  `);
  await db.exec(readMigration('20261130120000_bundle_prediction_reminders.sql'));
  return db;
}

test('prediction delivery claims complete recipient bundles and retries them atomically', {
  skip: !process.env.PGLITE_MODULE && 'Requires local PGlite',
}, async t => {
  const db = await createNotificationDb(t);
  const alex = '00000000-0000-0000-0000-000000000001';
  const bea = '00000000-0000-0000-0000-000000000002';
  const firstClaim = '10000000-0000-0000-0000-000000000001';
  const nextClaim = '10000000-0000-0000-0000-000000000002';
  const retryClaim = '10000000-0000-0000-0000-000000000003';
  await db.exec(`
    insert into auth.users values
      ('${alex}', 'alex@example.invalid', now()), ('${bea}', 'bea@example.invalid', now());
    insert into profiles values ('${alex}', 'Alex', 'alex'), ('${bea}', 'Bea', null);
    insert into seasons values
      ('winter', 'Winter', true, true), ('cup', 'Cup', true, false), ('2026-test', 'Test', false, false);
    insert into matches (id, season_id, match_at) values
      ('first', 'winter', now() + interval '2 hours'),
      ('boundary', 'cup', now() + interval '23 hours 59 minutes'),
      ('outside', 'cup', now() + interval '24 hours 1 minute'),
      ('own', 'winter', now() + interval '4 hours'),
      ('test', '2026-test', now() + interval '1 hour'),
      ('played', 'winter', now() - interval '1 minute');
    insert into match_players values ('own', 'alex', 1);
    insert into predictions values ('first', '${bea}'), ('boundary', '${bea}');
  `);

  const claim = async token => (await db.query(
    'select * from public.claim_due_email_notification_deliveries($1, 1)', [token],
  )).rows;
  const bundle = await claim(firstClaim);
  assert.deepEqual(bundle.map(job => job.match_id), ['first', 'boundary']);
  assert.ok(bundle.every(job => job.recipient_email === 'alex@example.invalid'));
  assert.equal(bundle[0].idempotency_key, bundle[1].idempotency_key);
  const single = await claim(nextClaim);
  assert.deepEqual(single.map(job => [job.recipient_email, job.match_id]), [['bea@example.invalid', 'own']]);

  const jobIds = bundle.map(job => job.job_id);
  const complete = (ids, token, success) => db.query(
    "select public.complete_email_notification_delivery($1, $2, $3, 'provider-id', null)",
    [ids, token, success],
  );
  await assert.rejects(complete([...jobIds, -1], firstClaim, true), /nicht gefunden/);
  assert.deepEqual((await db.query(
    'select distinct status from private.email_notification_queue where id = any($1)', [jobIds],
  )).rows, [{ status: 'processing' }]);
  await complete(jobIds, firstClaim, false);
  assert.deepEqual(await claim(retryClaim), []);

  // A newly due match waits while the original payload is retried under its own key.
  await db.exec(`
    insert into matches (id, season_id, match_at) values ('new', 'winter', now() + interval '23 hours');
    update private.email_notification_queue set scheduled_for = now() where status = 'pending';
  `);
  const retry = await claim(retryClaim);
  assert.deepEqual(retry.map(job => job.job_id).sort(), [...jobIds].sort());
  assert.ok(retry.every(job => job.idempotency_key === bundle[0].idempotency_key));
  assert.deepEqual(await claim(nextClaim), []);
  await complete(jobIds, retryClaim, true);
  assert.deepEqual((await db.query(
    'select distinct status, provider_message_id from private.email_notification_queue where id = any($1)', [jobIds],
  )).rows, [{ status: 'sent', provider_message_id: 'provider-id' }]);
  assert.deepEqual((await claim(nextClaim)).map(job => job.match_id), ['new']);

  assert.deepEqual((await db.query(`
    select has_function_privilege('anon', 'public.claim_due_email_notification_deliveries(uuid, integer)', 'execute') as anon_claim,
           has_function_privilege('authenticated', 'public.complete_email_notification_delivery(bigint[], uuid, boolean, text, text)', 'execute') as user_complete
  `)).rows, [{ anon_claim: false, user_complete: false }]);
});

test('calendar delivery keeps a personal duration through retries, moves and cancellations', {
  skip: !process.env.PGLITE_MODULE && 'Requires local PGlite',
}, async t => {
  const db = await createNotificationDb(t);
  const original = readMigration('20261029120000_account_email_notifications.sql');
  await db.exec(original.match(/create table private\.email_notification_preferences \([\s\S]*?\n\);/)[0]);
  await db.exec(`
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('test.user_id', true), '')::uuid $$;
    alter table profiles add column app_role text;
    alter table private.email_notification_preferences add column calendar_invitation_enabled boolean not null default true;
    alter table private.email_notification_queue alter column match_id drop not null;
    alter table private.email_notification_queue add column calendar_sequence integer;
    alter table private.email_notification_queue drop constraint email_notification_queue_notification_type_check;
  `);
  const calendars = readMigration('20261029190000_match_calendar_invitations.sql');
  await db.exec(calendars.match(/create or replace function private\.email_notification_enabled\([\s\S]*?\n\$\$;/)[0]);
  const hallCode = readMigration('20261203200000_hall_code_email.sql');
  await db.exec(hallCode.split('-- The eligible audience')[0].replace(/^begin;/, ''));
  await db.exec(`
    create function public.get_claimed_calendar_notifications(uuid) returns table (job_id bigint)
      language sql as $$ select null::bigint where false $$;
  `);
  await db.exec(readMigration('20261030130000_calendar_mail_is_update.sql'));
  await db.exec(readMigration('20261210130000_personal_calendar_duration.sql'));

  const alex = '00000000-0000-0000-0000-000000000001';
  const bea = '00000000-0000-0000-0000-000000000002';
  const tipper = '00000000-0000-0000-0000-000000000003';
  const firstClaim = '10000000-0000-0000-0000-000000000001';
  const retryClaim = '10000000-0000-0000-0000-000000000002';
  const nextClaim = '10000000-0000-0000-0000-000000000003';
  await db.exec(`
    insert into auth.users values ('${alex}', 'alex@example.invalid', now()),
      ('${bea}', 'bea@example.invalid', now()), ('${tipper}', 'tipper@example.invalid', now());
    insert into profiles values ('${alex}', 'Alex', 'alex', 'player'),
      ('${bea}', 'Bea', 'bea', 'player'), ('${tipper}', 'Tipper', null, 'tipper');
    insert into private.email_notification_preferences (user_id, result_entry_enabled, hall_code_mail_enabled)
      values ('${alex}', false, true);
    insert into matches (id, match_at, betting_open) values ('match', '2026-12-10 17:00+00', false);
    insert into private.email_notification_queue
      (notification_type, recipient_user_id, match_id, training_session_id, calendar_sequence,
       source_match_at, scheduled_for, dedupe_key, attempt_count)
    values
      ('calendar_invitation', '${alex}', 'match', null, 0, '2026-12-10 17:00+00', now(), 'match-alex', 0),
      ('calendar_invitation', '${bea}', 'match', null, 0, '2026-12-10 17:00+00', now(), 'match-bea', 0),
      ('calendar_invitation', '${alex}', null, 1, 0, '2026-12-10 17:00+00', now(), 'training-alex', 0),
      ('calendar_invitation', '${alex}', null, 2, 0, '2026-12-10 17:00+00', now(), 'legacy-alex', 1);
  `);
  const login = id => db.query("select set_config('test.user_id', $1, false)", [id]);
  const setExtraTime = async enabled => (await db.query(
    'select public.update_my_calendar_extra_time_preference($1) as preferences', [enabled],
  )).rows[0].preferences;
  await login(tipper);
  await assert.rejects(setExtraTime(true), /Kein Spielerkonto/);
  await login(alex);
  const preferences = await setExtraTime(true);
  assert.equal(preferences.calendarExtraTime, true);
  assert.equal(preferences.resultEntry, false);
  assert.equal(preferences.hallCodeMail, true);
  await login(bea);
  assert.equal((await db.query(
    'select public.get_my_email_notification_preferences() as preferences',
  )).rows[0].preferences.calendarExtraTime, false);

  async function claimCalendars(token) {
    const jobs = (await db.query('select * from public.claim_due_email_notification_deliveries($1, 25)', [token])).rows;
    const metadata = (await db.query('select * from public.get_claimed_calendar_notifications($1)', [token])).rows;
    return new Map(jobs.map(job => [job.idempotency_key, metadata.find(row => row.job_id === job.job_id)]));
  }
  const complete = (job, token, success) => db.query(
    "select public.complete_email_notification_delivery($1, $2, $3, 'provider-id', null)",
    [[job.job_id], token, success],
  );
  const first = await claimCalendars(firstClaim);
  for (const [key, duration] of [['match-alex', 75], ['match-bea', 60], ['training-alex', 75], ['legacy-alex', 60]]) {
    assert.equal(first.get(key).duration_minutes, duration);
    await complete(first.get(key), firstClaim, key !== 'match-alex');
  }

  await login(alex);
  assert.equal((await setExtraTime(false)).calendarExtraTime, false);
  await db.exec("update private.email_notification_queue set scheduled_for = now() where dedupe_key = 'match-alex'");
  const retry = (await claimCalendars(retryClaim)).get('match-alex');
  assert.deepEqual(retry, first.get('match-alex'));
  await complete(retry, retryClaim, true);

  await db.exec(`
    insert into private.email_notification_queue
      (notification_type, recipient_user_id, match_id, training_session_id, calendar_sequence,
       source_match_at, scheduled_for, dedupe_key)
    values
      ('calendar_invitation', '${alex}', 'match', null, 1, '2026-12-10 18:00+00', now(), 'match-alex-moved'),
      ('calendar_cancellation', '${alex}', null, 1, 1, '2026-12-10 17:00+00', now(), 'training-alex-cancelled');
  `);
  const next = await claimCalendars(nextClaim);
  const move = next.get('match-alex-moved');
  assert.equal(move.duration_minutes, 60);
  assert.equal(move.calendar_uid, first.get('match-alex').calendar_uid);
  assert.equal(move.calendar_sequence, 1);
  assert.equal(move.is_update, true);
  assert.equal(next.get('training-alex-cancelled').duration_minutes, 75);

  assert.deepEqual((await db.query(`
    select has_function_privilege('anon', 'public.update_my_calendar_extra_time_preference(boolean)', 'execute') as anon_update,
           has_function_privilege('authenticated', 'public.get_claimed_calendar_notifications(uuid)', 'execute') as user_read
  `)).rows, [{ anon_update: false, user_read: false }]);
});
