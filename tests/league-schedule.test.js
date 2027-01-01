const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateSchedule, checkSchedule, RULE_VERSION } = require('../tools/league-schedule');

function league(step = 20, seed = 1) {
  return { ruleVersion: RULE_VERSION, seed, players: Array.from({ length: 20 }, (_, i) =>
    ({ id: 'P' + i, planningElo: 800 + i * step })) };
}

test('draw uses exactly 20 distinct IDs and explicit planning values, seed and rules', () => {
  const input = league();
  for (const change of [{ seed: undefined }, { seed: -1 }, { seed: 2 ** 32 }, { ruleVersion: 'other' },
    { players: input.players.slice(1) }, { players: [...input.players, { id: 'extra', planningElo: 900 }] }]) {
    assert.throws(() => generateSchedule({ ...input, ...change }));
  }
  for (const change of [{ id: '' }, { id: 'P1' }, { planningElo: null, elo: 1000, startElo: 900 },
    { planningElo: 0 }, { planningElo: Infinity }, { planningElo: '1000' }]) {
    assert.throws(() => generateSchedule({ ...input, players: [{ ...input.players[0], ...change }, ...input.players.slice(1)] }));
  }
});

test('seed breaks ties reproducibly, independent of input order, official and season Elo', () => {
  const input = league(0);
  const original = structuredClone(input);
  const { report } = generateSchedule(input);
  assert.deepEqual(input, original);
  assert.deepEqual(report.players.filter(p => p.half === 'upper').map(p => p.id),
    ['P11', 'P14', 'P3', 'P19', 'P8', 'P15', 'P10', 'P1', 'P9', 'P4']);
  const reversed = input.players.reverse().map((p, i) => ({ ...p, elo: 900 + i, startElo: 1200 }));
  assert.deepEqual(generateSchedule({ ...input, players: reversed }).report, report);
  const other = generateSchedule({ ...input, seed: 0 }).report;
  assert.notDeepEqual(other.matchdays, report.matchdays);
  assert.notDeepEqual(other.players.filter(p => p.half === 'upper').map(p => p.id).sort(),
    report.players.filter(p => p.half === 'upper').map(p => p.id).sort());
  assert.ok(report.players.every(p => p.averageWinProbability === 0.5 && p.totalDifference === 0));
});

test('first draw has 30 doubles, six partners and twelve opponents, including former partners', () => {
  const input = league();
  const { report, status, tier } = generateSchedule(input);
  assert.equal(status, 'solved');
  assert.equal(tier, 12);
  assert.equal(report.ruleVersion, RULE_VERSION);
  assert.equal(report.seed, input.seed);
  assert.equal(report.matchdays.length, 6);
  assert.deepEqual(report.matchdays[0][0], { team1: ['P19', 'P4'], team2: ['P9', 'P16'],
    team1Elo: 970, team2Elo: 1022, difference: 52 });
  for (const day of report.matchdays) {
    assert.equal(day.length, 5);
    assert.deepEqual(day.flatMap(m => [...m.team1, ...m.team2]).sort(), input.players.map(p => p.id).sort());
  }
  assert.deepEqual(report.repeatedOpponents, []);
  assert.ok(report.players.some(p => p.partners.some(id => p.opponents.includes(id))));
  for (const p of report.players) {
    assert.equal(new Set(p.partners).size, 6);
    assert.equal(new Set(p.opponents).size, 12);
    assert.equal(p.upperCount + p.lowerCount, 12);
    assert.ok(p.upperCount >= 4 && p.lowerCount >= 4);
    assert.equal(p.planningElo, input.players.find(x => x.id === p.id).planningElo);
    const gaps = report.matchdays.map(day => {
      const match = day.find(m => [...m.team1, ...m.team2].includes(p.id));
      return (match.team1Elo - match.team2Elo) * (match.team1.includes(p.id) ? 1 : -1);
    });
    assert.equal(p.totalDifference, gaps.reduce((a, b) => a + b));
    const average = gaps.reduce((sum, gap) => sum + 1 / (1 + 10 ** (-gap / 500)), 0) / 6;
    assert.ok(Math.abs(p.averageWinProbability - average) < 1e-12);
  }
  assert.deepEqual(checkSchedule(input, report.matchdays), report);
});

