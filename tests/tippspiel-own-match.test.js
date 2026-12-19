const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'js', 'tippspiel.js'), 'utf8');
const style = ['style.css', 'tipp.css'].map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');
const migration = fs.readFileSync(
  path.join(root, 'supabase', 'migrations', '20261020170000_prevent_own_match_predictions.sql'),
  'utf8'
);
const passiveCountMigration = fs.readFileSync(
  path.join(root, 'supabase', 'migrations', '20261026170000_prediction_leaderboard_passive_count.sql'),
  'utf8'
);

function fn(name) {
  const match = source.match(new RegExp(`  function ${name}\\([^]*?\\n  }`));
  assert.ok(match, name);
  return match[0];
}

test('PadelTipp uses the authenticated profile player for blue names and own-match locking', () => {
  const state = { profile: { player_id: 'a' } };
  const context = vm.createContext({ state, escapeHtml: value => String(value) });
  vm.runInContext([fn('isMatchOfPlayer'), fn('isOwnMatch'), fn('renderTeam'), fn('getStatusChip')].join('\n'), context);

  const ownMatch = {
    team1: { playerIds: ['a', 'b'] },
    team2: { playerIds: ['c', 'd'] }
  };
  assert.equal(context.isOwnMatch(ownMatch), true);
  assert.equal(context.isOwnMatch({ team1: { playerIds: ['x'] }, team2: { playerIds: ['y'] } }), false);
  assert.match(
    context.renderTeam({ playerIds: ['a', 'b'], spieler: ['Spieler A', 'Spieler B'] }),
    /class="prediction-player match-player is-authenticated-player player-profile-link" href="\.\.\/\?spielerprofil=a"[^>]*>Spieler A<\/a>/
  );
  assert.equal(context.getStatusChip({ isOwn: true }).label, 'Eigene Partie');
  assert.equal(context.getStatusChip({ isOwn: true, actualValue: '2:0', passivePoints: NaN }).label, 'Eigene Partie');
  assert.equal(context.getStatusChip({ isOwn: true, passivePoints: 2 }).label, 'Eigene Partie');
  assert.equal(context.getStatusChip({ isOwn: true, isCancelled: true, actualValue: '2:0', passivePoints: 2 }).label, 'Ohne Wertung');
  assert.match(source, /state\.session\?\.user\?\.id === entry\.user_id \? 'authenticated-player-highlight'/);
  assert.doesNotMatch(source, /entry\.user_id \? 'viewer-highlight'/);
  assert.match(style, /\.prediction-player\.is-authenticated-player \{ color: var\(--accent2\); \}/);
});

test('passive tips show the credited prediction and points for the player’s own team', () => {
  const state = {
    profile: { player_id: 'c' },
    matchFloorPredictions: new Map([['m1', new Map([
      [1, { prediction: '2:1', awarded_points: 2 }],
      [2, { prediction: '1:2', awarded_points: 0 }]
    ])]])
  };
  const context = vm.createContext({ state });
  vm.runInContext([fn('getOwnMatchPassiveTip'), fn('getStatusChip')].join('\n'), context);
  const match = { id: 'm1', team1: { playerIds: ['a', 'b'] }, team2: { playerIds: ['c', 'd'] } };
  const status = () => {
    const ownTip = context.getOwnMatchPassiveTip(match);
    return context.getStatusChip({ isOwn: true, actualValue: '2:0', passivePoints: ownTip?.awarded_points });
  };
  assert.equal(context.getOwnMatchPassiveTip(match).prediction, '1:2');
  assert.equal(status().label, 'Eigene · +0');
  state.profile.player_id = 'a';
  assert.equal(status().label, 'Eigene · +2');
  assert.equal(status().classes, 'is-locked is-own-match');
  state.profile.player_id = 'x';
  assert.equal(context.getOwnMatchPassiveTip(match), null);
});

