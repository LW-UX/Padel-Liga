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
const appSource = fs.readFileSync(path.join(repositoryRoot, 'js/app.js'), 'utf8');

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

test('tournament games affect Elo and profiles but never league points', () => {
  assert.match(migration, /'semifinal', 'best-of-three'[\s\S]*false, true/);
  assert.match(migration, /'final_four', 'single-set'[\s\S]*false, true/);
  assert.match(migration, /match\.counts_for_elo/);
  assert.match(appSource, /getMatchStage\(match\) === 'semifinal'/);
  assert.match(appSource, /getMatchStage\(match\) === 'final-four'/);
});
