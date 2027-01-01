'use strict';

const { createRandom } = require('../../js/qualification-threshold.js');

const RULE_VERSION = 'league-20-v1';

function shuffle(items, random) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function prepareDraw({ players, seed, ruleVersion }) {
  if (ruleVersion !== RULE_VERSION) throw new RangeError('Unbekannte Regelversion.');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('Seed muss eine 32-Bit-Zahl ohne Vorzeichen sein.');
  if (!Array.isArray(players) || players.length !== 20) throw new RangeError('Genau 20 Spieler erforderlich.');

  const roster = [];
  for (const player of players) {
    const { id, planningElo } = player ?? {};
    if (typeof id !== 'string' || !id || id.trim() !== id || roster.some(p => p.id === id)) {
      throw new TypeError('Jeder Spieler braucht eine eindeutige ID ohne äußere Leerzeichen.');
    }
    if (!Number.isInteger(planningElo) || planningElo < 1 || !Number.isSafeInteger(10 * planningElo)) {
      throw new RangeError('Planungs-Elo muss eine positive ganze Zahl sein.');
    }
    roster.push({ id, planningElo });
  }
  // Eingabereihenfolge und Sprache des Rechners dürfen das Los nicht verändern.
  roster.sort((a, b) => a.id < b.id ? -1 : 1);
  const random = createRandom(seed);
  shuffle(roster, random);
  return { roster, random };
}

module.exports = { RULE_VERSION, prepareDraw, shuffle };