test('ranking exposes passive own-match points as a separate blue value', () => {
  const page = fs.readFileSync(path.join(root, 'tipp', 'index.html'), 'utf8');

  assert.match(passiveCountMigration, /false as is_passive/);
  assert.match(passiveCountMigration, /true,\s+floor\.awarded_points/);
  assert.match(passiveCountMigration, /count\(entry\.match_id\) filter \(where entry\.is_passive\) as passive_count/);
  assert.match(page, /<th class="col-games">[\s\S]*?data-prediction-ranking-sort="predictions"[\s\S]*?<th class="col-passive">[\s\S]*?Passive Punkte erklären[\s\S]*?prediction-ranking-passive-help/);
  assert.doesNotMatch(page, /data-prediction-ranking-sort="exact"/);
  assert.doesNotMatch(page, /Teilnehmer mit Tippwertung/);
  assert.match(style, /\.prediction-ranking-table\.compact \.col-passive \{ display: none; \}/);
  assert.match(style, /\.prediction-ranking-table\.compact \.col-bonus \{ display: none; \}/);
  assert.match(style, /\.prediction-ranking-table\.compact \.prediction-table-label-short \{ display: inline; \}/);
  assert.match(page, /data-prediction-ranking-sort="points" aria-label="Gesamt"[^]*?aria-hidden="true">Ω/);
  assert.match(page, /data-prediction-ranking-view="compact"[\s\S]*?data-prediction-ranking-view="expanded"/);
  assert.match(style, /\.prediction-ranking-table\.expanded \.prediction-company-badge \{ display: none; \}/);
  assert.match(style, /table\.prediction-ranking-table tbody td:is\(\.col-games, \.col-passive, \.col-bonus\)\s*\{\s*color: var\(--accent2\);/);
  assert.match(source, /getLeaderboardPassivePoints\(entry\)/);
  const context = vm.createContext({});
  vm.runInContext([fn('getLeaderboardActiveTipPoints'), fn('getLeaderboardPassivePoints')].join('\n'), context);
  assert.equal(context.getLeaderboardPassivePoints({ points: 16, bonus_points: 4, exact_count: 2, tendency_count: 1 }), 2);
});

test('prediction ranking displays and sorts by active tip points with the exact-to-scored ratio', () => {
  const entry = {
    user_id: 'active', display_name: 'Alex Beispiel', predictions_count: 22, scored_count: 6, passive_count: 2,
    exact_count: 1, tendency_count: 2, near_count: 1, bonus_points: 4, points: 15
  };
  const moreTips = { user_id: 'more', display_name: 'More', scored_count: 7, tendency_count: 3, bonus_points: 14, points: 20 };
  const passiveOnly = { user_id: 'passive', display_name: 'Passive', scored_count: 1, passive_count: 1, points: 2 };
  const body = {};
  const elements = { 'prediction-ranking-body': body, 'prediction-ranking-empty': {} };
  const context = vm.createContext({
    state: { leaderboard: [moreTips, entry, passiveOnly], benchmarkLeaderboard: [], leaderboardSortMode: 'predictions' },
    document: { getElementById: id => elements[id] },
    window: { PadelTable: { getRankingRowPositions() {}, updateSortHeaders() {}, animateRankingRows() {} } },
    escapeHtml: String,
    renderPredictionAccountBadges: () => '',
    renderPredictionRankReference: () => '',
    renderEmptySeasonActions: () => {}
  });
  vm.runInContext([
    'getScoredPredictionCount', 'getPredictionLeaderboardSortValue', 'getSortedPredictionLeaderboard',
    'getLeaderboardActiveTipPoints', 'getLeaderboardPassivePoints', 'renderPredictionRankingValue',
    'insertBenchmarkRows', 'renderLeaderboard'
  ].map(fn).join('\n'), context);

  context.renderLeaderboard();
  assert.match(body.innerHTML, /<span class="pname">Alex Beispiel<\/span>/);
  assert.doesNotMatch(body.innerHTML, /pname-short/);
  assert.deepEqual([...body.innerHTML.matchAll(/data-ranking-entry="([^"]+)"/g)].map(match => match[1]), ['active', 'more', 'passive']);
  assert.deepEqual([...body.innerHTML.matchAll(/<td class="col-games">[^\n]*?<small>(\d+\/\d+)<\/small>(\d+)/g)].map(match => match.slice(1)), [
    ['1/4', '9'], ['0/7', '6'], ['0/0', '0']
  ]);
  assert.equal(context.getPredictionLeaderboardSortValue(entry, 'passive'), 2);
  assert.equal(context.getPredictionLeaderboardSortValue(entry, 'bonus'), 4);
  assert.equal(context.getPredictionLeaderboardSortValue(entry, 'points'), 15);
  assert.match(context.renderPredictionRankingValue(2, 0, 'eigene Partien', 'passive Punkte'), /<small>2<\/small>0/);
  assert.match(context.renderPredictionRankingValue(0, 0, 'Bonusfragen', 'Bonuspunkte'), /<small>0<\/small>0/);
  assert.match(context.renderPredictionRankingValue(null, 0, 'Bonusfragen', 'Bonuspunkte'), /<small>–<\/small>0/);
});

test('database blocks own tips and calculates passive scores in both formats', { skip: !process.env.PGLITE_MODULE }, async t => {
  const { PGlite } = require(process.env.PGLITE_MODULE);
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create schema auth; create schema private;
    create role anon; create role authenticated;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create function private.user_email_is_confirmed(uuid) returns boolean language sql stable as $$ select true $$;
    create function private.match_forecast_mode(text) returns text language sql stable as $$ select 'preview'::text $$;
    create function private.get_match_forecast_state(text,uuid) returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create table public.players(id text primary key);
    create table public.seasons(id text primary key, predictions_enabled boolean not null default true);
    create table public.profiles(
      id uuid primary key,
      display_name text not null,
      player_id text unique references public.players(id)
    );
    create table public.matches(
      id text primary key,
      season_id text not null references public.seasons(id),
      format text not null default 'best-of-three',
      result_details text,
      actual_sets text,
      cancelled_at timestamptz,
      betting_open boolean not null default true,
      match_at timestamptz,
      competition_stage text not null default 'league',
      winner smallint
    );
    create table public.match_players(
      match_id text references public.matches(id),
      player_id text references public.players(id),
      team smallint,
      position smallint,
      primary key(match_id,player_id)
    );
    create table public.predictions(
      user_id uuid references public.profiles(id),
      match_id text references public.matches(id),
      prediction text not null,
      updated_at timestamptz not null default now(),
      primary key(user_id,match_id)
    );
    alter table public.predictions enable row level security;
    grant usage on schema public, auth, private to authenticated;
    grant select on public.profiles, public.matches, public.seasons, public.match_players to authenticated;
    grant select, insert, update on public.predictions to authenticated;
  `);
  await db.exec(migration);
  await db.exec(passiveCountMigration);
  await db.exec(`
    insert into players values ('a'),('b'),('c'),('d');
    insert into seasons values ('season',true);
    insert into profiles values
      ('00000000-0000-0000-0000-000000000001','Spieler A','a'),
      ('00000000-0000-0000-0000-000000000002','Spieler B','b'),
      ('00000000-0000-0000-0000-000000000003','Spieler C','c'),
      ('00000000-0000-0000-0000-000000000004','Spieler D','d'),
      ('00000000-0000-0000-0000-000000000011','Tipper 1',null),
      ('00000000-0000-0000-0000-000000000012','Tipper 2',null),
      ('00000000-0000-0000-0000-000000000013','Tipper 3',null),
      ('00000000-0000-0000-0000-000000000014','Ohne Tipp',null);
    insert into matches(id,season_id,actual_sets,winner,betting_open) values
      ('all-four','season','2:0',1,false),
      ('includes-zero','season','2:0',1,false);
    insert into matches(id,season_id,match_at) values ('open','season',now()+interval '1 day');
    insert into match_players
      select match_id, player_id, team, position
      from (values ('a',1,1),('b',1,2),('c',2,1),('d',2,2)) as players(player_id,team,position)
      cross join (values ('all-four'),('includes-zero'),('open')) as matches(match_id);
    insert into predictions values
      ('00000000-0000-0000-0000-000000000011','all-four','2:0',now()),
      ('00000000-0000-0000-0000-000000000012','all-four','2:0',now()),
      ('00000000-0000-0000-0000-000000000013','all-four','2:0',now()),
      ('00000000-0000-0000-0000-000000000011','includes-zero','2:0',now()),
      ('00000000-0000-0000-0000-000000000012','includes-zero','2:1',now()),
      ('00000000-0000-0000-0000-000000000013','includes-zero','1:2',now()),
      ('00000000-0000-0000-0000-000000000001','includes-zero','2:0',now());
  `);

  const leaderboard = (await db.query("select * from public.get_prediction_leaderboard('season')")).rows;
  const player = leaderboard.find(entry => entry.display_name === 'Spieler A');
  assert.equal(Number(player.points), 4);
  assert.equal(Number(player.predictions_count), 0);
  assert.equal(Number(player.scored_count), 2);
  assert.equal(Number(player.passive_count), 2);
  assert.equal(leaderboard.some(entry => entry.display_name === 'Ohne Tipp'), false);

  await db.exec(`
    create function private.is_benchmark_account(uuid) returns boolean language sql stable as $$
      select $1 = '00000000-0000-0000-0000-000000000014'::uuid
    $$;
    insert into matches(id,season_id,format,actual_sets,result_details,winner) values
      ('tied','season','best-of-three','2:1','6:2, 4:6 – 10:8',1),
      ('single','season','single-set','1:0','7:5',1);
    insert into match_players values ('tied','a',1,1);
    insert into predictions(user_id,match_id,prediction) values
      ('00000000-0000-0000-0000-000000000011','tied','2:0'),
      ('00000000-0000-0000-0000-000000000012','tied','0:2'),
      ('00000000-0000-0000-0000-000000000001','tied','2:0'),
      ('00000000-0000-0000-0000-000000000014','tied','2:0'),
      ('00000000-0000-0000-0000-000000000011','single','7:5'),
      ('00000000-0000-0000-0000-000000000012','single','6:4');
  `);
  await db.exec(fs.readFileSync(path.join(root,
    'supabase/migrations/20261112140000_best_of_three_passive_tip_from_average_sets.sql'), 'utf8'));
  const { rows: passiveTips } = await db.query(
    "select * from private.get_prediction_own_match_tips('season') order by match_id, team"
  );
  assert.deepEqual(passiveTips.map(tip => [tip.match_id, tip.team, tip.prediction, Number(tip.awarded_points)]), [
    ['all-four', 1, '2:0', 4], ['all-four', 2, '2:0', 4],
    ['includes-zero', 1, '2:1', 2], ['includes-zero', 2, '2:1', 2],
    ['single', 1, '6:4', 3], ['single', 2, '6:4', 3],
    ['tied', 1, '2:1', 4], ['tied', 2, '1:2', 0]
  ]);

  await db.query("select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false)");
  await assert.rejects(
    db.query("select public.submit_match_quick_prediction('open','2:0')"),
    /Eigene Partien/
  );

  await db.exec('set role authenticated');
  await assert.rejects(
    db.exec("insert into public.predictions values ('00000000-0000-0000-0000-000000000001','open','2:0',now())"),
    /row-level security policy/
  );
});

test('single-set tips with the right winner and game difference earn three points', () => {
  const context = vm.createContext({});
  vm.runInContext([fn('getPredictionWinner'), fn('getPredictionPoints')].join('\n'), context);
  assert.equal(context.getPredictionPoints('6:4', '6:4', 'single-set'), 4);
  assert.equal(context.getPredictionPoints('7:5', '6:4', 'single-set'), 3);
  assert.equal(context.getPredictionPoints('4:6', '5:7', 'single-set'), 3);
  assert.equal(context.getPredictionPoints('6:2', '6:4', 'single-set'), 2);
  assert.equal(context.getPredictionPoints('4:6', '6:4', 'single-set'), 0);
  assert.equal(context.getPredictionPoints('2:1', '2:0'), 2);

  const migration = fs.readFileSync(
    path.join(root, 'supabase', 'migrations', '20261105160000_single_set_goal_difference_points.sql'),
    'utf8'
  );
  assert.equal((migration.match(/::integer then 3/g) || []).length, 3);
  assert.match(migration, /awarded_points in \(2, 3\) as is_tendency/);
  assert.match(source, /\(Number\(entry\?\.near_count\) \|\| 0\)/);
});
