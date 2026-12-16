const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'js', 'tippspiel.js'), 'utf8');
const pageSource = fs.readFileSync(path.join(root, 'js', 'tipp-page.js'), 'utf8');
const pageHtml = fs.readFileSync(path.join(root, 'tipp', 'index.html'), 'utf8');
const style = fs.readFileSync(path.join(root, 'tipp.css'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20261030100000_prediction_overview.sql'), 'utf8');

function fn(name) {
  const match = source.match(new RegExp(`  (?:async )?function ${name}\\([^]*?\\n  }`));
  assert.ok(match, name);
  return match[0];
}

function createContext(databaseMatches = new Map(), matchFloorPredictions = new Map()) {
  const context = vm.createContext({
    state: { databaseMatches, matchFloorPredictions },
    window: { PadelMatchCourt: require('../js/match-court.js') },
    Date,
    Number,
    escapeHtml: value => String(value ?? ''),
    RACKET_ICON_SVG: '<path d="racket"/>',
    isPredictionTableMatchActive: match => match.notOpen !== true
  });
  vm.runInContext([
    fn('getActualSets'),
    fn('isCancelledMatch'),
    fn('compareMatchesByNumber'),
    fn('getLastConfirmedMatchId'),
    fn('renderPredictionTableCellContent'),
    fn('renderPredictionTableHiddenCell'),
    fn('renderPredictionTableRacket'),
    fn('isMatchOfPlayer'),
    fn('renderPredictionTableMatchCell')
  ].join('\n'), context);
  return context;
}

test('overview cells distinguish scored, hidden, passive, cancelled and missing tips', () => {
  const context = createContext(new Map([['m-2', { cancelled_at: '2026-10-01T10:00:00Z' }]]));
  const match = { id: 'm-1' };
  const cancelledMatch = { id: 'm-2' };

  const scored = context.renderPredictionTableMatchCell({ prediction: '2:1', points: 4 }, match);
  assert.match(scored, /is-exact/);
  assert.match(scored, /2:1<span class="prediction-table-points points-4">4<\/span>/);
  assert.match(context.renderPredictionTableMatchCell({ prediction: '2:0', points: 2 }, match), /prediction-table-points points-2">2</);

  const zero = context.renderPredictionTableMatchCell({ prediction: '0:2', points: 0 }, match);
  assert.match(zero, /is-zero/);
  assert.doesNotMatch(zero, /prediction-table-points/);
  const hidden = { prediction: null, is_tipped: true, points: null };
  assert.match(context.renderPredictionTableMatchCell(hidden, match, true), /is-hidden[^>]*>✓/);
  assert.match(context.renderPredictionTableMatchCell(hidden, match, false), /is-hidden[^>]*>–<\/td>/);
  assert.match(context.renderPredictionTableMatchCell({ is_passive: true, points: 2 }, match), /is-passive[^]*prediction-table-racket[^]*prediction-table-points is-passive">2</);
  assert.doesNotMatch(context.renderPredictionTableMatchCell({ prediction: '2:0', points: null }, cancelledMatch), /prediction-table-points/);
  assert.match(context.renderPredictionTableMatchCell(null, match), /is-empty[^>]*><\/td>/);
  // Geöffnete eigene Partien des Kontos zeigen bis zur Gutschrift den Schläger – auch in fremden Zeilen.
  const ownMatch = { id: 'm-3', team1: { playerIds: ['p-1', 'p-2'] }, team2: { playerIds: ['p-3', 'p-4'] } };
  assert.match(context.renderPredictionTableMatchCell(null, ownMatch, true, 'p-1'), /is-own-match[^>]*><span class="prediction-table-racket"/);
  assert.match(context.renderPredictionTableMatchCell(null, ownMatch, false, 'p-3'), /is-own-match/);
  assert.match(context.renderPredictionTableMatchCell(null, ownMatch, false, 'p-9'), /is-empty/);
  assert.match(context.renderPredictionTableMatchCell(null, { ...ownMatch, notOpen: true }, true, 'p-1'), /is-empty/);
  assert.match(context.renderPredictionTableMatchCell({ is_passive: true, points: 2 }, ownMatch, true, 'p-1'), /is-passive/);
});

for (const itemType of ['match', 'bonus']) {
  test(`saving a first ${itemType} tip updates an already loaded overview with a checkmark`, async () => {
    const userId = 'tipper';
    const match = { id: 'm-1' };
    const question = { question_id: 'q-1', max_selections: 1 };
    const itemId = itemType === 'match' ? match.id : question.question_id;
    const context = createContext();
    let rows = [];
    let saveError = { message: 'Save failed' };
    const save = () => {
      if (!saveError) rows = [{ user_id: userId, item_type: itemType, item_id: itemId, prediction: null, answers: null, is_tipped: true }];
      return { error: saveError };
    };
    Object.assign(context.state, {
      client: {
        from: () => ({ upsert: save }),
        rpc: async name => {
          if (name === 'save_prediction_bonus_answers') return save();
          if (name === 'get_prediction_overview') return { data: rows };
          assert.equal(name, 'get_prediction_leaderboard');
          return { data: rows.map(row => ({ user_id: row.user_id, predictions_count: 1 })) };
        }
      },
      season: { id: 'test', matches: [match] }, session: { user: { id: userId } },
      predictions: new Map(), saving: new Set(), bonusQuestions: [question], bonusAnswers: new Map(), bonusSaving: new Set(),
      tableRequested: true
    });
    Object.assign(context, {
      LEGACY_DATABASE_SEASON_IDS: {},
      isOwnMatch: () => false, isPredictionOpen: () => true, isBonusQuestionOpen: () => true,
      getPredictionOptions: () => ['2:1'],
      loadPublicData: () => context.loadLeaderboard('test'), loadBonusPredictions: () => {},
      renderMatches() {}, renderLeaderboard() {},
      render() {
        const entry = context.getPredictionTableEntry(userId, itemType, itemId);
        context.cell = itemType === 'match'
          ? context.renderPredictionTableMatchCell(entry, match, true)
          : context.renderPredictionTableBonusCell(entry, question, true);
      }
    });
    vm.runInContext([
      'loadPredictionTable', 'loadLeaderboard', 'savePrediction', 'saveBonusPrediction', 'getBonusAnswers',
      'getPredictionTableEntry', 'renderPredictionTableBonusCell'
    ].map(fn).join('\n'), context);

    await context.loadPredictionTable();
    const submit = itemType === 'match'
      ? () => context.savePrediction(match.id, '2:1')
      : () => context.saveBonusPrediction(question.question_id, 0, 'player');
    await submit();
    assert.match(context.cell, /is-empty/);

    saveError = null;
    await submit();
    assert.equal(context.state.leaderboard[0].user_id, userId);
    assert.match(context.cell, /aria-label="Getippt">✓<\/td>/);
  });
}

test('older responses cannot overwrite the refreshed tip overview or leaderboard', async () => {
  const context = createContext();
  const tip = { user_id: 'tipper', item_type: 'match', item_id: 'm-1' };
  const updatedResponses = new Map([
    ['get_prediction_overview', { data: [tip] }],
    ['get_prediction_leaderboard', { data: [{ user_id: tip.user_id, predictions_count: 1 }] }]
  ]);
  const resolveOlder = new Map();
  Object.assign(context.state, {
    season: { id: 'test' },
    client: {
      rpc(name) {
        if (resolveOlder.has(name)) return updatedResponses.get(name);
        return new Promise(resolve => resolveOlder.set(name, resolve));
      }
    }
  });
  Object.assign(context, { LEGACY_DATABASE_SEASON_IDS: {}, renderLeaderboard() {} });
  vm.runInContext(['loadPredictionTable', 'loadLeaderboard', 'getPredictionTableEntry'].map(fn).join('\n'), context);
  const older = Promise.all([context.loadPredictionTable(), context.loadLeaderboard('test')]);
  await Promise.all([context.loadPredictionTable(), context.loadLeaderboard('test')]);
  resolveOlder.forEach(resolve => resolve({ data: [] }));
  await older;

  assert.equal(context.getPredictionTableEntry(tip.user_id, tip.item_type, tip.item_id), tip);
  assert.equal(context.state.leaderboard[0].user_id, tip.user_id);
});

test('the racket tooltip shows the credited team tip and points on separate lines', () => {
  const match = { id: 'm-1' };
  const context = createContext(new Map(), new Map([[match.id, new Map([
    [1, { prediction: '2:1', awarded_points: 4 }],
    [2, { prediction: '1:2', awarded_points: 0 }]
  ])]]));

  const tooltip = points => context.renderPredictionTableMatchCell({ is_passive: true, points }, match)
    .match(/class="prediction-table-racket"[^>]*title="([^"]+)"/)?.[1];
  assert.equal(tooltip(4), 'Eigene Partie\u00a0 · \u00a0Ø-Tipp: 2:1\nautomatisch 4 Punkte');
  assert.equal(tooltip(0), 'Eigene Partie\u00a0 · \u00a0Ø-Tipp: 1:2\nautomatisch 0 Punkte');
});

test('both prediction tables share the auto-tip help and keep it usable after rows are replaced', () => {
  const entry = { user_id: 'benchmark', is_benchmark: true, display_name: 'Auto-Tipp' };
  const context = createContext();
  Object.assign(context.state, { leaderboard: [], benchmarkLeaderboard: [entry] });
  const rankingBody = {};
  const rankingElements = { 'prediction-ranking-body': rankingBody, 'prediction-ranking-empty': {} };
  context.document = { getElementById: id => rankingElements[id] };
  context.window.PadelTable = { getRankingRowPositions() {}, updateSortHeaders() {}, animateRankingRows() {} };
  context.renderEmptySeasonActions = () => {};
  vm.runInContext([
    'getPredictionAccountShortLabel', 'renderPredictionTableAccountCell', 'renderPredictionAccountBadges',
    'getScoredPredictionCount', 'getPredictionLeaderboardSortValue', 'getSortedPredictionLeaderboard',
    'getLeaderboardActiveTipPoints', 'getLeaderboardPassivePoints', 'renderPredictionRankingValue',
    'insertBenchmarkRows', 'renderLeaderboard'
  ].map(fn).join('\n'), context);
  context.renderLeaderboard();
  const autoTipButton = /<button class="help-icon"[^>]*aria-describedby="(prediction-table-autotip-help)"[^>]*data-prediction-help>\?<\/button>/;
  const overviewCell = context.renderPredictionTableAccountCell(entry);
  const [, tooltipId] = overviewCell.match(autoTipButton);
  assert.equal(rankingBody.innerHTML.match(autoTipButton)?.[0], overviewCell.match(autoTipButton)[0]);
  assert.doesNotMatch(rankingBody.innerHTML + overviewCell, /<svg/);
  assert.match(pageHtml, new RegExp(`id="${tooltipId}" role="tooltip" hidden>\\s*<p class="help-block"><strong>Auto-Tipp</strong>`));

  const tooltip = { hidden: true, offsetWidth: 260, offsetHeight: 75, style: {} };
  const wrap = { getBoundingClientRect: () => ({ left: 16, right: 374 }) };
  const overviewTable = {};
  const observed = [];
  const events = new Map();
  let onTableChange;
  const makeButton = () => ({
    isConnected: true,
    closest(selector) { return selector === '[data-prediction-help]' ? this : wrap; },
    contains: () => false,
    matches: () => false,
    getAttribute: () => tooltipId,
    setAttribute(name, value) { this[name] = value; },
    getBoundingClientRect: () => ({ left: 50, right: 64, top: 100, bottom: 114, width: 14 })
  });
  vm.runInNewContext(`${pageSource.match(/  function bindPredictionTableHelp\([^]*?\n  }/)[0]}\nbindPredictionTableHelp();`, {
    window: { innerHeight: 800, addEventListener() {} },
    document: {
      addEventListener: (type, handler) => events.set(type, handler),
      getElementById: id => id === tooltipId ? tooltip : null,
      querySelectorAll: selector => selector === '#prediction-ranking-body, #prediction-table' ? [rankingBody, overviewTable] : [],
      documentElement: { clientWidth: 390 }
    },
    MutationObserver: class {
      constructor(callback) { onTableChange = callback; }
      observe(target) { observed.push(target); }
    }
  });
  assert.deepEqual(observed, [rankingBody, overviewTable]);
  const firstButton = makeButton();
  events.get('pointerover')({ target: firstButton, pointerType: 'mouse' });
  assert.equal(tooltip.hidden, false);
  assert.equal(tooltip.style.left, '12px');
  events.get('pointerout')({ target: firstButton });
  assert.equal(tooltip.hidden, true);
  events.get('click')({ target: firstButton });
  assert.equal(firstButton['aria-expanded'], 'true');
  firstButton.isConnected = false;
  onTableChange();
  assert.equal(tooltip.hidden, true);

  const replacementButton = makeButton();
  replacementButton.matches = selector => selector === ':focus-visible';
  events.get('focusin')({ target: replacementButton });
  assert.equal(tooltip.hidden, false);
  events.get('keydown')({ key: 'Escape' });
  assert.equal(tooltip.hidden, true);
  assert.equal(replacementButton['aria-expanded'], 'false');
});

test('overview focus follows the latest played confirmed result, not the match number', () => {
  const context = createContext(new Map([
    ['partie-3', { actual_sets: '2:0', match_at: '2026-10-20T18:00:00Z' }],
    ['partie-5', { actual_sets: '2:1', match_at: '2026-10-10T18:00:00Z' }],
    ['partie-6', { actual_sets: '1:2', match_at: '2026-10-25T18:00:00Z', cancelled_at: '2026-10-26T10:00:00Z' }],
    ['partie-7', { match_at: '2026-10-28T18:00:00Z' }]
  ]));
  const matches = ['partie-3', 'partie-5', 'partie-6', 'partie-7'].map(id => ({ id }));
  assert.equal(context.getLastConfirmedMatchId(matches), 'partie-3');
  assert.equal(context.getLastConfirmedMatchId([{ id: 'partie-7' }]), null);
});

test('overview date sorting groups matches across matchdays using the official Berlin date', () => {
  const matches = [
    { id: 'partie-1', spieltag: 1, matchAt: '2026-11-20T18:00:00Z' },
    { id: 'partie-2', spieltag: 1, matchAt: '2026-11-15T18:00:00Z', notOpen: true },
    { id: 'partie-3', spieltag: 2 },
    { id: 'partie-4', spieltag: 2 },
    { id: 'partie-5', spieltag: 3, notOpen: true }
  ];
  const context = createContext(new Map([
    ['partie-1', { match_at: '2026-11-15T23:30:00Z', actual_sets: '2:0' }],
    ['partie-2', { match_at: null }],
    ['partie-3', { match_at: '2026-11-16T17:00:00Z' }],
    ['partie-4', { match_at: '2026-11-14T17:00:00Z' }],
    ['partie-5', { cancelled_at: '2026-11-02T12:00:00Z' }]
  ]));
  Object.assign(context.state, {
    season: { matches, matchdays: [{ spieltag: 3, startDate: '2026-11-12' }] },
    tableSortMode: 'date',
    tableSortDescending: false
  });
  Object.assign(context, {
    renderPredictionTableMatchHeader: (match, focus) => `<th data-match="${match.id}">${focus ? 'Fokus' : ''}</th>`,
    getPredictionAccountPlayerId: () => null,
    getPredictionTableEntry: () => null,
    getPredictionTableRowClass: () => '',
    renderPredictionTableAccountCell: () => '<th>Name</th>',
    renderPredictionTableTotals: () => '<td>Bonus</td><td>Gesamt</td>'
  });
  vm.runInContext([
    fn('getBerlinMatchAtParts'),
    fn('groupMatchesByDate'),
    fn('getPredictionTableMatches'),
    fn('getPredictionTableGroupPoints'),
    fn('getPredictionTableGroupBestPoints'),
    fn('renderPredictionMatchTable')
  ].join('\n'), context);
  const render = () => context.renderPredictionMatchTable([{ user_id: 'tipper' }]);
  const order = html => Array.from(html.matchAll(/data-match="([^"]+)"/g), match => match[1]);
  const ascending = render();
  assert.deepEqual(order(ascending), ['partie-4', 'partie-1', 'partie-3', 'partie-2', 'partie-5']);
  assert.match(ascending, /colspan="2" class="prediction-table-group">16\.11\./);
  assert.match(ascending, /data-match="partie-1">Fokus/);
  assert.match(ascending, /Ohne Termin/);
  assert.doesNotMatch(ascending, /Spieltag|Σ/);
  assert.equal(ascending.split('<tbody>')[1].match(/<td\b/g).length, matches.length + 2);

  context.state.tableSortDescending = true;
  assert.deepEqual(order(render()), ['partie-3', 'partie-1', 'partie-4', 'partie-5', 'partie-2']);
  const entryDates = context.groupMatchesByDate(matches, true, { useCancelledMatchday: true });
  assert.deepEqual(Array.from(entryDates.keys()), ['2026-11-16', '2026-11-14', '2026-11-12', null]);

  context.state.tableSortMode = 'matchday';
  context.state.tableSortDescending = false;
  const byMatchday = render();
  assert.deepEqual(order(byMatchday), ['partie-1', 'partie-2', 'partie-3', 'partie-4', 'partie-5']);
  assert.match(byMatchday, /class="prediction-table-group-total" title="Punkte Spieltag 1">Σ/);
  assert.match(byMatchday, /class="prediction-table-group-total is-not-open" title="Punkte Spieltag 3">Σ/);
});

test('tipping date sorting keeps the active competition phase first and undated league matches last', () => {
  const matches = [
    { id: 'partie-1', spieltag: 1, stage: 'league', sieger: 1, saetze: '2:0', matchAt: '2026-11-15T18:00:00Z' },
    { id: 'partie-2', spieltag: 2, stage: 'league', sieger: 2, saetze: '1:2', matchAt: '2026-11-14T18:00:00Z' },
    { id: 'partie-3', spieltag: 2, stage: 'league', cancelledAt: '2026-11-16T12:00:00Z' },
    { id: 'partie-4', spieltag: 3, stage: 'semifinal', matchAt: '2026-11-18T18:00:00Z' },
    { id: 'partie-5', spieltag: 3, stage: 'semifinal' }
  ];
  const context = createContext();
  context.state.season = { matches, competition: { regularScheduleLocked: true, tournamentMode: 'top8-semifinals' } };
  vm.runInContext([
    fn('getBerlinMatchAtParts'),
    fn('groupMatchesByDate'),
    fn('renderMatchGroup'),
    fn('renderMatchesByDate')
  ].join('\n'), context);
  const render = () => context.renderMatchesByDate(matches, match => `<article>${match.id}</article>`);
  const order = html => Array.from(html.matchAll(/<article>([^<]+)/g), match => match[1]);
  const ascending = render();
  assert.match(ascending, /^<section[^>]*><h3><span>Halbfinale/);
  assert.match(ascending, /Samstag, 14\. November/);
  assert.match(ascending, /Offen<\/span><span>Ohne Termin/);
  assert.deepEqual(order(ascending), ['partie-4', 'partie-5', 'partie-2', 'partie-1', 'partie-3']);
  context.state.sortDescending = true;
  assert.deepEqual(order(render()), ['partie-4', 'partie-5', 'partie-1', 'partie-2', 'partie-3']);
});

test('overview query hides tip values until the deadline on every call', () => {
  assert.match(migration, /match\.match_at is not null and match\.match_at <= now\(\)/);
  assert.match(migration, /case when scored\.is_visible then scored\.prediction end/);
  assert.match(migration, /now\(\) >= question\.lock_at as is_visible/);
  assert.match(migration, /case when bonus\.is_visible then bonus\.answers end/);
  assert.match(migration, /grant execute on function public\.get_prediction_overview\(text\) to anon, authenticated/);
});

test('mobile overview rows use player initials or the first letters of first and last name', () => {
  const context = vm.createContext({
    window: { PADEL_PLAYERS: [{ name: 'Ludwig W.', initials: 'LuW' }, { name: 'Marcel M.', initials: 'MzM' }] }
  });
  vm.runInContext(fn('getPredictionAccountShortLabel'), context);
  assert.equal(context.getPredictionAccountShortLabel({ display_name: 'Ludwig W', is_player: true }), 'LuW');
  assert.equal(context.getPredictionAccountShortLabel({ display_name: 'Marcel M', is_player: false }), 'MM');
  assert.equal(context.getPredictionAccountShortLabel({ display_name: 'Moritz Fischer', is_player: false }), 'MF');
  assert.equal(context.getPredictionAccountShortLabel({ display_name: 'Kontakt', is_player: false }), 'KO');
});

test('overview headers link active matches with teams and mute matches outside the tip window', () => {
  const now = Date.now();
  const context = vm.createContext({
    state: {
      season: { competition: { predictionsEnabled: true } },
      databaseMatches: new Map([
        ['played', { actual_sets: '2:0' }],
        ['scheduled', { betting_open: true, match_at: new Date(now + 86400000).toISOString() }],
        ['window', { betting_open: true }],
        ['started', { betting_open: false, match_at: new Date(now - 60000).toISOString() }],
        ['later', { betting_open: true }],
        ['closed', { betting_open: false }]
      ])
    },
    Date,
    isOutsidePreviewWindow: match => match.id === 'later',
    getActualPredictionValue: match => match.id === 'played' ? '2:0' : '',
    formatMatchDate: () => '–',
    renderPredictionTableTeams: () => 'Team 1 vs. Team 2',
    getMatchDetailHref: match => `/partie/${match.id}/`,
    escapeHtml: String
  });
  vm.runInContext([
    fn('getActualSets'),
    fn('isCancelledMatch'),
    fn('isPredictionTableMatchActive'),
    fn('renderPredictionTableMatchHeader')
  ].join('\n'), context);
  const team1 = { playerIds: ['a', 'b'], spieler: ['Ada', 'Ben'] };
  const team2 = { playerIds: ['c', 'd'], spieler: ['Chris', 'Dana'] };
  for (const id of ['played', 'scheduled', 'window', 'started']) {
    const header = context.renderPredictionTableMatchHeader({ id, sieger: null, team1, team2 }, false);
    assert.match(header, /<a class="prediction-table-match-link"/, id);
    assert.doesNotMatch(header, /is-not-open/, id);
  }
  for (const id of ['later', 'closed']) {
    const header = context.renderPredictionTableMatchHeader({ id, sieger: null, team1, team2 }, false);
    assert.doesNotMatch(header, /<a\b/, id);
    assert.match(header, /is-not-open/, id);
  }
  assert.doesNotMatch(context.renderPredictionTableMatchHeader({
    id: 'scheduled', sieger: null, team1, team2: { playerIds: [] }
  }, false), /<a\b/);
});

test('overview groups accent shared best scores after the first confirmed result and exclude the benchmark', () => {
  const completedMatches = [
    { id: 'partie-1' },
    { id: 'partie-2' }
  ];
  const context = createContext(new Map([
    ['partie-1', { actual_sets: '2:0' }],
    ['partie-2', { cancelled_at: '2026-11-05T18:00:00Z' }]
  ]));
  const points = new Map([
    ['tipper-1:partie-1', { points: 4 }],
    ['tipper-1:partie-2', { points: 0 }],
    ['tipper-2:partie-1', { points: 4 }],
    ['tipper-2:partie-2', { points: 0 }],
    ['benchmark:partie-1', { points: 8 }]
  ]);
  context.getPredictionTableEntry = (userId, type, itemId) => points.get(`${userId}:${itemId}`) || null;
  vm.runInContext([
    fn('getPredictionTableGroupPoints'),
    fn('getPredictionTableGroupBestPoints')
  ].join('\n'), context);

  const entries = [
    { user_id: 'tipper-1' },
    { user_id: 'tipper-2' },
    { user_id: 'benchmark', is_benchmark: true }
  ];
  assert.equal(context.getPredictionTableGroupBestPoints(entries, completedMatches), 4);
  assert.equal(context.getPredictionTableGroupBestPoints(entries, [...completedMatches, { id: 'partie-3' }]), 4);
  assert.equal(context.getPredictionTableGroupBestPoints(entries, [{ id: 'partie-3' }]), null);
  assert.equal(context.getPredictionTableGroupBestPoints(entries, [{ id: 'partie-2' }]), null);
  assert.equal(context.getPredictionTableGroupBestPoints(entries, []), null);
  context.state.databaseMatches.get('partie-1').cancelled_at = '2026-11-06T18:00:00Z';
  assert.equal(context.getPredictionTableGroupBestPoints(entries, completedMatches), null);
  assert.match(fn('renderPredictionMatchTable'), /prediction-table-group-score\$\{isBest \? ' is-best' : ''\}/);
  assert.match(style, /\.prediction-table-group-score\.is-best \{ color: var\(--accent\); font-weight: 600; \}/);
});