test('eleven only after proof: the weakest player must face one of just five people each day', () => {
  const input = league(0, 2);
  // Best possible team 790. Two opponents at 1000 would exceed the 120 limit.
  input.players.forEach((p, i) => { p.planningElo = i === 0 ? 700 : i < 6 ? 850 : 1000; });
  const result = generateSchedule(input);
  assert.equal(result.tier, 11);
  const { checkpoint } = generateSchedule(input, { maxNodes: 10 });
  assert.equal(checkpoint.tier, 11);
  assert.deepEqual(generateSchedule(input, { checkpoint }).report, result.report);
  const { players, repeatedOpponents, checks } = result.report;
  assert.equal(players.find(p => p.id === 'P0').opponentCount, 11);
  assert.equal(repeatedOpponents.length * 2, players.filter(p => p.opponentCount === 11).length);
  assert.ok(repeatedOpponents.some(pair => pair.includes('P0')));
  assert.ok(Object.values(checks).every(status => status === 'BESTANDEN'));
  input.players[0].planningElo = 100;
  const impossible = generateSchedule(input);
  assert.equal(impossible.status, 'impossible');
  assert.equal(impossible.report, undefined);
});

test('timeout, cancellation and serialized continuation keep the same search order across backtracking', () => {
  const input = league(30);
  const full = generateSchedule(input);
  let result = generateSchedule(input, { timeLimitMs: 0 });
  assert.equal(result.status, 'paused');
  assert.equal(result.tier, 12);
  let nodes = 0;
  while (result.status === 'paused') {
    const checkpoint = JSON.parse(JSON.stringify(result.checkpoint));
    const aborted = generateSchedule(input, { checkpoint, signal: AbortSignal.abort() });
    assert.equal(aborted.status, 'aborted');
    assert.deepEqual(aborted.checkpoint, checkpoint);
    assert.equal(aborted.report, undefined);
    result = generateSchedule(input, { checkpoint, maxNodes: 131 });
    assert.ok(result.nodes > 0);
    nodes += result.nodes;
    assert.ok(nodes <= full.nodes);
  }
  assert.equal(result.status, 'solved');
  assert.equal(nodes, full.nodes);
  assert.deepEqual(result.report, full.report);
  const { checkpoint } = generateSchedule(input, { maxNodes: 9 });
  assert.throws(() => generateSchedule(league(31), { checkpoint }), /Zwischenstand/);
  assert.throws(() => generateSchedule(league(30, 2), { checkpoint }), /Zwischenstand/);
  assert.throws(() => generateSchedule(input, { checkpoint: { ...checkpoint, tier: 11 } }), /Zwischenstand/);
});

test('checker recalculates both ratings and accepts 120 but rejects 120.1', () => {
  const input = league(0);
  const days = generateSchedule(input).report.matchdays;
  const match = days[0][0];
  const player = id => input.players.find(p => p.id === id);
  player(match.team1[1]).planningElo = 1200;
  match.difference = 999;
  match.team1Elo = -1;
  let report = checkSchedule(input, days);
  assert.equal(report.matchdays[0][0].difference, 120);
  assert.equal(report.checks.teamEloGap, 'BESTANDEN');
  player(match.team1[0]).planningElo = 801;
  player(match.team1[1]).planningElo = 1198;
  report = checkSchedule(input, days);
  assert.equal(report.matchdays[0][0].difference, 120.1);
  assert.equal(report.checks.teamEloGap, 'NICHT BESTANDEN');
  assert.equal(report.valid, false);
});

test('checker rejects missing, malformed, duplicated or unknown participants and repeated encounters', () => {
  const input = league();
  const days = generateSchedule(input).report.matchdays;
  function fails(plan, ...names) {
    const report = checkSchedule(input, plan);
    assert.equal(report.valid, false);
    assert.equal(report.tier, null);
    for (const name of names) assert.equal(report.checks[name], 'NICHT BESTANDEN', name);
  }
  fails(days.slice(1), 'sixDays', 'sixMatches');
  fails([days[0].slice(1), ...days.slice(1)], 'fiveMatchesPerDay', 'oncePerDay');
  fails(Array(6).fill(days[0]), 'uniquePartners', 'noThirdMeeting', 'atLeastElevenOpponents', 'fourPerHalf');
  const opponents = checkSchedule(input, days).players[0].opponents.slice(0, 10);
  input.players.forEach(p => { p.planningElo = opponents.includes(p.id) ? 1001 : 1000; });
  fails(days, 'fourPerHalf');
  for (const team1 of [null, ['P1'], ['P1', 'P1'], ['P1', 'unknown'], days[0][1].team1]) {
    days[0][0].team1 = team1;
    fails(days, 'oncePerDay');
  }
});
