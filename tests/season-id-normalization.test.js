const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
const tipPage = fs.readFileSync(path.join(root, 'js/tipp-page.js'), 'utf8');
const migration = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261012120000_normalize_season_ids.sql'),
  'utf8'
);

function loadWindowScript(file) {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), { window });
  return window;
}

test('season IDs and filenames use the sortable year-type schema', () => {
  const { PADEL_SEASONS } = loadWindowScript('data/seasons.js');
  const { PADEL_SEASON } = loadWindowScript('data/data-2026-sommer.js');
  const summer = PADEL_SEASONS.find(season => season.id === '2026-sommer');
  const winter = PADEL_SEASONS.find(season => season.id === '2026-winter');
  const testSeason = PADEL_SEASONS.find(season => season.id === '2026-test');

  assert.equal(summer.label, 'Sommer 2026');
  assert.equal(summer.shortLabel, 'So26');
  assert.equal(summer.route, 'so26');
  assert.equal(winter.shortLabel, 'Wi26');
  assert.equal(winter.route, 'wi26');
  assert.equal(testSeason.shortLabel, 'Test');
  assert.equal(testSeason.route, 'test');
  assert.match(summer.file, /^data\/data-2026-sommer\.js/);
  assert.equal(winter.default, true);
  assert.equal(PADEL_SEASON.id, '2026-sommer');
  assert.equal(summer.databaseId, '2026');
  assert.equal(winter.databaseId, 'winter-2026');
  assert.equal(testSeason.databaseId, 'test-2026');
  assert.match(testSeason.file, /^data\/data-2026-test\.js/);
  assert.deepEqual(
    JSON.parse(JSON.stringify(PADEL_SEASONS.filter(season => !season.hidden).map(season => season.id))),
    ['2026-sommer', '2026-winter', '2027-cup']
  );
});

test('season files contain only editorial content because matches, participants and Elo come from the database', () => {
  const { PADEL_SEASONS } = loadWindowScript('data/seasons.js');
  const allowedKeys = new Set(['id', 'label', 'articles', 'homeAnnouncement', 'matchdayBreaks', 'shortInfo', 'organizations']);
  for (const option of PADEL_SEASONS) {
    const { PADEL_SEASON } = loadWindowScript(option.file.split('?')[0]);
    assert.equal(PADEL_SEASON.id, option.id);
    assert.ok(option.databaseId, option.id);
    assert.deepEqual(Object.keys(PADEL_SEASON).filter(key => !allowedKeys.has(key)), [], option.id);
  }
});

test('season changes and cross-page links use the shared short-path routing', () => {
  assert.match(app, /PadelSeasonRouting\.normalizeCurrentUrl\('league'\)/);
  assert.match(tipPage, /PadelSeasonRouting\.normalizeCurrentUrl\('tipp'\)/);
  assert.match(app, /PadelSeasonRouting\.getSeasonUrl\(id, 'league'/);
  assert.match(app, /function closeSeasonDetailViews\(\)[\s\S]*?PadelMatchStatistics\.restore\(\);[\s\S]*?PadelLiveTicker\?\.close\(\);[\s\S]*?closePlayerProfile\(\{ immediate: true, restoreFocus: false, fromHistory: true \}\);/);
  assert.match(app, /PadelSeasonRouting\.getSeasonUrl\(id, 'league', \{[\s\S]*?clearDetails: true/);
  assert.match(app, /PadelSeasonRouting\.getSeasonUrl\(selectedSeason\.id, 'tipp'\)/);
  assert.match(tipPage, /PadelSeasonRouting\.getSeasonUrl\(option\.dataset\.seasonId, 'tipp'/);
  assert.match(tipPage, /disposeLigaDetailFrame\(\);[\s\S]*?PadelSeasonRouting\.getSeasonUrl\(option\.dataset\.seasonId, 'tipp', \{[\s\S]*?clearDetails: true/);
  assert.match(tipPage, /PadelSeasonRouting\.getSeasonUrl\(selected\.id, 'league'\)/);
});

test('season buttons use the full name on desktop and a short label on mobile', () => {
  const navigation = fs.readFileSync(path.join(root, 'js/site-navigation.js'), 'utf8');
  const routing = fs.readFileSync(path.join(root, 'js/season-routing.js'), 'utf8');
  assert.match(routing, /label\.textContent = season\.shortLabel \|\| season\.label/);
  assert.match(navigation, /routing\.setSeasonPickerLabel\(selectedSeason\)/);
  assert.match(navigation, /if \(desktop\.matches && selectedSeason\) seasonLabel\.textContent = selectedSeason\.label/);
  assert.match(navigation, /querySelector\('\.season-option-label'\)\.textContent = season\.label/);
  assert.match(app, /PadelSiteNavigation\?\.setSeasonOptions\(getSeasonOptions\(\), selectedSeason\)/);
  assert.match(tipPage, /PadelSiteNavigation\?\.setSeasonOptions\(getSeasonOptions\(\), selected\)/);
});

test('database migration renames every season and cascades all references', () => {
  assert.match(migration, /when '2026' then '2026-sommer'/);
  assert.match(migration, /when 'winter-2026' then '2026-winter'/);
  assert.match(migration, /when 'test-2026' then '2026-test'/);
  assert.match(migration, /when 'cup-2027' then '2027-cup'/);
  assert.equal((migration.match(/on update cascade/g) || []).length, 6);
  assert.match(migration, /where id in \('2026', 'winter-2026', 'test-2026', 'cup-2027'\)/);
  assert.match(migration, /where id in \('2026-sommer', '2026-winter', '2026-test', '2027-cup'\)/);
});
