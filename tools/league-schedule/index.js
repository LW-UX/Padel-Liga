'use strict';

const { createHash } = require('node:crypto');
const { RULE_VERSION, prepareDraw, shuffle } = require('./input.js');
const { checkSchedule } = require('./check.js');

const ALL = (1 << 20) - 1;
const SHORT_PASSES = 128;
const PASS_NODES = 256;

function count(bits) {
  let n = 0;
  for (; bits; bits &= bits - 1) n++;
  return n;
}

// Eine Partie [a,b,c,d] steht für a+b gegen c+d. Elo in Zehnteln, ohne Rundung.
function candidates(roster, random) {
  const teams = [];
  for (let a = 0; a < 20; a++) {
    for (let b = a + 1; b < 20; b++) {
      const x = roster[a].planningElo, y = roster[b].planningElo;
      teams.push({ a, b, mask: (1 << a) | (1 << b), elo: 7 * Math.min(x, y) + 3 * Math.max(x, y) });
    }
  }
  const matches = [];
  for (const team of teams) {
    for (const other of teams) {
      if (team.a >= other.a || (team.mask & other.mask) || Math.abs(team.elo - other.elo) > 1200) continue;
      matches.push({ players: [team.a, team.b, other.a, other.b], mask: team.mask | other.mask });
    }
  }
  return shuffle(matches, random);
}

function history(matches) {
  const partners = new Int32Array(20), opponents = new Int32Array(20);
  for (const { players } of matches) {
    // In [a,b,c,d] wechselt Bit 0 den Spieler und Bit 1 die Teamseite.
    players.forEach((p, i) => {
      partners[p] |= 1 << players[i ^ 1];
      opponents[p] |= (1 << players[i ^ 2]) | (1 << players[i ^ 3]);
    });
  }
  return { partners, opponents };
}

function passesBounds(matches, tier, upper, roster) {
  const { partners, opponents } = history(matches);
  const strongest = Math.max(...roster.map(p => p.planningElo));
  return opponents.every((mask, p) => {
    // Selbst mit dem stärksten Partner kann höchstens ein Gegner je Partie über diesem Wert liegen.
    const limit = 7 * roster[p].planningElo + 3 * strongest + 1200;
    const eligible = roster.filter((other, i) => i !== p && 10 * other.planningElo <= limit);
    return eligible.length + 6 >= tier && count(partners[p]) >= 6 && count(mask) >= tier &&
      count(mask & upper) >= 4 && count(mask & ~upper) >= 4;
  });
}

function forNextDay(matches, chosen, tier, upper) {
  const { partners, opponents } = history(chosen);
  const remaining = 2 * (5 - chosen.length / 5);
  // Bei mindestens elf Gegnern ist pro Spieler insgesamt höchstens eine Wiederholung möglich.
  return matches.filter(({ players }) => players.every((p, i) => {
    if (partners[p] & (1 << players[i ^ 1])) return false;
    const mask = opponents[p] | (1 << players[i ^ 2]) | (1 << players[i ^ 3]);
    return count(mask) + remaining >= tier && count(mask & upper) + remaining >= 4 &&
      count(mask & ~upper) + remaining >= 4;
  }));
}

// Jeder vollständige Spieltag muss den Spieler mit den wenigsten Optionen enthalten.
// Seine Partien bleiben in Losreihenfolge. Kein Vergleich der zulässigen Elo-Abstände.
function choices(matches, free) {
  const options = Array.from({ length: 20 }, () => []);
  for (const match of matches) {
    if ((match.mask & free) === match.mask) {
      for (const p of match.players) options[p].push(match);
    }
  }
  let best;
  for (let p = 0; p < 20; p++) {
    if ((free & (1 << p)) && (!best || options[p].length < best.length)) best = options[p];
  }
  return best;
}

// Nur für interne Aufträge. Die Prüfsumme erkennt veränderte Eingaben oder beschädigte Zwischenstände.
function checksum(input, state) {
  return createHash('sha256').update(JSON.stringify([input, state])).digest('hex');
}

