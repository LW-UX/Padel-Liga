const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const migrations = path.resolve(__dirname, '../supabase/migrations');
const readMigration = file => fs.readFileSync(path.join(migrations, file), 'utf8');

test('public prediction ranking adds distinct bonus questions without changing the previous rows', {
  skip: !process.env.PGLITE_MODULE && 'Requires local PGlite'
}, async t => {
  const { PGlite } = require(process.env.PGLITE_MODULE);
  const db = new PGlite();
  t.after(() => db.close());
  const original = readMigration('20261105160000_single_set_goal_difference_points.sql')
    .match(/create function public\.get_prediction_leaderboard\(p_season_id text\)[^]*?\n\)/)[0];
  const ada = '00000000-0000-0000-0000-000000000001';
  const ben = '00000000-0000-0000-0000-000000000002';
  await db.exec(`
    create schema private;
    create role anon;
    create role authenticated;
    grant usage on schema private to anon;
    create table public.prediction_bonus_questions (id integer primary key, season_id text);
    create table public.prediction_bonus_selections (question_id integer, user_id uuid, answer text);
    ${original}
    language sql stable security definer as $$
      select name.user_id, name.display_name, false, false, null::text, false, null::text, null::integer,
        22::bigint, 5::bigint, 3::bigint, 0::bigint, 0::bigint, 2::bigint, 0::bigint, 16::bigint
      from (values ('${ada}'::uuid, 'Ada'), ('${ben}'::uuid, 'Ben')) as name(user_id, display_name)
      where p_season_id = 'winter' order by name.display_name desc
    $$;
    grant execute on function public.get_prediction_leaderboard(text) to anon, authenticated;
    insert into public.prediction_bonus_questions values (1, 'winter'), (2, 'winter'), (3, 'summer');
    insert into public.prediction_bonus_selections values
      (1, '${ada}', 'a'), (1, '${ada}', 'b'), (2, '${ada}', 'c'), (3, '${ada}', 'd');
  `);
  const query = "select * from public.get_prediction_leaderboard('winter')";
  const before = (await db.query(query)).rows;
  await db.exec(readMigration('20261130143000_prediction_leaderboard_bonus_count.sql'));
  await db.exec('set role anon');
  const after = (await db.query(query)).rows;
  assert.deepEqual(after.map(({ bonus_prediction_count, ...row }) => row), before);
  assert.deepEqual(after.map(row => [row.user_id, row.bonus_prediction_count]), [[ben, 0], [ada, 2]]);
  await assert.rejects(db.query("select * from private.get_prediction_leaderboard_without_bonus_count('winter')"), /permission denied/);
});
