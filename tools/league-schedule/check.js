'use strict';

const { prepareDraw } = require('./input.js');

// Nur Paarungen lesen. Keine Suchzustände, mitgelieferten Elo-Werte oder Summen übernehmen.
function checkSchedule(input, days) {
  const { roster } = prepareDraw(input);
  const ranked = [...roster].sort((a, b) => b.planningElo - a.planningElo);
  const upper = new Set(ranked.slice(0, 10).map(p => p.id));
  const stats = new Map(roster.map(player => [player.id, {
    ...player, half: upper.has(player.id) ? 'upper' : 'lower',
    partners: [], opponents: new Map(), difference: 0, probability: 0
  }]));
  const checks = {};
  function check(name, passed) {
    if (checks[name] !== 'NICHT BESTANDEN') checks[name] = passed ? 'BESTANDEN' : 'NICHT BESTANDEN';
  }
  function teamRating([a, b]) {
    const [low, high] = [stats.get(a).planningElo, stats.get(b).planningElo].sort((x, y) => x - y);
    return 10 * low + 3 * (high - low);
  }
  function record(team, opponents, difference) {
    for (const id of team) {
      const player = stats.get(id);
      player.partners.push(team.find(other => other !== id));
      for (const opponent of opponents) {
        player.opponents.set(opponent, (player.opponents.get(opponent) ?? 0) + 1);
      }
      player.difference += difference;
      player.probability += 1 / (1 + 10 ** (-difference / 5000));
    }
  }

  const schedule = Array.isArray(days) ? days : [];
  check('sixDays', schedule.length === 6);
  check('fiveMatchesPerDay', schedule.length > 0);
  check('twoDoubles', schedule.length > 0);
  check('oncePerDay', schedule.length > 0);
  check('teamEloGap', schedule.length > 0);
  const matchdays = Array.from(schedule, day => {
    const matches = Array.isArray(day) ? day : [];
    check('fiveMatchesPerDay', matches.length === 5);
    const appearances = [];
    const results = Array.from(matches, match => {
      const { team1, team2 } = match ?? {};
      if (![team1, team2].every(team => Array.isArray(team) && team.length === 2) ||
          new Set([...team1, ...team2]).size !== 4 || ![...team1, ...team2].every(id => stats.has(id))) {
        check('twoDoubles', false);
        check('teamEloGap', false);
        return null;
      }
      appearances.push(...team1, ...team2);
      const one = teamRating(team1), two = teamRating(team2);
      check('teamEloGap', Math.abs(one - two) <= 1200);
      record(team1, team2, one - two);
      record(team2, team1, two - one);
      return { team1: [...team1], team2: [...team2], team1Elo: one / 10, team2Elo: two / 10,
        difference: Math.abs(one - two) / 10 };
    });
    check('oncePerDay', appearances.length === 20 && new Set(appearances).size === 20);
    return results;
  });

  const repeatedOpponents = [];
  const players = Array.from(stats.values(), ({ id, planningElo, half, partners, opponents, difference, probability }) => {
    const upperCount = [...opponents.keys()].filter(other => upper.has(other)).length;
    const lowerCount = opponents.size - upperCount;
    for (const [other, times] of opponents) {
      if (times === 2 && id < other) repeatedOpponents.push([id, other]);
    }
    check('sixMatches', partners.length === 6);
    check('uniquePartners', new Set(partners).size === partners.length);
    check('atLeastElevenOpponents', opponents.size >= 11);
    check('noThirdMeeting', [...opponents.values()].every(n => n <= 2));
    check('fourPerHalf', upperCount >= 4 && lowerCount >= 4);
    return { id, planningElo, half, partners, opponents: [...opponents.keys()], opponentCount: opponents.size,
      upperCount, lowerCount, totalDifference: difference / 10,
      averageWinProbability: partners.length ? probability / partners.length : null };
  });
  const valid = Object.values(checks).every(status => status === 'BESTANDEN');
  return { valid, checks, tier: valid ? Math.min(...players.map(p => p.opponentCount)) : null,
    ruleVersion: input.ruleVersion, seed: input.seed, matchdays, players, repeatedOpponents };
}

module.exports = { checkSchedule };
