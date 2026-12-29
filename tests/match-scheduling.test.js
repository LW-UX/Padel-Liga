const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const migration = fs.readFileSync(
  path.join(root, 'supabase', 'migrations', '20260909170000_global_elo_match_time.sql'),
  'utf8'
);
const account = fs.readFileSync(path.join(root, 'js', 'account.js'), 'utf8');
const tippspiel = fs.readFileSync(path.join(root, 'js', 'tippspiel.js'), 'utf8');

test('match scheduling rejects completed and pending matches but permits one-time-field rescheduling', () => {
  assert.match(migration, /selected_match\.actual_sets is not null or selected_match\.result_details is not null/);
  assert.match(migration, /proposal\.status = 'pending'/);
  assert.doesNotMatch(migration, /Die Partie ist bereits terminiert\./);
  assert.match(account, /data-match-schedule-toggle="\$\{escapeHtml\(task\.match_id\)\}">Termin ändern/);
});

test('unscheduled league matches retain their existing open betting behavior', () => {
  const predictionOpen = tippspiel.match(
    /function isPredictionOpen\(match\) \{[\s\S]*?(?=\n  function getPredictionWinner)/
  )?.[0] || '';
  assert.match(predictionOpen, /if \(!databaseMatch\.match_at\) return match\.sieger === null/);
  assert.match(predictionOpen, /new Date\(databaseMatch\.match_at\)\.getTime\(\) > Date\.now\(\)/);
});

test('waiting proposals remain visible but do not count as actionable tasks', () => {
  assert.match(account, /task\.task_type === 'review' \|\| task\.task_type === 'waiting'/);
  assert.match(account, /group\.key === 'review'\)\.tasks\.filter\(task => task\.task_type === 'review'\)/);
  assert.match(account, /Auf Bestätigung warten/);
});
