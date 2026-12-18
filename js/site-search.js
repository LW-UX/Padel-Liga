(function () {
  'use strict';

  const core = window.PadelSearchCore;
  const routing = window.PadelSeasonRouting;
  const isSearchShortcut = event => !event.isComposing && !event.altKey && !event.shiftKey
    && event.key.toLowerCase() === 'k' && event.metaKey !== event.ctrlKey;
  if (document.documentElement.classList.contains('is-detail-embed')) {
    window.addEventListener('keydown', event => {
      if (!isSearchShortcut(event) || window.parent === window) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) window.parent.postMessage({ type: 'padel:toggle-search' }, location.origin);
    }, true);
    return;
  }
  const button = document.querySelector('[data-site-search-open]');
  if (!button) return;

  const isTip = document.body.classList.contains('tip-page');
  const isApple = /Mac|iPhone|iPad|iPod/i.test(navigator.userAgentData?.platform || navigator.platform);
  button.querySelector('kbd').textContent = isApple ? '⌘ K' : 'Strg K';
  button.setAttribute('aria-keyshortcuts', isApple ? 'Meta+K' : 'Control+K');
  const stackedFilters = matchMedia('(max-width: 768px), (hover: none), (any-pointer: coarse)');
  const mobileMenu = matchMedia('(max-width: 768px)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let closingTransition = null;

  const dialog = document.createElement('dialog');
  dialog.id = 'site-search-dialog';
  dialog.className = 'dialog dialog--page site-search-dialog';
  dialog.setAttribute('aria-label', 'Website durchsuchen');
  dialog.innerHTML = `
    <div class="dialog-card site-search-card">
      <div class="dialog-copy site-search-content">
        <div class="site-search-field">
          <div class="auth-form site-search-input">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
            <input type="search" aria-label="Suchbegriff" placeholder="Website durchsuchen" autocomplete="off" enterkeyhint="search" autofocus>
          </div>
          <button type="button" class="secondary-button secondary-button--icon site-search-close" aria-label="Suche schließen">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"/></svg>
          </button>
          <div class="site-search-filter-tray" inert>
            <div class="site-search-filters" role="group" aria-label="Treffer filtern">
              <button type="button" class="secondary-button" data-search-filter="all" aria-pressed="true"><span>Alles</span></button>
              <button type="button" class="secondary-button" data-search-filter="matches" aria-pressed="false"><span>Partien</span></button>
              <button type="button" class="secondary-button" data-search-filter="players" aria-pressed="false"><span>Spieler</span></button>
              <button type="button" class="secondary-button" data-search-filter="articles" aria-pressed="false"><span>Artikel</span></button>
            </div>
          </div>
        </div>
        <div class="site-search-output" data-expanded="false" inert>
          <div class="site-search-output-clip">
            <div class="site-search-output-content">
              <p class="hint site-search-status" role="status"></p>
              <button type="button" class="text-link site-search-retry" hidden>Erneut laden</button>
              <div class="site-search-results"></div>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  document.body.append(dialog);

  const input = dialog.querySelector('input');
  const searchField = dialog.querySelector('.site-search-field');
  const filterTray = dialog.querySelector('.site-search-filter-tray');
  const filterChips = dialog.querySelector('.site-search-filters');
  const output = dialog.querySelector('.site-search-output');
  const status = dialog.querySelector('[role="status"]');
  const results = dialog.querySelector('.site-search-results');
  const retry = dialog.querySelector('.site-search-retry');
  const cache = { matches: new Map(), articles: new Map(), trainings: new Map(), achievements: new Map(), comparisons: new Map(), profiles: new Map() };
  const sharedSources = {
    trainings: [{ id: 'scheduled' }, { id: 'confirmed' }],
    achievements: [{ id: 'all' }]
  };
  const delay = 230;
  const maxAge = 60_000;
  // Jede Gruppe zeigt zunächst sechs Treffer; „Weitere laden“ ergänzt jeweils sechs weitere.
  const pageSize = 6;
  let filter = 'all';
  let query = { kind: 'idle' };
  let articlesReady = false;
  let timer = null;
  let returnFocus = null;
  let isComposing = false;
  let filtersRevealed = false;
  let limits = new Map();

  function seasons() {
    return (window.PADEL_SEASONS || []).filter(season => !season.hidden && !/(?:^|-)test(?:-|$)/i.test(season.id));
  }

  function currentSeason() {
    return seasons().find(season => season.id === routing.getRequestedSeasonId())
      || seasons().find(season => season.default) || seasons()[0];
  }

  function getClient() {
    const config = window.PADEL_SUPABASE_CONFIG;
    if (window.PADEL_SUPABASE_CLIENT) return window.PADEL_SUPABASE_CLIENT;
    if (!config || !window.supabase) throw new Error('Saisonabfrage nicht verfügbar.');
    window.PADEL_SUPABASE_CLIENT = window.supabase.createClient(config.url, config.publishableKey);
    return window.PADEL_SUPABASE_CLIENT;
  }

  async function loadMatches(season) {
    const { data, error } = await getClient().rpc('get_public_season', { p_season_id: season.databaseId || season.id });
    if (error || !Array.isArray(data?.matches) || !Array.isArray(data?.participants)) {
      throw error || new Error('Saisondaten fehlen.');
    }
    return data;
  }

  async function loadTrainings(source) {
    if (source.id === 'scheduled' && !window.PadelKonto?.getSession()?.user?.id) return [];
    const client = getClient();
    const request = source.id === 'scheduled'
      ? client.rpc('get_my_training_tasks').select('session_id,played_on,display_time,status,player_ids,guest_names').eq('status', 'scheduled')
      : client.rpc('get_training_sessions').select('session_id,played_on,display_time,players,rounds');
    const { data, error } = await request;
    if (source.id === 'scheduled' && error?.code === '42501') return [];
    if (error || !Array.isArray(data)) throw error || new Error('Trainingsdaten fehlen.');
    const playersById = new Map((window.PADEL_PLAYERS || []).map(player => [player.id, player]));
    return data.map(row => core.normalizeTraining(row, source.id, playersById)).filter(Boolean);
  }

  async function loadAchievements() {
    const { data, error } = await getClient().from('player_achievements').select('player_id, season_id, kind, title');
    if (error || !Array.isArray(data)) throw error || new Error('Auszeichnungen fehlen.');
    return data.map(row => ({ ...row, season_id: routing.normalizeSeasonId(row.season_id) }));
  }

  function loadArticles(season) {
    if (!season.file) return Promise.resolve([]);
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const cleanup = () => script.remove();
      script.padelSearchReceive = editorial => {
        cleanup();
        resolve(editorial.articles || []);
      };
      script.onerror = () => {
        cleanup();
        reject(new Error('Artikel konnten nicht geladen werden.'));
      };
      script.onload = () => {
        cleanup();
        reject(new Error('Artikeldatei konnte nicht gelesen werden.'));
      };
      script.src = isTip ? `../${season.file}` : season.file;
      document.head.append(script);
    });
  }

  function remember(kind, id, data) {
    if (!sharedSources[kind] && !seasons().some(season => season.id === id)) return;
    cache[kind].set(id, { data, time: Date.now() });
    if (kind === 'matches') cache.comparisons.clear();
    if (dialog.open && timer === null) render();
  }

  function load(kind, source, retryErrors) {
    const entry = cache[kind].get(source.id);
    if (entry?.loading) return entry.promise;
    if ((entry?.error && !retryErrors)
      || (entry?.data && !entry.error && (kind === 'articles' || Date.now() - entry.time < maxAge))) return;
    const pending = { ...entry, loading: true, error: false };
    cache[kind].set(source.id, pending);
    const fetchData = { matches: loadMatches, articles: loadArticles, trainings: loadTrainings, achievements: loadAchievements }[kind];
    pending.promise = fetchData(source).then(data => {
      if (cache[kind].get(source.id) === pending) remember(kind, source.id, data);
    }).catch(() => {
      if (cache[kind].get(source.id) !== pending) return;
      cache[kind].set(source.id, { ...entry, error: true });
      if (dialog.open && timer === null) render();
    });
    return pending.promise;
  }

  function searchesAchievements() {
    return query.achievementMode && (filter === 'all' || filter === 'players');
  }

  function relevantKinds() {
    if (searchesAchievements()) return ['achievements'];
    if (query.kind === 'artikel') return filter === 'all' || filter === 'articles' ? ['articles'] : [];
    const showsMatches = filter === 'all' || filter === 'matches';
    if (query.kind === 'date') return showsMatches ? ['matches', 'trainings'] : [];
    if (query.kind === 'player-period') {
      if (!showsMatches) return [];
      return query.period.seasonType ? ['matches'] : ['matches', 'trainings'];
    }
    if (['partie', 'final-four'].includes(query.kind)) return showsMatches ? ['matches'] : [];
    if (query.kind !== 'text') return [];
    if (filter === 'articles') return ['articles'];
    if (filter === 'all') return ['matches', 'trainings', 'articles'];
    return showsMatches ? ['matches', 'trainings'] : ['matches'];
  }

  function loadResults(retryErrors = false) {
    if (retryErrors) {
      cache.comparisons.clear();
      cache.profiles.clear();
    }
    const active = currentSeason();
    const ordered = [...seasons()].sort((a, b) => Number(b.id === active?.id) - Number(a.id === active?.id));
    const deferArticles = filter === 'all' && query.kind === 'text' && !searchesAchievements();
    const kinds = relevantKinds();
    const pending = kinds.filter(kind => !deferArticles || kind !== 'articles')
      .flatMap(kind => (sharedSources[kind] || ordered).map(source => load(kind, source, retryErrors)));
    if (!deferArticles) articlesReady = true;
    render();
    if (deferArticles) {
      const requestedQuery = query;
      Promise.all(pending).then(() => {
        if (!dialog.open || timer !== null || query !== requestedQuery || filter !== 'all') return;
        articlesReady = true;
        ordered.forEach(source => load('articles', source, retryErrors));
        render();
      });
    }
  }

  function titleLink(title, url, description = '') {
    return { title, url, description };
  }

  function playerProfileLink(active, playerId, title, description) {
    const requestedId = routing.getRequestedSeasonId();
    const seasonId = window.PADEL_SEASONS?.some(season => season.id === requestedId) ? requestedId : active.id;
    return { ...titleLink(title, routing.getPlayerProfileUrl(seasonId, playerId), description), playerId };
  }

  function pickerLink() {
    return { title: 'Spieler suchen', openPlayers: true };
  }

  function pageLinks(active, players) {
    if (!active) return [];
    const tipUrl = routing.getSectionUrl(active.id, 'tipptabelle', { area: 'tipp' });
    const tipRankingUrl = routing.getSectionUrl(active.id, 'tippuebersicht', { area: 'tipp' });
    const leagueUrl = section => routing.getSectionUrl(active.id, section);
    const bookingUrl = leagueUrl('infos');
    bookingUrl.hash = 'platzbuchung';
    const isCup = active.visualTheme === 'cup';
    const items = [
      titleLink(isCup ? 'Cup-Übersicht' : 'Startseite', leagueUrl(isCup ? 'partien' : 'start')),
      titleLink('Partien', leagueUrl('partien')),
      titleLink('Infos', leagueUrl('infos')),
      { ...titleLink('Platzbuchung', bookingUrl, 'Infos'), aliases: ['buchen', 'platz buchen'] },
      titleLink('Tippübersicht', tipUrl, 'PadelTipp')
    ];
    for (const [title, anchor, aliases] of [
      ['Spielregeln', 'spielregeln', ['regeln']],
      ['Kurzinfo', 'kurzinfo', []],
      ['Zählweise', 'zaehlweise', ['zaehlweise']],
      ['Ergebnismeldung', 'ergebnismeldung', ['ergebnis']],
      ['Punktevergabe', 'punktevergabe', ['punkte']],
      ['PadelPost', 'artikel', ['archiv']]
    ]) {
      const url = leagueUrl('infos');
      url.hash = anchor;
      items.push({ ...titleLink(title, url, 'Infos'), aliases });
    }
    for (const section of window.PADEL_INFO?.sections || []) {
      for (const group of section.groups || []) {
        const url = leagueUrl('infos');
        url.hash = core.infoGroupAnchor(section.title, group.title);
        const aliases = [group.title.replace(/-/g, ' '), group.title.replace(/-/g, '')];
        if (core.normalize(group.title) === 'stornierung') aliases.push('stornieren');
        items.push({ ...titleLink(group.title, url, `Infos · ${section.title}`), aliases });
      }
    }
    if (!isCup) {
      items.push(titleLink('Statistik', leagueUrl('verlauf')));
      if (!(active.completedAt || cache.matches.get(active.id)?.data?.completedAt)) {
        items.push(titleLink('Rechner', leagueUrl('rechner')));
      }
    }
    const rankingSeason = !isCup ? active : seasons().find(season => season.default && season.visualTheme !== 'cup')
      || seasons().find(season => season.visualTheme !== 'cup');
    if (rankingSeason) {
      items.push({ ...titleLink('Rangliste', routing.getSectionUrl(rankingSeason.id, 'rangliste'), rankingSeason.label),
        descriptionCurrent: Boolean(rankingSeason.default), aliases: ['tabelle', 'ligatabelle', 'saisontabelle', `rangliste ${rankingSeason.label}`] });
      const allTimeUrl = routing.getSectionUrl(rankingSeason.id, 'verlauf');
      allTimeUrl.hash = 'ewige-rangliste';
      items.push({ ...titleLink('Ewige Rangliste', allTimeUrl, 'Statistik'), aliases: ['tabelle', 'ewige tabelle', 'ewig tabelle', 'all-time', 'all time'] });
      const matchTimeUrl = routing.getSectionUrl(rankingSeason.id, 'verlauf');
      matchTimeUrl.hash = 'stats-time-performance';
      items.push(
        { ...titleLink('Früher Vogel', matchTimeUrl, 'Statistik · Ø-Spielbeginn'), aliases: ['frueher vogel'] },
        { ...titleLink('Langschläfer', matchTimeUrl, 'Statistik · Ø-Spielbeginn'), aliases: ['langschlaefer'] }
      );
    }
    items.push({ ...titleLink('Tipprangliste', tipRankingUrl, 'PadelTipp'), aliases: ['tipp rangliste', 'tipp-rangliste', 'tipp tabelle', 'tipptabelle', 'tabelle'] });
    const completedAt = season => season.completedAt || cache.matches.get(season.id)?.data?.completedAt;
    const pastSeasons = seasons().filter(season => !season.hidden && season.visualTheme !== 'cup'
      && season.id !== rankingSeason?.id && completedAt(season))
      .sort((a, b) => String(completedAt(b)).localeCompare(String(completedAt(a))));
    for (const season of pastSeasons) {
      items.push({ ...titleLink('Rangliste', routing.getSectionUrl(season.id, 'rangliste'), season.label),
        aliases: [`rangliste ${season.label}`, `tabelle ${season.label}`, `ligatabelle ${season.label}`, `saisontabelle ${season.label}`] });
    }
    const diagramSeason = rankingSeason?.qualificationPlaces > 4 ? rankingSeason
      : seasons().find(season => season.default && season.qualificationPlaces > 4) || rankingSeason;
    if (diagramSeason) {
      const diagramUrl = routing.getSectionUrl(diagramSeason.id, 'infos');
      diagramUrl.hash = 'turniermodus';
      items.push({ ...titleLink('Turnierbaum', diagramUrl, 'Infos · Kurzinfo'), inlineDiagram: true, aliases: ['modus', 'turniermodus'] });
    }
    const selectedId = window.PadelLigaGetSelectedViewerId?.();
    const selected = players.find(player => player.id === selectedId);
    items.push(selected
      ? playerProfileLink(active, selected.id, 'Profil', selected.name)
      : { ...pickerLink(), title: 'Profil' });
    return items;
  }

  function matchLabel(match) {
    const finalFour = match.stage === 'final-four';
    const number = core.matchNumber(match, finalFour);
    return match.displayLabel || [finalFour ? 'Final Four' : 'Partie', number || ''].join(' ').trim();
  }

  const dateLabel = new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short'
  });

  function matchLink({ match, season, data }, playerById, playerId) {
    const team = item => item?.playerIds?.length
      ? item.playerIds.map(id => playerById.get(id)).filter(Boolean)
      : (item?.qualifierLabels || []).filter(Boolean).map(name => ({ name }));
    const pairing = [team(match.team1), team(match.team2)].filter(players => players.length);
    const listUrl = routing.getSectionUrl(season.id, 'partien');
    listUrl.hash = routing.getMatchListAnchor(match);
    const hasLive = match.stage === 'final-four' && (window.PadelLiveTicker?.hasHistory?.(match.id)
      || window.PadelLiveTicker?.activeMatch?.matchId === match.id);
    const availability = window.PadelPreviewWindow.availability(match, data);
    const url = hasLive ? routing.getLiveUrl(season.id, match)
      : ['analysis', 'preview'].includes(availability) ? routing.getMatchUrl(season.id, match) : listUrl;
    const cancelled = match.cancelledAt || match.isCancelled;
    const played = !cancelled && [1, 2].includes(match.winner);
    const playerTeam = playerId && [match.team1, match.team2].findIndex(team => team?.playerIds?.includes(playerId)) + 1;
    return {
      ...titleLink(matchLabel(match), url),
      pairing,
      pairingSeparator: match.sets || 'vs.',
      boldSeparator: Boolean(match.sets),
      seasonLabel: season.label,
      matchStatus: cancelled ? null : played ? 'played' : 'open',
      outcomes: played && playerTeam ? [{ won: playerTeam === match.winner, tiebreak: /^(2:1|1:2)$/.test(match.sets) }] : [],
      dateLabel: cancelled ? 'Ohne Wertung'
        : match.matchAt && dateLabel.format(new Date(match.matchAt))
    };
  }

  function getMatches(availableSeasons) {
    return availableSeasons.flatMap(season => {
      const payload = cache.matches.get(season.id)?.data;
      if (!payload) return [];
      const matches = payload.matches.filter(match => match.type === 'season').map(match => ({
        ...match, spieltag: match.matchday, sieger: match.winner
      }));
      const data = { ...payload, matches };
      return matches.map(match => ({ season, match, data }));
    });
  }

  function getArticleLinks(availableSeasons) {
    if (!articlesReady || core.quoteAuthorQuery(query) !== null) return [];
    return availableSeasons.flatMap(season => (cache.articles.get(season.id)?.data || [])
      .filter(article => core.articleMatches(article, query, { includeText: filter === 'articles' || filter === 'all' }))
      .map(article => {
        const url = routing.getSectionUrl(season.id, 'infos');
        url.searchParams.set('artikelLesen', '1');
        url.hash = `artikel-${article.spieltag}`;
        return titleLink(article.title, url, season.label);
      }));
  }

  function getQuoteLinks(availableSeasons) {
    if (!articlesReady) return [];
    const players = (window.PADEL_PLAYERS || []).filter(player => player.firma !== 'Test');
    return availableSeasons.flatMap(season => (cache.articles.get(season.id)?.data || [])
      .flatMap(article => core.articleQuotes(article, query, players).map(quote => {
        const url = routing.getSectionUrl(season.id, 'infos');
        url.searchParams.set('artikelLesen', '1');
        url.hash = `artikel-${article.spieltag}`;
        return titleLink(`„${quote.text}“`, url, [quote.author, article.title, season.label].filter(Boolean).join(' · '));
      })));
  }

  const trainingDateLabel = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', dateStyle: 'medium' });

  function getTrainingOutcomes(training, playerId) {
    if (!training.confirmed || !playerId) return [];
    return training.rounds.flatMap(round => {
      const playerTeam = [round.team_one_ids, round.team_two_ids].findIndex(ids => ids?.includes(playerId)) + 1;
      if (!playerTeam) return [];
      const [regular, tiebreak = ''] = String(round.result_details || '').split(/[–-]/, 2);
      const [one, two] = tiebreak.split(':');
      const decider = window.PadelScoreInput.classifyTiebreak(one, two, 10);
      const label = `Paarung ${round.round_number}`;
      const won = (teamOne, teamTwo) => (teamOne > teamTwo ? 1 : 2) === playerTeam;
      if (round.is_complete && decider.state === 'complete') {
        return [{ won: won(decider.team1, decider.team2), tiebreak: true, label }];
      }
      return getProfileCompletedSets(regular).map(({ teamOne, teamTwo }, index) => ({
        won: won(teamOne, teamTwo), label: `${label}, Satz ${index + 1}`
      }));
    });
  }

  function getTrainingResults(playerId) {
    const timestamp = training => `${training.date}T${training.time}`;
    const byId = new Map(sharedSources.trainings.flatMap(source => (cache.trainings.get(source.id)?.data || [])
      .map(training => [training.id, training])));
    return [...byId.values()]
      .filter(training => core.trainingMatches(training, query))
      .sort((a, b) => query.kind === 'date' || query.kind === 'player-period' ? timestamp(a).localeCompare(timestamp(b))
        : Number(a.confirmed) - Number(b.confirmed) || (a.confirmed
          ? timestamp(b).localeCompare(timestamp(a)) : timestamp(a).localeCompare(timestamp(b))))
      .map(training => ({
        title: 'Training',
        matchStatus: training.confirmed ? 'played' : 'open',
        outcomes: getTrainingOutcomes(training, playerId),
        pairing: training.participants.map(player => [player]),
        searchedPlayerIds: new Set(core.trainingSearchNames(training, query).flat().map(player => player.id)),
        pairingSeparator: '·',
        boldSeparator: true,
        dateLabel: [trainingDateLabel.format(new Date(`${training.date}T00:00:00Z`)), training.time].filter(Boolean).join(', ')
      }));
  }

  function getAchievementLinks(active, availableSeasons) {
    if (!active) return [];
    const players = (window.PADEL_PLAYERS || []).filter(player => player.firma !== 'Test');
    const seasonsById = new Map(availableSeasons.map(season => [season.id, season]));
    const achievements = core.groupPlayerAchievements(cache.achievements.get('all')?.data || [], query.achievementMode,
      new Set(players.map(player => player.id)), new Set(seasonsById.keys()));
    return players.filter(player => achievements.has(player.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'))
      .map(player => {
        const labels = achievements.get(player.id).map(award =>
          [award.title, seasonsById.get(award.season_id)?.label].filter(Boolean).join(' '));
        return playerProfileLink(active, player.id, player.name, [...new Set(labels)].join(' · '));
      });
  }

  function getGroups() {
    const active = currentSeason();
    const availableSeasons = [...seasons()].sort((a, b) => Number(b.id === active?.id) - Number(a.id === active?.id));
    const selectedPlayerId = window.PadelLigaGetSelectedViewerId?.();
    if (searchesAchievements()) return { selectedPlayerId, groups: [['players', 'Spieler', getAchievementLinks(active, availableSeasons)]] };
    const allowed = new Set(availableSeasons.flatMap(season =>
      (cache.matches.get(season.id)?.data?.participants || []).map(player => player.playerId)));
    const players = (window.PADEL_PLAYERS || []).filter(player => allowed.has(player.id) && player.firma !== 'Test');
    const byId = new Map(players.map(player => [player.id, player]));
    const searchesNames = query.kind === 'text' || query.kind === 'player-period';
    const names = searchesNames ? core.resolveNames(players, query.query) : [];
    const official = getMatches(availableSeasons);
    const matchTime = entry => entry.match.matchAt ? Date.parse(entry.match.matchAt) : Infinity;
    const matches = official.filter(({ match, season }) => core.matchesQuery(match, query, names, season)).sort((a, b) => {
      if (query.kind === 'date' || query.kind === 'player-period') return matchTime(a) - matchTime(b);
      const bySeason = availableSeasons.indexOf(a.season) - availableSeasons.indexOf(b.season);
      if (bySeason) return bySeason;
      return (matchTime(a) === Infinity) - (matchTime(b) === Infinity) || matchTime(b) - matchTime(a);
    });
    const textMatches = value => query.kind === 'text' && core.normalize(value).includes(query.query);
    const playerLinks = query.kind === 'text' && names.length === 1 ? names[0].map(player =>
      playerProfileLink(active, player.id, player.name, player.firma)) : [];
    return {
      selectedPlayerId,
      searchedPlayerIds: new Set(names.flat().map(player => player.id)),
      pair: query.kind === 'text' && filter === 'all' && names.length === 2 && names.every(group => group.length === 1)
        && names[0][0].id !== names[1][0].id ? { first: names[0][0], second: names[1][0] } : null,
      groups: [
        ['pages', 'Seiten', filter === 'all' ? pageLinks(active, players)
          .filter(item => textMatches(item.title) || item.aliases?.some(textMatches)) : []],
        ['seasons', 'Saisons', filter === 'all' ? availableSeasons.filter(season =>
          [season.label, season.shortLabel].some(textMatches)).map(season =>
          titleLink(season.label, routing.getSeasonUrl(season.id, isTip ? 'tipp' : 'league'))) : []],
        ['players', 'Spieler', filter === 'all' || filter === 'players' ? playerLinks : []],
        ['matches', 'Partien', filter === 'all' || filter === 'matches' ? matches.map(entry => matchLink(entry, byId, selectedPlayerId)) : []],
        ['trainings', 'Trainings', filter === 'all' || filter === 'matches' ? getTrainingResults(selectedPlayerId) : []],
        ['articles', 'Artikel', filter === 'all' || filter === 'articles' ? getArticleLinks(availableSeasons) : []],
        ['quotes', 'Zitate', filter === 'all' || filter === 'articles' ? getQuoteLinks(availableSeasons) : []]
      ]
    };
  }

  function renderGroup(key, title, items, { selectedPlayerId, searchedPlayerIds } = {}) {
    if (!items.length) return;
    const heading = document.createElement('h3');
    heading.textContent = title;
    results.append(heading);
    const limit = limits.get(key) || pageSize;
    for (const item of items.slice(0, limit)) {
      const row = document.createElement(item.url ? 'a' : item.openPlayers ? 'button' : 'div');
      if (item.url) row.href = item.url;
      else if (item.openPlayers) row.type = 'button';
      if (item.openPlayers) row.dataset.searchOpenPlayers = '';
      if (item.playerId) row.dataset.searchPlayerId = item.playerId;
      row.className = 'site-search-result';
      const label = document.createElement('strong');
      label.textContent = item.title;
      if (key === 'players') highlightPlayerName(label, item.playerId, selectedPlayerId);
      if (key === 'matches' || key === 'trainings') {
        const topLine = document.createElement('div');
        topLine.className = 'site-search-match-heading';
        const identity = document.createElement('span');
        identity.className = 'site-search-match-identity';
        if (item.matchStatus) identity.append(renderMatchStatus(item.matchStatus));
        identity.append(label);
        if (item.seasonLabel) {
          const season = document.createElement('span');
          season.className = 'site-search-match-season';
          season.textContent = item.seasonLabel;
          identity.append(season);
        }
        topLine.append(identity);
        if (item.dateLabel) {
          const date = document.createElement('span');
          date.className = 'site-search-match-date';
          date.textContent = item.dateLabel;
          topLine.append(date);
        }
        row.append(topLine);
      } else {
        row.append(label);
      }
      if (item.pairing?.length || item.description) {
        const description = document.createElement('span');
        if (item.pairing) {
          item.pairing.forEach((players, index) => {
            if (index > 0) {
              const separator = document.createElement(item.boldSeparator ? 'strong' : 'span');
              separator.className = 'site-search-pairing-separator';
              const spacing = key === 'matches' && item.boldSeparator ? '  ' : ' ';
              separator.textContent = `${spacing}${item.pairingSeparator}${spacing}`;
              description.append(separator);
            }
            players.forEach((player, nameIndex) => {
              if (nameIndex > 0) {
                const ampersand = document.createElement('span');
                ampersand.className = 'site-search-team-separator';
                ampersand.textContent = ' & ';
                description.append(ampersand);
              }
              description.append(renderSearchPlayerName(player, selectedPlayerId, item.searchedPlayerIds ?? searchedPlayerIds));
            });
          });
        } else {
          description.textContent = item.description;
          if (key === 'pages') highlightPlayerName(description, item.playerId, selectedPlayerId, searchedPlayerIds);
          if (item.descriptionCurrent) {
            const current = document.createElement('em');
            current.textContent = 'aktuell';
            description.append(' ', current);
          }
        }
        if (key === 'matches' || key === 'trainings') {
          const details = document.createElement('div');
          details.className = 'site-search-match-details';
          if (item.outcomes?.length) details.append(renderMatchOutcomes(item.outcomes, key === 'trainings'));
          details.append(description);
          row.append(details);
        } else {
          row.append(description);
        }
      }
      if (item.inlineDiagram) {
        const diagram = document.createElement('div');
        diagram.className = 'site-search-inline-diagram';
        diagram.innerHTML = core.renderQualificationFlow();
        row.append(diagram);
      }
      if (key === 'players' && item.playerId) {
        row.classList.add('site-search-player');
        const details = document.createElement('div');
        details.className = 'site-search-player-details';
        details.append(...row.childNodes);
        const identity = document.createElement('div');
        identity.className = 'site-search-player-identity';
        identity.append(renderPlayerAvatar(item.playerId), details);
        row.append(identity, renderPlayerStats(item.playerId));
      }
      results.append(row);
    }
    if (limit < items.length) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'text-link site-search-more';
      more.dataset.searchMore = key;
      more.textContent = 'Weitere laden';
      more.setAttribute('aria-label', `Weitere ${title} laden (${items.length - limit} übrig)`);
      results.append(more);
    }
  }

  function highlightPlayerName(element, playerId, selectedPlayerId, searchedPlayerIds) {
    if (!playerId) return;
    if (playerId === selectedPlayerId) element.classList.add('site-search-player-selected');
    else if (searchedPlayerIds?.has(playerId)) element.classList.add('site-search-player-searched');
  }

  function renderSearchPlayerName(player, selectedPlayerId, searchedPlayerIds) {
    const name = document.createElement('span');
    name.textContent = player.name;
    highlightPlayerName(name, player.id, selectedPlayerId, searchedPlayerIds);
    return name;
  }

  function renderMatchStatus(status) {
    const played = status === 'played';
    const icon = document.createElement('span');
    icon.className = played ? 'site-search-match-status is-played' : 'site-search-match-status';
    icon.title = played ? 'Gespielt' : 'Offen';
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', icon.title);
    icon.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${played
      ? '<path d="m5 12 4 4L19 6"/>'
      : '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'}</svg>`;
    return icon;
  }

  function renderMatchOutcomes(outcomes, training) {
    const group = document.createElement('span');
    group.className = 'site-search-match-outcomes';
    for (const { won, tiebreak, label } of outcomes) {
      const chip = document.createElement('span');
      chip.className = `form-chip form-${won ? 'win' : 'loss'}${training ? ' form-training' : ''}${tiebreak ? ' form-tiebreak' : ''}`;
      const result = `${won ? 'Sieg' : 'Niederlage'}${tiebreak ? ' im Match-Tiebreak' : ''}`;
      chip.title = label ? `${label}: ${result}` : result;
      chip.setAttribute('role', 'img');
      chip.setAttribute('aria-label', chip.title);
      chip.textContent = won ? 'S' : 'N';
      group.append(chip);
    }
    return group;
  }

  function renderPlayerAvatar(playerId) {
    const player = window.PADEL_PLAYERS.find(player => player.id === playerId);
    const avatar = document.createElement('span');
    avatar.className = 'site-search-player-avatar';
    avatar.setAttribute('aria-hidden', 'true');

    const image = document.createElement('img');
    image.alt = '';
    image.loading = 'lazy';
    image.dataset.playerImage = playerId;
    image.dataset.playerImageVariant = 'thumb';
    const fallback = document.createElement('span');
    fallback.textContent = player?.profileEmoji || '👤';
    image.addEventListener('error', () => {
      image.hidden = true;
      fallback.hidden = false;
    });
    avatar.append(image, fallback);
    window.PadelPlayerImages.apply(avatar);
    return avatar;
  }

  function loadSearchPlayerProfile(playerId) {
    const cached = cache.profiles.get(playerId);
    if (cached && Date.now() - cached.time < maxAge) return cached.promise;
    const entry = { time: Date.now() };
    entry.promise = Promise.resolve().then(async () => {
      const { data, error } = await getClient().rpc('get_player_profile', { p_player_id: playerId });
      if (error || !data?.summary) throw error || new Error('Spielerstatistik nicht verfügbar.');
      return data;
    });
    cache.profiles.set(playerId, entry);
    return entry.promise;
  }

  function renderPlayerStats(playerId) {
    const stats = document.createElement('div');
    stats.className = 'site-search-player-stats';
    stats.setAttribute('aria-busy', 'true');
    const values = new Map();
    for (const [key, label] of [['elo', 'Elo'], ['matches', 'Partien'], ['winRate', 'Siegquote']]) {
      const item = document.createElement('span');
      item.className = 'site-search-player-stat';
      item.title = label;
      const value = document.createElement('span');
      value.textContent = '—';
      item.append(value);
      const caption = document.createElement('span');
      caption.className = 'site-search-player-stat-label';
      caption.textContent = label;
      item.append(caption);
      stats.append(item);
      values.set(key, { value, item, label });
    }
    loadSearchPlayerProfile(playerId).then(profile => {
      const formatted = core.playerSummaryStats(profile.summary);
      for (const [key, { value, item, label }] of values) {
        value.textContent = formatted[key];
        item.setAttribute('aria-label', `${label}: ${formatted[key]}`);
      }
    }).catch(() => {
      stats.title = 'Spielerstatistik gerade nicht verfügbar.';
    }).finally(() => stats.setAttribute('aria-busy', 'false'));
    return stats;
  }

  async function loadComparison(pair) {
    const client = getClient();
    const profile = await loadSearchPlayerProfile(pair.first.id);
    const playersByName = new Map((window.PADEL_PLAYERS || []).map(player => [player.name, player]));
    const togetherMatches = (profile.matches || []).filter(match =>
      getPlayerProfileMatchWeight(match) && (match.partnerNames || []).includes(pair.second.name));
    const comparePlayerIds = [...new Set([pair.second.id, ...togetherMatches.flatMap(match =>
      (match.opponentNames || []).map(name => playersByName.get(name)?.id).filter(Boolean))])]
      .filter(id => id !== pair.first.id);
    const profiles = await loadPlayerProfileCompareElo(comparePlayerIds, client);
    return { profile, other: pair.second, profiles, togetherMatches, comparePlayerIds, playersByName };
  }

  function renderComparison(pair, selectedPlayerId, searchedPlayerIds) {
    const key = JSON.stringify([pair.first.id, pair.second.id]);
    let entry = cache.comparisons.get(key);
    if (!entry || Date.now() - entry.time >= maxAge) {
      entry = { time: Date.now(), loading: true };
      cache.comparisons.set(key, entry);
      const pending = entry;
      loadComparison(pair).then(data => { pending.data = data; }).catch(() => {
        pending.error = true;
      }).finally(() => {
        pending.loading = false;
        if (cache.comparisons.get(key) === pending && dialog.open && timer === null) render();
      });
    }
    const card = document.createElement('section');
    card.className = 'site-search-comparison player-profile-compare';
    const names = document.createElement('strong');
    names.append(renderSearchPlayerName(pair.first, selectedPlayerId, searchedPlayerIds), ' und ',
      renderSearchPlayerName(pair.second, selectedPlayerId, searchedPlayerIds));
    card.append(names);
    const content = document.createElement('div');
    if (entry.data) {
      content.innerHTML = renderPlayerProfileComparisonTables(entry.data);
      const duelNames = content.querySelector('.player-profile-compare-names');
      highlightPlayerName(duelNames.firstElementChild, pair.first.id, selectedPlayerId, searchedPlayerIds);
      highlightPlayerName(duelNames.lastElementChild, pair.second.id, selectedPlayerId, searchedPlayerIds);
    } else {
      content.className = 'hint';
      content.setAttribute('role', 'status');
      content.textContent = entry.error ? 'Vergleich gerade nicht verfügbar.' : 'Vergleich wird geladen …';
      if (entry.error) retry.hidden = false;
    }
    card.append(content);
    results.append(card);
  }

  function setOutputVisible(visible) {
    output.dataset.expanded = String(visible);
    output.inert = !visible;
  }

  function render() {
    if (query.kind === 'idle') {
      setOutputVisible(false);
      return;
    }
    const focused = document.activeElement;
    const focusedUrl = results.contains(focused) ? focused.getAttribute('href') : null;
    results.replaceChildren();
    retry.hidden = true;
    if (query.kind === 'invalid-date') {
      status.textContent = 'Dieses Datum gibt es nicht.';
      setOutputVisible(true);
      return;
    }

    const kinds = relevantKinds();
    const entries = kinds.flatMap(kind => (sharedSources[kind] || seasons()).map(source => cache[kind].get(source.id)));
    const loading = (kinds.includes('articles') && !articlesReady) || entries.some(entry => !entry || entry.loading);
    const failed = entries.some(entry => entry?.error);
    const { pair, groups, selectedPlayerId, searchedPlayerIds } = getGroups();
    const hasResults = Boolean(pair) || groups.some(([, , items]) => items.length);
    if (!loading && !failed && !hasResults) {
      status.textContent = 'Keine Treffer gefunden';
      results.innerHTML = `
        <section class="site-search-help" aria-label="Suchhilfe">
          <p>Hier sind Suchvorschläge zum Ausprobieren. Mit „Alles“ kannst du nach allen Beispielen suchen. Die anderen Chips grenzen die Suche ein.</p>
          <dl>
            <div>
              <dt>Profile und Spielervergleiche</dt>
              <dd><ul>
                <li>Spielerprofile nach Name oder Kürzel, z. B. „Luca“ oder „LW“</li>
                <li>Zwei Spieler „Im Duell“ und „Im Team“ vergleichen, z. B. mit „Luca Marco“</li>
                <li>Spieler mit Auszeichnungen über „Medaille“ oder „Champion“</li>
              </ul></dd>
            </div>
            <div>
              <dt>Partien, Trainings und Termine</dt>
              <dd><ul>
                <li>Partien über ihre Nummer, z. B. „P12“ oder „F2“ fürs Final Four</li>
                <li>Trainings mit dem Suchwort „Training“</li>
                <li>Partien und Trainings nach Datum oder Monat, z. B. „21.11.2026“ oder „November 2026“</li>
                <li>Partien und Trainings mit bis zu vier Spielern suchen, z. B. „Luca + Marco“</li>
                <li>Spieler mit Zeitraum, z. B. „Luca Winter“, „Luca Mai 2026“ oder „Luca 2026“</li>
              </ul></dd>
            </div>
            <div>
              <dt>Artikel und Zitate</dt>
              <dd><ul>
                <li>Artikel nach Titel, Textausschnitt oder Nummer, z. B. „A7“</li>
                <li>Alle Zitate mit „Zitat“ oder Zitate einer Person, z. B. mit „Zitat + Luca“</li>
              </ul></dd>
            </div>
            <div>
              <dt>Seiten und Saisons</dt>
              <dd><ul>
                <li>Seiten und Infos wie „Rangliste“, „Spielregeln“ oder „Platzbuchung“</li>
                <li>Saisons wie „Winter 2026“</li>
              </ul></dd>
            </div>
          </dl>
        </section>`;
      setOutputVisible(true);
      return;
    }
    const base = query.label || '';
    const message = loading ? 'Suche läuft …'
      : failed ? 'Ein Teil der Suche ist gerade nicht verfügbar.' : '';
    retry.hidden = !failed;
    status.textContent = [base, message].filter(Boolean).join(' · ');
    if (pair && seasons().every(season => {
      const entry = cache.matches.get(season.id);
      return entry?.data && !entry.loading && !entry.error;
    })) {
      renderComparison(pair, selectedPlayerId, searchedPlayerIds);
    }
    groups.forEach(group => renderGroup(...group, { selectedPlayerId, searchedPlayerIds }));
    setOutputVisible(true);
    if (focusedUrl) [...results.querySelectorAll('a')].find(link => link.getAttribute('href') === focusedUrl)?.focus({ preventScroll: true });
  }

  function schedule(immediate = false, keepFilters = false) {
    clearTimeout(timer);
    timer = null;
    query = core.parseQuery(input.value);
    articlesReady = false;
    limits = new Map();
    if (immediate || query.kind === 'idle') {
      if (query.kind !== 'idle' && !keepFilters) retractFilters();
      loadResults();
      return;
    }
    // Keep the panel steady while typing, but make the old matches temporarily inert.
    output.inert = true;
    timer = setTimeout(() => {
      timer = null;
      retractFilters();
      loadResults();
    }, delay);
  }

  function syncFilterTray() {
    if (stackedFilters.matches) {
      filterTray.inert = false;
      return;
    }
    filterTray.inert = !filtersRevealed;
    if (filtersRevealed) filterTray.style.setProperty('--search-filters-width', `${filterChips.offsetWidth}px`);
  }

  function revealFilters() {
    filtersRevealed = true;
    syncFilterTray();
  }

  function retractFilters() {
    if (!filtersRevealed || stackedFilters.matches) return;
    if (filterTray.contains(document.activeElement)) input.focus({ preventScroll: true });
    filtersRevealed = false;
    syncFilterTray();
  }

  // Mobil aus dem Menü geöffnet, übernimmt das Suchfeld die Lage des Menü-Suchfelds, statt nach oben zu springen.
  function anchorToTrigger() {
    const rect = mobileMenu.matches && button.closest('.site-menu.active') ? button.getBoundingClientRect() : null;
    if (!rect?.height || rect.bottom <= 0 || rect.top >= innerHeight) {
      delete dialog.dataset.anchored;
      return false;
    }
    // Der Button ist beim Antippen kurz verkleinert; Mitte und Layoutgröße ergeben seine ruhende Lage.
    const left = rect.left + rect.width / 2 - button.offsetWidth / 2;
    const top = rect.top + rect.height / 2 - button.offsetHeight / 2;
    dialog.style.setProperty('--search-anchor-top', `${Math.max(top, 8)}px`);
    // Das Menü ist symmetrisch; der linke Abstand gilt deshalb auf beiden Seiten.
    dialog.style.setProperty('--search-anchor-inline', `${Math.max(left, 8)}px`);
    dialog.dataset.anchored = '';
    return true;
  }

  function open() {
    closingTransition?.cancel();
    if (dialog.open) {
      input.focus();
      return;
    }
    returnFocus = document.activeElement;
    window.PadelGlobalActions?.close();
    filtersRevealed = false;
    syncFilterTray();
    const anchored = anchorToTrigger();
    if (anchored) dialog.dataset.transition = '';
    dialog.showModal();
    // Establish the collapsed layout before restoring a query from the previous opening.
    void output.offsetHeight;
    if (anchored) delete dialog.dataset.transition;
    schedule(true);
    input.focus();
    input.select();
  }

  function closeSearch() {
    closingTransition?.cancel();
    if (!dialog.open || !('anchored' in dialog.dataset) || reducedMotion.matches || !anchorToTrigger()) {
      dialog.close();
      return;
    }
    // Rückwärts ausblenden: Das Feld bleibt stehen, das Menü erscheint wieder darunter.
    input.blur();
    dialog.dataset.transition = '';
    const finish = () => {
      clearTimeout(fallback);
      dialog.removeEventListener('transitionend', onEnd);
      closingTransition = null;
    };
    const onEnd = event => {
      if (event.target !== dialog || event.propertyName !== 'background-color') return;
      finish();
      dialog.close();
    };
    const fallback = setTimeout(() => {
      finish();
      dialog.close();
    }, 400);
    dialog.addEventListener('transitionend', onEnd);
    closingTransition = {
      cancel() {
        finish();
        delete dialog.dataset.transition;
      }
    };
  }

  function selectFilter(value) {
    filter = value;
    dialog.querySelectorAll('[data-search-filter]').forEach(node => {
      const selected = node.dataset.searchFilter === filter;
      node.setAttribute('aria-pressed', String(selected));
      if (selected) {
        input.placeholder = filter === 'all' ? 'Website durchsuchen' : `${node.textContent} durchsuchen`;
        input.setAttribute('aria-label', filter === 'all' ? 'Suchbegriff' : `Suchbegriff, Filter ${node.textContent}`);
      }
    });
  }

  button.addEventListener('click', open);
  // Mobil ist die Suche eine eigene Seite: Die Zurück-Geste schließt sie wieder.
  if (window.PadelMobileDialogPages) {
    window.PadelMobileDialogPages.register({ isOpen: () => dialog.open, close: () => dialog.close() });
    new MutationObserver(() => window.PadelMobileDialogPages.sync())
      .observe(dialog, { attributes: true, attributeFilter: ['open'] });
  }
  dialog.querySelector('.site-search-close').addEventListener('click', closeSearch);
  stackedFilters.addEventListener?.('change', () => {
    if (dialog.open && filterTray.contains(document.activeElement)) filtersRevealed = true;
    syncFilterTray();
  });
  dialog.addEventListener('pointermove', event => {
    if (!dialog.open || !filterTray.inert || event.pointerType === 'touch' || event.target === dialog) return;
    if (searchField.contains(event.target)) revealFilters();
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) {
      closeSearch();
      return;
    }
    const control = event.target.closest('[data-search-filter]');
    if (!control) return;
    selectFilter(control.dataset.searchFilter);
    schedule(true, true);
  });
  dialog.addEventListener('close', () => {
    closingTransition?.cancel();
    delete dialog.dataset.transition;
    clearTimeout(timer);
    timer = null;
    setOutputVisible(false);
    (returnFocus?.matches('body') ? button : returnFocus)?.focus({ preventScroll: true });
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeSearch();
  });
  input.addEventListener('compositionstart', () => { isComposing = true; });
  input.addEventListener('compositionend', () => {
    isComposing = false;
    schedule();
  });
  input.addEventListener('input', () => { if (!isComposing) schedule(); });
  retry.addEventListener('click', () => loadResults(true));

  results.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (link) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const playerId = link.dataset.searchPlayerId;
      if (playerId && window.PadelLigaOpenPlayerProfile && (isTip || window.PadelLigaGetSeasonData?.())) {
        event.preventDefault();
        const trigger = returnFocus?.matches('body') ? button : returnFocus;
        returnFocus = null;
        closeSearch();
        void window.PadelLigaOpenPlayerProfile(playerId, trigger);
        return;
      }
      if (link.href === location.href) {
        returnFocus = null;
        requestAnimationFrame(() => window.PadelLigaRevealSearchTarget?.());
      }
      // Mobil ersetzt das Ziel den Zurück-Schritt der Suche; Zurück führt dann dorthin, wo die Suche geöffnet wurde.
      const replacesSearchEntry = window.PadelMobileDialogPages?.release() && link.href !== location.href;
      if (replacesSearchEntry) event.preventDefault();
      dialog.close();
      if (replacesSearchEntry) location.replace(link.href);
      return;
    }
    if (event.target.closest('[data-search-open-players]')) {
      selectFilter('players');
      input.value = '';
      schedule(true);
      input.focus();
    }
    const more = event.target.closest('[data-search-more]');
    if (more) {
      const index = [...results.querySelectorAll('a, button')].indexOf(more);
      const key = more.dataset.searchMore;
      limits.set(key, (limits.get(key) || pageSize) + pageSize);
      render();
      results.querySelectorAll('a, button')[index]?.focus();
    }
  });

  dialog.addEventListener('keydown', event => {
    if (isComposing || event.isComposing) return;
    if (event.key === 'Tab' && !event.shiftKey && event.target === input && filterTray.inert) {
      event.preventDefault();
      revealFilters();
      filterChips.querySelector('button').focus();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
      return;
    }
    const rows = output.inert ? [] : [...results.querySelectorAll('a, button')];
    if (event.key === 'Enter' && event.target === input) {
      if (timer !== null) schedule(true);
      else rows[0]?.click();
      event.preventDefault();
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const index = rows.indexOf(event.target);
    if (event.target !== input && index < 0) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' && index <= 0) input.focus();
    else rows[Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))]?.focus();
  });

  window.addEventListener('keydown', event => {
    if (!isSearchShortcut(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (dialog.open) closeSearch();
    else open();
  }, true);

  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.data?.type !== 'padel:toggle-search'
      || ![...document.querySelectorAll('iframe')].some(frame => frame.contentWindow === event.source)) return;
    if (dialog.open) closeSearch();
    else open();
  });

  window.addEventListener('padel:auth-state-changed', () => {
    cache.trainings.clear();
    if (dialog.open && timer === null) loadResults();
  });

  window.addEventListener('padel:training-data-changed', () => {
    cache.trainings.clear();
    cache.comparisons.clear();
    cache.profiles.clear();
    if (dialog.open && timer === null) loadResults();
  });

  for (const event of ['padel:official-result-changed', 'padel:profile-data-changed']) {
    window.addEventListener(event, () => {
      cache.profiles.clear();
      cache.comparisons.clear();
      if (dialog.open && timer === null) render();
    });
  }

  window.PadelSiteSearch = {
    rememberSeason: (id, data) => remember('matches', id, data),
    rememberEditorial: data => remember('articles', data.id, data.articles || [])
  };
})();