function generateSchedule(input, { timeLimitMs = 5000, maxNodes = Infinity, signal, checkpoint } = {}) {
  const start = performance.now();
  const { roster, random } = prepareDraw(input);
  const snapshot = { ruleVersion: input.ruleVersion, seed: input.seed, players: roster };
  if (typeof timeLimitMs !== 'number' || Number.isNaN(timeLimitMs) || timeLimitMs < 0 ||
      (maxNodes !== Infinity && (!Number.isSafeInteger(maxNodes) || maxNodes < 0))) {
    throw new RangeError('Ungültiges Suchlimit.');
  }
  const state = { tier: checkpoint?.tier ?? 12, pass: checkpoint?.pass ?? 0, visited: checkpoint?.visited ?? 0 };
  const path = checkpoint ? Array.from(checkpoint.path ?? []) : [0];
  if (checkpoint && (checkpoint.checksum !== checksum(snapshot, { ...state, path }) || ![11, 12].includes(state.tier) ||
      !path.length || path.length > 30 || path.some(i => !Number.isSafeInteger(i) || i < 0))) {
    throw new Error('Zwischenstand passt nicht zur Auslosung.');
  }
  let nodes = 0;
  const result = status => ({ status, tier: state.tier, nodes, elapsedMs: performance.now() - start });
  const byStrength = roster.map((_, i) => i).sort((a, b) => roster[b].planningElo - roster[a].planningElo);
  const upperMask = byStrength.slice(0, 10).reduce((mask, i) => mask | (1 << i), 0);
  const stopped = () => signal?.aborted ? 'aborted' :
    nodes >= maxNodes || performance.now() - start >= timeLimitMs ? 'paused' : null;
  function pause(status) {
    const saved = { ...state, path };
    return { ...result(status), checkpoint: { ...saved, checksum: checksum(snapshot, saved) } };
  }
  let matches, feasible;

  // Tiefensuche. Der Pfad speichert nur die gewählten Indizes und die nächste offene Option.
  while (true) {
    const { tier, pass } = state;
    const stop = stopped();
    if (stop) return pause(stop);
    matches ??= candidates(roster, random);
    feasible ??= passesBounds(matches, tier, upperMask, roster);
    const chosen = [];
    function search(dayMatches, free) {
      const depth = chosen.length;
      const restoring = depth + 1 < path.length;
      if (!restoring) {
        if (pass < SHORT_PASSES && state.visited >= PASS_NODES) return 'next';
        const stop = stopped();
        if (stop) return stop;
        nodes++;
        state.visited++;
      }
      if (!free) {
        dayMatches = forNextDay(dayMatches, chosen, tier, upperMask);
        free = ALL;
      }
      const options = choices(dayMatches, free);
      for (; path[depth] < options.length; path[depth]++) {
        const match = options[path[depth]];
        chosen.push(match);
        if (chosen.length === 30) return 'solved';
        path[depth + 1] ??= 0;
        const status = search(dayMatches, free ^ match.mask);
        if (status) return status;
        path.pop();
        chosen.pop();
      }
    }

    // Kurze Suchen mit versetzten Einstiegen in dieselbe Losfolge, danach vollständige Tiefensuche.
    const offset = Math.floor(matches.length * pass / SHORT_PASSES);
    const order = offset ? matches.slice(offset).concat(matches.slice(0, offset)) : matches;
    const status = feasible && search(order, ALL);
    if (status === 'solved') {
      const days = Array.from({ length: 6 }, (_, day) => chosen.slice(day * 5, day * 5 + 5).map(({ players }) => {
        const [a, b, c, d] = players.map(p => roster[p].id);
        return { team1: [a, b], team2: [c, d] };
      }));
      const report = checkSchedule(snapshot, days);
      if (!report.valid || report.tier !== tier) throw new Error('Unabhängige Spielplanprüfung fehlgeschlagen.');
      return { ...result(status), report };
    }
    if (status === 'next') {
      state.pass++;
    } else if (status) {
      return pause(status);
    } else {
      if (tier === 11) return result('impossible');
      feasible = undefined;
      state.tier = 11;
      state.pass = 0;
    }
    state.visited = 0;
    path.splice(0, path.length, 0);
  }
}

module.exports = { RULE_VERSION, generateSchedule, checkSchedule };
