/* Punktegrenze der Qualifikation: spielt die offenen Ligapartien vielfach durch und liest jeweils den Punktestand
   der Qualifikationsgrenze ab. Die feste Zufallsfolge sorgt dafür, dass gleiche Daten immer dieselbe Zahl ergeben. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined') module.exports = api;
  if (root) root.PadelQualificationThreshold = Object.freeze(api);
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const DEFAULT_RUNS = 5000;
  const DEFAULT_SEED = 0x5eed2026;
  const SAFE_SHARE = 0.95;

  // Mulberry32: kleiner, schneller Zufallsgenerator mit festem Startwert.
  function createRandom(seed) {
    let state = seed >>> 0;
    return function random() {
      state = (state + 0x6d2b79f5) >>> 0;
      let value = state;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function percentile(sortedValues, share) {
    if (!sortedValues.length) return null;
    const index = Math.min(sortedValues.length - 1, Math.max(0, Math.floor(share * (sortedValues.length - 1))));
    return sortedValues[index];
  }

  /**
   * @param {object} input
   * @param {Array<{name: string, points: number}>} input.players aktueller Punktestand aller Ligateilnehmer
   * @param {Array<{team1: string[], team2: string[], team1Probability: number}>} input.matches offene Ligapartien,
   *   team1Probability als Anteil zwischen 0 und 1
   * @param {number} input.places Zahl der Qualifikationsplätze
   * @param {number} input.sweepShare Anteil der Siege, die 2:0 enden (3:0 statt 2:1 Punkte)
   */
  function simulateQualificationThreshold({
    players = [],
    matches = [],
    places,
    sweepShare = 0.5,
    runs = DEFAULT_RUNS,
    seed = DEFAULT_SEED
  } = {}) {
    if (!Number.isInteger(places) || places < 1 || players.length < places) return null;

    const indexByName = new Map(players.map((player, index) => [player.name, index]));
    const basePoints = players.map(player => Number(player.points) || 0);
    const simulatedMatches = matches
      .map(match => ({
        team1: match.team1.map(name => indexByName.get(name)).filter(index => index !== undefined),
        team2: match.team2.map(name => indexByName.get(name)).filter(index => index !== undefined),
        team1Probability: Number.isFinite(match.team1Probability) ? match.team1Probability : 0.5
      }))
      .filter(match => match.team1.length || match.team2.length);
    const share = Number.isFinite(sweepShare) ? Math.min(1, Math.max(0, sweepShare)) : 0.5;
    const random = createRandom(seed);
    const totalRuns = simulatedMatches.length ? Math.max(1, Math.floor(runs)) : 1;
    const hasNextPlace = players.length > places;

    const thresholds = new Array(totalRuns);
    const nextPlacePoints = new Array(totalRuns);
    const points = new Array(players.length);

    for (let run = 0; run < totalRuns; run += 1) {
      for (let index = 0; index < basePoints.length; index += 1) points[index] = basePoints[index];

      for (const match of simulatedMatches) {
        const team1Wins = random() < match.team1Probability;
        const sweep = random() < share;
        const winnerPoints = sweep ? 3 : 2;
        const loserPoints = sweep ? 0 : 1;
        const team1Points = team1Wins ? winnerPoints : loserPoints;
        const team2Points = team1Wins ? loserPoints : winnerPoints;
        match.team1.forEach(index => { points[index] += team1Points; });
        match.team2.forEach(index => { points[index] += team2Points; });
      }

      const ranking = points.slice().sort((a, b) => b - a);
      thresholds[run] = ranking[places - 1];
      nextPlacePoints[run] = hasNextPlace ? ranking[places] : -Infinity;
    }

    const sortedThresholds = thresholds.slice().sort((a, b) => a - b);
    const sortedNextPlace = nextPlacePoints.slice().sort((a, b) => a - b);

    return {
      places,
      runs: totalRuns,
      settled: simulatedMatches.length === 0,
      expected: percentile(sortedThresholds, 0.5),
      low: percentile(sortedThresholds, 0.1),
      high: percentile(sortedThresholds, 0.9),
      // Sicher drin: mehr Punkte als der erste Nichtqualifizierte in mindestens 95 Prozent der Durchläufe.
      safe: hasNextPlace ? percentile(sortedNextPlace, SAFE_SHARE) + 1 : 0
    };
  }

  return { simulateQualificationThreshold, createRandom, DEFAULT_RUNS };
});
