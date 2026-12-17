const test = require('node:test');
const assert = require('node:assert/strict');
const { teamHints, handednessFromPlayers, LIMITS } = require('../js/match-hints.js');

const league = {
  matches: 100, closeMatches: 30, regularSets: 200, cleanSetsWon: 30, cleanSetsLost: 30,
  returnGames: 100, breaks: 40
};
const quiet = {
  matches: 6, wins: 3, deciders: 1, deciderWins: 1, closeMatches: 2, closeSets: 1, closeSetWins: 0,
  set1Wins: 3, set2Played: 6, set2Wins: 3, lostSet1: 3, comebacks: 0,
  regularSets: 12, cleanSetsWon: 2, cleanSetsLost: 2,
  favoriteMatches: 2, favoriteWins: 2, underdogMatches: 2, underdogWins: 0,
  serviceGames: 10, serviceHeld: 7, returnGames: 20, breaks: 8,
  lateGames: 4, lateWon: 2, startGames: 6, startWon: 3
};
const players = [
  { playerId: 'a', displayName: 'Anna A.', team: 1 },
  { playerId: 'b', displayName: 'Ben B.', team: 1 },
  { playerId: 'c', displayName: 'Cleo C.', team: 2 },
  { playerId: 'd', displayName: 'Dan D.', team: 2 }
];
const preview = (stats, extra = {}) => ({
  availability: 'preview',
  players,
  playerHints: { league, players: { a: quiet, b: quiet, c: quiet, d: quiet, ...stats } },
  ...extra
});
const texts = groups => groups.flatMap(group => group.hints.map(hint => `${hint.advice} | ${hint.evidence}`));

test('unremarkable players and analyses produce no hints', () => {
  assert.deepEqual(teamHints(preview({})), []);
  assert.deepEqual(teamHints(preview({ a: { ...quiet, serviceHeld: 10 } }, { availability: 'analysis' })), []);
  assert.deepEqual(teamHints({ availability: 'preview', players }), []);
});

test('serve hints need eight own service games, use the fixed bounds and prove the advice with counts', () => {
  assert.equal(LIMITS.minServiceGames, 8);
  assert.deepEqual(texts(teamHints(preview({ a: { ...quiet, serviceGames: 8, serviceHeld: 7 } }))),
    ['Konzentriere dich auf die Returns. | Anna A. ist ein starker Aufschläger: 7 von 8 Aufschlagspielen gehalten.']);
  assert.deepEqual(texts(teamHints(preview({ a: { ...quiet, serviceGames: 10, serviceHeld: 5 } }))),
    ['Beim Return ruhig ins Risiko gehen. | Der Aufschlag von Anna A. ist angreifbar: nur 5 von 10 Aufschlagspielen gehalten.']);
  assert.deepEqual(teamHints(preview({ a: { ...quiet, serviceGames: 7, serviceHeld: 7 } })), [], 'seven games are not enough');
  assert.deepEqual(teamHints(preview({ a: { ...quiet, serviceGames: 10, serviceHeld: 6 } })), [], '60 percent is no outlier');
});

test('close sets and match tiebreaks form one combined hint per player', () => {
  const hints = texts(teamHints(preview({ c: { ...quiet, closeMatches: 4, deciders: 3, deciderWins: 3, closeSets: 1, closeSetWins: 1 } })));
  assert.equal(hints.length, 1);
  assert.equal(hints[0], 'Kraft einteilen und früh Druck machen. | Cleo C. landet oft in engen Entscheidungen (4 von 6 Partien) und behält dort meist die Nerven: 4 von 4 gewonnen.');
});

test('clean losses show a factual count until at least half the sets are clean losses', () => {
  const statistics = { ...quiet, matches: 7, regularSets: 14, set2Played: 7 };
  for (const cleanSetsLost of [5, 6]) {
    assert.deepEqual(texts(teamHints(preview({ a: { ...statistics, cleanSetsLost } }))),
      [`Deutliche Satzverluste | Anna A. hat ${cleanSetsLost} von 14 Sätzen mit 0:6 oder 1:6 verloren.`]);
  }
  assert.deepEqual(texts(teamHints(preview({ a: { ...statistics, cleanSetsLost: 7 } }))),
    ['Bei Führung konsequent nachlegen. | Läuft es bei Anna A. nicht, kippt der Satz schnell: 7 von 14 Sätzen mit 0:6 oder 1:6 verloren.']);
  assert.deepEqual(teamHints(preview({ a: { ...statistics, cleanSetsLost: 4 } })), []);
});

test('handedness hint names mixed and left-handed pairs only', () => {
  const mixed = teamHints(preview({}), { a: 'left', b: 'right', c: 'right', d: 'right' });
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].team, 1);
  assert.match(mixed[0].hints[0].evidence, /^Links-rechts-Paar: Entweder sind beide in der Mitte stark oder beide außen/);
  assert.equal(mixed[0].hints[0].meter, null, 'the handedness hint has no count');
  assert.match(texts(teamHints(preview({}), { a: 'right', b: 'right', c: 'left', d: 'left' }))[0], /^Verkehrte Seiten beachten\. \| Zwei Linkshänder/);
  assert.deepEqual(teamHints(preview({}), { a: 'right', b: 'right', c: 'right', d: 'right' }), []);
  assert.deepEqual(handednessFromPlayers([{ id: 'a', handedness: 'left' }]), { a: 'left' });
});

test('hints are unlimited and follow the fixed category order: handedness, set length, serve, other', () => {
  const [group] = teamHints(preview({
    a: { ...quiet, serviceGames: 10, serviceHeld: 10, underdogMatches: 4, underdogWins: 3, regularSets: 12, cleanSetsWon: 7 },
    b: { ...quiet, serviceGames: 10, serviceHeld: 9 }
  }), { a: 'left', b: 'right' });
  assert.deepEqual(group.hints.map(hint => hint.category), ['handedness', 'setLength', 'serve', 'serve', 'other']);
  assert.deepEqual(group.hints[2].meter, { part: 10, total: 10 }, 'the stronger outlier comes first within a category');
  assert.match(group.hints[3].evidence, /^Ben B\. .*9 von 10/);
});
