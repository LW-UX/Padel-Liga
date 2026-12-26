const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLeague, buildPersonal, minutesOff, parseResult } = require('../js/wrapped-data.js');

const match = (id, matchAt, one, two, result, winner, extra = {}) => ({
  id, matchAt, result, winner, sets: winner === 1 ? '2:0' : '0:2', stage: 'league', matchday: 1, seasonId: 'winter-2026',
  team1: { playerIds: one }, team2: { playerIds: two }, ...extra
});
const training = (id, playedOn, one, two) => ({ id, playedOn, team1: { playerIds: one }, team2: { playerIds: two }, matchWeight: 1, team1Wins: 1, team2Wins: 0 });
const player = (playerId, events = []) => ({
  playerId, eloHistory: events.map(([matchId, matchAt, oldElo, elo]) => ({ matchId, matchAt, oldElo, elo, delta: elo - oldElo }))
});
const stats = (matches, trainingRounds = [], players = []) => ({ matches, trainingRounds, players });
const person = (data, playerId) => buildPersonal({ stats: data, playerId }).player;
const DAY = '2026-06-10T08:00:00+00:00';

test('Satz-Tiebreaks in Klammern gelten nicht als Match-Tiebreak', () => {
  assert.deepEqual(parseResult('7:6 (11:9), 6:2'), { sets: [[7, 6], [6, 2]], tiebreak: null });
  assert.deepEqual(parseResult('7:6 (7:4), 2:6 – 2:10'), { sets: [[7, 6], [2, 6]], tiebreak: [2, 10] });
});

test('Minuten: Partien leicht gekürzt, Trainings glatt, Final Four einmal je Abend', () => {
  assert.equal(minutesOff(12), 7);
  assert.equal(minutesOff(26), 1);
  const final = { stage: 'final-four' };
  const data = stats([
    match('l', DAY, ['a', 'b'], ['c', 'd'], '6:0, 6:0', 1),
    ...['1', '2', '3'].map(id => match(id, '2026-10-15T16:00:00+00:00', ['a', 'b'], ['c', 'd'], '6:4', 1, final))
  ], [training('training-1-1', '2026-07-01', ['a', 'b'], ['c', 'd']), training('training-1-2', '2026-07-01', ['a', 'c'], ['b', 'd'])]);
  assert.equal(person(data, 'a').totals.minutes, 53 + 89 + 60);
  assert.equal(person(data, 'a').totals.trainings, 1);
});

test('Es zählt das Berliner Kalenderjahr 2026', () => {
  const data = stats([
    match('silvester', '2026-12-31T22:59:00+00:00', ['a', 'b'], ['c', 'd'], '6:0, 6:0', 1),
    match('neujahr', '2026-12-31T23:01:00+00:00', ['a', 'b'], ['c', 'd'], '6:0, 6:0', 1)
  ], [training('training-1-1', '2025-09-19', ['a', 'b'], ['c', 'd'])]);
  assert.deepEqual([person(data, 'a').totals.matches, person(data, 'a').totals.trainings], [1, 0]);
});

test('Aktivster Monat zählt Trainings mit, nennt bei Gleichstand alle und entfällt bei Einzeleinsätzen', () => {
  const data = stats([match('1', DAY, ['a', 'b'], ['c', 'd'], '6:0, 6:0', 1)], [training('training-1-1', '2026-08-01', ['a', 'b'], ['c', 'd']), training('training-2-1', '2026-08-08', ['a', 'c'], ['e', 'd'])]);
  assert.deepEqual(person(data, 'b').best, []);
  data.matches.push(match('2', DAY, ['a', 'b'], ['c', 'd'], '6:0, 6:0', 1));
  data.trainingRounds.push(training('training-3-1', '2026-08-15', ['b', 'c'], ['e', 'd']));
  assert.deepEqual(person(data, 'b').best.map(entry => entry.month), [6, 8]);
  data.matches.pop();
  assert.deepEqual(person(data, 'a').best.map(entry => entry.month), [8]);
});

test('Champion zählt nur mit einem Final Four im selben Jahr', () => {
  const data = stats([
    match('liga', DAY, ['a', 'b'], ['c', 'd'], '6:0, 6:0', 1, { seasonId: '2026' }), match('winter', DAY, ['a', 'b'], ['c', 'd'], '6:0, 6:0', 1),
    match('final', '2026-10-15T16:00:00+00:00', ['a', 'c'], ['b', 'd'], '6:4', 1, { seasonId: '2026', seasonLabel: 'Sommer 2026', stage: 'final-four' })
  ]);
  const titles = [{ player_id: 'b', season_id: 'winter-2026', kind: 'winner' }, { player_id: 'c', season_id: '2026', kind: 'final_four' }, { player_id: 'a', season_id: '2026', kind: 'winner' }];
  assert.deepEqual(buildLeague({ stats: data, titles }).champion, { id: 'a', season: 'Sommer 2026', date: '2026-10-15', leagueWins: 1, finalWins: 1 });
  assert.equal(buildLeague({ stats: data }).champion, null);
  assert.deepEqual(['a', 'b', 'c'].map(playerId => buildPersonal({ stats: data, titles, playerId }).player.titles.map(title => title.kind)), [['winner'], [], ['final_four']]);
});

