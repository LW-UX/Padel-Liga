/* Spieltipps der Partievorschau: wählt aus den Spielerzählern der Partiestatistik die auffälligen Hinweise je Gegnerteam. */
(function () {
  'use strict';
  // Startwerte; Mindestmengen zählen Partien, Sätze oder Spiele der jeweiligen Kennzahl.
  const LIMITS = Object.freeze({
    minMatches: 5,
    minCloseSituations: 3,
    minRegularSets: 8,
    cleanLossAdviceRate: 0.5,
    minServiceGames: 8,
    strongServe: 0.85,
    weakServe: 0.5,
    minReturnGames: 12,
    minLostFirstSets: 3,
    minFavoriteMatches: 3,
    minPhaseGames: 8,
    deviation: 0.15,
    clutchStrong: 0.7,
    clutchWeak: 0.3,
    setGap: 0.25,
    comebackRate: 0.5,
    favoriteStumble: 0.5,
    underdogRate: 0.5,
    phaseStrong: 0.65,
    phaseWeak: 0.35
  });
  // Feste Rangfolge der Kategorien; innerhalb einer Kategorie entscheidet die stärkere Abweichung.
  const CATEGORY_ORDER = Object.freeze(['handedness', 'setLength', 'serve', 'other']);

  const count = value => Math.max(0, Number(value) || 0);
  const rate = (part, total) => count(total) > 0 ? count(part) / count(total) : null;
  const of = (part, total) => `${count(part)} von ${count(total)}`;
  // Ein Hinweis besteht aus einer Überschrift, dem Beleg und optional dem Verhältnis für die Kreisreihe.
  const hint = (category, score, advice, evidence, meter = null) => ({ category, score, advice, evidence, meter });
  const meter = (part, total) => ({ part: count(part), total: count(total) });

  function handednessHint(players, handedness) {
    const hands = players.map(player => handedness?.[player.playerId]);
    if (hands.length !== 2 || hands.some(hand => hand !== 'left' && hand !== 'right')) return null;
    const lefties = hands.filter(hand => hand === 'left').length;
    if (lefties === 1) {
      return hint('handedness', 1, 'Früh testen, wo die Vorhände stehen.', 'Links-rechts-Paar: Entweder sind beide in der Mitte stark oder beide außen, dann ist die Mitte die Schwachstelle.');
    }
    if (lefties === 2) {
      return hint('handedness', 1, 'Verkehrte Seiten beachten.', 'Zwei Linkshänder: Alles läuft spiegelverkehrt.');
    }
    return null;
  }

  function playerHints(name, stats, league) {
    const hints = [];
    const add = (...args) => hints.push(hint(...args));
    const matches = count(stats.matches);
    const enoughMatches = matches >= LIMITS.minMatches;

    // Satzlänge: Match-Tiebreaks und Sätze mit 7:5 oder 7:6 bilden eine gemeinsame Info.
    if (enoughMatches) {
      const situations = count(stats.deciders) + count(stats.closeSets);
      const situationWins = count(stats.deciderWins) + count(stats.closeSetWins);
      const frequency = rate(stats.closeMatches, matches);
      const leagueFrequency = rate(league.closeMatches, league.matches);
      const often = frequency != null && leagueFrequency != null && frequency - leagueFrequency >= LIMITS.deviation;
      const clutch = situations >= LIMITS.minCloseSituations ? rate(situationWins, situations) : null;
      const strong = clutch != null && clutch >= LIMITS.clutchStrong;
      const weak = clutch != null && clutch <= LIMITS.clutchWeak;
      const oftenText = `${name} landet oft in engen Entscheidungen (${of(stats.closeMatches, matches)} Partien)`;
      if (often && strong) add('setLength', frequency - leagueFrequency + clutch - 0.5, 'Kraft einteilen und früh Druck machen.', `${oftenText} und behält dort meist die Nerven: ${of(situationWins, situations)} gewonnen.`, meter(situationWins, situations));
      else if (often && weak) add('setLength', frequency - leagueFrequency + 0.5 - clutch, 'Kraft einteilen und dranbleiben.', `${oftenText}, gewinnt davon aber nur ${of(situationWins, situations)}.`, meter(situationWins, situations));
      else if (often) add('setLength', frequency - leagueFrequency, 'Kraft einteilen, es kann lang werden.', `${name} landet oft in engen Entscheidungen: ${of(stats.closeMatches, matches)} Partien mit Match-Tiebreak oder knappem Satz.`, meter(stats.closeMatches, matches));
      else if (strong) add('setLength', clutch - 0.5, 'Früh Druck machen, damit es nicht eng wird.', `${name} ist in engen Phasen nervenstark: ${of(situationWins, situations)} gewonnen.`, meter(situationWins, situations));
      else if (weak) add('setLength', 0.5 - clutch, 'Dranbleiben, hinten raus ist etwas drin.', `${name} wackelt in engen Phasen: nur ${of(situationWins, situations)} gewonnen.`, meter(situationWins, situations));
    }

    if (count(stats.regularSets) >= LIMITS.minRegularSets) {
      const won = rate(stats.cleanSetsWon, stats.regularSets);
      const lost = rate(stats.cleanSetsLost, stats.regularSets);
      const leagueClean = rate(count(league.cleanSetsWon) + count(league.cleanSetsLost), 2 * count(league.regularSets));
      if (leagueClean != null && won - leagueClean >= LIMITS.deviation) {
        add('setLength', won - leagueClean, 'Von Beginn an dagegenhalten.', `${name} gewinnt Sätze oft deutlich: ${of(stats.cleanSetsWon, stats.regularSets)} mit 6:0 oder 6:1.`, meter(stats.cleanSetsWon, stats.regularSets));
      }
      if (leagueClean != null && lost - leagueClean >= LIMITS.deviation) {
        const showAdvice = lost >= LIMITS.cleanLossAdviceRate;
        const losses = `${of(stats.cleanSetsLost, stats.regularSets)} Sätzen mit 0:6 oder 1:6 verloren.`;
        const title = showAdvice ? 'Bei Führung konsequent nachlegen.' : 'Deutliche Satzverluste';
        const evidence = showAdvice
          ? `Läuft es bei ${name} nicht, kippt der Satz schnell: ${losses}`
          : `${name} hat ${losses}`;
        add('setLength', lost - leagueClean, title, evidence, meter(stats.cleanSetsLost, stats.regularSets));
      }
    }

    // Aufschlag: eigene Aufschlagspiele mit bekanntem Aufschläger, feste Grenzen.
    if (count(stats.serviceGames) >= LIMITS.minServiceGames) {
      const held = rate(stats.serviceHeld, stats.serviceGames);
      if (held >= LIMITS.strongServe) add('serve', held - LIMITS.strongServe + 0.15, 'Konzentriere dich auf die Returns.', `${name} ist ein starker Aufschläger: ${of(stats.serviceHeld, stats.serviceGames)} Aufschlagspielen gehalten.`, meter(stats.serviceHeld, stats.serviceGames));
      else if (held <= LIMITS.weakServe) add('serve', LIMITS.weakServe - held + 0.15, 'Beim Return ruhig ins Risiko gehen.', `Der Aufschlag von ${name} ist angreifbar: nur ${of(stats.serviceHeld, stats.serviceGames)} Aufschlagspielen gehalten.`, meter(stats.serviceHeld, stats.serviceGames));
    }
    if (count(stats.returnGames) >= LIMITS.minReturnGames) {
      const breaks = rate(stats.breaks, stats.returnGames);
      const leagueBreaks = rate(league.breaks, league.returnGames);
      if (leagueBreaks != null && breaks - leagueBreaks >= LIMITS.deviation) {
        add('serve', breaks - leagueBreaks, 'Eigene Aufschlagspiele sicher durchbringen.', `${name} holt sich oft den Aufschlag des Gegners: ${count(stats.breaks)} Breaks in ${count(stats.returnGames)} Rückschlagspielen.`, meter(stats.breaks, stats.returnGames));
      } else if (leagueBreaks != null && leagueBreaks - breaks >= LIMITS.deviation) {
        add('serve', leagueBreaks - breaks, 'Mit dem eigenen Aufschlag Druck machen.', `${name} tut sich beim Return schwer: nur ${count(stats.breaks)} Breaks in ${count(stats.returnGames)} Rückschlagspielen.`, meter(stats.breaks, stats.returnGames));
      }
    }

    // Übrige Hinweise.
    if (enoughMatches && count(stats.set2Played) >= LIMITS.minMatches) {
      const first = rate(stats.set1Wins, matches);
      const second = rate(stats.set2Wins, stats.set2Played);
      const sets = `Satz 1 in ${of(stats.set1Wins, matches)} Partien gewonnen, Satz 2 in ${of(stats.set2Wins, stats.set2Played)}`;
      if (first - second >= LIMITS.setGap) add('other', first - second, 'Den ersten Satz nicht verschenken.', `${name} startet stark in Partien: ${sets}.`);
      else if (second - first >= LIMITS.setGap) add('other', second - first, 'Früh die Führung holen.', `${name} kommt erst spät ins Spiel: ${sets}.`);
    }
    if (count(stats.lostSet1) >= LIMITS.minLostFirstSets) {
      const comebacks = rate(stats.comebacks, stats.lostSet1);
      if (comebacks >= LIMITS.comebackRate) add('other', comebacks - 0.25, 'Nach Satz 1 nicht nachlassen.', `${name} gibt nach verlorenem ersten Satz nicht auf: ${of(stats.comebacks, stats.lostSet1)} Partien noch gedreht.`, meter(stats.comebacks, stats.lostSet1));
    }
    if (count(stats.favoriteMatches) >= LIMITS.minFavoriteMatches) {
      const favoriteWins = rate(stats.favoriteWins, stats.favoriteMatches);
      if (favoriteWins <= LIMITS.favoriteStumble) add('other', 0.75 - favoriteWins, 'Als Außenseiter ist hier etwas drin.', `${name} stolpert als Favorit öfter: nur ${of(stats.favoriteWins, stats.favoriteMatches)} Partien gewonnen.`, meter(stats.favoriteWins, stats.favoriteMatches));
    }
    if (count(stats.underdogMatches) >= LIMITS.minFavoriteMatches) {
      const underdogWins = rate(stats.underdogWins, stats.underdogMatches);
      if (underdogWins >= LIMITS.underdogRate) add('other', underdogWins - 0.25, 'Nicht unterschätzen.', `${name} ist ein Favoritenschreck: ${of(stats.underdogWins, stats.underdogMatches)} Partien als Außenseiter gewonnen.`, meter(stats.underdogWins, stats.underdogMatches));
    }
    if (count(stats.lateGames) >= LIMITS.minPhaseGames) {
      const late = rate(stats.lateWon, stats.lateGames);
      if (late >= LIMITS.phaseStrong) add('other', late - 0.5, 'Vorher den Vorsprung holen.', `${name} ist hinten raus stark: ${of(stats.lateWon, stats.lateGames)} Spielen ab 4:4 gewonnen.`, meter(stats.lateWon, stats.lateGames));
      else if (late <= LIMITS.phaseWeak) add('other', 0.5 - late, 'Bei engem Stand dranbleiben.', `${name} lässt hinten raus nach: nur ${of(stats.lateWon, stats.lateGames)} Spielen ab 4:4 gewonnen.`, meter(stats.lateWon, stats.lateGames));
    }
    if (count(stats.startGames) >= LIMITS.minPhaseGames) {
      const start = rate(stats.startWon, stats.startGames);
      if (start >= LIMITS.phaseStrong) add('other', start - 0.5, 'Gleich voll da sein.', `${name} startet schnell in Sätze: ${of(stats.startWon, stats.startGames)} der ersten drei Spiele gewonnen.`, meter(stats.startWon, stats.startGames));
      else if (start <= LIMITS.phaseWeak) add('other', 0.5 - start, 'Gleich zu Beginn Druck machen.', `${name} braucht Anlaufzeit: nur ${of(stats.startWon, stats.startGames)} der ersten drei Spiele gewonnen.`, meter(stats.startWon, stats.startGames));
    }
    return hints;
  }

  // Liefert je Team die Hinweise über dessen Spieler; die Anzeige richtet sie an das Gegnerteam.
  function teamHints(data, handedness = {}) {
    const source = data?.playerHints;
    if (!source || data?.availability !== 'preview') return [];
    const league = source.league || {};
    return [1, 2].map(team => {
      const players = (data.players || []).filter(player => Number(player.team) === team);
      const hints = [];
      const hand = handednessHint(players, handedness);
      if (hand) hints.push(hand);
      players.forEach(player => {
        const stats = source.players?.[player.playerId];
        if (stats) hints.push(...playerHints(player.displayName, stats, league));
      });
      hints.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || b.score - a.score);
      return { team, players, hints };
    }).filter(group => group.hints.length);
  }

  function handednessFromPlayers(list) {
    return Object.fromEntries((list || []).map(player => [player.id, player.handedness]));
  }

  const api = { LIMITS, CATEGORY_ORDER, teamHints, handednessFromPlayers };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window !== 'undefined') window.PadelMatchHints = api;
})();
