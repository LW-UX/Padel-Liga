(function () {
  const state = {
    client: null,
    initialized: false,
    activeMatch: null,
    historyMatchIds: new Set(),
    matchId: null,
    view: 'match',
    payload: null,
    overviewPayloads: [],
    prematchFacts: null,
    prematchFactsLoading: false,
    prematchFactsError: false,
    poll: null,
    pollLoading: false,
    pollError: false,
    pollSubmitting: false,
    pollSelectionOpen: false,
    pollMessage: '',
    pollBrowserId: null,
    pollLayoutObserver: null,
    statusChannel: null,
    statusConnected: false,
    auth: null,
    accountData: { matches: [], requests: [] },
    candidates: new Map(),
    assignmentEditors: new Set(),
    startModes: new Map(),
    selectedWinners: new Map(),
    pendingScoreActions: new Map(),
    processingMatches: new Set(),
    accountMessage: '',
    loadRequestId: 0
  };

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  // Direkt verlinkte und eingebettete Partievorschauen öffnen vor der
  // asynchronen Liveticker-Initialisierung. Der Bild-Fallback muss deshalb
  // bereits beim Laden des Moduls aktiv sein.
  document.addEventListener('error', event => {
    const image = event.target.closest?.('[data-detail-player-image]');
    if (!image) return;
    image.hidden = true;
    image.nextElementSibling?.removeAttribute('hidden');
  }, true);

  const playerImageAttributes = playerId => window.PadelPlayerImages?.attributes(playerId) || 'hidden';
  const playerImageFallbackAttribute = playerId => window.PadelPlayerImages ? window.PadelPlayerImages.fallbackAttribute(playerId) : '';

  function getClient() {
    if (state.client) return state.client;
    const config = window.PADEL_SUPABASE_CONFIG;
    if (!config?.url || !config?.publishableKey || !window.supabase?.createClient) return null;
    state.client = window.PADEL_SUPABASE_CLIENT || window.supabase.createClient(config.url, config.publishableKey);
    window.PADEL_SUPABASE_CLIENT = state.client;
    return state.client;
  }

  function isMissingRpc(error) {
    return error?.code === 'PGRST202' || /(?:live_(?:ticker|status|scorer|match|point|game|tiebreak)|final_four_(?:overview|poll))/i.test(String(error?.message || ''));
  }

  function triggersGlobalLiveButton(activeMatch) {
    if (!activeMatch?.matchId) return false;
    const season = (window.PADEL_SEASONS || []).find(option => String(option.id) === String(activeMatch.seasonId));
    return !season?.hidden;
  }

  function formatDateTime(value) {
    if (!value) return 'Termin offen';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    }).format(date).replace(',', ' ·') + ' Uhr';
  }

  function formatDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric'
    }).format(date);
  }

  function renderDialogSeasonLabel(payload) {
    const target = document.getElementById('detail-view-context');
    if (!target) return;
    target.textContent = [payload?.seasonLabel, formatDate(payload?.matchAt)].filter(Boolean).join(' · ');
  }

  function pointLabel(session) {
    if (!session) return '0:0';
    if (session.isTiebreak) return `${session.teamOneTiebreak}:${session.teamTwoTiebreak}`;
    const values = ['0', '15', '30', '40'];
    return `${values[session.teamOnePoints] || '0'}:${values[session.teamTwoPoints] || '0'}`;
  }

  function scoringMode(session) {
    return session?.scoringMode === 'games' ? 'games' : 'points';
  }

  function scoringModeLabel(session) {
    return scoringMode(session) === 'games' ? 'Einfacher Liveticker' : 'Detaillierter Liveticker';
  }

  function createActionId() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    const bytes = new Uint8Array(16);
    if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
    else bytes.forEach((_, index) => { bytes[index] = Math.floor(Math.random() * 256); });
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function getPollBrowserId() {
    if (state.pollBrowserId) return state.pollBrowserId;
    const storageKey = 'padel-final-four-poll-browser-id';
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(stored || '')) {
        state.pollBrowserId = stored;
        return stored;
      }
      state.pollBrowserId = createActionId();
      window.localStorage.setItem(storageKey, state.pollBrowserId);
    } catch (_) {
      state.pollBrowserId = createActionId();
    }
    return state.pollBrowserId;
  }

  function profileEmoji(playerId) {
    return (window.PADEL_PLAYERS || []).find(player => player.id === playerId)?.profileEmoji || '👤';
  }

  function playerInitials(playerId, displayName) {
    const storedInitials = (window.PADEL_PLAYERS || [])
      .find(player => String(player.id) === String(playerId))?.initials;
    if (storedInitials) return storedInitials;
    return String(displayName || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(part => part.charAt(0))
      .join('')
      .toLocaleUpperCase('de-DE');
  }

  function disconnectPollLayoutObserver() {
    state.pollLayoutObserver?.disconnect();
    state.pollLayoutObserver = null;
  }

  function syncPollOuterAlignment() {
    const segments = [...document.querySelectorAll('.live-overview-poll-segment')];
    segments.forEach(segment => {
      const segmentWidth = segment.getBoundingClientRect().width;
      const name = segment.querySelector('.live-overview-poll-name');
      const percentage = segment.querySelector('.live-overview-poll-percentage');
      const nameWidth = name?.getBoundingClientRect().width || 0;
      const percentageWidth = percentage && getComputedStyle(percentage).display !== 'none'
        ? percentage.getBoundingClientRect().width
        : 0;
      segment.classList.toggle('is-poll-name-overflowing', nameWidth > segmentWidth + 0.5);
      segment.classList.toggle('is-poll-percentage-overflowing', percentageWidth > segmentWidth + 0.5);
    });
  }

  function observePollLayout() {
    disconnectPollLayoutObserver();
    const segments = [...document.querySelectorAll('.live-overview-poll-segment')];
    if (!segments.length) return;
    syncPollOuterAlignment();
    if (!window.ResizeObserver) return;
    state.pollLayoutObserver = new ResizeObserver(syncPollOuterAlignment);
    segments.forEach(segment => {
      state.pollLayoutObserver.observe(segment);
      const name = segment.querySelector('.live-overview-poll-name');
      const percentage = segment.querySelector('.live-overview-poll-percentage');
      if (name) state.pollLayoutObserver.observe(name);
      if (percentage) state.pollLayoutObserver.observe(percentage);
    });
  }

  function renderPlayer(player, currentServerId) {
    const serving = player.playerId === currentServerId;
    return `<button class="match-detail-player player-profile-link" type="button" data-player-profile-id="${escapeHtml(player.playerId)}">
      ${serving ? '<span class="live-ticker-serve" title="Aufschlag" aria-label="hat Aufschlag">◉</span>' : ''}
      <span class="match-detail-player-photo" aria-hidden="true">
        <img class="match-detail-player-image" ${playerImageAttributes(player.playerId)} alt="" data-detail-player-image>
        <span class="match-detail-player-emoji"${playerImageFallbackAttribute(player.playerId)}>${escapeHtml(profileEmoji(player.playerId))}</span>
      </span>
      <span class="match-detail-player-name">${escapeHtml(player.displayName)}</span>
      <small class="hint match-detail-player-elo">${Number.isFinite(Number(player.currentElo)) ? `${Math.round(Number(player.currentElo))} Elo` : 'Elo –'}</small>
    </button>`;
  }

  function renderTeam(players, team, currentServerId) {
    return `<div class="match-detail-team match-detail-team-${team}">
      ${players.filter(player => Number(player.team) === team).map(player => renderPlayer(player, currentServerId)).join('')}
    </div>`;
  }

  function getPayloadWinProbability(payload) {
    const getTeamElo = team => {
      const elos = (payload?.players || [])
        .filter(player => Number(player.team) === team)
        .map(player => player.currentElo == null ? null : Number(player.currentElo))
        .sort((a, b) => a - b);
      if (elos.length !== 2 || elos.some(elo => !Number.isFinite(elo))) return null;
      return elos[0] * 0.7 + elos[1] * 0.3;
    };
    const teamOneElo = getTeamElo(1);
    const teamTwoElo = getTeamElo(2);
    if (!Number.isFinite(teamOneElo) || !Number.isFinite(teamTwoElo)) return null;
    const teamOne = Math.round(100 / (1 + Math.pow(10, (teamTwoElo - teamOneElo) / 500)));
    return { team1: teamOne, team2: 100 - teamOne };
  }

  function renderProbabilityScore(probability, className = '', showPercentSign = true) {
    if (!probability) return '';
    const classes = ['match-probability', className].filter(Boolean).join(' ');
    const suffix = showPercentSign ? '%' : '';
    return `<span class="${classes}" aria-label="Gewinnwahrscheinlichkeit ${probability.team1} zu ${probability.team2} Prozent">
      <span class="match-probability-value">${probability.team1}${suffix}</span>
      <span class="match-probability-separator" aria-hidden="true">:</span>
      <span class="match-probability-value">${probability.team2}${suffix}</span>
    </span>`;
  }

  function groupGames(events = []) {
    const groups = [];
    events.forEach(event => {
      let group = groups.find(item => item.gameNumber === event.gameNumber);
      if (!group) {
        group = { gameNumber: event.gameNumber, events: [] };
        groups.push(group);
      }
      group.events.push(event);
    });
    return groups.filter(group => group.events.some(event => event.gameEnded));
  }

  function getHistoryGameServer(game, playersById) {
    const serverIds = [...new Set(game.events.map(event => event.serverPlayerId).filter(Boolean))];
    return serverIds.length === 1 ? playersById.get(serverIds[0]) : null;
  }

  function renderHistory(payload) {
    if (payload.corrected) {
      return '<div class="live-ticker-empty">Der ursprüngliche Liveticker-Verlauf wurde nachträglich korrigiert. Maßgeblich ist das offizielle Ergebnis.</div>';
    }
    const session = payload.session;
    const players = payload.players || [];
    const playersById = new Map(players.map(player => [player.playerId, player]));
    const games = groupGames(session?.events || []);
    if (!games.length) return '<div class="live-ticker-empty">Nach dem ersten abgeschlossenen Spiel erscheint hier der Spielverlauf.</div>';
    return `<div class="live-ticker-history">${games.map(game => {
      const last = game.events.at(-1);
      const server = getHistoryGameServer(game, playersById);
      const serverTeam = Number(server?.team);
      const breakLabel = last.break ? '<strong>BREAK</strong>' : '';
      const serverName = server ? escapeHtml(server.displayName) : '';
      const left = serverTeam === 1 ? `${breakLabel}${serverName} <span aria-hidden="true">◉</span>` : '';
      const right = serverTeam === 2 ? `<span aria-hidden="true">◉</span> ${serverName}${breakLabel}` : '';
      const points = scoringMode(session) === 'games'
        ? (last.tiebreakScore ? `Tiebreak ${escapeHtml(last.tiebreakScore)}` : '')
        : game.events
          .map(event => event.pointLabel)
          .filter(label => label && label !== 'Spiel')
          .map(escapeHtml)
          .join(' · ');
      return `<article class="live-ticker-game" data-live-game-row>
        <div class="live-ticker-game-line">
          <div class="live-ticker-game-server live-ticker-game-server-1">${left}</div>
          <div class="score score--game">${last.teamOneGames}:${last.teamTwoGames}</div>
          <div class="live-ticker-game-server live-ticker-game-server-2">${right}</div>
        </div>
        ${points ? `<div class="live-ticker-game-points" data-live-game-points>${points}</div>` : ''}
      </article>`;
    }).join('')}</div>`;
  }

  function renderMatchSwitchStatus(match) {
    if (match.isLive) return '● Live';
    if (match.result) return escapeHtml(match.result);
    if (match.hasHistory) return 'Beendet';
    return 'Offen';
  }

  function renderSwitcher(payload) {
    const switcher = document.getElementById('final-four-view-switcher');
    if (!switcher) return;
    switcher.innerHTML = `<button type="button"
      class="${state.view === 'overview' ? 'active' : ''}"
      aria-label="Final-Four-Übersicht"
      data-live-overview>Übersicht</button>${(payload.matches || []).map((match, index) => `<button type="button"
      class="${state.view === 'match' && match.matchId === payload.matchId ? 'active' : ''}"
      aria-label="Partie ${index + 1}, ${renderMatchSwitchStatus(match)}"
      data-live-match-id="${escapeHtml(match.matchId)}">Partie ${index + 1}</button>`).join('')}`;
  }

  function getTeamPlayers(payload, team) {
    return (payload.players || []).filter(player => Number(player.team) === team);
  }

  function renderOverviewTeam(payload, team) {
    return getTeamPlayers(payload, team)
      .map(player => `<span class="match-player">${escapeHtml(player.displayName)}</span>`)
      .join('<span class="team-sep">&amp;</span>');
  }

  function getOverviewMatchState(payload) {
    const session = payload.session;
    const isLive = ['live', 'needs_server', 'ready_to_finish'].includes(session?.status);
    if (isLive) {
      return {
        isLive: true,
        isFinished: false,
        score: `${session.teamOneGames}:${session.teamTwoGames}`
      };
    }
    if (payload.result) return { isLive: false, isFinished: true, score: payload.result };
    return {
      isLive: false,
      isFinished: false,
      score: '–:–',
      probability: getPayloadWinProbability(payload)
    };
  }

  function formatPrematchNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 }).format(number);
  }

  function formatPrematchDate(value) {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: '2-digit'
    }).format(date);
  }

  function renderPrematchHistoryResults(items) {
    const results = Array.isArray(items) ? [...items] : [];
    if (!results.length) return '<span class="live-overview-prematch-empty">—</span>';
    const outcomeLabels = { win: ['S', 'Sieg'], loss: ['N', 'Niederlage'], draw: ['U', 'Unentschieden'] };
    return `<div class="live-overview-prematch-history">${results.map(item => {
      const [shortLabel, outcomeLabel] = outcomeLabels[item.outcome] || ['–', 'Ohne Wertung'];
      const matchTiebreakLabel = item.decidedByMatchTiebreak ? ' im Match-Tie-Break' : '';
      const context = [item.label || 'Ligapartie', formatPrematchDate(item.date)]
        .filter(Boolean)
        .join(' · ');
      const description = `${outcomeLabel}${matchTiebreakLabel}${context ? ` · ${context}` : ''}`;
      return `<span class="form-chip form-${['win', 'loss'].includes(item.outcome) ? item.outcome : 'unfinished'}${item.decidedByMatchTiebreak ? ' form-tiebreak' : ''}" aria-label="${escapeHtml(description)}" title="${escapeHtml(description)}">${shortLabel}</span>`;
    }).join('')}</div>`;
  }

  function renderPrematchLeagueHistory(player) {
    return renderPrematchHistoryResults(player.leagueHistory);
  }

  function renderPrematchStreak(player) {
    const length = Number(player.streak?.length);
    if (!Number.isFinite(length) || length < 3) return '–';
    return `${length} Siege in Folge`;
  }

  function renderPrematchRelationships(player) {
    const labels = {
      successPartner: 'Erfolgspartner',
      fearedPartner: 'Angstpartner',
      favoriteOpponent: 'Lieblingsgegner',
      fearedOpponent: 'Angstgegner'
    };
    const relationships = Array.isArray(player.relationships) ? player.relationships : [];
    if (!relationships.length) return '<span class="live-overview-prematch-empty">—</span>';
    return `<div class="live-overview-prematch-relationships">${relationships.map(relationship => `<div>
      <span>${escapeHtml(labels[relationship.kind] || 'Beziehung')}:</span>
      <button type="button" class="player-profile-link" data-player-profile-id="${escapeHtml(relationship.playerId)}">${escapeHtml(relationship.name)}</button>
      <small>${formatPrematchNumber(relationship.wins)} von ${formatPrematchNumber(relationship.matches)}</small>
    </div>`).join('')}</div>`;
  }

  function renderPrematchFacts() {
    if (state.prematchFactsLoading) {
      return `<section class="widget live-overview-section live-overview-prematch-section">
        <h3>Prematch-Fakten</h3>
        <div class="live-overview-prematch-status">Prematch-Fakten werden geladen …</div>
      </section>`;
    }
    if (state.prematchFactsError) {
      return `<section class="widget live-overview-section live-overview-prematch-section">
        <h3>Prematch-Fakten</h3>
        <div class="live-overview-prematch-status">Die Prematch-Fakten sind derzeit nicht verfügbar.</div>
      </section>`;
    }
    const players = state.prematchFacts?.players;
    if (!Array.isArray(players) || ![4, 5].includes(players.length)) return '';
    const activePlayers = players.filter(player => player.participationStatus !== 'withdrawn');
    const withdrawnPlayer = players.find(player => player.participationStatus === 'withdrawn');
    if (activePlayers.length !== 4 || (players.length === 5 && !withdrawnPlayer)) return '';
    const replacementPlayer = activePlayers.find(player => player.participationStatus === 'replacement');
    const showRelationships = activePlayers.some(player =>
      Array.isArray(player.relationships) && player.relationships.length
    );

    return `<section class="widget live-overview-section live-overview-prematch-section">
      <div class="heading-row heading-row--center live-overview-prematch-heading">
        <h3>Prematch-Fakten</h3>
        <span class="th-help-wrap">
          <span class="help-icon" tabindex="0" aria-label="Titelprognose erklären">?</span>
          <span class="help-tooltip"><span class="help-block">Die Titelprognose basiert auf den Siegchancen in den drei wechselnden Teams.</span><span class="help-block">Stand vor Beginn des Final Four.</span>${replacementPlayer ? `<span class="help-block">${escapeHtml(replacementPlayer.displayName)} ist für ${escapeHtml(replacementPlayer.replacesDisplayName)} nachgerückt.</span>` : ''}</span>
        </span>
      </div>
      <div class="live-overview-prematch-grid${showRelationships ? ' has-relationships' : ''}">${activePlayers.map((player, index) => `<article class="live-overview-prematch-player live-overview-prematch-player-${index + 1}">
        <button type="button" class="match-detail-player live-overview-prematch-card player-profile-link" data-player-profile-id="${escapeHtml(player.playerId)}">
          <span class="match-detail-player-photo" aria-hidden="true">
            <img class="match-detail-player-image" ${playerImageAttributes(player.playerId)} alt="" data-detail-player-image>
            <span class="match-detail-player-emoji"${playerImageFallbackAttribute(player.playerId)}>${escapeHtml(profileEmoji(player.playerId))}</span>
          </span>
          <span class="match-detail-player-name">${escapeHtml(player.displayName)}${player.participationStatus === 'replacement' ? '<span aria-hidden="true">*</span><span class="sr-only">, nachgerückt</span>' : ''}</span>
          <small class="hint match-detail-player-elo">${Number.isFinite(Number(player.elo)) ? `${Math.round(Number(player.elo))} Elo` : 'Elo –'}</small>
        </button>
        <div class="live-overview-prematch-fact live-overview-prematch-forecast">
          <span class="live-overview-prematch-label">Titelprognose</span>
          <strong>${player.titleForecast == null ? '—' : `${Math.round(Number(player.titleForecast))} %`}</strong>
        </div>
        <div class="live-overview-prematch-fact">
          <span class="live-overview-prematch-label">Ligaphase</span>
          <span>${Number(player.leagueRank)}. Platz</span>
        </div>
        <div class="live-overview-prematch-fact">
          <span class="live-overview-prematch-label">Spiele</span>
          ${renderPrematchLeagueHistory(player)}
        </div>
        <div class="live-overview-prematch-fact">
          <span class="live-overview-prematch-label">Längste Siegesserie</span>
          <span>${escapeHtml(renderPrematchStreak(player))}</span>
        </div>
        ${showRelationships ? `<div class="live-overview-prematch-fact live-overview-prematch-relationship-fact">
          <span class="live-overview-prematch-label">Beziehungen</span>
          ${renderPrematchRelationships(player)}
        </div>` : ''}
      </article>`).join('')}</div>
    </section>`;
  }

  function renderWithdrawnPrematchFacts() {
    const players = state.prematchFacts?.players;
    if (!Array.isArray(players)) return '';
    const withdrawnPlayer = players.find(player => player.participationStatus === 'withdrawn');
    if (!withdrawnPlayer) return '';

    return `<section class="widget live-overview-section live-overview-withdrawn-section">
      <h3>Qualifiziert · krankheitsbedingt ausgefallen</h3>
      <article class="live-overview-prematch-withdrawn">
        <div class="live-overview-prematch-withdrawn-identity">
          <button type="button" class="match-detail-player live-overview-prematch-card player-profile-link" data-player-profile-id="${escapeHtml(withdrawnPlayer.playerId)}">
            <span class="match-detail-player-photo" aria-hidden="true">
              <img class="match-detail-player-image" ${playerImageAttributes(withdrawnPlayer.playerId)} alt="" data-detail-player-image>
              <span class="match-detail-player-emoji"${playerImageFallbackAttribute(withdrawnPlayer.playerId)}>${escapeHtml(profileEmoji(withdrawnPlayer.playerId))}</span>
            </span>
            <span class="match-detail-player-name">${escapeHtml(withdrawnPlayer.displayName)}</span>
            <small class="hint match-detail-player-elo">${Number.isFinite(Number(withdrawnPlayer.elo)) ? `${Math.round(Number(withdrawnPlayer.elo))} Elo` : 'Elo –'}</small>
          </button>
        </div>
        <div class="live-overview-prematch-fact live-overview-prematch-forecast">
          <span class="live-overview-prematch-label">Titelprognose</span><strong>—</strong>
        </div>
        <div class="live-overview-prematch-fact">
          <span class="live-overview-prematch-label">Ligaphase</span><span>${Number(withdrawnPlayer.leagueRank)}. Platz</span>
        </div>
        <div class="live-overview-prematch-fact">
          <span class="live-overview-prematch-label">Spiele</span>${renderPrematchLeagueHistory(withdrawnPlayer)}
        </div>
        <div class="live-overview-prematch-fact">
          <span class="live-overview-prematch-label">Längste Siegesserie</span><span>${escapeHtml(renderPrematchStreak(withdrawnPlayer))}</span>
        </div>
      </article>
    </section>`;
  }

  function renderFinalFourPoll() {
    if (state.pollLoading) {
      return `<section class="widget live-overview-section live-overview-poll-section">
        <h3>Wer gewinnt das Final Four?</h3>
        <div class="live-overview-poll-status">Umfrage wird geladen …</div>
      </section>`;
    }
    if (state.pollError || !state.poll || !Array.isArray(state.poll.options) || state.poll.options.length !== 4) return '';

    const poll = state.poll;
    const selectedPlayerId = poll.browserVote || null;
    const showSelection = !poll.closed && (!selectedPlayerId || state.pollSelectionOpen);
    const resultOptions = poll.options.filter(option => Number(option.votes) > 0);

    const content = showSelection
      ? `<div class="live-overview-poll-choices" aria-label="Final-Four-Sieger auswählen">
          ${poll.options.map(option => `<button type="button" class="live-point-team-button live-overview-poll-choice${option.playerId === selectedPlayerId ? ' active' : ''}" data-final-four-poll-vote="${escapeHtml(option.playerId)}" aria-pressed="${option.playerId === selectedPlayerId}"${state.pollSubmitting ? ' disabled' : ''}>
            <span>Stimme für</span><strong>${escapeHtml(option.displayName)}</strong>
          </button>`).join('')}
        </div>`
      : resultOptions.length
        ? `<div class="live-overview-poll-result" aria-label="Umfrageergebnis">
            <div class="live-overview-poll-segments" style="grid-template-columns: ${resultOptions.map(option => `minmax(0, ${Number(option.percentage) || 0}fr)`).join(' ')}">${resultOptions.map(option => `<div class="live-overview-poll-segment">
              <strong class="live-overview-poll-name"><span class="live-overview-poll-name-full" aria-hidden="true">${escapeHtml(option.displayName)}</span><span class="live-overview-poll-name-short" aria-hidden="true">${escapeHtml(playerInitials(option.playerId, option.displayName))}</span><span class="sr-only">${escapeHtml(option.displayName)}</span></strong>
              <span class="live-overview-poll-bar"><span class="live-overview-poll-bar-value">${Number(option.percentage) || 0} %</span></span>
              <span class="live-overview-poll-percentage">${Number(option.percentage) || 0} %</span>
            </div>`).join('')}</div>
          </div>`
        : '<div class="live-overview-poll-status">Kein Umfrageergebnis verfügbar.</div>';

    return `<section class="widget live-overview-section live-overview-poll-section">
      <div class="heading-row heading-row--between live-overview-poll-heading">
        <h3>Wer gewinnt das Final Four?</h3>
        ${poll.closed ? '<span class="sh-meta">Abstimmung beendet</span>' : ''}
      </div>
      <div class="live-overview-poll-swap${showSelection ? ' is-selection' : ' is-result'}">
        ${content}
        ${selectedPlayerId && !poll.closed && !showSelection
          ? '<button type="button" class="text-link live-overview-poll-change" data-final-four-poll-change>Stimme ändern</button>'
          : ''}
      </div>
      ${state.pollMessage ? `<div class="live-overview-poll-message" role="status">${escapeHtml(state.pollMessage)}</div>` : ''}
    </section>`;
  }

  function getOverviewStats(payloads) {
    const prematchPlayers = new Map((state.prematchFacts?.players || []).map(player => [player.playerId, player]));
    const players = new Map();
    payloads.forEach(payload => {
      (payload.players || []).forEach(player => {
        if (players.has(player.playerId)) return;
        players.set(player.playerId, {
          ...player,
          seed: Number(prematchPlayers.get(player.playerId)?.leagueRank)
            || Number(prematchPlayers.get(player.playerId)?.seed)
            || players.size + 1,
          matches: 0,
          wins: 0,
          gamesWon: 0,
          gamesLost: 0
        });
      });
    });
    payloads.forEach(payload => {
      const score = String(payload.result || '').match(/(\d+)\s*:\s*(\d+)/);
      if (!score || ![1, 2].includes(Number(payload.winner))) return;
      const teamGames = { 1: Number(score[1]), 2: Number(score[2]) };
      (payload.players || []).forEach(player => {
        const stat = players.get(player.playerId);
        const team = Number(player.team);
        if (!stat || ![1, 2].includes(team)) return;
        stat.matches += 1;
        stat.wins += team === Number(payload.winner) ? 1 : 0;
        stat.gamesWon += teamGames[team];
        stat.gamesLost += teamGames[team === 1 ? 2 : 1];
      });
    });
    return [...players.values()].sort((a, b) =>
      b.wins - a.wins
      || (b.gamesWon - b.gamesLost) - (a.gamesWon - a.gamesLost)
      || b.gamesWon - a.gamesWon
      || a.seed - b.seed
    );
  }

  function getOverviewPodiumPlacements(payloads, stats) {
    const normalizeSeasonId = value => String(value || '') === 'test-2026' ? '2026-test' : String(value || '');
    const seasonId = normalizeSeasonId(payloads[0]?.seasonId);
    const sharedPresentation = window.PadelLigaSeasonPodium?.getPresentation?.();
    const sharedPlacements = normalizeSeasonId(sharedPresentation?.seasonId) === seasonId
      ? sharedPresentation.placements
      : [];
    const overviewPlayerIds = new Set(stats.map(player => player.playerId));

    if (sharedPlacements?.length === 3
      && sharedPlacements.every(placement => overviewPlayerIds.has(placement.playerId))) {
      return sharedPlacements;
    }

    const finalFourIsComplete = payloads.length === 3
      && payloads.every(payload => payload.result && [1, 2].includes(Number(payload.winner)));
    if (!finalFourIsComplete || stats.length !== 4) return [];
    return stats.slice(0, 3).map((player, index) => ({
      place: index + 1,
      playerId: player.playerId,
      displayName: player.displayName
    }));
  }

  function renderOverviewPodium(payloads, stats) {
    const placements = getOverviewPodiumPlacements(payloads, stats);
    const podium = window.PadelLigaSeasonPodium?.renderSteps?.(placements) || '';
    return podium ? `<div class="live-overview-podium">${podium}</div>` : '';
  }

  function renderOverview() {
    const target = document.getElementById('detail-view-body');
    const connection = document.getElementById('live-ticker-connection');
    if (!target) return;
    const payloads = state.overviewPayloads;
    if (!payloads.length) {
      target.innerHTML = '<div class="hint">Die Übersicht wird geladen …</div>';
      disconnectPollLayoutObserver();
      if (connection) connection.textContent = 'Wird aktualisiert …';
      return;
    }
    const stats = getOverviewStats(payloads);
    const replacementPlayer = Array.isArray(state.prematchFacts?.players)
      ? state.prematchFacts.players.find(player => player.participationStatus === 'replacement')
      : null;
    const livePayload = payloads.find(payload => ['live', 'needs_server', 'ready_to_finish'].includes(payload.session?.status));
    target.innerHTML = `<div class="live-overview">
      ${renderOverviewPodium(payloads, stats)}
      <section class="widget live-overview-section">
        <h3>Partien</h3>
        <div class="live-overview-matches">
          ${payloads.map((payload, index) => {
            const matchState = getOverviewMatchState(payload);
            const winner = matchState.isFinished ? Number(payload.winner) : 0;
            const teamResultClass = team => (winner === 1 || winner === 2) ? (winner === team ? ' is-winner' : ' is-loser') : '';
            return `<button class="live-overview-match match-card${matchState.isFinished ? ' is-played' : ''}" type="button" data-live-match-id="${escapeHtml(payload.matchId)}">
              <span class="match-meta live-overview-match-meta">
                <span>${escapeHtml(payload.displayLabel || `Partie ${index + 1}`)}</span>
                ${matchState.isLive ? '<span class="live-overview-live"><span class="live-overview-score-dot" aria-hidden="true">●</span>Live</span>' : ''}
              </span>
              <span class="live-overview-matchup">
                <span class="live-overview-team live-overview-team-1 match-team${teamResultClass(1)}">${renderOverviewTeam(payload, 1)}</span>
                <span class="live-overview-result">${matchState.probability
                  ? `<span class="match-prob" aria-label="Gewinnwahrscheinlichkeit ${matchState.probability.team1} zu ${matchState.probability.team2} Prozent">${matchState.probability.team1}% : ${matchState.probability.team2}%</span>`
                  : `<strong class="score">${escapeHtml(matchState.score)}</strong>`}</span>
                <span class="live-overview-team live-overview-team-2 match-team${teamResultClass(2)}">${renderOverviewTeam(payload, 2)}</span>
              </span>
            </button>`;
          }).join('')}
        </div>
      </section>
      <section class="widget live-overview-section">
        <h3>Rangliste</h3>
        <div class="ranking-wrap ranking-wrap--fit">
          <table class="rt rt--dense rt--fit">
            <thead><tr>
              <th class="col-rank">#</th><th class="col-name">Spieler</th>
              <th class="col-wins"><span class="th-label-full">Siege</span><span class="th-label-short">S</span></th><th class="col-gv">G:V</th><th class="col-diff">Diff</th>
            </tr></thead>
            <tbody>${stats.map((player, index) => {
              return `<tr class="r${index + 1}"${window.PadelTable.renderPlayerProfileRowAttributes({ id: player.playerId, name: player.displayName })}>
                <td class="col-rank rank-position">${index + 1}</td>
                <td class="col-name"><button class="pname player-profile-link" type="button" data-player-profile-id="${escapeHtml(player.playerId)}">${escapeHtml(player.displayName)}${replacementPlayer?.playerId === player.playerId ? '<span aria-hidden="true">*</span><span class="sr-only">, nachgerückt</span>' : ''}</button></td>
                <td class="col-wins rank-score">${player.wins}</td><td class="col-gv">${player.gamesWon}:${player.gamesLost}</td>
                <td class="col-diff">${window.PadelTable.renderDiffValue(player.gamesWon - player.gamesLost)}</td>
              </tr>`;
            }).join('')}</tbody>
          </table>
        </div>
        <div class="sh-meta live-overview-note table-note">Sortierung: Siege · Spiel-Differenz · gewonnene Spiele · Ligaplatzierung<br>Stand nach abgeschlossenen Partien${replacementPlayer ? `<span class="ranking-absence-note">*${escapeHtml(replacementPlayer.displayName)} ist für ${escapeHtml(replacementPlayer.replacesDisplayName)} nachgerückt.</span>` : ''}</div>
      </section>
      ${renderFinalFourPoll()}
      ${renderPrematchFacts()}
      ${renderWithdrawnPrematchFacts()}
    </div>`;
    observePollLayout();
    if (connection) connection.textContent = livePayload
      ? (state.statusConnected ? 'Live verbunden' : 'Verbindung wird hergestellt …')
      : 'Übersicht';
    bindRealtime(livePayload?.session?.id || null);
  }

  function renderPublic() {
    const target = document.getElementById('detail-view-body');
    const switcher = document.getElementById('final-four-view-switcher');
    const connection = document.getElementById('live-ticker-connection');
    const payload = state.payload;
    disconnectPollLayoutObserver();
    if (!target || !switcher) return;
    if (!payload) {
      target.innerHTML = '<div class="hint">Für diese Partie ist kein Liveticker verfügbar.</div>';
      switcher.innerHTML = '';
      if (connection) connection.textContent = 'Nicht verfügbar';
      return;
    }
    renderDialogSeasonLabel(payload);
    renderSwitcher(payload);
    if (state.view === 'overview') {
      renderOverview();
      return;
    }
    const session = payload.session;
    const isLive = ['live', 'needs_server', 'ready_to_finish'].includes(session?.status);
    const isGamesMode = scoringMode(session) === 'games';
    const currentServerId = isLive ? session.currentServerPlayerId : null;
    const statusLabel = session?.status === 'finished' ? 'Beendet'
      : session?.status === 'ready_to_finish' ? 'Ergebnis bereit'
        : isLive ? 'LIVE' : 'Offen';
    const score = session?.status === 'finished'
      ? (payload.result || `${session.teamOneGames}:${session.teamTwoGames}`)
      : session ? `${session.teamOneGames}:${session.teamTwoGames}` : (payload.result || '–:–');
    const pendingProbability = !isLive && session?.status !== 'finished' && !payload.result
      ? getPayloadWinProbability(payload)
      : null;
    const players = payload.players || [];
    const currentServer = players.find(player => player.playerId === currentServerId);
    const scoreNote = isLive
      ? (isGamesMode && session?.isTiebreak && session?.status === 'live'
          ? 'Tiebreak läuft'
          : currentServer ? `${currentServer.displayName} schlägt auf` : 'Aufschläger wird festgelegt')
      : session?.status === 'finished' ? 'Offizielles Ergebnis'
        : pendingProbability ? 'Prozent' : 'Noch nicht begonnen';
    target.innerHTML = `
      <article class="match-detail" data-live-scoreboard>
        <div class="match-detail-meta">
          <span class="match-detail-status${isLive ? ' is-live' : session?.status === 'finished' ? ' is-finished' : ''}">${statusLabel}${payload.corrected ? ' · Nachträglich korrigiert' : ''}</span>
        </div>
        <div class="match-detail-matchup">
          ${renderTeam(players, 1, currentServerId)}
          <div class="match-detail-scoreboard">
            <span class="match-detail-score-label">${pendingProbability ? 'Gewinnchance' : 'Spielstand'}</span>
            ${pendingProbability
              ? renderProbabilityScore(pendingProbability, 'match-detail-probability', false)
              : `<strong class="score score--match">${escapeHtml(score)}</strong>`}
            ${isLive && !isGamesMode ? `<strong class="score score--points" data-live-current-points>${escapeHtml(pointLabel(session))}</strong>` : ''}
            <span class="match-detail-score-note">${escapeHtml(scoreNote)}</span>
          </div>
          ${renderTeam(players, 2, currentServerId)}
        </div>
        ${isLive ? `<div class="live-ticker-actions" data-live-public-actions>
          <span class="live-ticker-mode">${escapeHtml(scoringModeLabel(session))}</span>
          <button class="secondary-button" type="button" data-live-refresh>Ergebnis aktualisieren</button>
        </div>` : ''}
      </article>
      <section class="widget live-ticker-history-section">
        <h3>Spielverlauf</h3>
        ${renderHistory(payload)}
      </section>`;
    if (connection) connection.textContent = isLive
      ? (state.statusConnected ? 'Live verbunden' : 'Verbindung wird hergestellt …')
      : 'Archiv';
    bindRealtime(isLive ? session.id : null);
  }

  async function load(matchId, { updateUrl = true, view = 'match', reloadPrematchFacts = true } = {}) {
    const client = getClient();
    if (!client || !matchId) return null;
    const nextView = view === 'overview' ? 'overview' : 'match';
    const keepPrematchFacts = nextView === 'overview'
      && state.view === 'overview'
      && String(state.matchId) === String(matchId)
      && state.prematchFacts;
    const keepPoll = nextView === 'overview'
      && state.view === 'overview'
      && String(state.matchId) === String(matchId)
      && state.poll;
    const requestId = ++state.loadRequestId;
    state.matchId = matchId;
    state.view = nextView;
    state.overviewPayloads = [];
    state.prematchFacts = keepPrematchFacts || null;
    state.prematchFactsLoading = state.view === 'overview' && !keepPrematchFacts;
    state.prematchFactsError = false;
    state.poll = keepPoll || null;
    state.pollLoading = state.view === 'overview' && !keepPoll;
    state.pollError = false;
    state.pollSelectionOpen = false;
    state.pollMessage = '';
    const prematchFactsRequest = state.view === 'overview' && (reloadPrematchFacts || !keepPrematchFacts)
      ? client.rpc('get_public_final_four_overview', { p_match_id: matchId })
      : null;
    const pollRequest = state.view === 'overview'
      ? client.rpc('get_public_final_four_poll', {
          p_match_id: matchId,
          p_browser_id: getPollBrowserId()
        })
      : null;
    const connection = document.getElementById('live-ticker-connection');
    if (connection) connection.textContent = 'Wird aktualisiert …';
    const { data, error } = await client.rpc('get_public_live_ticker', { p_match_id: matchId });
    if (requestId !== state.loadRequestId) return null;
    if (error) {
      if (!isMissingRpc(error)) console.error(error);
      state.payload = null;
      renderPublic();
      return null;
    }
    state.payload = data;
    renderPublic();
    if (state.view === 'overview') {
      const overviewResults = await Promise.all((data.matches || []).map(async match => {
        if (match.matchId === data.matchId) return data;
        const result = await client.rpc('get_public_live_ticker', { p_match_id: match.matchId });
        if (result.error) {
          if (!isMissingRpc(result.error)) console.error(result.error);
          return null;
        }
        return result.data;
      }));
      if (requestId !== state.loadRequestId) return null;
      state.overviewPayloads = overviewResults.filter(Boolean);
      renderPublic();
      if (prematchFactsRequest) {
        const prematchResult = await prematchFactsRequest;
        if (requestId !== state.loadRequestId) return null;
        state.prematchFactsLoading = false;
        state.prematchFactsError = Boolean(prematchResult.error);
        state.prematchFacts = prematchResult.error ? null : prematchResult.data;
        if (prematchResult.error && !isMissingRpc(prematchResult.error)) console.error(prematchResult.error);
        renderPublic();
      }
      if (pollRequest) {
        const pollResult = await pollRequest;
        if (requestId !== state.loadRequestId) return null;
        state.pollLoading = false;
        state.pollError = Boolean(pollResult.error);
        state.poll = pollResult.error ? null : pollResult.data;
        if (pollResult.error && !isMissingRpc(pollResult.error)) console.error(pollResult.error);
        renderPublic();
      }
    }
    if (updateUrl) {
      const season = window.PadelLigaGetSeasonData?.();
      const match = season?.matches?.find(item => item.id === matchId);
      const replacesExistingLiveRoute = Boolean(window.PadelSeasonRouting?.getRequestedLiveRoute(season?.matches || []));
      const url = window.PadelSeasonRouting?.getLiveUrl(
        season?.id,
        match || matchId,
        state.view,
        { preserveSearch: true, preserveHash: true }
      ) || new URL(window.location.href);
      if (!window.PadelSeasonRouting) {
        url.searchParams.set('live', matchId);
        if (state.view === 'overview') url.searchParams.set('liveView', 'overview');
        else url.searchParams.delete('liveView');
      }
      const updateHistory = replacesExistingLiveRoute ? 'replaceState' : 'pushState';
      window.history[updateHistory]({ liveMatchId: matchId }, '', `${url.pathname}${url.search}${url.hash}`);
    }
    return data;
  }

  function close() {
    state.loadRequestId += 1;
    disconnectPollLayoutObserver();
    state.matchId = null;
    state.view = 'match';
    state.payload = null;
    state.overviewPayloads = [];
    state.prematchFacts = null;
    state.prematchFactsLoading = false;
    state.prematchFactsError = false;
    state.poll = null;
    state.pollLoading = false;
    state.pollError = false;
    state.pollSubmitting = false;
    state.pollSelectionOpen = false;
    state.pollMessage = '';
  }

  function bindRealtime(sessionId) {
    const connection = document.getElementById('live-ticker-connection');
    if (connection && sessionId) connection.textContent = state.statusConnected
      ? 'Live verbunden'
      : 'Verbindung wird hergestellt …';
  }

  function bindStatusRealtime() {
    const client = getClient();
    if (!client || state.statusChannel) return;
    state.statusChannel = client.channel('live-match-status')
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'live_match_sessions'
      }, async () => {
        await refreshStatus();
        if (state.matchId) await load(state.matchId, {
          updateUrl: false,
          view: state.view,
          reloadPrematchFacts: false
        });
        if (state.auth?.session) await refreshAccount();
      })
      .subscribe(status => {
        state.statusConnected = status === 'SUBSCRIBED';
        const connection = document.getElementById('live-ticker-connection');
        if (connection && state.payload?.session && ['live', 'needs_server', 'ready_to_finish'].includes(state.payload.session.status)) {
          connection.textContent = state.statusConnected ? 'Live verbunden' : 'Verbindung wird hergestellt …';
        }
      });
  }

  async function refreshCurrent() {
    if (!state.matchId) return;
    await load(state.matchId, { updateUrl: false, view: state.view });
    await refreshStatus();
  }

  async function refreshStatus() {
    const client = getClient();
    if (!client) return;
    const { data, error } = await client.rpc('get_public_live_status');
    if (error) {
      if (!isMissingRpc(error)) console.error(error);
      return;
    }
    state.activeMatch = data?.activeMatch || null;
    state.historyMatchIds = new Set(data?.historyMatchIds || []);
    const liveButton = document.getElementById('live-ticker-link');
    const showGlobalLiveAction = triggersGlobalLiveButton(state.activeMatch);
    if (liveButton) liveButton.hidden = !showGlobalLiveAction;
    window.PadelGlobalActions?.setLiveActive(showGlobalLiveAction);
    window.dispatchEvent(new CustomEvent('padel:live-status-changed', {
      detail: { activeMatch: state.activeMatch, historyMatchIds: [...state.historyMatchIds] }
    }));
  }

  function matchCanBeWritten(task) {
    const profileId = state.auth?.profile?.id;
    return Boolean(task.isAdmin || (
      task.assignment?.status === 'accepted' && task.assignment?.scorerProfileId === profileId
    ));
  }

  function getAccountTask(matchId) {
    return (state.accountData.matches || []).find(task => String(task.matchId) === String(matchId));
  }

  function renderLivePicker({
    label,
    name,
    value = '',
    options,
    menuId,
    searchable = false,
    searchPlaceholder = 'Suchen …',
    searchEmptyText = 'Kein Eintrag gefunden.'
  }) {
    const selected = options.find(option => option.value === value) || options[0];
    const toggle = `<button class="secondary-button secondary-button--dropdown training-picker-toggle" type="button" data-training-picker-toggle aria-label="${escapeHtml(selected.label)}" aria-haspopup="listbox" aria-expanded="false" aria-controls="${escapeHtml(menuId)}">
        <span class="training-picker-display" data-training-picker-label><span class="training-picker-display-line">${escapeHtml(selected.label)}</span></span>
      </button>`;
    return `<div class="training-picker" data-training-picker>
      <span class="training-picker-label">${escapeHtml(label)}</span>
      <input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(selected.value)}">
      ${searchable ? `<div class="training-picker-search-control">
        ${toggle}
        <input class="training-picker-search-input" type="search" data-training-picker-search role="combobox" aria-label="${escapeHtml(label)} suchen" aria-controls="${escapeHtml(menuId)}" aria-expanded="false" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(searchPlaceholder)}" disabled>
      </div>` : toggle}
      <div class="picker-menu training-picker-menu" id="${escapeHtml(menuId)}" role="listbox" aria-label="${escapeHtml(label)} auswählen">
        ${options.map(option => `<button
          class="picker-option training-picker-option${option.value === selected.value ? ' active' : ''}"
          type="button"
          role="option"
          aria-label="${escapeHtml(option.label)}"
          aria-selected="${option.value === selected.value}"
          data-training-picker-value="${escapeHtml(option.value)}"
          data-training-picker-search-text="${escapeHtml(option.label)}"
        ><span class="training-picker-option-label"><span class="training-picker-display-line">${escapeHtml(option.label)}</span></span></button>`).join('')}
        ${searchable ? `<div class="picker-search-empty" data-training-picker-search-empty hidden>${escapeHtml(searchEmptyText)}</div>` : ''}
      </div>
    </div>`;
  }

  function renderScorerPicker(task, candidates) {
    return renderLivePicker({
      label: 'Schreiberkonto',
      name: 'scorerProfileId',
      options: [
        { value: '', label: 'Konto auswählen' },
        ...candidates.map(candidate => ({
          value: candidate.profile_id,
          label: `${candidate.display_name}${candidate.profile_id === state.auth?.profile?.id ? ' (du)' : ''}`
        }))
      ],
      menuId: `live-scorer-menu-${task.matchId}`,
      searchable: true,
      searchPlaceholder: 'Konto suchen …',
      searchEmptyText: 'Kein Konto gefunden.'
    });
  }

  function renderServerPicker(task, players, { team = null, value = '' } = {}) {
    const label = team ? `Erster Aufschläger Team ${team}` : 'Erster Aufschläger';
    return renderLivePicker({
      label,
      name: 'serverPlayerId',
      value,
      options: [
        { value: '', label: 'Spieler auswählen' },
        ...players.map(player => ({ value: player.playerId, label: player.displayName }))
      ],
      menuId: `live-server-menu-${task.matchId}-${team || 'start'}`,
      searchable: false
    });
  }

  function renderStartModePicker(task) {
    const selected = state.startModes.get(task.matchId) === 'games' ? 'games' : 'points';
    return `<fieldset class="live-mode-fieldset">
      <legend>Erfassungsart</legend>
      <input type="hidden" name="scoringMode" value="${selected}">
      <div class="live-mode-toggle" aria-label="Erfassungsart auswählen">
        <button class="${selected === 'points' ? 'active' : ''}" type="button" data-live-start-mode="points" aria-pressed="${selected === 'points'}">
          <strong>Detailliert</strong><span>Jeder Punkt</span>
        </button>
        <button class="${selected === 'games' ? 'active' : ''}" type="button" data-live-start-mode="games" aria-pressed="${selected === 'games'}">
          <strong>Einfach</strong><span>Jedes Spiel</span>
        </button>
      </div>
      <small>${selected === 'games'
        ? 'Du trägst nur gewonnene Spiele und am Ende gegebenenfalls den Tiebreak ein.'
        : 'Du trägst jeden Punkt ein; Spielstand und Aufschlagfolge werden automatisch berechnet.'}</small>
    </fieldset>`;
  }

  function renderLiveTiebreakForm(task) {
    const session = task.session;
    const processing = state.processingMatches.has(task.matchId);
    const pending = state.pendingScoreActions.get(task.matchId);
    const pendingValues = pending?.kind === 'tiebreak'
      ? { 1: pending.teamOnePoints, 2: pending.teamTwoPoints }
      : { 1: '', 2: '' };
    return `<form class="result-entry-form live-tiebreak-form" data-live-tiebreak-form="${escapeHtml(task.matchId)}" data-live-version="${session.version}">
      <div class="result-proposal"><span>Tiebreak läuft</span><strong>Endstand eintragen</strong></div>
      <div class="score-counter-pair live-tiebreak-score">
        ${[1, 2].map(team => `<div class="score-counter-field">
          <button class="score-counter-step" type="button" data-live-tiebreak-step="-1" data-live-tiebreak-team="${team}" aria-label="Team ${team}: eins abziehen"${processing ? ' disabled' : ''}>−</button>
          <input type="number" name="team${team}Points" value="${pendingValues[team]}" min="0" max="99" inputmode="numeric" placeholder="0" aria-label="Tiebreak-Punkte Team ${team}"${processing ? ' disabled' : ''}>
          <button class="score-counter-step" type="button" data-live-tiebreak-step="1" data-live-tiebreak-team="${team}" aria-label="Team ${team}: eins addieren"${processing ? ' disabled' : ''}>+</button>
        </div>`).join('<span class="score-counter-separator">:</span>')}
      </div>
      <div class="result-entry-buttons">
        <button class="secondary-button" type="button" data-live-undo="${escapeHtml(task.matchId)}" data-live-version="${session.version}"${processing ? ' disabled' : ''}>Letztes Spiel zurücknehmen</button>
        <button class="primary-button" type="submit"${processing ? ' disabled' : ''}>${processing ? 'Wird gespeichert …' : 'Tiebreak übernehmen'}</button>
      </div>
      <div class="live-ticker-text-actions">
        <button class="text-link" type="button" data-live-cancel="${escapeHtml(task.matchId)}" data-live-version="${session.version}"${processing ? ' disabled' : ''}>Liveticker verwerfen</button>
        <button class="text-link" type="button" data-live-open-match="${escapeHtml(task.matchId)}">Spielverlauf öffnen</button>
      </div>
    </form>`;
  }

  function renderGameAssignment(matchId) {
    const task = getAccountTask(matchId);
    if (!task || task.result || task.session) return '';
    const assignment = task.assignment;
    const canNominate = task.isAdmin || [1, 2].includes(Number(task.myTeam));
    if (!canNominate) return '';
    const editorOpen = state.assignmentEditors.has(task.matchId);
    const candidates = state.candidates.get(task.matchId) || [];
    return `<div class="account-task-actions">
        ${assignment ? `<span class="hint account-waiting">${assignment.status === 'accepted' ? 'Schreiber' : 'Angefragt'}: ${escapeHtml(assignment.scorerName)}</span>
          <button class="secondary-button" type="button" data-live-revoke="${escapeHtml(task.matchId)}">Aufheben</button>` : ''}
        <button class="secondary-button" type="button" data-live-assignment-toggle="${escapeHtml(task.matchId)}">${editorOpen ? 'Vergabe schließen' : 'Liveticker vergeben'}</button>
      </div>
      ${editorOpen ? `<form class="match-schedule-form" data-live-nominate-form="${escapeHtml(task.matchId)}">
        ${renderScorerPicker(task, candidates)}
        <div class="match-schedule-actions"><button class="primary-button" type="submit">Liveticker vergeben</button></div>
      </form>` : ''}`;
  }

  function renderWriterControls(task) {
    if (!matchCanBeWritten(task) || task.result) return '';
    const session = task.session;
    if (!session) {
      if (task.assignment?.status !== 'accepted') {
        return '<div class="hint account-waiting">Der Schreiber muss die Zuweisung zuerst annehmen.</div>';
      }
      return `<form class="auth-form" data-live-start-form="${escapeHtml(task.matchId)}">
        ${renderStartModePicker(task)}
        ${renderServerPicker(task, task.players || [])}
        <button class="primary-button" type="submit">Liveticker starten</button>
      </form>`;
    }
    if (session.status === 'needs_server') {
      const missingTeam = session.teamOneFirstServerId ? 2 : 1;
      const teamPlayers = (task.players || []).filter(player => Number(player.team) === missingTeam);
      return `<form class="auth-form" data-live-server-form="${escapeHtml(task.matchId)}" data-live-team="${missingTeam}" data-live-version="${session.version}">
        ${renderServerPicker(task, teamPlayers, { team: missingTeam })}
        <div class="result-entry-buttons">
          <button class="primary-button" type="submit">Aufschläger übernehmen</button>
        </div>
        <div class="live-ticker-text-actions">
          <button class="text-link" type="button" data-live-cancel="${escapeHtml(task.matchId)}" data-live-version="${session.version}">Liveticker verwerfen</button>
          <button class="text-link" type="button" data-live-open-match="${escapeHtml(task.matchId)}">Spielverlauf öffnen</button>
        </div>
      </form>`;
    }
    if (session.status === 'ready_to_finish') {
      const isGamesMode = scoringMode(session) === 'games';
      return `<div class="result-entry-form">
        <div class="live-finish-summary">
          <span>${escapeHtml(scoringModeLabel(session))}</span>
          <strong>Endstand ${Number(session.teamOneGames) || 0}:${Number(session.teamTwoGames) || 0}${session.isTiebreak ? ` · Tiebreak ${Number(session.teamOneTiebreak) || 0}:${Number(session.teamTwoTiebreak) || 0}` : ''}</strong>
          <small>Mit dem Abschluss wird dieses Ergebnis sofort offiziell.</small>
        </div>
        <div class="account-task-actions">
          <button class="secondary-button" type="button" data-live-undo="${escapeHtml(task.matchId)}" data-live-version="${session.version}">${isGamesMode ? 'Letztes Spiel' : 'Letzten Punkt'} zurücknehmen</button>
          <button class="primary-button" type="button" data-live-finish="${escapeHtml(task.matchId)}" data-live-version="${session.version}">Partie abschließen</button>
        </div>
        <div class="live-ticker-text-actions">
          <button class="text-link" type="button" data-live-cancel="${escapeHtml(task.matchId)}" data-live-version="${session.version}">Liveticker verwerfen</button>
          <button class="text-link" type="button" data-live-open-match="${escapeHtml(task.matchId)}">Spielverlauf öffnen</button>
        </div>
      </div>`;
    }
    if (scoringMode(session) === 'games' && session.isTiebreak) {
      return renderLiveTiebreakForm(task);
    }
    const selected = state.selectedWinners.get(task.matchId);
    const isGamesMode = scoringMode(session) === 'games';
    const processing = state.processingMatches.has(task.matchId);
    const correctionForms = [1, 2].filter(team => team === 1 ? session.teamOneFirstServerId : session.teamTwoFirstServerId)
      .map(team => `<form class="auth-form" data-live-server-form="${escapeHtml(task.matchId)}" data-live-team="${team}" data-live-version="${session.version}">
        ${renderServerPicker(
          task,
          (task.players || []).filter(player => Number(player.team) === team),
          { team, value: team === 1 ? session.teamOneFirstServerId : session.teamTwoFirstServerId }
        )}
        <button class="secondary-button" type="submit">Korrigieren</button>
      </form>`).join('');
    return `<div class="result-entry-form">
      <div class="live-writer-mode">${escapeHtml(scoringModeLabel(session))}</div>
      <div class="live-point-team-buttons" aria-label="${isGamesMode ? 'Spielgewinner' : 'Punktgewinner'} auswählen">
        <button type="button" class="live-point-team-button${selected === 1 ? ' active' : ''}" data-live-select-winner="1" data-live-match="${escapeHtml(task.matchId)}" aria-pressed="${selected === 1}"${processing ? ' disabled' : ''}>
          <span>${isGamesMode ? 'Spiel' : 'Punkt'} für</span><strong>${escapeHtml(task.teamOneLabel)}</strong>
        </button>
        <button type="button" class="live-point-team-button${selected === 2 ? ' active' : ''}" data-live-select-winner="2" data-live-match="${escapeHtml(task.matchId)}" aria-pressed="${selected === 2}"${processing ? ' disabled' : ''}>
          <span>${isGamesMode ? 'Spiel' : 'Punkt'} für</span><strong>${escapeHtml(task.teamTwoLabel)}</strong>
        </button>
      </div>
      <div class="result-entry-buttons">
        <button class="secondary-button" type="button" data-live-undo="${escapeHtml(task.matchId)}" data-live-version="${session.version}"${processing ? ' disabled' : ''}>${isGamesMode ? 'Letztes Spiel' : 'Letzten Punkt'} zurücknehmen</button>
        <button class="primary-button" type="button" data-live-submit-score="${escapeHtml(task.matchId)}" data-live-version="${session.version}" ${selected && !processing ? '' : 'disabled'}>${processing ? 'Wird gespeichert …' : `${isGamesMode ? 'Spiel' : 'Punkt'} eintragen`}</button>
      </div>
      <div class="live-ticker-text-actions">
        <button class="text-link" type="button" data-live-cancel="${escapeHtml(task.matchId)}" data-live-version="${session.version}">Liveticker verwerfen</button>
        <button class="text-link" type="button" data-live-correction-toggle="${escapeHtml(task.matchId)}" aria-expanded="false">Aufschläger korrigieren</button>
        <button class="text-link" type="button" data-live-open-match="${escapeHtml(task.matchId)}">Spielverlauf öffnen</button>
      </div>
      <div class="live-server-correction-forms" data-live-correction-forms="${escapeHtml(task.matchId)}" hidden>${correctionForms}</div>
    </div>`;
  }

  function renderAccountTeamLabel(task, team) {
    const players = (task.players || []).filter(player => Number(player.team) === team);
    if (!players.length) {
      return `<span class="match-player">${escapeHtml(team === 1 ? task.teamOneLabel : task.teamTwoLabel)}</span>`;
    }
    const currentServerId = task.session?.currentServerPlayerId;
    return players.map(player => {
      const serving = currentServerId && String(player.playerId) === String(currentServerId);
      return `<span class="account-live-player"><span class="match-player">${escapeHtml(player.displayName)}</span>${serving
        ? '<span class="account-live-server" role="img" aria-label="hat Aufschlag" title="Aufschlag">◉</span>'
        : ''}</span>`;
    }).join('<span class="team-sep">&amp;</span>');
  }

  function scrollToLiveAccountMatch(matchId) {
    const card = [...document.querySelectorAll('#live-account-list [data-live-account-match]')]
      .find(candidate => candidate.dataset.liveAccountMatch === String(matchId));
    const scrollContainer = card?.closest('.dialog-card');
    if (!card || !scrollContainer) return;
    const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    const top = scrollContainer.scrollTop
      + card.getBoundingClientRect().top
      - scrollContainer.getBoundingClientRect().top
      - 16;
    scrollContainer.scrollTo({ top: Math.max(0, top), behavior });
  }

  function renderAccount() {
    const section = document.getElementById('live-account-section');
    const target = document.getElementById('live-account-list');
    if (!section || !target) return;
    const requests = state.accountData.requests || [];
    const profileId = state.auth?.profile?.id;
    const matches = (state.accountData.matches || []).filter(task => task.session || (
      task.assignment && (
        task.isAdmin
        || (task.assignment.status === 'accepted' && task.assignment.scorerProfileId === profileId)
      )
    ));
    section.hidden = !state.auth?.session || (!requests.length && !matches.length);
    if (section.hidden) return;
    const requestHtml = requests.map(request => `<article class="account-task-card is-actionable">
      <div class="account-task-meta"><span class="eyebrow">Schreiberanfrage</span><span class="account-task-status is-open">Offen</span></div>
      <strong>${escapeHtml(request.seasonLabel)} · ${escapeHtml(request.displayLabel)}</strong>
      <div class="result-card-timing">${escapeHtml(formatDateTime(request.matchAt))}</div>
      <div class="account-task-actions">
        <button class="secondary-button" type="button" data-live-assignment="${request.assignmentId}" data-live-accept="false">Ablehnen</button>
        <button class="primary-button" type="button" data-live-assignment="${request.assignmentId}" data-live-accept="true">Annehmen</button>
      </div>
    </article>`).join('');
    const matchHtml = matches.map(task => `<article class="account-task-card${task.session ? ' is-actionable' : ''}" data-live-account-match="${escapeHtml(task.matchId)}">
      <div class="account-task-meta">
        <span class="match-meta">${escapeHtml(task.seasonLabel)} · ${escapeHtml(task.displayLabel)}</span>
        <span class="account-task-status ${task.session ? 'is-open' : ''}">${task.session ? 'Live' : task.assignment?.status === 'accepted' ? 'Bereit' : 'Zuweisung offen'}</span>
      </div>
      <div class="result-card-timing">${escapeHtml(formatDateTime(task.matchAt))}</div>
      <div class="account-task-matchup">
        <div class="match-team">${renderAccountTeamLabel(task, 1)}</div>
        ${task.session ? `<div class="account-task-live-score" aria-label="Aktueller Stand ${Number(task.session.teamOneGames) || 0} zu ${Number(task.session.teamTwoGames) || 0}${scoringMode(task.session) === 'points' ? `, Punkte ${escapeHtml(pointLabel(task.session))}` : ''}">
          <span class="score">${Number(task.session.teamOneGames) || 0}:${Number(task.session.teamTwoGames) || 0}</span>
          <span class="hint account-task-live-points">${scoringMode(task.session) === 'points'
            ? escapeHtml(pointLabel(task.session))
            : '–'}</span>
        </div>` : '<span>vs.</span>'}
        <div class="match-team">${renderAccountTeamLabel(task, 2)}</div>
      </div>
      ${task.assignment && task.assignment.scorerProfileId !== profileId
        ? `<div class="hint account-waiting">Schreiber: ${escapeHtml(task.assignment.scorerName)}</div>`
        : ''}
      ${renderWriterControls(task)}
      ${task.result ? `<button class="text-link" type="button" data-live-open-match="${escapeHtml(task.matchId)}">Spielverlauf öffnen</button>` : ''}
    </article>`).join('');
    target.innerHTML = `${requestHtml}${matchHtml}${state.accountMessage ? `<div class="auth-message">${escapeHtml(state.accountMessage)}</div>` : ''}`;
  }

  async function refreshAccount() {
    const client = getClient();
    if (!client || !state.auth?.session) {
      state.accountData = { matches: [], requests: [] };
      renderAccount();
      return;
    }
    const userId = state.auth.session.user.id;
    const { data, error } = await client.rpc('get_my_live_ticker_tasks');
    if (state.auth?.session?.user?.id !== userId) return;
    if (error) {
      if (!isMissingRpc(error)) console.error(error);
      state.accountData = { matches: [], requests: [] };
    } else {
      state.accountData = data || { matches: [], requests: [] };
    }
    renderAccount();
    window.dispatchEvent(new CustomEvent('padel:live-account-updated'));
  }

  async function runRpc(name, args, successMessage = '') {
    const client = getClient();
    if (!client) return null;
    state.accountMessage = '';
    const { data, error } = await client.rpc(name, args);
    if (error) {
      state.accountMessage = error.message || 'Die Aktion konnte nicht ausgeführt werden.';
      renderAccount();
      return null;
    }
    state.accountMessage = successMessage;
    // refreshCurrent lädt den Status nach der Partie selbst neu.
    await Promise.all([refreshAccount(), state.matchId ? null : refreshStatus()]);
    if (state.matchId) await refreshCurrent();
    return data ?? true;
  }

  async function submitFinalFourVote(playerId) {
    const client = getClient();
    if (!client || !state.matchId || state.pollSubmitting || state.poll?.closed) return;
    state.pollSubmitting = true;
    state.pollMessage = '';
    renderOverview();
    const { data, error } = await client.rpc('submit_final_four_vote', {
      p_match_id: state.matchId,
      p_player_id: playerId,
      p_browser_id: getPollBrowserId()
    });
    state.pollSubmitting = false;
    if (error) {
      state.pollMessage = /beendet|geschlossen/i.test(String(error.message || ''))
        ? 'Die Abstimmung ist bereits beendet.'
        : 'Die Stimme konnte gerade nicht gespeichert werden.';
      if (!isMissingRpc(error)) console.error(error);
      renderOverview();
      return;
    }
    state.poll = data;
    state.pollSelectionOpen = false;
    renderOverview();
  }

  function openCancelDialog(cancelButton) {
    const dialog = document.getElementById('live-cancel-dialog');
    if (!dialog) return;
    dialog.dataset.matchId = cancelButton.dataset.liveCancel;
    dialog.dataset.version = cancelButton.dataset.liveVersion;
    if (!dialog.open) dialog.showModal();
  }

  function closeCancelDialog() {
    document.getElementById('live-cancel-dialog')?.close();
  }

  function bindEvents() {
    document.addEventListener('click', async event => {
      if (event.target.closest('[data-live-cancel-close]')) {
        closeCancelDialog();
        return;
      }
      const cancelConfirm = event.target.closest('[data-live-cancel-confirm]');
      if (cancelConfirm) {
        const dialog = document.getElementById('live-cancel-dialog');
        const matchId = dialog?.dataset.matchId;
        const version = Number(dialog?.dataset.version);
        closeCancelDialog();
        if (!matchId || !Number.isFinite(version)) return;
        await runRpc('cancel_live_match', {
          p_match_id: matchId, p_expected_version: version
        }, 'Der Liveticker wurde verworfen. Die Partie kann normal eingetragen oder neu gestartet werden.');
        return;
      }
      const active = event.target.closest('[data-live-open-active]');
      if (active && triggersGlobalLiveButton(state.activeMatch)) {
        window.PadelLigaOpenLiveTicker?.(state.activeMatch.matchId, {
          seasonId: state.activeMatch.seasonId
        });
        return;
      }
      if (event.target.closest('[data-live-overview]') && state.matchId) {
        await load(state.matchId, { view: 'overview' });
        return;
      }
      const matchButton = event.target.closest('[data-live-match-id], [data-live-open-match]');
      if (matchButton) {
        const options = {};
        if (matchButton.dataset.liveSeasonId) options.seasonId = matchButton.dataset.liveSeasonId;
        if (matchButton.dataset.liveView) options.view = matchButton.dataset.liveView;
        window.PadelLigaOpenLiveTicker?.(
          matchButton.dataset.liveMatchId || matchButton.dataset.liveOpenMatch,
          Object.keys(options).length ? options : undefined
        );
        return;
      }
      if (event.target.closest('[data-live-refresh]')) {
        await refreshCurrent();
        return;
      }
      if (event.target.closest('[data-final-four-poll-change]')) {
        state.pollSelectionOpen = true;
        state.pollMessage = '';
        renderOverview();
        return;
      }
      const pollVote = event.target.closest('[data-final-four-poll-vote]');
      if (pollVote) {
        const playerId = pollVote.dataset.finalFourPollVote;
        if (String(playerId) === String(state.poll?.browserVote || '')) {
          state.pollSelectionOpen = false;
          renderOverview();
          return;
        }
        await submitFinalFourVote(playerId);
        return;
      }
      const assignmentToggle = event.target.closest('[data-live-assignment-toggle]');
      if (assignmentToggle) {
        const matchId = assignmentToggle.dataset.liveAssignmentToggle;
        if (state.assignmentEditors.has(matchId)) {
          state.assignmentEditors.delete(matchId);
          window.dispatchEvent(new CustomEvent('padel:live-account-updated'));
          return;
        }
        const { data, error } = await getClient().rpc('get_live_scorer_candidates', { p_match_id: matchId });
        if (error) {
          window.PadelKonto?.setMessage(error.message || 'Die Konten konnten nicht geladen werden.', 'error');
          return;
        }
        state.candidates.set(matchId, data || []);
        state.assignmentEditors.add(matchId);
        window.dispatchEvent(new CustomEvent('padel:live-account-updated'));
        return;
      }
      const revoke = event.target.closest('[data-live-revoke]');
      if (revoke) {
        const result = await runRpc('revoke_live_scorer', { p_match_id: revoke.dataset.liveRevoke }, 'Die Schreiberzuweisung wurde aufgehoben.');
        if (result) window.PadelKonto?.setMessage('Die Liveticker-Zuweisung wurde aufgehoben.', 'success');
        return;
      }
      const assignment = event.target.closest('[data-live-assignment]');
      if (assignment) {
        await runRpc('respond_live_scorer_assignment', {
          p_assignment_id: Number(assignment.dataset.liveAssignment),
          p_accept: assignment.dataset.liveAccept === 'true'
        }, assignment.dataset.liveAccept === 'true' ? 'Du bist als Schreiber bestätigt.' : 'Die Anfrage wurde abgelehnt.');
        return;
      }
      const correctionToggle = event.target.closest('[data-live-correction-toggle]');
      if (correctionToggle) {
        const forms = correctionToggle.closest('.account-task-card')?.querySelector('[data-live-correction-forms]');
        if (!forms) return;
        const willOpen = forms.hidden;
        forms.hidden = !willOpen;
        correctionToggle.setAttribute('aria-expanded', String(willOpen));
        return;
      }
      const startMode = event.target.closest('[data-live-start-mode]');
      if (startMode) {
        const form = startMode.closest('[data-live-start-form]');
        const matchId = form?.dataset.liveStartForm;
        const mode = startMode.dataset.liveStartMode === 'games' ? 'games' : 'points';
        if (!form || !matchId) return;
        state.startModes.set(matchId, mode);
        form.querySelector('input[name="scoringMode"]').value = mode;
        form.querySelectorAll('[data-live-start-mode]').forEach(button => {
          const active = button.dataset.liveStartMode === mode;
          button.classList.toggle('active', active);
          button.setAttribute('aria-pressed', String(active));
        });
        const note = form.querySelector('.live-mode-fieldset small');
        if (note) note.textContent = mode === 'games'
          ? 'Du trägst nur gewonnene Spiele und am Ende gegebenenfalls den Tiebreak ein.'
          : 'Du trägst jeden Punkt ein; Spielstand und Aufschlagfolge werden automatisch berechnet.';
        return;
      }
      const tiebreakStep = event.target.closest('[data-live-tiebreak-step]');
      if (tiebreakStep) {
        const form = tiebreakStep.closest('[data-live-tiebreak-form]');
        const team = Number(tiebreakStep.dataset.liveTiebreakTeam);
        const input = form?.querySelector(`[name="team${team}Points"]`);
        if (!input) return;
        const nextValue = window.PadelScoreInput?.stepScoreValue(input.value, Number(tiebreakStep.dataset.liveTiebreakStep));
        if (nextValue !== null && nextValue !== undefined) input.value = nextValue;
        const otherTeam = team === 1 ? 2 : 1;
        const otherInput = form.querySelector(`[name="team${otherTeam}Points"]`);
        if (input.value && otherInput && !otherInput.value) otherInput.value = '0';
        return;
      }
      const winner = event.target.closest('[data-live-select-winner]');
      if (winner) {
        const matchId = winner.dataset.liveMatch;
        const team = Number(winner.dataset.liveSelectWinner);
        const task = getAccountTask(matchId);
        const kind = scoringMode(task?.session) === 'games' ? 'game' : 'point';
        const pending = state.pendingScoreActions.get(matchId);
        if (pending && pending.team !== team) {
          state.accountMessage = kind === 'game'
            ? 'Das vorherige Spiel ist noch nicht eindeutig bestätigt. Bitte dieselbe Eingabe erneut senden.'
            : 'Der vorherige Punkt ist noch nicht eindeutig bestätigt. Bitte dieselbe Eingabe erneut senden.';
          renderAccount();
          return;
        }
        state.selectedWinners.set(matchId, team);
        renderAccount();
        return;
      }
      const submitScore = event.target.closest('[data-live-submit-score]');
      if (submitScore) {
        const matchId = submitScore.dataset.liveSubmitScore;
        const task = getAccountTask(matchId);
        const kind = scoringMode(task?.session) === 'games' ? 'game' : 'point';
        const winningTeam = state.selectedWinners.get(matchId);
        if (!winningTeam) return;
        const pending = state.pendingScoreActions.get(matchId);
        const actionId = pending?.id || createActionId();
        state.pendingScoreActions.set(matchId, { id: actionId, kind, team: winningTeam });
        state.processingMatches.add(matchId);
        renderAccount();
        const result = await runRpc(kind === 'game' ? 'record_live_game' : 'record_live_point', {
          p_match_id: matchId, p_winning_team: winningTeam,
          p_expected_version: Number(submitScore.dataset.liveVersion), p_client_action_id: actionId
        });
        state.processingMatches.delete(matchId);
        if (result) {
          state.selectedWinners.delete(matchId);
          state.pendingScoreActions.delete(matchId);
        }
        renderAccount();
        return;
      }
      const undo = event.target.closest('[data-live-undo]');
      if (undo) {
        const task = getAccountTask(undo.dataset.liveUndo);
        const isGamesMode = scoringMode(task?.session) === 'games';
        const result = await runRpc(isGamesMode ? 'undo_live_game' : 'undo_live_point', {
          p_match_id: undo.dataset.liveUndo, p_expected_version: Number(undo.dataset.liveVersion)
        }, isGamesMode ? 'Das letzte Spiel wurde zurückgenommen.' : 'Der letzte Punkt wurde zurückgenommen.');
        if (result) {
          state.pendingScoreActions.delete(undo.dataset.liveUndo);
          state.selectedWinners.delete(undo.dataset.liveUndo);
        }
        return;
      }
      const finish = event.target.closest('[data-live-finish]');
      if (finish) {
        const result = await runRpc('finish_live_match', {
          p_match_id: finish.dataset.liveFinish, p_expected_version: Number(finish.dataset.liveVersion)
        }, 'Die Partie wurde offiziell abgeschlossen.');
        if (result) {
          await window.PadelKonto?.refresh?.();
          window.dispatchEvent(new CustomEvent('padel:official-result-changed', { detail: { matchId: finish.dataset.liveFinish } }));
        }
        return;
      }
      const cancel = event.target.closest('[data-live-cancel]');
      if (cancel) {
        openCancelDialog(cancel);
      }
    });
    document.getElementById('live-cancel-dialog')?.addEventListener('click', event => {
      if (event.target === event.currentTarget) closeCancelDialog();
    });
    document.getElementById('live-cancel-dialog')?.addEventListener('close', event => {
      delete event.currentTarget.dataset.matchId;
      delete event.currentTarget.dataset.version;
    });
    document.addEventListener('submit', async event => {
      const tiebreak = event.target.closest('[data-live-tiebreak-form]');
      if (tiebreak) {
        event.preventDefault();
        const matchId = tiebreak.dataset.liveTiebreakForm;
        const formData = new FormData(tiebreak);
        const teamOnePoints = Number(formData.get('team1Points'));
        const teamTwoPoints = Number(formData.get('team2Points'));
        const score = window.PadelScoreInput?.classifyTiebreak(
          formData.get('team1Points'), formData.get('team2Points'), 7
        );
        if (score?.state !== 'complete') {
          window.PadelKonto?.setMessage(score?.message || 'Bitte einen vollständigen Tiebreak-Endstand mit zwei Punkten Abstand eingeben.', 'error');
          return;
        }
        const pending = state.pendingScoreActions.get(matchId);
        if (pending && (pending.teamOnePoints !== teamOnePoints || pending.teamTwoPoints !== teamTwoPoints)) {
          window.PadelKonto?.setMessage('Der vorherige Tiebreak-Endstand ist noch nicht eindeutig bestätigt. Bitte dieselben Werte erneut senden.', 'error');
          return;
        }
        const actionId = pending?.id || createActionId();
        state.pendingScoreActions.set(matchId, { id: actionId, kind: 'tiebreak', teamOnePoints, teamTwoPoints });
        state.processingMatches.add(matchId);
        renderAccount();
        const result = await runRpc('record_live_tiebreak_result', {
          p_match_id: matchId,
          p_team_one_points: teamOnePoints,
          p_team_two_points: teamTwoPoints,
          p_expected_version: Number(tiebreak.dataset.liveVersion),
          p_client_action_id: actionId
        });
        state.processingMatches.delete(matchId);
        if (result) state.pendingScoreActions.delete(matchId);
        renderAccount();
        return;
      }
      const nominate = event.target.closest('[data-live-nominate-form]');
      if (nominate) {
        event.preventDefault();
        const matchId = nominate.dataset.liveNominateForm;
        const profileId = new FormData(nominate).get('scorerProfileId');
        if (!profileId) {
          window.PadelKonto?.setMessage('Bitte wähle zuerst ein Schreiberkonto aus.', 'error');
          return;
        }
        const assignmentId = await runRpc('nominate_live_scorer', {
          p_match_id: matchId, p_scorer_profile_id: profileId
        });
        if (!assignmentId) return;
        state.candidates.delete(matchId);
        state.assignmentEditors.delete(matchId);
        if (profileId === state.auth?.profile?.id) {
          const accepted = await runRpc('respond_live_scorer_assignment', {
            p_assignment_id: Number(assignmentId), p_accept: true
          }, 'Der Liveticker wurde dir zugeteilt.');
          if (accepted) {
            window.PadelKonto?.setMessage('Der Liveticker wurde dir zugeteilt.', 'success');
            scrollToLiveAccountMatch(matchId);
          }
        } else {
          state.accountMessage = 'Die Schreiberanfrage wurde gesendet.';
          window.PadelKonto?.setMessage('Die Schreiberanfrage wurde gesendet.', 'success');
          window.dispatchEvent(new CustomEvent('padel:live-account-updated'));
        }
        return;
      }
      const start = event.target.closest('[data-live-start-form]');
      if (start) {
        event.preventDefault();
        const matchId = start.dataset.liveStartForm;
        const formData = new FormData(start);
        const playerId = formData.get('serverPlayerId');
        const mode = formData.get('scoringMode') === 'games' ? 'games' : 'points';
        if (!playerId) {
          window.PadelKonto?.setMessage('Bitte wähle zuerst den ersten Aufschläger aus.', 'error');
          return;
        }
        window.PadelKonto?.setMessage('');
        await runRpc('start_live_match_with_mode', {
          p_match_id: matchId, p_first_server_player_id: playerId, p_scoring_mode: mode
        }, 'Der Liveticker ist gestartet.');
        return;
      }
      const server = event.target.closest('[data-live-server-form]');
      if (server) {
        event.preventDefault();
        const playerId = new FormData(server).get('serverPlayerId');
        if (!playerId) {
          window.PadelKonto?.setMessage('Bitte wähle zuerst den ersten Aufschläger aus.', 'error');
          return;
        }
        window.PadelKonto?.setMessage('');
        await runRpc('set_live_team_first_server', {
          p_match_id: server.dataset.liveServerForm,
          p_team: Number(server.dataset.liveTeam),
          p_player_id: playerId,
          p_expected_version: Number(server.dataset.liveVersion)
        }, 'Der Aufschläger wurde übernommen.');
      }
    });
    window.addEventListener('padel:auth-state-changed', event => {
      const previousUserId = state.auth?.session?.user?.id;
      state.auth = event.detail || null;
      if (previousUserId !== state.auth?.session?.user?.id) {
        state.accountData = { matches: [], requests: [] };
        renderAccount();
      }
    });
    window.addEventListener('popstate', () => {
      const season = window.PadelLigaGetSeasonData?.();
      if (window.PadelMatchStatistics?.active || window.PadelSeasonRouting?.getRequestedMatchId(season?.matches || [])) return;
      const route = window.PadelSeasonRouting?.getRequestedLiveRoute(season?.matches || []);
      if (route?.matchId) window.PadelLigaOpenLiveTicker?.(route.matchId, { updateUrl: false, view: route.view });
      else window.PadelLigaCloseLiveTicker?.({ fromHistory: true });
    });
  }

  async function init() {
    if (state.initialized) return;
    state.initialized = true;
    bindEvents();
    bindStatusRealtime();
    await refreshStatus();
  }

  window.PadelLiveTicker = {
    init,
    load,
    close,
    refreshStatus,
    refreshAccount,
    renderGameAssignment,
    hasHistory: matchId => state.historyMatchIds.has(matchId),
    isMatchLive: matchId => String(state.activeMatch?.matchId || '') === String(matchId || ''),
    get pendingTaskCount() { return (state.accountData.requests || []).length; },
    get activeMatch() { return state.activeMatch; }
  };
})();
