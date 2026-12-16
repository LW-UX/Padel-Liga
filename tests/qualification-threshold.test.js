const assert = require('node:assert/strict');
const test = require('node:test');

const { simulateQualificationThreshold } = require('../js/qualification-threshold.js');

const players = count => Array.from({ length: count }, (_, index) => ({ name: `P${index + 1}`, points: 0 }));

test('ohne offene Partien gilt der tatsächliche Punktestand der Qualifikationsgrenze', () => {
  const result = simulateQualificationThreshold({
    players: [10, 9, 8, 7, 7, 3].map((points, index) => ({ name: `P${index + 1}`, points })),
    matches: [],
    places: 4
  });

  assert.equal(result.settled, true);
  assert.equal(result.runs, 1);
  assert.equal(result.expected, 7);
  assert.equal(result.low, 7);
  assert.equal(result.high, 7);
  // Platz 5 hat ebenfalls 7 Punkte, sicher ist man erst mit einem Punkt mehr.
  assert.equal(result.safe, 8);
});

test('gleiche Daten ergeben dank fester Zufallsfolge immer dieselbe Grenze', () => {
  const field = players(8);
  const matches = [
    { team1: ['P1', 'P2'], team2: ['P3', 'P4'], team1Probability: 0.6 },
    { team1: ['P5', 'P6'], team2: ['P7', 'P8'], team1Probability: 0.45 },
    { team1: ['P1', 'P5'], team2: ['P2', 'P6'], team1Probability: 0.5 },
    { team1: ['P3', 'P7'], team2: ['P4', 'P8'], team1Probability: 0.55 }
  ];
  const first = simulateQualificationThreshold({ players: field, matches, places: 4, sweepShare: 0.4 });
  const second = simulateQualificationThreshold({ players: field, matches, places: 4, sweepShare: 0.4 });

  assert.deepEqual(first, second);
  assert.equal(first.runs, 5000);
  assert.equal(first.settled, false);
  assert.ok(first.low <= first.expected && first.expected <= first.high);
  assert.ok(first.safe >= first.expected);
});

test('sichere Siege werden vollständig eingerechnet', () => {
  const result = simulateQualificationThreshold({
    players: players(4),
    matches: [{ team1: ['P1', 'P2'], team2: ['P3', 'P4'], team1Probability: 1 }],
    places: 2,
    sweepShare: 1
  });

  assert.equal(result.expected, 3);
  assert.equal(result.low, 3);
  assert.equal(result.high, 3);
  assert.equal(result.safe, 1);
});

test('ohne ausreichend Teilnehmer oder Qualifikationsplätze gibt es keine Grenze', () => {
  assert.equal(simulateQualificationThreshold({ players: players(3), matches: [], places: 4 }), null);
  assert.equal(simulateQualificationThreshold({ players: players(8), matches: [], places: 0 }), null);
});
