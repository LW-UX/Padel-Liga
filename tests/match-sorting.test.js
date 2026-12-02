const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
const style = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

test('match overview defaults to matchdays and exposes date sorting in the ranking position', () => {
  assert.match(html, /id="match-sort-toggle"[\s\S]*class="active" data-match-sort="matchday"[^>]*>.*Spieltage/);
  assert.match(html, /data-match-sort="date"[^>]*>.*Datum/);
  assert.match(app, /let matchSortMode = 'matchday'/);
  assert.match(app, /matchSortMode = 'matchday';[\s\S]*rankingSortMode = 'points'/);
  assert.match(app, /matchSortMode === 'date'[\s\S]*renderPartienByDate\(visibleMatches\)/);
});

test('recent matches, league and Final Four share score-detail hover and mobile click behavior', () => {
  for (const id of ['home-recent-matches', 'spielplan', 'final-four-spielplan']) {
    assert.match(html, new RegExp(`id="${id}" class="played-match-list\\b`));
  }
  assert.match(style, /\.played-match-list \.match-result-detail,\s*\.played-match-list \[data-match-result\]::after \{\s*opacity: var\(--match-result-detail-opacity, 0\)/);
  assert.match(style, /\.played-match-list:has\(\.match-card:is\(:hover, :focus-within\) :is\(\.match-result-detail, \[data-match-result\]\)\) \{\s*--match-result-detail-opacity: 1/);
  assert.match(app, /document\.querySelectorAll\('\.played-match-list'\)\.forEach\(matchList => \{/);
  assert.match(app, /matchList\.classList\.toggle\('played-details-visible'\)/);
});

test('date sorting keeps undated matches last in both directions and uses the matchday for cancellations', () => {
  const functions = [
    'isCancelledMatch', 'hasScheduledDateTime', 'getMatchSortDate', 'hasMatchSortDate',
    'compareMatchesBySchedule', 'applyMatchSortDirection', 'sortMatchesBySchedule'
  ].map(name => app.match(new RegExp(`^function ${name}\\([^]*?\\n\\}`, 'm'))?.[0] || '');
  const context = {
    matchSortDescending: false,
    getMatchdayInfo: day => day === 2 ? { startDate: '2026-06-01' } : null,
    compareMatchesByNumber: (a, b) => a.nr - b.nr,
  };
  vm.runInNewContext(`${functions.join('\n')}
    function compareMatchesByDateTime(a, b) {
      return getMatchSortDate(a).localeCompare(getMatchSortDate(b))
        || (a.uhrzeit || '99.99').localeCompare(b.uhrzeit || '99.99');
    }`, context);
  const matches = [
    { id: 'open-final', nr: 1, spieltag: 8, datum: null, uhrzeit: null },
    { id: 'later', nr: 2, datum: '2026-06-02', uhrzeit: '09.00' },
    { id: 'cancelled', nr: 5, spieltag: 2, cancelledAt: '2026-06-03' },
    { id: 'open-league', nr: 10, spieltag: 3, datum: '2026-05-01', uhrzeit: null },
    { id: 'earlier', nr: 1, datum: '2026-06-01', uhrzeit: '18.00' }
  ];
  const order = () => Array.from(context.sortMatchesBySchedule(matches), match => match.id);
  assert.deepEqual(order(), ['earlier', 'cancelled', 'later', 'open-league', 'open-final']);
  context.matchSortDescending = true;
  assert.deepEqual(order(), ['later', 'cancelled', 'earlier', 'open-final', 'open-league']);
});

test('a repeated click reverses the match order and switching starts ascending again', () => {
  const source = app.match(/function setMatchSort\(mode\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(source);
  const context = { matchSortMode: 'matchday', matchSortDescending: false, renderPartien: () => {} };
  vm.runInNewContext(`${source}; this.setMatchSort = setMatchSort;`, context);

  context.setMatchSort('matchday');
  assert.equal(context.matchSortDescending, true);
  context.setMatchSort('matchday');
  assert.equal(context.matchSortDescending, false);
  context.setMatchSort('matchday');
  context.setMatchSort('date');
  assert.equal(context.matchSortMode, 'date');
  assert.equal(context.matchSortDescending, false);
});

test('open scope includes scheduled matches without a result and excludes completed matches', () => {
  const source = app.match(/function matchesCurrentMatchScope\(match\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(source);

  const context = {
    matchScope: 'open',
    isViewerMatch: () => false,
    isCancelledMatch: match => Boolean(match.cancelledAt)
  };
  const matchesCurrentMatchScope = vm.runInNewContext(
    `(${source.replace('function matchesCurrentMatchScope', 'function')})`,
    context
  );

  assert.equal(matchesCurrentMatchScope({ sieger: null, datum: '2026-09-20', uhrzeit: '18.00' }), true);
  assert.equal(matchesCurrentMatchScope({ sieger: null, cancelledAt: '2026-10-08T12:00:00Z' }), false);
  assert.equal(matchesCurrentMatchScope({ sieger: 1, datum: null, uhrzeit: null }), false);
});
