const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const migration = fs.readFileSync(
  path.join(root, 'supabase', 'migrations', '20260909170000_global_elo_match_time.sql'),
  'utf8'
);
const app = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const account = fs.readFileSync(path.join(root, 'js', 'account.js'), 'utf8');
const tippspiel = fs.readFileSync(path.join(root, 'js', 'tippspiel.js'), 'utf8');
const style = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

test('season statistics expose boundaries and intermediate external Elo events', () => {
  const seasonApi = migration.match(
    /create or replace function public\.get_public_season\(p_season_id text\)[\s\S]*?(?=\n\$\$;)/
  )?.[0] || '';
  assert.match(seasonApi, /'eventType', 'season-start'/);
  assert.match(seasonApi, /'eventType', 'match'/);
  assert.match(seasonApi, /'eventType', 'season-end'/);
  assert.match(seasonApi, /'oldElo', change\.old_elo, 'elo', change\.new_elo, 'delta', change\.delta/);
  assert.match(seasonApi, /'currentElo', coalesce[\s\S]*order by current_match\.match_at desc, current_match\.id desc/);
  assert.match(seasonApi, /'interveningEvents'/);
  assert.match(seasonApi, /external_match\.season_id <> season\.id/);
  assert.match(seasonApi, /'matchAt', match\.match_at/);
  assert.doesNotMatch(seasonApi, /'time', match\.display_time|'date', match\.scheduled_date/);
  assert.match(app, /Zwischenzeitlich/);
  assert.match(app, /event\.seasonLabel \|\| event\.seasonId/);
  assert.match(style, /\.elo-tooltip-intervening/);
});

test('player profiles contain one global start plus real matches but no season boundaries', () => {
  const profileApi = migration.match(
    /create or replace function public\.get_player_profile\(p_player_id text\)[\s\S]*?(?=\n\$\$;)/
  )?.[0] || '';
  assert.match(profileApi, /player\.initial_elo/);
  assert.match(profileApi, /'initial'::text as event_type/);
  assert.match(profileApi, /change\.old_elo, change\.delta, 'match', match\.id/);
  assert.doesNotMatch(profileApi, /season-start|season-end/);
  assert.match(app, /\['initial', 'match', undefined\]\.includes\(item\.eventType\)/);
  assert.match(app, /player\.currentElo !== null[\s\S]*Number\.isFinite\(Number\(player\.currentElo\)\)/);
  assert.match(app, /historyEntry\.matchId === match\?\.id[\s\S]*historyEntry\.oldElo/);
});

test('clients use match_at as the only database match time and render Berlin local time', () => {
  assert.match(tippspiel, /\.select\('id, season_id, display_label, format, competition_stage, betting_open, actual_sets, result_details, match_at, cancelled_at'\)/);
  assert.doesNotMatch(tippspiel, /databaseMatch\.lock_at|databaseMatch\.scheduled_date|databaseMatch\.display_time/);
  assert.match(account, /p_match_at: buildMatchAtValue\(/);

  const formatterSource = app.match(
    /function getBerlinDateTimeParts\(value\) \{[\s\S]*?\n\}/
  )?.[0] || '';
  const formatBerlin = vm.runInNewContext(`(() => { ${formatterSource}\nreturn getBerlinDateTimeParts; })()`, { Intl, Date, Object, Number });
  assert.deepEqual(JSON.parse(JSON.stringify(formatBerlin('2026-07-01T16:30:00Z'))), {
    date: '2026-07-01',
    time: '18:30'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(formatBerlin('2026-12-01T17:30:00Z'))), {
    date: '2026-12-01',
    time: '18:30'
  });
});
