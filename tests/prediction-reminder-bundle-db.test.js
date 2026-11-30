const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const readMigration = name => fs.readFileSync(path.join(__dirname, '../supabase/migrations', name), 'utf8');

test('prediction delivery claims complete recipient bundles and retries them atomically', {
  skip: !process.env.PGLITE_MODULE && 'Requires local PGlite',
}, async t => {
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
