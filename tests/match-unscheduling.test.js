const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const tippspiel = fs.readFileSync(path.join(root, 'js', 'account.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('future and overdue match cards confirm and submit schedule deletion', () => {
  const taskBody = tippspiel.match(
    /function renderResultTaskBody\(task, groupKey\) \{[\s\S]*?(?=\n  function renderResultTaskCard)/
  )?.[0] || '';
  assert.match(taskBody, /groupKey === 'future'[\s\S]*data-match-unschedule/);
  assert.match(taskBody, /groupKey === 'past'[\s\S]*renderResultForm\(task, false, false, true, true\)/);
  assert.match(tippspiel, /allowUnschedule[\s\S]*data-match-unschedule[\s\S]*class="primary-button" type="submit"/);
  assert.doesNotMatch(tippspiel, /window\.confirm\('Soll der Termin/);
  assert.match(tippspiel, /data-match-unschedule[\s\S]*openUnscheduleDialog\(unscheduleButton\)/);
  assert.match(tippspiel, /data-unschedule-confirm[\s\S]*closeUnscheduleDialog\(\);[\s\S]*await handleUnscheduleMatch\(matchId, trigger\)/);
  assert.match(indexSource, /<dialog class=\"dialog\" id=\"unschedule-match-dialog\"[^>]*aria-describedby=\"unschedule-match-description\">/);
  assert.match(indexSource, /Soll der Termin dieser Partie wirklich gelöscht werden\?/);
  assert.match(indexSource, /data-unschedule-close>Abbrechen<\/button>[\s\S]*class=\"danger-button\"[^>]*data-unschedule-confirm>Termin löschen<\/button>/);
  assert.match(tippspiel, /state\.client\.rpc\('unschedule_match', \{ p_match_id: matchId \}\)/);
});
