const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repositoryRoot = path.join(__dirname, '..');
const migration = fs.readFileSync(
  path.join(repositoryRoot, 'supabase/migrations/20260902120000_season_tournament_automation.sql'),
  'utf8'
);
const finalFourTiebreakMigration = fs.readFileSync(
  path.join(repositoryRoot, 'supabase/migrations/20260909260000_final_four_games_won_tiebreak.sql'),
  'utf8'
);
const finalFourReplacementMigration = fs.readFileSync(
  path.join(repositoryRoot, 'supabase/migrations/20261015090000_summer_2026_final_four_replacement.sql'),
  'utf8'
);
const exclusiveChampionAchievementMigration = fs.readFileSync(
  path.join(repositoryRoot, 'supabase/migrations/20261015110000_exclusive_league_champion_achievement.sql'),
  'utf8'
);
const appSource = fs.readFileSync(path.join(repositoryRoot, 'js/app.js'), 'utf8');

test('tournament advancement waits for a locked and completed league schedule', () => {
  assert.match(migration, /selected_season\.regular_schedule_locked[\s\S]*league_match_count > 0[\s\S]*open_league_match_count = 0/);
  assert.match(migration, /where match\.season_id = p_season_id and match\.competition_stage = 'league' and match\.counts_for_ranking/);
  assert.match(migration, /create trigger matches_advance_tournament[\s\S]*after insert or update of actual_sets, winner/);
});

test('Summer seeds its final four from the frozen top four and awards players automatically', () => {
  assert.match(migration, /selected_season\.tournament_mode = 'direct_final_four'[\s\S]*'final_four', stats\.rank, stats\.player_id, stats\.rank/);
  assert.match(migration, /perform private\.populate_tournament_stage\(p_season_id, 'final_four', 'final_four'\)/);
  assert.match(migration, /perform private\.award_final_four_players\(p_season_id\)/);
  assert.match(migration, /perform private\.award_tournament_winner\(p_season_id\)/);
  assert.match(migration, /kind, title[\s\S]*'winner', 'Gewinner'/);
});

test('Winter freezes the top eight, promotes both winning pairs and preserves league order', () => {
  assert.match(migration, /selected_season\.tournament_mode = 'top8_semifinals'[\s\S]*'semifinal', stats\.rank, stats\.player_id, stats\.rank/);
  assert.match(migration, /member\.team = match\.winner/);
  assert.match(migration, /\(row_number\(\) over \(order by qualifier\.league_rank\)\)::smallint/);
  assert.match(migration, /qualified_from_match_id/);
});

test('Final4 winner uses wins, game difference, games won, and actual league rank', () => {
  assert.match(appSource, /b\.siege - a\.siege \|\|[\s\S]*b\.diff - a\.diff \|\|[\s\S]*b\.gamesWon - a\.gamesWon \|\|[\s\S]*a\.seed - b\.seed/);
  assert.doesNotMatch(appSource, /compareFinalFourHeadToHead|getFinalFourHeadToHeadWins/);
  assert.match(finalFourTiebreakMigration, /as games_won/);
  assert.match(finalFourTiebreakMigration, /order by finalist\.wins desc, finalist\.game_diff desc, finalist\.games_won desc, finalist\.seed/);
  assert.match(finalFourReplacementMigration, /order by finalist\.wins desc, finalist\.game_diff desc, finalist\.games_won desc,\s*finalist\.league_rank/);
  assert.match(appSource, /seed: leagueRanks\?\.get\(name\) \|\| index \+ 1/);
  assert.doesNotMatch(finalFourTiebreakMigration, /head_to_head|best_base/);
  assert.match(finalFourTiebreakMigration, /create or replace function private\.award_tournament_winner/);
  assert.match(finalFourTiebreakMigration, /commit;\s*$/);
});

test('league champions keep only the champion achievement', () => {
  assert.match(exclusiveChampionAchievementMigration,
    /create or replace function private\.award_tournament_winner/);
  assert.match(exclusiveChampionAchievementMigration,
    /delete from public\.player_achievements as achievement[\s\S]*achievement\.player_id = winner_player_id[\s\S]*achievement\.kind = 'final_four'/);
  assert.match(exclusiveChampionAchievementMigration,
    /using public\.player_achievements as champion[\s\S]*champion\.kind = 'winner'/);
  assert.match(exclusiveChampionAchievementMigration,
    /achievement\.player_id = 'ludwig_w'[\s\S]*achievement\.kind = 'final_four'/);
  assert.match(exclusiveChampionAchievementMigration, /commit;\s*$/);
});

test('tournament games affect Elo and profiles but never league points', () => {
  assert.match(migration, /'semifinal', 'best-of-three'[\s\S]*false, true/);
  assert.match(migration, /'final_four', 'single-set'[\s\S]*false, true/);
  assert.match(migration, /match\.counts_for_elo/);
  assert.match(appSource, /getMatchStage\(match\) === 'semifinal'/);
  assert.match(appSource, /getMatchStage\(match\) === 'final-four'/);
});

test('started follow-up rounds are protected and advancement is idempotent', () => {
  assert.match(migration, /target_match\.actual_sets is not null[\s\S]*public\.result_proposals[\s\S]*public\.predictions/);
  assert.match(migration, /raise exception 'Die bereits begonnene Partie % darf nicht neu besetzt werden\.'/);
  assert.match(migration, /on conflict \(season_id, stage, seed\) do nothing/g);
  assert.match(migration, /not exists \([\s\S]*achievement\.kind = 'final_four'/);
  assert.match(migration, /not exists \([\s\S]*achievement\.kind = 'winner'/);
});

test('public APIs expose competition stage and result format additively', () => {
  assert.match(migration, /'competition', jsonb_build_object\(/);
  assert.match(migration, /'qualificationPlaces', season\.qualification_places/);
  assert.match(migration, /'stage', replace\(match\.competition_stage/);
  assert.match(migration, /match_format text,[\s\S]*competition_stage text/);
});
