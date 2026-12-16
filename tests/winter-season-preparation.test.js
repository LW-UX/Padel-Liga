const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repositoryRoot = path.join(__dirname, '..');
function loadWindowScript(file) {
  const window = {};
  const source = fs.readFileSync(path.join(repositoryRoot, file), 'utf8');
  vm.runInNewContext(source, { window });
  return window;
}

test('the test season is hidden from pickers but remains available by direct URL', () => {
  const { PADEL_SEASONS } = loadWindowScript('data/seasons.js');
  const testSeason = PADEL_SEASONS.find(season => season.id === '2026-test');
  const app = fs.readFileSync(path.join(repositoryRoot, 'js/app.js'), 'utf8');
  const tipPage = fs.readFileSync(path.join(repositoryRoot, 'js/tipp-page.js'), 'utf8');

  assert.equal(testSeason.hidden, true);
  assert.match(app, /getAllSeasonOptions\(\)\.filter\(season => !season\.hidden\)/);
  assert.match(app, /getAllSeasonOptions\(\)\.find\(season => season\.id === requestedSeasonId\)/);
  assert.match(tipPage, /getAllSeasonOptions\(\)\.filter\(option => !option\.hidden\)/);
  assert.match(tipPage, /getAllSeasonOptions\(\)\.find\(option => option\.id === requested\)/);
});