test('Die größten Siege werden nie mit Niederlagen aufgefüllt', () => {
  const data = stats([
    match('hoch', DAY, ['a', 'b'], ['c', 'd'], '0:6, 0:6', 2),
    match('knapp', DAY, ['a', 'b'], ['c', 'd'], '6:4, 4:6 – 8:10', 2),
    match('sieg', DAY, ['a', 'b'], ['c', 'e'], '4:6, 4:6', 2)
  ]);
  const { wins, type } = person(data, 'a');
  assert.deepEqual(wins, []);
  assert.deepEqual(person(data, 'e').wins.map(item => item.id), ['sieg']);
  assert.equal(type, 'kaempferherz');
  assert.equal(person(data, 'c').type, 'frueher-vogel');
});

test('Beim Abzeichen gilt die erste zutreffende Regel', () => {
  const elo = (id, own) => player(id, [['1', DAY, own, own + 150]]);
  const upset = stats([match('1', DAY, ['a', 'b'], ['c', 'd'], '6:0, 6:0', 1)], [], [elo('a', 700), elo('b', 700), elo('c', 900), elo('d', 900)]);
  assert.deepEqual([person(upset, 'a').type, person(upset, 'a').reason], ['favoritenschreck', [28]]);
  assert.equal(person(upset, 'c').type, 'elo-rakete');
});

test('Jedes Quiz hat drei verschiedene Antworten', () => {
  const partner = stats([
    ...['1', '2', '3'].map(id => match(id, DAY, ['a', 'b'], ['c', 'd'], '6:0, 6:0', 1)),
    match('4', DAY, ['a', 'c'], ['b', 'd'], '0:6, 0:6', 2), match('5', DAY, ['a', 'd'], ['b', 'c'], '0:6, 0:6', 2)
  ]);
  const quiz = person(partner, 'a').quiz;
  assert.deepEqual([quiz.kind, quiz.answer, [...quiz.wrong].sort()], ['partner', 'b', ['c', 'd']]);
  const loser = person(stats([match('1', DAY, ['a', 'b'], ['c', 'd'], '6:7, 5:7', 2)]), 'a').quiz;
  assert.equal(loser.kind, 'games');
  assert.equal(new Set([loser.answer, ...loser.wrong]).size, 3);
  assert.ok(loser.wrong.every(value => value >= 0));
  assert.equal(person(stats([match('1', DAY, ['a', 'b'], ['c', 'd'], '3:6, 0:6', 2)]), 'a').quiz, null);
});

test('Tippteil zählt nur eigene gewertete Tipps; ohne Tipps entfällt er', () => {
  // Partie 1 gewinnt der Favorit; bei Partie 2 steht es nach Elo 50 zu 50, das zählt nicht als richtige Prognose.
  const elo = (id, one) => player(id, [['1', DAY, one, 800], ['2', DAY, 800, 800]]);
  const data = stats([match('1', DAY, ['a', 'b'], ['c', 'd'], '6:0, 6:0', 1), match('2', DAY, ['a', 'b'], ['c', 'd'], '6:0, 6:0', 1)], [], [elo('a', 900), elo('b', 900), elo('c', 700), elo('d', 700)]);
  const tip = (user_id, item_id, prediction, points, is_passive = false) => ({ user_id, item_id, item_type: 'match', prediction, points, is_passive, is_tipped: !is_passive });
  const board = [{ user_id: 'u', display_name: 'U', points: 9, bonus_points: 3 }, { user_id: 'bot', is_benchmark: true, points: 2 }, { user_id: 'leer', points: 0 }];
  const overview = [tip('u', '1', '2:0', 4), tip('u', '2', null, 2, true), tip('bot', '1', '2:1', 2)];
  const { player: none, tipper } = buildPersonal({ stats: data, overview, board, userId: 'u' });
  assert.equal(none, null);
  assert.deepEqual([tipper.scored, tipper.exact, tipper.points, tipper.type], [1, 1, 6, 'orakel']);
  assert.deepEqual(tipper.auto, { own: 4, points: 2, forecast: { hits: 1, total: 2 } });
  assert.equal(new Set([tipper.quiz.answer, ...tipper.quiz.wrong]).size, 3);
  assert.deepEqual(buildPersonal({ stats: data, overview, board, userId: 'leer', playerId: 'x' }), { player: null, tipper: null });
});

test('Bei gleicher Bilanz entscheidet die Spieldifferenz über das Duo des Jahres', () => {
  const three = (prefix, one, two, result) => ['1', '2', '3'].map(id => match(prefix + id, DAY, one, two, result, 1));
  const { duo } = buildLeague({ stats: stats([...three('x', ['a', 'b'], ['c', 'd'], '6:4, 6:4'), ...three('y', ['e', 'f'], ['g', 'h'], '6:0, 6:0')]) });
  assert.deepEqual(duo.players, ['e', 'f']);
});

test('Knappste Partien: Abstand im Match-Tiebreak vor Spieldifferenz, ohne Zweisatzpartien', () => {
  const play = (id, result) => match(id, DAY, ['a', 'b'], ['c', 'd'], result, 1);
  const { closest } = buildLeague({ stats: stats([play('zwei', '7:6, 7:6'), play('weit', '6:4, 4:6 – 10:2'), play('zweite', '6:2, 4:6 – 10:8'), play('erste', '6:4, 4:6 – 10:8'), play('dritte', '6:4, 4:6 – 10:7')]) });
  assert.deepEqual(closest.map(entry => entry.id), ['erste', 'zweite', 'dritte']);
});
