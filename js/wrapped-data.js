// Berechnet alle Kennzahlen des PadelLiga Wrapped aus den öffentlichen Abfragen, ohne DOM.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined') module.exports = api;
  if (root) root.PadelWrappedData = Object.freeze(api);
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const YEAR = '2026';
  const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' });
  const sum = (list, value) => list.reduce((total, item) => total + value(item), 0);
  const by = (...keys) => (a, b) => keys.reduce((order, key) => order || key(b) - key(a), 0);
  const add = (map, key, played, won) => {
    const entry = map.get(key) || { id: key, played: 0, won: 0 };
    entry.played += played;
    entry.won += won;
    map.set(key, entry);
  };
  const rate = entry => entry.won / entry.played;
  const percent = chance => Math.round(chance * 100);

  // „7:6 (11:9), 3:6 – 2:10“: Satz-Tiebreaks in Klammern zählen nicht, nach dem Strich steht der Match-Tiebreak.
  function parseResult(result) {
    const [regular, decider] = result.replace(/\([^)]*\)/g, '').split('–')
      .map(part => [...part.matchAll(/(\d+)\s*:\s*(\d+)/g)].map(set => [Number(set[1]), Number(set[2])]));
    return { sets: regular, tiebreak: decider?.[0] || null };
  }

  // Umkämpfte Partien dauern länger: 12 Spiele kosten 7 Minuten, ab 26 Spielen nur noch eine.
  const minutesOff = games => Math.min(7, Math.max(1, Math.round(7 - (games - 12) * 6 / 14)));

  function prepare(stats) {
    const eloBefore = new Map();
    const eloEvents = new Map();
    stats.players.forEach(({ playerId, eloHistory }) => {
      eloHistory.forEach(event => event.matchId && eloBefore.set(`${event.matchId}|${playerId}`, event.oldElo));
      eloEvents.set(playerId, eloHistory.filter(event => event.matchId && berlin.format(new Date(event.matchAt)).startsWith(YEAR)));
    });
    const teamElo = elos => {
      const [weaker, stronger] = [...elos].sort((a, b) => a - b);
      return 0.7 * weaker + 0.3 * stronger;
    };
    const matches = stats.matches.filter(match => match.winner && berlin.format(new Date(match.matchAt)).startsWith(YEAR)).map(match => {
      const at = berlin.format(new Date(match.matchAt));
      const teams = [match.team1.playerIds, match.team2.playerIds];
      const { sets, tiebreak } = parseResult(match.result);
      const games = [0, 1].map(team => sum(sets, set => set[team]));
      const elos = teams.map(team => team.map(id => eloBefore.get(`${match.id}|${id}`)));
      const rated = elos.flat().every(Number.isFinite);
      const chance = rated ? 1 / (1 + 10 ** ((teamElo(elos[1]) - teamElo(elos[0])) / 500)) : 0.5;
      return {
        id: match.id, season: match.seasonLabel, date: at.slice(0, 10), month: Number(at.slice(5, 7)), minuteOfDay: Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16)),
        at: match.matchAt, matchday: match.matchday, seasonId: match.seasonId, result: match.result, setScore: match.sets,
        teams, sets, tiebreak, games, winner: match.winner - 1, league: match.stage === 'league', weight: match.stage === 'league' ? 1 : 0.5,
        rated, chances: [chance, 1 - chance],
        margin: Math.abs(games[0] - games[1])
      };
    }).sort((a, b) => a.at.localeCompare(b.at));

    const sessions = new Map();
    stats.trainingRounds.filter(round => round.playedOn.startsWith(YEAR)).forEach(round => {
      const id = round.id.replace(/-\d+$/, '');
      const session = sessions.get(id) || { id, date: round.playedOn, month: Number(round.playedOn.slice(5, 7)), rounds: [], players: new Set() };
      session.rounds.push({ teams: [round.team1.playerIds, round.team2.playerIds], weight: round.matchWeight, wins: [round.team1Wins, round.team2Wins] });
      [...round.team1.playerIds, ...round.team2.playerIds].forEach(id => session.players.add(id));
      sessions.set(id, session);
    });
    return { matches, trainings: [...sessions.values()], eloEvents };
  }

  // Wie oft gewann das Team, das nach der angezeigten Siegchance vorn lag? 50 zu 50 zählt nicht als Treffer.
  function forecast({ matches }) {
    const rated = matches.filter(match => match.rated);
    return { hits: rated.filter(match => percent(match.chances[match.winner]) > 50).length, total: rated.length };
  }

  // Titel kommen aus den Auszeichnungen; es zählen Saisons, deren Final Four in diesem Jahr gespielt wurde.
  const yearTitles = ({ matches }, titles) => titles.map(title => ({
    id: title.player_id, kind: title.kind, seasonId: title.season_id, final: matches.filter(match => !match.league && match.seasonId === title.season_id)
  })).filter(title => title.final.length);

  function countMinutes(matches, trainings) {
    const finals = new Map();
    matches.filter(match => !match.league).forEach(match => finals.set(match.date, (finals.get(match.date) || 0) + match.games[0] + match.games[1]));
    return sum(matches.filter(match => match.league), match => 60 - minutesOff(match.games[0] + match.games[1]))
      + sum([...finals.values()], games => 90 - minutesOff(games))
      + trainings.length * 60;
  }

  function countMonths(matches, trainings) {
    const months = Array.from({ length: 12 }, (_, index) => ({ month: index + 1, matches: 0, trainings: 0 }));
    matches.forEach(match => { months[match.month - 1].matches += 1; });
    trainings.forEach(training => { months[training.month - 1].trainings += 1; });
    const most = Math.max(...months.map(month => month.matches + month.trainings));
    return { months, best: months.filter(month => month.matches + month.trainings === most) };
  }

  const totals = (matches, trainings) => ({
    minutes: countMinutes(matches, trainings), matches: matches.length, trainings: trainings.length,
    sets: sum(matches, match => match.sets.length), games: sum(matches, match => match.games[0] + match.games[1])
  });

  // Aus Sicht eines Spielers: own = eigener Teamindex.
  const ownMatches = (data, id) => data.matches.filter(match => match.teams.flat().includes(id)).map(match => {
    const own = match.teams[0].includes(id) ? 0 : 1;
    return { ...match, own, won: match.winner === own, diff: match.games[own] - match.games[1 - own] };
  });

  const eloDelta = (data, id) => sum(data.eloEvents.get(id) || [], event => event.delta || 0);
  const averageStart = matches => sum(matches, match => match.minuteOfDay) / matches.length;

  // Regeln: Typ, Bedingung, danach die Zahlen für die Begründung. Es gilt die erste zutreffende.
  const firstType = (rules, fallback) => {
    const [type, , ...reason] = rules.find(rule => rule[1]) || [fallback];
    return { type, reason };
  };

  function padelType(data, id) {
    const matches = ownMatches(data, id);
    const upset = Math.min(...matches.filter(match => match.won).map(match => match.chances[match.own]));
    const delta = eloDelta(data, id);
    const lead = sum(matches, match => match.diff) / matches.length;
    const tiebreaks = matches.filter(match => match.tiebreak).length;
    const trainings = data.trainings.filter(training => training.players.has(id)).length;
    return firstType([
      ['favoritenschreck', upset <= 0.45, percent(upset)],
      ['elo-rakete', delta >= 100, Math.round(delta)],
      ['dampfwalze', matches.length >= 5 && lead >= 3, lead],
      ['nervenbuendel', tiebreaks >= 2, tiebreaks],
      ['trainingsheld', trainings >= 4, trainings],
      ['frischling', matches.length < 3, matches.length],
      ['frueher-vogel', averageStart(matches) < 630 && matches.filter(match => match.won).length * 2 >= matches.length, averageStart(matches)]
    ], 'kaempferherz');
  }

  function relationships(data, id) {
    const partners = new Map();
    const opponents = new Map();
    const record = (teams, played, wins) => {
      const own = teams.findIndex(team => team.includes(id));
      if (own < 0) return;
      teams[own].filter(other => other !== id).forEach(other => add(partners, other, played, wins[own]));
      teams[1 - own].forEach(other => add(opponents, other, played, wins[own]));
    };
    data.matches.forEach(match => record(match.teams, match.weight, [0, 1].map(team => match.winner === team ? match.weight : 0)));
    data.trainings.forEach(training => training.rounds.forEach(round => record(round.teams, round.weight, round.wins)));
    return { partners: [...partners.values()], opponents: [...opponents.values()] };
  }

  const numberQuiz = (kind, answer) => {
    const step = Math.max(2, Math.round(answer * 0.2));
    return { kind, answer, wrong: answer >= step ? [answer - step, answer + step] : [answer + step, answer + 2 * step] };
  };

  function playerQuiz(data, id, { partners, opponents }) {
    const successful = list => {
      const answer = list.filter(entry => entry.played >= 3 && rate(entry) > 0.5).sort(by(rate, entry => entry.played))[0];
      return answer && { answer, wrong: list.filter(entry => rate(entry) < rate(answer)).sort(by(entry => entry.played)).slice(0, 2) };
    };
    const frequent = () => {
      const [answer, second] = [...partners].sort(by(entry => entry.played));
      if (!answer || answer.played === second?.played) return null;
      return { answer, wrong: partners.filter(entry => entry !== answer).sort(by(entry => entry.played)).slice(0, 2) };
    };
    for (const [kind, quiz] of [['partner', successful(partners)], ['opponent', successful(opponents)], ['frequent', frequent()]]) {
      if (quiz?.wrong.length === 2) return { kind, answer: quiz.answer.id, wrong: quiz.wrong.map(entry => entry.id), played: quiz.answer.played, won: quiz.answer.won };
    }
    // Eine sehr kleine Zahl wäre als Lösung eher bloßstellend.
    const games = sum(ownMatches(data, id), match => match.games[match.own]);
    return games >= 10 ? numberQuiz('games', games) : null;
  }

  function buildPlayer(data, id, titles) {
    const matches = ownMatches(data, id);
    const trainings = data.trainings.filter(training => training.players.has(id));
    if (!matches.length && !trainings.length) return null;
    const wins = matches.filter(match => match.league && match.won).sort(by(match => match.diff, match => Date.parse(match.at)));
    const elo = data.eloEvents.get(id) || [];
    const people = relationships(data, id);
    const { months, best } = countMonths(matches, trainings);
    const mostPlayed = list => [...list].sort(by(entry => entry.played, rate)).slice(0, 3).map(entry => entry.id);
    return {
      totals: totals(matches, trainings), months, best: best[0].matches + best[0].trainings > 1 ? best : [],
      elo: matches.length >= 3 && matches.some(match => match.won) && elo.length ? {
        points: [elo[0].oldElo, ...elo.map(event => event.elo)], delta: eloDelta(data, id),
        peak: Math.max(elo[0].oldElo, ...elo.map(event => event.elo))
      } : null,
      wins: wins.slice(0, 3),
      colleagues: new Set([...people.partners, ...people.opponents].map(entry => entry.id)).size,
      titles: yearTitles(data, titles).filter(title => title.id === id).map(title => ({ kind: title.kind, season: title.final[0].season })),
      topPartners: mostPlayed(people.partners), topOpponents: mostPlayed(people.opponents),
      quiz: playerQuiz(data, id, people), ...padelType(data, id)
    };
  }

  // Punktestand wie auf der Tippseite, ohne Bonusfragen, die erst nach der Saison feststehen.
  const matchPoints = account => account.points - (account.bonus_points || 0);

  // Nur selbst abgegebene, gewertete Partietipps; eigene Partien zählen als passive Wertung nicht mit.
  function prepareTips(data, overview, board) {
    const matches = new Map(data.matches.map(match => [match.id, match]));
    const accounts = new Map(board.map(account => [account.user_id, account]));
    const auto = board.find(account => account.is_benchmark)?.user_id;
    const own = overview.filter(tip => tip.item_type === 'match' && tip.is_tipped && !tip.is_passive && accounts.has(tip.user_id));
    const tips = own.filter(tip => tip.points !== null && matches.has(tip.item_id)).map(tip => {
      const match = matches.get(tip.item_id);
      return { user: tip.user_id, match, prediction: tip.prediction, points: tip.points, correct: tip.points > 0, exact: tip.prediction === match.setScore };
    });
    const crowd = new Map();
    tips.filter(tip => tip.user !== auto).forEach(tip => add(crowd, tip.match.id, 1, tip.correct ? 1 : 0));
    return { tips, accounts, auto, crowd, forecast: forecast(data), submitted: user => own.filter(tip => tip.user_id === user).length };
  }

  function tipperType(tips, autoPoints, crowd) {
    const correct = tips.filter(tip => tip.correct);
    const exact = correct.filter(tip => tip.exact).length;
    const [rare] = correct.map(tip => crowd.get(tip.match.id)).sort((a, b) => rate(a) - rate(b));
    return firstType([
      ['orakel', sum(tips, tip => tip.points) > autoPoints],
      ['adlerauge', rare && rate(rare) <= 0.25, rare?.won, rare?.played],
      ['punktlandung', exact > correct.length - exact, exact, correct.length],
      ['siegerriecher', correct.length / tips.length >= 0.8, correct.length, tips.length]
    ], 'bauchgefuehl');
  }

  function buildTipper(tipData, user, playerId) {
    const { tips, accounts, auto, crowd } = tipData;
    const own = tips.filter(tip => tip.user === user);
    if (!own.length || user === auto) return null;
    const correct = own.filter(tip => tip.correct);

    const charms = new Map();
    own.forEach(tip => tip.match.teams.flat().filter(id => id !== playerId).forEach(id => add(charms, id, 1, tip.points)));
    const [charm, ...others] = [...charms.values()].sort(by(entry => entry.won, entry => entry.played));
    const wrong = others.filter(entry => entry.won < charm.won).slice(0, 2);
    const days = new Map();
    own.forEach(tip => days.set(tip.match.matchday, (days.get(tip.match.matchday) || 0) + tip.points));

    const mine = new Map(own.map(tip => [tip.match.id, tip]));
    const shared = new Map();
    tips.filter(tip => tip.user !== user && tip.user !== auto && mine.has(tip.match.id))
      .forEach(tip => add(shared, tip.user, 1, tip.prediction === mine.get(tip.match.id).prediction ? 1 : 0));
    const twin = [...shared.values()].filter(entry => entry.played >= 5 && rate(entry) >= 0.5).sort(by(rate, entry => entry.played))[0];
    const autoTips = tips.filter(tip => tip.user === auto && mine.has(tip.match.id));
    const comparable = own.filter(tip => autoTips.some(other => other.match.id === tip.match.id));
    const autoPoints = sum(autoTips, tip => tip.points);
    return {
      submitted: tipData.submitted(user), scored: own.length, correct: correct.length, exact: correct.filter(tip => tip.exact).length,
      points: matchPoints(accounts.get(user)), charms: [charm, ...others].slice(0, 3).map(entry => entry.id),
      quiz: wrong.length === 2 ? { kind: 'charm', answer: charm.id, wrong: wrong.map(entry => entry.id), points: charm.won } : numberQuiz('matchday', Math.max(...days.values())),
      twin: twin ? { name: accounts.get(twin.id).display_name, shared: twin.played, same: twin.won } : null,
      auto: autoTips.length ? { own: sum(comparable, tip => tip.points), points: autoPoints, forecast: tipData.forecast } : null,
      ...tipperType(own, autoTips.length ? autoPoints : Infinity, crowd)
    };
  }

  function buildPersonal({ stats, overview = [], board = [], titles = [], playerId = null, userId = null }) {
    const data = prepare(stats);
    return {
      player: playerId ? buildPlayer(data, playerId, titles) : null,
      tipper: userId ? buildTipper(prepareTips(data, overview, board), userId, playerId) : null
    };
  }

  function buildDuo(data) {
    const duos = new Map();
    data.matches.forEach(match => match.teams.forEach((team, index) => {
      const key = [...team].sort().join('|');
      add(duos, key, match.weight, match.winner === index ? match.weight : 0);
      duos.get(key).diff = (duos.get(key).diff || 0) + match.games[index] - match.games[1 - index];
    }));
    data.trainings.forEach(training => training.rounds.forEach(round => round.teams.forEach((team, index) => {
      if (team.length === 2) add(duos, [...team].sort().join('|'), round.weight, round.wins[index]);
    })));
    const duo = [...duos.values()].filter(entry => entry.played >= 3).sort(by(rate, entry => entry.diff || 0, entry => entry.played))[0];
    return duo ? { players: duo.id.split('|'), played: duo.played, won: duo.won, diff: duo.diff || 0 } : null;
  }

  function buildChampion(data, titles) {
    const title = yearTitles(data, titles).find(entry => entry.kind === 'winner');
    if (!title) return null;
    const wins = ownMatches(data, title.id).filter(match => match.seasonId === title.seasonId && match.won);
    return {
      id: title.id, season: title.final[0].season, date: title.final[0].date,
      leagueWins: wins.filter(match => match.league).length, finalWins: wins.filter(match => !match.league).length
    };
  }

  function buildLeague({ stats, overview = [], board = [], titles = [], companies = {} }) {
    const data = prepare(stats);
    const league = data.matches.filter(match => match.league);
    const players = [...new Set(data.matches.flatMap(match => match.teams.flat()))];

    // Knappste Partien: kleinster Abstand im Match-Tiebreak, dann kleinere Spieldifferenz in den Sätzen, dann die jüngere.
    const closest = league.filter(match => match.tiebreak)
      .sort((a, b) => Math.abs(a.tiebreak[0] - a.tiebreak[1]) - Math.abs(b.tiebreak[0] - b.tiebreak[1]) || a.margin - b.margin || b.date.localeCompare(a.date)).slice(0, 3);

    const current = new Map(players.map(id => [id, data.eloEvents.get(id)?.[0]?.oldElo]).filter(entry => Number.isFinite(entry[1])));
    const events = players.flatMap(id => (data.eloEvents.get(id) || []).map(event => ({ id, elo: event.elo, date: berlin.format(new Date(event.matchAt)).slice(0, 10) })));
    const race = [...new Set(events.map(event => event.date))].sort().map(date => {
      events.filter(event => event.date === date).forEach(event => current.set(event.id, event.elo));
      return { date, elos: Object.fromEntries(current) };
    });

    const firms = new Map();
    players.filter(id => companies[id]).forEach(id => {
      const own = ownMatches(data, id).filter(match => match.league);
      const firm = firms.get(companies[id]) || { name: companies[id], players: 0, points: 0, diff: 0 };
      firm.players += own.length ? 1 : 0;
      firm.points += sum(own, match => match.won ? (match.tiebreak ? 2 : 3) : (match.tiebreak ? 1 : 0));
      firm.diff += sum(own, match => match.diff);
      firms.set(firm.name, firm);
    });

    const tipData = prepareTips(data, overview, board);
    const human = tipData.tips.filter(tip => tip.user !== tipData.auto);
    const surprise = [...tipData.crowd.values()].filter(entry => entry.played >= 5).sort((a, b) => rate(a) - rate(b) || b.played - a.played)[0];
    const tipped = new Set(overview.filter(tip => tip.is_tipped && !tip.is_passive).map(tip => tip.user_id));
    const ranking = board.filter(account => !account.is_benchmark && tipped.has(account.user_id)).sort(by(matchPoints, account => account.exact_count));
    const benchmark = board.find(account => account.is_benchmark);
    return {
      totals: totals(data.matches, data.trainings), ...countMonths(data.matches, data.trainings),
      crew: [...new Set([...players, ...data.trainings.flatMap(training => [...training.players])])],
      champion: buildChampion(data, titles), closest, duo: buildDuo(data), race,
      climbers: players.map(id => ({ id, delta: eloDelta(data, id) })).filter(entry => entry.delta > 0).sort(by(entry => entry.delta)).slice(0, 3),
      firms: [...firms.values()].filter(firm => firm.players).map(firm => ({ ...firm, average: firm.points / firm.players })).sort(by(firm => firm.average, firm => firm.diff)),
      tips: human.length ? {
        scored: human.length, tippers: ranking.length, correct: human.filter(tip => tip.correct).length, exact: human.filter(tip => tip.exact).length,
        surprise: surprise ? { match: data.matches.find(match => match.id === surprise.id), tips: surprise.played, correct: surprise.won } : null,
        podium: ranking.slice(0, 3).map(account => ({ name: account.display_name, points: matchPoints(account), exact: account.exact_count })),
        beatAuto: benchmark ? ranking.filter(account => matchPoints(account) > matchPoints(benchmark)).length : null
      } : null
    };
  }

  return { buildLeague, buildPersonal, minutesOff, padelType, parseResult, prepare };
});
