// ── VIEWER ────────────────────────────────────────────────────────
const VIEWER_STORAGE_KEY = 'padel-liga-viewer';
const NOTICE_DISMISSED_SESSION_KEY = 'padel-liga-notice-dismissed';
const LEGACY_DATABASE_SEASON_IDS = Object.freeze({
  '2026-sommer': '2026',
  '2026-winter': 'winter-2026',
  '2027-cup': 'cup-2027',
  '2026-test': 'test-2026'
});
let PADEL_DATA = null;
let selectedSeason = null;
let selectedViewerId = 'sb';
let matchScope = 'all';
let matchSortMode = 'matchday';
let matchSortDescending = false;
let rankingSortMode = 'points';
let rankingViewMode = 'compact';
let allTimeRankingViewMode = 'compact';
let allTimeRankingScope = 'league';
let allTimeRankingSortMode = 'points';
let calculatorResults = new Map();
let finalFourCalculatorResults = new Map();
let activeCalculatorMatchId = null;
let calculatorAutoTip = false;
// 'current' rechnet jede Partie mit dem aktuellen Elo, 'progressive' mit dem Elo nach den vorherigen Ergebnissen.
let calculatorEloMode = 'current';
// Elo-Basis für Lospech/Losglück: 'start' (vor Saisonbeginn) oder 'current' (aktuell, nach Saisonabschluss End-Elo).
let drawLuckEloMode = 'start';
let calculatorManualMatchIds = new Set();
let calculatorElosBeforeByMatch = new Map();
let ownPredictionMatchIds = new Set();
let ownPredictionRequest = 0;
let homePredictionLeaderboard = [];
let homePredictionLeaderboardReady = false;
let homePredictionLeaderboardError = '';
let homePredictionLeaderboardRequest = 0;
let previousLeagueRankingAchievements = new Map();
let publicTrainingFeed = { matchday: [], upcoming: [], recent: [] };
let publicTrainingFeedRequest = 0;
let activeSeasonRefreshPromise = null;
let seasonRefreshRequested = false;
let playerProfileChart = null;
let playerProfileData = null;
let playerProfileExpanded = false;
let playerProfileMatchScope = 'past';
let playerProfileCompareId = null;
const playerProfileCompareProfiles = new Map();
// Aufgeklappte Partienlisten des Vergleichs: 'duel' und/oder 'team'.
const playerProfileCompareOpenLists = new Set();
let playerProfileRequestId = 0;
let playerProfileSeasonPayloadCache = new Map();
const PLAYER_PROFILE_CACHE_TTL = 10 * 60 * 1000;
const playerProfileCache = new Map();
let chartLibraryPromise = null;
let appReady = false;
const renderedSections = new Set();
let liveTickerReturnState = null;
let statisticsMode = 'season';
let allTimeStatisticsData = null;
let allTimeStatisticsPromise = null;
let statisticsLoadError = '';
let statisticsPlayerFilters = new Map();
const PLAYER_PROFILE_MATCH_PREVIEW_LIMIT = 10;
const PLAYER_PROFILE_ACHIEVEMENT_LIMIT = 4;
const PLAYER_PROFILE_PANEL_TRANSITION_MS = 220;
const panelLayout = window.PadelLigaPanelLayout;
const playerProfilePresentationStore = panelLayout.createPresentationPreference('padel-liga-player-profile-presentation');
const {
  renderPlayerProfileRowAttributes,
  updateSortHeaders,
  getRankingRowPositions,
  animateRankingRows,
  getDeltaClass,
  formatStatDiff,
  renderDiffValue,
  getVisibleRankingSortMode
} = window.PadelTable;
const PLAYER_PROFILE_SKELETON_HTML = `<div class="player-profile-skeleton loading-skeleton" aria-hidden="true"><div class="player-profile-skeleton-identity"><span class="player-profile-skeleton-avatar"></span><span class="player-profile-skeleton-name"></span></div><div class="player-profile-skeleton-stats"><span></span><span></span><span></span><span></span></div><span class="player-profile-skeleton-block player-profile-skeleton-chart"></span><span class="player-profile-skeleton-block"></span><span class="player-profile-skeleton-block"></span></div>`;
const PLAYER_PROFILE_ROW_SELECTOR = 'tr[data-player-profile-id], #home-ranking .mini-rank-row[data-player-profile-id]';
const PROFILE_SEASON_COLOR_VARIABLES = Object.freeze({
  summer: '--season-summer',
  winter: '--season-winter',
  cup: '--season-cup',
  neutral: '--muted'
});
const themeValueCache = new Map();
const LEGACY_SEASON_IDS = Object.freeze({
  '2026': '2026-sommer',
  'sommer-2026': '2026-sommer',
  'winter-2026': '2026-winter',
  'cup-2027': '2027-cup',
  'test-2026': '2026-test'
});
const TEST_TRAINING_PLAYER_IDS = new Set(['ludi_gmail', 'ludi_gmx', 'ludi_ionos', 'test_net']);
let playerProfileLastTrigger = null;
let playerProfilePresentation = 'modal';
let playerProfilePresentationPreference = null;
let playerProfileActiveId = null;
let playerProfileForceModal = false;
let playerProfileCloseTimer = null;
let playerProfilePanelOrigin = null;
let playerProfileReturnContext = null;
let playerProfileEmbeddedPanelAvailable = false;
// Jedes eigenständig geöffnete Profil erhält einen Verlaufseintrag; zurückgekehrte Profile werden ohne Neuladen wiederhergestellt.
let playerProfileRouteNumber = 0;
let playerProfileHistoryClose = null;
let playerProfileShownRoute = null;
const playerProfileHistoryEntries = new Map();
const playerProfileRouteIds = new Map();
let detailPanelSwitchFrame = 0;
const isDetailEmbed = document.documentElement.classList.contains('is-detail-embed');

function beginDetailPanelSwitch() {
  document.body.classList.add('detail-panel-switching');
  cancelAnimationFrame(detailPanelSwitchFrame);
  detailPanelSwitchFrame = requestAnimationFrame(() => {
    detailPanelSwitchFrame = requestAnimationFrame(() => {
      document.body.classList.remove('detail-panel-switching');
      detailPanelSwitchFrame = 0;
    });
  });
}

window.PadelLigaBeginDetailPanelSwitch = beginDetailPanelSwitch;

function getStoredViewerId() {
  try {
    return localStorage.getItem(VIEWER_STORAGE_KEY)
      ?? localStorage.getItem(`${VIEWER_STORAGE_KEY}:${selectedSeason?.id || 'default'}`)
      ?? 'sb';
  } catch (error) {
    return 'sb';
  }
}

function storeViewerId(id) {
  if (isDetailEmbed) return;
  try {
    localStorage.setItem(VIEWER_STORAGE_KEY, id);
  } catch (error) {
    // The viewer picker still works for the current page load if storage is blocked.
  }
}

function isNoticeDismissed() {
  try {
    return sessionStorage.getItem(NOTICE_DISMISSED_SESSION_KEY) === 'true';
  } catch (error) {
    return false;
  }
}

function dismissNotice() {
  const notice = document.querySelector('.home-notice');
  if (notice) notice.hidden = true;
  try {
    sessionStorage.setItem(NOTICE_DISMISSED_SESSION_KEY, 'true');
  } catch (error) {
    // The notice still stays hidden for the current page load if storage is blocked.
  }
}

function applyNoticeVisibility() {
  const notice = document.querySelector('.home-notice');
  if (notice && isNoticeDismissed()) notice.hidden = true;
}

function orderSeasonOptions(seasons = []) {
  return [...seasons].sort((left, right) => String(left.id).localeCompare(String(right.id), 'de', { numeric: true }));
}

function normalizeSeasonId(id) {
  return LEGACY_SEASON_IDS[id] || id;
}

function getAllSeasonOptions() {
  return orderSeasonOptions(Array.isArray(window.PADEL_SEASONS) ? window.PADEL_SEASONS : []);
}

function getSeasonOptions() {
  return getAllSeasonOptions().filter(season => !season.hidden);
}

function getRequestedSeasonId() {
  return window.PadelSeasonRouting.getRequestedSeasonId();
}

function normalizeLegacySeasonUrl() {
  window.PadelSeasonRouting.normalizeCurrentUrl('league');
}

function getDefaultSeasonOption() {
  const seasons = getSeasonOptions();
  const requestedSeasonId = getRequestedSeasonId();
  const requestedSeason = getAllSeasonOptions().find(season => season.id === requestedSeasonId);

  return requestedSeason || seasons.find(season => season.default) || seasons[seasons.length - 1] || null;
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Konnte ${src} nicht laden.`));
    document.head.appendChild(script);
  });
}

function ensureChartLibrary() {
  if (window.Chart) return Promise.resolve();
  if (!chartLibraryPromise) {
    chartLibraryPromise = loadScript('https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js')
      .then(() => {
        if (!window.Chart) throw new Error('Die Diagrammbibliothek ist nicht verfügbar.');
      })
      .catch(error => {
        chartLibraryPromise = null;
        throw error;
      });
  }
  return chartLibraryPromise;
}

function getSupabaseClient() {
  if (window.PADEL_SUPABASE_CLIENT) return window.PADEL_SUPABASE_CLIENT;
  const config = window.PADEL_SUPABASE_CONFIG;
  if (!config?.url || !config?.publishableKey || !window.supabase?.createClient) return null;
  window.PADEL_SUPABASE_CLIENT = window.supabase.createClient(config.url, config.publishableKey);
  return window.PADEL_SUPABASE_CLIENT;
}

function getBerlinDateTimeParts(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return { date: null, time: null };
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date).map(part => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`
  };
}

function isMissingRpc(error, rpcName) {
  return error?.code === 'PGRST202'
    || new RegExp(rpcName, 'i').test(String(error?.message || ''));
}

function resolveSeasonReference(seasonReference) {
  const publicId = normalizeSeasonId(typeof seasonReference === 'object' ? seasonReference.id : seasonReference);
  const option = typeof seasonReference === 'object'
    ? seasonReference
    : getAllSeasonOptions().find(season => season.id === publicId);
  const databaseId = option?.databaseId || (typeof seasonReference === 'string' ? seasonReference : publicId);
  return { publicId, databaseId };
}

// Neben der Ligasaison kann ein Cup aktiv sein. Voreinstellung ist immer genau ein Wettbewerb, die Liga hat Vorrang.
function markDefaultSeason(seasons) {
  const active = seasons.filter(season => season.active && !season.hidden);
  const standard = active.find(season => season.visualTheme !== 'cup') || active[0];
  return seasons.map(season => ({ ...season, default: season === standard }));
}

async function loadDatabaseSeasonOptions() {
  const client = getSupabaseClient();
  if (!client) return;
  const [{ data, error }] = await Promise.all([
    client.rpc('get_public_seasons'), window.PadelAdminCatalog?.players(client)
  ]);
  if (error) {
    if (isMissingRpc(error, 'get_public_seasons')) return;
    throw error;
  }
  if (!Array.isArray(data) || !data.length) return;

  const staticOptions = new Map(getAllSeasonOptions().map(season => [season.id, season]));
  const databaseOptions = data.map(season => {
    const id = normalizeSeasonId(season.id);
    const staticOption = staticOptions.get(id);
    return {
      ...staticOption,
      id,
      databaseId: season.id,
      label: staticOption?.label || season.label,
      startDate: season.starts_on,
      completedAt: season.completed_at,
      visualTheme: season.visual_theme || staticOption?.visualTheme || 'neutral',
      active: Boolean(season.is_active)
    };
  });
  const databaseIds = new Set(databaseOptions.map(season => season.id));
  const staticFallbacks = [...staticOptions.values()]
    .filter(season => !databaseIds.has(season.id))
    .map(season => ({ ...season, active: false }));
  window.PADEL_SEASONS = orderSeasonOptions(markDefaultSeason([...databaseOptions, ...staticFallbacks]));
}

async function loadDatabaseSeasonPayload(seasonReference) {
  const client = getSupabaseClient();
  if (!client) return null;
  const { publicId, databaseId } = resolveSeasonReference(seasonReference);
  const { data, error } = await client.rpc('get_public_season', { p_season_id: databaseId });
  if (error) {
    if (isMissingRpc(error, 'get_public_season')) return null;
    throw error;
  }
  if (!data) return null;
  const payload = {
    ...data,
    id: publicId,
    databaseId,
    matches: (data.matches || []).map(match => ({
      ...match,
      seasonId: normalizeSeasonId(match.seasonId)
    }))
  };
  window.PadelSiteSearch?.rememberSeason(publicId, payload);
  return payload;
}

async function loadDatabaseMatchForecasts(seasonReference) {
  const client = getSupabaseClient();
  if (!client) return [];
  const { databaseId } = resolveSeasonReference(seasonReference);
  const { data, error } = await client.rpc('get_public_match_forecasts', { p_season_id: databaseId });
  if (error) {
    if (isMissingRpc(error, 'get_public_match_forecasts')) return [];
    console.warn('Partieprognosen konnten nicht geladen werden:', error);
    return [];
  }
  return Array.isArray(data) ? data : [];
}

async function loadDatabasePredictionLeaderboard(seasonReference) {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase ist nicht konfiguriert.');
  const seasonId = seasonReference?.databaseId || seasonReference?.id;
  if (!seasonId) return [];
  const officialEntries = rows => (Array.isArray(rows) ? rows : [])
    .filter(entry => !entry.is_benchmark && Number(entry.predictions_count) > 0);
  const { data, error } = await client.rpc('get_prediction_leaderboard', { p_season_id: seasonId });
  if (error) throw error;
  if (Array.isArray(data) && data.length) return officialEntries(data);

  const legacySeasonId = LEGACY_DATABASE_SEASON_IDS[seasonId];
  if (!legacySeasonId) return [];
  const fallback = await client.rpc('get_prediction_leaderboard', { p_season_id: legacySeasonId });
  if (fallback.error) throw fallback.error;
  return officialEntries(fallback.data);
}

function getPreviousCompletedLeagueSeason(seasonReference = selectedSeason) {
  const currentId = normalizeSeasonId(seasonReference?.id);
  const currentStart = String(seasonReference?.startDate || '');
  return getSeasonOptions()
    .filter(season =>
      normalizeSeasonId(season.id) !== currentId
      && season.completedAt
      && season.visualTheme !== 'cup'
      && (!currentStart || String(season.startDate || '') < currentStart)
    )
    .sort((left, right) =>
      String(right.startDate || '').localeCompare(String(left.startDate || ''))
      || String(right.completedAt || '').localeCompare(String(left.completedAt || ''))
      || String(left.id).localeCompare(String(right.id))
    )[0] || null;
}

async function loadPreviousLeagueRankingAchievements(seasonReference = selectedSeason) {
  const client = getSupabaseClient();
  const previousSeason = getPreviousCompletedLeagueSeason(seasonReference);
  if (!client?.from || !previousSeason) return new Map();

  try {
    const seasonId = previousSeason.databaseId
      || LEGACY_DATABASE_SEASON_IDS[previousSeason.id]
      || previousSeason.id;
    const { data, error } = await client
      .from('player_achievements')
      .select('player_id, kind')
      .eq('season_id', seasonId)
      .in('kind', ['winner', 'final_four']);
    if (error) throw error;

    const achievements = new Map();
    (data || []).forEach(achievement => {
      const current = achievements.get(achievement.player_id);
      if (!current || achievement.kind === 'winner') {
        achievements.set(achievement.player_id, {
          kind: achievement.kind,
          seasonLabel: previousSeason.label
        });
      }
    });
    return achievements;
  } catch (error) {
    console.warn('Auszeichnungen der vorherigen Ligasaison konnten nicht geladen werden:', error);
    return new Map();
  }
}

function isTestTrainingFeedItem(training) {
  return (training?.participants || []).some(participant =>
    !participant?.isGuest && TEST_TRAINING_PLAYER_IDS.has(String(participant?.id || ''))
  );
}

function getSeasonTrainingCutoffDate(completedAt = PADEL_DATA?.completedAt || selectedSeason?.completedAt) {
  return completedAt ? getBerlinDateTimeParts(completedAt).date : null;
}

function filterPublicTrainingFeedForSeason(
  items,
  seasonId = selectedSeason?.id,
  completedAt = PADEL_DATA?.completedAt || selectedSeason?.completedAt
) {
  const testMode = normalizeSeasonId(seasonId) === '2026-test';
  const cutoffDate = getSeasonTrainingCutoffDate(completedAt);
  return (items || []).filter(training =>
    (testMode || !isTestTrainingFeedItem(training))
    && (!cutoffDate || String(training?.playedOn || '') <= cutoffDate)
  );
}

async function loadDatabasePublicTrainingFeed() {
  const client = getSupabaseClient();
  const emptyFeed = { matchday: [], upcoming: [], recent: [] };
  if (!client) return emptyFeed;
  const testMode = normalizeSeasonId(selectedSeason?.id) === '2026-test';
  const cutoffDate = getSeasonTrainingCutoffDate(selectedSeason?.completedAt);
  let response;
  try {
    response = await client.rpc('get_public_training_feed', { p_test_mode: testMode, p_until: cutoffDate, p_include_matchday: true });
    if (response.error?.code === 'PGRST202') {
      response = await client.rpc('get_public_training_feed', { p_test_mode: testMode, p_until: cutoffDate });
    }
    if (response.error?.code === 'PGRST202') {
      response = await client.rpc('get_public_training_feed', { p_test_mode: testMode });
    }
    if (response.error?.code === 'PGRST202') {
      response = await client.rpc('get_public_training_feed');
    }
  } catch (error) {
    console.warn('Öffentliche Trainingstermine konnten nicht geladen werden:', error);
    return emptyFeed;
  }
  const { data, error } = response;
  if (error) {
    if (isMissingRpc(error, 'get_public_training_feed')) {
      return emptyFeed;
    }
    console.warn('Öffentliche Trainingstermine konnten nicht geladen werden:', error);
    return emptyFeed;
  }
  const normalize = item => ({
    ...item,
    playedOn: String(item?.playedOn || ''),
    displayTime: formatMatchTime(item?.displayTime),
    participants: Array.isArray(item?.participants) ? item.participants : [],
    roundCount: Number(item?.roundCount) || 0,
    completedSetCount: Number(item?.completedSetCount) || 0
  });
  const normalizeList = items => filterPublicTrainingFeedForSeason(Array.isArray(items) ? items.map(normalize) : []);
  return {
    matchday: normalizeList(data?.matchday),
    upcoming: normalizeList(data?.upcoming),
    recent: normalizeList(data?.recent)
  };
}

async function refreshPublicTrainingFeed() {
  const request = ++publicTrainingFeedRequest;
  const seasonId = selectedSeason?.id;
  const feed = await loadDatabasePublicTrainingFeed();
  if (request !== publicTrainingFeedRequest || selectedSeason?.id !== seasonId) return;
  publicTrainingFeed = feed;
  invalidateSections(['start']);
  renderActiveSection();
}

async function loadDatabaseAllTimeStatisticsPayload() {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase ist für die All-Time-Statistik nicht konfiguriert.');
  const { data, error } = await client.rpc('get_public_all_time_statistics');
  if (error) throw error;
  if (!data?.players || !data?.matches) throw new Error('Die All-Time-Daten sind unvollständig.');
  return data;
}

function countsForRanking(match) {
  return match?.countsForRanking !== false;
}

function isCancelledMatch(match) {
  return Boolean(match?.cancelledAt);
}

function getMatchStage(match) {
  if (['league', 'round64', 'round32', 'round16', 'quarterfinal', 'semifinal', 'final-four', 'final'].includes(match?.stage)) return match.stage;
  return countsForRanking(match) ? 'league' : 'final-four';
}

function isCupSeason() {
  return getCompetitionConfig().tournamentMode === 'knockout-redraw';
}

function getCompetitionConfig() {
  const competition = PADEL_DATA?.competition || {};
  return {
    tournamentMode: competition.tournamentMode || 'none',
    qualificationPlaces: Number(competition.qualificationPlaces) || 0,
    maximumLeagueMatches: Number(competition.maximumLeagueMatches ?? selectedSeason?.maximumLeagueMatches) || 0,
    homeRankingLimit: Number(competition.homeRankingLimit) || 4,
    regularScheduleLocked: Boolean(competition.regularScheduleLocked),
    predictionsEnabled: competition.predictionsEnabled !== false
  };
}

function getMaximumLeagueMatches() {
  const configuredMaximum = getCompetitionConfig().maximumLeagueMatches;
  if (configuredMaximum > 0) return configuredMaximum;

  const appearances = new Map();
  (PADEL_DATA?.matches || [])
    .filter(match => getMatchStage(match) === 'league')
    .forEach(match => [...(match.team1?.spieler || []), ...(match.team2?.spieler || [])]
      .forEach(name => appearances.set(name, (appearances.get(name) || 0) + 1)));

  return Math.max(0, ...appearances.values());
}

function isCompletedSeasonMatch(match) {
  return isCancelledMatch(match) || (match?.sieger !== null && match?.sieger !== undefined
    && match?.saetze !== null && match?.saetze !== undefined);
}

function getLeagueMatchProgress() {
  const matches = PADEL_DATA.matches.filter(match => getMatchStage(match) === 'league');
  return `${matches.filter(isCompletedSeasonMatch).length}/${matches.length}`;
}

function hasAssignedMatchPlayers(match) {
  return match?.team1?.playerIds?.length === 2 && match?.team2?.playerIds?.length === 2;
}

function getSeasonDisplayPhase(season = PADEL_DATA) {
  if (season?.completedAt) return 'completed';

  const matches = season?.matches || [];
  const competition = season?.competition || {};
  const tournamentMode = competition.tournamentMode || 'none';
  const leagueMatches = matches.filter(match => getMatchStage(match) === 'league');
  const leagueComplete = Boolean(competition.regularScheduleLocked)
    && leagueMatches.length > 0
    && leagueMatches.every(isCompletedSeasonMatch);
  if (!leagueComplete) return 'league';

  const finalFourMatches = matches.filter(match => getMatchStage(match) === 'final-four');
  const finalFourReady = finalFourMatches.length === 3 && finalFourMatches.every(hasAssignedMatchPlayers);
  if (tournamentMode === 'direct-final-four') {
    return finalFourReady ? 'final-four' : 'league';
  }

  if (tournamentMode === 'top8-semifinals') {
    const semifinalMatches = matches.filter(match => getMatchStage(match) === 'semifinal');
    if (semifinalMatches.length !== 2) return 'league';
    if (!semifinalMatches.every(isCompletedSeasonMatch)) return 'semifinal';
    return finalFourReady ? 'final-four' : 'semifinal';
  }

  return 'league';
}

function countsForElo(match) {
  return match?.countsForElo === true;
}

function isSingleSetMatch(match) {
  return match?.format === 'single-set';
}

function getQualifierLabel(rank) {
  return ({ 1: 'Erster', 2: 'Zweiter', 3: 'Dritter', 4: 'Vierter' })[rank] || `Platz ${rank}`;
}

function normalizeSeasonLeagues(rawSeason) {
  const source = Array.isArray(rawSeason.leagues) && rawSeason.leagues.length
    ? rawSeason.leagues
    : [{ id: 'main', label: rawSeason.title || rawSeason.label || 'Liga', default: true }];
  const leagueIds = new Set();
  const leagues = source.map(league => {
    if (!league?.id || leagueIds.has(league.id)) {
      throw new Error(`Doppelte oder ungültige Liga-ID ${league?.id || ''}.`);
    }
    leagueIds.add(league.id);
    return { ...league };
  });
  const defaultLeague = leagues.find(league => league.default) || leagues[0];

  return { leagues, leagueIds, defaultLeagueId: defaultLeague.id };
}

function resolveLeagueId(record, leagueConfig, recordLabel) {
  const leagueId = record?.leagueId || (
    leagueConfig.leagues.length === 1 ? leagueConfig.defaultLeagueId : null
  );

  if (!leagueId || !leagueConfig.leagueIds.has(leagueId)) {
    throw new Error(`Ungültige oder fehlende Liga für ${recordLabel}.`);
  }
  return leagueId;
}

function hydrateTeam(team, playersById) {
  const playerIds = Array.isArray(team?.playerIds) ? team.playerIds : [];
  const qualifierRanks = Array.isArray(team?.qualifierRanks) ? team.qualifierRanks : [];
  const qualifierLabels = Array.isArray(team?.qualifierLabels) ? team.qualifierLabels : [];

  playerIds.forEach(playerId => {
    if (!playersById.has(playerId)) {
      throw new Error(`Unbekannte Spieler-ID ${playerId}.`);
    }
  });

  return {
    ...team,
    playerIds,
    qualifierRanks,
    qualifierLabels,
    // Anzeigenamen werden ausschließlich aus den zentralen Stammdaten abgeleitet.
    spieler: playerIds.length
      ? playerIds.map(playerId => playersById.get(playerId).name)
      : qualifierLabels.length ? qualifierLabels : qualifierRanks.map(getQualifierLabel)
  };
}

function hydrateMatch(match, playersById) {
  const matchTime = match.matchAt ? getBerlinDateTimeParts(match.matchAt) : null;
  const team = side => {
    const value = hydrateTeam(match['team'+side], playersById);
    if (!match.slots?.length) return value;
    const slots = match.slots.filter(slot => slot.team === side);
    value.rankingIds = [];
    value.personalIds = [];
    slots.forEach(slot => {
      const index = slot.position - 1;
      const id = value.playerIds[index];
      if (slot.helper) {
        value.spieler[index] = (slot.guest || value.spieler[index]) + ' (Aushilfe)';
      } else {
        value.personalIds.push(id);
        value.rankingIds.push(slot.owner || id);
      }
    });
    return value;
  };
  return {
    ...match,
    // Die Oberfläche nutzt vorerst diese bisherigen Feldnamen. Die gepflegten
    // Rohdaten verwenden für Saison- und Trainingsspiele dasselbe Schema.
    spieltag: match.matchday ?? null,
    datum: matchTime?.date ?? match.date ?? null,
    uhrzeit: matchTime?.time ?? match.time ?? null,
    ergebnis: match.result ?? null,
    saetze: match.sets ?? null,
    sieger: match.winner ?? null,
    team1: team(1),
    team2: team(2)
  };
}

function parseEloScore(match) {
  const normalized = String(match?.ergebnis || '').replace(/\([^)]*\)/g, '');
  const scores = [...normalized.matchAll(/(\d+)\s*:\s*(\d+)/g)]
    .map(match => [Number(match[1]), Number(match[2])]);

  const requiredSetCount = isSingleSetMatch(match) ? 1 : 2;
  if (scores.length < requiredSetCount) return null;
  return {
    regularSets: scores.slice(0, requiredSetCount),
    matchTiebreak: requiredSetCount === 2 ? scores[2] || null : null
  };
}

function getEloExpectedScore(playerElo, opponentElo) {
  return 1 / (1 + Math.pow(10, (opponentElo - playerElo) / 500));
}

function getEloExpectedScoreAgainstTeam(playerElo, opponentElos) {
  return opponentElos.reduce(
    (sum, opponentElo) => sum + getEloExpectedScore(playerElo, opponentElo),
    0
  ) / opponentElos.length;
}

function getEloPointFactor(score) {
  return window.PadelEloForecast.getEloPointFactor(score);
}

function calculateSeasonEloHistory(season) {
  const playersById = new Map(season.players.map(player => [player.id, player]));
  const ratings = new Map(season.players.map(player => [player.id, Number(player.startElo)]));
  const startDate = season.startDate || season.matchdays?.find(day => day.startDate)?.startDate;

  season.players.forEach(player => {
    if (!Number.isFinite(ratings.get(player.id))) {
      throw new Error(`Ungültiger Start-Elo für ${player.id}.`);
    }
    player.history = [{
      date: startDate,
      elo: ratings.get(player.id),
      matchId: null,
      label: 'Start'
    }];
  });

  season.matches
    .filter(match => countsForElo(match) && match.sieger !== null)
    .sort((a, b) => getMatchOrderKey(a).localeCompare(getMatchOrderKey(b)))
    .forEach(match => {
      const team1Ids = match.team1.playerIds;
      const team2Ids = match.team2.playerIds;
      const score = parseEloScore(match);

      if (team1Ids.length !== 2 || team2Ids.length !== 2 || !score) {
        throw new Error(`Elo für ${match.id} kann nicht berechnet werden.`);
      }

      const team1Elos = team1Ids.map(playerId => ratings.get(playerId));
      const team2Elos = team2Ids.map(playerId => ratings.get(playerId));
      const pointFactor = getEloPointFactor(score);
      const updates = [
        ...team1Ids.map((playerId, index) => ({
          playerId,
          oldElo: team1Elos[index],
          expected: getEloExpectedScoreAgainstTeam(team1Elos[index], team2Elos),
          score: match.sieger === 1 ? 1 : 0
        })),
        ...team2Ids.map((playerId, index) => ({
          playerId,
          oldElo: team2Elos[index],
          expected: getEloExpectedScoreAgainstTeam(team2Elos[index], team1Elos),
          score: match.sieger === 2 ? 1 : 0
        }))
      ];

      updates.forEach(update => {
        const elo = Math.round(
          update.oldElo + pointFactor * 50 * (update.score - update.expected)
        );
        ratings.set(update.playerId, elo);
        playersById.get(update.playerId).history.push({
          date: match.datum,
          elo,
          matchId: match.id,
          label: getMatchDisplayLabel(match)
        });
      });
    });
}

function hydrateSeasonData(rawSeason) {
  if (!Array.isArray(window.PADEL_PLAYERS)) {
    throw new Error('Zentrale Spielerdaten fehlen.');
  }

  const playersById = new Map();
  window.PADEL_PLAYERS.forEach(player => {
    if (!player?.id || playersById.has(player.id)) {
      throw new Error(`Doppelte oder ungültige Spieler-ID ${player?.id || ''}.`);
    }
    if (!player.name || !player.initials || !player.firma || !['👨', '👩'].includes(player.profileEmoji) || !['left', 'right'].includes(player.handedness) || !player.racket || !['round', 'teardrop', 'diamond'].includes(player.racketShape)) {
      throw new Error(`Unvollständige Stammdaten für ${player.id}.`);
    }
    playersById.set(player.id, player);
  });

  const leagueConfig = normalizeSeasonLeagues(rawSeason);
  const participantIds = new Set();
  const allPlayers = rawSeason.participants.map(participant => {
    const player = playersById.get(participant.playerId);
    if (!player || participantIds.has(participant.playerId)) {
      throw new Error(`Ungültige Saison-Teilnahme ${participant.playerId}.`);
    }
    participantIds.add(participant.playerId);
    return {
      ...player,
      withdrawn: Boolean(participant.withdrawn),
      leagueId: resolveLeagueId(
        participant,
        leagueConfig,
        `Teilnehmer ${participant.playerId}`
      ),
      startElo: Number(participant.startElo),
      endElo: participant.endElo === null || participant.endElo === undefined
        ? null
        : Number(participant.endElo),
      currentElo: participant.currentElo === null || participant.currentElo === undefined
        ? null
        : Number(participant.currentElo),
      history: Array.isArray(participant.eloHistory)
        ? participant.eloHistory.map(entry => ({
            ...entry,
            date: entry.date || getBerlinDateTimeParts(entry.matchAt).date,
            label: entry.label || '',
            elo: Number(entry.elo),
            oldElo: entry.oldElo === null || entry.oldElo === undefined ? null : Number(entry.oldElo),
            delta: entry.delta === null || entry.delta === undefined ? null : Number(entry.delta),
            interveningEvents: Array.isArray(entry.interveningEvents) ? entry.interveningEvents : []
          }))
        : null
    };
  });

  const matchIds = new Set();
  const allMatches = rawSeason.matches.map(match => {
    if (!match?.id || matchIds.has(match.id)) {
      throw new Error(`Doppelte oder ungültige Match-ID ${match?.id || ''}.`);
    }
    if (match.type !== 'season' || match.seasonId !== rawSeason.id) {
      throw new Error(`Ungültige Saisonzuordnung für ${match.id}.`);
    }
    matchIds.add(match.id);
    const hydratedMatch = hydrateMatch({
      ...match,
      leagueId: resolveLeagueId(match, leagueConfig, `Spiel ${match.id}`)
    }, playersById);
    [...hydratedMatch.team1.playerIds, ...hydratedMatch.team2.playerIds].forEach(playerId => {
      if (!participantIds.has(playerId)) {
        throw new Error(`${playerId} nimmt nicht an Saison ${rawSeason.id} teil.`);
      }
    });
    return hydratedMatch;
  });

  const trainingMatches = (window.PADEL_TRAINING_MATCHES || [])
    .map(match => hydrateMatch(match, playersById));
  trainingMatches.forEach(match => {
    if (!match?.id || matchIds.has(match.id) || match.type !== 'training') {
      throw new Error(`Doppelte oder ungültige Trainingsspiel-ID ${match?.id || ''}.`);
    }
    matchIds.add(match.id);
    if (match.countsForRanking !== false || match.countsForElo !== false) {
      throw new Error(`Trainingsspiel ${match.id} darf weder Rangliste noch Elo verändern.`);
    }
  });

  const completeSeason = {
    ...rawSeason,
    competition: {
      tournamentMode: rawSeason.competition?.tournamentMode || 'none',
      qualificationPlaces: Number(rawSeason.competition?.qualificationPlaces) || 0,
      homeRankingLimit: Number(rawSeason.competition?.homeRankingLimit) || 4,
      regularScheduleLocked: Boolean(rawSeason.competition?.regularScheduleLocked),
      predictionsEnabled: rawSeason.competition?.predictionsEnabled !== false
    },
    leagues: leagueConfig.leagues,
    activeLeagueId: leagueConfig.defaultLeagueId,
    players: allPlayers,
    matches: allMatches,
    trainingMatches
  };
  if (completeSeason.players.every(player => Array.isArray(player.history))) {
    completeSeason.players.forEach(player => {
      player.history.sort((left, right) => String(left.matchAt || left.date || '')
        .localeCompare(String(right.matchAt || right.date || '')));
    });
  } else {
    calculateSeasonEloHistory(completeSeason);
  }

  return {
    ...completeSeason,
    allPlayers,
    allMatches,
    players: allPlayers.filter(player => !player.withdrawn && player.leagueId === leagueConfig.defaultLeagueId),
    matches: allMatches.filter(match => match.leagueId === leagueConfig.defaultLeagueId)
  };
}

function hydrateAllTimeStatisticsData(rawData) {
  const centralPlayers = new Map((window.PADEL_PLAYERS || []).map(player => [player.id, player]));
  const hydratePlayer = (entry, { includeHistory = false } = {}) => {
    const player = centralPlayers.get(entry.playerId);
    if (!player) throw new Error(`Unbekannte All-Time-Spieler-ID ${entry.playerId}.`);

    return {
      ...player,
      currentElo: entry.currentElo === null || entry.currentElo === undefined
        ? null
        : Number(entry.currentElo),
      history: includeHistory ? (entry.eloHistory || []).map(historyEntry => ({
        ...historyEntry,
        date: historyEntry.date || getBerlinDateTimeParts(historyEntry.matchAt).date,
        elo: Number(historyEntry.elo),
        oldElo: historyEntry.oldElo === null || historyEntry.oldElo === undefined
          ? null
          : Number(historyEntry.oldElo),
        delta: historyEntry.delta === null || historyEntry.delta === undefined
          ? null
          : Number(historyEntry.delta),
        interveningEvents: []
      })) : []
    };
  };
  const players = rawData.players.map(entry => hydratePlayer(entry, { includeHistory: true }));
  const playerIds = new Set(players.map(player => player.id));
  const matches = rawData.matches.map(match => {
    const hydratedMatch = hydrateMatch(match, centralPlayers);
    const matchPlayerIds = [...hydratedMatch.team1.playerIds, ...hydratedMatch.team2.playerIds];
    if (matchPlayerIds.length !== 4 || matchPlayerIds.some(playerId => !playerIds.has(playerId))) {
      throw new Error(`Ungültige All-Time-Spielerzuordnung für ${match.id}.`);
    }
    return hydratedMatch;
  });
  const rankingPlayers = Array.isArray(rawData.rankingPlayers)
    ? rawData.rankingPlayers.map(entry => hydratePlayer(entry))
    : [];
  const trainingPlayers = Array.isArray(rawData.trainingPlayers)
    ? rawData.trainingPlayers.map(entry => hydratePlayer(entry))
    : [];
  // Trainingsabschnitte kommen bereits gewichtet; Gäste sind serverseitig entfernt.
  const trainingRounds = (rawData.trainingRounds || []).map(round => ({
    ...round,
    team1: { playerIds: round.team1?.playerIds || [] },
    team2: { playerIds: round.team2?.playerIds || [] },
    matchWeight: Number(round.matchWeight) || 0,
    team1Wins: Number(round.team1Wins) || 0,
    team2Wins: Number(round.team2Wins) || 0,
    team1Points: Number(round.team1Points) || 0,
    team2Points: Number(round.team2Points) || 0,
    team1Games: Number(round.team1Games) || 0,
    team2Games: Number(round.team2Games) || 0
  }));

  return {
    id: 'all-time',
    label: 'All-Time',
    players,
    rankingPlayers,
    trainingPlayers,
    trainingRounds,
    matches,
    completedAt: null,
    eloFinalDate: null
  };
}

async function loadAllTimeStatisticsData() {
  if (allTimeStatisticsData) return allTimeStatisticsData;
  if (allTimeStatisticsPromise) return allTimeStatisticsPromise;

  allTimeStatisticsPromise = loadDatabaseAllTimeStatisticsPayload()
    .then(hydrateAllTimeStatisticsData)
    .then(data => {
      allTimeStatisticsData = data;
      if (!statisticsPlayerFilters.has('all-time')) {
        statisticsPlayerFilters.set('all-time', new Set(data.players.map(player => player.id)));
      }
      return data;
    })
    .finally(() => {
      allTimeStatisticsPromise = null;
    });

  return allTimeStatisticsPromise;
}

async function loadSeasonData(season) {
  window.PADEL_SEASON = null;
  const [, databaseSeason] = await Promise.all([
    season.file ? loadScript(season.file) : Promise.resolve(),
    loadDatabaseSeasonPayload(season)
  ]);
  // Partien, Teilnehmer und Elo stammen ausschließlich aus der Datenbank; die Saisondatei liefert nur Redaktionelles.
  const editorialSeason = window.PADEL_SEASON || {};
  if (!databaseSeason) throw new Error(`Saison ${season.id} ist in der Datenbank nicht verfügbar.`);
  const rawSeason = {
    ...databaseSeason,
    articles: editorialSeason.articles || [],
    homeAnnouncement: editorialSeason.homeAnnouncement || null,
    matchdayBreaks: editorialSeason.matchdayBreaks || [],
    shortInfo: databaseSeason.shortInfo?.length ? databaseSeason.shortInfo : editorialSeason.shortInfo || [],
    organizations: databaseSeason.organizations?.length ? databaseSeason.organizations : editorialSeason.organizations || []
  };

  if (!rawSeason?.participants || !rawSeason?.matches) {
    throw new Error(`Saison ${season.id} ist unvollständig.`);
  }

  return hydrateSeasonData(rawSeason);
}

function applyMatchForecasts(forecastSummaries = []) {
  const forecastsByMatch = new Map(forecastSummaries.map(forecast => [forecast.matchId, forecast]));
  PADEL_DATA.matches.forEach(match => {
    match.forecast = forecastsByMatch.get(match.id) || null;
  });
}

// Eigene Tipps entscheiden nur, ob die Partienübersicht die echte Verteilung statt des Scheinbalkens zeigt.
async function loadOwnPredictionMatchIds() {
  const requestId = ++ownPredictionRequest;
  const client = window.PadelKonto?.getClient?.() || getSupabaseClient();
  const userId = window.PadelKonto?.getSession?.()?.user?.id || null;
  if (!client || !userId) {
    ownPredictionMatchIds = new Set();
    return;
  }
  const { data, error } = await client.from('predictions').select('match_id');
  if (requestId !== ownPredictionRequest) return;
  if (error) {
    console.warn('Eigene Tipps konnten nicht geladen werden:', error);
    return;
  }
  ownPredictionMatchIds = new Set((data || []).map(row => row.match_id));
}

async function loadActiveSeasonForecasts() {
  if (!selectedSeason?.id || !PADEL_DATA?.matches) return;
  const requestedSeasonId = selectedSeason.id;
  const forecastSummaries = await loadDatabaseMatchForecasts(selectedSeason);
  if (selectedSeason?.id !== requestedSeasonId || PADEL_DATA.id !== requestedSeasonId) return;
  applyMatchForecasts(forecastSummaries);
  invalidateSections(['partien']);
  renderActiveSection();
}

async function loadActiveSeason() {
  const viewerPicker = document.getElementById('viewer-picker');
  if (viewerPicker) viewerPicker.hidden = getDefaultSeasonOption()?.visualTheme === 'cup';
  await loadDatabaseSeasonOptions();
  selectedSeason = getDefaultSeasonOption();
  if (!selectedSeason) throw new Error('Keine Saison in data/seasons.js gefunden.');
  window.PadelSeasonRouting.setSeasonPickerLabel(selectedSeason);
  [PADEL_DATA, publicTrainingFeed, previousLeagueRankingAchievements] = await Promise.all([
    loadSeasonData(selectedSeason),
    loadDatabasePublicTrainingFeed(),
    loadPreviousLeagueRankingAchievements(selectedSeason)
  ]);
}

function updateSeasonPhaseLayout(phase = getSeasonDisplayPhase()) {
  document.body.dataset.seasonPhase = phase;

  const rankingSection = document.getElementById('ranking-profile-main');
  const finalFourRanking = document.getElementById('final-four-ranking-section');
  if (rankingSection && finalFourRanking) {
    const finalFourIsPrimary = ['final-four', 'completed'].includes(phase) && getFinalFourMatches().length === 3;
    if (finalFourIsPrimary) rankingSection.prepend(finalFourRanking);
    else rankingSection.append(finalFourRanking);
  }

  const leagueCalculator = document.getElementById('league-calculator');
  if (leagueCalculator) leagueCalculator.hidden = phase !== 'league';
}

function applySeasonMetadata() {
  const label = PADEL_DATA.label || selectedSeason.label || selectedSeason.id;
  const title = String(PADEL_DATA.title || `PadelLiga ${label}`).replaceAll('Padel-Liga', 'PadelLiga');
  const organizations = PADEL_DATA.organizations || [];
  const organizationLabel = organizations.join('  ×  ');
  const cupSeason = isCupSeason();
  const displayPhase = getSeasonDisplayPhase();
  const calculatorUnavailable = cupSeason || displayPhase === 'completed';

  document.title = title;
  const signup = document.getElementById('league-signup');
  if (signup) {
    const info = PADEL_DATA.registration;
    signup.hidden = !info || PADEL_DATA.competition.regularScheduleLocked || displayPhase==='completed';
    if (!signup.hidden) {
      signup.querySelector('p').textContent = info.mode==='manual' ? 'Der Spielplan wird vorbereitet.'
        : 'Anmeldung in der Partienübersicht' + (info.deadline?' bis '+new Date(info.deadline).toLocaleString('de-DE'):'');
      signup.querySelector('button').onclick = () => window.PadelKonto.openDialog({tab:'games'});
    }
  }
  document.querySelectorAll('#hero-orgs, [data-home-organizations]').forEach(element => {
    element.textContent = organizationLabel;
  });
  document.body.classList.toggle('is-test-season', Boolean(PADEL_DATA.resultsEntryEnabled));
  document.body.classList.toggle('is-cup-season', cupSeason);

  const heroButton = document.getElementById('hero-home-button');
  if (heroButton) {
    heroButton.innerHTML = cupSeason ? 'Padel<em>Cup</em>' : 'Padel<em>Liga</em>';
    heroButton.dataset.navTarget = cupSeason ? 'partien' : 'start';
    heroButton.setAttribute('aria-label', cupSeason ? 'Zum Turnierbaum' : 'Zur Startseite');
  }
  window.PadelSiteNavigation?.setLeagueLogo(cupSeason);
  document.querySelectorAll('nav [data-section]').forEach(button => {
    button.hidden = (cupSeason && !['partien', 'infos', 'menu'].includes(button.dataset.section))
      || (button.dataset.section === 'rechner' && calculatorUnavailable);
  });
  document.querySelectorAll('main > .section').forEach(section => {
    section.hidden = (cupSeason && !['partien', 'infos', 'menu'].includes(section.id))
      || (section.id === 'rechner' && calculatorUnavailable);
  });

  const homeCalculatorLink = document.getElementById('home-calculator-link');
  if (homeCalculatorLink) homeCalculatorLink.hidden = calculatorUnavailable;
  updateSeasonPhaseLayout(displayPhase);

  const matchesNavButton = document.getElementById('partien-nav-button');
  const matchesTitle = document.getElementById('partien-title');
  const matchesNavLabel = matchesNavButton?.querySelector('.site-nav-label') || matchesNavButton;
  if (matchesNavLabel) matchesNavLabel.textContent = cupSeason ? 'Turnierbaum' : 'Partien';
  if (matchesTitle) matchesTitle.textContent = cupSeason ? 'Turnierbaum' : 'Partien';

  const viewerPicker = document.getElementById('viewer-picker');
  if (viewerPicker) viewerPicker.hidden = cupSeason;

  const tippLink = document.getElementById('tipp-link');
  const tippUrl = window.PadelSeasonRouting.getSeasonUrl(selectedSeason.id, 'tipp').href;
  if (tippLink) tippLink.href = tippUrl;
  window.PadelPredictionBadge?.setSeason(PADEL_DATA, selectedSeason.databaseId || selectedSeason.id);
  const homePredictionRankingLink = document.getElementById('home-prediction-ranking-link');
  if (homePredictionRankingLink) {
    homePredictionRankingLink.href = window.PadelSeasonRouting.getSectionUrl(
      selectedSeason.id, 'tippuebersicht', { area: 'tipp' }
    ).href;
  }
  window.dispatchEvent(new CustomEvent('padel:season-ready', {
    detail: {
      predictionsEnabled: getCompetitionConfig().predictionsEnabled,
      tippHref: tippLink?.href || 'tipp/'
    }
  }));
  window.PadelSiteNavigation?.setSeasonOptions(getSeasonOptions(), selectedSeason);
  const sortToggle = document.getElementById('match-sort-toggle');
  const scopeToggle = document.getElementById('match-scope-toggle');
  if (sortToggle) sortToggle.hidden = cupSeason;
  if (scopeToggle) scopeToggle.hidden = cupSeason;

  if (cupSeason) nav('partien', matchesNavButton);
  else if (calculatorUnavailable && document.getElementById('rechner')?.classList.contains('active')) nav('rangliste');
}

function resetSeasonState() {
  selectedViewerId = getStoredViewerId();
  if (!getViewerOptions().some(option => option.id === selectedViewerId)) {
    selectedViewerId = 'sb';
  }
  storeViewerId(selectedViewerId);
  matchScope = 'all';
  matchSortMode = 'matchday';
  matchSortDescending = false;
  rankingSortMode = 'points';
  rankingViewMode = 'compact';
  allTimeRankingViewMode = 'compact';
  allTimeRankingScope = 'league';
  allTimeRankingSortMode = 'points';
  calculatorResults = new Map();
  finalFourCalculatorResults = new Map();
  activeCalculatorMatchId = null;
  calculatorAutoTip = false;
  calculatorManualMatchIds = new Set();
  statisticsMode = 'season';
  allTimeStatisticsData = null;
  allTimeStatisticsPromise = null;
  statisticsLoadError = '';
  statisticsPlayerFilters = new Map([
    ['season', new Set(PADEL_DATA.players.map(player => player.id))]
  ]);
  chart?.destroy();
  placementChart?.destroy();
  chart = null;
  placementChart = null;
}

async function refreshActiveSeasonView() {
  if (!selectedSeason?.id) return null;
  seasonRefreshRequested = true;
  if (activeSeasonRefreshPromise) return activeSeasonRefreshPromise;

  activeSeasonRefreshPromise = (async () => {
    while (seasonRefreshRequested) {
      seasonRefreshRequested = false;
      const selectedSeasonId = selectedSeason.id;
      await loadDatabaseSeasonOptions();
      selectedSeason = getSeasonOptions().find(season => season.id === selectedSeasonId) || selectedSeason;
      [PADEL_DATA, publicTrainingFeed, previousLeagueRankingAchievements] = await Promise.all([
        loadSeasonData(selectedSeason),
        loadDatabasePublicTrainingFeed(),
        loadPreviousLeagueRankingAchievements(selectedSeason)
      ]);

      calculatorResults = new Map();
      finalFourCalculatorResults = new Map();
      activeCalculatorMatchId = null;
      calculatorAutoTip = false;
      calculatorManualMatchIds = new Set();
      allTimeStatisticsData = null;
      allTimeStatisticsPromise = null;
      playerProfileSeasonPayloadCache.clear();
      statisticsPlayerFilters.set('season', new Set(PADEL_DATA.players.map(player => player.id)));
      statisticsPlayerFilters.delete('all-time');
      if (statisticsMode === 'all-time') {
        try {
          await loadAllTimeStatisticsData();
          statisticsLoadError = '';
        } catch (error) {
          statisticsMode = 'season';
          statisticsLoadError = 'Die All-Time-Statistik konnte nicht aktualisiert werden.';
          console.error(error);
        }
      }
      chart?.destroy();
      placementChart?.destroy();
      chart = null;
      placementChart = null;

      applySeasonMetadata();
      updateViewerPicker();
      invalidateSections();
      renderActiveSection();
      await Promise.all([
        loadActiveSeasonForecasts(),
        refreshHomePredictionLeaderboard()
      ]);
    }
  })().catch(error => {
    console.error('Die Saisonansicht konnte nach dem Ergebnis nicht aktualisiert werden:', error);
  }).finally(() => {
    activeSeasonRefreshPromise = null;
  });

  return activeSeasonRefreshPromise;
}

function isMobileViewport() {
  return window.matchMedia('(max-width: 768px)').matches;
}

function getViewerOptions() {
  return [
    { id: 'sb', name: 'Auswählen', short: '-/-', mobileLabel: 'Auswählen' },
    ...PADEL_DATA.players.map(player => ({
      id: player.id,
      name: player.name,
      short: player.initials,
      profileEmoji: player.profileEmoji
    }))
  ];
}

function getSelectedViewer() {
  return getViewerOptions().find(option => option.id === selectedViewerId) || getViewerOptions()[0];
}

function isParticipantView() {
  return selectedViewerId !== 'sb';
}

window.PadelLigaGetSelectedViewerId = () => isParticipantView() ? selectedViewerId : null;
window.PadelLigaGetSeasonData = () => PADEL_DATA;

// Reihenfolge zum Blättern in der Partiestatistik: Profil und Artikel behalten ihre
// eigene Liste, alle anderen Einstiege folgen dem Spielplan in seiner aktuellen Einstellung.
function getMatchStatisticsIds(container) {
  return [...new Set([...(container?.querySelectorAll('[data-match-statistics]') || [])]
    .map(element => element.dataset.matchStatistics))];
}

function getMatchStatisticsSequence(trigger, matchId) {
  const ownList = trigger?.closest('#player-profile-dialog, .article-card');
  if (ownList) {
    const ids = getMatchStatisticsIds(ownList);
    if (ids.includes(matchId)) return ids;
  }
  if (trigger) {
    ensureSectionRendered('partien');
    const ids = getMatchStatisticsIds(document.getElementById('partien'));
    if (ids.includes(matchId)) return ids;
  }
  // Direkte Links ohne Listenkontext blättern nach Partienummer durch den Spielplan.
  const ids = (PADEL_DATA?.matches || [])
    .filter(match => window.PadelMatchStatistics?.entry(match, PADEL_DATA))
    .sort(compareMatchesByNumber)
    .map(match => match.id);
  return ids.includes(matchId) ? ids : [];
}

window.PadelLigaGetMatchStatisticsSequence = getMatchStatisticsSequence;

function isSelectedPlayer(playerName) {
  return isParticipantView() && getSelectedViewer().name === playerName;
}

function isSelectedViewerFirma(firma) {
  const selectedPlayer = PADEL_DATA.players.find(player => player.id === selectedViewerId);
  return Boolean(selectedPlayer && selectedPlayer.firma === firma);
}

function isViewerMatch(match) {
  return isParticipantView() &&
    [...match.team1.spieler, ...match.team2.spieler].includes(getSelectedViewer().name);
}

function isSelectedTrainingParticipant(participant) {
  return isParticipantView()
    && !participant?.isGuest
    && String(participant?.id || '') === String(selectedViewerId);
}

function isViewerTraining(training) {
  return (training?.participants || []).some(isSelectedTrainingParticipant);
}

function normalizePlayerSearch(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLocaleLowerCase('de-DE');
}

function filterViewerOptions(query = '') {
  const menu = document.getElementById('viewer-menu');
  if (!menu) return;
  const normalizedQuery = normalizePlayerSearch(query);
  let visibleOptions = 0;
  menu.querySelectorAll('[data-viewer-id]').forEach(option => {
    const matches = !normalizedQuery
      || normalizePlayerSearch(option.dataset.viewerSearchText).includes(normalizedQuery);
    option.hidden = !matches;
    if (matches) visibleOptions += 1;
  });
  const emptyState = menu.querySelector('[data-viewer-search-empty]');
  if (emptyState) emptyState.hidden = visibleOptions > 0;
}

function keepViewerSearchVisible(searchInput) {
  if (!searchInput || !isMobileViewport()) return;
  if (searchInput.closest('[data-global-actions]')) return;
  const alignInput = () => {
    if (document.activeElement !== searchInput) return;
    const viewportTop = window.visualViewport?.offsetTop || 0;
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    const targetOffset = Math.min(200, Math.max(80, viewportHeight * 0.4));
    const scrollDelta = searchInput.getBoundingClientRect().top - viewportTop - targetOffset;
    if (Math.abs(scrollDelta) < 8) return;

    let scrollParent = searchInput.parentElement;
    while (scrollParent && scrollParent !== document.body) {
      const { overflowY } = window.getComputedStyle(scrollParent);
      if (/(auto|scroll|overlay)/.test(overflowY)
        && scrollParent.scrollHeight > scrollParent.clientHeight) break;
      scrollParent = scrollParent.parentElement;
    }

    const scrollTarget = scrollParent && scrollParent !== document.body ? scrollParent : window;
    scrollTarget.scrollBy({ top: scrollDelta, behavior: 'smooth' });
  };

  requestAnimationFrame(alignInput);
  window.setTimeout(alignInput, 350);
}

function toggleViewerMenu() {
  const picker = document.getElementById('viewer-picker');
  const isOpen = picker.classList.toggle('open');
  const toggle = picker.querySelector('[data-viewer-toggle]');
  const searchInput = picker.querySelector('[data-viewer-search]');
  toggle.setAttribute('aria-expanded', String(isOpen));
  searchInput?.setAttribute('aria-expanded', String(isOpen));
  if (isOpen) {
    searchInput.disabled = false;
    searchInput.value = '';
    filterViewerOptions();
    searchInput.focus({ preventScroll: true });
    keepViewerSearchVisible(searchInput);
  } else {
    closeViewerMenu();
  }
  closeSeasonMenu();
}

function closeViewerMenu() {
  const picker = document.getElementById('viewer-picker');
  if (!picker) return;
  picker.classList.remove('open');
  picker.querySelector('[data-viewer-toggle]')?.setAttribute('aria-expanded', 'false');
  const searchInput = picker.querySelector('[data-viewer-search]');
  if (searchInput) {
    searchInput.value = '';
    searchInput.setAttribute('aria-expanded', 'false');
    searchInput.blur();
    searchInput.disabled = true;
  }
  filterViewerOptions();
}

function toggleSeasonMenu() {
  const picker = document.getElementById('season-picker');
  if (!picker) return;
  const isOpen = picker.classList.toggle('open');
  picker.querySelector('[data-season-toggle]')?.setAttribute('aria-expanded', String(isOpen));
  closeViewerMenu();
}

function closeSeasonMenu() {
  const picker = document.getElementById('season-picker');
  if (!picker) return;
  picker.classList.remove('open');
  picker.querySelector('[data-season-toggle]')?.setAttribute('aria-expanded', 'false');
}

function closeSeasonDetailViews() {
  if (window.PadelMatchStatistics?.active) window.PadelMatchStatistics.restore();
  window.PadelLiveTicker?.close();
  const detailDialog = document.getElementById('detail-view-dialog');
  if (detailDialog?.open) detailDialog.close();
  if (document.getElementById('player-profile-dialog')?.open) {
    closePlayerProfile({ immediate: true, restoreFocus: false, fromHistory: true });
  }
}

function selectSeason(id) {
  if (id === selectedSeason?.id) {
    closeSeasonMenu();
    return;
  }
  closeSeasonDetailViews();
  const url = window.PadelSeasonRouting.getSeasonUrl(id, 'league', {
    preserveSearch: true,
    preserveHash: true,
    clearDetails: true
  });
  storeViewerId(selectedViewerId);
  window.location.assign(url);
}

function selectViewer(id) {
  const picker = document.getElementById('viewer-picker');
  const restoreToggleFocus = picker?.classList.contains('open');
  selectedViewerId = id;
  storeViewerId(selectedViewerId);
  closeViewerMenu();
  if (!isParticipantView() && matchScope === 'mine') matchScope = 'all';
  updateViewerPicker();
  updateChartViewerFocus();
  invalidateSections(['start', 'rangliste', 'partien', 'rechner', 'verlauf']);
  renderActiveSection();
  if (restoreToggleFocus) picker.querySelector('[data-viewer-toggle]')?.focus({ preventScroll: true });
}

function updateViewerProfileImage(playerId = '', profileEmoji = '👤') {
  const image = document.getElementById('viewer-profile-image');
  const emoji = document.getElementById('viewer-profile-emoji');
  if (!image || !emoji) return;

  image.onload = null;
  image.onerror = null;
  image.hidden = true;
  image.removeAttribute('src');
  emoji.textContent = ['👨', '👩'].includes(profileEmoji) ? profileEmoji : '👤';
  emoji.removeAttribute('hidden');
  image.dataset.playerId = playerId;
  const imageUrl = window.PadelPlayerImages?.url(playerId) || '';
  if (!imageUrl) return;

  image.onload = () => {
    if (image.dataset.playerId !== playerId) return;
    image.hidden = false;
    emoji.setAttribute('hidden', '');
  };
  image.onerror = () => {
    if (image.dataset.playerId !== playerId) return;
    image.hidden = true;
    emoji.removeAttribute('hidden');
  };
  image.src = imageUrl;
}

function updateViewerPicker() {
  const selected = getSelectedViewer();
  const profileButton = document.getElementById('viewer-profile-button');
  const hasSelectedPlayer = isParticipantView();
  document.getElementById('viewer-label-full').textContent = hasSelectedPlayer ? selected.name : 'Spieler wählen';
  document.getElementById('viewer-label-short').textContent = selected.mobileLabel || selected.short;
  document.getElementById('viewer-picker').classList.toggle('viewer-picker--empty', selected.id === 'sb');
  profileButton.disabled = !hasSelectedPlayer;
  profileButton.toggleAttribute('data-player-profile-id', hasSelectedPlayer);
  if (hasSelectedPlayer) profileButton.dataset.playerProfileId = selected.id;
  const profileLabel = hasSelectedPlayer
    ? `Profil von ${selected.name} öffnen`
    : 'Spielerprofil öffnen';
  profileButton.setAttribute('aria-label', profileLabel);
  profileButton.title = profileLabel;
  updateViewerProfileImage(
    hasSelectedPlayer ? selected.id : '',
    hasSelectedPlayer ? selected.profileEmoji : '👤'
  );
  document.getElementById('viewer-menu').innerHTML = getViewerOptions().map(option => `
    <button
      type="button"
      class="picker-option ${option.id === selectedViewerId ? 'active' : ''}"
      role="option"
      aria-selected="${option.id === selectedViewerId}"
      data-viewer-id="${option.id}"
      data-viewer-search-text="${escapeHtml(option.name)} ${escapeHtml(option.short)}"
    >
      <span>${option.name}</span>
      <span>${option.short}</span>
    </button>
  `).join('') + '<div class="picker-search-empty" data-viewer-search-empty hidden>Kein Spieler gefunden.</div>';
  updatePlayerProfileRankingHighlights();
}

function setAuthenticatedPlayer(playerId = null) {
  if (!isParticipantView() && PADEL_DATA?.players.some(player => player.id === playerId)) {
    selectViewer(playerId);
  }
}

window.PadelLigaSetAuthenticatedPlayer = setAuthenticatedPlayer;
window.addEventListener('padel:authenticated-player', event => {
  setAuthenticatedPlayer(event.detail?.playerId || null);
});
window.addEventListener('padel:official-result-changed', () => {
  invalidatePlayerProfileCache();
  void refreshActiveSeasonView();
});
window.addEventListener('padel:profile-data-changed', invalidatePlayerProfileCache);
window.addEventListener('padel:training-data-changed', invalidatePlayerProfileCache);
window.addEventListener('padel:live-status-changed', () => {
  invalidateSections(['start', 'partien']);
  renderActiveSection();
  if (playerProfileData) renderPlayerProfileHistory();
});
window.addEventListener('padel:auth-state-changed', async () => {
  await loadOwnPredictionMatchIds();
  if (!PADEL_DATA?.matches) return;
  invalidateSections(['start', 'partien']);
  renderActiveSection();
});
window.addEventListener('padel:match-forecast-changed', event => {
  const forecast = event.detail?.forecast;
  const match = forecast?.matchId && PADEL_DATA?.matches?.find(item => item.id === forecast.matchId);
  if (!match) return;
  if (forecast.userPrediction) ownPredictionMatchIds.add(match.id);
  match.forecast = forecast;
  invalidateSections(['partien']);
  renderActiveSection();
});

function invalidatePlayerProfileCache() {
  playerProfileCache.clear();
  playerProfileSeasonPayloadCache.clear();
  playerProfileCompareProfiles.clear();
}

function getProfilePlayerTeam(match, playerId, playerName) {
  if (match.team1?.playerIds?.includes(playerId) || match.team1?.spieler?.includes(playerName)) return 1;
  if (match.team2?.playerIds?.includes(playerId) || match.team2?.spieler?.includes(playerName)) return 2;
  return null;
}

function getPlayerProfileSeasonPayload(seasonId) {
  const publicId = normalizeSeasonId(seasonId);
  if (PADEL_DATA?.id === publicId) return Promise.resolve(PADEL_DATA);
  const cached = playerProfileSeasonPayloadCache.get(publicId);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;
  const entry = { expiresAt: Date.now() + PLAYER_PROFILE_CACHE_TTL };
  const request = loadDatabaseSeasonPayload(seasonId).catch(error => {
    if (playerProfileSeasonPayloadCache.get(publicId) === entry) playerProfileSeasonPayloadCache.delete(publicId);
    throw error;
  });
  entry.promise = request;
  playerProfileSeasonPayloadCache.set(publicId, entry);
  return request;
}

function getPlayerProfileSeasonMatchTeam(match, playerId) {
  if (match.slots?.some(s => s.helper && match['team'+s.team].playerIds?.[s.position-1]===playerId)) return null;
  const teamOneIds = match.team1?.playerIds || [];
  const teamTwoIds = match.team2?.playerIds || [];
  if (teamOneIds.includes(playerId)) return 1;
  if (teamTwoIds.includes(playerId)) return 2;
  return null;
}

function getPlayerProfileSeasonMatchWinner(match) {
  return match.winner ?? match.sieger ?? null;
}

function getPlayerProfileSeasonMatchResult(match) {
  return match.result ?? match.ergebnis ?? null;
}

function getPlayerProfileFinalFourRanking(matches = [], leagueRanks = null) {
  const finalFourMatches = matches
    .filter(match => getMatchStage(match) === 'final-four')
    .sort((left, right) =>
      Number(left.matchday ?? left.spieltag ?? 0) - Number(right.matchday ?? right.spieltag ?? 0)
      || String(left.id).localeCompare(String(right.id)));
  if (finalFourMatches.length !== 3
    || finalFourMatches.some(match => getPlayerProfileSeasonMatchWinner(match) === null)) return [];

  const seededPlayerIds = [...new Set(finalFourMatches.flatMap(match => [
    ...(match.team1?.playerIds || []),
    ...(match.team2?.playerIds || [])
  ]))];
  return seededPlayerIds.map((playerId, seedIndex) => {
    const stats = finalFourMatches.reduce((total, match) => {
      const team = getPlayerProfileSeasonMatchTeam(match, playerId);
      if (!team) return total;
      const [teamOneGames, teamTwoGames] = getProfileRegularGameTotals(
        getPlayerProfileSeasonMatchResult(match)
      );
      const gamesFor = team === 1 ? teamOneGames : teamTwoGames;
      const gamesAgainst = team === 1 ? teamTwoGames : teamOneGames;
      total.wins += getPlayerProfileSeasonMatchWinner(match) === team ? 1 : 0;
      total.gamesWon += gamesFor;
      total.gameDiff += gamesFor - gamesAgainst;
      return total;
    }, { wins: 0, gamesWon: 0, gameDiff: 0 });
    return { playerId, seed: leagueRanks?.get(playerId) || seedIndex + 1, ...stats };
  }).sort((left, right) =>
    right.wins - left.wins
    || right.gameDiff - left.gameDiff
    || right.gamesWon - left.gamesWon
    || left.seed - right.seed);
}

function getPlayerProfileFinalRoundOverview(seasonPayload, playerId) {
  const seasonMatches = seasonPayload?.matches || [];
  const playerMatches = seasonMatches.filter(match => {
    const stage = getMatchStage(match);
    return ['quarterfinal','semifinal', 'final-four'].includes(stage)
      && getPlayerProfileSeasonMatchTeam(match, playerId);
  });
  if (!playerMatches.length) return null;

  const hasFinalFour = playerMatches.some(match => getMatchStage(match) === 'final-four');
  const hasSemifinal = playerMatches.some(match => getMatchStage(match) === 'semifinal');
  const leagueRanks = typeof PADEL_DATA !== 'undefined'
    && PADEL_DATA && seasonPayload?.id === PADEL_DATA.id
    ? new Map(getRankedPlayers(PADEL_DATA.matches).map((player, index) => [player.id, index + 1]))
    : null;
  const ranking = hasFinalFour ? getPlayerProfileFinalFourRanking(seasonMatches, leagueRanks) : [];
  const placement = ranking.findIndex(entry => entry.playerId === playerId) + 1;
  const stats = playerMatches.reduce((total, match) => {
    const winner = getPlayerProfileSeasonMatchWinner(match);
    const result = getPlayerProfileSeasonMatchResult(match);
    if (winner === null || !result) return total;
    const stage = getMatchStage(match);
    const matchWeight = stage === 'final-four' ? 0.5 : 1;
    const team = getPlayerProfileSeasonMatchTeam(match, playerId);
    const [teamOneGames, teamTwoGames] = getProfileRegularGameTotals(result);
    const teamOneGameDiff = teamOneGames - teamTwoGames;
    total.matches += matchWeight;
    total.wins += winner === team ? matchWeight : 0;
    total.gameDiff += team === 2 ? -teamOneGameDiff : teamOneGameDiff;
    return total;
  }, { matches: 0, wins: 0, gameDiff: 0 });

  return {
    ...stats,
    label: placement > 0 ? String(placement) : hasFinalFour ? 'F4' : hasSemifinal ? 'HF' : 'VF',
    placement: placement || null,
    stage: hasFinalFour ? 'final-four' : hasSemifinal ? 'semifinal' : 'quarterfinal'
  };
}

function isPlayerProfileParticipationActive(participation, seasonPayload) {
  return Boolean(participation?.isActive && !seasonPayload?.completedAt);
}

async function enrichPlayerProfileSeasonPhases(profile) {
  const participations = profile?.participations || [];
  const playerId = profile?.identity?.id;
  if (!playerId || !participations.length) return profile;

  const payloads = await Promise.all(participations.map(participation =>
    getPlayerProfileSeasonPayload(participation.seasonId)));
  return {
    ...profile,
    participations: participations.map((participation, index) => ({
      ...participation,
      isActive: isPlayerProfileParticipationActive(participation, payloads[index]),
      finalRound: getPlayerProfileFinalRoundOverview(payloads[index], playerId)
    }))
  };
}

function getLocalPlayerProfile(playerId) {
  const player = (PADEL_DATA?.allPlayers || PADEL_DATA?.players || []).find(item => item.id === playerId)
    || (window.PADEL_PLAYERS || []).find(item => item.id === playerId);
  if (!player) return null;

  const profileSeasonEnabled = selectedSeason?.id !== '2026-test';
  const matches = profileSeasonEnabled
    ? (PADEL_DATA?.allMatches || PADEL_DATA?.matches || [])
      .filter(match => (match.sieger !== null || isCancelledMatch(match))
        && getProfilePlayerTeam(match, player.id, player.name))
      .map(match => {
        const team = getProfilePlayerTeam(match, player.id, player.name);
        const ownTeam = team === 1 ? match.team1.spieler : match.team2.spieler;
        const opponents = team === 1 ? match.team2.spieler : match.team1.spieler;
        const kind = getMatchStage(match) === 'final-four' ? 'final-four' : 'league';
        const isCancelled = isCancelledMatch(match);
        return {
          id: match.id,
          kind,
          matchWeight: isCancelled ? 0 : kind === 'final-four' ? 0.5 : 1,
          date: isCancelled ? null : toDateKey(match.datum),
          sortDate: isCancelled ? getMatchdayInfo(match.spieltag)?.startDate || null : toDateKey(match.datum),
          seasonId: selectedSeason.id,
          seasonLabel: PADEL_DATA.label || selectedSeason.label,
          resultDetails: isCancelled ? null : match.ergebnis,
          team,
          outcome: isCancelled ? 'unfinished' : match.sieger === team ? 'win' : 'loss',
          isComplete: !isCancelled,
          isCancelled,
          partnerNames: ownTeam.filter(name => name !== player.name),
          opponentNames: opponents
        };
      })
    : [];

  let gamesFor = 0;
  let gamesAgainst = 0;
  matches.forEach(profileMatch => {
    const match = (PADEL_DATA?.allMatches || PADEL_DATA?.matches || []).find(item => item.id === profileMatch.id);
    const [teamOneGames, teamTwoGames] = getProfileRegularGameTotals(match?.ergebnis);
    gamesFor += profileMatch.team === 1 ? teamOneGames : teamTwoGames;
    gamesAgainst += profileMatch.team === 1 ? teamTwoGames : teamOneGames;
  });

  const history = profileSeasonEnabled
    ? (player.history || []).filter(item => Number.isFinite(Number(item.elo)))
    : [];
  const eloSeries = history.map(item => ({
    date: toDateKey(item.date),
    label: item.label || item.partie || '',
    elo: Number(item.elo),
    seasonId: selectedSeason?.id,
    seasonLabel: PADEL_DATA?.label || selectedSeason?.label
  }));
  const eloValues = eloSeries.map(item => item.elo);
  const weightedMatchCount = matches.reduce((total, match) => total + Number(match.matchWeight || 0), 0);
  const weightedWinCount = matches.reduce((total, match) =>
    total + (match.outcome === 'win' ? Number(match.matchWeight || 0) : 0), 0);
  const weightedLossCount = matches.reduce((total, match) =>
    total + (match.outcome === 'loss' ? Number(match.matchWeight || 0) : 0), 0);
  const rankedPlayers = profileSeasonEnabled ? getRankedPlayers(PADEL_DATA.matches) : [];
  const rankedPlayer = rankedPlayers.find(item => item.id === player.id);
  const participation = rankedPlayer ? [{
    seasonId: selectedSeason.id,
    seasonLabel: PADEL_DATA.label || selectedSeason.label,
    isActive: Boolean((selectedSeason.active ?? selectedSeason.default) && !(PADEL_DATA?.completedAt || selectedSeason.completedAt)),
    rank: rankedPlayer.rank,
    matches: rankedPlayer.stats.partien,
    wins: rankedPlayer.stats.siege,
    losses: rankedPlayer.stats.partien - rankedPlayer.stats.siege,
    points: rankedPlayer.stats.punkte,
    gameDiff: rankedPlayer.stats.spielDiff
  }] : [];

  return {
    identity: {
      id: player.id,
      displayName: player.name,
      initials: player.initials,
      company: player.firma,
      profileEmoji: player.profileEmoji
    },
    summary: {
      currentElo: eloValues.length ? eloValues[eloValues.length - 1] : null,
      peakElo: eloValues.length ? Math.max(...eloValues) : null,
      matches: weightedMatchCount,
      wins: weightedWinCount,
      losses: weightedLossCount,
      gamesFor,
      gamesAgainst,
      gameDiff: gamesFor - gamesAgainst
    },
    eloSeries,
    participations: participation,
    achievements: [],
    matches: matches.sort((a, b) => String(b.sortDate || b.date || '').localeCompare(String(a.sortDate || a.date || ''))),
    source: 'local-fallback'
  };
}

function fetchPlayerProfile(playerId) {
  const cached = playerProfileCache.get(playerId);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;
  const entry = { expiresAt: Date.now() + PLAYER_PROFILE_CACHE_TTL };
  entry.promise = loadPlayerProfile(playerId)
    .then(data => {
      entry.data = data;
      return data;
    })
    .catch(error => {
      if (playerProfileCache.get(playerId) === entry) playerProfileCache.delete(playerId);
      throw error;
    });
  playerProfileCache.set(playerId, entry);
  return entry.promise;
}

function getCachedPlayerProfile(playerId) {
  const cached = playerProfileCache.get(playerId);
  if (!cached || cached.expiresAt <= Date.now()) return null;
  return cached.data || null;
}

async function loadPlayerProfile(playerId) {
  const client = getSupabaseClient();
  if (client) {
    const { data, error } = await client.rpc('get_player_profile', { p_player_id: playerId });
    if (!error && data) return enrichPlayerProfileSeasonPhases(data);
    if (error && !isMissingRpc(error, 'get_player_profile')) throw error;
  }

  return enrichPlayerProfileSeasonPhases(getLocalPlayerProfile(playerId));
}

function setPlayerProfileState(message, { error = false } = {}) {
  const state = document.getElementById('player-profile-state');
  const content = document.getElementById('player-profile-content');
  if (!state || !content) return;
  if (error) {
    state.textContent = message;
    state.removeAttribute('aria-label');
  } else {
    state.innerHTML = PLAYER_PROFILE_SKELETON_HTML;
    state.setAttribute('aria-label', message);
  }
  state.classList.toggle('error', error);
  state.hidden = false;
  content.hidden = true;
}

function configurePlayerProfileImage(image, placeholder, playerId, alt, profileEmoji) {
  if (!image || !placeholder) return;
  image.hidden = true;
  image.alt = alt;
  image.dataset.profileImagePlayerId = playerId;
  placeholder.textContent = ['👨', '👩'].includes(profileEmoji) ? profileEmoji : '👤';
  placeholder.hidden = false;
  image.onload = null;
  image.onerror = null;
  image.removeAttribute('src');
  const zoomButton = image.closest('button.player-profile-avatar');
  if (zoomButton) zoomButton.disabled = true;
  const path = window.PadelPlayerImages?.url(playerId) || '';
  if (!path) return;
  image.onload = () => {
    image.hidden = false;
    placeholder.hidden = true;
    if (zoomButton) zoomButton.disabled = false;
  };
  image.onerror = () => {
    image.hidden = true;
    placeholder.hidden = false;
    if (zoomButton) zoomButton.disabled = true;
  };
  image.src = path;
}

function formatProfileSignedValue(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return number > 0 ? `+${number}` : String(number);
}

function getPlayerProfileSignedValueClass(value) {
  const number = Number(value);
  if (number > 0) return 'positive';
  if (number < 0) return 'negative';
  return '';
}

function renderProfileMatchCount(value) {
  const formatted = formatProfileMatchCount(value);
  const match = formatted.match(/^(.*)(,5)$/);
  return match
    ? `${escapeHtml(match[1])}<span class="player-profile-stat-fraction">${escapeHtml(match[2])}</span>`
    : escapeHtml(formatted);
}

function formatProfileWinRate(wins, matches) {
  const winCount = Number(wins);
  const matchCount = Number(matches);
  if (!Number.isFinite(winCount) || !Number.isFinite(matchCount) || matchCount <= 0) return '—';
  return `${Math.round((winCount / matchCount) * 100)} %`;
}

function formatProfileGameDiffPerMatch(gameDiff, matches) {
  const difference = Number(gameDiff);
  const matchCount = Number(matches);
  if (!Number.isFinite(difference) || !Number.isFinite(matchCount) || matchCount <= 0) return '—';
  const average = difference / matchCount;
  const formatted = average.toLocaleString('de-DE', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  });
  return average > 0 ? `+${formatted}` : formatted;
}

// Pflichtspiele zählen je einen Sieg, jeder Trainingssatz einen halben; jede Niederlage beendet die Serie.
function getLongestPlayerProfileWinStreak(matches = []) {
  let longest = 0;
  let current = 0;
  const count = (outcome, weight) => {
    if (outcome === 'win') {
      current += weight;
      longest = Math.max(longest, current);
    } else if (outcome === 'loss') {
      current = 0;
    }
  };
  getPlayerProfileChronologicalMatches(matches).forEach(match => {
    if (match.isCancelled || match.isComplete === false) return;
    if (match.kind === 'training') {
      getPlayerProfileTrainingSetOutcomes(match).forEach(outcome => count(outcome, 0.5));
    } else {
      count(match.outcome, 1);
    }
  });
  return longest;
}

// Profilpartien kommen neueste zuerst, die Runden einer Trainingseinheit aber aufsteigend.
function getPlayerProfileChronologicalMatches(matches = []) {
  const reversed = [...matches].reverse();
  const ordered = [];
  for (let index = 0; index < reversed.length;) {
    const session = reversed[index].kind === 'training' ? reversed[index].trainingSessionId : null;
    let end = index + 1;
    if (session !== null && session !== undefined) {
      while (end < reversed.length && reversed[end].kind === 'training' && reversed[end].trainingSessionId === session) end += 1;
    }
    ordered.push(...reversed.slice(index, end)
      .sort((left, right) => Number(left.trainingRoundNumber || 0) - Number(right.trainingRoundNumber || 0)));
    index = end;
  }
  return ordered;
}

// Abgeschlossene reguläre Trainingssätze aus Sicht des Spielers; der Match-Tiebreak zählt wie im Profil nicht.
function getPlayerProfileTrainingSetOutcomes(match) {
  const regular = String(match.resultDetails || '').replace(/\([^)]*\)/g, '').split(/\s*[–-]\s*/)[0];
  return [...regular.matchAll(/(\d+)\s*:\s*(\d+)/g)]
    .map(score => [Number(score[1]), Number(score[2])])
    .filter(([left, right]) => (Math.max(left, right) === 6 && Math.min(left, right) <= 4)
      || (Math.max(left, right) === 7 && Math.min(left, right) >= 5))
    .map(([left, right]) => {
      const own = Number(match.team) === 2 ? right : left;
      const other = Number(match.team) === 2 ? left : right;
      return own > other ? 'win' : 'loss';
    });
}

function renderPlayerProfileWinStreak(matches = []) {
  const longest = getLongestPlayerProfileWinStreak(matches);
  if (longest <= 0) return '—';
  const whole = Math.floor(longest);
  const half = longest > whole ? ',5' : '';
  return `${whole}<span class="player-profile-stat-fraction">${half} ${longest === 1 ? 'Sieg' : 'Siege'}</span>`;
}

function getPlayerProfileAchievementHighlights(achievements = []) {
  const kindOrder = { winner: 0, final_four: 1, finalist: 1, custom: 2 };
  return [...achievements]
    .sort((left, right) =>
      (kindOrder[left.kind] ?? 3) - (kindOrder[right.kind] ?? 3)
      || String(right.achievedOn || '').localeCompare(String(left.achievedOn || ''))
    )
    .slice(0, PLAYER_PROFILE_ACHIEVEMENT_LIMIT);
}

function getSeasonVisualTheme(seasonId, seasons = getSeasonOptions()) {
  const normalizedId = normalizeSeasonId(seasonId);
  return seasons.find(season => normalizeSeasonId(season.id) === normalizedId)?.visualTheme || 'neutral';
}

function getThemeValue(variableName) {
  if (!themeValueCache.has(variableName)) {
    themeValueCache.set(variableName, getComputedStyle(document.documentElement).getPropertyValue(variableName).trim());
  }
  return themeValueCache.get(variableName);
}

function applyThemeToChartScale(scale) {
  scale.grid.color = getThemeValue('--border');
  scale.ticks.color = getThemeValue('--muted');
  scale.ticks.font.family = getThemeValue('--font-body');
  if (!scale.title?.display) return;
  scale.title.color = getThemeValue('--dim');
  scale.title.font.family = getThemeValue('--font-body');
}

// Diagramme übernehmen Branding-Werte beim Erstellen und folgen einem Wechsel daher nicht von selbst.
function refreshThemeDependentCharts() {
  themeValueCache.clear();
  const getLiveCharts = () => [chart, placementChart].filter(instance => instance?.ctx);
  getLiveCharts().forEach(instance => {
    ['x', 'y'].forEach(scaleId => applyThemeToChartScale(instance.options.scales[scaleId]));
  });
  if (chart?.ctx) {
    updateEloChartFocus();
    renderFilter();
  }
  if (placementChart?.ctx) updatePlacementChartFocus();
  // Die Schrift eines neuen Brandings lädt erst beim Zeichnen; danach stimmen auch die Achsenbeschriftungen.
  document.fonts?.ready.then(() => getLiveCharts().forEach(instance => instance.update('none')));

  if (!playerProfileData || !document.getElementById('player-profile-dialog')?.open) return;
  renderPlayerProfileParticipations(playerProfileData.participations || [], playerProfileData.matches || []);
  renderPlayerProfileEloChart(playerProfileData.eloSeries || [], playerProfileData.matches || []);
}

function getDefaultProfileSeasonColor() {
  return getThemeValue(PROFILE_SEASON_COLOR_VARIABLES.neutral);
}

function getPlayerProfileSeasonColor(seasonId, seasons = getSeasonOptions()) {
  const variableName = PROFILE_SEASON_COLOR_VARIABLES[getSeasonVisualTheme(seasonId, seasons)];
  return variableName ? getThemeValue(variableName) : getDefaultProfileSeasonColor();
}

function getPlayerProfileAchievementContext(achievement, seasons = getSeasonOptions()) {
  return getSeasonVisualTheme(achievement?.seasonId, seasons) === 'cup' ? 'cup' : 'league';
}

function renderPlayerProfileAchievements(achievements = []) {
  const target = document.getElementById('player-profile-achievements');
  if (!target) return;
  const highlights = getPlayerProfileAchievementHighlights(achievements);
  target.hidden = highlights.length === 0;
  target.innerHTML = highlights.map(achievement => {
    const kind = achievement.kind === 'winner'
      ? 'winner'
      : achievement.kind === 'final_four'
        ? 'final-four'
        : achievement.kind === 'finalist' ? 'finalist' : 'custom';
    const title = kind === 'winner'
      ? 'Champion'
      : kind === 'final-four' ? 'Final 4'
        : kind === 'finalist' ? 'Finale' : achievement.title;
    const context = getPlayerProfileAchievementContext(achievement);
    return `
    <div class="player-profile-achievement player-profile-achievement-${kind} player-profile-achievement-${context}">
      <svg class="player-profile-achievement-laurel" aria-hidden="true" focusable="false">
        <use href="#achievement-laurel-left"></use>
      </svg>
      <div class="player-profile-achievement-copy">
        <div class="player-profile-achievement-title">${escapeHtml(title)}</div>
        ${achievement.subtitle ? `<div class="player-profile-achievement-subtitle">${escapeHtml(String(achievement.subtitle).replaceAll('Padel-Liga', 'PadelLiga'))}</div>` : ''}
      </div>
      <svg class="player-profile-achievement-laurel" aria-hidden="true" focusable="false">
        <use href="#achievement-laurel-right"></use>
      </svg>
    </div>
  `;
  }).join('');
}

function renderPlayerProfileStats(summary = {}, matches = []) {
  const target = document.getElementById('player-profile-stats');
  if (!target) return;
  const gameDiffPerMatch = Number(summary.matches) > 0
    ? Number(summary.gameDiff) / Number(summary.matches)
    : null;
  const stats = [
    [summary.currentElo ?? '—', `Elo · Peak ${summary.peakElo ?? '—'}`],
    [formatProfileWinRate(summary.wins, summary.matches), 'Siegquote'],
    [renderProfileMatchCount(summary.matches), 'Partien', '', true],
    [`${renderProfileMatchCount(summary.wins)}:${renderProfileMatchCount(summary.losses)}`, 'Partien G:V', '', true],
    [`${summary.gamesFor ?? 0}:${summary.gamesAgainst ?? 0}`, 'Spiele G:V'],
    [`${escapeHtml(formatProfileSignedValue(summary.gameDiff))}<span class="player-profile-stat-fraction player-profile-stat-symbol"> Ω</span>`, 'Spieldifferenz', getPlayerProfileSignedValueClass(summary.gameDiff), true],
    [`${escapeHtml(formatProfileGameDiffPerMatch(summary.gameDiff, summary.matches))}<span class="player-profile-stat-fraction player-profile-stat-symbol"> Ø</span>`, 'Spieldifferenz', getPlayerProfileSignedValueClass(gameDiffPerMatch), true],
    [renderPlayerProfileWinStreak(matches), 'Längste Serie', '', true]
  ];
  target.innerHTML = stats.map(([value, label, valueClass = '', valueIsHtml = false]) => `
    <div class="player-profile-stat">
      <div class="player-profile-stat-value ${valueClass}">${valueIsHtml ? value : escapeHtml(value)}</div>
      <div class="hint stat-meta-line">${escapeHtml(label)}</div>
    </div>
  `).join('');
}

function getPlayerProfileEloTicks(min, max) {
  const step = [50, 100, 200, 250, 500].find(candidate => (max - min) / candidate <= 8) || 1000;
  const ticks = [];
  for (let value = Math.ceil(min / step) * step; value <= max; value += step) ticks.push(value);
  return ticks;
}

function getPlayerProfileDateTickIndexes(count, limit) {
  if (count <= 0) return [];
  const maxTicks = Math.max(2, limit);
  let step = 1;
  // Thin the grid evenly: every point, then every second, fourth, etc.
  while (Math.ceil(count / step) > maxTicks) step *= 2;
  return Array.from({ length: Math.ceil(count / step) }, (_, index) => index * step);
}

function getPlayerProfileControlPoints(points, tension = 0.2) {
  return points.map((point, index) => {
    const previous = points[index - 1] || point;
    const next = points[index + 1] || point;
    const previousDistance = Math.hypot(point.x - previous.x, point.y - previous.y);
    const nextDistance = Math.hypot(next.x - point.x, next.y - point.y);
    const totalDistance = previousDistance + nextDistance || 1;
    const previousFactor = tension * previousDistance / totalDistance;
    const nextFactor = tension * nextDistance / totalDistance;
    return {
      previous: { x: point.x - previousFactor * (next.x - previous.x), y: point.y - previousFactor * (next.y - previous.y) },
      next: { x: point.x + nextFactor * (next.x - previous.x), y: point.y + nextFactor * (next.y - previous.y) }
    };
  });
}

function renderPlayerProfileEloSegments(points, colors) {
  const controls = getPlayerProfileControlPoints(points);
  const gradients = [];
  const paths = points.slice(1).map((end, index) => {
    const start = points[index];
    const startColor = colors[index] || getDefaultProfileSeasonColor();
    const endColor = colors[index + 1] || startColor;
    let stroke = startColor;
    if (startColor !== endColor && start.x !== end.x) {
      const gradientId = `player-profile-elo-gradient-${index}`;
      gradients.push(`<linearGradient id="${gradientId}" gradientUnits="userSpaceOnUse" x1="${start.x}" y1="0" x2="${end.x}" y2="0"><stop offset="0" stop-color="${startColor}"/><stop offset="1" stop-color="${endColor}"/></linearGradient>`);
      stroke = `url(#${gradientId})`;
    }
    const { next } = controls[index];
    const { previous } = controls[index + 1];
    return `<path class="player-profile-elo-line" stroke="${stroke}" d="M${start.x},${start.y} C${next.x},${next.y} ${previous.x},${previous.y} ${end.x},${end.y}"/>`;
  });
  return { defs: gradients.join(''), paths: paths.join('') };
}

function formatChartTooltipTitle(title) {
  // Keep the time with its date rather than wrapping it onto a separate line.
  return escapeHtml(title).replace(/\s+(?=\d{1,2}:\d{2}\b)/g, '&nbsp;');
}

function showPlayerProfileEloTooltip(svg, point) {
  const chartHost = { canvas: svg };
  const tooltipEl = getOrCreateChartTooltip(chartHost, 'player-profile-chart-tooltip');
  const title = point.isInitial ? 'Start-Elo' : [point.label, point.matchLabel].filter(Boolean).join(' · ');
  tooltipEl.innerHTML = `
    ${title ? `<div class="elo-tooltip-title">${formatChartTooltipTitle(title)}</div>` : ''}
    ${renderEloStyleTooltipItem({
      elo: point.elo,
      oldElo: point.isInitial ? null : point.oldElo,
      delta: point.isInitial ? '' : formatEloDelta(point.delta),
      deltaClass: getDeltaClass(point.delta),
      matchContext: point.match ? {
        result: formatResultForPlayer(point.match.resultDetails, Number(point.match.team) !== 2),
        partner: (point.match.partnerNames || []).join(' & ') || '—',
        opponents: (point.match.opponentNames || []).join(' & ') || '—'
      } : null
    })}
  `;
  positionPlayerProfileEloTooltip(svg, point, tooltipEl);
}

function hidePlayerProfileEloTooltip(svg) {
  const tooltipEl = svg?.parentNode?.querySelector('.chart-custom-tooltip.player-profile-chart-tooltip');
  if (tooltipEl) tooltipEl.style.opacity = 0;
}

function positionPlayerProfileEloTooltip(svg, point, tooltipEl) {
  const parent = svg.parentNode;
  const padding = 12;
  const gap = 12;
  const width = parent.clientWidth;
  const height = parent.clientHeight;
  // Keep the tooltip inside the chart, including when its panel clips overflow.
  tooltipEl.style.minWidth = `${Math.min(210, Math.max(0, width - padding * 2))}px`;
  tooltipEl.style.transform = 'none';
  const tooltipWidth = tooltipEl.offsetWidth;
  const tooltipHeight = tooltipEl.offsetHeight;
  const isMobile = isMobileViewport();
  const preferredLeft = isMobile ? (width - tooltipWidth) / 2
    : point.x + gap + tooltipWidth <= width - padding
      ? point.x + gap : point.x - gap - tooltipWidth;
  const preferredTop = isMobile ? point.y + gap : point.y - tooltipHeight / 2;
  tooltipEl.style.left = `${Math.max(padding, Math.min(preferredLeft, width - tooltipWidth - padding))}px`;
  tooltipEl.style.top = `${Math.max(padding, Math.min(preferredTop, height - tooltipHeight - padding))}px`;
  tooltipEl.style.opacity = 1;
}

function drawPlayerProfileEloChart(svg, { labels, values, colors, events = [], matchLabels = [], matches = [] }) {
  const width = svg.parentNode?.clientWidth || 0;
  const height = svg.parentNode?.clientHeight || 0;
  if (!width || !height) return [];

  const plot = { left: 44, right: width - 30, top: 10, bottom: height - 28 };
  const minElo = Math.max(0, Math.floor((Math.min(...values) - 60) / 50) * 50);
  const maxElo = Math.ceil((Math.max(...values) + 60) / 50) * 50;
  const x = index => values.length === 1
    ? (plot.left + plot.right) / 2
    : plot.left + index * (plot.right - plot.left) / (values.length - 1);
  const y = value => plot.top + (maxElo - value) * (plot.bottom - plot.top) / (maxElo - minElo);
  const points = values.map((elo, index) => ({
    x: Math.round(x(index) * 10) / 10,
    y: Math.round(y(elo) * 10) / 10,
    elo,
    label: labels[index],
    isInitial: events[index]?.eventType === 'initial' || (index === 0 && !events[index]?.matchId),
    oldElo: events[index]?.oldElo ?? (index > 0 ? values[index - 1] : null),
    delta: events[index]?.delta ?? (index > 0 ? elo - values[index - 1] : null),
    matchLabel: matchLabels[index],
    match: matches[index]
  }));

  const yGrid = getPlayerProfileEloTicks(minElo, maxElo).map(value => `
    <line class="player-profile-elo-grid" x1="${plot.left}" x2="${plot.right}" y1="${y(value)}" y2="${y(value)}"/>
    <text class="player-profile-elo-axis-label" x="${plot.left - 8}" y="${y(value)}" text-anchor="end" dominant-baseline="middle">${value}</text>
  `).join('');
  const xGrid = getPlayerProfileDateTickIndexes(values.length, Math.floor((plot.right - plot.left) / 48) + 1).map(index => `
    <line class="player-profile-elo-grid" x1="${points[index].x}" x2="${points[index].x}" y1="${plot.top}" y2="${plot.bottom}"/>
    <text class="player-profile-elo-axis-label" x="${points[index].x}" y="${plot.bottom + 18}" text-anchor="middle">${escapeHtml(labels[index].replace(/\.\d{2,4}$/, '.'))}</text>
  `).join('');
  const segments = renderPlayerProfileEloSegments(points, colors);
  const dots = points.map((point, index) => `
    <g class="player-profile-elo-point" data-elo-index="${index}">
      <circle class="player-profile-elo-hit" cx="${point.x}" cy="${point.y}" r="10"/>
      <circle class="player-profile-elo-dot" cx="${point.x}" cy="${point.y}" r="4" fill="${colors[index]}"/>
    </g>
  `).join('');

  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.innerHTML = `<defs>${segments.defs}</defs>${yGrid}${xGrid}${segments.paths}${dots}`;
  return points;
}

function renderPlayerProfileEloChart(eloSeries = [], matches = []) {
  const svg = document.getElementById('player-profile-elo-chart');
  const range = document.getElementById('player-profile-elo-range');
  const legend = document.getElementById('player-profile-chart-legend');
  playerProfileChart?.destroy();
  playerProfileChart = null;
  if (!svg || !range || !legend) return;

  const series = eloSeries
    .filter(item => ['initial', 'match', undefined].includes(item.eventType) && Number.isFinite(Number(item.elo)))
    .sort((a, b) => String(a.matchAt || a.date || '').localeCompare(String(b.matchAt || b.date || '')));
  if (!series.length) {
    range.textContent = 'Keine Elo-Daten';
    legend.innerHTML = '';
    return;
  }

  const seasons = [...new Map(series.map(item => [item.seasonId, item.seasonLabel || item.seasonId])).entries()];
  const labels = series.map(item => formatProfileDate(item.matchAt || item.date));
  const values = series.map(item => Number(item.elo));
  range.textContent = `${values[0]} → ${values[values.length - 1]}`;
  legend.innerHTML = seasons.map(([seasonId, seasonLabel]) => `
    <span style="--profile-season-color:${getPlayerProfileSeasonColor(seasonId)}"><i></i>${escapeHtml(seasonLabel || seasonId)}</span>
  `).join('');

  const seasonColors = new Map(seasons.map(([seasonId]) => [seasonId, getPlayerProfileSeasonColor(seasonId)]));
  const matchesById = new Map(matches.map(match => [match.id, match]));
  const chartData = {
    events: series,
    matchLabels: series.map(item => item.eventType === 'initial' ? '' : item.label || ''),
    matches: series.map(item => item.matchId ? matchesById.get(item.matchId) : null),
    labels,
    values,
    colors: series.map(item => seasonColors.get(item.seasonId) || getDefaultProfileSeasonColor())
  };
  let points = [];
  const draw = () => {
    hidePlayerProfileEloTooltip(svg);
    points = drawPlayerProfileEloChart(svg, chartData);
  };
  const showPoint = event => {
    const point = points[Number(event.target.closest?.('[data-elo-index]')?.dataset.eloIndex)];
    if (point) showPlayerProfileEloTooltip(svg, point);
    else hidePlayerProfileEloTooltip(svg);
  };
  const hidePoint = () => hidePlayerProfileEloTooltip(svg);
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null;

  svg.setAttribute('aria-label', `Elo-Verlauf von ${values[0]} auf ${values[values.length - 1]}`);
  svg.addEventListener('pointerover', showPoint);
  svg.addEventListener('pointerdown', showPoint);
  svg.addEventListener('pointerleave', hidePoint);
  resizeObserver?.observe(svg.parentNode);
  draw();
  playerProfileChart = {
    resize: draw,
    destroy() {
      resizeObserver?.disconnect();
      svg.removeEventListener('pointerover', showPoint);
      svg.removeEventListener('pointerdown', showPoint);
      svg.removeEventListener('pointerleave', hidePoint);
      hidePlayerProfileEloTooltip(svg);
      svg.replaceChildren();
    }
  };
}

function orderPlayerProfileParticipations(participations = [], seasons = getSeasonOptions()) {
  const startDates = new Map(seasons.map(season => [season.id, season.startDate || '']));
  return [...participations].sort((left, right) => {
    const leftStartDate = String(left.startDate || left.startsOn || startDates.get(normalizeSeasonId(left.seasonId)) || '');
    const rightStartDate = String(right.startDate || right.startsOn || startDates.get(normalizeSeasonId(right.seasonId)) || '');
    const dateOrder = rightStartDate.localeCompare(leftStartDate);
    return dateOrder || String(right.seasonId || '').localeCompare(String(left.seasonId || ''));
  });
}

function getPlayerProfileTrainingParticipation(matches = []) {
  return matches
    .filter(match => match.kind === 'training')
    .reduce((stats, match) => {
      const matchWeight = Number(match.matchWeight);
      const safeMatchWeight = Number.isFinite(matchWeight) && matchWeight > 0 ? matchWeight : 0;
      const winWeight = Number(match.winWeight);
      const regularResult = String(match.resultDetails || '')
        .split(/\s*[–-]\s*/, 1)[0]
        .replace(/\([^)]*\)/g, '');
      const teamOneGameDiff = [...regularResult.matchAll(/(\d+)\s*:\s*(\d+)/g)]
        .map(score => [Number(score[1]), Number(score[2])])
        .filter(([teamOne, teamTwo]) =>
          window.PadelScoreInput.classifyRegularSet(teamOne, teamTwo).state === 'complete')
        .reduce((difference, [teamOne, teamTwo]) => difference + teamOne - teamTwo, 0);

      stats.matches += safeMatchWeight;
      stats.wins += Number.isFinite(winWeight)
        ? winWeight
        : match.outcome === 'win' ? safeMatchWeight : 0;
      stats.gameDiff += Number(match.team) === 2 ? -teamOneGameDiff : teamOneGameDiff;
      return stats;
    }, { matches: 0, wins: 0, gameDiff: 0 });
}

function renderPlayerProfileParticipationStats(participation, middleLabel, middleValue) {
  const matches = escapeHtml(formatProfileMatchCount(participation.matches));
  const middle = escapeHtml(formatProfileMatchCount(middleValue));
  return `Ptn: ${matches} · ${middleLabel}: ${middle} · Diff: ${formatProfileSignedValue(participation.gameDiff)}`;
}

function configurePlayerProfileResponsiveGrid(target, itemCount) {
  if (!target) return;
  const count = Math.max(0, Number(itemCount) || 0);
  target.classList.add('player-profile-responsive-grid');
  target.classList.toggle('has-multiple-items', count > 1);
  target.classList.toggle('prefers-three-columns', count === 3 || count >= 5);
  target.dataset.gridItemCount = String(count);
}

function renderPlayerProfileParticipations(participations = [], matches = []) {
  const target = document.getElementById('player-profile-participations');
  if (!target) return;
  const orderedParticipations = orderPlayerProfileParticipations(participations);
  const seasonRows = orderedParticipations.map(participation => {
    const leagueRank = participation.rank ? `${participation.rank}.` : '—';
    const leagueRankClass = `r${Math.min(Number(participation.rank) || 4, 4)}`;
    const finalRound = participation.finalRound;
    const finalRoundLabel = finalRound?.placement ? `${finalRound.label}.` : finalRound?.label;
    return `
    <div class="player-profile-participation player-profile-season-participation" style="--profile-season-color:${getPlayerProfileSeasonColor(participation.seasonId)}">
      <div class="player-profile-participation-name">
        <span class="player-profile-participation-marker"><i></i></span>
        ${escapeHtml(participation.seasonLabel)}
        ${participation.isActive ? '<em class="player-profile-participation-status">Laufend</em>' : ''}
      </div>
      <div class="player-profile-participation-phases">
        ${finalRound ? `
          <section class="player-profile-participation-phase">
            <div class="player-profile-participation-phase-content">
              <div class="player-profile-participation-phase-heading">Finalrunde</div>
              <div class="hint stat-meta-line">${renderPlayerProfileParticipationStats(finalRound, 'Siege', finalRound.wins)}</div>
            </div>
            <strong class="player-profile-participation-phase-result ${finalRound.placement ? `player-profile-participation-placement r${Math.min(finalRound.placement, 4)}` : ''}">${escapeHtml(finalRoundLabel)}</strong>
          </section>
        ` : ''}
        <section class="player-profile-participation-phase">
          <div class="player-profile-participation-phase-content">
            <div class="player-profile-participation-phase-heading">Ligaphase</div>
            <div class="hint stat-meta-line">
              ${renderPlayerProfileParticipationStats(participation, 'Pkt', participation.points)}
            </div>
          </div>
          <strong class="player-profile-participation-phase-result player-profile-participation-placement ${leagueRankClass}">${leagueRank}</strong>
        </section>
      </div>
    </div>
  `;
  }).join('');
  const training = getPlayerProfileTrainingParticipation(matches);
  const trainingRow = training.matches > 0 ? `
    <div class="player-profile-participation player-profile-training-participation">
      <div class="player-profile-participation-name">
        <span class="player-profile-participation-marker"><i></i></span>
        Trainings
      </div>
      <div class="hint stat-meta-line">${renderPlayerProfileParticipationStats(training, 'Siege', training.wins)}</div>
    </div>` : '';
  target.innerHTML = seasonRows + trainingRow;
  configurePlayerProfileResponsiveGrid(
    target,
    orderedParticipations.length + (training.matches > 0 ? 1 : 0)
  );
}

function getPlayerProfileRelationshipLeaders(matches = []) {
  const partners = new Map();
  const opponents = new Map();

  const recordResult = (records, name, match) => {
    if (!name || / · Gast(?: \d+)?$/u.test(String(name))) return;
    const rawMatchWeight = Number(match.matchWeight ?? 1);
    const matchWeight = Number.isFinite(rawMatchWeight) && rawMatchWeight >= 0 ? rawMatchWeight : 1;
    if (matchWeight === 0) return;
    const fallbackWinWeight = match.outcome === 'win' ? matchWeight : 0;
    const fallbackLossWeight = match.outcome === 'loss' ? matchWeight : 0;
    const winWeight = Number.isFinite(Number(match.winWeight)) ? Number(match.winWeight) : fallbackWinWeight;
    const lossWeight = Number.isFinite(Number(match.lossWeight)) ? Number(match.lossWeight) : fallbackLossWeight;
    const drawWeight = Math.max(0, matchWeight - winWeight - lossWeight);
    const record = records.get(name) || { name, matches: 0, wins: 0, losses: 0, draws: 0 };
    record.matches += matchWeight;
    record.wins += winWeight;
    record.losses += lossWeight;
    record.draws += drawWeight;
    records.set(name, record);
  };

  matches.forEach(match => {
    [...new Set(match.partnerNames || [])]
      .forEach(name => recordResult(partners, name, match));
    [...new Set(match.opponentNames || [])]
      .forEach(name => recordResult(opponents, name, match));
  });

  const eligible = (records, minimumMatches = 3) => [...records.values()]
    .filter(record => record.matches >= minimumMatches)
    .map(record => ({ ...record, winRate: record.wins / record.matches }));
  const bestFirst = (left, right) =>
    right.winRate - left.winRate ||
    right.matches - left.matches ||
    right.wins - left.wins ||
    left.name.localeCompare(right.name, 'de');
  const worstFirst = (left, right) =>
    left.winRate - right.winRate ||
    right.matches - left.matches ||
    right.losses - left.losses ||
    left.name.localeCompare(right.name, 'de');
  const eligiblePartners = eligible(partners).sort(bestFirst);
  const eligibleOpponents = eligible(opponents);
  const tiedLeaders = (records, qualifies, compare) => {
    const qualified = records.filter(qualifies).sort(compare);
    if (!qualified.length) return [];
    const leadingWinRate = qualified[0].winRate;
    return qualified.filter(record => record.winRate === leadingWinRate);
  };

  return {
    favoritePartners: tiedLeaders(eligiblePartners, record => record.winRate > 0.5, bestFirst),
    fearedPartners: tiedLeaders(eligiblePartners, record => record.winRate < 0.5, worstFirst),
    favoriteOpponents: tiedLeaders(eligibleOpponents, record => record.winRate > 0.5, bestFirst),
    fearedOpponents: tiedLeaders(eligibleOpponents, record => record.winRate < 0.5, worstFirst)
  };
}

function renderPlayerProfileRelationships(matches = []) {
  const target = document.getElementById('player-profile-relationships');
  const heading = document.getElementById('player-profile-relationships-heading');
  if (!target) return;
  const leaders = getPlayerProfileRelationshipLeaders(matches);
  const relationships = [
    ['Erfolgspartner', leaders.favoritePartners, 'pos', ['Ab 3 gemeinsamen Partien: höchste Siegquote als Team über 50 %.', 'Trainings werden mitgezählt.']],
    ['Angstpartner', leaders.fearedPartners, 'neg', ['Ab 3 gemeinsamen Partien: niedrigste Siegquote als Team unter 50 %.', 'Trainings werden mitgezählt.']],
    ['Lieblingsgegner', leaders.favoriteOpponents, 'pos', ['Ab 3 Partien gegeneinander: höchste Siegquote über 50 %.', 'Trainings werden mitgezählt.']],
    ['Angstgegner', leaders.fearedOpponents, 'neg', ['Ab 3 Partien gegeneinander: niedrigste Siegquote unter 50 %.', 'Trainings werden mitgezählt.']]
  ].filter(([, records]) => records.length);

  if (heading) heading.hidden = relationships.length > 0;
  target.classList.toggle('has-results', relationships.length > 0);
  if (!relationships.length) {
    target.innerHTML = '<div class="hint">Noch keine Wertung – sie zählt ab 3 gemeinsamen Partien mit einer Quote über oder unter 50 %. Dabei zählen Trainings mit.</div>';
    return;
  }

  const formatRecord = record => {
    const parts = [
      `${formatProfileMatchCount(record.matches)} Partien`,
      `${formatProfileMatchCount(record.wins)} ${record.wins === 1 ? 'Sieg' : 'Siege'}`,
      `${formatProfileMatchCount(record.losses)} ${record.losses === 1 ? 'Niederlage' : 'Niederlagen'}`
    ];
    if (record.draws) parts.push(`${formatProfileMatchCount(record.draws)} Unentschieden`);
    return parts.join(' · ');
  };

  target.innerHTML = `<div class="stat-shift-groups">
    ${relationships.map(([label, records, valueClass, helpText], index) => {
      const tooltipId = `player-profile-relationship-help-${index}`;
      return `<div class="stat-shift-group">
      <h3><span class="th-help-wrap">${escapeHtml(label)}
        <span class="help-icon" tabindex="0" role="button" aria-label="${escapeHtml(label)} erklären" aria-describedby="${tooltipId}" aria-expanded="false" data-help-tooltip-anchor>?</span>
        <span class="help-tooltip" id="${tooltipId}" role="tooltip">${helpText.map(text => `<span class="help-block">${escapeHtml(text)}</span>`).join('')}</span>
      </span></h3>
      <div class="stat-shift-list">
        ${records.map(record => `<div class="stat-shift-item">
          <div class="stat-shift-head">
            <span class="stat-shift-name">${renderPlayerProfileNameLink(record.name)}</span>
            <span class="stat-shift-value ${valueClass}">${Math.round(record.winRate * 100)} %</span>
          </div>
          <div class="hint stat-meta-line">${escapeHtml(formatRecord(record))}</div>
        </div>`).join('')}
      </div>
    </div>`;
    }).join('')}
  </div>`;
  configurePlayerProfileResponsiveGrid(target.querySelector('.stat-shift-groups'), relationships.length);
}

function getPlayerProfileCompareOptions(profile) {
  const ownName = profile?.identity?.displayName;
  const playersByName = new Map((window.PADEL_PLAYERS || []).map(player => [player.name, player]));
  const counts = new Map();
  (profile?.matches || []).forEach(match => {
    const weight = getPlayerProfileMatchWeight(match);
    if (!weight) return;
    new Set([...(match.partnerNames || []), ...(match.opponentNames || [])]).forEach(name => {
      const player = playersByName.get(name);
      if (!player || name === ownName) return;
      counts.set(player.id, (counts.get(player.id) || 0) + weight);
    });
  });
  return [...counts].map(([id, matches]) => ({
    id,
    name: (window.PADEL_PLAYERS || []).find(player => player.id === id).name,
    matches
  })).sort((left, right) => right.matches - left.matches || left.name.localeCompare(right.name, 'de'));
}

function renderPlayerProfileCompareResult() {
  const target = document.getElementById('player-profile-compare-result');
  if (!target) return;
  const profile = playerProfileData;
  const otherId = playerProfileCompareId;
  const other = (window.PADEL_PLAYERS || []).find(player => player.id === otherId);
  if (!profile || !other) {
    target.innerHTML = '';
    return;
  }
  const playersByName = new Map((window.PADEL_PLAYERS || []).map(player => [player.name, player]));
  const togetherMatches = (profile.matches || []).filter(match =>
    getPlayerProfileMatchWeight(match) && (match.partnerNames || []).includes(other.name)
  );
  const opponentIds = togetherMatches.flatMap(match =>
    (match.opponentNames || []).map(name => playersByName.get(name)?.id).filter(Boolean)
  );
  const comparePlayerIds = [...new Set([otherId, ...opponentIds])].filter(playerId => playerId !== profile.identity?.id);
  const missingPlayerIds = comparePlayerIds.filter(playerId => {
    if (playerProfileCompareProfiles.has(playerId)) return false;
    // Bereits geladene Profile werden synchron übernommen, damit kein Skeleton aufblitzt.
    const cachedProfile = getCachedPlayerProfile(playerId);
    if (cachedProfile) {
      playerProfileCompareProfiles.set(playerId, cachedProfile);
      return false;
    }
    playerProfileCompareProfiles.set(playerId, undefined);
    return true;
  });
  if (missingPlayerIds.length) {
    loadPlayerProfileCompareElo(missingPlayerIds)
      .then(loaded => loaded.forEach((entry, playerId) => playerProfileCompareProfiles.set(playerId, entry)))
      .catch(error => {
        missingPlayerIds.forEach(playerId => playerProfileCompareProfiles.set(playerId, null));
        console.error(error);
      })
      .finally(() => {
        if (playerProfileData === profile && playerProfileCompareId === otherId) renderPlayerProfileCompareResult();
      });
  }
  // Die Blockbezeichnung klappt die zugehörigen Partien unter der Tabelle auf.
  const renderTitle = (list, title, matches) => {
    if (!matches.length) return `<span class="player-profile-compare-label">${escapeHtml(title)}</span>`;
    const open = playerProfileCompareOpenLists.has(list);
    return `<button type="button" class="player-profile-compare-label player-profile-compare-list-toggle${open ? ' is-open' : ''}" data-profile-compare-list="${list}" aria-expanded="${open}" aria-controls="player-profile-compare-list-${list}" aria-label="${escapeHtml(`${title}: Partien ${open ? 'ausblenden' : 'anzeigen'}`)}">${escapeHtml(title)}<span class="player-profile-compare-chevron" aria-hidden="true"></span></button>`;
  };
  // Siege stehen vor Niederlagen, innerhalb davon bleibt die Profilreihenfolge (neueste zuerst).
  // Trainingsrunden werden je Ausgang gruppiert, damit ein Termin mit Sieg und Niederlage in beiden Teilen erscheint.
  const renderListGroups = matches => [
    matches.filter(match => match.outcome === 'win'),
    matches.filter(match => match.outcome !== 'win')
  ].map(part => renderPlayerProfileMatchGroups(groupPlayerProfileMatches(part))).join('');
  const renderList = (list, matches) => matches.length
    ? `<div class="player-profile-match-list player-profile-compare-matches" id="player-profile-compare-list-${list}"${playerProfileCompareOpenLists.has(list) ? '' : ' hidden'}>${playerProfileCompareOpenLists.has(list) ? renderListGroups(matches) : ''}</div>`
    : '';
  target.innerHTML = renderPlayerProfileComparisonTables({
    profile, other, profiles: playerProfileCompareProfiles, togetherMatches, comparePlayerIds, playersByName, renderTitle, renderList
  });
}

function renderPlayerProfileCompare(profile) {
  const target = document.getElementById('player-profile-compare');
  if (!target) return;
  const options = getPlayerProfileCompareOptions(profile);
  // Ohne gültige Wahl ist sofort der Spieler mit den meisten gemeinsamen Partien gewählt, damit der Bereich nicht nachträglich aufklappt.
  const selected = options.find(option => option.id === playerProfileCompareId) || options[0] || null;
  playerProfileCompareId = selected?.id || null;
  if (!options.length) {
    target.innerHTML = '<h3>Vergleich</h3><div class="hint">Noch keine gemeinsamen Partien mit anderen Spielern.</div>';
    return;
  }
  const label = selected?.name || 'Spieler wählen';
  target.innerHTML = `<h3>Vergleich</h3>
    <div class="training-picker" data-profile-compare-picker>
      <div class="training-picker-search-control">
        <button class="secondary-button secondary-button--dropdown training-picker-toggle" type="button" data-profile-compare-toggle aria-label="${escapeHtml(label)}" aria-haspopup="listbox" aria-expanded="false" aria-controls="player-profile-compare-menu">
          <span class="training-picker-display"><span class="training-picker-display-line">${escapeHtml(label)}</span></span>
        </button>
        <input class="training-picker-search-input" type="search" data-profile-compare-search role="combobox" aria-label="Vergleichsspieler suchen" aria-controls="player-profile-compare-menu" aria-expanded="false" autocomplete="off" spellcheck="false" placeholder="Spieler suchen …" disabled>
      </div>
      <div class="picker-menu training-picker-menu" id="player-profile-compare-menu" role="listbox" aria-label="Vergleichsspieler auswählen">
        ${options.map(option => `<button
          class="picker-option training-picker-option${option.id === selected?.id ? ' active' : ''}"
          type="button"
          role="option"
          aria-label="${escapeHtml(option.name)}"
          aria-selected="${option.id === selected?.id}"
          data-profile-compare-value="${escapeHtml(option.id)}"
          data-profile-compare-search-text="${escapeHtml(option.name)}"
        ><span class="training-picker-option-label"><span class="training-picker-display-line">${escapeHtml(option.name)}</span></span><span>${escapeHtml(`${formatProfileMatchCount(option.matches)} ${option.matches === 1 ? 'Partie' : 'Partien'}`)}</span></button>`).join('')}
        <div class="picker-search-empty" data-profile-compare-search-empty hidden>Kein Spieler gefunden.</div>
      </div>
    </div>
    <div class="player-profile-compare-result" id="player-profile-compare-result"></div>`;
  renderPlayerProfileCompareResult();
}

function filterPlayerProfileCompareOptions(query = '') {
  const picker = document.querySelector('[data-profile-compare-picker]');
  if (!picker) return;
  const normalizedQuery = normalizePlayerSearch(query);
  let visibleOptions = 0;
  picker.querySelectorAll('[data-profile-compare-value]').forEach(option => {
    const matches = !normalizedQuery
      || normalizePlayerSearch(option.dataset.profileCompareSearchText).includes(normalizedQuery);
    option.hidden = !matches;
    if (matches) visibleOptions += 1;
  });
  const emptyState = picker.querySelector('[data-profile-compare-search-empty]');
  if (emptyState) emptyState.hidden = visibleOptions > 0;
}

// Die Liste öffnet nach oben, wenn sie unten aus dem sichtbaren Profilbereich ragen würde.
function updatePlayerProfileComparePickerDirection(picker) {
  picker.classList.remove('opens-up');
  const menu = picker.querySelector('.picker-menu');
  if (!menu) return;
  let top = 0;
  let bottom = window.innerHeight;
  for (let element = picker.parentElement; element; element = element.parentElement) {
    if (getComputedStyle(element).overflowY === 'visible') continue;
    const rect = element.getBoundingClientRect();
    top = Math.max(top, rect.top);
    bottom = Math.min(bottom, rect.bottom);
  }
  const menuRect = menu.getBoundingClientRect();
  const pickerRect = picker.getBoundingClientRect();
  const spaceAbove = pickerRect.top - top;
  if (menuRect.bottom > bottom && spaceAbove > bottom - pickerRect.bottom) picker.classList.add('opens-up');
}

function setPlayerProfileComparePickerOpen(open) {
  const picker = document.querySelector('[data-profile-compare-picker]');
  if (!picker) return;
  picker.classList.toggle('open', open);
  picker.querySelector('[data-profile-compare-toggle]')?.setAttribute('aria-expanded', String(open));
  const searchInput = picker.querySelector('[data-profile-compare-search]');
  if (!searchInput) return;
  searchInput.setAttribute('aria-expanded', String(open));
  searchInput.value = '';
  filterPlayerProfileCompareOptions();
  if (open) updatePlayerProfileComparePickerDirection(picker);
  searchInput.disabled = !open;
  if (open) searchInput.focus({ preventScroll: true });
  else searchInput.blur();
}

function selectPlayerProfileCompare(playerId) {
  playerProfileCompareId = playerId;
  window.PadelNumberMotion.update(document.getElementById('player-profile-compare'), () => renderPlayerProfileCompare(playerProfileData));
  document.querySelector('[data-profile-compare-toggle]')?.focus({ preventScroll: true });
}

function formatProfileDate(value) {
  const date = value ? new Date(`${String(value).slice(0, 10)}T12:00:00`) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' })
    : '—';
}

// Namen echter Spieler öffnen deren Profil; Gäste und der Profilinhaber bleiben Text.
function renderPlayerProfileNameLink(name) {
  const player = (window.PADEL_PLAYERS || []).find(item => item.name === name);
  if (!player || player.id === playerProfileData?.identity?.id) return escapeHtml(name);
  return `<button type="button" class="player-profile-link" data-player-profile-id="${escapeHtml(player.id)}" aria-label="Profil von ${escapeHtml(name)} öffnen">${escapeHtml(name)}</button>`;
}

function renderPlayerProfileNames(names = [], fallback = '—') {
  if (!names.length) return escapeHtml(fallback);
  return names
    .map(renderPlayerProfileNameLink)
    .join('<span class="team-sep">&amp;</span>');
}

function orientProfileResult(resultDetails, team) {
  const value = String(resultDetails || '—');
  if (Number(team) !== 2) return value;
  return value.replace(/(\d+)\s*:\s*(\d+)/g, (_, left, right) => `${right}:${left}`);
}

function renderProfileScoreSet(rawSet, kind) {
  const value = String(rawSet || '').trim();
  const score = value.match(/^(\d+)\s*:\s*(\d+)(?:\s*\(\s*(\d+)\s*:\s*(\d+)\s*\))?$/);
  if (!score) return `<span class="player-profile-score-set">${escapeHtml(value)}</span>`;

  const [, teamOne, teamTwo, tiebreakOne, tiebreakTwo] = score;
  const classification = kind === 'training'
    ? window.PadelScoreInput.classifyRegularSet(teamOne, teamTwo)
    : { state: 'complete' };
  const partialClass = classification.state === 'complete' ? '' : ' player-profile-score-partial';
  const setTiebreak = tiebreakOne === undefined
    ? ''
    : ` <span class="player-profile-set-tiebreak">(${tiebreakOne}:${tiebreakTwo})</span>`;
  return `<span class="player-profile-score-set${partialClass}">${teamOne}:${teamTwo}${setTiebreak}</span>`;
}

function renderProfileResultDetails(match) {
  const orientedResult = orientProfileResult(match.resultDetails, match.team);
  const [regularPart = '', matchTiebreakPart = ''] = orientedResult.split(/\s*[–-]\s*/, 2);
  const regularResult = regularPart
    .split(/\s*,\s*/)
    .filter(Boolean)
    .map(part => renderProfileScoreSet(part, match.kind))
    .join('<span class="player-profile-score-divider">,</span> ');
  if (matchTiebreakPart) {
    const score = matchTiebreakPart.match(/^(\d+)\s*:\s*(\d+)$/);
    const classification = match.kind === 'training'
      ? window.PadelScoreInput.classifyTiebreak(score?.[1], score?.[2], 10)
      : { state: 'complete' };
    const partialClass = classification.state === 'complete' ? '' : ' player-profile-score-partial';
    const renderedTiebreak = score
      ? `${score[1]}:${score[2]}`
      : escapeHtml(matchTiebreakPart.trim());
    return `<span class="player-profile-result">${regularResult} <span class="player-profile-score-divider">–</span> <span class="player-profile-match-tiebreak${partialClass}">${renderedTiebreak}</span></span>`;
  }
  return `<span class="player-profile-result">${regularResult}</span>`;
}

function getPlayerProfileTrainingSessionId(match) {
  if (match?.kind !== 'training') return null;
  if (match.trainingSessionId !== null && match.trainingSessionId !== undefined) {
    return String(match.trainingSessionId);
  }
  return String(match.id || '').match(/^training-(\d+)-\d+$/)?.[1] || null;
}

function getPlayerProfileFinalFourId(match) {
  if (match?.kind !== 'final-four' || !match.seasonId) return null;
  return String(match.seasonId);
}

function getPlayerProfileMatchLabel(match) {
  if (match.kind === 'training') return 'Training';
  if (match.kind !== 'final-four') return match.seasonLabel || 'Liga';

  const seasonLabel = String(match.seasonLabel || '');
  const seasonPrefix = /^Sommer\b/i.test(seasonLabel)
    ? 'SO'
    : /^Winter\b/i.test(seasonLabel) ? 'WI' : '';
  const year = seasonLabel.match(/\b(?:20)?(\d{2})\b/)?.[1] || '';
  const seasonCode = `${seasonPrefix}${year}`;
  return seasonCode ? `FINAL4 ${seasonCode}` : 'FINAL4';
}

function groupPlayerProfileMatches(matches = []) {
  const groups = [];
  const trainingGroups = new Map();
  const finalFourGroups = new Map();
  matches.forEach(match => {
    const sessionId = getPlayerProfileTrainingSessionId(match);
    const finalFourId = getPlayerProfileFinalFourId(match);
    if (!sessionId && !finalFourId) {
      groups.push({ key: `match-${match.id}`, kind: match.kind, matches: [match] });
      return;
    }
    const isFinalFour = Boolean(finalFourId);
    const key = isFinalFour ? `final-four-${finalFourId}` : `training-${sessionId}`;
    const groupMap = isFinalFour ? finalFourGroups : trainingGroups;
    let group = groupMap.get(key);
    if (!group) {
      group = { key, kind: isFinalFour ? 'final-four' : 'training', matches: [] };
      groupMap.set(key, group);
      groups.push(group);
    }
    group.matches.push(match);
  });
  groups.forEach(group => {
    if (group.kind === 'training') {
      group.matches.sort((left, right) =>
        Number(left.trainingRoundNumber || String(left.id).split('-').at(-1))
        - Number(right.trainingRoundNumber || String(right.id).split('-').at(-1))
      );
    } else if (group.kind === 'final-four') {
      group.matches.sort((left, right) => String(left.id).localeCompare(String(right.id), 'de', { numeric: true }));
    }
  });
  return groups;
}

function getVisiblePlayerProfileMatchGroups(matches) {
  const groups = groupPlayerProfileMatches(matches);
  if (playerProfileExpanded) return groups;

  const visibleGroups = [];
  let visibleMatchCount = 0;
  for (const group of groups) {
    if (visibleMatchCount >= PLAYER_PROFILE_MATCH_PREVIEW_LIMIT) break;
    visibleGroups.push(group);
    visibleMatchCount += group.matches.length;
  }
  return visibleGroups;
}

function renderPlayerProfileHistory() {
  document.querySelectorAll('[data-player-profile-match-scope]').forEach(button => {
    const active = button.dataset.playerProfileMatchScope === playerProfileMatchScope;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  if (playerProfileMatchScope === 'upcoming') {
    void renderPlayerProfileUpcomingMatches();
    return;
  }
  renderPlayerProfilePastMatches();
}

// Gemeinsame Zeilendarstellung vergangener Partien für Profilhistorie und Vergleich.
function renderPlayerProfileMatchGroups(groups) {
  return groups.map(group => {
    const rows = group.matches.map((match, index) => {
      const isComplete = match.isComplete !== false;
      const isCancelled = match.isCancelled === true
        || (match.kind !== 'training' && !isComplete && Number(match.matchWeight) === 0);
      const hasWeightedResult = match.kind === 'training'
        ? Number(match.matchWeight) > 0
        : isComplete;
      const outcome = hasWeightedResult && ['win', 'loss', 'draw'].includes(match.outcome)
        ? match.outcome
        : 'unfinished';
      const isTraining = group.kind === 'training';
      const decidedByMatchTiebreak = /[–-]/.test(match.resultDetails || '');
      const outcomeLabel = outcome === 'win' ? 'S' : outcome === 'loss' ? 'N' : outcome === 'draw' ? 'U' : '–';
      const outcomeAriaLabel = outcome === 'win'
        ? 'Sieg'
        : outcome === 'loss' ? 'Niederlage' : outcome === 'draw' ? 'Unentschieden' : 'Abgebrochen, ohne Wertung';
      const partner = renderPlayerProfileNames(match.partnerNames, 'ohne Partner');
      const opponents = renderPlayerProfileNames(match.opponentNames);
      const showDate = index === 0;
      const showGroupLabelFirst = group.kind === 'training' || group.kind === 'final-four';
      const showSeason = showGroupLabelFirst
        ? index === 0
        : index === group.matches.length - 1;
      const hasLiveHistory = !isCancelled && isComplete && window.PadelLiveTicker?.hasHistory(match.id);
      const hasStatistics = !isCancelled && isComplete && match.hasMatchStatistics && window.PadelMatchStatistics;
      const detailAttributes = hasLiveHistory
        ? `data-live-open-match="${escapeHtml(match.id)}" data-live-season-id="${escapeHtml(match.seasonId || '')}"`
        : hasStatistics ? `data-match-statistics="${escapeHtml(match.id)}"` : '';
      const detailLabel = hasLiveHistory ? 'Spielverlauf öffnen' : 'Partieanalyse öffnen';
      const chipClass = `player-profile-match-outcome form-chip form-${outcome}${isTraining ? ' form-training' : ''}${decidedByMatchTiebreak ? ' form-tiebreak' : ''}`;
      return `<article class="player-profile-match ${outcome}${detailAttributes ? ' has-details' : ''}">
        <div class="player-profile-match-date">${showDate ? escapeHtml(formatProfileDate(match.date)) : ''}</div>
        ${detailAttributes
          ? `<button type="button" class="${chipClass}" ${detailAttributes} tabindex="-1" aria-label="${outcomeAriaLabel}, ${detailLabel}">${outcomeLabel}</button>`
          : `<div class="${chipClass}" aria-label="${outcomeAriaLabel}">${outcomeLabel}</div>`}
        <div class="player-profile-match-teams">
          <div class="player-profile-match-team-line"><span>mit</span> ${partner}</div>
          <div class="player-profile-match-team-line"><span>vs.</span> ${opponents}</div>
        </div>
        ${isCancelled
          ? '<div class="player-profile-match-score player-profile-unrated-result">ohne Wertung</div>'
          : detailAttributes
          ? `<button type="button" class="player-profile-match-score" ${detailAttributes} aria-label="${detailLabel}">${renderProfileResultDetails(match)}</button>`
          : `<div class="player-profile-match-score"${isComplete ? '' : ' title="Vollständige Sätze werden einzeln gewertet"'}>${renderProfileResultDetails(match)}</div>`}
        <div class="player-profile-match-season">${showSeason ? escapeHtml(getPlayerProfileMatchLabel(match)) : ''}</div>
      </article>`;
    }).join('');
    return `<section class="player-profile-match-group ${escapeHtml(group.kind || '')}" data-profile-match-group="${escapeHtml(group.key)}">${rows}</section>`;
  }).join('');
}

function renderPlayerProfilePastMatches() {
  const target = document.getElementById('player-profile-match-list');
  const showAll = document.getElementById('player-profile-show-all');
  if (!target || !showAll) return;
  const matches = playerProfileData?.matches || [];
  const visibleGroups = getVisiblePlayerProfileMatchGroups(matches);
  target.innerHTML = visibleGroups.length
    ? renderPlayerProfileMatchGroups(visibleGroups)
    : '<div class="hint">Noch keine vergangenen Partien.</div>';
  showAll.hidden = playerProfileExpanded || matches.length <= PLAYER_PROFILE_MATCH_PREVIEW_LIMIT;
  showAll.textContent = 'Alle Partien anzeigen';
}

// Kommende Partien umfassen offene Pflichtspiele aller laufenden öffentlichen Saisons.
async function loadPlayerProfileUpcomingSeasons() {
  const seasons = getSeasonOptions().filter(season => !season.completedAt);
  const loaded = await Promise.all(seasons.map(async season => {
    try {
      const payload = await getPlayerProfileSeasonPayload(season.id);
      if (!payload) return null;
      const data = payload === PADEL_DATA ? PADEL_DATA : hydrateSeasonData(payload);
      return { ...data, label: data.label || season.label };
    } catch (error) {
      console.error(error);
      return null;
    }
  }));
  return loaded.filter(Boolean);
}

function getPlayerProfileUpcomingSortKey(match, season) {
  if (hasScheduledDateTime(match)) {
    return `0|${toDateKey(match.datum)}|${String(getMatchTimeMinutes(match)).padStart(4, '0')}`;
  }
  const matchday = (season.matchdays || []).find(item => item.spieltag === match.spieltag);
  return matchday?.startDate
    ? `1|${matchday.startDate}`
    : `2|${season.startDate || ''}|${String(match.spieltag ?? 999).padStart(3, '0')}`;
}

function getPlayerProfileUpcomingMatches(playerId, seasons) {
  return seasons.flatMap(season => (season.allMatches || season.matches || [])
    .filter(match => !isCancelledMatch(match) && match.sieger === null)
    .map(match => ({ match, season, team: getPlayerProfileSeasonMatchTeam(match, playerId) }))
    .filter(entry => entry.team))
    .map(entry => ({ ...entry, sortKey: getPlayerProfileUpcomingSortKey(entry.match, entry.season) }))
    .sort((left, right) => left.sortKey.localeCompare(right.sortKey)
      || compareMatchesByNumber(left.match, right.match));
}

function formatPlayerProfileUpcomingDate(match, season) {
  if (hasScheduledDateTime(match)) return formatProfileDate(match.datum);
  const matchday = (season.matchdays || []).find(item => item.spieltag === match.spieltag);
  return matchday?.title || (match.spieltag ? `Spieltag ${match.spieltag}` : '');
}

function renderPlayerProfileUpcomingMatch({ match, season, team }, playerId) {
  const ownTeam = team === 1 ? match.team1 : match.team2;
  const opponentTeam = team === 1 ? match.team2 : match.team1;
  const partnerNames = ownTeam.spieler.filter((_, index) => ownTeam.playerIds[index] !== playerId);
  const probability = getMatchWinProbabilityFromElos(match, getLatestPlayerEloValue, {
    players: season.allPlayers || season.players || []
  });
  const ownProbability = probability ? probability[`team${team}`] : null;
  const probabilityContent = ownProbability === null
    ? '—'
    : `<span class="player-profile-result">${ownProbability} % <span class="player-profile-win-chance-label">Siegchance</span></span>`;
  const statistics = window.PadelMatchStatistics?.entry(match, season);
  return `<article class="player-profile-match upcoming">
    <div class="player-profile-match-date">${escapeHtml(formatPlayerProfileUpcomingDate(match, season))}</div>
    <div class="player-profile-match-outcome form-chip form-unfinished" aria-label="Noch nicht gespielt">–</div>
    <div class="player-profile-match-teams">
      <div class="player-profile-match-team-line"><span>mit</span> ${renderPlayerProfileNames(partnerNames, 'ohne Partner')}</div>
      <div class="player-profile-match-team-line"><span>vs.</span> ${renderPlayerProfileNames(opponentTeam.spieler)}</div>
    </div>
    ${statistics
      ? `<button type="button" class="player-profile-match-score" ${statistics.attributes}>${probabilityContent}</button>`
      : `<div class="player-profile-match-score">${probabilityContent}</div>`}
    <div class="player-profile-match-season">${escapeHtml(season.label || '')}</div>
  </article>`;
}

async function renderPlayerProfileUpcomingMatches() {
  const target = document.getElementById('player-profile-match-list');
  const showAll = document.getElementById('player-profile-show-all');
  if (!target || !showAll) return;
  const profile = playerProfileData;
  const playerId = profile?.identity?.id;
  showAll.hidden = true;
  if (!target.querySelector('.player-profile-match.upcoming')) {
    target.innerHTML = '<div class="hint">Kommende Partien werden geladen …</div>';
  }
  const seasons = await loadPlayerProfileUpcomingSeasons();
  if (playerProfileData !== profile || playerProfileMatchScope !== 'upcoming') return;
  const matches = getPlayerProfileUpcomingMatches(playerId, seasons);
  target.innerHTML = matches.length
    ? matches.map(entry => `<section class="player-profile-match-group">${renderPlayerProfileUpcomingMatch(entry, playerId)}</section>`).join('')
    : '<div class="hint">Keine kommenden Partien.</div>';
}

function isRankingSectionActive() {
  const section = document.getElementById('rangliste');
  return Boolean(section?.classList.contains('active') && !section.hidden);
}

function isAllTimeRankingSectionActive() {
  const section = document.getElementById('verlauf');
  const layout = document.getElementById('all-time-ranking-profile-layout');
  return Boolean(
    statisticsMode === 'all-time'
    && section?.classList.contains('active')
    && !section.hidden
    && layout
    && !layout.hidden
  );
}

function getPlayerProfilePanelContext() {
  const statisticsContext = window.PadelMatchStatistics?.profileContext;
  if (statisticsContext?.active) {
    return {
      id: 'match-statistics',
      hostId: 'match-statistics-panel-host',
      panelAvailable: statisticsContext.panelAvailable
    };
  }
  if (playerProfilePanelOrigin === 'match-list') {
    return {
      id: 'match-list',
      hostId: 'match-statistics-panel-host'
    };
  }
  if (playerProfilePanelOrigin === 'embedded-match-list') {
    return {
      id: 'match-statistics',
      hostId: 'match-statistics-panel-host',
      panelAvailable: playerProfileEmbeddedPanelAvailable
    };
  }
  if (isRankingSectionActive()) {
    return { id: 'ranking', hostId: 'ranking-profile-host' };
  }
  if (isAllTimeRankingSectionActive()) {
    return { id: 'all-time-ranking', hostId: 'all-time-ranking-profile-host' };
  }
  return null;
}

function getPlayerProfilePanelLayout(panelContext = getPlayerProfilePanelContext()) {
  if (panelContext?.id === 'match-list') return panelLayout.layouts.matchList;
  return panelContext?.id === 'all-time-ranking'
    ? panelLayout.layouts.allTimeRanking
    : panelLayout.layouts.ranking;
}

function hasPlayerProfilePanelSpace() {
  const panelContext = getPlayerProfilePanelContext();
  if (panelContext?.id === 'match-statistics') return Boolean(panelContext.panelAvailable);
  if (panelContext?.id === 'match-list') {
    const section = document.getElementById('partien');
    return Boolean(
      !isDetailEmbed
      && section?.classList.contains('active')
      && document.getElementById('match-statistics-panel-host')
      && panelLayout.hasPanelSpace(panelLayout.layouts.matchList)
    );
  }
  // Die Gesamtrangliste beginnt nicht am Seitenrand, sondern an ihrer tatsächlichen Position.
  const allTimeLayoutLeft = panelContext?.id === 'all-time-ranking'
    ? document.getElementById('all-time-ranking-profile-layout')?.getBoundingClientRect().left
    : null;
  return panelLayout.hasPanelSpace(
    getPlayerProfilePanelLayout(panelContext),
    Number.isFinite(allTimeLayoutLeft) ? { listLeft: allTimeLayoutLeft } : undefined
  );
}

function canPlayerProfileUsePanel() {
  const panelContext = getPlayerProfilePanelContext();
  if (panelContext?.id === 'match-statistics' || panelContext?.id === 'match-list') {
    return hasPlayerProfilePanelSpace();
  }
  return !isDetailEmbed && Boolean(panelContext) && hasPlayerProfilePanelSpace();
}

function shouldUsePlayerProfilePanel() {
  return !playerProfileForceModal
    && playerProfilePresentationPreference !== 'modal'
    && canPlayerProfileUsePanel();
}

function updatePlayerProfilePresentationToggle() {
  const toggle = document.getElementById('player-profile-presentation-toggle');
  if (!toggle) return;
  const canToggle = !playerProfileForceModal && canPlayerProfileUsePanel();
  const targetPresentation = playerProfilePresentation === 'panel' ? 'modal' : 'panel';
  const label = targetPresentation === 'panel'
    ? 'Profil als Seitenpanel öffnen'
    : 'Profil als Modal öffnen';
  toggle.hidden = !canToggle;
  toggle.dataset.targetPresentation = targetPresentation;
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
}

function updatePlayerProfilePanelMetrics() {
  if (playerProfilePresentation !== 'panel') return;
  const panelContext = getPlayerProfilePanelContext();
  if (panelContext?.id === 'match-statistics') return;
  panelLayout.applySplitLeft(
    getPlayerProfilePanelLayout(panelContext),
    panelContext?.id === 'match-list' ? '--match-statistics-split-left' : '--ranking-profile-split-left'
  );
}

function arrangePlayerProfileContent(presentation = playerProfilePresentation) {
  const content = document.getElementById('player-profile-content');
  if (!content) return;
  const selectors = presentation === 'panel'
    ? [
        '.player-profile-hero',
        '.player-profile-hero-block',
        '.player-profile-elo-panel',
        '.player-profile-participations-panel',
        '.player-profile-history',
        '.player-profile-relationships'
      ]
    : [
        '.player-profile-hero',
        '.player-profile-hero-block',
        '.player-profile-elo-panel',
        '.player-profile-participations-panel',
        '.player-profile-relationships',
        '.player-profile-history'
      ];
  selectors.forEach(selector => {
    const element = content.querySelector(selector);
    if (element) content.append(element);
  });
}

function getPlayerProfileShellScrollTop() {
  return document.querySelector('#player-profile-dialog .player-profile-shell')?.scrollTop || 0;
}

const PLAYER_PROFILE_HERO_CONDENSE_SCROLL = 48;
const PLAYER_PROFILE_HERO_EXPAND_SCROLL = 8;

function updatePlayerProfileHeroCondensed() {
  const shell = document.querySelector('#player-profile-dialog .player-profile-shell');
  const hero = document.getElementById('player-profile-hero');
  const content = document.getElementById('player-profile-content');
  if (!shell || !hero || !content) return;
  const scrollTop = shell.scrollTop;
  if (scrollTop <= PLAYER_PROFILE_HERO_EXPAND_SCROLL) {
    hero.classList.remove('is-condensed');
    content.style.removeProperty('min-height');
    return;
  }
  if (hero.classList.contains('is-condensed')) return;
  if (scrollTop > PLAYER_PROFILE_HERO_CONDENSE_SCROLL) {
    // Den bestehenden Scrollweg erhalten, wenn der Kopf schrumpft. Auch kurze
    // Profile können so einrasten, ohne durch Scroll-Clamping wieder aufzuklappen.
    content.style.minHeight = `${content.offsetHeight}px`;
    hero.classList.add('is-condensed');
  }
}

function updatePlayerProfileRankingHighlights() {
  document.querySelectorAll('#rangliste tr[data-player-profile-id], #all-time-ranking-table tr[data-player-profile-id]').forEach(row => {
    const active = Boolean(playerProfileActiveId) && row.dataset.playerProfileId === playerProfileActiveId;
    row.classList.toggle('profile-open-highlight', active);
    row.querySelectorAll('[data-player-profile-id]').forEach(control => {
      control.setAttribute('aria-expanded', String(active));
      control.setAttribute('aria-controls', 'player-profile-dialog');
    });
  });
  const globalProfileButton = document.getElementById('viewer-profile-button');
  if (globalProfileButton) {
    const active = Boolean(playerProfileActiveId)
      && globalProfileButton.dataset.playerProfileId === playerProfileActiveId;
    globalProfileButton.setAttribute('aria-expanded', String(active));
    globalProfileButton.setAttribute('aria-controls', 'player-profile-dialog');
  }
}

function announcePlayerProfilePanel(name) {
  const status = document.getElementById('player-profile-panel-status');
  if (status && playerProfilePresentation === 'panel') {
    status.textContent = `Profil von ${name || 'Spieler'} geöffnet.`;
  }
}

function movePlayerProfileDialog(presentation, { reopen = false, scrollTop = 0, restoreTriggerFocus = false, persistDetailPreference = false } = {}) {
  const dialog = document.getElementById('player-profile-dialog');
  const panelContext = presentation === 'panel' ? getPlayerProfilePanelContext() : null;
  const hostId = isDetailEmbed && panelContext?.id === 'match-statistics'
    ? 'player-profile-modal-host'
    : panelContext?.hostId || 'player-profile-modal-host';
  const host = document.getElementById(hostId);
  if (!dialog || !host) return false;

  const wasOpen = dialog.open;
  if (wasOpen) dialog.close();
  playerProfilePresentation = presentation;
  dialog.dataset.presentation = presentation;
  dialog.classList.remove('is-closing');
  dialog.classList.toggle(
    'is-detail-panel-swap',
    presentation === 'panel' && document.body.classList.contains('detail-panel-switching')
  );
  if (presentation === 'panel') dialog.setAttribute('aria-modal', 'false');
  else dialog.removeAttribute('aria-modal');
  arrangePlayerProfileContent(presentation);
  host.append(dialog);
  document.body.classList.toggle('player-profile-panel-open', presentation === 'panel');
  if (panelContext?.id === 'match-list') {
    document.body.classList.toggle('match-statistics-panel-open', presentation === 'panel');
    if (presentation !== 'panel') document.body.style.removeProperty('--match-statistics-split-left');
  } else if (playerProfilePanelOrigin === 'match-list' && presentation !== 'panel') {
    document.body.classList.remove('match-statistics-panel-open');
    document.body.style.removeProperty('--match-statistics-split-left');
  }
  if (panelContext) document.body.dataset.playerProfilePanelContext = panelContext.id;
  else delete document.body.dataset.playerProfilePanelContext;
  updatePlayerProfilePanelMetrics();
  updatePlayerProfilePresentationToggle();
  window.PadelMatchStatistics?.syncProfilePresentation?.(presentation, {
    persistPreference: persistDetailPreference
  });
  if (isDetailEmbed && playerProfilePanelOrigin === 'embedded-match-list') {
    postToDetailEmbedParent({
      type: 'padel:detail-presentation',
      presentation,
      view: 'profile'
    });
  }

  if (reopen || wasOpen) {
    if (presentation === 'panel' && !isDetailEmbed) dialog.show();
    else dialog.showModal();
    requestAnimationFrame(() => {
      const shell = dialog.querySelector('.player-profile-shell');
      if (shell) shell.scrollTop = scrollTop;
      playerProfileChart?.resize?.();
      if (presentation === 'panel' && panelContext?.id === 'match-statistics') {
        dialog.querySelector('[data-player-profile-close]')?.focus({ preventScroll: true });
      } else if (presentation === 'panel' && restoreTriggerFocus && playerProfileLastTrigger?.isConnected) {
        playerProfileLastTrigger.focus({ preventScroll: true });
      }
    });
  }
  return true;
}

function reconcilePlayerProfilePresentation() {
  const dialog = document.getElementById('player-profile-dialog');
  if (!dialog?.open) return;
  const nextPresentation = shouldUsePlayerProfilePanel() ? 'panel' : 'modal';
  if (nextPresentation === playerProfilePresentation) {
    updatePlayerProfilePanelMetrics();
    updatePlayerProfilePresentationToggle();
    playerProfileChart?.resize?.();
    return;
  }
  movePlayerProfileDialog(nextPresentation, {
    reopen: true,
    scrollTop: getPlayerProfileShellScrollTop(),
    restoreTriggerFocus: nextPresentation === 'panel'
  });
}

function togglePlayerProfilePresentation() {
  const dialog = document.getElementById('player-profile-dialog');
  const toggle = document.getElementById('player-profile-presentation-toggle');
  if (!dialog?.open || !toggle || playerProfileForceModal || !canPlayerProfileUsePanel()) return;
  const nextPresentation = playerProfilePresentation === 'panel' ? 'modal' : 'panel';
  playerProfilePresentationPreference = nextPresentation;
  playerProfilePresentationStore.set(nextPresentation);
  movePlayerProfileDialog(nextPresentation, {
    reopen: true,
    scrollTop: getPlayerProfileShellScrollTop(),
    persistDetailPreference: true
  });
  requestAnimationFrame(() => toggle.focus({ preventScroll: true }));
}

function cancelPlayerProfileCloseTransition() {
  if (!playerProfileCloseTimer) return;
  clearTimeout(playerProfileCloseTimer);
  playerProfileCloseTimer = null;
  document.getElementById('player-profile-dialog')?.classList.remove('is-closing');
  if (playerProfilePresentation === 'panel') {
    document.body.classList.add('player-profile-panel-open');
    if (playerProfilePanelOrigin === 'match-list') document.body.classList.add('match-statistics-panel-open');
    updatePlayerProfilePanelMetrics();
  }
}

function renderHandednessIcon(handedness) {
  const mirror = handedness === 'right' ? ' transform="matrix(-1 0 0 1 23 0)"' : '';
  return `<svg class="player-profile-handedness-icon" viewBox="4 0 15 24" aria-hidden="true" focusable="false"><g${mirror}><rect x="7.4" y="5.8" width="2.5" height="8" rx="1.25"/><rect x="10.4" y="4.4" width="2.5" height="9" rx="1.25"/><rect x="13.4" y="5.2" width="2.5" height="8" rx="1.25"/><rect x="16.4" y="7.5" width="2.2" height="6" rx="1.1"/><path d="M7.4 12H18.6V14.2A6.2 6.2 0 0 1 12.4 20.4H11.6C9.8 20.4 8.6 19.8 7.5 18.7L4.3 15.5A1.42 1.42 0 0 1 6.3 13.5L7.4 14.6Z"/></g></svg>`;
}

const RACKET_SHAPE_PATHS = {
  round: 'M12 1.4C16.3 1.4 18.6 4.4 18.6 8C18.6 11.3 16.6 13.6 14.4 15C13.7 15.6 13.4 16.6 13.4 17.6V21.8Q13.4 22.6 12.6 22.6H11.4Q10.6 22.6 10.6 21.8V17.6C10.6 16.6 10.3 15.6 9.6 15C7.4 13.6 5.4 11.3 5.4 8C5.4 4.4 7.7 1.4 12 1.4ZM10.7 14.2H13.3L12 16.4ZM9.15 5.80a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM13.15 5.80a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM11.15 8.00a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM9.15 10.20a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM13.15 10.20a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0Z',
  teardrop: 'M12 1.4C16.2 1.4 18.6 3.8 18.6 7.2C18.6 10.6 16.4 13.4 14.2 15.2C13.6 15.8 13.4 16.7 13.4 17.6V21.8Q13.4 22.6 12.6 22.6H11.4Q10.6 22.6 10.6 21.8V17.6C10.6 16.7 10.4 15.8 9.8 15.2C7.6 13.4 5.4 10.6 5.4 7.2C5.4 3.8 7.8 1.4 12 1.4ZM10.7 14.2H13.3L12 16.4ZM9.15 5.10a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM13.15 5.10a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM11.15 7.30a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM9.15 9.50a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM13.15 9.50a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0Z',
  diamond: 'M12 1.4C15.8 1.4 18.2 2.4 18.5 4.2C18.7 5.6 18.2 7 17.4 8.8L14.7 14.4C14 15.8 13.4 16.6 13.4 17.6V21.8Q13.4 22.6 12.6 22.6H11.4Q10.6 22.6 10.6 21.8V17.6C10.6 16.6 10 15.8 9.3 14.4L6.6 8.8C5.8 7 5.3 5.6 5.5 4.2C5.8 2.4 8.2 1.4 12 1.4ZM10.7 14.2H13.3L12 16.4ZM9.15 4.40a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM13.15 4.40a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM11.15 6.60a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM9.15 8.80a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0ZM13.15 8.80a0.85 0.85 0 1 0 1.7 0a0.85 0.85 0 1 0 -1.7 0Z',
};

function renderRacketIcon(shape) {
  const path = RACKET_SHAPE_PATHS[shape] || RACKET_SHAPE_PATHS.round;
  return `<svg class="player-profile-racket-icon" viewBox="5 0 14 24" aria-hidden="true" focusable="false"><path fill-rule="evenodd" d="${path}"/></svg>`;
}

function renderPlayerProfile(profile) {
  const identity = profile.identity || {};
  const knownPlayer = (window.PADEL_PLAYERS || []).find(player => player.id === identity.id);
  playerProfileData = profile;
  playerProfileActiveId = identity.id || playerProfileActiveId;
  playerProfileExpanded = false;
  playerProfileMatchScope = 'past';
  playerProfileCompareId = null;
  playerProfileCompareOpenLists.clear();
  arrangePlayerProfileContent();
  document.getElementById('player-profile-name').textContent = identity.displayName || 'Spielerprofil';
  const profileCompany = identity.company || '';
  const profileCompanyElement = document.getElementById('player-profile-company');
  const profileCompanyHasLogo = COMPANIES_WITH_LOGO.includes(profileCompany);
  profileCompanyElement.hidden = !profileCompanyHasLogo;
  profileCompanyElement.className = 'player-profile-company';
  profileCompanyElement.removeAttribute('aria-label');
  if (profileCompanyHasLogo) {
    profileCompanyElement.classList.add('firma-logo');
    profileCompanyElement.classList.add(`firma-${profileCompany}`);
    profileCompanyElement.setAttribute('aria-label', profileCompany);
  }
  const profileHandedness = knownPlayer?.handedness;
  const profileHandednessLabel = { left: 'Links', right: 'Rechts' }[profileHandedness] || '';
  const profileHandednessElement = document.getElementById('player-profile-handedness');
  const profileHandednessText = `<span>${profileHandednessLabel}</span>`;
  profileHandednessElement.innerHTML = profileHandednessLabel ? `${renderHandednessIcon(profileHandedness)}${profileHandednessText}` : '';
  profileHandednessElement.title = profileHandednessLabel ? `${profileHandednessLabel}händer` : '';
  profileHandednessElement.hidden = !profileHandednessLabel;
  const profileRacket = String(knownPlayer?.racket || '').trim();
  const profileRacketElement = document.getElementById('player-profile-racket');
  profileRacketElement.innerHTML = profileRacket ? `${renderRacketIcon(knownPlayer?.racketShape)}<span>${escapeHtml(profileRacket)}</span>` : '';
  const profileRacketShapeLabel = { round: 'rund', teardrop: 'Tropfen', diamond: 'Diamant' }[knownPlayer?.racketShape];
  profileRacketElement.title = profileRacket ? `Schläger: ${profileRacket}${profileRacketShapeLabel ? ` (${profileRacketShapeLabel})` : ''}` : '';
  profileRacketElement.hidden = !profileRacket;
  document.getElementById('player-profile-meta').hidden = !profileCompanyHasLogo && !profileHandednessLabel && !profileRacket;
  configurePlayerProfileImage(
    document.getElementById('player-profile-avatar-image'),
    document.getElementById('player-profile-avatar-placeholder'),
    identity.id,
    `Profilbild von ${identity.displayName}`,
    identity.profileEmoji || knownPlayer?.profileEmoji
  );
  renderPlayerProfileAchievements(profile.achievements || []);
  renderPlayerProfileStats(profile.summary || {}, profile.matches || []);
  renderPlayerProfileParticipations(profile.participations || [], profile.matches || []);
  renderPlayerProfileRelationships(profile.matches || []);
  renderPlayerProfileCompare(profile);
  renderPlayerProfileHistory();
  document.getElementById('player-profile-state').hidden = true;
  document.getElementById('player-profile-content').hidden = false;
  updatePlayerProfileHeroCondensed();
  updatePlayerProfileRankingHighlights();
  announcePlayerProfilePanel(identity.displayName || knownPlayer?.name);
  playerProfileChart?.destroy();
  playerProfileChart = null;
  document.getElementById('player-profile-elo-chart')?.replaceChildren();
  document.getElementById('player-profile-chart-legend').innerHTML = '';
  document.getElementById('player-profile-elo-range').textContent = 'Diagramm wird geladen …';
  requestAnimationFrame(() => {
    if (playerProfileData === profile && document.getElementById('player-profile-dialog')?.open) {
      renderPlayerProfileEloChart(profile.eloSeries || [], profile.matches || []);
    }
  });
}

async function openPlayerProfile(playerId, trigger = null, options = {}) {
  const dialog = document.getElementById('player-profile-dialog');
  if (!dialog || !playerId) return;
  const profileWasOpen = dialog.open;
  cancelPlayerProfileCloseTransition();
  if (!profileWasOpen) playerProfilePresentationPreference = playerProfilePresentationStore.get();
  const statisticsTransition = window.PadelMatchStatistics?.prepareProfileOpen(
    trigger,
    playerId,
    options.fromHistory,
    options.sharedDetail
  );
  const replacesStatistics = Boolean(statisticsTransition?.replacesDetail);
  if (!options.fromHistory && !statisticsTransition && !window.PadelMatchStatistics?.active
    && !(profileWasOpen && playerProfileActiveId === playerId)) {
    pushPlayerProfileHistory(playerId, profileWasOpen);
  }
  if (replacesStatistics) {
    playerProfilePresentationPreference = statisticsTransition.presentationPreference
      || statisticsTransition.presentation;
  }
  const triggerDialog = trigger?.closest?.('dialog');
  const opensFromMatchList = Boolean(
    !replacesStatistics
    && !triggerDialog
    && trigger?.closest?.('#partien')
    && document.getElementById('partien')?.classList.contains('active')
  );
  const opensFromEmbeddedMatchList = Boolean(
    isDetailEmbed
    && Object.prototype.hasOwnProperty.call(options, 'panelAvailable')
  );
  if (!profileWasOpen || opensFromEmbeddedMatchList) {
    if (opensFromEmbeddedMatchList) {
      playerProfileEmbeddedPanelAvailable = Boolean(options.panelAvailable);
    }
    playerProfilePanelOrigin = opensFromEmbeddedMatchList
      ? 'embedded-match-list'
      : opensFromMatchList ? 'match-list' : null;
    playerProfileReturnContext = (opensFromMatchList || opensFromEmbeddedMatchList)
      ? {
          trigger: trigger || document.activeElement,
          triggerMatch: null,
          scroll: window.scrollY,
          profileOpen: false
        }
      : null;
  }
  const panelContext = getPlayerProfilePanelContext();
  const opensFromAllTimeRanking = Boolean(trigger?.closest?.('#all-time-ranking-profile-main'));
  playerProfileForceModal = Boolean(
    options.forceModal
    || (statisticsTransition && !replacesStatistics)
    || (!replacesStatistics && triggerDialog && triggerDialog !== dialog)
    || (triggerDialog === dialog && playerProfileForceModal)
    || (panelContext?.id === 'all-time-ranking' && !profileWasOpen && !opensFromAllTimeRanking)
  );
  if (!(profileWasOpen && playerProfilePanelOrigin === 'match-list')) {
    playerProfileLastTrigger = trigger || document.activeElement;
  }
  playerProfileActiveId = playerId;
  updatePlayerProfileRankingHighlights();
  const knownPlayer = (PADEL_DATA?.allPlayers || PADEL_DATA?.players || [])
    .find(player => player.id === playerId)
    || (window.PADEL_PLAYERS || []).find(player => player.id === playerId);
  document.getElementById('player-profile-name').textContent = knownPlayer?.name || 'Spielerprofil';
  const requestId = ++playerProfileRequestId;
  const cachedProfile = getCachedPlayerProfile(playerId);
  if (!cachedProfile) setPlayerProfileState('Spielerprofil wird geladen …');
  const nextPresentation = shouldUsePlayerProfilePanel() ? 'panel' : 'modal';
  if (!dialog.open || nextPresentation !== playerProfilePresentation) {
    movePlayerProfileDialog(nextPresentation, {
      reopen: true,
      restoreTriggerFocus: nextPresentation === 'panel'
    });
  } else {
    const shell = dialog.querySelector('.player-profile-shell');
    if (shell) shell.scrollTop = 0;
    if (nextPresentation === 'panel' && panelContext?.id === 'match-statistics') {
      dialog.querySelector('[data-player-profile-close]')?.focus({ preventScroll: true });
    } else if (nextPresentation === 'panel' && playerProfileLastTrigger?.isConnected) {
      playerProfileLastTrigger.focus({ preventScroll: true });
    }
  }
  updatePlayerProfilePresentationToggle();

  if (cachedProfile) {
    renderPlayerProfile(cachedProfile);
    return;
  }

  try {
    const profile = await fetchPlayerProfile(playerId);
    if (requestId !== playerProfileRequestId) return;
    if (!profile?.identity) throw new Error('Spielerprofil nicht gefunden.');
    renderPlayerProfile(profile);
  } catch (error) {
    if (requestId !== playerProfileRequestId) return;
    setPlayerProfileState('Das Spielerprofil konnte nicht geladen werden.', { error: true });
    console.error(error);
  }
}

function pushPlayerProfileHistory(playerId, profileWasOpen) {
  if (isDetailEmbed || !window.PadelSeasonRouting || !selectedSeason) return;
  if (!profileWasOpen) rememberSectionHistory();
  const state = window.history.state || {};
  const continues = Boolean(profileWasOpen && state.playerProfile);
  if (continues) rememberPlayerProfileHistoryEntry();
  const profileRoute = `profile-${++playerProfileRouteNumber}`;
  playerProfileShownRoute = profileRoute;
  playerProfileRouteIds.set(profileRoute, playerId);
  const url = window.PadelSeasonRouting.getPlayerProfileUrl(selectedSeason.id, playerId, {
    preserveSearch: true,
    preserveHash: true
  });
  url.searchParams.delete('konto');
  window.PadelSeasonRouting.ensureDocumentBase(url);
  const depth = continues ? (state.detailDepth || 0) : 0;
  // Eine gerade geschlossene mobile Dialogseite gibt ihren Zurück-Schritt an das Profil ab.
  const takesOverMobilePage = Boolean(state.mobileDialogPage)
    && !document.querySelector('#auth-dialog[open], #whats-new-dialog[open]');
  window.history[takesOverMobilePage ? 'replaceState' : 'pushState']({
    ...state,
    matchStatistics: null,
    statisticsRoute: null,
    statisticsProfile: null,
    mobileDialogPage: null,
    playerProfile: playerId,
    profileRoute,
    detailBase: continues ? (state.detailBase || 0) : 0,
    detailDepth: depth + 1
  }, '', url);
}

function rememberPlayerProfileHistoryEntry(route = window.history.state?.profileRoute) {
  const dialog = document.getElementById('player-profile-dialog');
  // Nur das zum Eintrag gehörende Profil wird gemerkt, nicht etwa ein Profil aus einem Partieverlauf.
  if (!route || !dialog?.open || !playerProfileData || playerProfileData.identity?.id !== playerProfileRouteIds.get(route)) return;
  playerProfileHistoryEntries.set(route, {
    snapshot: window.PadelLigaCapturePlayerProfile(),
    panelOrigin: playerProfilePanelOrigin,
    returnContext: playerProfileReturnContext,
    lastTrigger: playerProfileLastTrigger
  });
}

function getPlayerProfileHistorySteps() {
  const state = window.history.state;
  if (isDetailEmbed || !state?.playerProfile || state.matchStatistics) return 0;
  return Math.max(0, (state.detailDepth || 0) - (state.detailBase || 0));
}

function syncPlayerProfileWithHistory() {
  if (isDetailEmbed) return;
  const state = window.history.state || {};
  if (state.matchStatistics) return;
  const dialog = document.getElementById('player-profile-dialog');
  // Der verlassene Eintrag merkt sich sein Profil, damit Vorwärts es unverändert wiederherstellt.
  if (playerProfileShownRoute && playerProfileShownRoute !== state.profileRoute) {
    rememberPlayerProfileHistoryEntry(playerProfileShownRoute);
  }
  playerProfileShownRoute = state.playerProfile ? state.profileRoute : null;
  if (!state.playerProfile) {
    const closing = playerProfileHistoryClose;
    playerProfileHistoryClose = null;
    if (dialog?.open && !window.PadelMatchStatistics?.active) {
      closePlayerProfile({ fromHistory: true, animate: Boolean(closing), restoreFocus: closing?.restoreFocus !== false });
    }
    return;
  }
  if (dialog?.open && playerProfileActiveId === state.playerProfile) return;
  const entry = playerProfileHistoryEntries.get(state.profileRoute);
  if (!dialog?.open && entry?.snapshot?.data?.identity?.id === state.playerProfile) {
    playerProfilePanelOrigin = entry.panelOrigin;
    playerProfileReturnContext = entry.returnContext;
    playerProfileLastTrigger = entry.lastTrigger?.isConnected ? entry.lastTrigger : null;
    window.PadelLigaRestorePlayerProfile(entry.snapshot);
    return;
  }
  void openPlayerProfile(state.playerProfile, null, {
    fromHistory: true,
    forceModal: dialog?.open ? playerProfileForceModal : !getPlayerProfilePanelContext()
  });
}

window.PadelLigaOpenPlayerProfile = openPlayerProfile;
window.PadelLigaRememberPlayerProfile = rememberPlayerProfileHistoryEntry;
window.PadelLigaCapturePlayerProfile = () => ({
  data: playerProfileData,
  expanded: playerProfileExpanded,
  matchScope: playerProfileMatchScope,
  compareId: playerProfileCompareId,
  compareLists: [...playerProfileCompareOpenLists],
  scrollTop: getPlayerProfileShellScrollTop(),
  presentation: playerProfilePresentation,
  presentationPreference: playerProfilePresentationPreference,
  activeId: playerProfileActiveId,
  forceModal: playerProfileForceModal
});
window.PadelLigaGetPlayerProfileDetailContext = () => {
  const profile = document.getElementById('player-profile-dialog');
  if (!profile?.open || !['match-list', 'embedded-match-list'].includes(playerProfilePanelOrigin)) return null;
  return {
    active: true,
    origin: playerProfilePanelOrigin,
    presentation: playerProfilePresentation,
    presentationPreference: playerProfilePresentationPreference || playerProfilePresentation,
    panelAvailable: playerProfilePanelOrigin === 'embedded-match-list'
      ? playerProfileEmbeddedPanelAvailable
      : hasPlayerProfilePanelSpace(),
    returnContext: playerProfileReturnContext
  };
};
window.PadelLigaRestorePlayerProfile = snapshot => {
  const profile = document.getElementById('player-profile-dialog');
  if (!snapshot?.data || !profile) return;
  ++playerProfileRequestId;
  playerProfileActiveId = snapshot.activeId || snapshot.data.identity?.id || null;
  playerProfilePresentationPreference = ['panel', 'modal'].includes(snapshot.presentationPreference)
    ? snapshot.presentationPreference
    : null;
  playerProfileForceModal = Boolean(snapshot.forceModal);
  playerProfileLastTrigger = playerProfileLastTrigger?.isConnected ? playerProfileLastTrigger : document.activeElement;
  movePlayerProfileDialog(shouldUsePlayerProfilePanel() ? 'panel' : 'modal', {
    reopen: true,
    scrollTop: snapshot.scrollTop || 0,
    restoreTriggerFocus: shouldUsePlayerProfilePanel()
  });
  renderPlayerProfile(snapshot.data);
  playerProfileExpanded = snapshot.expanded;
  playerProfileMatchScope = snapshot.matchScope === 'upcoming' ? 'upcoming' : 'past';
  playerProfileCompareId = snapshot.compareId || null;
  (snapshot.compareLists || []).forEach(list => playerProfileCompareOpenLists.add(list));
  renderPlayerProfileCompare(snapshot.data);
  renderPlayerProfileHistory();
  requestAnimationFrame(() => {
    const shell = profile.querySelector('.player-profile-shell');
    if (shell) shell.scrollTop = snapshot.scrollTop || 0;
  });
};
window.PadelLigaClosePlayerProfile = options => closePlayerProfile(options);
window.PadelLigaReconcilePlayerProfile = reconcilePlayerProfilePresentation;
window.PadelLigaSetEmbeddedPlayerProfilePanelAvailability = available => {
  if (playerProfilePanelOrigin !== 'embedded-match-list') return;
  playerProfileEmbeddedPanelAvailable = Boolean(available);
  reconcilePlayerProfilePresentation();
};

function finalizePlayerProfileClose({ restoreFocus = true } = {}) {
  const dialog = document.getElementById('player-profile-dialog');
  const closesMatchListPanel = playerProfilePanelOrigin === 'match-list';
  if (dialog?.open) dialog.close();
  dialog?.classList.remove('is-closing', 'is-detail-panel-swap');
  document.body.classList.remove('player-profile-panel-open');
  delete document.body.dataset.playerProfilePanelContext;
  document.body.style.removeProperty('--ranking-profile-split-left');
  if (closesMatchListPanel) {
    document.body.classList.remove('match-statistics-panel-open');
    document.body.style.removeProperty('--match-statistics-split-left');
  }
  const modalHost = document.getElementById('player-profile-modal-host');
  if (dialog && modalHost && dialog.parentElement !== modalHost) modalHost.append(dialog);
  playerProfilePresentation = 'modal';
  playerProfilePresentationPreference = null;
  if (dialog) dialog.dataset.presentation = 'modal';
  arrangePlayerProfileContent('modal');
  playerProfileChart?.destroy();
  playerProfileChart = null;
  playerProfileData = null;
  playerProfileActiveId = null;
  playerProfileForceModal = false;
  playerProfilePanelOrigin = null;
  playerProfileReturnContext = null;
  playerProfileEmbeddedPanelAvailable = false;
  updatePlayerProfilePresentationToggle();
  updatePlayerProfileRankingHighlights();
  const status = document.getElementById('player-profile-panel-status');
  if (status) status.textContent = '';
  if (restoreFocus) playerProfileLastTrigger?.focus?.({ preventScroll: true });
}

function closePlayerProfile(options = {}) {
  if (!options.fromHistory && window.PadelMatchStatistics?.closeProfile()) return;
  const dialog = document.getElementById('player-profile-dialog');
  if (!dialog?.open) return;
  if (playerProfileCloseTimer) return;
  const imageZoom = document.getElementById('player-profile-image-zoom');
  if (imageZoom?.open) imageZoom.close();
  // Schließen beendet den gesamten Profilverlauf; den sichtbaren Abschluss übernimmt der Verlaufs-Handler.
  const historySteps = options.fromHistory ? 0 : getPlayerProfileHistorySteps();
  if (historySteps && !options.immediate) {
    playerProfileHistoryClose = { restoreFocus: options.restoreFocus };
    window.history.go(-historySteps);
    return;
  }
  if (historySteps) window.history.go(-historySteps);
  ++playerProfileRequestId;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (playerProfilePresentation !== 'panel' || options.immediate || (options.fromHistory && !options.animate) || reduceMotion) {
    finalizePlayerProfileClose({ restoreFocus: options.restoreFocus !== false });
    return;
  }
  dialog.classList.add('is-closing');
  document.body.classList.remove('player-profile-panel-open');
  if (playerProfilePanelOrigin === 'match-list') {
    document.body.classList.remove('match-statistics-panel-open');
  }
  playerProfileCloseTimer = setTimeout(() => {
    playerProfileCloseTimer = null;
    finalizePlayerProfileClose({ restoreFocus: options.restoreFocus !== false });
  }, PLAYER_PROFILE_PANEL_TRANSITION_MS);
}

document.addEventListener('pointerover', event => {
  if (event.pointerType !== 'mouse') return;
  const playerToggleControl = event.target.closest('[data-player-toggle-id]');
  if (playerToggleControl) setHoveredEloChartPlayers([playerToggleControl.dataset.playerToggleName]);
  const companyToggleControl = event.target.closest('[data-company-toggle]');
  if (companyToggleControl) {
    setHoveredEloChartPlayers(getStatisticsCompanyPlayers(companyToggleControl.dataset.companyToggle).map(player => player.name));
  }
});

document.addEventListener('pointerout', event => {
  if (event.pointerType !== 'mouse') return;
  const playerToggleControl = event.target.closest('[data-player-toggle-id]');
  if (playerToggleControl && !playerToggleControl.contains(event.relatedTarget)) setHoveredEloChartPlayers();
  const companyToggleControl = event.target.closest('[data-company-toggle]');
  if (companyToggleControl && !companyToggleControl.contains(event.relatedTarget)) setHoveredEloChartPlayers();
});

document.addEventListener('click', event => {
  const helpTooltipAnchor = event.target.closest('[data-help-tooltip-anchor]');
  if (helpTooltipAnchor) {
    const wrapper = helpTooltipAnchor.closest('.th-help-wrap');
    const willOpen = !wrapper?.classList.contains('is-open');
    closePinnedHelpTooltips(wrapper);
    positionHelpTooltip(helpTooltipAnchor);
    wrapper?.classList.toggle('is-open', willOpen);
    helpTooltipAnchor.setAttribute('aria-expanded', String(willOpen));
    if (!willOpen) helpTooltipAnchor.blur();
    return;
  }
  closePinnedHelpTooltips();

  const profileComparePicker = document.querySelector('[data-profile-compare-picker].open');
  if (profileComparePicker && !profileComparePicker.contains(event.target)) setPlayerProfileComparePickerOpen(false);

  const profileCompareToggle = event.target.closest('[data-profile-compare-toggle]');
  if (profileCompareToggle) {
    setPlayerProfileComparePickerOpen(!profileCompareToggle.closest('[data-profile-compare-picker]').classList.contains('open'));
    return;
  }

  const profileCompareListToggle = event.target.closest('[data-profile-compare-list]');
  if (profileCompareListToggle) {
    const list = profileCompareListToggle.dataset.profileCompareList;
    if (!playerProfileCompareOpenLists.delete(list)) playerProfileCompareOpenLists.add(list);
    renderPlayerProfileCompareResult();
    document.querySelector(`[data-profile-compare-list="${list}"]`)?.focus({ preventScroll: true });
    return;
  }

  const profileCompareOption = event.target.closest('[data-profile-compare-value]');
  if (profileCompareOption) {
    selectPlayerProfileCompare(profileCompareOption.dataset.profileCompareValue);
    return;
  }

  const playerProfileOpenControl = event.target.closest('[data-player-profile-id]');
  if (playerProfileOpenControl) {
    const playerProfileRow = playerProfileOpenControl.matches(PLAYER_PROFILE_ROW_SELECTOR)
      ? playerProfileOpenControl
      : null;
    const rowClickHitsControl = playerProfileRow && event.target.closest(
      'a, button, input, select, textarea, summary, [role="button"], [data-form-match-id], [data-help-tooltip-anchor]'
    );
    if (!playerProfileRow || !rowClickHitsControl) {
      openPlayerProfile(playerProfileOpenControl.dataset.playerProfileId, playerProfileOpenControl);
      return;
    }
  }

  const playerProfilePresentationToggle = event.target.closest('[data-player-profile-presentation-toggle]');
  if (playerProfilePresentationToggle) {
    togglePlayerProfilePresentation();
    return;
  }

  const playerProfileShowAllControl = event.target.closest('[data-player-profile-show-all]');
  if (playerProfileShowAllControl) {
    playerProfileExpanded = true;
    renderPlayerProfileHistory();
    return;
  }

  const playerProfileMatchScopeControl = event.target.closest('[data-player-profile-match-scope]');
  if (playerProfileMatchScopeControl) {
    const scope = playerProfileMatchScopeControl.dataset.playerProfileMatchScope;
    if (scope !== playerProfileMatchScope) {
      playerProfileMatchScope = scope;
      renderPlayerProfileHistory();
    }
    return;
  }

  const noticeDismissControl = event.target.closest('[data-dismiss-notice]');
  if (noticeDismissControl) {
    dismissNotice();
    return;
  }

  const seasonToggle = event.target.closest('[data-season-toggle]');
  if (seasonToggle) {
    toggleSeasonMenu();
    return;
  }

  const seasonOption = event.target.closest('[data-season-id]');
  if (seasonOption) {
    selectSeason(seasonOption.dataset.seasonId);
    return;
  }

  const viewerToggle = event.target.closest('[data-viewer-toggle]');
  if (viewerToggle) {
    toggleViewerMenu();
    return;
  }

  const viewerOption = event.target.closest('[data-viewer-id]');
  if (viewerOption) {
    selectViewer(viewerOption.dataset.viewerId);
    return;
  }

  const navControl = event.target.closest('[data-nav-target], nav [data-section]');
  if (navControl) {
    if (navControl.matches('a') && (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
    event.preventDefault();
    const tabTarget = navControl.closest('nav.site-nav') ? navControl.dataset.section : null;
    if (tabTarget && isMobileViewport() && document.getElementById(tabTarget)?.classList.contains('active')) {
      // Wie in Apps führt erneutes Antippen des aktiven Tabs an den Anfang des Bereichs.
      window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      return;
    }
    nav(navControl.dataset.navTarget || navControl.dataset.section,
      navControl.matches('nav [data-section]') ? navControl : null, { hash: navControl.hash });
    return;
  }

  const matchScopeControl = event.target.closest('[data-match-scope]');
  if (matchScopeControl) {
    setMatchScope(matchScopeControl.dataset.matchScope);
    return;
  }

  const matchSortControl = event.target.closest('[data-match-sort]');
  if (matchSortControl) {
    setMatchSort(matchSortControl.dataset.matchSort);
    return;
  }

  const rankingSortControl = event.target.closest('button[data-ranking-sort]');
  if (rankingSortControl) {
    setRankingSort(rankingSortControl.dataset.rankingSort);
    return;
  }

  const rankingViewControl = event.target.closest('button[data-ranking-view]');
  if (rankingViewControl) {
    setRankingView(rankingViewControl.dataset.rankingView);
    return;
  }

  const allTimeRankingSortControl = event.target.closest('[data-all-time-ranking-sort]');
  if (allTimeRankingSortControl) {
    setAllTimeRankingSort(allTimeRankingSortControl.dataset.allTimeRankingSort);
    return;
  }

  const allTimeRankingScopeControl = event.target.closest('[data-all-time-ranking-scope]');
  if (allTimeRankingScopeControl) {
    setAllTimeRankingScope(allTimeRankingScopeControl.dataset.allTimeRankingScope);
    return;
  }

  const allTimeRankingViewControl = event.target.closest('[data-all-time-ranking-view]');
  if (allTimeRankingViewControl) {
    setAllTimeRankingView(allTimeRankingViewControl.dataset.allTimeRankingView);
    return;
  }

  const drawLuckEloModeControl = event.target.closest('[data-draw-luck-elo-mode]');
  if (drawLuckEloModeControl) {
    setDrawLuckEloMode(drawLuckEloModeControl.dataset.drawLuckEloMode);
    return;
  }

  const statisticsModeControl = event.target.closest('[data-statistics-mode]');
  if (statisticsModeControl) {
    void setStatisticsMode(statisticsModeControl.dataset.statisticsMode);
    return;
  }

  const articleControl = event.target.closest('[data-toggle-article]');
  if (articleControl) {
    const expanded = articleControl.getAttribute('aria-expanded') === 'false';
    const body = setArticleExpanded(articleControl, expanded);
    if (expanded) {
      body.focus({ preventScroll: true });
    } else {
      const card = articleControl.closest('.info-anchor') || body.parentElement;
      card.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
    return;
  }

  if (event.target.closest('[data-menu-back]')) {
    swipeBackToMenu(document.querySelector('main > .section.active')?.id);
    return;
  }

  const infoMenuControl = event.target.closest('[data-info-menu-toggle]');
  if (infoMenuControl) {
    setInfoMenuExpanded(infoMenuControl.getAttribute('aria-expanded') !== 'true');
    return;
  }

  const infoMenuLink = event.target.closest('#info-menu a');
  if (infoMenuLink) {
    event.preventDefault();
    const targetId = decodeURIComponent(infoMenuLink.hash.slice(1));
    const target = targetId ? document.getElementById(targetId) : null;
    setInfoMenuExpanded(false);
    if (target) {
      const pinned = infoMenuLink.classList.contains('info-menu-padelpost-link') && !isMobileViewport()
        ? document.querySelector('#info-menu a.is-sub') : infoMenuLink;
      pinnedInfoMenuHash = pinned?.hash || null;
      syncInfoMenu();
      const url = new URL(window.location.href);
      url.hash = infoMenuLink.hash;
      const address = `${url.pathname}${url.search}${url.hash}`;
      // Mobil bleibt die Infoseite ein einziger Zurück-Schritt, damit Zurück direkt ins Menü führt.
      if (isMobileViewport()) window.history.replaceState(window.history.state, '', address);
      else window.history.pushState(null, '', address);
      target.scrollIntoView();
    }
    return;
  }

  const chartToggleAllControl = event.target.closest('[data-chart-toggle-all]');
  if (chartToggleAllControl) {
    toggleAll(chartToggleAllControl.dataset.chartToggleAll === 'true');
    return;
  }

  const companyToggleControl = event.target.closest('[data-company-toggle]');
  if (companyToggleControl) {
    toggleCompany(companyToggleControl.dataset.companyToggle);
    return;
  }

  const calculatorResetControl = event.target.closest('[data-calculator-reset]');
  if (calculatorResetControl) {
    if (calculatorResetControl.dataset.calculatorReset === 'final-four') {
      finalFourCalculatorResults = new Map();
      activeCalculatorMatchId = null;
      withCalculatorNumberMotion(() => {
        renderFinalFourCalculator();
        renderFinalFourCalculatorRanking();
      });
      syncCalculatorActiveMatchCard();
    } else resetCalculator();
    return;
  }

  const finalFourOutcome = event.target.closest('[data-final-four-score]');
  if (finalFourOutcome) {
    const matchId = finalFourOutcome.dataset.calculatorMatchId;
    getCalculatorEntry(matchId).set1 = finalFourOutcome.dataset.finalFourScore.split(':');
    setActiveCalculatorMatch(matchId, false);
    syncCalculatorScoreInputs(matchId);
    withCalculatorNumberMotion(() => {
      renderCalculatorMatchStatus(matchId);
      renderFinalFourCalculatorRanking();
    });
    return;
  }

  const calculatorAutoTipControl = event.target.closest('[data-calculator-autotip]');
  if (calculatorAutoTipControl) {
    setCalculatorAutoTip(!calculatorAutoTip);
    return;
  }

  const calculatorEloModeControl = event.target.closest('[data-calculator-elo-mode]');
  if (calculatorEloModeControl) {
    setCalculatorEloMode(calculatorEloModeControl.dataset.calculatorEloMode);
    return;
  }

  const calculatorStepControl = event.target.closest('[data-calculator-step]');
  if (calculatorStepControl) {
    stepCalculatorScore(calculatorStepControl);
    return;
  }

  const calculatorPresetControl = event.target.closest('[data-calculator-preset-team]');
  if (calculatorPresetControl) {
    applyCalculatorStraightSetsPreset(
      calculatorPresetControl.dataset.calculatorMatchId,
      Number(calculatorPresetControl.dataset.calculatorPresetTeam)
    );
    return;
  }

  const playerToggleControl = event.target.closest('[data-player-toggle-id]');
  if (playerToggleControl) {
    toggleP(
      playerToggleControl.dataset.playerToggleId,
      Number(playerToggleControl.dataset.playerToggleIndex),
      playerToggleControl
    );
    return;
  }

  const picker = document.getElementById('viewer-picker');
  if (picker && !picker.contains(event.target)) closeViewerMenu();
  const seasonPicker = document.getElementById('season-picker');
  if (seasonPicker && !seasonPicker.contains(event.target)) closeSeasonMenu();
});

document.addEventListener('input', event => {
  const viewerSearchInput = event.target.closest('[data-viewer-search]');
  if (viewerSearchInput) {
    filterViewerOptions(viewerSearchInput.value);
    return;
  }

  const profileCompareSearch = event.target.closest('[data-profile-compare-search]');
  if (profileCompareSearch) {
    filterPlayerProfileCompareOptions(profileCompareSearch.value);
    return;
  }

  const calculatorScoreInput = event.target.closest('[data-calculator-score]');
  if (!calculatorScoreInput) return;

  updateCalculatorScore(calculatorScoreInput);
});

document.addEventListener('pointerdown', event => {
  const calculatorScoreControl = event.target.closest('[data-calculator-score], [data-calculator-step]');
  if (calculatorScoreControl) {
    window.PadelScoreInput.setActivePair(calculatorScoreControl.closest('.score-counter-pair'));
  } else if (!event.target.closest('[data-result-score], [data-result-score-step]')) {
    window.PadelScoreInput.setActivePair(null);
  }

  const calculatorScoreInput = event.target.closest('[data-calculator-score]');
  if (!calculatorScoreInput) return;

  clearCalculatorScoreInput(calculatorScoreInput);
  setActiveCalculatorMatch(calculatorScoreInput.dataset.calculatorMatchId);
});

document.addEventListener('mouseover', event => {
  const helpIcon = event.target.closest('.help-icon, [data-help-tooltip-anchor]');
  if (helpIcon) positionHelpTooltip(helpIcon);

  const formChip = event.target.closest('[data-form-match-id]');
  if (formChip) showFormTooltip(formChip);
});

document.addEventListener('mouseout', event => {
  const formChip = event.target.closest('[data-form-match-id]');
  if (formChip && !formChip.contains(event.relatedTarget)) hideFormTooltip();
});

document.addEventListener('focusin', event => {
  const helpIcon = event.target.closest('.help-icon, [data-help-tooltip-anchor]');
  if (helpIcon) positionHelpTooltip(helpIcon);

  const calculatorScoreControl = event.target.closest('[data-calculator-score], [data-calculator-step]');
  if (calculatorScoreControl) window.PadelScoreInput.setActivePair(calculatorScoreControl.closest('.score-counter-pair'));

  const calculatorScoreInput = event.target.closest('[data-calculator-score]');
  if (calculatorScoreInput) {
    clearCalculatorScoreInput(calculatorScoreInput);
    setActiveCalculatorMatch(calculatorScoreInput.dataset.calculatorMatchId);
  }

  const formChip = event.target.closest('[data-form-match-id]');
  if (formChip) showFormTooltip(formChip);
});

document.addEventListener('focusout', event => {
  const formChip = event.target.closest('[data-form-match-id]');
  if (formChip) hideFormTooltip();
});

document.addEventListener('keydown', event => {
  const playerProfileRow = event.target.closest(PLAYER_PROFILE_ROW_SELECTOR);
  if (event.target === playerProfileRow && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    openPlayerProfile(playerProfileRow.dataset.playerProfileId, playerProfileRow);
    return;
  }

  const profileCompareSearch = event.target.closest('[data-profile-compare-search]');
  if (profileCompareSearch) {
    const visibleOptions = [...document.querySelectorAll('[data-profile-compare-value]')]
      .filter(option => !option.hidden);
    if (event.key === 'Escape') {
      event.preventDefault();
      setPlayerProfileComparePickerOpen(false);
      document.querySelector('[data-profile-compare-toggle]')?.focus({ preventScroll: true });
      return;
    }
    if (event.key === 'ArrowDown' && visibleOptions.length) {
      event.preventDefault();
      visibleOptions[0].focus();
      return;
    }
    if (event.key === 'Enter' && profileCompareSearch.value && visibleOptions.length) {
      event.preventDefault();
      selectPlayerProfileCompare(visibleOptions[0].dataset.profileCompareValue);
      return;
    }
  }

  const viewerSearchInput = event.target.closest('[data-viewer-search]');
  if (viewerSearchInput) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeViewerMenu();
      if (!document.querySelector('[data-viewer-toggle]')?.closest('[inert]')) {
        document.querySelector('[data-viewer-toggle]')?.focus({ preventScroll: true });
      }
      return;
    }
    const visibleOptions = [...document.querySelectorAll('#viewer-menu [data-viewer-id]')]
      .filter(option => !option.hidden);
    if (event.key === 'ArrowDown' && visibleOptions.length) {
      event.preventDefault();
      visibleOptions[0].focus();
      return;
    }
    if (event.key === 'Enter' && viewerSearchInput.value && visibleOptions.length) {
      event.preventDefault();
      selectViewer(visibleOptions[0].dataset.viewerId);
      return;
    }
  }

  if (event.key === 'Enter' && event.target.matches('[data-calculator-score]')) {
    event.preventDefault();
    return;
  }
  if (event.key === 'Escape') {
    const openPickerToggle = document.querySelector('.viewer-picker.open [data-viewer-toggle], .season-picker.open [data-season-toggle]');
    closeViewerMenu();
    closeSeasonMenu();
    openPickerToggle?.focus({ preventScroll: true });
    closePinnedHelpTooltips();
    hideFormTooltip();
  }
});

function setMatchScope(scope) {
  matchScope = ['all', 'open', 'mine'].includes(scope) ? scope : 'all';
  if (matchScope === 'mine' && !isParticipantView()) matchScope = 'all';
  renderPartien();
}

function updateMatchScopeToggle() {
  const toggle = document.getElementById('match-scope-toggle');
  if (!toggle) return;

  const buttons = toggle.querySelectorAll('button');
  const canFilter = isParticipantView();
  if (!canFilter && matchScope === 'mine') matchScope = 'all';

  buttons[0].classList.toggle('active', matchScope === 'all');
  buttons[1].classList.toggle('active', matchScope === 'open');
  buttons[2].classList.toggle('active', matchScope === 'mine');
  buttons[2].disabled = !canFilter;
}

function setMatchSort(mode) {
  const nextMode = mode === 'date' ? 'date' : 'matchday';
  // Ein erneuter Klick dreht die Richtung um, ein Wechsel beginnt wieder aufsteigend.
  matchSortDescending = nextMode === matchSortMode && !matchSortDescending;
  matchSortMode = nextMode;
  renderPartien({ animateSort: true });
}

function updateMatchSortToggle() {
  const toggle = document.getElementById('match-sort-toggle');
  if (!toggle) return;

  toggle.dataset.sortDirection = matchSortDescending ? 'descending' : 'ascending';
  toggle.querySelectorAll('button').forEach(button => {
    const isActive = button.dataset.matchSort === matchSortMode;
    button.classList.toggle('active', isActive);
    button.setAttribute('aria-pressed', String(isActive));
    if (isActive) button.setAttribute('aria-label', `${button.textContent.trim()}, ${matchSortDescending ? 'absteigend' : 'aufsteigend'}`);
    else button.removeAttribute('aria-label');
  });
}

function applyMatchSortDirection(items) {
  return matchSortDescending ? [...items].reverse() : items;
}

function setRankingSort(mode) {
  const nextMode = ['games', 'wins', 'points', 'diff', 'elo', 'form', 'winrate', 'draw-factor'].includes(mode)
    ? mode
    : 'points';
  if (nextMode === rankingSortMode) return;
  rankingSortMode = nextMode;
  renderRanking();
}

function updateRankingSortHeaders() {
  updateSortHeaders('#ranking-table [data-ranking-sort]', 'rankingSort', rankingSortMode, rankingSortMode === 'draw-factor' ? 'ascending' : 'descending');
}

function setRankingView(mode) {
  rankingViewMode = mode === 'expanded' ? 'expanded' : 'compact';
  renderRanking();
}

function updateRankingViewToggle() {
  const toggle = document.getElementById('ranking-view-toggle');
  if (!toggle) return;

  const buttons = toggle.querySelectorAll('button');
  buttons[0].classList.toggle('active', rankingViewMode === 'compact');
  buttons[1].classList.toggle('active', rankingViewMode === 'expanded');
}

function setAllTimeRankingView(mode) {
  allTimeRankingViewMode = mode === 'expanded' ? 'expanded' : 'compact';
  renderAllTimeRanking();
}

function setAllTimeRankingSort(mode) {
  const nextMode = ['games', 'wins', 'points', 'average', 'diff'].includes(mode) ? mode : 'points';
  if (nextMode === allTimeRankingSortMode) return;
  allTimeRankingSortMode = nextMode;
  renderAllTimeRanking();
}

function setAllTimeRankingScope(scope) {
  const nextScope = ALL_TIME_RANKING_SCOPES.includes(scope) ? scope : 'league';
  if (nextScope === allTimeRankingScope) return;
  allTimeRankingScope = nextScope;
  window.PadelNumberMotion.update(document.getElementById('all-time-ranking-body'), renderAllTimeRanking);
}

function updateAllTimeRankingViewToggle() {
  const toggle = document.getElementById('all-time-ranking-view-toggle');
  if (!toggle) return;

  const buttons = toggle.querySelectorAll('button');
  buttons[0].classList.toggle('active', allTimeRankingViewMode === 'compact');
  buttons[1].classList.toggle('active', allTimeRankingViewMode === 'expanded');
}

// ── NAV ───────────────────────────────────────────────────────────
function invalidateSections(ids = ['start', 'rangliste', 'partien', 'rechner', 'verlauf', 'infos']) {
  ids.forEach(id => renderedSections.delete(id));
}

function ensureSectionRendered(id) {
  if (!appReady || !PADEL_DATA || renderedSections.has(id)) return;
  const renderers = {
    start: renderHome,
    rangliste: renderRanking,
    partien: renderPartien,
    rechner: renderCalculator,
    verlauf: renderStatistik,
    infos: renderInfos
  };
  const render = renderers[id];
  if (!render) return;
  render();
  renderedSections.add(id);
}

function renderActiveSection() {
  const id = document.querySelector('main > .section.active')?.id;
  ensureSectionRendered(id);
  if (appReady && id === 'verlauf') initChart();
  if (id === 'start' || id === 'infos') scheduleArticleExcerptFit();
  syncInfoMenu();
}

function rememberSectionHistory(scrollY = window.scrollY) {
  const state = window.history.state || {};
  window.history.replaceState({ ...state, sectionScrollY: scrollY }, '', window.location.href);
}

function updateSectionLinks() {
  document.querySelectorAll('nav a[data-section]').forEach(link => {
    link.href = window.PadelSeasonRouting.getSectionUrl(selectedSeason.id, link.dataset.section).href;
  });
}

function syncSectionWithHistory() {
  if (!appReady || isDetailEmbed) return;
  const state = window.history.state || {};
  if (state.playerProfile || state.matchStatistics || state.liveMatchId || state.mobileDialogPage) return;
  const section = state.leagueSection || window.PadelSeasonRouting.getRequestedSection();
  nav(section, null, { updateUrl: false });
  if (Number.isFinite(state.sectionScrollY)) {
    requestAnimationFrame(() => window.scrollTo({ top: state.sectionScrollY, behavior: 'instant' }));
  }
}

function nav(id, el, { updateUrl = true, replaceHistory = false, hash = '' } = {}) {
  const target = document.getElementById(id);
  if (!target || target.hidden) return;
  const previousSection = document.querySelector('main > .section.active')?.id;
  const leavesDetail = Boolean(window.history.state?.playerProfile || window.history.state?.matchStatistics);
  if (updateUrl && leavesDetail && previousSection === id) return;
  // Vor dem Umschalten messen: Ein noch nicht gerenderter Bereich verkürzt die Seite kurzzeitig.
  const navigationPinned = isNavigationPinned();
  const previousScrollY = window.scrollY;
  const panelContext = getPlayerProfilePanelContext()?.id;
  const keepsPanelContext = (panelContext === 'ranking' && id === 'rangliste')
    || (panelContext === 'all-time-ranking' && id === 'verlauf');
  const profileBelongsToMatchDetail = panelContext === 'match-statistics' && window.PadelMatchStatistics?.active;
  if (!keepsPanelContext && !profileBelongsToMatchDetail && playerProfilePresentation === 'panel') {
    closePlayerProfile({ immediate: true, restoreFocus: false, fromHistory: true });
  }
  if (id !== 'partien' && window.PadelMatchStatistics?.active) {
    window.PadelMatchStatistics.restore();
  }
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('nav [data-section]').forEach(b => b.classList.remove('active'));
  target.classList.add('active');
  const activeButton = el || document.querySelector(`nav [data-section="${id}"]`);
  if (activeButton) activeButton.classList.add('active');
  document.querySelectorAll('nav a[data-section]').forEach(link => {
    if (link.dataset.section === id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (updateUrl && appReady && !isDetailEmbed && Object.hasOwn(window.PadelSeasonRouting.SECTION_PATHS, id)) {
    const url = window.PadelSeasonRouting.getSectionUrl(selectedSeason.id, id, { preserveSearch: true, preserveHash: id === 'infos' });
    if (hash) url.hash = hash;
    window.PadelSeasonRouting.ensureDocumentBase(url);
    rememberSectionHistory(previousScrollY);
    const method = previousSection === id || leavesDetail || replaceHistory ? 'replaceState' : 'pushState';
    // Aus dem Menü geöffnete Bereiche merken sich den Rückweg, damit Zurück-Wischen den Eintrag wieder verlässt.
    const menuReturn = method === 'pushState' && previousSection === 'menu';
    window.history[method]({ leagueSection: id, ...(menuReturn ? { menuReturn } : {}) }, '', url);
  }
  renderActiveSection();
  // Seiten unter „Menü“ gleiten beim Öffnen von rechts herein; der Rückweg läuft umgekehrt.
  if (updateUrl && previousSection === 'menu' && isMobileViewport() && document.querySelector(`#menu a[data-section="${id}"]`)) {
    window.PadelSwipeGesture?.animateIn(target, 1);
  }
  if (id === 'start' && previousSection !== id) window.PadelHomeMatchday?.refreshHallCodes();
  if (hash) revealSearchTarget();
  else if (navigationPinned || id === 'detail-view') scrollToTopInstantly();
}

async function openLiveTicker(matchId, options = {}) {
  if (!matchId) return;
  if (window.PadelMatchStatistics?.active) window.PadelMatchStatistics.restore();
  const targetSeasonId = String(normalizeSeasonId(options.seasonId) || '');
  if (targetSeasonId && targetSeasonId !== String(selectedSeason?.id || '')) {
    const url = window.PadelSeasonRouting.getLiveUrl(
      targetSeasonId,
      matchId,
      options.view === 'overview' ? 'overview' : 'match',
      { preserveSearch: true, preserveHash: true }
    );
    window.location.assign(url);
    return;
  }
  const dialog = document.getElementById('detail-view-dialog');
  if (!dialog) return;
  if (!dialog.open) {
    liveTickerReturnState = {
      trigger: document.activeElement,
      scrollY: window.scrollY
    };
    document.getElementById('final-four-view-switcher').innerHTML = '';
    document.getElementById('detail-view-body').innerHTML = '<div class="hint">Der Liveticker wird geladen …</div>';
    dialog.showModal();
  }
  const seasonLabel = document.getElementById('detail-view-context');
  if (seasonLabel) seasonLabel.textContent = selectedSeason?.label || PADEL_DATA?.label || '';
  await window.PadelLiveTicker?.load(matchId, {
    updateUrl: options.updateUrl !== false,
    view: options.view === 'overview' ? 'overview' : 'match'
  });
}

function closeLiveTicker(options = {}) {
  if (window.PadelMatchStatistics?.active) {
    if (!options.fromHistory) {
      if (isDetailEmbed) postToDetailEmbedParent({ type: 'padel:detail-closed' });
      window.PadelMatchStatistics.close();
    }
    return;
  }
  const liveRoute = window.PadelSeasonRouting.getRequestedLiveRoute(PADEL_DATA?.matches || []);
  if (!options.fromHistory && liveRoute) {
    window.history.back();
    return;
  }
  window.PadelLiveTicker?.close();
  const dialog = document.getElementById('detail-view-dialog');
  if (dialog?.open) dialog.close();
  const returnState = liveTickerReturnState;
  liveTickerReturnState = null;
  if (returnState) {
    const root = document.documentElement;
    root.classList.add('instant-scroll');
    window.scrollTo(0, returnState.scrollY);
    requestAnimationFrame(() => {
      root.classList.remove('instant-scroll');
      if (returnState.trigger?.isConnected) returnState.trigger.focus({ preventScroll: true });
    });
  }
}

window.PadelLigaOpenLiveTicker = openLiveTicker;
window.PadelLigaCloseLiveTicker = closeLiveTicker;

function isNavigationPinned() {
  // Mobil liegt die Navigation unten; ein Bereichswechsel beginnt dort am Inhaltsanfang, sobald darunter gescrollt ist.
  if (isMobileViewport()) return window.scrollY > (document.querySelector('.site-header')?.offsetHeight || 0);
  const navigation = document.querySelector('.site-app-bar');
  return Boolean(navigation) && navigation.getBoundingClientRect().top <= 1;
}

function scrollToTopInstantly() {
  const root = document.documentElement;
  const navigation = document.querySelector('.site-nav');
  const header = document.querySelector('.site-header');
  const targetTop = isMobileViewport() ? header?.offsetHeight || 0 : 0;

  if (!navigation) return;

  root.classList.add('instant-scroll');
  window.scrollTo(0, targetTop);
  root.scrollTop = targetTop;
  document.body.scrollTop = targetTop;
  requestAnimationFrame(() => {
    root.classList.remove('instant-scroll');
  });
}

// ── RANKING ───────────────────────────────────────────────────────
function getPlayerStats(player, matches = PADEL_DATA.matches) {
  const credited = team => team.rankingIds ? team.rankingIds.includes(player.id) : team.spieler.includes(player.name);
  const played = matches.filter(m =>
    countsForRanking(m) &&
    m.sieger !== null &&
    (credited(m.team1) || credited(m.team2))
  );
  let siege = 0, punkte = 0, spielDiff = 0, myGames = 0, oppGames = 0, saetzeDiff = 0;
  played.forEach(m => {
    const inT1 = credited(m.team1);
    const won = (inT1 && m.sieger === 1) || (!inT1 && m.sieger === 2);
    const [s1, s2] = m.saetze.split(':').map(Number);
    const mySetCount = inT1 ? s1 : s2;
    const oppSetCount = inT1 ? s2 : s1;
    saetzeDiff += mySetCount - oppSetCount;
    if (mySetCount === 2 && oppSetCount === 0) punkte += 3;
    else if (mySetCount === 2 && oppSetCount === 1) punkte += 2;
    else if (mySetCount === 1 && oppSetCount === 2) punkte += 1;
    if (won) siege++;
    const [games1, games2] = getRegularGameTotals(m.ergebnis);
    const ownGames = inT1 ? games1 : games2;
    const otherGames = inT1 ? games2 : games1;
    myGames += ownGames;
    oppGames += otherGames;
    spielDiff += ownGames - otherGames;
  });
  return { partien: played.length, siege, punkte, spielDiff, gewonneneSpiele: myGames, saetzeDiff, spieleGV: played.length > 0 ? `${myGames}:${oppGames}` : '—' };
}

function getLatestPlayerElo(player) {
  const elo = getLatestPlayerEloValue(player);
  return elo ?? '—';
}

function getLatestPlayerEloValue(player) {
  if (player.currentElo !== null && player.currentElo !== undefined
    && Number.isFinite(Number(player.currentElo))) return Number(player.currentElo);

  const latestHistory = (player.history || [])
    .map((h, index) => ({ ...h, index, dateValue: new Date(h.matchAt || h.date).getTime() }))
    .filter(h => Number.isFinite(h.dateValue) && Number.isFinite(Number(h.elo)))
    .sort((a, b) => b.dateValue - a.dateValue || b.index - a.index)[0];

  return latestHistory ? Number(latestHistory.elo) : null;
}

function getMatchNumber(matchOrLabel) {
  const value = typeof matchOrLabel === 'string'
    ? matchOrLabel
    : matchOrLabel?.displayLabel || matchOrLabel?.id;
  const taggedNumber = String(value || '').match(/(?:partie|final)[\s_-]*(\d+)/i);
  const trailingNumber = String(value || '').match(/(\d+)\s*$/);
  const match = taggedNumber || trailingNumber;
  return match ? Number(match[1]) : 0;
}

function getMatchOrderKey(match) {
  const dateKey = toDateKey(match?.datum) || '9999-12-31';
  const minutes = getMatchTimeMinutes(match || {});
  const matchNumber = getMatchNumber(match);

  return `${dateKey}|${String(minutes).padStart(4, '0')}|${String(matchNumber).padStart(4, '0')}`;
}

function getHistoryOrderKey(historyEntry, data = PADEL_DATA) {
  const historyMatch = historyEntry.matchId
    ? data.matches.find(match => match.id === historyEntry.matchId)
    : null;
  if (historyMatch) return getMatchOrderKey(historyMatch);

  if (historyEntry.matchAt) return `${historyEntry.matchAt}|${historyEntry.matchId || ''}`;
  const dateKey = toDateKey(historyEntry.date) || '0000-00-00';
  return `${dateKey}|0000|0000`;
}

function getPlayerEloBeforeMatch(player, match, data = PADEL_DATA) {
  const matchHistory = (player.history || []).find(historyEntry =>
    historyEntry.matchId === match?.id
      && historyEntry.oldElo !== null
      && historyEntry.oldElo !== undefined
      && Number.isFinite(Number(historyEntry.oldElo))
  );
  if (matchHistory) return Number(matchHistory.oldElo);

  const matchOrderKey = getMatchOrderKey(match);
  const latestHistoryBeforeMatch = (player.history || [])
    .map((historyEntry, index) => ({
      ...historyEntry,
      index,
      orderKey: getHistoryOrderKey(historyEntry, data)
    }))
    .filter(historyEntry =>
      historyEntry.orderKey < matchOrderKey &&
      Number.isFinite(Number(historyEntry.elo))
    )
    .sort((a, b) => b.orderKey.localeCompare(a.orderKey) || b.index - a.index)[0];

  return latestHistoryBeforeMatch ? Number(latestHistoryBeforeMatch.elo) : null;
}

const TEAM_ELO_WEAKER_WEIGHT = 0.7;

function getWeightedTeamElo(teamElos) {
  const [weakerElo, strongerElo] = [...teamElos].sort((a, b) => a - b);

  return weakerElo * TEAM_ELO_WEAKER_WEIGHT + strongerElo * (1 - TEAM_ELO_WEAKER_WEIGHT);
}

function getMatchWinProbabilityFromElos(match, getEloValue, data = PADEL_DATA) {
  const playersByName = new Map(data.players.map(p => [p.name, p]));
  const team1 = match.team1.spieler.map(name => playersByName.get(name));
  const team2 = match.team2.spieler.map(name => playersByName.get(name));

  if (team1.some(p => !p) || team2.some(p => !p)) return null;

  const team1Elos = team1.map(player => getEloValue(player, match));
  const team2Elos = team2.map(player => getEloValue(player, match));

  if ([...team1Elos, ...team2Elos].some(elo => elo === null)) return null;

  const team1Expected = getEloExpectedScore(getWeightedTeamElo(team1Elos), getWeightedTeamElo(team2Elos));
  const team1Probability = Math.round(team1Expected * 100);

  return {
    team1: team1Probability,
    team2: 100 - team1Probability
  };
}

function getMatchWinProbability(match) {
  return getMatchWinProbabilityFromElos(match, getLatestPlayerEloValue);
}

function getHistoricalMatchWinProbability(match, data = PADEL_DATA) {
  return getMatchWinProbabilityFromElos(
    match,
    (player, historicalMatch) => getPlayerEloBeforeMatch(player, historicalMatch, data),
    data
  );
}

function renderFirmenRanking() {
  const firmen = ['Headsquare', 'Hanako', 'Envidual'];
  const stats = firmen.map(firma => {
    const players = PADEL_DATA.players.filter(p => p.firma === firma);
    let partien = 0, siege = 0, punkte = 0, spielDiff = 0;
    players.forEach(p => {
      const s = getPlayerStats(p);
      partien   += s.partien;
      siege     += s.siege;
      punkte    += s.punkte;
      spielDiff += s.spielDiff;
    });
    const pktPerTN = players.length > 0 ? (punkte / players.length) : 0;
    return { firma, teilnehmer: players.length, partien, siege, punkte, spielDiff, pktPerTN };
  });
  stats.sort((a, b) =>
    b.pktPerTN  - a.pktPerTN  ||
    b.spielDiff - a.spielDiff
  );
  document.getElementById('fr-meta').textContent = '3 Firmen';
  document.getElementById('fr-body').innerHTML = stats.map((f, i) => {
    return `<tr class="r${i+1} ${isSelectedViewerFirma(f.firma) ? 'viewer-highlight' : ''}">
      <td class="col-rank rank-position"><span class="rank-cell-inner"><span class="rank-main">${i+1}</span>${COMPANIES_WITH_LOGO.includes(f.firma) ? `<span class="ranking-avatar ranking-company-avatar">${renderCompanyIcon(f.firma)}</span>` : ''}</span></td>
      <td class="col-company"><span class="player-cell-inner"><span class="ranking-player-name"><span class="pname">${escapeHtml(f.firma)}</span></span></span></td>
      <td class="col-participants">${f.teilnehmer}</td>
      <td class="col-games">${f.partien}</td>
      <td class="col-points-per-player rank-score">${f.pktPerTN.toFixed(2)}</td>
      <td class="col-wins">${f.siege}</td>
      <td class="col-points">${f.punkte}</td>
      <td class="col-diff">${renderDiffValue(f.spielDiff, { played: f.partien > 0 })}</td>
    </tr>`;
  }).join('');
}

function getFinalFourMatches() {
  return PADEL_DATA.matches
    .filter(match => getMatchStage(match) === 'final-four')
    .sort(compareMatchesByNumber);
}

function getFinalFourDetailEntryMatchId(matches = getFinalFourMatches()) {
  if (matches.length !== 3 || !matches.every(hasAssignedMatchPlayers)) return null;

  const participantIds = new Set();
  for (const match of matches) {
    const matchParticipantIds = new Set([
      ...match.team1.playerIds,
      ...match.team2.playerIds
    ]);
    if (matchParticipantIds.size !== 4) return null;
    matchParticipantIds.forEach(playerId => participantIds.add(playerId));
  }

  return participantIds.size === 4 ? matches[0].id : null;
}

function getFinalFourPlayerNames(matches) {
  const preferredOrder = ['Erster', 'Zweiter', 'Dritter', 'Vierter'];
  const names = new Set(matches.flatMap(match => [
    ...match.team1.spieler,
    ...match.team2.spieler
  ]));

  return [
    ...preferredOrder.filter(name => names.has(name)),
    ...[...names].filter(name => !preferredOrder.includes(name))
  ];
}

function getSingleSetGameStats(match, playerName) {
  const score = String(match.ergebnis || '').match(/(\d+)\s*:\s*(\d+)/);
  if (!score) return { won: 0, lost: 0, diff: 0 };

  const teamIndex = getPlayerMatchTeamIndex({ name: playerName }, match);
  if (!teamIndex) return { won: 0, lost: 0, diff: 0 };

  const team1Games = Number(score[1]);
  const team2Games = Number(score[2]);
  const won = teamIndex === 1 ? team1Games : team2Games;
  const lost = teamIndex === 1 ? team2Games : team1Games;

  return { won, lost, diff: won - lost };
}

function getFinalFourStats(matches = getFinalFourMatches()) {
  const names = getFinalFourPlayerNames(matches);
  const leagueRanks = typeof getRankingPositionMap === 'function'
    ? getRankingPositionMap('points')
    : null;

  return {
    matches,
    stats: names.map((name, index) => {
      const playerMatches = matches.filter(match =>
        match.team1.spieler.includes(name) || match.team2.spieler.includes(name)
      );
      const playedMatches = playerMatches.filter(match => match.sieger !== null);
      const siege = playedMatches.filter(match => {
        const teamIndex = getPlayerMatchTeamIndex({ name }, match);
        return teamIndex && match.sieger === teamIndex;
      }).length;
      const gameStats = playedMatches.reduce((total, match) => {
        const game = getSingleSetGameStats(match, name);
        return {
          won: total.won + game.won,
          lost: total.lost + game.lost,
          diff: total.diff + game.diff
        };
      }, { won: 0, lost: 0, diff: 0 });

      return {
        name,
        seed: leagueRanks?.get(name) || index + 1,
        partien: playedMatches.length,
        siege,
        gamesWon: gameStats.won,
        gamesLost: gameStats.lost,
        diff: gameStats.diff,
        spieleGV: `${gameStats.won}:${gameStats.lost}`
      };
    }).sort((a, b) =>
      b.siege - a.siege ||
      b.diff - a.diff ||
      b.gamesWon - a.gamesWon ||
      a.seed - b.seed
    )
  };
}

function renderFinalFourRanking() {
  const body = document.getElementById('ff-body');
  const meta = document.getElementById('ff-meta');
  const note = document.getElementById('ff-ranking-note');
  const detailLink = document.getElementById('final-four-ranking-detail-link');
  if (!body || !meta) return;

  const { matches, stats } = getFinalFourStats();
  const detailEntryMatchId = getFinalFourDetailEntryMatchId(matches);
  const showSummerReplacement = normalizeSeasonId(PADEL_DATA.id) === '2026-sommer';
  meta.textContent = `${stats.length} Spieler`;
  if (note) {
    note.textContent = `Spiele: ${matches.length}  |  Sortierung: Siege · Spiel-Differenz · gewonnene Spiele · Ligaplatzierung`;
    if (showSummerReplacement) {
      const replacementNote = document.createElement('span');
      replacementNote.className = 'ranking-absence-note';
      replacementNote.textContent = '*Ludwig W. ist für Marco M. nachgerückt.';
      note.append(replacementNote);
    }
  }
  if (detailLink) {
    detailLink.hidden = !detailEntryMatchId;
    if (detailEntryMatchId) detailLink.dataset.liveOpenMatch = detailEntryMatchId;
    else delete detailLink.dataset.liveOpenMatch;
  }

  body.innerHTML = stats.map((player, index) => {
    const eloPlayer = PADEL_DATA.players.find(entry => entry.name === player.name);
    const replacementMark = showSummerReplacement && eloPlayer?.id === 'ludwig_w'
      ? '<span class="ranking-absence-mark"><span aria-hidden="true">*</span><span class="sr-only">, nachgerückt für Marco M.</span></span>'
      : '';

    const profilePlayerId = eloPlayer?.id || getPlayerIdByName(player.name);

    return `<tr class="r${index + 1} ${isSelectedPlayer(player.name) ? 'viewer-highlight' : ''}"${renderPlayerProfileRowAttributes({ id: profilePlayerId, name: player.name })}>
      <td class="col-rank rank-position"><span class="rank-cell-inner"><span class="rank-main">${index + 1}</span>${renderRankingAvatar(eloPlayer || { id: profilePlayerId })}</span></td>
      <td class="col-name"><span class="player-cell-inner"><span class="ranking-player-name">${renderPlayerProfileLink(player, 'pname')}${replacementMark}</span>${eloPlayer ? renderRankingCompanyBadge(eloPlayer) : ''}</span></td>
      <td class="col-wins rank-score">${player.siege}</td>
      <td class="col-gv">${player.spieleGV}</td>
      <td class="col-diff">${renderDiffValue(player.diff)}</td>
      <td class="col-elo">${eloPlayer ? getLatestPlayerElo(eloPlayer) : '—'}</td>
    </tr>`;
  }).join('');
  updatePlayerProfileRankingHighlights();
}

function getRankingPositionMap(sortMode = 'points') {
  return new Map(getRankedPlayers(PADEL_DATA.matches, sortMode)
    .map(player => [player.name, player.rank]));
}

function formatSignedInteger(value) {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '±0';
  return value > 0 ? `+${value}` : `${value}`;
}

// Spieler ohne Vorschaubild werden gemerkt, damit nicht jedes Neurendern erneut eine 404-Anfrage auslöst.
const playersWithoutRankingAvatar = new Set();

document.addEventListener('error', event => {
  const image = event.target.closest?.('[data-ranking-avatar-image]');
  if (!image) return;
  playersWithoutRankingAvatar.add(image.dataset.rankingAvatarImage);
  image.hidden = true;
  image.nextElementSibling?.removeAttribute('hidden');
}, true);

// Nachgeladene oder im Konto geänderte Bilder erscheinen auch in Kopfzeile und offenem Profil.
document.addEventListener('padel:player-images-changed', event => {
  (event.detail?.playerIds || []).forEach(playerId => playersWithoutRankingAvatar.delete(playerId));
  const viewerImage = document.getElementById('viewer-profile-image');
  const viewerEmoji = document.getElementById('viewer-profile-emoji');
  if (viewerImage?.dataset.playerId) updateViewerProfileImage(viewerImage.dataset.playerId, viewerEmoji?.textContent);
  const profileImage = document.getElementById('player-profile-avatar-image');
  const profilePlaceholder = document.getElementById('player-profile-avatar-placeholder');
  if (profileImage?.dataset.profileImagePlayerId) {
    configurePlayerProfileImage(profileImage, profilePlaceholder, profileImage.dataset.profileImagePlayerId, profileImage.alt, profilePlaceholder?.textContent);
  }
});

// Das Bild belegt in der Punktesortierung die Lücke, die sonst der Punkte-Rang füllt.
const COMPANIES_WITH_LOGO = Object.freeze(['Envidual', 'Hanako', 'Headsquare']);

function renderCompanyIcon(company, extraClass = '') {
  const name = escapeHtml(company);
  return `<span class="firma-icon firma-${name}${extraClass}" role="img" aria-label="Firma ${name}" title="${name}"></span>`;
}

function renderRankingCompanyBadge(player) {
  return COMPANIES_WITH_LOGO.includes(player.firma) ? renderCompanyIcon(player.firma) : '';
}

function renderRankingAvatar(player) {
  const playerId = player.id || '';
  const emoji = ['👨', '👩'].includes(player.profileEmoji) ? player.profileEmoji : '👤';
  if (!playerId || playersWithoutRankingAvatar.has(playerId)) {
    return `<span class="ranking-avatar" aria-hidden="true"><span class="ranking-avatar-emoji">${emoji}</span></span>`;
  }
  // Das Bild-Element bleibt auch ohne Bild bestehen, damit nachgeladene oder neu hochgeladene Bilder ohne Neurendern erscheinen.
  return `<span class="ranking-avatar" aria-hidden="true"><img class="ranking-avatar-image" ${window.PadelPlayerImages.attributes(playerId, 'thumb')} alt="" loading="lazy" data-ranking-avatar-image="${escapeHtml(playerId)}"><span class="ranking-avatar-emoji"${window.PadelPlayerImages.fallbackAttribute(playerId)}>${emoji}</span></span>`;
}

function renderPointsRankReference(currentRank, pointsRank) {
  if (rankingSortMode === 'points' || !Number.isFinite(pointsRank)) return '';

  const delta = rankingSortMode === 'elo'
    ? currentRank - pointsRank
    : pointsRank - currentRank;
  const deltaClass = getDeltaClass(delta);
  const deltaLabel = formatSignedInteger(delta);

  return `<span class="points-rank-ref" title="Punkte-Rang ${pointsRank}, Veränderung ${deltaLabel}">
    <span class="points-rank-num">${pointsRank}</span>
    <span class="points-rank-delta ${deltaClass}">${deltaLabel}</span>
  </span>`;
}

function getPlayerMatches(player, matches = PADEL_DATA.matches) {
  return matches.filter(match =>
    match.team1.spieler.includes(player.name) || match.team2.spieler.includes(player.name)
  );
}

function getPlayerMatchTeamIndex(player, match) {
  if (match.team1.spieler.includes(player.name)) return 1;
  if (match.team2.spieler.includes(player.name)) return 2;
  return null;
}

function getPlayerMatchProbability(player, match, data = PADEL_DATA) {
  const probability = match.sieger === null
    ? getMatchWinProbability(match)
    : getHistoricalMatchWinProbability(match, data);
  const teamIndex = getPlayerMatchTeamIndex(player, match);

  if (!probability || !teamIndex) return null;
  return teamIndex === 1 ? probability.team1 : probability.team2;
}

function getPlayerWinQuote(player, matches = PADEL_DATA.matches, data = PADEL_DATA) {
  const probabilities = getPlayerMatches(player, matches)
    .filter(countsForRanking)
    .map(match => getPlayerMatchProbability(player, match, data))
    .filter(probability => Number.isFinite(probability));

  if (!probabilities.length) return null;

  return Math.round(probabilities.reduce((sum, probability) => sum + probability, 0) / probabilities.length);
}

function average(values) {
  const numericValues = values.filter(value => Number.isFinite(value));
  if (!numericValues.length) return null;

  return numericValues.reduce((sum, value) => sum + value, 0) / numericValues.length;
}

function formatDecimal(value) {
  return Number.isFinite(value) ? value.toFixed(1) : '—';
}

function formatSignedDecimal(value) {
  if (!Number.isFinite(value)) return '—';
  const rounded = Number(value.toFixed(1));
  if (Object.is(rounded, -0) || rounded === 0) return '0.0';
  return rounded > 0 ? `+${rounded.toFixed(1)}` : rounded.toFixed(1);
}

// Losfaktor-Referenz: All-Time „Gewertet“ nach Ø-Punkten. Vier gedachte Partien zum
// Ligaschnitt von 1,5 Punkten dämpfen Spieler mit wenigen Partien.
const DRAW_FACTOR_PRIOR_MATCHES = 4;
const DRAW_FACTOR_PRIOR_AVERAGE_POINTS = 1.5;
let drawFactorReferencePromise = null;

function requestDrawFactorReference() {
  if (allTimeStatisticsData || drawFactorReferencePromise) return;

  drawFactorReferencePromise = loadAllTimeStatisticsData()
    .then(() => renderRanking())
    .catch(error => console.error(error))
    .finally(() => {
      drawFactorReferencePromise = null;
    });
}

function getDrawFactorReferenceRankMap(data = PADEL_DATA) {
  if (!allTimeStatisticsData) return null;

  // Abgeschlossene Saisons bleiben auf dem Stand ihres offiziellen Abschlusses eingefroren.
  const frozenAt = data.completedAt ? Date.parse(data.completedAt) : null;
  const matches = getAllTimeOfficialMatches()
    .filter(match => frozenAt === null || Date.parse(match.matchAt) <= frozenAt);
  const statsByPlayer = getAllTimeScopedStats(matches.map(getAllTimeMatchContribution));
  const entries = data.players.map(player => {
    const stats = statsByPlayer.get(player.id);
    const average = stats?.partien > 0
      ? (stats.punkte + DRAW_FACTOR_PRIOR_MATCHES * DRAW_FACTOR_PRIOR_AVERAGE_POINTS) / (stats.partien + DRAW_FACTOR_PRIOR_MATCHES)
      : null;
    return { name: player.name, stats, average };
  });
  const experienced = entries
    .filter(entry => entry.average !== null)
    .sort((left, right) => right.average - left.average || compareRankingByPoints(left, right));
  const newcomers = entries.filter(entry => entry.average === null);
  const rankMap = new Map(experienced.map((entry, index) => [entry.name, index + 1]));
  // Neulinge ohne gewertete Partie teilen sich die letzten Plätze.
  const newcomerRank = experienced.length + (newcomers.length + 1) / 2;
  newcomers.forEach(entry => rankMap.set(entry.name, newcomerRank));
  return rankMap;
}

// Das eigene Team zählt einschließlich des Spielers, weil die Auslosung Team-Elo ausgleicht.
function getPlayerDrawFactor(player, rankMap, matches = PADEL_DATA.matches) {
  if (!rankMap) return { teamAverage: null, opponentAverage: null, diff: null };

  const teamPlaces = [];
  const opponentPlaces = [];

  getPlayerMatches(player, matches).filter(countsForRanking).forEach(match => {
    const teamIndex = getPlayerMatchTeamIndex(player, match);
    if (!teamIndex) return;

    const team = teamIndex === 1 ? match.team1.spieler : match.team2.spieler;
    const opponents = teamIndex === 1 ? match.team2.spieler : match.team1.spieler;
    const teamAverage = average(team.map(name => rankMap.get(name)));
    const opponentAverage = average(opponents.map(name => rankMap.get(name)));

    if (teamAverage !== null) teamPlaces.push(teamAverage);
    if (opponentAverage !== null) opponentPlaces.push(opponentAverage);
  });

  const teamAverage = average(teamPlaces);
  const opponentAverage = average(opponentPlaces);
  const diff = teamAverage !== null && opponentAverage !== null
    ? teamAverage - opponentAverage
    : null;

  return { teamAverage, opponentAverage, diff };
}

function formatDrawFactor(factor) {
  if (!factor || !Number.isFinite(factor.diff)) return '—';

  const diffClass = getDeltaClass(factor.diff);
  return `<span class="draw-factor-muted">${formatDecimal(factor.teamAverage)}</span><span class="draw-factor-muted"> / </span><span class="draw-factor-muted">${formatDecimal(factor.opponentAverage)}</span><span class="draw-factor-muted"> / </span><span class="${diffClass}">${formatSignedDecimal(factor.diff)}</span>`;
}

function getPlayerRecentForm(player, matches = PADEL_DATA.matches) {
  return getPlayerMatches(player, matches)
    .filter(countsForRanking)
    .filter(match => match.sieger !== null)
    .sort((a, b) => getMatchOrderKey(b).localeCompare(getMatchOrderKey(a)))
    .slice(0, 3)
    .map((match, index) => {
      const teamIndex = getPlayerMatchTeamIndex(player, match);
      const [team1Sets, team2Sets] = String(match.saetze || '').split(':').map(Number);
      const mySets = teamIndex === 1 ? team1Sets : team2Sets;
      const opponentSets = teamIndex === 1 ? team2Sets : team1Sets;
      const won = match.sieger === teamIndex;
      const tieBreak = mySets === 1 && opponentSets === 2 || mySets === 2 && opponentSets === 1;
      const title = `${getMatchDisplayLabel(match)}: ${won ? 'Sieg' : 'Niederlage'}${tieBreak ? ' im Match-Tie-Break' : ''}`;

      return { match, index, won, tieBreak, title };
    });
}

function comparePlayerRecentForm(left, right, matches = PADEL_DATA.matches) {
  const leftForm = getPlayerRecentForm(left, matches);
  const rightForm = getPlayerRecentForm(right, matches);
  const winDifference = rightForm.filter(result => result.won).length - leftForm.filter(result => result.won).length;
  if (winDifference) return winDifference;

  for (let index = 0; index < 3; index += 1) {
    const leftResult = leftForm[index] ? Number(leftForm[index].won) : -1;
    const rightResult = rightForm[index] ? Number(rightForm[index].won) : -1;
    if (leftResult !== rightResult) return rightResult - leftResult;
  }
  return 0;
}

function getPlayerForm(player, matches = PADEL_DATA.matches) {
  return getPlayerRecentForm(player, matches)
    .map(result => `<span
        class="form-chip form-recency-${result.index} ${result.won ? 'form-win' : 'form-loss'} ${result.tieBreak ? 'form-tiebreak' : ''}"
        tabindex="0"
        aria-label="${escapeHtml(result.title)}"
        data-form-player="${escapeHtml(player.name)}"
        data-form-match-id="${escapeHtml(result.match.id)}"
      >${result.won ? 'S' : 'N'}</span>`)
    .reverse()
    .join('') || '<span class="neu">—</span>';
}

function getPlayerRankingExtras(player, rankMap, matches = PADEL_DATA.matches, data = PADEL_DATA) {
  return {
    winQuote: getPlayerWinQuote(player, matches, data),
    drawFactor: getPlayerDrawFactor(player, rankMap, matches),
    form: getPlayerForm(player, matches)
  };
}

function getPlayerUnratedMatchCount(player, matches = PADEL_DATA.matches) {
  return matches.filter(match =>
    isCancelledMatch(match)
    && getMatchStage(match) === 'league'
    && (match.team1.spieler.includes(player.name) || match.team2.spieler.includes(player.name))
  ).length;
}

function renderRankingMatchCount(player, matches = PADEL_DATA.matches) {
  const unratedCount = getPlayerUnratedMatchCount(player, matches);
  if (!unratedCount) return String(player.stats.partien);

  const tooltipText = `${unratedCount} ${unratedCount === 1 ? 'Partie' : 'Partien'} ohne Wertung`;
  const tooltipId = `ranking-unrated-${String(player.id || player.name).replace(/[^a-z0-9_-]+/gi, '-')}`;
  return `<span class="ranking-games-value">
    <span class="th-help-wrap ranking-unrated-wrap">
      <button class="ranking-unrated-count" type="button" aria-label="${escapeHtml(tooltipText)}" aria-describedby="${escapeHtml(tooltipId)}" aria-expanded="false" data-help-tooltip-anchor>${unratedCount}+</button>
      <span class="help-tooltip" id="${escapeHtml(tooltipId)}" role="tooltip">${escapeHtml(tooltipText)}</span>
    </span>
    <span>${player.stats.partien}</span>
  </span>`;
}

// Gleichstand teilt sich den mittleren Platz, damit die Namensreihenfolge den
// bereinigten Losfaktor-Rang nicht beeinflusst, etwa vor dem ersten Spieltag.
function getSharedPointsRankMap(matches = PADEL_DATA.matches) {
  const ranked = getRankedPlayers(matches, 'points');
  const rankMap = new Map();
  for (let start = 0; start < ranked.length;) {
    let end = start;
    while (end + 1 < ranked.length && compareRankingByPoints(ranked[start], ranked[end + 1]) === 0) end += 1;
    const sharedRank = (start + end) / 2 + 1;
    ranked.slice(start, end + 1).forEach(player => rankMap.set(player.name, sharedRank));
    start = end + 1;
  }
  return rankMap;
}

function getDrawFactorAdjustedRank(player, rankMap, referenceRankMap) {
  const currentRank = rankMap.get(player.name);
  const factor = getPlayerDrawFactor(player, referenceRankMap);

  if (!Number.isFinite(currentRank)) return Infinity;
  if (!Number.isFinite(factor.diff)) return currentRank;

  return currentRank - factor.diff;
}

function renderRanking() {
  updateRankingViewToggle();
  const table = document.getElementById('ranking-table');
  const tableWrap = table.closest('.ranking-main-wrap');
  const body = document.getElementById('rl-body');
  const previousPositions = getRankingRowPositions(body, '.ranking-row');
  tableWrap.dataset.rankingView = rankingViewMode;
  table.classList.toggle('expanded', rankingViewMode === 'expanded');
  table.classList.toggle('compact', rankingViewMode === 'compact');
  rankingSortMode = getVisibleRankingSortMode(table, 'data-ranking-sort', rankingSortMode);
  table.dataset.rankingSort = rankingSortMode;
  updateRankingSortHeaders();

  const withStats = getRankedPlayers(PADEL_DATA.matches, rankingSortMode);
  const rankMap = getRankingPositionMap('points');
  const drawFactorRankMap = getDrawFactorReferenceRankMap();
  if (!drawFactorRankMap) requestDrawFactorReference();
  const maximumLeagueMatches = getMaximumLeagueMatches();
  const gamesNote = maximumLeagueMatches > 0 ? `Spiele: ${maximumLeagueMatches}` : '';
  const withGamesNote = (...parts) => parts.filter(Boolean).join('  |  ');
  const showMarcoAbsence = normalizeSeasonId(PADEL_DATA.id) === '2026-sommer';
  document.getElementById('rl-meta').textContent = `${getLeagueMatchProgress()} Partien`;
  const sortNotes = {
    points: getCompetitionConfig().qualificationPlaces
      ? withGamesNote(`Top ${getCompetitionConfig().qualificationPlaces}: Qualifikationsplätze`, gamesNote, 'Sortierung: Punkte · Spiel-Differenz · gewonnene Spiele')
      : withGamesNote(gamesNote, 'Sortierung: Punkte · Spiel-Differenz · gewonnene Spiele'),
    games: withGamesNote(gamesNote, 'Sortierung: Partien · Punkte · Spiel-Differenz · gewonnene Spiele'),
    wins: withGamesNote(gamesNote, 'Sortierung: Siege · Punkte · Spiel-Differenz · gewonnene Spiele'),
    diff: withGamesNote(gamesNote, 'Sortierung: Spiel-Differenz · Punkte · gewonnene Spiele'),
    elo: withGamesNote(gamesNote, 'Sortierung: Elo · Punkte · Spiel-Differenz · gewonnene Spiele'),
    form: withGamesNote(gamesNote, 'Sortierung: Siege der letzten 3 · jüngste Ergebnisse · Punkte'),
    winrate: withGamesNote(gamesNote, 'Sortierung: Sieg-% · Punkte · Spiel-Differenz · gewonnene Spiele'),
    'draw-factor': withGamesNote(gamesNote, 'Sortierung: bereinigter Rang aus Punkte-Platz minus Losfaktor')
  };
  const rankingNote = document.getElementById('rl-sort-note');
  rankingNote.textContent = sortNotes[rankingSortMode] || sortNotes.points;
  if (showMarcoAbsence) {
    const absenceNote = document.createElement('span');
    absenceNote.className = 'ranking-absence-note';
    absenceNote.textContent = '* Marco M. fällt krankheitsbedingt beim Final Four aus. Der fünftplatzierte Ludwig W. rückt nach.';
    rankingNote.append(absenceNote);
  }
  body.innerHTML = withStats.map(p => {
    const currentRank = p.rank;
    const pointsRank = rankMap.get(p.name);
    const extras = getPlayerRankingExtras(p, drawFactorRankMap);
    const isTopFourQualifier = getCompetitionConfig().qualificationPlaces > 0
      && pointsRank <= getCompetitionConfig().qualificationPlaces;
    const absenceMark = showMarcoAbsence && p.id === 'marco_m'
      ? '<span class="ranking-absence-mark"><span aria-hidden="true">*</span><span class="sr-only">Krankheitsbedingter Ausfall beim Final Four</span></span>'
      : '';
    return `<tr class="ranking-row r${Math.min(currentRank,4)} ${isTopFourQualifier ? 'top-four-highlight' : ''} ${isSelectedPlayer(p.name) ? 'viewer-highlight' : ''}" data-ranking-entry="${escapeHtml(p.id || p.name)}"${renderPlayerProfileRowAttributes(p)}>
      <td class="col-rank rank-position"><span class="rank-cell-inner"><span class="rank-main">${currentRank}</span>${rankingSortMode === 'points' ? renderRankingAvatar(p) : renderPointsRankReference(currentRank, pointsRank)}</span></td>
      <td class="col-name"><span class="player-cell-inner"><span class="ranking-player-name">${renderPlayerProfileLink(p, 'pname')}${absenceMark}</span>${rankingSortMode === 'points' ? renderLeagueRankingAchievementIcon(p) : ''}${renderRankingCompanyBadge(p)}</span></td>
      <td class="col-games">${renderRankingMatchCount(p)}</td>
      <td class="col-wins">${p.stats.siege}</td>
      <td class="col-points rank-score">${p.stats.punkte}</td>
      <td class="col-gv">${p.stats.partien > 0 ? p.stats.spieleGV : '—'}</td>
      <td class="col-diff">${renderDiffValue(p.stats.spielDiff, { played: p.stats.partien > 0 })}</td>
      <td class="col-elo">${getLatestPlayerElo(p)}</td>
      <td class="col-form">${extras.form}</td>
      <td class="col-winrate">${extras.winQuote === null ? '—' : `${extras.winQuote}%`}</td>
      <td class="col-draw-factor">${formatDrawFactor(extras.drawFactor)}</td>
    </tr>`;
  }).join('');
  animateRankingRows(body, '.ranking-row', previousPositions);
  renderFirmenRanking();
  renderFinalFourRanking();
  updatePlayerProfileRankingHighlights();
}

function getAllTimeLeagueMatches() {
  return (allTimeStatisticsData?.matches || []).filter(match =>
    match.sieger !== null &&
    match.saetze &&
    countsForRanking(match) &&
    getMatchStage(match) === 'league'
  );
}

function getAllTimeRankingPlayers(matches) {
  if (allTimeStatisticsData?.rankingPlayers?.length) {
    return allTimeStatisticsData.rankingPlayers;
  }

  const playerNames = new Set(matches.flatMap(match => [
    ...match.team1.spieler,
    ...match.team2.spieler
  ]));
  return (allTimeStatisticsData?.players || []).filter(player => playerNames.has(player.name));
}

const ALL_TIME_RANKING_SCOPES = ['league', 'official', 'training'];
const ALL_TIME_RANKING_SORT_NOTE = 'Sortierung: Punkte · Spiel-Differenz · gewonnene Spiele';

function getAllTimeOfficialMatches() {
  return (allTimeStatisticsData?.matches || []).filter(match =>
    match.sieger !== null &&
    match.saetze &&
    (countsForRanking(match) || match.countsForElo === true)
  );
}

function getRegularGameTotals(result) {
  return String(result || '').split(',').reduce((totals, part) => {
    const clean = part
      .split(/[–-]/)[0]
      .replace(/\s*\([^)]*\)/g, '')
      .trim();
    const score = clean.match(/^(\d+):(\d+)$/);
    if (!score) return totals;
    const games1 = Number(score[1]);
    const games2 = Number(score[2]);
    if (games1 > 7 || games2 > 7) return totals;
    return [totals[0] + games1, totals[1] + games2];
  }, [0, 0]);
}

// Final-Four-Sätze zählen wie im Profil als halbe Partie; ein gewonnener Satz bringt 1,5 Punkte.
function getAllTimeMatchContribution(match) {
  const isFinalFour = getMatchStage(match) === 'final-four';
  const [sets1, sets2] = match.saetze.split(':').map(Number);
  const [games1, games2] = getRegularGameTotals(match.ergebnis);
  const matchWeight = isFinalFour ? 0.5 : 1;
  const getPoints = (ownSets, otherSets, won) => {
    if (isFinalFour) return won ? 1.5 : 0;
    if (ownSets === 2 && otherSets === 0) return 3;
    if (ownSets === 2 && otherSets === 1) return 2;
    if (ownSets === 1 && otherSets === 2) return 1;
    return 0;
  };

  return {
    team1: { playerIds: match.team1.personalIds || match.team1.playerIds },
    team2: { playerIds: match.team2.personalIds || match.team2.playerIds },
    matchWeight,
    team1Wins: match.sieger === 1 ? matchWeight : 0,
    team2Wins: match.sieger === 2 ? matchWeight : 0,
    team1Points: getPoints(sets1, sets2, match.sieger === 1),
    team2Points: getPoints(sets2, sets1, match.sieger === 2),
    team1Games: games1,
    team2Games: games2
  };
}

function getAllTimeScopedStats(contributions) {
  const totalsByPlayer = new Map();
  contributions.forEach(entry => {
    [1, 2].forEach(team => {
      const otherTeam = team === 1 ? 2 : 1;
      (entry[`team${team}`]?.playerIds || []).forEach(playerId => {
        const totals = totalsByPlayer.get(playerId) || { partien: 0, siege: 0, punkte: 0, myGames: 0, oppGames: 0 };
        totals.partien += entry.matchWeight;
        totals.siege += entry[`team${team}Wins`];
        totals.punkte += entry[`team${team}Points`];
        totals.myGames += entry[`team${team}Games`];
        totals.oppGames += entry[`team${otherTeam}Games`];
        totalsByPlayer.set(playerId, totals);
      });
    });
  });

  return new Map([...totalsByPlayer].map(([playerId, totals]) => [playerId, {
    partien: totals.partien,
    siege: totals.siege,
    punkte: totals.punkte,
    spielDiff: totals.myGames - totals.oppGames,
    gewonneneSpiele: totals.myGames,
    spieleGV: totals.partien > 0 ? `${totals.myGames}:${totals.oppGames}` : '—'
  }]));
}

function getAllTimeScopedRankingPlayers(scope) {
  const includeTraining = scope === 'training';
  const contributions = getAllTimeOfficialMatches().map(getAllTimeMatchContribution);
  if (includeTraining) contributions.push(...(allTimeStatisticsData?.trainingRounds || []));
  const statsByPlayer = getAllTimeScopedStats(contributions);
  const rankingPlayerIds = new Set((allTimeStatisticsData?.rankingPlayers || []).map(player => player.id));
  const emptyStats = { partien: 0, siege: 0, punkte: 0, spielDiff: 0, gewonneneSpiele: 0, spieleGV: '—' };
  const playersById = new Map();
  [
    ...(allTimeStatisticsData?.rankingPlayers || []),
    ...(allTimeStatisticsData?.players || []),
    ...(includeTraining ? allTimeStatisticsData?.trainingPlayers || [] : [])
  ].forEach(player => {
    if (!playersById.has(player.id)) playersById.set(player.id, player);
  });

  return [...playersById.values()]
    .filter(player => rankingPlayerIds.has(player.id) || statsByPlayer.get(player.id)?.partien > 0)
    .map(player => ({ ...player, stats: statsByPlayer.get(player.id) || emptyStats }));
}

function formatAllTimeRankingValue(value) {
  return Number.isInteger(value)
    ? String(value)
    : value.toLocaleString('de-DE', { maximumFractionDigits: 1 });
}

function renderAllTimeRankingValue(value) {
  return formatAllTimeRankingValue(value).replace(/,5$/, '<span class="ranking-count-fraction">,5</span>');
}

function getAllTimeAveragePoints(stats) {
  return stats.partien > 0 ? stats.punkte / stats.partien : null;
}

function formatAllTimeAveragePoints(stats) {
  const average = getAllTimeAveragePoints(stats);
  return average === null
    ? '—'
    : average.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function compareAllTimeRanking(left, right, sortMode = 'points') {
  let primaryComparison = 0;
  if (sortMode === 'games') {
    primaryComparison = right.stats.partien - left.stats.partien;
  } else if (sortMode === 'wins') {
    primaryComparison = right.stats.siege - left.stats.siege;
  } else if (sortMode === 'average') {
    primaryComparison = compareDescendingNullable(
      getAllTimeAveragePoints(left.stats),
      getAllTimeAveragePoints(right.stats)
    );
  } else if (sortMode === 'diff') {
    primaryComparison = compareDescendingNullable(
      left.stats.partien > 0 ? left.stats.spielDiff : null,
      right.stats.partien > 0 ? right.stats.spielDiff : null
    );
  }
  return primaryComparison || compareRankingByPoints(left, right);
}

function renderAllTimePointsRankReference(currentRank, pointsRank) {
  if (allTimeRankingSortMode === 'points' || !Number.isFinite(pointsRank)) return '';

  const delta = pointsRank - currentRank;
  const deltaLabel = formatSignedInteger(delta);
  return `<span class="points-rank-ref" title="Punkte-Rang ${pointsRank}, Veränderung ${deltaLabel}">
    <span class="points-rank-num">${pointsRank}</span>
    <span class="points-rank-delta ${getDeltaClass(delta)}">${deltaLabel}</span>
  </span>`;
}

function updateAllTimeRankingSortHeaders() {
  updateSortHeaders('[data-all-time-ranking-sort]', 'allTimeRankingSort', allTimeRankingSortMode);
}

function renderAllTimeRanking() {
  const table = document.getElementById('all-time-ranking-table');
  const tableWrap = document.getElementById('all-time-ranking-wrap');
  const body = document.getElementById('all-time-ranking-body');
  const sizingBody = document.getElementById('all-time-ranking-sizing');
  const meta = document.getElementById('all-time-ranking-meta');
  if (!table || !tableWrap || !body || !sizingBody || !meta || !allTimeStatisticsData) return;

  const previousPositions = getRankingRowPositions(body, '.ranking-row');
  updateAllTimeRankingViewToggle();
  tableWrap.dataset.rankingView = allTimeRankingViewMode;
  table.classList.toggle('expanded', allTimeRankingViewMode === 'expanded');
  table.classList.toggle('compact', allTimeRankingViewMode === 'compact');
  allTimeRankingSortMode = getVisibleRankingSortMode(table, 'data-all-time-ranking-sort', allTimeRankingSortMode);
  table.dataset.rankingSort = allTimeRankingSortMode;
  updateAllTimeRankingSortHeaders();

  const isLeagueScope = allTimeRankingScope === 'league';
  document.querySelectorAll('[data-all-time-ranking-scope]').forEach(button => {
    button.classList.toggle('active', button.dataset.allTimeRankingScope === allTimeRankingScope);
  });
  const note = document.getElementById('all-time-ranking-note');
  if (note) {
    const halfMatchNote = allTimeRankingScope === 'training'
      ? 'Final-Four- und Trainingssätze zählen als halbe Partie, ein gewonnener Satz bringt 1,5 Punkte'
      : 'Final-Four-Sätze zählen als halbe Partie, ein gewonnener Satz bringt 1,5 Punkte';
    const sortNotes = {
      points: ALL_TIME_RANKING_SORT_NOTE,
      games: 'Sortierung: Partien · Punkte · Spiel-Differenz · gewonnene Spiele',
      wins: 'Sortierung: Siege · Punkte · Spiel-Differenz · gewonnene Spiele',
      average: 'Sortierung: Ø-Punkte pro Partie · Punkte · Spiel-Differenz · gewonnene Spiele',
      diff: 'Sortierung: Spiel-Differenz · Punkte · gewonnene Spiele'
    };
    const sortNote = sortNotes[allTimeRankingSortMode] || ALL_TIME_RANKING_SORT_NOTE;
    note.textContent = isLeagueScope ? sortNote : `${halfMatchNote}  |  ${sortNote}`;
  }

  const rows = renderAllTimeRankingRows(allTimeRankingScope);
  sizingBody.innerHTML = ALL_TIME_RANKING_SCOPES.filter(scope => scope !== allTimeRankingScope)
    .flatMap(scope => renderAllTimeRankingRows(scope, true)).join('');
  meta.textContent = `${rows.length} Spieler`;
  body.innerHTML = rows.join('');
  animateRankingRows(body, '.ranking-row', previousPositions);
  updatePlayerProfileRankingHighlights();
}

function renderAllTimeRankingRows(scope, sizingOnly = false) {
  const matches = scope === 'league' ? getAllTimeLeagueMatches() : null;
  const players = matches
    ? getAllTimeRankingPlayers(matches).map(player => ({ ...player, stats: getPlayerStats(player, matches) }))
    : getAllTimeScopedRankingPlayers(scope);
  const sortedByPoints = allTimeRankingSortMode === 'points';
  const pointsRankMap = sortedByPoints ? null : new Map(
    assignRankingPlaces([...players].sort(compareRankingByPoints), compareRankingByPoints)
      .map(player => [player.id || player.name, player.rank])
  );
  const compare = (left, right) => compareAllTimeRanking(left, right, allTimeRankingSortMode);
  const rankedPlayers = assignRankingPlaces([...players].sort(compare), compare);
  const content = sizingOnly ? html => `<div>${html}</div>` : html => html;

  return rankedPlayers.map(player => {
    const currentRank = player.rank;
    const rankExtra = sortedByPoints
      ? sizingOnly ? '<span class="ranking-avatar"></span>' : renderRankingAvatar(player)
      : renderAllTimePointsRankReference(currentRank, pointsRankMap.get(player.id || player.name));
    const name = sizingOnly ? `<span class="pname">${escapeHtml(player.name)}</span>` : renderPlayerProfileLink(player, 'pname');
    const rowAttributes = sizingOnly ? '' : ` data-ranking-entry="${escapeHtml(player.id || player.name)}"${renderPlayerProfileRowAttributes(player)}`;
    const viewerClass = isSelectedPlayer(player.name) ? ' viewer-highlight' : '';
    const profileClass = playerProfileActiveId && player.id === playerProfileActiveId ? ' profile-open-highlight' : '';

    return `<tr class="${sizingOnly ? '' : 'ranking-row '}r${Math.min(currentRank, 4)}${viewerClass}${profileClass}"${rowAttributes}>
      <td class="col-rank rank-position">${content(`<span class="rank-cell-inner"><span class="rank-main">${currentRank}</span>${rankExtra}</span>`)}</td>
      <td class="col-name">${content(`<span class="player-cell-inner">${name}${renderRankingCompanyBadge(player)}</span>`)}</td>
      <td class="col-games">${content(matches ? renderRankingMatchCount(player, matches) : renderAllTimeRankingValue(player.stats.partien))}</td>
      <td class="col-wins">${content(renderAllTimeRankingValue(player.stats.siege))}</td>
      <td class="col-points rank-score">${content(renderAllTimeRankingValue(player.stats.punkte))}</td>
      <td class="col-average-points">${content(formatAllTimeAveragePoints(player.stats))}</td>
      <td class="col-gv">${content(player.stats.partien > 0 ? player.stats.spieleGV : '—')}</td>
      <td class="col-diff">${content(renderDiffValue(player.stats.spielDiff, { played: player.stats.partien > 0 }))}</td>
    </tr>`;
  });
}

function compareDescendingNullable(leftValue, rightValue) {
  const leftValid = Number.isFinite(leftValue);
  const rightValid = Number.isFinite(rightValue);
  if (leftValid !== rightValid) return leftValid ? -1 : 1;
  if (!leftValid) return 0;
  return rightValue - leftValue;
}

function compareRankingByPoints(left, right) {
  return right.stats.punkte - left.stats.punkte ||
    right.stats.spielDiff - left.stats.spielDiff ||
    right.stats.gewonneneSpiele - left.stats.gewonneneSpiele;
}

// Gleiche sportliche Werte teilen den ersten Platz ihrer Gruppe (1, 1, 3).
function assignRankingPlaces(players, compare) {
  let rank = 1;
  return players.map((player, index) => {
    if (index > 0 && compare(players[index - 1], player) !== 0) rank = index + 1;
    return { ...player, rank };
  });
}

function getRankedPlayers(matches = PADEL_DATA.matches, sortMode = 'points') {
  const withStats = PADEL_DATA.players.map(player => ({ ...player, stats: getPlayerStats(player, matches) }));
  let comparePrimary = compareRankingByPoints;

  if (sortMode === 'games') {
    comparePrimary = (left, right) => right.stats.partien - left.stats.partien;
  } else if (sortMode === 'wins') {
    comparePrimary = (left, right) => right.stats.siege - left.stats.siege;
  } else if (sortMode === 'diff') {
    comparePrimary = (left, right) => compareDescendingNullable(
      left.stats.partien > 0 ? left.stats.spielDiff : null,
      right.stats.partien > 0 ? right.stats.spielDiff : null
    );
  } else if (sortMode === 'elo') {
    comparePrimary = (left, right) => compareDescendingNullable(
      getLatestPlayerEloValue(left),
      getLatestPlayerEloValue(right)
    );
  } else if (sortMode === 'form') {
    comparePrimary = (left, right) => comparePlayerRecentForm(left, right, matches);
  } else if (sortMode === 'winrate') {
    comparePrimary = (left, right) => compareDescendingNullable(
      getPlayerWinQuote(left, matches),
      getPlayerWinQuote(right, matches)
    );
  } else if (sortMode === 'draw-factor') {
    const rankMap = getSharedPointsRankMap(matches);
    const referenceRankMap = getDrawFactorReferenceRankMap();
    comparePrimary = (left, right) =>
      getDrawFactorAdjustedRank(left, rankMap, referenceRankMap) - getDrawFactorAdjustedRank(right, rankMap, referenceRankMap);
  }

  const compare = (left, right) => comparePrimary(left, right) || compareRankingByPoints(left, right);
  return assignRankingPlaces(withStats.sort(compare), compare);
}

function getPlayerIdByName(playerName) {
  const player = (PADEL_DATA?.allPlayers || PADEL_DATA?.players || [])
    .find(item => item.name === playerName);
  if (player?.id) return player.id;
  return (window.PADEL_PLAYERS || []).find(item => item.name === playerName)?.id || null;
}

function renderPlayerProfileLink(player, className = '', displayName = '') {
  const playerName = typeof player === 'string' ? player : player?.name;
  const playerId = typeof player === 'string'
    ? getPlayerIdByName(player)
    : player?.id || getPlayerIdByName(playerName);
  const visibleName = displayName || playerName;
  if (!playerId || !playerName) return `<span class="${escapeHtml(className)}">${escapeHtml(visibleName || '')}</span>`;

  return `<button
    type="button"
    class="player-profile-link ${escapeHtml(className)}"
    data-player-profile-id="${escapeHtml(playerId)}"
    aria-label="Profil von ${escapeHtml(playerName)} öffnen"
  >${escapeHtml(visibleName)}</button>`;
}

function renderTeamPlayers(players, nameClass = 'match-player') {
  return players.map((player, index) => `
    ${index > 0 ? '<span class="team-sep">&amp;</span>' : ''}
    ${renderPlayerProfileLink(player, `${nameClass} ${isSelectedPlayer(player) ? 'viewer-player' : ''}`)}
  `).join('');
}

function formatMatchTime(time) {
  if (!time) return '';
  const [hours, rawMinutes = '00'] = String(time).trim().split(/[.,:]/);
  const minutes = rawMinutes.padEnd(2, '0').slice(0, 2);

  return `${hours.padStart(2, '0')}:${minutes}`;
}

function getMatchTimeMinutes(match) {
  const formattedTime = formatMatchTime(match.uhrzeit);
  if (!formattedTime) return 24 * 60;
  const [hours, minutes] = formattedTime.split(':').map(Number);

  return hours * 60 + minutes;
}

function compareMatchesByDateTime(a, b) {
  const dateA = toDateKey(getMatchSortDate(a)) || '9999-12-31';
  const dateB = toDateKey(getMatchSortDate(b)) || '9999-12-31';

  return dateA.localeCompare(dateB)
    || getMatchTimeMinutes(a) - getMatchTimeMinutes(b)
    || getMatchNumber(a) - getMatchNumber(b);
}

function compareMatchesByNumber(a, b) {
  return getMatchNumber(a) - getMatchNumber(b);
}

function hasScheduledDateTime(match) {
  return Boolean(match?.datum && match?.uhrzeit);
}

function getMatchSortDate(match) {
  if (!isCancelledMatch(match)) return match?.datum || null;
  return getMatchdayInfo(match.spieltag)?.startDate || null;
}

function hasMatchSortDate(match) {
  return isCancelledMatch(match)
    ? Boolean(getMatchSortDate(match))
    : hasScheduledDateTime(match);
}

function compareMatchesBySchedule(a, b) {
  const aIsScheduled = hasMatchSortDate(a);
  const bIsScheduled = hasMatchSortDate(b);
  if (aIsScheduled !== bIsScheduled) return aIsScheduled ? -1 : 1;
  if (!aIsScheduled) {
    const aMatchday = Number.isFinite(Number(a.spieltag)) ? Number(a.spieltag) : Number.MAX_SAFE_INTEGER;
    const bMatchday = Number.isFinite(Number(b.spieltag)) ? Number(b.spieltag) : Number.MAX_SAFE_INTEGER;
    return aMatchday - bMatchday || compareMatchesByNumber(a, b);
  }
  return compareMatchesByDateTime(a, b);
}

function formatMatchWeekday(date) {
  const parsedDate = parseDateValue(date);
  if (!parsedDate) return '';

  return ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][parsedDate.getDay()];
}

function formatMatchDate(match) {
  if (!hasScheduledDateTime(match)) return '';

  const d = parseDateValue(match.datum);
  const date = d
    ? d.toLocaleDateString('de-DE', {day:'2-digit', month:'2-digit'})
    : match.datum;
  const time = formatMatchTime(match.uhrzeit);
  const weekday = formatMatchWeekday(match.datum);
  const dateLabel = weekday ? `${weekday}, ${date}` : date;

  return time ? `${dateLabel} ${time}` : dateLabel;
}

function formatRelativeMatchDate(match) {
  if (!hasScheduledDateTime(match)) return '';

  const dateKey = toDateKey(match.datum);
  const todayKey = toDateKey(new Date());
  const date = parseDateValue(dateKey);
  const today = parseDateValue(todayKey);
  const time = formatMatchTime(match.uhrzeit);

  if (!date || !today) return formatMatchDate(match);

  const dayDiff = Math.round((date.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
  const relativeLabel = dayDiff === -1
    ? 'Gestern'
    : dayDiff === 0 ? 'Heute' : dayDiff === 1 ? 'Morgen' : null;

  if (!relativeLabel) return formatMatchDate(match);

  return time ? `${relativeLabel} ${time}` : relativeLabel;
}

function formatMatchMeta(match, options = {}) {
  const matchLabel = getMatchDisplayLabel(match);
  const date = options.relative ? formatRelativeMatchDate(match) : formatMatchDate(match);
  const court = options.showCourt === false ? '' : window.PadelMatchCourt.shortLabel(match);
  return [matchLabel, date, court].filter(Boolean).join(window.PadelMatchCourt.separator);
}

function renderHomeMatchCard(match, options = {}) {
  if (isCancelledMatch(match)) {
    return `<div class="mini-match-row match-card is-played is-unrated ${isViewerMatch(match) ? 'viewer-match' : ''}">
      <div class="mini-match-meta match-meta">${formatMatchMeta(match, { relative: options.relative !== false })}</div>
      <div class="mini-match-grid">
        <div class="mini-match-team mini-match-team-1 match-team">${renderTeamPlayers(match.team1.spieler)}</div>
        <div class="mini-match-status mini-match-status-unrated">
          <div class="score">o.W.</div>
          <div class="mini-match-label">ohne Wertung</div>
        </div>
        <div class="mini-match-team mini-match-team-2 match-team">${renderTeamPlayers(match.team2.spieler)}</div>
      </div>
    </div>`;
  }
  const isPlayed = match.sieger !== null;
  const probability = isPlayed ? null : getMatchWinProbability(match);
  const centerMain = isPlayed
    ? String(match.saetze || '—')
    : probability ? `${probability.team1}% : ${probability.team2}%` : '—';
  const resultAttribute = isPlayed && match.ergebnis
    ? ` data-match-result="${escapeHtml(match.ergebnis)}"`
    : '';
  const team1Class = isPlayed
    ? match.sieger === 1 ? ' is-winner' : ' is-loser'
    : '';
  const team2Class = isPlayed
    ? match.sieger === 2 ? ' is-winner' : ' is-loser'
    : '';
  const statistics = window.PadelMatchStatistics?.entry(match, PADEL_DATA);
  const centerContent = `<div class="${isPlayed ? 'score' : 'match-prob'}">${centerMain}</div>`;

  return `<div class="mini-match-row match-card${isPlayed ? ' is-played' : ''} ${isViewerMatch(match) ? 'viewer-match' : ''}">
    <div class="mini-match-meta match-meta">${formatMatchMeta(match, { relative: options.relative !== false })}</div>
    <div class="mini-match-grid">
      <div class="mini-match-team mini-match-team-1 match-team${team1Class}">${renderTeamPlayers(match.team1.spieler)}</div>
      ${statistics
        ? `<button type="button" class="mini-match-status mini-match-status-action" ${statistics.attributes}${resultAttribute}>${centerContent}</button>`
        : `<div class="mini-match-status"${resultAttribute}>${centerContent}</div>`}
      <div class="mini-match-team mini-match-team-2 match-team${team2Class}">${renderTeamPlayers(match.team2.spieler)}</div>
    </div>
  </div>`;
}

function getHomeFeedTimestamp(dateValue, timeValue) {
  const normalizedTime = formatMatchTime(timeValue);
  const timestamp = Date.parse(`${dateValue}T${normalizedTime || '00:00'}:00Z`);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function getHomeTrainingTimestamp(training) {
  const trainingAt = Date.parse(training.trainingAt);
  if (Number.isFinite(trainingAt)) return trainingAt;
  if (!training.displayTime) return 0;
  const wallTime = getHomeFeedTimestamp(training.playedOn, training.displayTime);
  if (!wallTime) return 0;
  const berlinClock = timestamp => {
    const { date, time } = getBerlinDateTimeParts(timestamp);
    return getHomeFeedTimestamp(date, time);
  };
  const estimate = wallTime - (berlinClock(wallTime) - wallTime);
  const start = wallTime - (berlinClock(estimate) - estimate);
  // Wie PostgreSQL gilt für eine übersprungene Stunde der spätere Zeitpunkt.
  return berlinClock(start) === wallTime ? start : Math.max(estimate, start);
}

function renderHomeTrainingCard(training, { recent = false } = {}) {
  const pseudoMatch = { datum: training.playedOn, uhrzeit: training.displayTime };
  const participantLinks = training.participants.map(participant => renderPlayerProfileLink({
    id: participant.isGuest ? null : participant.id,
    name: participant.displayName
  }, `mini-training-player ${isSelectedTrainingParticipant(participant) ? 'viewer-player' : ''}`));
  const roundLabel = `${training.roundCount} ${training.roundCount === 1 ? 'Paarung' : 'Paarungen'}`;
  const setLabel = `${training.completedSetCount} ${training.completedSetCount === 1 ? 'vollständiger Satz' : 'vollständige Sätze'}`;
  return `<div class="mini-match-row mini-training-row match-card${recent ? ' is-played' : ''} ${isViewerTraining(training) ? 'viewer-match' : ''}">
    <div class="mini-match-meta match-meta">Training – ${escapeHtml(formatRelativeMatchDate(pseudoMatch))}</div>
    <div class="mini-training-players">${participantLinks.join('')}</div>
    <div class="hint mini-training-summary">${recent ? `${escapeHtml(roundLabel)} · ${escapeHtml(setLabel)}` : '4 Teilnehmer'}</div>
  </div>`;
}

function getCurrentArticle(articles = [], today = getBerlinDateTimeParts(new Date()).date) {
  const published = articles.filter(article =>
    Array.isArray(article.body) && article.body.length && (!article.startDate || article.startDate <= today));
  const current = published.find(article =>
    (article.startDate || article.endDate) && (!article.endDate || today <= article.endDate));
  return current || published.reduce((latest, article) => {
    const date = article.endDate || article.startDate || '';
    const latestDate = latest?.endDate || latest?.startDate || '';
    return date >= latestDate ? article : latest;
  }, null);
}

function formatArticleMeta(meta) {
  return String(meta || '').replace(/\s*·\s*/g, ' | ');
}

function renderSplitMeta(label, detail, className) {
  return `<div class="${className}">
    <span>${escapeHtml(label)}</span>
    ${detail ? `<span>${escapeHtml(detail)}</span>` : ''}
  </div>`;
}

function renderGroupHeading(label, detail) {
  return `<h3><span>${escapeHtml(label)}</span>${detail ? `<span>${escapeHtml(detail)}</span>` : ''}</h3>`;
}

function renderArticleMeta(meta) {
  const [label, ...details] = formatArticleMeta(meta).split(/\s*\|\s*/);
  return renderSplitMeta(label, details.join(' | '), 'article-meta');
}

function renderArticleNewspaperHeader(article) {
  return `<header class="article-newspaper-header">
    <div class="article-newspaper-masthead" aria-label="PadelPost">
      <span>Padel</span><span>Post</span>
    </div>
    ${renderArticleMeta(article.meta || `Spieltag ${article.spieltag}`)}
  </header>`;
}

const articleMatchLinkPattern = /\[([^\]]+)\]\(partie:([A-Za-z0-9_-]+)\)/g;
const articleExcerptSources = new WeakMap();
let articleExcerptFrame = 0;

function renderArticleExcerpt(blocks) {
  const text = blocks.map(block => block.text).join(' ');
  return escapeHtml(text.replace(articleMatchLinkPattern, '$1'));
}

function fitArticleExcerpt(excerpt) {
  if (!excerpt.clientWidth) return;
  if (!articleExcerptSources.has(excerpt)) {
    const text = excerpt.textContent.replace(/\s+/g, ' ').trim();
    articleExcerptSources.set(excerpt, window.PadelNameWrap?.protect(text) ?? text);
  }
  const text = articleExcerptSources.get(excerpt);
  excerpt.textContent = text;
  const height = excerpt.clientHeight;
  if (excerpt.scrollHeight <= height) return;

  const characters = Array.from(text);
  const suffix = '\u00a0…';
  const truncate = end => characters.slice(0, end).join('').trimEnd();
  let first = 0;
  let last = characters.length - 1;
  while (first < last) {
    const end = Math.ceil((first + last) / 2);
    excerpt.textContent = truncate(end) + suffix;
    if (excerpt.scrollHeight <= height) first = end;
    else last = end - 1;
  }

  const fitted = truncate(first);
  const boundary = fitted.lastIndexOf(' ');
  if (boundary > 0 && characters[first] !== ' ' && characters[first - 1] !== ' ') {
    excerpt.textContent = fitted.slice(0, boundary) + suffix;
    if (excerpt.clientHeight === height && excerpt.scrollHeight <= height) return;
  }
  excerpt.textContent = fitted + suffix;
}

function scheduleArticleExcerptFit() {
  if (articleExcerptFrame) return;
  articleExcerptFrame = requestAnimationFrame(() => {
    articleExcerptFrame = 0;
    document.querySelectorAll('main > .section.active .article-excerpt:not([hidden])').forEach(fitArticleExcerpt);
  });
}

window.addEventListener('resize', scheduleArticleExcerptFit);
window.addEventListener('padel:branding-change', scheduleArticleExcerptFit);
document.fonts?.addEventListener('loadingdone', scheduleArticleExcerptFit);

function renderHomeArticleArchiveLink() {
  const archiveUrl = window.PadelSeasonRouting.getSectionUrl(selectedSeason.id, 'infos');
  archiveUrl.hash = 'artikel';
  return `<a class="text-link article-archive-link" href="${escapeHtml(archiveUrl.href)}" data-nav-target="infos">Zum PadelPost-Archiv</a>`;
}

function renderArticleCard(article, { newspaper = true, bodyId, footerLink = '', expanded = false } = {}) {
  const preview = bodyId && article.body?.length;
  const bodyAttributes = preview ? ` id="${escapeHtml(bodyId)}" tabindex="-1"${expanded ? '' : ' hidden'}` : '';
  return `<article class="article-card${newspaper ? ' article-newspaper' : ''}">
    ${newspaper
      ? renderArticleNewspaperHeader(article)
      : article.meta ? renderArticleMeta(article.meta) : ''}
    <h2>${article.title}</h2>
    ${newspaper ? '<div class="article-newspaper-publisher">United we Padel</div>' : ''}
    ${preview ? `<p class="article-excerpt"${expanded ? ' hidden' : ''}>${renderArticleExcerpt(article.body)}</p>` : ''}
    ${article.body ? `<div class="article-body"${bodyAttributes}>${article.body.map(renderArticleBlock).join('')}</div>` : ''}
    ${preview ? `<footer class="heading-row heading-row--between article-actions">
      <button class="text-link" type="button" data-toggle-article aria-controls="${escapeHtml(bodyId)}" aria-expanded="${expanded}">${expanded ? 'Einklappen' : 'Weiterlesen'}</button>
      ${footerLink}
    </footer>` : ''}
  </article>`;
}

function setArticleExpanded(control, expanded) {
  const body = document.getElementById(control.getAttribute('aria-controls'));
  body.hidden = !expanded;
  const excerpt = body.parentElement.querySelector('.article-excerpt');
  excerpt.hidden = expanded;
  if (!expanded) fitArticleExcerpt(excerpt);
  control.setAttribute('aria-expanded', String(expanded));
  control.textContent = expanded ? 'Einklappen' : 'Weiterlesen';
  return body;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Verlinkt Spielernamen in der Form „Vorname I.“ mit dem Spielerprofil (nur Zwischenüberschriften und Spielblöcke).
function linkArticlePlayerNames(html) {
  const players = (PADEL_DATA?.allPlayers || PADEL_DATA?.players || window.PADEL_PLAYERS || [])
    .filter(player => player?.id && player?.name);
  if (!html || !players.length) return html || '';

  const playersByKey = new Map(players.map(player => [player.name.replace(/\.$/, ''), player]));
  const pattern = new RegExp(
    `(^|[^\\p{L}])(${[...playersByKey.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')})\\.?(?![\\p{L}])`,
    'gu'
  );

  return String(html).split(/(<[^>]*>)/).map(part => {
    if (part.startsWith('<')) return part;
    return part.replace(pattern, (match, prefix, key) => {
      const player = playersByKey.get(key);
      const visibleName = match.slice(prefix.length);
      return `${prefix}${renderPlayerProfileLink(player, 'article-player-link', visibleName)}`;
    });
  }).join('');
}

// Redaktionelle Partie-Links im Fließtext: [Linktext](partie:<match-id>).
function linkArticleMatches(html) {
  return String(html).replace(articleMatchLinkPattern, (match, label, matchId) => {
    const id = escapeHtml(matchId);
    const attributes = window.PadelLiveTicker?.hasHistory(matchId)
      ? `data-live-open-match="${id}" aria-label="Spielverlauf öffnen: ${escapeHtml(label)}"`
      : `data-match-statistics="${id}" aria-label="Partie öffnen: ${escapeHtml(label)}"`;
    return `<button type="button" class="text-link inline-link article-inline-match-link" ${attributes}>${label}</button>`;
  });
}

function renderArticleBlock(block) {
  if (block.type === 'h') return `<h4>${linkArticlePlayerNames(block.text)}</h4>`;
  if (block.type === 'match') {
    let matchup = block.text;
    let result = block.result;
    let resultLabel = block.resultLabel || 'Ergebnis';
    if (!result) {
      [matchup, result] = block.text.split(/\s*\|\s*Ergebnis:\s*/);
      resultLabel = 'Ergebnis';
    }
    const match = block.matchId ? getMatchById(block.matchId) : null;
    const statisticsDetail = window.PadelMatchStatistics?.entry(match, PADEL_DATA);
    const detail = statisticsDetail || (match && getMatchStage(match) === 'final-four'
      ? {
          attributes: `data-live-open-match="${escapeHtml(match.id)}" aria-label="Spielverlauf öffnen"`,
          icon: ''
        }
      : null);
    return `<div class="article-match${detail ? ' has-partie-detail' : ''}">
      ${detail ? `<button type="button" class="article-match-action" ${detail.attributes}></button>` : ''}
      <span>${linkArticlePlayerNames(matchup)}</span>
      ${result ? `<span class="article-match-result">${resultLabel}: ${result}${detail?.icon || ''}</span>` : ''}
    </div>`;
  }
  if (block.type === 'quote') {
    return `<blockquote>
      <p>${block.text}</p>
      <cite>${block.author}</cite>
    </blockquote>`;
  }
  return `<p>${linkArticleMatches(block.text)}</p>`;
}

let homeAnnouncementExpiryTimer = null;

function getVisibleHomeAnnouncement(announcement, now = new Date()) {
  if (!announcement) return null;
  if (!announcement.expiresAt) return announcement;

  const expiresAt = Date.parse(announcement.expiresAt);
  if (!Number.isFinite(expiresAt)) return announcement;

  return now.getTime() < expiresAt ? announcement : null;
}

function renderHomeAnnouncement(now = new Date()) {
  const container = document.getElementById('home-announcement');
  const announcement = getVisibleHomeAnnouncement(PADEL_DATA.homeAnnouncement, now);

  container.hidden = !announcement;
  container.innerHTML = announcement
    ? `${announcement.label ? `<div class="eyebrow">${escapeHtml(announcement.label)}</div>` : ''}${renderArticleCard(announcement, { newspaper: false })}${announcement.link ? `<button class="text-link" data-nav-target="${escapeHtml(announcement.link.target)}">${escapeHtml(announcement.link.label)}</button>` : ''}`
    : '';

  if (homeAnnouncementExpiryTimer !== null) {
    window.clearTimeout(homeAnnouncementExpiryTimer);
    homeAnnouncementExpiryTimer = null;
  }

  const expiresAt = Date.parse(PADEL_DATA.homeAnnouncement?.expiresAt || '');
  const remainingMs = expiresAt - now.getTime();
  if (!Number.isFinite(expiresAt) || remainingMs <= 0) return;

  const maxBrowserTimeoutMs = 2_147_483_647;
  homeAnnouncementExpiryTimer = window.setTimeout(
    () => renderHomeAnnouncement(),
    Math.min(remainingMs, maxBrowserTimeoutMs)
  );
}

function getHomeSeasonPodiumPlacements() {
  if (!PADEL_DATA?.completedAt
    || !['direct-final-four', 'top8-semifinals'].includes(getCompetitionConfig().tournamentMode)) return [];

  const matches = getFinalFourMatches();
  if (!getFinalFourDetailEntryMatchId(matches)
    || matches.some(match => isCancelledMatch(match)
      || ![1, 2].includes(match.sieger)
      || !match.ergebnis)) return [];

  const { stats } = getFinalFourStats(matches);
  if (stats.length !== 4) return [];

  const playersByName = new Map(PADEL_DATA.players.map(player => [player.name, player]));
  const placements = stats.slice(0, 3).map((stat, index) => ({
    place: index + 1,
    player: playersByName.get(stat.name)
  }));
  return placements.every(placement => placement.player) ? placements : [];
}

function renderHomeSeasonPodium() {
  const container = document.getElementById('home-season-podium');
  if (!container) return;

  const placements = getHomeSeasonPodiumPlacements();
  const overviewMatchId = getFinalFourDetailEntryMatchId();
  container.hidden = placements.length !== 3;
  container.innerHTML = placements.length === 3 ? `
    <div class="home-season-podium-kicker">Saison ${escapeHtml(PADEL_DATA.label || selectedSeason.label || selectedSeason.id)} beendet</div>
    <h2 id="home-season-podium-title">Unser Champion</h2>
    ${renderFinalFourPodiumSteps(placements.map(placement => ({
      place: placement.place,
      playerId: placement.player.id,
      displayName: placement.player.name
    })), { overviewMatchId })}
  ` : '';
}

function renderTop8QualificationFlow() {
  if (getCompetitionConfig().tournamentMode !== 'top8-semifinals' || (PADEL_DATA.knockout && (getCompetitionConfig().qualificationPlaces!==8 || PADEL_DATA.knockout.basis!=='rank' || PADEL_DATA.knockout.pairing!=='strong'))) return '';
  return window.PadelSearchCore.renderQualificationFlow(true);
}

function renderPredictionAccountTypeIcon(entry) {
  if (typeof entry?.is_player !== 'boolean') return '';
  const baseLabel = entry.is_player ? 'Spieler' : 'Tipper';
  const podiumRank = [1, 2, 3].includes(Number(entry.previous_prediction_rank)) ? Number(entry.previous_prediction_rank)
    : entry.previous_prediction_winner === true ? 1 : 0;
  const seasonLabel = String(entry.previous_prediction_season_label || '').trim();
  const label = podiumRank ? `${baseLabel} · ${podiumRank === 1 ? 'Tippsieger' : `Platz ${podiumRank} im Tippspiel`}${seasonLabel ? ` ${seasonLabel}` : ''}` : baseLabel;
  const podiumClass = podiumRank ? ` is-podium r${podiumRank}` : '';
  const icon = entry.is_player
    ? '<g transform="rotate(40 12 12)"><path d="M12 1.4C16.3 1.4 18.6 4.4 18.6 8C18.6 11.3 16.6 13.6 14.4 15C13.7 15.6 13.4 16.6 13.4 17.6V21.8Q13.4 22.6 12.6 22.6H11.4Q10.6 22.6 10.6 21.8V17.6C10.6 16.6 10.3 15.6 9.6 15C7.4 13.6 5.4 11.3 5.4 8C5.4 4.4 7.7 1.4 12 1.4Z"/><path d="M10 5.8h.01M14 5.8h.01M12 8h.01M10 10.2h.01M14 10.2h.01"/></g>'
    : '<path d="M2 9a3 3 0 0 1 0 6v3a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-3a3 3 0 0 1 0-6V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="m9 12 2 2 4-4"/>';
  return `<span class="prediction-account-type-icon${podiumClass}" role="img" aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icon}</svg></span>`;
}

function renderTrophyIcon(label, additionalClass = '') {
  const extraClass = additionalClass ? ` ${escapeHtml(additionalClass)}` : '';
  return `<span class="prediction-achievement-icon prediction-achievement-icon--winner${extraClass}" role="img" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}"><svg viewBox="0 0 28 32" aria-hidden="true" focusable="false"><path d="M8 3h12v5c0 5-2.4 8.5-6 10-3.6-1.5-6-5-6-10V3Z"/><path d="M8 6H4v2c0 4 2 6 5.3 6.7M20 6h4v2c0 4-2 6-5.3 6.7"/><path d="M14 18v6M11 24h6v4M9 28h10"/></svg></span>`;
}


function renderLeagueRankingAchievementIcon(player) {
  const achievement = previousLeagueRankingAchievements.get(player?.id);
  if (!achievement) return '';
  if (achievement.kind === 'final_four') {
    const seasonLabel = String(achievement.seasonLabel || '').trim();
    const label = `Final Four${seasonLabel ? ` ${seasonLabel}` : ''}`;
    return `<span class="prediction-achievement-icon prediction-achievement-icon--final-four ranking-player-achievement" role="img" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">
      <svg class="ranking-player-achievement-laurel" viewBox="0 0 1255.92 1166.47" aria-hidden="true" focusable="false">
        <g class="ranking-player-achievement-laurel-stems">
          <path d="M557.89 1161.81C222.45 1108.78 108.83 690.9 211.51 408.18c36.54-100.61 105.11-186.32 189.43-251.48"/>
          <path d="M698.03 1161.81c335.44-53.03 449.06-470.91 346.38-753.63-36.54-100.61-105.11-186.32-189.43-251.48"/>
        </g>
        <g class="ranking-player-achievement-laurel-leaves">
          <path d="M427.94 1121.56s80.68-130-36.83-314.82c-4.43 9.89-62.18 171.83 36.83 314.82ZM350.99 1068.8S203.11 1108.06 60.59 941.76c10.75-1.35 182.49-9.37 290.4 127.04ZM221.06 880.71S69.3 861.32 0 653.56c10.46 2.8 172.56 60.13 221.06 227.15ZM172.21 672.06S34.72 604.92 35.87 385.91c9.01 6.02 144.08 112.4 136.34 286.15ZM194.15 451.28S79.69 349.75 139.49 139.06c7.07 8.21 108.69 146.9 54.66 312.22ZM265.07 294.13S200.35 162.55 324.6 0c3.33 9.82 44.14 169.22-59.53 294.13ZM273.65 979.19s124.57-113.02 62.56-340.04c-7.78 9-118.53 154.78-62.56 340.04ZM183.33 725.92s130.61-74.07 135.53-294.87c-9.35 6.39-135.2 104.98-135.53 294.87ZM308.07 275.41c37.43-27.19 80.51-45.93 124.95-58.81-.09 9.22-1.36 18.42-3.77 27.31-2.98 11.02-7.68 21.51-12.86 31.69-41.4 81.32-125.52 158.37-217.36 176.43.3-10.34 7.29-24.21 10.17-34.36 16.65-58.66 49.18-106.17 98.87-142.27ZM410.22 132.82C471.23 83.5 549.44 55.89 627.89 55.97c1.88 24.66-30.62 47.43-47.64 60.31-38.98 29.48-79.99 49.56-127.66 62.42-29.34 7.92-62.33 14.28-92.79 14.23-.91 0-1.95-.07-2.51-.78-.8-1.03-.04-2.5.73-3.56 6.03-8.36 13.82-15.26 20.15-23.39 9.47-12.14 20.09-22.72 32.06-32.4Z"/>
          <path d="M827.98 1121.56s-80.68-130 36.83-314.82c4.43 9.89 62.18 171.83-36.83 314.82ZM904.93 1068.8s147.88 39.26 290.4-127.04c-10.75-1.35-182.49-9.37-290.4 127.04ZM1034.86 880.71s151.77-19.39 221.06-227.15c-10.46 2.8-172.56 60.13-221.06 227.15ZM1083.71 672.06s137.49-67.14 136.34-286.15c-9.01 6.02-144.08 112.4-136.34 286.15ZM1061.77 451.28s114.46-101.53 54.66-312.22c-7.07 8.21-108.69 146.9-54.66 312.22ZM990.85 294.13S1055.57 162.55 931.32 0c-3.33 9.82-44.14 169.22 59.53 294.13ZM982.27 979.19s-124.57-113.02-62.56-340.04c7.78 9 118.53 154.78 62.56 340.04ZM1072.59 725.92S941.98 651.85 937.06 431.05c9.35 6.39 135.2 104.98 135.53 294.87ZM947.85 275.41c-37.43-27.19-80.51-45.93-124.95-58.81.09 9.22 1.36 18.42 3.77 27.31 2.98 11.02 7.68 21.51 12.86 31.69 41.4 81.32 125.52 158.37 217.36 176.43-.3-10.34-7.29-24.21-10.17-34.36-16.65-58.66-49.18-106.17-98.87-142.27ZM845.7 132.82C784.69 83.5 706.49 55.89 628.04 55.98c-1.88 24.66 30.62 47.43 47.64 60.31 38.98 29.48 79.99 49.56 127.66 62.42 29.34 7.92 62.33 14.28 92.79 14.23.91 0 1.95-.07 2.51-.78.8-1.03.04-2.5-.73-3.56-6.03-8.36-13.82-15.26-20.15-23.39-9.47-12.14-20.09-22.72-32.06-32.4Z"/>
        </g>
      </svg>
    </span>`;
  }
  const seasonLabel = String(achievement.seasonLabel || '').trim();
  return renderTrophyIcon(`Champion${seasonLabel ? ` ${seasonLabel}` : ''}`, 'ranking-player-achievement');
}

function renderHomePredictionLeaderboard() {
  const target = document.getElementById('home-prediction-ranking');
  if (!target || !homePredictionLeaderboardReady) return;
  target.classList.remove('loading-skeleton', 'skeleton-ranking');
  target.removeAttribute('aria-hidden');
  if (homePredictionLeaderboardError) {
    target.innerHTML = '<div class="hint">Die Tipprangliste kann gerade nicht geladen werden.</div>';
    return;
  }
  if (!homePredictionLeaderboard.length) {
    target.innerHTML = `<div class="hint">${PADEL_DATA?.completedAt
      ? 'In dieser Saison wurden keine Tipps abgegeben.'
      : 'Noch keine Tippwertung vorhanden.'}</div>`;
    return;
  }
  const authenticatedUserId = window.PadelKonto?.getSession?.()?.user?.id || null;
  const leaderboardEntries = getHomePredictionRankingEntries(homePredictionLeaderboard, authenticatedUserId);
  target.innerHTML = leaderboardEntries.map(({ entry, rank, separated }) => `
    <div class="mini-rank-row r${rank}${entry.user_id === authenticatedUserId ? ' viewer-highlight' : ''}${separated ? ' home-ranking-selected-row' : ''}">
      <span class="rank-position">${rank}</span>
      <span class="mini-rank-name"><span class="prediction-rank-account"><span class="prediction-rank-account-name">${escapeHtml(entry.display_name)}</span>${renderPredictionAccountTypeIcon(entry)}</span></span>
      <span class="rank-score">${Number(entry.points) || 0} Pkt.</span>
    </div>
  `).join('');
}

function getHomePredictionRankingEntries(leaderboard, authenticatedUserId, limit = 4) {
  const topCount = Math.max(0, Number(limit) || 4);
  const entries = leaderboard.slice(0, topCount).map((entry, index) => ({
    entry,
    rank: index + 1,
    separated: false
  }));
  if (!authenticatedUserId) return entries;

  const ownIndex = leaderboard.findIndex(entry => entry.user_id === authenticatedUserId);
  if (ownIndex >= topCount) {
    entries.push({
      entry: leaderboard[ownIndex],
      rank: ownIndex + 1,
      separated: true
    });
  }
  return entries;
}

function getHomeRankingEntries(rankedPlayers, selectedPlayerId, limit = 4) {
  const topCount = Math.max(0, Number(limit) || 4);
  const entries = rankedPlayers.slice(0, topCount).map((player, index) => ({
    player,
    rank: player.rank ?? index + 1,
    separated: false
  }));
  if (!selectedPlayerId) return entries;

  const selectedIndex = rankedPlayers.findIndex(player => player.id === selectedPlayerId);
  if (selectedIndex >= topCount) {
    entries.push({
      player: rankedPlayers[selectedIndex],
      rank: rankedPlayers[selectedIndex].rank ?? selectedIndex + 1,
      separated: true
    });
  }
  return entries;
}

async function refreshHomePredictionLeaderboard() {
  if (!selectedSeason?.id || isCupSeason()) return;
  const requestId = ++homePredictionLeaderboardRequest;
  const requestedSeasonId = selectedSeason.id;
  try {
    const leaderboard = await loadDatabasePredictionLeaderboard(selectedSeason);
    if (requestId !== homePredictionLeaderboardRequest || selectedSeason?.id !== requestedSeasonId) return;
    homePredictionLeaderboard = leaderboard;
    homePredictionLeaderboardError = '';
  } catch (error) {
    if (requestId !== homePredictionLeaderboardRequest || selectedSeason?.id !== requestedSeasonId) return;
    homePredictionLeaderboard = [];
    homePredictionLeaderboardError = error.message || 'Unbekannter Fehler';
    console.warn('Tipprangliste für die Startseite konnte nicht geladen werden:', error);
  } finally {
    if (requestId !== homePredictionLeaderboardRequest || selectedSeason?.id !== requestedSeasonId) return;
    homePredictionLeaderboardReady = true;
    renderHomePredictionLeaderboard();
  }
}

function renderHomeMatchPosterAction(match) {
  const label = escapeHtml(`Partie ansehen, ${getMatchDisplayLabel(match)}`);
  const attributes = `class="secondary-button" aria-label="${label}"`;
  const id = escapeHtml(match.id);
  if (getMatchStage(match) === 'final-four') {
    return `<button type="button" ${attributes} data-live-open-match="${id}">Partie ansehen</button>`;
  }
  if (window.PadelMatchStatistics?.entry(match, PADEL_DATA)) {
    return `<button type="button" ${attributes} data-match-statistics="${id}">Partie ansehen</button>`;
  }

  const routing = window.PadelSeasonRouting;
  const url = routing.getSectionUrl(selectedSeason.id, 'partien');
  url.hash = routing.getMatchListAnchor(match);
  return `<a ${attributes} href="${escapeHtml(url.href)}">Partie ansehen</a>`;
}

let homeNextMatchesTimer = null;

function renderHomeNextMatches(now = Date.now()) {
  window.clearTimeout(homeNextMatchesTimer);
  const matchday = window.PadelHomeMatchday;
  const nextMatchEntries = PADEL_DATA.matches
    .filter(match => !isCancelledMatch(match) && match.sieger === null && !matchday?.showsMatch?.(match.id))
    .map(match => ({ kind: 'match', match, timestamp: Date.parse(match.matchAt) }));
  const nextTrainingEntries = [...publicTrainingFeed.matchday, ...publicTrainingFeed.upcoming]
    .filter(training => !matchday?.showsTraining?.(training.sessionId))
    .map(training => ({ kind: 'training', training, timestamp: getHomeTrainingTimestamp(training) }));
  const nextEntries = [...nextMatchEntries, ...nextTrainingEntries]
    .filter(entry => entry.timestamp > now)
    .sort((left, right) => left.timestamp - right.timestamp)
    .slice(0, 3);
  const allMatchesPlayed = PADEL_DATA.matches.every(isCompletedSeasonMatch);
  const emptyListText = PADEL_DATA.matches.length === 0
    ? 'Der Spielplan folgt.'
    : allMatchesPlayed
    ? 'Alle Partien sind gespielt.'
    : 'Keine weiteren Partien terminiert.';

  document.getElementById('home-next-matches').innerHTML = nextEntries.length
    ? nextEntries.map(entry => entry.kind === 'training'
      ? renderHomeTrainingCard(entry.training)
      : renderHomeMatchCard(entry.match)).join('')
    : `<div class="hint">${emptyListText}</div>`;

  if (nextEntries.length) {
    const untilStart = nextEntries[0].timestamp - now;
    homeNextMatchesTimer = window.setTimeout(refreshHomeNextMatches, Math.min(untilStart, 2 ** 31 - 1));
  }
}

function refreshHomeNextMatches() {
  if (renderedSections.has('start')) renderHomeNextMatches();
}

window.addEventListener('padel:home-matchday-changed', refreshHomeNextMatches);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshHomeNextMatches();
});

function updateHomeArticleLayout(hasArticle) {
  const grid = document.querySelector('#start .home-grid');
  const withoutArticle = !hasArticle;
  if (grid.classList.contains('home-grid--without-article') === withoutArticle) return;

  const side = grid.querySelector('.home-side');
  const overview = document.getElementById('home-final-four-cta');
  const tipRanking = document.getElementById('home-prediction-ranking').closest('.widget');
  if (withoutArticle) {
    document.getElementById('home-match-posters').after(overview);
    document.getElementById('home-next-matches').closest('.widget').before(tipRanking);
  } else {
    side.prepend(overview);
    document.getElementById('home-recent-matches').closest('.widget').after(tipRanking);
  }
  grid.classList.toggle('home-grid--without-article', withoutArticle);
}

function renderHome() {
  ['home-short-info', 'home-ranking', 'home-next-matches', 'home-recent-matches'].forEach(id => {
    const target = document.getElementById(id);
    target?.classList.remove('loading-skeleton', 'skeleton-ranking', 'skeleton-match-list', 'skeleton-short-info');
    target?.removeAttribute('aria-hidden');
  });

  document.getElementById('home-short-info').innerHTML = (PADEL_DATA.shortInfo || [])
    .map(item => `<li>${item}</li>`)
    .join('');

  const qualificationFlow = document.getElementById('home-qualification-flow');
  if (qualificationFlow) {
    qualificationFlow.innerHTML = renderTop8QualificationFlow();
    qualificationFlow.hidden = !qualificationFlow.innerHTML;
  }

  renderHomeAnnouncement();
  renderHomeSeasonPodium();
  const showMatchPosters = !isDetailEmbed && (!selectedSeason.hidden || selectedSeason.id === '2026-test');
  window.PadelHomeMatchday?.setPublicSeason(showMatchPosters ? {
    matches: PADEL_DATA.matches,
    trainings: publicTrainingFeed.matchday,
    players: PADEL_DATA.allPlayers || PADEL_DATA.players,
    getTrainingTimestamp: getHomeTrainingTimestamp,
    getMatchLabel: getMatchDisplayLabel,
    renderAction: renderHomeMatchPosterAction
  } : null);

  const article = getCurrentArticle(PADEL_DATA.articles);
  const homeArticle = document.getElementById('home-articles');
  homeArticle.closest('.widget-articles').hidden = !article;
  updateHomeArticleLayout(Boolean(article));
  homeArticle.innerHTML = article ? renderArticleCard(article, {
    bodyId: 'home-article-body', footerLink: renderHomeArticleArchiveLink(), expanded: !isMobileViewport()
  }) : '';

  const finalFourCta = document.getElementById('home-final-four-cta');
  const finalFourLink = document.getElementById('home-final-four-link');
  const finalFourEntryMatchId = getFinalFourDetailEntryMatchId();
  if (finalFourCta && finalFourLink) {
    finalFourCta.hidden = !finalFourEntryMatchId;
    if (finalFourEntryMatchId) finalFourLink.dataset.liveOpenMatch = finalFourEntryMatchId;
    else delete finalFourLink.dataset.liveOpenMatch;
  }

  const homeRankingEntries = getHomeRankingEntries(
    getRankedPlayers(),
    isParticipantView() ? selectedViewerId : null,
    getCompetitionConfig().homeRankingLimit
  );
  document.getElementById('home-ranking').innerHTML = homeRankingEntries
    .map(({ player: p, rank, separated }) => {
      const spielDiffStr = p.stats.partien > 0 ? formatStatDiff(p.stats.spielDiff) : '—';
      const spielDiffClass = getDeltaClass(p.stats.spielDiff);

      return `<div class="mini-rank-row r${rank}${isSelectedPlayer(p.name) ? ' viewer-highlight' : ''}${separated ? ' home-ranking-selected-row' : ''}"${renderPlayerProfileRowAttributes(p)}>
      <span class="rank-position">${rank}</span>
      <span class="mini-rank-name"><span class="ranking-player-name">${renderPlayerProfileLink(p)}${renderLeagueRankingAchievementIcon(p)}</span></span>
      <span class="mini-rank-values">
        <span class="mini-rank-games">${p.stats.partien}</span>
        <span class="rank-score">${p.stats.punkte}</span>
        <span class="mini-rank-diff ${p.stats.partien > 0 ? spielDiffClass : 'neu'}">${spielDiffStr}</span>
      </span>
    </div>`;
    })
    .join('');
  renderHomePredictionLeaderboard();

  renderHomeNextMatches();

  const playedMatches = PADEL_DATA.matches.filter(match => match.sieger !== null);
  const recentMatchEntries = playedMatches
    .filter(match => match.sieger !== null && match.ergebnis)
    .map(match => ({ kind: 'match', match, timestamp: getHomeFeedTimestamp(toDateKey(match.datum), match.uhrzeit) }));
  const recentTrainingEntries = publicTrainingFeed.recent
    .map(training => ({ kind: 'training', training, timestamp: getHomeFeedTimestamp(training.playedOn, training.displayTime) }));
  const recentEntries = [...recentMatchEntries, ...recentTrainingEntries]
    .sort((left, right) => right.timestamp - left.timestamp)
    .slice(0, 3);
  const emptyRecentMatchesText = playedMatches.length === 0 && publicTrainingFeed.recent.length === 0
    ? 'Noch keine Partien gespielt.'
    : 'Noch keine Partien mit Ergebnis.';

  document.getElementById('home-recent-matches').innerHTML = recentEntries.length
    ? recentEntries.map(entry => entry.kind === 'training'
      ? renderHomeTrainingCard(entry.training, { recent: true })
      : renderHomeMatchCard(entry.match)).join('')
    : `<div class="hint">${emptyRecentMatchesText}</div>`;
}

function renderStatTeamPlayers(players) {
  return `<span class="stat-team-players">${renderTeamPlayers(players, 'stat-team-player')}</span>`;
}

function isAllTimeStatistics() {
  return statisticsMode === 'all-time';
}

function getStatisticsData() {
  return isAllTimeStatistics() && allTimeStatisticsData ? allTimeStatisticsData : PADEL_DATA;
}

function getStatisticsMatches() {
  const matches = getStatisticsData()?.matches || [];
  return isAllTimeStatistics()
    ? matches.filter(match => match.sieger !== null && match.saetze)
    : matches.filter(countsForRanking);
}

function getStatisticsPlayers() {
  return getStatisticsData()?.players || [];
}

function getStatisticsPlayerFilter() {
  const key = isAllTimeStatistics() ? 'all-time' : 'season';
  if (!statisticsPlayerFilters.has(key)) {
    statisticsPlayerFilters.set(key, new Set(getStatisticsPlayers().map(player => player.id)));
  }
  return statisticsPlayerFilters.get(key);
}

function formatStatisticsMatchLabel(match) {
  const matchLabel = getMatchDisplayLabel(match);
  if (!isAllTimeStatistics()) return matchLabel;

  const seasonId = normalizeSeasonId(match.seasonId);
  const season = getAllSeasonOptions().find(option => option.id === seasonId || option.label === match.seasonLabel);
  const seasonLabel = season?.label || match.seasonLabel || '';
  const [, type, year] = seasonLabel.match(/^(Sommer|Winter|Cup) (\d{4})$/) || [];
  const shortLabel = season?.shortLabel || (type && `${type === 'Cup' ? type : type.slice(0, 2)}${year.slice(-2)}`);
  const prefix = shortLabel?.toUpperCase() || seasonLabel;
  return prefix ? `${prefix} · ${matchLabel}` : matchLabel;
}

// Partiebezeichnung in Statistik-Highlights öffnet die Partieansicht; Final-Four-Partien den Spielverlauf.
function renderStatisticsMatchLink(match) {
  const label = formatStatisticsMatchLabel(match);
  const id = escapeHtml(match.id);
  const attributes = getMatchStage(match) === 'final-four'
    ? `data-live-open-match="${id}" data-live-season-id="${escapeHtml(match.seasonId || '')}" aria-label="Spielverlauf öffnen: ${escapeHtml(label)}"`
    : `data-match-statistics="${id}" aria-label="Partie öffnen: ${escapeHtml(label)}"`;
  return `<button type="button" class="text-link inline-link stat-match-link" ${attributes}>${escapeHtml(label)}</button>`;
}

// Auf der Statistikseite zählen nur mittlere und große Zahlen, nicht die kleinen Unterzeilen.
const STATISTICS_NUMBER_MOTION_IGNORE = '.hint, .stat-meta-line, .sh-meta';

function renderStatisticsModeState({ loading = false } = {}) {
  document.querySelectorAll('[data-statistics-mode]').forEach(button => {
    const active = button.dataset.statisticsMode === statisticsMode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
    button.disabled = loading;
  });
  document.querySelectorAll('[data-season-only-statistic]').forEach(element => {
    element.hidden = isAllTimeStatistics();
  });
  document.querySelectorAll('[data-all-time-statistic]').forEach(element => {
    element.hidden = !isAllTimeStatistics();
  });

  const errorTarget = document.getElementById('statistics-load-error');
  if (errorTarget) {
    errorTarget.textContent = statisticsLoadError;
    errorTarget.hidden = !statisticsLoadError;
  }
}

async function setStatisticsMode(mode) {
  const nextMode = mode === 'all-time' ? 'all-time' : 'season';
  if (nextMode === statisticsMode && !(nextMode === 'all-time' && !allTimeStatisticsData)) return;
  if (nextMode !== statisticsMode && playerProfilePresentation === 'panel') {
    closePlayerProfile({ immediate: true, restoreFocus: false });
  }

  statisticsLoadError = '';
  if (nextMode === 'all-time') {
    renderStatisticsModeState({ loading: true });
    try {
      await loadAllTimeStatisticsData();
    } catch (error) {
      statisticsLoadError = 'Die All-Time-Statistik konnte nicht geladen werden. Bitte versuche es später erneut.';
      renderStatisticsModeState();
      console.error(error);
      return;
    }
  }

  statisticsMode = nextMode;
  chart?.destroy();
  placementChart?.destroy();
  chart = null;
  placementChart = null;
  window.PadelNumberMotion.update(document.getElementById('verlauf'), renderStatistik, { ignore: STATISTICS_NUMBER_MOTION_IGNORE });
  if (document.getElementById('verlauf')?.classList.contains('active')) initChart();
}

function getWinnerTeam(match) {
  if (match.sieger === 1) return match.team1.spieler;
  if (match.sieger === 2) return match.team2.spieler;
  return [];
}

function getWinnerProbability(match, data = getStatisticsData()) {
  const probability = getHistoricalMatchWinProbability(match, data);
  if (!probability || match.sieger === null) return null;

  return match.sieger === 1 ? probability.team1 : probability.team2;
}

function getMatchDisplayLabel(match) {
  if (match?.displayLabel) return match.displayLabel;
  const number = getMatchNumber(match);
  const prefix = String(match?.id || '').includes('-final-') ? 'Final' : 'Partie';
  return number ? `${prefix} ${number}` : 'Partie';
}

function formatWinnerResult(match) {
  return formatResultForPlayer(match.ergebnis, match.sieger === 1);
}

function getMatchGameStats(match) {
  const scores = [...String(match.ergebnis || '').matchAll(/(\d+)\s*:\s*(\d+)/g)];
  let team1Games = 0;
  let team2Games = 0;

  scores.forEach(score => {
    const team1Score = Number(score[1]);
    const team2Score = Number(score[2]);
    if (team1Score > 7 || team2Score > 7) return;

    team1Games += team1Score;
    team2Games += team2Score;
  });

  const winnerGames = match.sieger === 1 ? team1Games : team2Games;
  const loserGames = match.sieger === 1 ? team2Games : team1Games;

  return {
    team1Games,
    team2Games,
    winnerGames,
    loserGames,
    diff: winnerGames - loserGames
  };
}

function parseRegularSetScore(rawSet) {
  const normalized = String(rawSet || '')
    .replace(/\([^)]*\)/g, '')
    .trim();
  const match = normalized.match(/^(\d+)\s*:\s*(\d+)$/);

  if (!match) return null;
  return [Number(match[1]), Number(match[2])];
}

function getRegularSetScores(match) {
  const scoreCount = isSingleSetMatch(match) ? 1 : 2;
  return [...String(match?.ergebnis || '').matchAll(/(\d+)\s*:\s*(\d+)/g)]
    .map(score => parseRegularSetScore(`${score[1]}:${score[2]}`))
    .filter(Boolean)
    .slice(0, scoreCount);
}

function getPlayerSetDominance(player, matches = []) {
  let spielDiff = 0;
  let setCount = 0;

  matches
    .filter(match => match.sieger !== null && match.ergebnis)
    .filter(match => match.team1.spieler.includes(player.name) || match.team2.spieler.includes(player.name))
    .forEach(match => {
      const isTeam1 = match.team1.spieler.includes(player.name);
      getRegularSetScores(match).forEach(([team1Games, team2Games]) => {
        spielDiff += isTeam1 ? team1Games - team2Games : team2Games - team1Games;
        setCount += 1;
      });
    });

  return { spielDiff, setCount };
}

function getNormalizedWinnerSetAverages() {
  const setTotals = [
    { winnerGames: 0, loserGames: 0, count: 0 },
    { winnerGames: 0, loserGames: 0, count: 0 }
  ];
  const matchDiffs = [];
  const playedMatches = getStatisticsMatches()
    .filter(match => match.sieger !== null && match.ergebnis);

  playedMatches.forEach(match => {
    const sets = getRegularSetScores(match);

    sets.forEach(([team1Games, team2Games], index) => {
      if (team1Games === team2Games) return;

      setTotals[index].winnerGames += Math.max(team1Games, team2Games);
      setTotals[index].loserGames += Math.min(team1Games, team2Games);
      setTotals[index].count += 1;
    });

    const matchStats = getMatchGameStats(match);
    if (Number.isFinite(matchStats.diff)) matchDiffs.push(matchStats.diff);
  });

  const sets = setTotals.map(total => {
    if (!total.count || !total.winnerGames) return null;

    const winnerAverage = total.winnerGames / total.count;
    const loserAverage = total.loserGames / total.count;
    return {
      count: total.count,
      winnerAverage,
      loserAverage,
      normalizedWinner: 6,
      normalizedLoser: (loserAverage / winnerAverage) * 6
    };
  });

  return {
    playedMatches: playedMatches.length,
    averageMatchDiff: average(matchDiffs),
    sets
  };
}

function getPlayedMatchesWithProbability() {
  const data = getStatisticsData();
  return getStatisticsMatches()
    .filter(match => match.sieger !== null)
    .map(match => ({
      match,
      probability: getHistoricalMatchWinProbability(match, data)
    }))
    .filter(item => item.probability);
}

const FAVORITE_CHECK_MIN_PROBABILITY = 55;

function getFavoriteCheckStats(matches = getPlayedMatchesWithProbability()) {
  const favoriteMatches = matches
    .filter(({ probability }) => Math.max(probability.team1, probability.team2) >= FAVORITE_CHECK_MIN_PROBABILITY);
  const favoriteWins = favoriteMatches.filter(({ match, probability }) => {
    const favorite = probability.team1 > probability.team2 ? 1 : 2;
    return match.sieger === favorite;
  }).length;

  return {
    matches: favoriteMatches.length,
    wins: favoriteWins,
    rate: favoriteMatches.length ? Math.round((favoriteWins / favoriteMatches.length) * 100) : null
  };
}

function renderFavoriteCheck() {
  const stats = getFavoriteCheckStats();

  if (!stats.matches) {
    document.getElementById('favorite-check').innerHTML = '<div class="hint">Noch keine Favoriten-Daten.</div>';
    return;
  }

  document.getElementById('favorite-check').innerHTML = `
    <div class="stat-main">${stats.rate}%</div>
    <div class="hint">Favoriten gewannen ${stats.wins} von ${stats.matches} Partien.</div>
  `;
}

function renderAverageSetScoreFact() {
  const target = document.getElementById('stats-average-set-score');
  if (!target) return;

  const averages = getNormalizedWinnerSetAverages();
  const setRows = [
    ...averages.sets
    .map((setAverage, index) => {
      if (!setAverage) return '';

      return `<div class="stat-split-row">
        <span class="stat-split-label">Satz ${index + 1}</span>
        <span class="stat-split-value">6 : ${formatDecimal(setAverage.normalizedLoser)}</span>
      </div>`;
    }),
    Number.isFinite(averages.averageMatchDiff)
      ? `<div class="stat-split-row">
          <span class="stat-split-label">Gesamt</span>
          <span class="stat-split-value">${formatSignedDecimal(averages.averageMatchDiff)}</span>
        </div>`
      : ''
  ]
    .filter(Boolean)
    .join('');

  target.innerHTML = setRows
    ? `<div class="stat-split-score">${setRows}</div>
       <div class="hint">Die Sieger gewannen im Schnitt mit ${formatDecimal(averages.averageMatchDiff)} Spielen Abstand.</div>`
    : '<div class="hint">Noch keine gespielten Partien.</div>';
}

function getRankingDeviationGroups(fromMode, toMode, topDirection = 'negative') {
  const fromMap = getRankingPositionMap(fromMode);
  const toMap = getRankingPositionMap(toMode);
  const items = PADEL_DATA.players
    .map(player => {
      const fromRank = fromMap.get(player.name);
      const toRank = toMap.get(player.name);

      if (!Number.isFinite(fromRank) || !Number.isFinite(toRank)) return null;
      return {
        player,
        fromRank,
        toRank,
        delta: toMode === 'elo' ? toRank - fromRank : fromRank - toRank
      };
    })
    .filter(Boolean);

  const topIsPositive = topDirection === 'positive';

  return {
    up: items
      .filter(item => topIsPositive ? item.delta > 0 : item.delta < 0)
      .sort((a, b) =>
        (topIsPositive ? b.delta - a.delta : a.delta - b.delta) ||
        a.toRank - b.toRank ||
        a.fromRank - b.fromRank ||
        a.player.name.localeCompare(b.player.name, 'de')
      )
      .slice(0, 3),
    down: items
      .filter(item => topIsPositive ? item.delta < 0 : item.delta > 0)
      .sort((a, b) =>
        (topIsPositive ? a.delta - b.delta : b.delta - a.delta) ||
        a.toRank - b.toRank ||
        a.fromRank - b.fromRank ||
        a.player.name.localeCompare(b.player.name, 'de')
      )
      .slice(0, 3)
  };
}

function renderRankingDeviationFact(targetId, fromMode, toMode, topDirection = 'negative') {
  const target = document.getElementById(targetId);
  if (!target) return;

  const modeLabels = {
    points: 'Punkte',
    elo: 'Elo'
  };
  const labels = getRankingDeviationLabels();
  const { up, down } = getRankingDeviationGroups(fromMode, toMode, topDirection);
  const renderShiftItem = item => `<div class="stat-shift-item">
    <div class="stat-shift-head">
      ${renderPlayerProfileLink(item.player, `stat-shift-name ${isSelectedPlayer(item.player.name) ? 'viewer-player' : ''}`)}
      <span class="stat-shift-value ${getDeltaClass(item.delta)}">${formatSignedInteger(item.delta)}</span>
    </div>
    <div class="hint stat-meta-line">${toMode === 'elo'
      ? `${modeLabels[toMode]} #${item.toRank} -> ${modeLabels[fromMode]} #${item.fromRank}`
      : `${modeLabels[fromMode]} #${item.fromRank} -> ${modeLabels[toMode]} #${item.toRank}`}</div>
  </div>`;

  target.innerHTML = `
    <div class="stat-shift-groups">
      <div class="stat-shift-group">
        <h3>${escapeHtml(labels.top)}</h3>
        <div class="stat-shift-list">${up.length ? up.map(renderShiftItem).join('') : '<div class="hint">Keine Aufsteiger.</div>'}</div>
      </div>
      <div class="stat-shift-group">
        <h3>${escapeHtml(labels.bottom)}</h3>
        <div class="stat-shift-list">${down.length ? down.map(renderShiftItem).join('') : '<div class="hint">Keine Absteiger.</div>'}</div>
      </div>
    </div>
  `;
}

// Lospech/Losglück: Team-Elo gegen Gegner-Team-Elo über alle Ligapartien der Saison,
// mit der Team-Elo-Formel der Auslosung. „Start“ nutzt das eingefrorene Start-Elo vor Saisonbeginn,
// „Aktuell“ das aktuelle Elo und nach dem offiziellen Saisonabschluss das eingefrorene End-Elo.
function getDrawLuckPlayerElo(player, mode = 'start', data = PADEL_DATA) {
  if (mode !== 'current') return Number(player.startElo);
  if (data?.completedAt && player.endElo !== null && player.endElo !== undefined
    && Number.isFinite(Number(player.endElo))) return Number(player.endElo);
  return getLatestPlayerEloValue(player);
}

function getPlayerDrawLuckElo(player, matches = PADEL_DATA.matches, data = PADEL_DATA, mode = 'start') {
  const elos = new Map(data.players.map(entry => [entry.name, getDrawLuckPlayerElo(entry, mode, data)]));
  const teamElos = [];
  const opponentElos = [];

  getPlayerMatches(player, matches)
    .filter(match => countsForRanking(match) && !isCancelledMatch(match))
    .forEach(match => {
      const teamIndex = getPlayerMatchTeamIndex(player, match);
      if (!teamIndex) return;

      const team = (teamIndex === 1 ? match.team1 : match.team2).spieler.map(name => elos.get(name));
      const opponents = (teamIndex === 1 ? match.team2 : match.team1).spieler.map(name => elos.get(name));
      if (team.length !== 2 || opponents.length !== 2) return;
      if ([...team, ...opponents].some(elo => !Number.isFinite(elo))) return;

      teamElos.push(getWeightedTeamElo(team));
      opponentElos.push(getWeightedTeamElo(opponents));
    });

  if (!teamElos.length) return null;

  const teamAverage = average(teamElos);
  const opponentAverage = average(opponentElos);
  return {
    teamAverage: Math.round(teamAverage),
    opponentAverage: Math.round(opponentAverage),
    diff: Math.round(teamAverage - opponentAverage)
  };
}

function renderDrawLuckFact(targetId) {
  const target = document.getElementById(targetId);
  if (!target) return;

  const currentTitle = PADEL_DATA.completedAt ? 'Elo zum Saisonende' : 'Aktuelles Elo';
  target.innerHTML = `
    <div class="stat-shift-groups">
      <div class="stat-shift-group">
        <div class="stat-shift-heading">
          <h3>Lospech</h3>
          <div class="stat-shift-heading-control">
            <div class="toggle" aria-label="Elo-Grundlage für Lospech und Losglück">
              <button type="button" data-draw-luck-elo-mode="start" title="Elo vor Saisonbeginn">Start</button>
              <button type="button" data-draw-luck-elo-mode="current" title="${currentTitle}">Aktuell</button>
            </div>
          </div>
        </div>
        <div class="stat-shift-list" data-draw-luck-list="unlucky"></div>
      </div>
      <div class="stat-shift-group">
        <h3>Losglück</h3>
        <div class="stat-shift-list" data-draw-luck-list="lucky"></div>
      </div>
    </div>
  `;
  updateDrawLuckFact(target);
}

// Aktualisiert nur Auswahl und Listen, damit der Umschalter erhalten bleibt und seine Auswahl gleiten kann.
function updateDrawLuckFact(target) {
  target.querySelectorAll('[data-draw-luck-elo-mode]').forEach(button => {
    const isActive = button.dataset.drawLuckEloMode === drawLuckEloMode;
    button.classList.toggle('active', isActive);
    button.setAttribute('aria-pressed', String(isActive));
  });

  const items = PADEL_DATA.players
    .map(player => ({ player, ...getPlayerDrawLuckElo(player, PADEL_DATA.matches, PADEL_DATA, drawLuckEloMode) }))
    .filter(item => Number.isFinite(item.diff));
  const byName = (a, b) => a.player.name.localeCompare(b.player.name, 'de');
  const unlucky = items.filter(item => item.diff < 0).sort((a, b) => a.diff - b.diff || byName(a, b)).slice(0, 3);
  const lucky = items.filter(item => item.diff > 0).sort((a, b) => b.diff - a.diff || byName(a, b)).slice(0, 3);
  const renderItem = item => `<div class="stat-shift-item" data-motion-key="${escapeHtml(item.player.id)}">
    <div class="stat-shift-head">
      ${renderPlayerProfileLink(item.player, `stat-shift-name ${isSelectedPlayer(item.player.name) ? 'viewer-player' : ''}`)}
      <span class="stat-shift-value ${getDeltaClass(item.diff)}">${formatSignedInteger(item.diff)}</span>
    </div>
    <div class="hint stat-meta-line">Team-Elo Ø ${item.teamAverage} · Gegner-Elo Ø ${item.opponentAverage}</div>
  </div>`;

  const unluckyList = target.querySelector('[data-draw-luck-list="unlucky"]');
  const luckyList = target.querySelector('[data-draw-luck-list="lucky"]');
  if (unluckyList) unluckyList.innerHTML = unlucky.length ? unlucky.map(renderItem).join('') : '<div class="hint">Kein Lospech.</div>';
  if (luckyList) luckyList.innerHTML = lucky.length ? lucky.map(renderItem).join('') : '<div class="hint">Kein Losglück.</div>';
}

function setDrawLuckEloMode(mode) {
  const nextMode = mode === 'current' ? 'current' : 'start';
  const previousMode = drawLuckEloMode;
  if (nextMode === previousMode) return;
  drawLuckEloMode = nextMode;
  const target = document.getElementById('stats-points-draw-factor-deviation');
  if (!target) return;
  window.PadelNumberMotion.update(target, () => updateDrawLuckFact(target), {
    ignore: STATISTICS_NUMBER_MOTION_IGNORE,
    getPreviousText(element) {
      if (!element.matches('.stat-shift-value')) return;
      const playerId = element.closest('[data-motion-key]')?.dataset.motionKey;
      const player = PADEL_DATA.players.find(entry => entry.id === playerId);
      if (!player) return;
      const previous = getPlayerDrawLuckElo(player, PADEL_DATA.matches, PADEL_DATA, previousMode);
      return formatSignedInteger(previous?.diff);
    }
  });
}

function getMatchLeaguePoints(match, teamIndex) {
  const [team1Sets, team2Sets] = String(match.saetze || '').split(':').map(Number);
  if (!Number.isFinite(team1Sets) || !Number.isFinite(team2Sets)) return 0;

  const ownSets = teamIndex === 1 ? team1Sets : team2Sets;
  const opponentSets = teamIndex === 1 ? team2Sets : team1Sets;

  if (ownSets === 2 && opponentSets === 0) return 3;
  if (ownSets === 2 && opponentSets === 1) return 2;
  if (ownSets === 1 && opponentSets === 2) return 1;
  return 0;
}

function getAverageLeaguePointModel() {
  const playedMatches = PADEL_DATA.matches
    .filter(countsForRanking)
    .filter(match => match.sieger !== null && match.saetze);
  const winnerPoints = [];
  const loserPoints = [];

  playedMatches.forEach(match => {
    winnerPoints.push(getMatchLeaguePoints(match, match.sieger));
    loserPoints.push(getMatchLeaguePoints(match, match.sieger === 1 ? 2 : 1));
  });

  return {
    winner: average(winnerPoints) ?? 2.5,
    loser: average(loserPoints) ?? 0.5
  };
}

function getFinalFourForecast() {
  const pointModel = getAverageLeaguePointModel();
  const playersByName = new Map(PADEL_DATA.players.map(player => {
    const stats = getPlayerStats(player);
    return [player.name, {
      player,
      currentPoints: stats.punkte,
      projectedPoints: stats.punkte,
      expectedRemaining: 0,
      stats
    }];
  }));

  const forecastMatches = PADEL_DATA.matches
    .filter(countsForRanking)
    .filter(match => match.sieger === null);

  forecastMatches.forEach(match => {
    const probability = getMatchWinProbability(match) || { team1: 50, team2: 50 };
    const team1Favored = probability.team1 >= probability.team2;
    const team1ExpectedPoints = team1Favored ? pointModel.winner : pointModel.loser;
    const team2ExpectedPoints = team1Favored ? pointModel.loser : pointModel.winner;

    match.team1.spieler.forEach(playerName => {
      const forecast = playersByName.get(playerName);
      if (!forecast) return;
      forecast.projectedPoints += team1ExpectedPoints;
      forecast.expectedRemaining += team1ExpectedPoints;
    });

    match.team2.spieler.forEach(playerName => {
      const forecast = playersByName.get(playerName);
      if (!forecast) return;
      forecast.projectedPoints += team2ExpectedPoints;
      forecast.expectedRemaining += team2ExpectedPoints;
    });
  });

  return [...playersByName.values()].sort((a, b) =>
    b.projectedPoints - a.projectedPoints ||
    b.currentPoints - a.currentPoints ||
    b.stats.spielDiff - a.stats.spielDiff ||
    b.stats.gewonneneSpiele - a.stats.gewonneneSpiele ||
    (getLatestPlayerEloValue(b.player) ?? 0) - (getLatestPlayerEloValue(a.player) ?? 0)
  );
}

function getLeagueSweepShare() {
  const winnerPoints = PADEL_DATA.matches
    .filter(countsForRanking)
    .filter(match => match.sieger !== null && match.saetze)
    .map(match => getMatchLeaguePoints(match, match.sieger));
  return winnerPoints.length
    ? winnerPoints.filter(points => points === 3).length / winnerPoints.length
    : 0.5;
}

// Punkte, die voraussichtlich für die Qualifikationsplätze reichen: Simulation der offenen Ligapartien.
function getQualificationThresholdForecast(places) {
  const simulation = window.PadelQualificationThreshold;
  if (!simulation || !(places > 0)) return null;

  const matches = PADEL_DATA.matches
    .filter(countsForRanking)
    .filter(match => match.sieger === null)
    .map(match => ({
      team1: match.team1.spieler,
      team2: match.team2.spieler,
      team1Probability: (getMatchWinProbability(match)?.team1 ?? 50) / 100
    }));

  return simulation.simulateQualificationThreshold({
    players: PADEL_DATA.players.map(player => ({ name: player.name, points: getPlayerStats(player).punkte })),
    matches,
    places,
    sweepShare: getLeagueSweepShare()
  });
}

function renderQualificationThreshold(places) {
  const threshold = getQualificationThresholdForecast(places);
  if (!threshold) return '';

  // „Erwartete Punkte“ steht allein in der ersten Zeile, Spanne und sicherer Wert darunter.
  const details = threshold.settled
    ? `Platz ${places} nach Abschluss der Ligaphase`
    : `Erwartete Punkte<br>${[
      threshold.low !== threshold.high ? `meist ${threshold.low}–${threshold.high}` : '',
      `sicher ab ${threshold.safe}`
    ].filter(Boolean).join(' · ')}`;

  return `
    <div class="stat-qualification-threshold">
      <h3>Punkte für die Top ${places}</h3>
      <div class="stat-qualification-threshold-value">
        <div class="stat-main">${threshold.expected}</div>
        <div class="hint">${details}</div>
      </div>
    </div>
  `;
}

function renderFinalFourForecast() {
  const target = document.getElementById('stats-final-four-forecast');
  if (!target) return;

  const qualificationPlaces = getCompetitionConfig().qualificationPlaces;
  const forecast = getFinalFourForecast().slice(0, 4);
  const label = document.getElementById('stats-qualification-forecast-label');
  if (label) label.textContent = qualificationPlaces > 4 ? 'Top-4-Prognose' : 'Final-Four-Prognose';

  target.innerHTML = forecast.length
    ? `<div>${forecast.map((item, index) => `
      <div class="mini-rank-row r${index + 1}">
        <span class="rank-position">${index + 1}</span>
        <div>
          ${renderPlayerProfileLink(item.player, `mini-rank-name ${isSelectedPlayer(item.player.name) ? 'viewer-player' : ''}`)}
          <div class="hint stat-meta-line">${formatDecimal(item.projectedPoints)} erwartete Punkte · ${item.currentPoints} aktuell</div>
        </div>
      </div>
    `).join('')}</div>${renderQualificationThreshold(qualificationPlaces)}`
    : '<div class="hint">Noch keine Prognosedaten.</div>';
}

function formatAverageMatchTime(minutes) {
  if (!Number.isFinite(minutes)) return '—';

  const roundedMinutes = Math.round(minutes);
  const hours = Math.floor(roundedMinutes / 60);
  const mins = roundedMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function getPlayerAverageMatchTime(player, matches = getStatisticsMatches()) {
  const times = matches
    .filter(match => match.team1.spieler.includes(player.name) || match.team2.spieler.includes(player.name))
    .filter(match => match.sieger !== null && match.uhrzeit)
    .map(getMatchTimeMinutes)
    .filter(minutes => Number.isFinite(minutes) && minutes < 24 * 60);

  return {
    player,
    count: times.length,
    averageMinutes: average(times)
  };
}

function renderTimePerformance() {
  const target = document.getElementById('stats-time-performance');
  if (!target) return;

  const matches = getStatisticsMatches();
  const playerTimes = getStatisticsPlayers()
    .map(player => getPlayerAverageMatchTime(player, matches))
    .filter(item => Number.isFinite(item.averageMinutes))
    .sort((a, b) =>
      a.averageMinutes - b.averageMinutes ||
      b.count - a.count ||
      a.player.name.localeCompare(b.player.name, 'de')
    );

  if (!playerTimes.length) {
    target.innerHTML = '<div class="hint">Noch keine Partien mit Uhrzeit.</div>';
    return;
  }

  const earliest = playerTimes[0];
  const latest = playerTimes[playerTimes.length - 1];

  target.innerHTML = `
    <div class="stat-shift-groups">
      <div class="stat-shift-group">
        <h3>Früher Vogel</h3>
        <div class="stat-time-row">
          <div class="stat-time-text">
            ${renderPlayerProfileLink(earliest.player, `mini-rank-name ${isSelectedPlayer(earliest.player.name) ? 'viewer-player' : ''}`)}
            <div class="hint stat-meta-line">Ø-Spielbeginn aus ${earliest.count} Partien</div>
          </div>
          <span class="stat-split-value" data-number-motion="time">${formatAverageMatchTime(earliest.averageMinutes)}</span>
        </div>
      </div>
      <div class="stat-shift-group">
        <h3>Langschläfer</h3>
        <div class="stat-time-row">
          <div class="stat-time-text">
            ${renderPlayerProfileLink(latest.player, `mini-rank-name ${isSelectedPlayer(latest.player.name) ? 'viewer-player' : ''}`)}
            <div class="hint stat-meta-line">Ø-Spielbeginn aus ${latest.count} Partien</div>
          </div>
          <span class="stat-split-value" data-number-motion="time">${formatAverageMatchTime(latest.averageMinutes)}</span>
        </div>
      </div>
    </div>
  `;
}

function renderSetDominance() {
  const target = document.getElementById('stats-set-dominance');
  if (!target) return;

  const matches = getStatisticsMatches();
  const dominantPlayers = getStatisticsPlayers()
    .map(player => {
      const stats = isAllTimeStatistics()
        ? getPlayerSetDominance(player, matches)
        : getPlayerStats(player, matches);
      return {
        player,
        stats,
        averageDiff: isAllTimeStatistics()
          ? stats.setCount > 0 ? stats.spielDiff / stats.setCount : null
          : stats.partien > 0 ? stats.spielDiff / stats.partien : null
      };
    })
    .filter(item => Number.isFinite(item.averageDiff))
    .sort((a, b) =>
      b.averageDiff - a.averageDiff ||
      b.stats.spielDiff - a.stats.spielDiff ||
      (b.stats.setCount || b.stats.partien) - (a.stats.setCount || a.stats.partien) ||
      a.player.name.localeCompare(b.player.name, 'de')
    )
    .slice(0, 3);

  target.innerHTML = dominantPlayers.length
    ? dominantPlayers.map((item, index) => `
      <div class="mini-rank-row r${index + 1}">
        <span class="rank-position">${index + 1}</span>
        <div>
          ${renderPlayerProfileLink(item.player, `mini-rank-name ${isSelectedPlayer(item.player.name) ? 'viewer-player' : ''}`)}
          <div class="hint stat-meta-line">${formatSignedDecimal(item.averageDiff)} Spiele pro ${isAllTimeStatistics() ? 'Satz' : 'Partie'} · ${formatStatDiff(item.stats.spielDiff)} gesamt</div>
        </div>
      </div>
    `).join('')
    : '<div class="hint">Noch keine gespielten Partien.</div>';
}

function renderDominantMatches() {
  const dominantMatches = getStatisticsMatches()
    .filter(match => match.sieger !== null)
    .map(match => ({ match, gameStats: getMatchGameStats(match) }))
    .filter(item => Number.isFinite(item.gameStats.diff) && item.gameStats.diff > 0)
    .sort((a, b) =>
      b.gameStats.diff - a.gameStats.diff ||
      a.gameStats.loserGames - b.gameStats.loserGames ||
      getMatchNumber(a.match) - getMatchNumber(b.match)
    )
    .slice(0, 3);

  document.getElementById('dominant-matches').innerHTML = dominantMatches.length
    ? dominantMatches.map((item, index) => `
      <div class="mini-rank-row r${index + 1}">
        <span class="rank-position">${index + 1}</span>
        <div>
          <div class="mini-rank-name">${renderStatTeamPlayers(getWinnerTeam(item.match))}</div>
          <div class="hint stat-meta-line">${renderStatisticsMatchLink(item.match)} · ${formatWinnerResult(item.match)} · ${formatStatDiff(item.gameStats.diff)}</div>
        </div>
      </div>
    `).join('')
    : '<div class="hint">Noch keine gespielten Partien.</div>';
}

function renderBiggestUpsets() {
  const upsets = getPlayedMatchesWithProbability()
    .map(({ match }) => ({
      match,
      winnerProbability: getWinnerProbability(match)
    }))
    .filter(item => Number.isFinite(item.winnerProbability) && item.winnerProbability < 50)
    .sort((a, b) =>
      a.winnerProbability - b.winnerProbability ||
      getMatchNumber(a.match) - getMatchNumber(b.match)
    )
    .slice(0, 3);

  document.getElementById('biggest-upsets').innerHTML = upsets.length
    ? upsets.map((item, index) => `
      <div class="mini-rank-row r${index + 1}">
        <span class="rank-position">${index + 1}</span>
        <div>
          <div class="mini-rank-name">${renderStatTeamPlayers(getWinnerTeam(item.match))}</div>
          <div class="hint stat-meta-line">${renderStatisticsMatchLink(item.match)} · ${item.winnerProbability}% Siegchance</div>
        </div>
      </div>
    `).join('')
    : '<div class="hint">Noch kein Außenseiter-Sieg.</div>';
}

function renderStatistik() {
  renderStatisticsModeState();
  renderFavoriteCheck();
  renderDominantMatches();
  renderBiggestUpsets();
  renderAverageSetScoreFact();
  if (!isAllTimeStatistics()) {
    renderRankingDeviationFact('stats-elo-points-deviation', 'points', 'elo', 'positive');
    renderDrawLuckFact('stats-points-draw-factor-deviation');
    renderFinalFourForecast();
  } else {
    renderAllTimeRanking();
  }
  renderTimePerformance();
  renderSetDominance();
}

function sectionId(title) {
  return title.toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function renderInfoSection(section, id) {
  const accountUrl = window.PadelSeasonRouting.getAccountUrl();
  const renderParagraphs = paragraphs => (paragraphs || []).map(p => `<p>${p.replaceAll('{{accountUrl}}', escapeHtml(accountUrl.href))}</p>`).join('');
  const courtLink = `<p><a class="text-link" href="#platzbuchung" data-court-info-open data-court-season="${escapeHtml(selectedSeason?.id || '')}">Freie Plätze bei Lucky Star ansehen</a></p>`;
  const link = section.link
    ? `<a href="${section.link.href}" target="_blank" rel="noopener" class="text-link inline-link">${section.link.label}</a>`
    : '';
  const intro = section.intro ? `<p>${section.intro} ${link}</p>` : '';
  const paragraphs = renderParagraphs(section.paragraphs);
  const groups = (section.groups || []).map(group => `<div class="info-group info-anchor" id="${window.PadelSearchCore.infoGroupAnchor(section.title, group.title)}">
    <h4 class="section-subtitle">${group.title}</h4>
    ${renderParagraphs(group.paragraphs)}
    ${group.courtAvailability ? courtLink : ''}
    ${group.items ? `<ul class="clean-list">${group.items.map(item => `<li>${item}</li>`).join('')}</ul>` : ''}
  </div>`).join('');
  const items = section.items
    ? `<ul class="clean-list">${section.items.map(item => `<li>${item}</li>`).join('')}</ul>`
    : '';
  const table = section.table
    ? `<div class="info-table-wrap"><table class="info-table">${section.table.map((row, index) => `
      <tr>${row.map(cell => index === 0 ? `<th>${cell}</th>` : `<td>${cell}</td>`).join('')}</tr>
    `).join('')}</table></div>`
    : '';
  const paragraphsAfterTable = (section.paragraphsAfterTable || []).map(p => `<p>${p}</p>`).join('');
  const note = section.note ? `<p class="info-note">${section.note}</p>` : '';

  return `<div class="widget-group info-anchor" id="${id}">
    <div class="sh">
      <h2>${section.title}</h2>
    </div>
    <article class="widget">
      ${intro}
      ${paragraphs}
      ${groups}
      ${table}
      ${paragraphsAfterTable}
      ${items}
      ${note}
    </article>
  </div>`;
}

function renderInfoArticle(article) {
  const id = `artikel-${article.spieltag}`;
  return `<div class="info-anchor" id="${escapeHtml(id)}">
    ${renderArticleCard(article, { bodyId: `${id}-body` })}
  </div>`;
}

function revealSearchTarget() {
  if (!appReady || isDetailEmbed) return;
  const url = new URL(window.location.href);
  const fragment = url.hash.slice(1);
  if (fragment === 'ewige-rangliste' && document.getElementById('verlauf')?.classList.contains('active')) {
    void setStatisticsMode('all-time').then(() => {
      if (window.location.hash !== '#ewige-rangliste' || !isAllTimeStatistics()
        || !document.getElementById('verlauf')?.classList.contains('active')) return;
      document.getElementById('all-time-ranking-profile-layout')?.scrollIntoView({ block: 'start' });
    });
    return;
  }
  if (fragment === 'stats-time-performance' && document.getElementById('verlauf')?.classList.contains('active')) {
    void setStatisticsMode('season').then(() => {
      if (window.location.hash !== '#stats-time-performance' || isAllTimeStatistics()
        || !document.getElementById('verlauf')?.classList.contains('active')) return;
      document.getElementById('stats-time-performance')?.scrollIntoView({ block: 'center' });
    });
    return;
  }
  if (fragment && document.getElementById('partien')?.classList.contains('active')) {
    const matchId = PADEL_DATA.matches.find(match => window.PadelSeasonRouting.getMatchListAnchor(match) === fragment
      || `suchpartie-${match.id}` === fragment)?.id;
    if (!matchId) return;
    const selector = `#partien [data-match-entry="${CSS.escape(matchId)}"]`;
    if (!document.querySelector(selector)) setMatchScope('all');
    const card = document.querySelector(selector);
    if (!card) return;
    card.tabIndex = -1;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'center' });
    return;
  }
  if (!document.getElementById('infos')?.classList.contains('active')) return;
  if (fragment === 'turniermodus') {
    (document.getElementById('turniermodus') || document.getElementById('kurzinfo'))?.scrollIntoView({ block: 'center' });
    return;
  }
  if (document.getElementById(fragment)?.classList?.contains('info-group')
    || ['kurzinfo', 'spielregeln', 'zaehlweise', 'platzbuchung', 'ergebnismeldung', 'punktevergabe', 'artikel'].includes(fragment)) {
    document.getElementById(fragment)?.scrollIntoView({ block: 'start' });
    return;
  }
  if (url.searchParams.get('artikelLesen') !== '1' || !fragment.startsWith('artikel-')) return;
  const article = document.getElementById(fragment);
  const articleControl = article?.querySelector('[data-toggle-article]');
  if (!articleControl) return;
  setArticleExpanded(articleControl, true);
  article.scrollIntoView({ block: 'start' });
}
window.PadelLigaRevealSearchTarget = revealSearchTarget;
window.addEventListener('hashchange', revealSearchTarget);

function getInfoArticleMenuCode(article) {
  const matchday = Number(article.spieltag);
  if (matchday === 8) return 'F4';
  return Number.isInteger(matchday) && matchday > 0 ? `S${matchday}` : '';
}

function renderInfos() {
  const articles = PADEL_DATA.articles || [];
  const icon = window.PadelMenuIcon;
  const sectionIcons = {
    spielregeln: 'book',
    zaehlweise: 'tally',
    platzbuchung: 'court',
    ergebnismeldung: 'clipboard',
    punktevergabe: 'ranking'
  };
  const sectionLinks = [
    { id: 'kurzinfo', title: 'Kurzinfo', icon: 'info' },
    ...PADEL_INFO.sections.map(section => {
      const id = sectionId(section.title);
      return { id, title: section.title, icon: sectionIcons[id] || 'info' };
    })
  ];
  const articleLinks = articles.map(article => {
    const code = getInfoArticleMenuCode(article);
    const label = code ? ` aria-label="${escapeHtml(`${code}: ${article.title}`)}"` : '';
    const marker = code
      ? `<span class="menu-item-icon menu-item-code" aria-hidden="true">${code}</span>`
      : icon(article.spieltag === 'abschluss' ? 'flag' : 'newspaper');
    return `<a href="#artikel-${escapeHtml(article.spieltag)}" class="is-sub menu-item-with-icon"${label}>${marker}<span>${escapeHtml(article.title)}</span></a>`;
  });

  document.getElementById('info-menu').innerHTML = `<div class="info-menu-list">
    ${sectionLinks.map(link => `<a href="#${link.id}" class="menu-item-with-icon">${icon(link.icon)}<span>${link.title}</span></a>`).join('')}
    <div class="info-menu-submenu">
      <a href="#artikel" class="info-menu-padelpost-link">PadelPost</a>
      <div class="info-menu-subitems" id="info-menu-padelpost">
        ${articleLinks.join('') || `<a href="#artikel" class="is-sub menu-item-with-icon">${icon('newspaper')}<span>Archiv</span></a>`}
      </div>
    </div>
  </div>`;

  const shortInfo = `<div class="widget-group info-anchor" id="kurzinfo">
    <div class="sh">
      <h2>Kurzinfo</h2>
    </div>
    <article class="widget">
      <ul class="clean-list">${(PADEL_DATA.shortInfo || []).map(item => `<li>${item}</li>`).join('')}</ul>
      ${renderTop8QualificationFlow()}
    </article>
  </div>`;

  const articleSection = `<section class="widget-group info-anchor" id="artikel">
    <div class="sh">
      <h2>PadelPost</h2>
      <div class="sh-meta">Archiv</div>
    </div>
    <div class="info-articles-stack">
      ${articles.length ? articles.map(renderInfoArticle).join('') : '<article class="widget"><div class="hint">Noch keine PadelPost-Ausgabe für diese Saison.</div></article>'}
    </div>
  </section>`;

  document.getElementById('info-sections').innerHTML = [
    shortInfo,
    ...PADEL_INFO.sections.map(section => renderInfoSection(section, sectionId(section.title))),
    articleSection
  ].join('');
  syncInfoMenu();
}

// Desktop-Inhaltsmenü der Infoseite wie das Kontomenü: Aktuell ist der letzte Abschnitt, dessen Überschrift das obere
// Drittel erreicht hat; „PadelPost“ ist Zwischenüberschrift, ihr erster Artikel zählt ab deren Überschrift.
// Ein angeklickter Punkt bleibt markiert, bis wieder selbst gescrollt wird.
// Mobil haftet das Menü als Leiste unter „Infos“ und nennt den Abschnitt, dessen Überschrift hinter ihr verschwunden ist;
// einzelne Ausgaben zählen dort zu „PadelPost“.
let pinnedInfoMenuHash = null;
function syncInfoMenu() {
  const menu = document.getElementById('info-menu');
  if (!menu) return;
  const mobile = isMobileViewport();
  const toggle = document.querySelector('[data-info-menu-toggle]');
  const links = [...menu.querySelectorAll('a[href^="#"]')];
  const items = links.filter(link => !link.classList.contains(mobile ? 'is-sub' : 'info-menu-padelpost-link'));
  let current = null;
  if (document.getElementById('infos')?.classList.contains('active')) {
    current = items.find(link => link.hash === pinnedInfoMenuHash) || null;
    if (!current) {
      const bar = toggle.getBoundingClientRect();
      const line = mobile ? bar.top + bar.height / 2 : window.innerHeight / 3;
      const firstArticle = items.find(link => link.classList.contains('is-sub'));
      current = items[0] || null;
      items.forEach(link => {
        const marker = document.getElementById(link === firstArticle ? 'artikel' : decodeURIComponent(link.hash.slice(1)));
        if (marker?.getClientRects().length && marker.getBoundingClientRect().top <= line) current = link;
      });
      if (items.length && window.scrollY > 0
        && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) current = items.at(-1);
    }
  }
  if (mobile && current) toggle.querySelector('[data-info-menu-current]').textContent = current.textContent;
  links.forEach(link => {
    const active = link === current;
    if (link.classList.contains('active') !== active) link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}

function setInfoMenuExpanded(expanded) {
  const toggle = document.querySelector('[data-info-menu-toggle]');
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.closest('.info-menu-card').classList.toggle('is-expanded', expanded);
}
document.addEventListener('click', event => {
  if (!event.target.closest('.info-menu-card')) setInfoMenuExpanded(false);
});
document.addEventListener('keydown', event => {
  const toggle = document.querySelector('[data-info-menu-toggle][aria-expanded="true"]');
  if (event.key !== 'Escape' || !toggle) return;
  setInfoMenuExpanded(false);
  toggle.focus({ preventScroll: true });
});
let infoMenuFrame = 0;
window.addEventListener('scroll', () => {
  cancelAnimationFrame(infoMenuFrame);
  infoMenuFrame = requestAnimationFrame(syncInfoMenu);
}, { passive: true });
window.addEventListener('resize', syncInfoMenu);
['wheel', 'touchstart', 'keydown'].forEach(type => window.addEventListener(type, event => {
  if (type === 'keydown' && !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) return;
  if (!pinnedInfoMenuHash) return;
  pinnedInfoMenuHash = null;
  syncInfoMenu();
}, { passive: true }));

// ── MATCHES ───────────────────────────────────────────────────────
function isAuthenticatedPlayerMatch(match) {
  const playerId = window.PadelKonto?.getProfile?.()?.player_id || null;
  const playerName = playerId && PADEL_DATA?.players.find(player => player.id === playerId)?.name;
  return Boolean(playerName && [...match.team1.spieler, ...match.team2.spieler].includes(playerName));
}

function renderMatchForecastLine(match) {
  const forecast = match?.forecast;
  const statistics = window.PadelMatchStatistics;
  const concealed = Boolean(statistics?.isForecastConcealed?.(forecast, {
    isOwnMatch: isAuthenticatedPlayerMatch(match),
    hasOwnPrediction: ownPredictionMatchIds.has(match.id)
  }));
  const totalVotes = concealed ? 1 : Math.max(0, Number(forecast?.totalVotes) || 0);
  const teamOnePercentage = concealed
    ? statistics.concealedForecastPercentage(match.id)
    : totalVotes
    ? Math.min(100, Math.max(0, Number(forecast?.team1Percentage) || 0))
    : 0;
  const teamTwoPercentage = totalVotes ? 100 - teamOnePercentage : 0;
  const hasBothTeamColors = teamOnePercentage > 0 && teamTwoPercentage > 0;
  const label = concealed
    ? 'Abstimmung: Verteilung erst nach eigenem Tipp sichtbar'
    : totalVotes
    ? `Abstimmung: Team 1 ${teamOnePercentage} Prozent, Team 2 ${teamTwoPercentage} Prozent`
    : 'Abstimmung: noch keine Stimme';
  return `<span class="mc-forecast-line${totalVotes ? ' has-votes' : ''}${hasBothTeamColors ? ' has-both-team-colors' : ''}" role="img" aria-label="${label}">
    <span class="mc-forecast-team-one" style="width:${teamOnePercentage / 2}%"></span>
    <span class="mc-forecast-team-two" style="width:${teamTwoPercentage / 2}%"></span>
  </span>`;
}

function renderMatchRow(m) {
  const activeLive = window.PadelLiveTicker?.activeMatch;
  const isLive = activeLive?.matchId === m.id;
  if (isCancelledMatch(m)) {
    return `<div class="mc match-card is-played unrated ${isViewerMatch(m) ? 'viewer-match' : ''}" data-match-entry="${escapeHtml(m.id)}">
      <div class="mc-meta"><span class="match-meta">${formatMatchMeta(m, { relative: true })}</span></div>
      <div class="mc-team mc-team-1 match-team">${renderTeamPlayers(m.team1.spieler)}</div>
      <div class="mc-score">
        <div class="score">o.W.</div>
        <div class="hint mc-score-detail match-result-detail">ohne Wertung</div>
      </div>
      <div class="mc-team mc-team-2 match-team">${renderTeamPlayers(m.team2.spieler)}</div>
    </div>`;
  }
  const statistics = window.PadelMatchStatistics?.entry(m, PADEL_DATA);
  if (m.sieger === null) {
    const probability = getMatchWinProbability(m);
    const probabilityHtml = probability
      ? `<div class="match-prob">${probability.team1}% : ${probability.team2}%</div>`
      : '';
    return `<div class="mc match-card pending ${isViewerMatch(m) ? 'viewer-match' : ''}" data-match-entry="${escapeHtml(m.id)}">
      <div class="mc-meta"><span class="match-meta">${formatMatchMeta(m, { relative: true })}</span></div>
      <div class="mc-team mc-team-1 match-team">${renderTeamPlayers(m.team1.spieler)}</div>
      ${isLive ? `<button type="button" class="mc-score" data-live-open-match="${escapeHtml(m.id)}" aria-label="Liveticker öffnen, Satzstand 0 zu 0, Spielstand ${Number(activeLive.teamOneGames) || 0} zu ${Number(activeLive.teamTwoGames) || 0}">
        <div class="score">0:0</div>
        <div class="hint mc-score-detail mc-score-live">${Number(activeLive.teamOneGames) || 0}:${Number(activeLive.teamTwoGames) || 0} <span class="mc-score-live-dot" aria-hidden="true">●</span>LIVE</div>
      </button>` : `${statistics ? `<button type="button" class="mc-score" ${statistics.attributes}>` : '<div class="mc-score">'}
        ${probabilityHtml}
        ${statistics?.mode === 'preview' ? renderMatchForecastLine(m) : ''}
      ${statistics ? '</button>' : '</div>'}`}
      <div class="mc-team mc-team-2 match-team">${renderTeamPlayers(m.team2.spieler)}</div>
    </div>`;
  }

  const t1w = m.sieger === 1, t2w = m.sieger === 2;
  const hasLiveHistory = Boolean(window.PadelLiveTicker?.hasHistory(m.id));
  const liveHistoryIcon = statistics?.icon || (hasLiveHistory && getMatchStage(m) !== 'final-four' ? `<span class="mc-score-details-icon" aria-hidden="true">
    <svg viewBox="0 0 24 24" focusable="false">
      <path d="M4 6h9M4 11h6M4 16h5"></path>
      <circle cx="15.5" cy="14.5" r="3.5"></circle>
      <path d="m18 17 3 3"></path>
    </svg>
  </span>` : '');
  const scoreMain = String(m.saetze || '—');
  const scoreDetail = m.ergebnis
    ? `<div class="hint mc-score-detail match-result-detail">${hasLiveHistory || statistics ? `<span class="mc-score-result-with-details">${m.ergebnis}${liveHistoryIcon}</span>` : m.ergebnis}</div>`
    : '';
  const viewerInT1 = isParticipantView() && m.team1.spieler.includes(getSelectedViewer().name);
  const viewerInT2 = isParticipantView() && m.team2.spieler.includes(getSelectedViewer().name);
  const viewerWon  = (viewerInT1 && m.sieger === 1) || (viewerInT2 && m.sieger === 2);
  const viewerLost = (viewerInT1 && m.sieger === 2) || (viewerInT2 && m.sieger === 1);
  const viewerResultClass = viewerWon ? 'viewer-win' : viewerLost ? 'viewer-loss' : '';
  const probability = getHistoricalMatchWinProbability(m);
  const leftProbability = probability ? `<span class="match-prob mc-result-prob match-result-detail">${probability.team1}%</span>` : '';
  const rightProbability = probability ? `<span class="match-prob mc-result-prob match-result-detail">${probability.team2}%</span>` : '';

  return `<div class="mc match-card is-played ${isViewerMatch(m) ? `viewer-match ${viewerResultClass}` : ''}" data-match-entry="${escapeHtml(m.id)}">
    <div class="mc-meta"><span class="match-meta">${formatMatchMeta(m, { relative: true, showCourt: false })}</span></div>
    <div class="mc-team mc-team-1 match-team ${t1w ? 'is-winner' : 'is-loser'}">${renderTeamPlayers(m.team1.spieler)}</div>
    ${hasLiveHistory ? `<button type="button" class="mc-score" data-live-open-match="${escapeHtml(m.id)}" aria-label="Spielverlauf öffnen">` : statistics ? `<button type="button" class="mc-score" ${statistics.attributes}>` : '<div class="mc-score">'}
      <div class="mc-result-row">
        ${leftProbability}
        <div class="score">${scoreMain}</div>
        ${rightProbability}
      </div>
      ${scoreDetail}
    ${hasLiveHistory || statistics ? '</button>' : '</div>'}
    <div class="mc-team mc-team-2 match-team ${t2w ? 'is-winner' : 'is-loser'}">${renderTeamPlayers(m.team2.spieler)}</div>
  </div>`;
}

function renderMatchdayGroup(spieltag, matches) {
  if (!matches.length) return '';

  return `<div class="match-group">
    ${formatMatchdayLabel(spieltag)}
    <div class="match-list">${matches.map(renderMatchRow).join('')}</div>
  </div>`;
}

// Pausen erscheinen nur zwischen zwei sichtbaren Spieltagen der Spieltagsansicht.
function getMatchdayBreakBetween(previousMatchday, nextMatchday) {
  const previousEnd = getMatchdayInfo(previousMatchday)?.endDate;
  const nextStart = getMatchdayInfo(nextMatchday)?.startDate;
  if (!previousEnd || !nextStart) return null;
  return (PADEL_DATA.matchdayBreaks || []).find(matchdayBreak =>
    matchdayBreak.startDate > previousEnd && matchdayBreak.endDate < nextStart
  ) || null;
}

function renderMatchdayBreak(matchdayBreak) {
  if (!matchdayBreak) return '';

  return `<div class="match-group matchday-break">
    ${renderGroupHeading(matchdayBreak.title, formatMatchdayRange(matchdayBreak))}
  </div>`;
}

function renderTournamentGroup(matches, fallbackTitle, className) {
  if (!matches.length) return '';

  const title = getMatchdayInfo(matches[0].spieltag)?.title || fallbackTitle;
  const played = matches.filter(match => match.sieger !== null).length;
  const detailEntryMatchId = className === 'final-four-group'
    ? getFinalFourDetailEntryMatchId()
    : null;
  const detailLink = detailEntryMatchId
    ? `<button type="button" class="text-link" data-live-open-match="${escapeHtml(detailEntryMatchId)}" data-live-view="overview">Zur Übersicht</button>`
    : '';
  return `<div class="match-group ${className}">
    <div class="sh final-four-heading">
      <div class="heading-row">
        <h2>${title}</h2>
        <div class="sh-meta">${played}/${matches.length}</div>
      </div>
      ${detailLink}
    </div>
    <div class="match-list">${matches.map(renderMatchRow).join('')}</div>
  </div>`;
}

function matchesCurrentMatchScope(match) {
  if (matchScope === 'open') return match.sieger === null && !isCancelledMatch(match);
  if (matchScope === 'mine') return isViewerMatch(match);
  return true;
}

function getSeasonStageOrder(phase = getSeasonDisplayPhase()) {
  if (phase === 'semifinal') return ['semifinal', 'league', 'finalFour'];
  if (['final-four', 'completed'].includes(phase)) return ['finalFour', 'semifinal', 'league'];
  return ['league', 'semifinal', 'finalFour'];
}

function joinSeasonPhaseSections(sections) {
  const order=getSeasonStageOrder();
  if (sections.quarterfinal) {
    const active=PADEL_DATA.matches.some(m=>getMatchStage(m)==='quarterfinal'&&!isCompletedSeasonMatch(m));
    order.splice(order.indexOf('semifinal')+(active?0:1),0,'quarterfinal');
  }
  return order
    .map(stage => sections[stage])
    .filter(Boolean)
    .join('');
}

function renderPartienByMatchday(matches) {
  const regularMatches = matches.filter(match => getMatchStage(match) === 'league');
  const semifinalMatches = applyMatchSortDirection(matches
    .filter(match => getMatchStage(match) === 'semifinal')
    .sort(compareMatchesByNumber));
  const finalFourMatches = applyMatchSortDirection(matches
    .filter(match => getMatchStage(match) === 'final-four')
    .sort(compareMatchesByNumber));
  const matchdays = applyMatchSortDirection([...new Set(regularMatches.map(match => match.spieltag))].sort((a, b) => a - b));

  const regularHtml = matchdays.map((matchday, index) => {
    const matchesForDay = applyMatchSortDirection(regularMatches
      .filter(match => match.spieltag === matchday)
      .sort(compareMatchesByNumber));
    const matchdayBreak = index > 0
      ? getMatchdayBreakBetween(...applyMatchSortDirection([matchdays[index - 1], matchday]))
      : null;
    return renderMatchdayBreak(matchdayBreak) + renderMatchdayGroup(matchday, matchesForDay);
  }).join('');
  const semifinalHtml = renderTournamentGroup(semifinalMatches, 'Halbfinale', 'semifinal-group');
  const finalFourHtml = renderTournamentGroup(finalFourMatches, 'Final Four', 'final-four-group');
  return joinSeasonPhaseSections({
    league: regularHtml,
    quarterfinal: renderTournamentGroup(matches.filter(m=>getMatchStage(m)==='quarterfinal'), 'Viertelfinale', 'quarterfinal-group'),
    semifinal: semifinalHtml,
    finalFour: finalFourHtml
  });
}

function formatMatchDateGroupLabel(date) {
  const parsedDate = parseDateValue(date);
  if (!parsedDate) return date;
  return parsedDate.toLocaleDateString('de-DE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  });
}

function renderMatchDateGroup(date, matches) {
  if (!matches.length) return '';
  const countLabel = matches.length === 1 ? '1 Partie' : `${matches.length} Partien`;
  return `<div class="match-group">
    ${renderGroupHeading(formatMatchDateGroupLabel(date), countLabel)}
    <div class="match-list">${matches.map(renderMatchRow).join('')}</div>
  </div>`;
}

function renderOpenMatchGroup(matches) {
  if (!matches.length) return '';
  return `<div class="match-group">
    ${renderGroupHeading('Offen', 'Ohne Termin')}
    <div class="match-list">${matches.map(renderMatchRow).join('')}</div>
  </div>`;
}

// Partien ohne Termin haben kein Datum zum Umdrehen und bleiben in beiden Richtungen am Ende.
function sortMatchesBySchedule(matches) {
  const sorted = [...matches].sort(compareMatchesBySchedule);
  return [
    ...applyMatchSortDirection(sorted.filter(hasMatchSortDate)),
    ...applyMatchSortDirection(sorted.filter(match => !hasMatchSortDate(match)))
  ];
}

function renderPartienByDate(matches) {
  const regularMatches = matches.filter(match => getMatchStage(match) === 'league');
  const semifinalMatches = sortMatchesBySchedule(matches.filter(match => getMatchStage(match) === 'semifinal'));
  const finalFourMatches = sortMatchesBySchedule(matches.filter(match => getMatchStage(match) === 'final-four'));
  const sortedMatches = sortMatchesBySchedule(regularMatches);
  const scheduledMatches = sortedMatches.filter(hasMatchSortDate);
  const openMatches = sortedMatches.filter(match => !hasMatchSortDate(match));
  const dateGroups = [...new Set(scheduledMatches.map(match => toDateKey(getMatchSortDate(match))))];
  const scheduledHtml = dateGroups.map(date => renderMatchDateGroup(
    date,
    scheduledMatches.filter(match => toDateKey(getMatchSortDate(match)) === date)
  )).join('');
  const openHtml = renderOpenMatchGroup(openMatches);
  const semifinalHtml = renderTournamentGroup(semifinalMatches, 'Halbfinale', 'semifinal-group');
  const finalFourHtml = renderTournamentGroup(finalFourMatches, 'Final Four', 'final-four-group');
  return joinSeasonPhaseSections({
    league: scheduledHtml + openHtml,
    quarterfinal: renderTournamentGroup(matches.filter(m=>getMatchStage(m)==='quarterfinal'), 'Viertelfinale', 'quarterfinal-group'),
    semifinal: semifinalHtml,
    finalFour: finalFourHtml
  });
}

function renderCupTrophy() {
  return `<div class="cup-trophy" aria-hidden="true">
    <svg viewBox="0 0 160 150" role="presentation" focusable="false">
      <path class="cup-trophy-glow" d="M42 18h76v26c0 28-15 49-38 55-23-6-38-27-38-55V18Z"/>
      <path class="cup-trophy-line" d="M46 20h68v23c0 28-14 46-34 52-20-6-34-24-34-52V20Z"/>
      <path class="cup-trophy-line" d="M46 31H25v12c0 22 11 34 29 37M114 31h21v12c0 22-11 34-29 37"/>
      <path class="cup-trophy-line" d="M80 95v25M59 137h42M65 120h30v17H65z"/>
      <path class="cup-trophy-accent" d="m80 35 5 11 12 2-9 8 3 12-11-6-11 6 3-12-9-8 12-2 5-11Z"/>
    </svg>
  </div>`;
}

function renderWanderpokalTrophy() {
  return `<div class="cup-trophy wanderpokal-trophy" aria-hidden="true">
    <svg viewBox="0 0 120 242" role="presentation" focusable="false">
      <path class="cup-trophy-line" d="M25 8C12 16 7 28 14 40c11 13 28 22 46 28 18-6 35-15 46-28 7-12 2-24-11-32M25 8l17 43M95 8 78 51"/>
      <path class="cup-trophy-line" d="M14 40l5 17Q39 73 60 82Q81 73 101 57l5-17"/>
      <path class="cup-trophy-line" d="M22 68Q40 86 60 94Q80 86 98 68L95 80Q78 96 60 104Q42 96 25 80Z"/>
      <path class="cup-trophy-line" d="M29 93Q44 108 60 116Q76 108 91 93L88 105Q74 119 60 126Q46 119 32 105Z"/>
      <path class="cup-trophy-line" d="M36 118Q48 131 60 138Q72 131 84 118L70 169H50Z"/>
      <path class="cup-trophy-line" d="M54 169h12v8H54zM50 177h20l-4 13H54l-4-13ZM54 190l-11 24h34l-11-24"/>
      <path class="cup-trophy-line" d="M35 214h50l4 24H31l4-24Z"/>
    </svg>
  </div>`;
}

function renderFinalFourPodiumSteps(placements, { overviewMatchId = null } = {}) {
  const placementsByPlace = new Map((placements || []).map(placement => [Number(placement.place), placement]));
  const orderedPlacements = [1, 2, 3].map(place => placementsByPlace.get(place));
  if (orderedPlacements.some(placement => !placement?.displayName)) return '';
  const interactive = Boolean(overviewMatchId);

  return `<div class="home-season-podium-steps" role="${interactive ? 'group' : 'img'}" aria-label="${escapeHtml(orderedPlacements[0].displayName)} gewinnt vor ${escapeHtml(orderedPlacements[1].displayName)} und ${escapeHtml(orderedPlacements[2].displayName)}">
    ${[orderedPlacements[1], orderedPlacements[0], orderedPlacements[2]].map(placement => `
      <div class="home-season-podium-place home-season-podium-place--${placement.place}">
        ${placement.place === 1 ? renderWanderpokalTrophy() : ''}
        <div class="home-season-podium-player">${escapeHtml(placement.displayName)}</div>
        ${interactive
          ? `<button type="button" class="home-season-podium-step" data-live-open-match="${escapeHtml(overviewMatchId)}" data-live-view="overview" aria-label="Platz ${placement.place}: Final-Four-Übersicht öffnen"><span aria-hidden="true">${placement.place}</span></button>`
          : `<div class="home-season-podium-step" aria-hidden="true"><span>${placement.place}</span></div>`}
      </div>
    `).join('')}
  </div>`;
}

window.PadelLigaSeasonPodium = {
  getPresentation: () => ({
    seasonId: PADEL_DATA?.id || null,
    placements: getHomeSeasonPodiumPlacements().map(placement => ({
      place: placement.place,
      playerId: placement.player.id,
      displayName: placement.player.name
    }))
  }),
  renderSteps: renderFinalFourPodiumSteps
};

function renderCupMatchCard(match) {
  const statistics = window.PadelMatchStatistics?.entry(match, PADEL_DATA);
  const isPlayed = match.sieger !== null;
  const teamOneClass = isPlayed ? (match.sieger === 1 ? ' is-winner' : ' is-loser') : '';
  const teamTwoClass = isPlayed ? (match.sieger === 2 ? ' is-winner' : ' is-loser') : '';
  const status = isPlayed
    ? `<strong>${escapeHtml(match.saetze || '—')}</strong><span>${escapeHtml(match.ergebnis || '')}</span>`
    : `<strong>VS</strong><span>${escapeHtml(hasScheduledDateTime(match) ? formatMatchDate(match) : 'Noch offen')}</span>`;

  return `<article class="cup-match-card match-card${isPlayed ? ' is-played' : ''}" data-match-entry="${escapeHtml(match.id)}">
    <div class="cup-match-label match-meta">${escapeHtml(getMatchDisplayLabel(match))}</div>
    <div class="cup-match-team match-team${teamOneClass}">${renderTeamPlayers(match.team1.spieler)}</div>
    ${statistics ? `<button type="button" class="cup-match-status" ${statistics.attributes}>${status}${statistics.icon}</button>` : `<div class="cup-match-status">${status}</div>`}
    <div class="cup-match-team match-team${teamTwoClass}">${renderTeamPlayers(match.team2.spieler)}</div>
  </article>`;
}

function renderCupRound(matches, stage, title, className, decoration = '') {
  const stageMatches = matches
    .filter(match => getMatchStage(match) === stage)
    .sort(compareMatchesByNumber);

  return `<section class="cup-round ${className}" aria-labelledby="cup-${stage}-title">
    <div class="cup-round-title" id="cup-${stage}-title">${title}</div>
    <div class="cup-round-content">
      ${decoration}
      <div class="cup-round-matches">${stageMatches.map(renderCupMatchCard).join('')}</div>
    </div>
  </section>`;
}

function renderCupRedraw(label, className) {
  return `<div class="cup-redraw ${className}" aria-label="${escapeHtml(label)}">
    <span class="cup-redraw-line"></span>
    <span class="cup-redraw-label">${escapeHtml(label)}</span>
    <span class="cup-redraw-line"></span>
  </div>`;
}

function renderCupBracket(matches) {
  const ko=PADEL_DATA.knockout;
  if (ko) {
    if (!matches.length) return '<p class="hint">Der Turnierbaum folgt nach der Freigabe der Setzliste.</p>';
    const rounds = [
      ['final', 'Finale'], ['final-four', 'Final Four'], ['semifinal', 'Halbfinale'],
      ['quarterfinal', 'Viertelfinale'], ['round16', 'Achtelfinale'],
      ['round32', 'Sechzehntelfinale'], ['round64', 'Zweiunddreißigstelfinale']
    ].filter(([stage]) => matches.some(m => getMatchStage(m) === stage));
    const transition = ko.next==='bracket' ? 'Fester Turnierbaum'
      : ko.next==='random'||ko.basis==='random' ? 'Neue Auslosung' : 'Neue Setzung';
    const sections = rounds.map(([stage,title],i) => {
      const layout=i===0?'final':stage==='semifinal'?'semifinal':'quarterfinal';
      const next=i ? renderCupRedraw(rounds[i-1][0]==='final-four'?'Jeder mit jedem':transition,'') : '';
      return renderCupRound(matches,stage,title,'cup-round-'+layout,i?'':renderCupTrophy())+next;
    });
    return `<div class="cup-bracket cup-bracket--flexible">${sections.reverse().join('')}</div>`;
  }
  return `<div class="cup-bracket">
    ${renderCupRound(matches, 'final', 'Finale', 'cup-round-final', renderCupTrophy())}
    ${renderCupRedraw('4 Sieger · Teams und Gegner neu auslosen', 'cup-redraw-semifinal')}
    ${renderCupRound(matches, 'semifinal', 'Halbfinale', 'cup-round-semifinal')}
    ${renderCupRedraw('8 Sieger · Teams und Gegner neu auslosen', 'cup-redraw-quarterfinal')}
    ${renderCupRound(matches, 'quarterfinal', 'Viertelfinale', 'cup-round-quarterfinal')}
  </div>`;
}

function renderPartien({ animateSort = false } = {}) {
  updateMatchScopeToggle();
  updateMatchSortToggle();

  const partienSection = document.getElementById('partien');
  const finalFourSpielplan = document.getElementById('final-four-spielplan');
  const previousPositions = animateSort
    ? getRankingRowPositions(partienSection, '.mc', 'matchEntry')
    : null;
  finalFourSpielplan.replaceChildren();
  finalFourSpielplan.hidden = true;

  if (isCupSeason()) {
    const played = PADEL_DATA.matches.filter(match => match.sieger !== null).length;
    document.getElementById('sp-meta').textContent = `${played}/${PADEL_DATA.matches.length}`;
    document.getElementById('spielplan').innerHTML = renderCupBracket(PADEL_DATA.matches);
    return;
  }

  document.getElementById('sp-meta').textContent = getLeagueMatchProgress();
  const visibleMatches = PADEL_DATA.matches.filter(matchesCurrentMatchScope);
  const spielplan = document.getElementById('spielplan');
  const spielplanHtml = matchSortMode === 'date'
    ? renderPartienByDate(visibleMatches)
    : renderPartienByMatchday(visibleMatches);

  const emptyMatchesText = PADEL_DATA.matches.length === 0
    ? 'Der Spielplan folgt.'
    : 'Keine Partien für diese Auswahl.';
  spielplan.innerHTML = spielplanHtml || `<div class="hint">${emptyMatchesText}</div>`;
  if (['final-four', 'completed'].includes(getSeasonDisplayPhase())) {
    const finalFourGroup = spielplan.querySelector('.final-four-group');
    if (finalFourGroup) {
      finalFourSpielplan.append(finalFourGroup);
      finalFourSpielplan.hidden = false;
    }
  }
  if (animateSort) animateRankingRows(partienSection, '.mc', previousPositions, 'matchEntry');
  window.PadelMatchStatistics?.reconcilePresentation?.();
}

// ── CALCULATOR ────────────────────────────────────────────────────
function getOpenMatches() {
  return PADEL_DATA.matches
    .filter(match => match.sieger === null)
    .filter(countsForRanking)
    .sort(compareMatchesByNumber);
}

function getAutoTipEntryForMatch(match, eloByName = null) {
  const getElo = player => eloByName ? eloByName.get(player.name) ?? null : getLatestPlayerEloValue(player);
  const probability = getMatchWinProbabilityFromElos(match, getElo);
  if (!probability) return null;
  const playersByName = new Map(PADEL_DATA.players.map(p => [p.name, p]));
  const teamElos = names => names.map(name => {
    const player = playersByName.get(name);
    const elo = player ? getElo(player) : null;
    return Number.isFinite(elo) ? elo : -Infinity;
  });
  return window.PadelEloForecast.getAutoTipForecast(
    probability.team1,
    teamElos(match.team1.spieler),
    teamElos(match.team2.spieler)
  )?.entry || null;
}

// Vollständig eingegebene Rechner-Ergebnisse als Grundlage für die fortlaufende Elo-Kette.
function getCalculatorEloOutcome(match) {
  const result = parseCalculatorResult(match);
  if (!result.match) return null;
  const entry = getCalculatorEntry(match.id);
  const toNumbers = part => getCalculatorPair(entry, part).map(Number);
  const singleSet = isSingleSetMatch(match) || getMatchStage(match) === 'final-four';
  const splitSets = !singleSet && ['2:1', '1:2'].includes(result.match.saetze);
  return {
    winner: result.match.sieger,
    score: {
      regularSets: singleSet ? [toNumbers('set1')] : [toNumbers('set1'), toNumbers('set2')],
      matchTiebreak: splitSets ? toNumbers('tb') : null
    }
  };
}

function isSameCalculatorEntry(left, right) {
  return ['set1', 'set2', 'tb'].every(part =>
    getCalculatorPair(left, part).join(':') === getCalculatorPair(right, part).join(':'));
}

// Fortlaufend: Partien nach Termin durchrechnen; bei aktivem Auto-Tipp werden nicht manuell
// geänderte Partien mit dem jeweils fortgeschriebenen Elo getippt. Liefert geänderte Partien.
function updateCalculatorEloChain() {
  calculatorElosBeforeByMatch = new Map();
  if (calculatorEloMode !== 'progressive') return [];
  const changedMatchIds = [];
  const startElos = new Map(PADEL_DATA.players.map(player => [player.name, getLatestPlayerEloValue(player)]));
  const orderedMatches = [...getOpenMatches()]
    .sort((left, right) => getMatchOrderKey(left).localeCompare(getMatchOrderKey(right)));
  calculatorElosBeforeByMatch = window.PadelEloForecast.projectEloChain(orderedMatches, startElos, (match, elosBefore) => {
    if (calculatorAutoTip && !calculatorManualMatchIds.has(match.id)) {
      const entry = getAutoTipEntryForMatch(match, elosBefore);
      if (entry && !isSameCalculatorEntry(calculatorResults.get(match.id), entry)) {
        calculatorResults.set(match.id, entry);
        changedMatchIds.push(match.id);
      }
    }
    return getCalculatorEloOutcome(match);
  });
  return changedMatchIds;
}

// Nach einer Eingabe nur Prozente und geänderte Auto-Tipps nachziehen, ohne die Eingabefelder neu aufzubauen.
function refreshCalculatorEloChain() {
  if (calculatorEloMode !== 'progressive') return;
  updateCalculatorEloChain().forEach(syncCalculatorScoreInputs);
  getOpenMatches().forEach(match => renderCalculatorMatchStatus(match.id));
}

function getCalculatorMatchWinProbability(match) {
  const elosBefore = calculatorElosBeforeByMatch.get(match.id);
  if (calculatorEloMode !== 'progressive' || !elosBefore) return getMatchWinProbability(match);
  return getMatchWinProbabilityFromElos(match, player => elosBefore.get(player.name) ?? null);
}

function applyCalculatorAutoTip() {
  calculatorManualMatchIds = new Set();
  // Fortlaufend setzt renderCalculator die Tipps über die Elo-Kette.
  if (calculatorEloMode !== 'progressive') {
    getOpenMatches().forEach(match => {
      const entry = getAutoTipEntryForMatch(match);
      if (entry) calculatorResults.set(match.id, entry);
    });
  }
  activeCalculatorMatchId = null;
  renderCalculator();
}

function updateCalculatorAutoTipUi() {
  const control = document.querySelector('[data-calculator-autotip]');
  if (control) {
    control.classList.toggle('is-on', calculatorAutoTip);
    control.setAttribute('aria-checked', calculatorAutoTip ? 'true' : 'false');
  }
  const hasOpenMatches = getOpenMatches().length > 0;
  const bar = document.getElementById('calculator-autotip-bar');
  if (bar) bar.hidden = !hasOpenMatches;
  const modeToggle = document.getElementById('calculator-elo-mode-toggle');
  if (modeToggle) modeToggle.hidden = !hasOpenMatches;
  document.querySelectorAll('[data-calculator-elo-mode]').forEach(button => {
    const isActive = button.dataset.calculatorEloMode === calculatorEloMode;
    button.classList.toggle('active', isActive);
    button.setAttribute('aria-pressed', String(isActive));
  });
}

function setCalculatorAutoTip(on) {
  calculatorAutoTip = on;
  withCalculatorNumberMotion(() => {
    if (on) {
      applyCalculatorAutoTip();
    } else {
      // Manuelles Abschalten des Switch: alle Ergebnisse löschen, Default herstellen
      calculatorResults = new Map();
      calculatorManualMatchIds = new Set();
      activeCalculatorMatchId = null;
      renderCalculator();
    }
  });
  updateCalculatorAutoTipUi();
}

function setCalculatorEloMode(mode) {
  if (!['current', 'progressive'].includes(mode) || mode === calculatorEloMode) return;
  calculatorEloMode = mode;
  withCalculatorNumberMotion(() => {
    if (calculatorAutoTip) applyCalculatorAutoTip();
    else renderCalculator();
  });
}

function deactivateCalculatorAutoTip(matchId) {
  if (getMatchStage(getMatchById(matchId)) === 'final-four') return;
  if (!calculatorAutoTip) return;
  // Fortlaufend bleibt der Auto-Tipp aktiv; die Partie gilt als manuell und die übrigen werden neu getippt.
  if (calculatorEloMode === 'progressive') {
    calculatorManualMatchIds.add(matchId);
    return;
  }
  calculatorAutoTip = false;
  updateCalculatorAutoTipUi();
}

function getCalculatorEntry(matchId) {
  const match = PADEL_DATA.matches.find(item => item.id === matchId);
  const isFinalFour = getMatchStage(match) === 'final-four';
  const results = isFinalFour ? finalFourCalculatorResults : calculatorResults;
  if (!results.has(matchId)) {
    const officialScore = isFinalFour && match.sieger !== null
      ? String(match.ergebnis || '').match(/(\d+)\s*:\s*(\d+)/) : null;
    results.set(matchId, {
      set1: officialScore ? [officialScore[1], officialScore[2]] : ['', ''],
      set2: ['', ''],
      tb: ['', '']
    });
  }

  return results.get(matchId);
}

function getCalculatorPair(entry, part) {
  return Array.isArray(entry?.[part]) ? entry[part] : ['', ''];
}

function parseCalculatorScorePair(rawTeam1, rawTeam2) {
  return window.PadelScoreInput.parseScorePair(rawTeam1, rawTeam2);
}

function validateRegularSet(rawTeam1, rawTeam2) {
  const score = parseCalculatorScorePair(rawTeam1, rawTeam2);
  if (score.empty || score.invalid) return score;

  if (!window.PadelScoreInput.isValidRegularSet(score)) {
    return { invalid: true, message: '6:X, 7:5 oder 7:6 eintragen' };
  }

  return score;
}

function validateMatchTiebreak(rawTeam1, rawTeam2) {
  const score = parseCalculatorScorePair(rawTeam1, rawTeam2);
  if (score.empty || score.invalid) return score;

  if (!window.PadelScoreInput.isValidTiebreak(score, 10)) {
    return { invalid: true, message: 'Match-Tiebreak bis 10, danach genau 2 Pkt. Abstand' };
  }

  return score;
}

function formatCalculatorScore(score) {
  return `${score.team1}:${score.team2}`;
}

function getCalculatorStatusClass(status) {
  return {
    complete: 'calculator-status complete',
    invalid: 'calculator-status invalid',
    partial: 'calculator-status partial',
    empty: 'calculator-status'
  }[status] || 'calculator-status';
}

function parseCalculatorResult(match) {
  const entry = getCalculatorEntry(match.id);
  const firstSet = validateRegularSet(...getCalculatorPair(entry, 'set1'));
  if (isSingleSetMatch(match) || getMatchStage(match) === 'final-four') {
    if (firstSet.empty || firstSet.invalid) return {
      status: firstSet.empty ? 'empty' : 'invalid', message: firstSet.message || '',
      displaySaetze: '—', displayErgebnis: '', showTiebreak: false
    };
    const ergebnis = formatCalculatorScore(firstSet);
    const saetze = firstSet.winner === 1 ? '1:0' : '0:1';
    return {
      status: 'complete', message: '', displaySaetze: saetze, displayErgebnis: ergebnis,
      showTiebreak: false, match: { ...match, ergebnis, saetze, sieger: firstSet.winner }
    };
  }
  const secondSet = validateRegularSet(...getCalculatorPair(entry, 'set2'));
  const matchTiebreak = validateMatchTiebreak(...getCalculatorPair(entry, 'tb'));

  if (firstSet.invalid) return { status: 'invalid', message: `Satz 1: ${firstSet.message}`, displaySaetze: '—', displayErgebnis: '', showTiebreak: false };
  if (secondSet.invalid) return { status: 'invalid', message: `Satz 2: ${secondSet.message}`, displaySaetze: '—', displayErgebnis: '', showTiebreak: false };
  if (firstSet.empty && secondSet.empty) return { status: 'empty', message: '', displaySaetze: '—', displayErgebnis: '', showTiebreak: false };
  if (firstSet.empty && !secondSet.empty) return { status: 'invalid', message: 'Satz 1 fehlt', displaySaetze: '—', displayErgebnis: '', showTiebreak: false };

  const partialSetWins = [0, 0];
  partialSetWins[firstSet.winner - 1] += 1;
  if (secondSet.empty) {
    return {
      status: 'partial',
      message: 'Satz 2 fehlt',
      displaySaetze: `${partialSetWins[0]}:${partialSetWins[1]}`,
      displayErgebnis: formatCalculatorScore(firstSet),
      showTiebreak: false
    };
  }

  const setWins = [0, 0];
  setWins[firstSet.winner - 1] += 1;
  setWins[secondSet.winner - 1] += 1;
  const regularResult = `${formatCalculatorScore(firstSet)}, ${formatCalculatorScore(secondSet)}`;

  if (setWins[0] === 2 || setWins[1] === 2) {
    const winner = setWins[0] === 2 ? 1 : 2;
    const saetze = `${setWins[0]}:${setWins[1]}`;
    return {
      status: 'complete',
      message: '',
      displaySaetze: saetze,
      displayErgebnis: regularResult,
      showTiebreak: false,
      match: {
        ...match,
        ergebnis: regularResult,
        saetze,
        sieger: winner
      }
    };
  }

  if (matchTiebreak.invalid) {
    return {
      status: 'invalid',
      message: matchTiebreak.message,
      displaySaetze: '1:1',
      displayErgebnis: regularResult,
      showTiebreak: true
    };
  }
  if (matchTiebreak.empty) {
    return {
      status: 'partial',
      message: 'Match-Tiebreak fehlt',
      displaySaetze: '1:1',
      displayErgebnis: regularResult,
      showTiebreak: true
    };
  }

  setWins[matchTiebreak.winner - 1] += 1;
  const winner = matchTiebreak.winner;
  const saetze = `${setWins[0]}:${setWins[1]}`;
  const ergebnis = `${regularResult} – ${formatCalculatorScore(matchTiebreak)}`;

  return {
    status: 'complete',
    message: '',
    displaySaetze: saetze,
    displayErgebnis: ergebnis,
    showTiebreak: true,
    match: {
      ...match,
      ergebnis,
      saetze,
      sieger: winner
    }
  };
}

function getCalculatorSimulatedMatches() {
  const simulatedById = new Map(
    getOpenMatches()
      .map(match => [match.id, parseCalculatorResult(match)])
      .filter(([, result]) => result.match)
      .map(([matchId, result]) => [matchId, result.match])
  );

  return PADEL_DATA.matches.map(match => simulatedById.get(match.id) || match);
}

// Zahlen in Rechner-Tabellen und Partiekarten zählen nach jeder Eingabe zum neuen Wert.
function withCalculatorNumberMotion(update) {
  return window.PadelNumberMotion.update(document.getElementById('rechner'), update);
}

function updateCalculatorScore(input) {
  deactivateCalculatorAutoTip(input.dataset.calculatorMatchId);
  setActiveCalculatorMatch(input.dataset.calculatorMatchId, false);
  const entry = getCalculatorEntry(input.dataset.calculatorMatchId);
  const part = input.dataset.calculatorPart;
  const teamIndex = Number(input.dataset.calculatorTeam);
  const value = window.PadelScoreInput.sanitizeScoreValue(input.value);

  input.value = value;
  entry[part][teamIndex] = value;
  initializeCalculatorPairDefaults(input.dataset.calculatorMatchId, part, teamIndex);
  refreshCalculatorAfterScoreChange(input.dataset.calculatorMatchId);
}

function clearCalculatorScoreInput(input) {
  if (!input.value) return;

  deactivateCalculatorAutoTip(input.dataset.calculatorMatchId);
  const entry = getCalculatorEntry(input.dataset.calculatorMatchId);
  const part = input.dataset.calculatorPart;
  const teamIndex = Number(input.dataset.calculatorTeam);

  input.value = '';
  entry[part][teamIndex] = '';
  refreshCalculatorAfterScoreChange(input.dataset.calculatorMatchId);
}

function initializeCalculatorPairDefaults(matchId, part, changedTeamIndex) {
  const entry = getCalculatorEntry(matchId);
  const nextValues = window.PadelScoreInput.initializePairValues(entry[part], changedTeamIndex);
  entry[part] = nextValues;
  nextValues.forEach((value, teamIndex) => {
    const input = document.querySelector(
      `[data-calculator-score][data-calculator-match-id="${CSS.escape(matchId)}"][data-calculator-part="${CSS.escape(part)}"][data-calculator-team="${teamIndex}"]`
    );
    if (input) input.value = value;
  });
}

function refreshCalculatorAfterScoreChange(matchId) {
  withCalculatorNumberMotion(() => {
    renderCalculatorMatchStatus(matchId);
    refreshCalculatorEloChain();
    renderCalculatorRanking();
  });
}

function stepCalculatorScore(button) {
  const matchId = button.dataset.calculatorMatchId;
  deactivateCalculatorAutoTip(matchId);
  setActiveCalculatorMatch(matchId, false);
  const part = button.dataset.calculatorPart;
  const teamIndex = Number(button.dataset.calculatorTeam);
  const delta = Number(button.dataset.calculatorStep);
  const entry = getCalculatorEntry(matchId);
  const value = window.PadelScoreInput.stepScoreValue(entry[part][teamIndex], delta);
  if (value === null) return;
  const input = document.querySelector(
    `[data-calculator-score][data-calculator-match-id="${CSS.escape(matchId)}"][data-calculator-part="${CSS.escape(part)}"][data-calculator-team="${teamIndex}"]`
  );

  entry[part][teamIndex] = value;
  if (input) input.value = value;
  initializeCalculatorPairDefaults(matchId, part, teamIndex);
  refreshCalculatorAfterScoreChange(matchId);
}

function syncCalculatorScoreInputs(matchId) {
  const entry = getCalculatorEntry(matchId);

  document.querySelectorAll(
    `[data-calculator-score][data-calculator-match-id="${CSS.escape(matchId)}"]`
  ).forEach(input => {
    const part = input.dataset.calculatorPart;
    const teamIndex = Number(input.dataset.calculatorTeam);
    input.value = entry?.[part]?.[teamIndex] ?? '';
  });
}

function applyCalculatorStraightSetsPreset(matchId, winnerTeamIndex) {
  if (!matchId || !Number.isInteger(winnerTeamIndex)) return;

  deactivateCalculatorAutoTip(matchId);
  const entry = getCalculatorEntry(matchId);
  const winnerScores = winnerTeamIndex === 0 ? ['6', '2'] : ['2', '6'];

  entry.set1 = [...winnerScores];
  const match = PADEL_DATA.matches.find(item => item.id === matchId);
  entry.set2 = isSingleSetMatch(match) || getMatchStage(match) === 'final-four' ? ['', ''] : [...winnerScores];
  entry.tb = ['', ''];

  setActiveCalculatorMatch(matchId, false);
  syncCalculatorScoreInputs(matchId);
  refreshCalculatorAfterScoreChange(matchId);
}

function resetCalculator() {
  calculatorResults = new Map();
  activeCalculatorMatchId = null;
  calculatorAutoTip = false;
  calculatorManualMatchIds = new Set();
  withCalculatorNumberMotion(renderCalculator);
}

function setActiveCalculatorMatch(matchId, rerender = true) {
  if (!matchId || activeCalculatorMatchId === matchId) return;

  activeCalculatorMatchId = matchId;
  syncCalculatorActiveMatchCard();
  if (rerender) renderCalculatorRanking();
}

function syncCalculatorActiveMatchCard() {
  document.querySelectorAll('[data-calculator-match-card]').forEach(card => {
    card.classList.toggle(
      'calculator-match-active',
      card.dataset.calculatorMatchCard === activeCalculatorMatchId
    );
  });
}

function getActiveCalculatorPlayerIds() {
  const activeMatch = activeCalculatorMatchId
    ? getMatchById(activeCalculatorMatchId)
    : null;

  if (!activeMatch) return new Set();

  const activeNames = new Set([...activeMatch.team1.spieler, ...activeMatch.team2.spieler]);
  return new Set(PADEL_DATA.players
    .filter(player => activeNames.has(player.name))
    .map(player => player.id));
}

function renderCalculatorScoreInput(match, part, teamIndex, label, value) {
  return `<div class="score-counter-field" aria-label="${escapeHtml(getMatchDisplayLabel(match))} ${escapeHtml(label)}">
    <button
      type="button"
      class="score-counter-step"
      tabindex="-1"
      data-calculator-step="-1"
      data-calculator-match-id="${escapeHtml(match.id)}"
      data-calculator-part="${part}"
      data-calculator-team="${teamIndex}"
      aria-label="${escapeHtml(label)} verringern"
    >−</button>
    <input
      type="text"
      inputmode="numeric"
      pattern="[0-9]*"
      maxlength="2"
      autocomplete="off"
      value="${escapeHtml(value)}"
      data-calculator-score
      data-calculator-match-id="${escapeHtml(match.id)}"
      data-calculator-part="${part}"
      data-calculator-team="${teamIndex}"
      aria-label="${escapeHtml(getMatchDisplayLabel(match))} ${escapeHtml(label)}"
    >
    <button
      type="button"
      class="score-counter-step"
      tabindex="-1"
      data-calculator-step="1"
      data-calculator-match-id="${escapeHtml(match.id)}"
      data-calculator-part="${part}"
      data-calculator-team="${teamIndex}"
      aria-label="${escapeHtml(label)} erhöhen"
    >+</button>
  </div>`;
}

function renderCalculatorMatchStatusHtml(match) {
  const result = parseCalculatorResult(match);

  return `<div class="${getCalculatorStatusClass(result.status)}" id="calculator-status-${match.id}">${escapeHtml(result.message)}</div>`;
}

function isCalculatorEntryStarted(match) {
  const entry = getCalculatorEntry(match.id);
  return ['set1', 'set2', 'tb'].some(part => {
    const pair = getCalculatorPair(entry, part);
    return String(pair[0] || '').length > 0 || String(pair[1] || '').length > 0;
  });
}

function getCalculatorSetStanding(match) {
  const entry = getCalculatorEntry(match.id);
  const wins = [0, 0];

  const set1 = validateRegularSet(...getCalculatorPair(entry, 'set1'));
  if (!set1.empty && !set1.invalid) wins[set1.winner - 1] += 1;

  const set2 = validateRegularSet(...getCalculatorPair(entry, 'set2'));
  if (!set2.empty && !set2.invalid) wins[set2.winner - 1] += 1;

  // Match-Tiebreak zählt nur als 3. Satz, wenn es 1:1 steht
  if (wins[0] === 1 && wins[1] === 1) {
    const tb = validateMatchTiebreak(...getCalculatorPair(entry, 'tb'));
    if (!tb.empty && !tb.invalid) wins[tb.winner - 1] += 1;
  }

  return `${wins[0]}:${wins[1]}`;
}

function renderCalculatorProbabilityButton(match, teamIndex, probability) {
  if (!Number.isFinite(probability)) return '';
  const teamLabel = teamIndex === 0 ? 'Team 1' : 'Team 2';
  return `<button
    type="button"
    class="calculator-probability-button"
    data-calculator-preset-team="${teamIndex}"
    data-calculator-match-id="${escapeHtml(match.id)}"
    aria-label="${teamLabel} mit ${isSingleSetMatch(match) || getMatchStage(match) === 'final-four' ? '6 zu 2' : '6 zu 2, 6 zu 2'} als Sieger einsetzen"
  >${probability}%</button>`;
}

function renderCalculatorLiveInner(match) {
  const probability = getCalculatorMatchWinProbability(match);

  // Sobald getippt wird: durchgehend laufender Satzstand (0:0 → 1:0/0:1 → …),
  // Wahrscheinlichkeit links/rechts daneben (wie die Partien-Cards).
  if (isCalculatorEntryStarted(match)) {
    const standing = getMatchStage(match) === 'final-four'
      ? getCalculatorPair(getCalculatorEntry(match.id), 'set1').map(value => value || '0').join(':')
      : getCalculatorSetStanding(match);
    const left = probability ? renderCalculatorProbabilityButton(match, 0, probability.team1) : '';
    const right = probability ? renderCalculatorProbabilityButton(match, 1, probability.team2) : '';
    return `<div class="calculator-probability match-prob">${left}<div class="score">${escapeHtml(standing)}</div>${right}</div>`;
  }

  if (!probability) return '<div class="score">—</div>';
  return `<div class="calculator-probability match-prob">
    ${renderCalculatorProbabilityButton(match, 0, probability.team1)}
    <span aria-hidden="true">:</span>
    ${renderCalculatorProbabilityButton(match, 1, probability.team2)}
  </div>`;
}

function renderCalculatorLiveResultHtml(match) {
  return `<div class="calculator-live-result" id="calculator-live-result-${match.id}">${renderCalculatorLiveInner(match)}</div>`;
}

function renderCalculatorMatchStatus(matchId) {
  const match = PADEL_DATA.matches.find(item => item.id === matchId);
  const statusElement = document.getElementById(`calculator-status-${matchId}`);
  const liveResultElement = document.getElementById(`calculator-live-result-${matchId}`);
  const tiebreakLine = document.getElementById(`calculator-tiebreak-${matchId}`);
  if (!match) return;

  const result = parseCalculatorResult(match);
  const matchCard = statusElement?.closest('.calculator-match-card') ||
    liveResultElement?.closest('.calculator-match-card') ||
    tiebreakLine?.closest('.calculator-match-card');

  if (matchCard) {
    matchCard.classList.toggle('is-played', Boolean(result.match));
  }

  if (statusElement) {
    statusElement.className = getCalculatorStatusClass(result.status);
    statusElement.textContent = result.message;
  }

  if (liveResultElement) {
    liveResultElement.innerHTML = renderCalculatorLiveInner(match);
  }

  if (tiebreakLine) {
    tiebreakLine.hidden = !result.showTiebreak;
  }
}

function renderCalculatorMatchCard(match) {
  const entry = getCalculatorEntry(match.id);
  const set1 = getCalculatorPair(entry, 'set1');
  const set2 = getCalculatorPair(entry, 'set2');
  const tb = getCalculatorPair(entry, 'tb');
  const result = parseCalculatorResult(match);
  const singleSet = isSingleSetMatch(match) || getMatchStage(match) === 'final-four';

  return `<article class="calculator-match-card match-card ${result.match ? 'is-played' : ''} ${isViewerMatch(match) ? 'viewer-match' : ''} ${activeCalculatorMatchId === match.id ? 'calculator-match-active' : ''}" data-calculator-match-card="${escapeHtml(match.id)}">
    <div class="calculator-match-head">
      <div class="match-meta calculator-match-meta">${getMatchDisplayLabel(match)}</div>
      ${renderCalculatorMatchStatusHtml(match)}
    </div>
    <div class="calculator-match-teams">
      <div class="calculator-match-team match-team">${renderTeamPlayers(match.team1.spieler)}</div>
      ${renderCalculatorLiveResultHtml(match)}
      <div class="calculator-match-team calculator-match-team-2 match-team">${renderTeamPlayers(match.team2.spieler)}</div>
    </div>
    <div class="calculator-score-line ${singleSet ? 'calculator-single-set' : ''}">
      <div class="score-counter-pair">
        ${renderCalculatorScoreInput(match, 'set1', 0, 'Team 1 Satz 1', set1[0])}
        <span class="score-counter-separator">:</span>
        ${renderCalculatorScoreInput(match, 'set1', 1, 'Team 2 Satz 1', set1[1])}
      </div>
      ${singleSet ? '' : `<span class="calculator-set-separator">|</span>
      <div class="score-counter-pair">
        ${renderCalculatorScoreInput(match, 'set2', 0, 'Team 1 Satz 2', set2[0])}
        <span class="score-counter-separator">:</span>
        ${renderCalculatorScoreInput(match, 'set2', 1, 'Team 2 Satz 2', set2[1])}
      </div>`}
    </div>
    ${singleSet ? '' : `<div class="calculator-tiebreak-line" id="calculator-tiebreak-${match.id}" ${result.showTiebreak ? '' : 'hidden'}>
      <div class="score-counter-pair">
        ${renderCalculatorScoreInput(match, 'tb', 0, 'Team 1 Match-Tiebreak', tb[0])}
        <span class="score-counter-separator">:</span>
        ${renderCalculatorScoreInput(match, 'tb', 1, 'Team 2 Match-Tiebreak', tb[1])}
      </div>
    </div>`}
  </article>`;
}

function renderCalculatorRanking() {
  renderFinalFourCalculatorRanking();
  const body = document.getElementById('calculator-ranking-body');
  if (!body) return;

  const previousRankingPositions = getRankingRowPositions(body, '.calculator-ranking-row');
  const miniRanking = document.getElementById('calculator-mini-ranking');
  const previousMiniPositions = getRankingRowPositions(miniRanking, '.calculator-mini-rank-row');
  const rankedPlayers = getRankedPlayers(getCalculatorSimulatedMatches());
  const activePlayerIds = getActiveCalculatorPlayerIds();
  const qualificationPlaces = getCompetitionConfig().qualificationPlaces;

  renderCalculatorMiniRanking(rankedPlayers, previousMiniPositions, activePlayerIds);
  body.innerHTML = rankedPlayers.map(player => {
    const activeMatchClass = activePlayerIds.has(player.id) ? 'calculator-active-match-player' : '';
    const qualificationClass = player.rank <= qualificationPlaces ? 'top-four-highlight' : '';

    return `<tr class="calculator-ranking-row r${Math.min(player.rank, 4)} ${qualificationClass} ${activeMatchClass} ${isSelectedPlayer(player.name) ? 'viewer-highlight' : ''}" data-ranking-entry="${escapeHtml(player.id)}"${renderPlayerProfileRowAttributes(player)}>
      <td class="col-rank rank-position">${player.rank}</td>
      <td class="col-name">${renderPlayerProfileLink(player, 'pname')}</td>
      <td class="col-games">${player.stats.partien}</td>
      <td class="col-points rank-score">${player.stats.punkte}</td>
      <td class="col-diff">${renderDiffValue(player.stats.spielDiff, { played: player.stats.partien > 0 })}</td>
    </tr>`;
  }).join('');
  animateRankingRows(body, '.calculator-ranking-row', previousRankingPositions);
}

function renderCalculatorMiniRanking(rankedPlayers, previousPositions = null, activePlayerIds = new Set()) {
  const miniRanking = document.getElementById('calculator-mini-ranking');
  if (!miniRanking) return;
  const qualificationPlaces = getCompetitionConfig().qualificationPlaces;

  miniRanking.innerHTML = rankedPlayers.map(player => {
    const activeMatchClass = activePlayerIds.has(player.id) ? 'calculator-active-match-player' : '';
    const qualificationClass = player.rank <= qualificationPlaces ? 'top-four-highlight' : '';
    return `
    <div class="calculator-mini-rank-row r${Math.min(player.rank, 4)} ${qualificationClass} ${activeMatchClass} ${isSelectedPlayer(player.name) ? 'viewer-highlight' : ''}" data-ranking-entry="${escapeHtml(player.id)}">
      <span class="rank-position calculator-rank-position">${player.rank}</span>
      <span class="calculator-mini-rank-initials">${escapeHtml(player.initials || player.name)}</span>
    </div>`;
  }).join('');
  animateRankingRows(miniRanking, '.calculator-mini-rank-row', previousPositions);
}

function renderCalculator() {
  const matchContainer = document.getElementById('calculator-matches');
  if (!matchContainer) return;

  const displayPhase = getSeasonDisplayPhase();
  const leagueCalculator = document.getElementById('league-calculator');
  if (leagueCalculator) leagueCalculator.hidden = displayPhase !== 'league';

  const openMatches = getOpenMatches();
  updateCalculatorEloChain();
  matchContainer.innerHTML = openMatches.length
    ? openMatches.map(renderCalculatorMatchCard).join('')
    : '<div class="hint">Keine offenen Partien.</div>';
  syncCalculatorActiveMatchCard();
  updateCalculatorAutoTipUi();
  renderFinalFourCalculator();
  renderCalculatorRanking();
}

// Final4 shares score controls and ranking rules with the existing calculators.
function getFinalFourCalculatorMatches() {
  return getFinalFourMatches().map(match => parseCalculatorResult(match).match || {
    ...match, sieger: null, ergebnis: null, saetze: null
  });
}

function getFinalFourCalculatorOutcomes(matches, targetId) {
  const target = matches.find(match => match.id === targetId);
  if (matches.length !== 3 || !target || matches.some(match => match.id !== targetId && match.sieger === null)) return [];
  const winningScores = [[6, 0], [6, 1], [6, 2], [6, 3], [6, 4], [7, 5], [7, 6]];
  return [...winningScores, ...winningScores.map(([a, b]) => [b, a])].map(([a, b]) => {
    const score = `${a}:${b}`;
    const simulated = matches.map(match => match.id === targetId
      ? { ...match, ergebnis: score, sieger: a > b ? 1 : 2, saetze: a > b ? '1:0' : '0:1' }
      : match);
    return { score, winner: getFinalFourStats(simulated).stats[0] };
  });
}

function getFinalFourEliminatedPlayerNames(stats, outcomes) {
  if (!outcomes.length) return [];
  const possibleWinnerNames = new Set(outcomes.map(outcome => outcome.winner.name));
  return stats.map(player => player.name).filter(name => !possibleWinnerNames.has(name));
}

function renderFinalFourCalculatorRanking() {
  const body = document.getElementById('final-four-calculator-ranking-body');
  if (!body) return;
  const matches = getFinalFourCalculatorMatches();
  const { stats } = getFinalFourStats(matches);
  const mini = document.getElementById('final-four-calculator-mini-ranking');
  const previous = getRankingRowPositions(body, '.calculator-ranking-row');
  const previousMini = getRankingRowPositions(mini, '.calculator-mini-rank-row');
  const players = stats.map(stat => ({ ...PADEL_DATA.players.find(player => player.name === stat.name), ...stat }));
  body.innerHTML = players.map((player, index) => `<tr class="calculator-ranking-row r${index + 1} ${isSelectedPlayer(player.name) ? 'viewer-highlight' : ''}" data-ranking-entry="${escapeHtml(player.id || player.name)}"${renderPlayerProfileRowAttributes(player)}>
    <td class="col-rank rank-position">${index + 1}</td>
    <td class="col-name">${renderPlayerProfileLink(player, 'pname')}</td>
    <td class="col-wins rank-score">${player.siege}</td>
    <td class="col-gv">${player.spieleGV}</td>
    <td class="col-diff">${renderDiffValue(player.diff)}</td>
  </tr>`).join('');
  mini.innerHTML = players.map((player, index) => `<div class="calculator-mini-rank-row r${Math.min(index + 1, 4)} ${isSelectedPlayer(player.name) ? 'viewer-highlight' : ''}" data-ranking-entry="${escapeHtml(player.id || player.name)}" title="${escapeHtml(player.name)}">
    <span class="rank-position calculator-rank-position">${index + 1}</span>
    <span class="calculator-mini-rank-initials">${escapeHtml(player.initials || `P${player.seed}`)}</span>
  </div>`).join('');
  animateRankingRows(body, '.calculator-ranking-row', previous);
  animateRankingRows(mini, '.calculator-mini-rank-row', previousMini);
  const completed = matches.filter(match => match.sieger !== null).length;
  document.getElementById('final-four-calculator-winner').textContent = completed === 3
    ? `Gesamtsieger der Simulation: ${stats[0].name}`
    : `${completed} von 3 Sätzen gewertet`;

  const openMatches = matches.filter(match => match.sieger === null);
  const target = openMatches.length === 1 ? openMatches[0]
    : matches.find(match => match.id === activeCalculatorMatchId) || matches[matches.length - 1];
  const outcomes = getFinalFourCalculatorOutcomes(matches, target?.id);
  document.getElementById('final-four-outcomes-note').textContent = outcomes.length
    ? 'Alle möglichen Endstände bei unveränderten anderen Sätzen. Ergebnis anklicken zum Übernehmen.'
    : 'Trage zwei vollständige Sätze ein. Dann siehst du hier die möglichen Gesamtsieger für jeden Endstand des verbleibenden Satzes.';
  const grouped = new Map();
  outcomes.forEach(outcome => {
    if (!grouped.has(outcome.winner.name)) grouped.set(outcome.winner.name, []);
    grouped.get(outcome.winner.name).push(outcome.score);
  });
  const outcomeRows = [...grouped].map(([name, scores]) => `<div class="final-four-outcome-row">
    <div class="final-four-outcome-winner">${renderPlayerProfileLink(name, 'pname')}<span class="sh-meta"> gewinnt bei</span></div>
    <div class="final-four-outcome-scores">${scores.map(score => `<button type="button" class="secondary-button final-four-outcome-score" data-calculator-match-id="${escapeHtml(target.id)}" data-final-four-score="${score}" aria-label="${escapeHtml(getMatchDisplayLabel(target))}: ${score} einsetzen – ${escapeHtml(name)} gewinnt" aria-pressed="${target.ergebnis === score}">${score}</button>`).join('')}</div>
  </div>`).join('');
  const eliminatedPlayerNames = getFinalFourEliminatedPlayerNames(stats, outcomes);
  const eliminatedRow = eliminatedPlayerNames.length
    ? `<div class="final-four-eliminated-row">
        <span class="sh-meta">${eliminatedPlayerNames.length === 1 ? 'Kann' : 'Können'} nicht mehr gewinnen:</span>
        <span class="final-four-eliminated-players">${eliminatedPlayerNames.map(name => renderPlayerProfileLink(name, 'pname')).join('<span aria-hidden="true"> · </span>')}</span>
      </div>`
    : '';
  document.getElementById('final-four-calculator-outcomes').innerHTML = outcomeRows + eliminatedRow;
}

function renderFinalFourCalculator() {
  const section = document.getElementById('final-four-calculator');
  if (!section) return;
  const matches = getFinalFourMatches();
  section.hidden = matches.length !== 3;
  if (section.hidden) return;
  document.getElementById('final-four-calculator-matches').innerHTML = matches.map(renderCalculatorMatchCard).join('');
}

function getMatchdayInfo(spieltag) {
  return (PADEL_DATA.matchdays || []).find(matchday => matchday.spieltag === spieltag) || null;
}

function formatLongDayMonth(date) {
  const parsedDate = parseDateValue(date);
  if (!parsedDate) return '';

  return parsedDate.toLocaleDateString('de-DE', {
    day: 'numeric',
    month: 'long'
  }).replace(' ', '\u00a0');
}

function formatMatchdayRange(matchday) {
  if (!matchday?.startDate || !matchday?.endDate) return '';

  return `${formatLongDayMonth(matchday.startDate)} – ${formatLongDayMonth(matchday.endDate)}`;
}

function formatMatchdayLabel(spieltag) {
  const matchday = getMatchdayInfo(spieltag);
  const label = matchday?.title || `Spieltag ${spieltag}`;
  const details = [];
  const range = formatMatchdayRange(matchday);

  if (range) details.push(range);
  return renderGroupHeading(label, details.join(' | '));
}

// ── CHART ─────────────────────────────────────────────────────────
const PLAYER_COLOR_COUNT = 18;
const CHART_FADED_ALPHA = '59';
const CHART_DIM_ALPHA = 'D6';
const CHART_GRAY_MIX = 0.28;

let chart = null;
let placementChart = null;
let hoveredEloChartPlayerNames = new Set();
let hoveredPlacementChartPlayerName = null;

function getChartBaseColor(player, fallbackIndex = 0) {
  const centralIndex = (window.PADEL_PLAYERS || []).findIndex(item => item.id === player?.id);
  const colorIndex = centralIndex >= 0 ? centralIndex : fallbackIndex;
  return getThemeValue(`--player-${colorIndex % PLAYER_COLOR_COUNT + 1}`);
}

function hexToRgb(color) {
  const value = color.replace('#', '');
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16)
  };
}

function rgbToHex({ r, g, b }) {
  return `#${[r, g, b].map(value => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
}

function blendHexColors(color, mixColor, mixAmount) {
  const base = hexToRgb(color);
  const mix = hexToRgb(mixColor);
  return rgbToHex({
    r: base.r * (1 - mixAmount) + mix.r * mixAmount,
    g: base.g * (1 - mixAmount) + mix.g * mixAmount,
    b: base.b * (1 - mixAmount) + mix.b * mixAmount
  });
}

// Bleibt dem Spieler zuzuordnen und passt durch die Transparenz auf --bg wie auf --surface.
function fadeChartColor(color) {
  return `${color.slice(0, 7)}${CHART_FADED_ALPHA}`;
}

function dimChartColor(color) {
  if (typeof color === 'string' && color.startsWith('#') && color.length === 7) {
    return `${blendHexColors(color, getThemeValue('--muted'), CHART_GRAY_MIX)}${CHART_DIM_ALPHA}`;
  }

  return color;
}

function isEloChartHighlighted(playerName) {
  return hoveredEloChartPlayerNames.has(playerName) || isSelectedPlayer(playerName);
}

function getEloChartColor(color, playerName) {
  return isParticipantView() && !isEloChartHighlighted(playerName)
    ? dimChartColor(color)
    : color;
}

function getEloChartLineWidth(playerName) {
  return isEloChartHighlighted(playerName) ? 3 : 1;
}

function getEloChartPointSizes(playerName, eloValues) {
  const radius = isParticipantView() && !isEloChartHighlighted(playerName) ? 3 : 4;
  const lastIndex = eloValues.findLastIndex(Number.isFinite);
  return {
    pointRadius: ({ dataIndex }) => dataIndex === lastIndex ? radius + 3 : radius,
    pointHoverRadius: ({ dataIndex }) => dataIndex === lastIndex ? 8 : 5
  };
}

function getEloChartOrder(playerName) {
  return hoveredEloChartPlayerNames.has(playerName) ? -1 : 0;
}

function isPlacementChartHighlighted(playerName) {
  return playerName === hoveredPlacementChartPlayerName || isSelectedPlayer(playerName);
}

function getPlacementLabelWeight(playerName) {
  return isPlacementChartHighlighted(playerName) ? 700 : 300;
}

function getPlacementChartColor(color, playerName) {
  return isParticipantView() && !isPlacementChartHighlighted(playerName)
    ? dimChartColor(color)
    : color;
}

function getPlacementChartLineWidth(playerName) {
  return isPlacementChartHighlighted(playerName) ? 3 : 1;
}

function getPlacementChartPointRadius(playerName, hasPlayed, hasBye) {
  if (hasPlayed) {
    return isPlacementChartHighlighted(playerName) ? 4 : 3;
  }

  return hasBye ? 3 : 0;
}

function getPlacementChartOrder(playerName) {
  return playerName === hoveredPlacementChartPlayerName ? -1 : 0;
}

function isEloChartDatasetHidden(player, activePlayers) {
  return !activePlayers.has(player.id) && !hoveredEloChartPlayerNames.has(player.name);
}

function updateEloChartFocus() {
  if (!chart) return;
  const activePlayers = getStatisticsPlayerFilter();
  chart.data.datasets.forEach((dataset, index) => {
    const player = chart.$players[index];
    dataset.hidden = isEloChartDatasetHidden(player, activePlayers);
    const color = getEloChartColor(getChartBaseColor(player, index), player.name);
    dataset.borderColor = color;
    dataset.pointBackgroundColor = color;
    dataset.pointBorderColor = color;
    dataset.pointHoverBackgroundColor = color;
    dataset.pointHoverBorderColor = color;
    dataset.borderWidth = getEloChartLineWidth(player.name);
    Object.assign(dataset, getEloChartPointSizes(player.name, dataset.data));
    dataset.order = getEloChartOrder(player.name);
  });
  chart.update();
}

function setHoveredEloChartPlayers(playerNames = []) {
  const nextNames = new Set(playerNames);
  if (nextNames.size === hoveredEloChartPlayerNames.size && [...nextNames].every(name => hoveredEloChartPlayerNames.has(name))) return;
  hoveredEloChartPlayerNames = nextNames;
  updateEloChartFocus();
}

function updatePlacementChartFocus() {
  if (!placementChart) return;
  placementChart.data.datasets.forEach((dataset, index) => {
    const player = PADEL_DATA.players[index];
    const baseColor = getChartBaseColor(player, index);
    const color = getPlacementChartColor(baseColor, player.name);
    const playedFlags = dataset.playedFlags;
    const byeFlags = dataset.byeFlags;
    dataset.baseColor = baseColor;
    dataset.borderColor = color;
    dataset.pointBackgroundColor = playedFlags.map(hasMatch => hasMatch ? color : 'transparent');
    dataset.pointBorderColor = playedFlags.map((hasMatch, pointIndex) => hasMatch || byeFlags[pointIndex] ? color : 'transparent');
    dataset.borderWidth = getPlacementChartLineWidth(player.name);
    dataset.pointRadius = playedFlags.map((hasMatch, pointIndex) =>
      getPlacementChartPointRadius(player.name, hasMatch, byeFlags[pointIndex])
    );
    dataset.segment.borderColor = ctx => getPlacementSegmentColor(ctx, playedFlags, color);
    dataset.order = getPlacementChartOrder(player.name);
  });
  placementChart.update();
}

function setHoveredPlacementChartPlayer(playerName) {
  if (hoveredPlacementChartPlayerName === playerName) return;
  hoveredPlacementChartPlayerName = playerName;
  updatePlacementChartFocus();
}

function updateChartViewerFocus() {
  if (chart) {
    hoveredEloChartPlayerNames = new Set();
    updateEloChartFocus();
    renderFilter();
  }

  hoveredPlacementChartPlayerName = null;
  updatePlacementChartFocus();
}

function parseDateValue(date) {
  if (!date) return null;
  if (date instanceof Date) return Number.isNaN(date.getTime()) ? null : date;

  const value = String(date).trim();
  const isoDate = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoDate) {
    const d = new Date(Number(isoDate[1]), Number(isoDate[2]) - 1, Number(isoDate[3]));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const germanDate = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/);
  if (germanDate) {
    const year = germanDate[3].length === 2 ? `20${germanDate[3]}` : germanDate[3];
    const d = new Date(Number(year), Number(germanDate[2]) - 1, Number(germanDate[1]));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toDateKey(date) {
  const d = parseDateValue(date);
  if (!d) return null;

  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizeGameLabel(label) {
  const value = String(label || '').trim();
  const gameNumber = value.match(/(?:spiel|partie)\s*(\d+)/i)?.[1];

  if (gameNumber) return `Partie ${gameNumber}`;
  return value || 'Start';
}

function getHistoryEventKey(historyEntry) {
  const date = toDateKey(historyEntry.date);
  if (historyEntry.matchId) return `match:${historyEntry.matchId}`;
  const label = normalizeGameLabel(historyEntry.label).toLowerCase().replace(/\s+/g, '-');

  return `${date}|${label}`;
}

function formatChartEventLabel(event) {
  if (event.gameLabel === 'Start' || event.gameLabel === 'Final') return [event.gameLabel];

  const parsedDate = parseDateValue(event.match?.datum || event.date);
  const dateLabel = parsedDate
    ? parsedDate.toLocaleDateString('de-DE', isAllTimeStatistics()
      ? { day: '2-digit', month: '2-digit', year: '2-digit' }
      : { day: '2-digit', month: '2-digit' })
    : '';

  return [dateLabel, event.gameLabel];
}

function getChartEvents(data = getStatisticsData()) {
  const events = new Map();

  data.players.forEach(player => {
    (player.history || []).forEach((historyEntry, index) => {
      const date = toDateKey(historyEntry.date);
      const elo = Number(historyEntry.elo);
      if (!date || !Number.isFinite(elo)) return;

      const gameLabel = normalizeGameLabel(historyEntry.label);
      const match = historyEntry.matchId
        ? data.matches.find(item => item.id === historyEntry.matchId) || null
        : null;
      const key = getHistoryEventKey(historyEntry);

      if (!events.has(key)) {
        events.set(key, {
          key,
          date,
          gameLabel,
          match,
          matchAt: historyEntry.matchAt || match?.matchAt || null,
          index,
          label: null
        });
      }
    });
  });

  const hasStoredSeasonEnd = data.players.some(player =>
    (player.history || []).some(entry => entry.eventType === 'season-end')
  );
  const finalDate = data.completedAt && !hasStoredSeasonEnd
    ? toDateKey(data.eloFinalDate)
    : null;
  if (finalDate && !hasStoredSeasonEnd) {
    events.set('final', {
      key: 'final',
      date: finalDate,
      gameLabel: 'Final',
      match: null,
      isFinal: true,
      index: Number.MAX_SAFE_INTEGER,
      label: null
    });
  }

  return [...events.values()]
    .sort((a, b) => {
      const timeCompare = String(a.matchAt || '').localeCompare(String(b.matchAt || ''));
      if (a.matchAt && b.matchAt && timeCompare) return timeCompare;

      const dateCompare = a.date.localeCompare(b.date);
      if (dateCompare) return dateCompare;

      const aIsStart = a.gameLabel === 'Start';
      const bIsStart = b.gameLabel === 'Start';
      if (aIsStart !== bIsStart) return aIsStart ? -1 : 1;

      const aIsFinal = a.gameLabel === 'Final';
      const bIsFinal = b.gameLabel === 'Final';
      if (aIsFinal !== bIsFinal) return aIsFinal ? 1 : -1;

      const minuteCompare = (a.match ? getMatchTimeMinutes(a.match) : 0) - (b.match ? getMatchTimeMinutes(b.match) : 0);
      if (minuteCompare) return minuteCompare;

      return getMatchNumber(a.match || a.gameLabel) - getMatchNumber(b.match || b.gameLabel);
    })
    .map((event, eventIndex) => ({ ...event, eventIndex, label: formatChartEventLabel(event) }));
}

function getPlayerMatchContext(playerName, match) {
  if (!match) return null;

  const isTeam1 = match.team1.spieler.includes(playerName);
  const team = isTeam1 ? match.team1.spieler : match.team2.spieler;
  const opponents = isTeam1 ? match.team2.spieler : match.team1.spieler;

  if (!team.includes(playerName)) return null;

  return {
    partner: team.find(name => name !== playerName) || '—',
    opponents: opponents.join(' & '),
    result: formatResultForPlayer(match.ergebnis, isTeam1)
  };
}

function getMatchById(matchId) {
  return PADEL_DATA.matches.find(match => match.id === matchId) || null;
}

function getPlayerByName(playerName) {
  return PADEL_DATA.players.find(player => player.name === playerName) || null;
}

function getPlayerHistoryEntryForMatch(player, match) {
  if (!player || !match) return null;

  return (player.history || []).find(historyEntry =>
    historyEntry.matchId === match.id &&
    Number.isFinite(Number(historyEntry.elo))
  ) || null;
}

function getPlayerPreviousHistoryEntry(player, historyEntry) {
  if (!player || !historyEntry) return null;
  const currentOrderKey = getHistoryOrderKey(historyEntry);

  return (player.history || [])
    .filter(entry =>
      entry !== historyEntry &&
      getHistoryOrderKey(entry) < currentOrderKey &&
      Number.isFinite(Number(entry.elo))
    )
    .sort((a, b) => getHistoryOrderKey(b).localeCompare(getHistoryOrderKey(a)))[0] || null;
}

function getPlayerMatchEloTooltipData(playerName, match) {
  const player = getPlayerByName(playerName);
  const historyEntry = getPlayerHistoryEntryForMatch(player, match);
  if (!historyEntry) return { elo: '', delta: '', deltaClass: 'neu' };

  const elo = Number(historyEntry.elo);
  const previousHistoryEntry = getPlayerPreviousHistoryEntry(player, historyEntry);
  const oldElo = historyEntry.oldElo !== null && historyEntry.oldElo !== undefined
    && Number.isFinite(Number(historyEntry.oldElo))
    ? Number(historyEntry.oldElo)
    : previousHistoryEntry ? Number(previousHistoryEntry.elo) : null;
  const delta = historyEntry.delta !== null && historyEntry.delta !== undefined
    && Number.isFinite(Number(historyEntry.delta))
    ? Number(historyEntry.delta)
    : oldElo === null ? null : elo - oldElo;

  return {
    elo,
    oldElo,
    delta: formatEloDelta(delta),
    deltaClass: getDeltaClass(delta),
    interveningEvents: historyEntry.interveningEvents || []
  };
}

function getRankingDeviationLabels() {
  return { top: 'Überperformt', bottom: 'Underperformt' };
}

function formatResultForPlayer(result, isTeam1) {
  if (!result) return '—';
  if (isTeam1) return result;

  return result.replace(/(\d+)\s*:\s*(\d+)/g, '$2:$1');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getOrCreateChartTooltip(chartInstance, variantClass = '') {
  const parent = chartInstance.canvas.parentNode;
  const selector = `.chart-custom-tooltip${variantClass ? `.${variantClass}` : ''}`;
  let tooltip = parent.querySelector(selector);

  if (!tooltip) {
    tooltip = document.createElement('div');
    tooltip.className = ['chart-custom-tooltip', variantClass].filter(Boolean).join(' ');
    parent.appendChild(tooltip);
  }

  return tooltip;
}

function getOrCreateFormTooltip(anchor) {
  const isEmbeddedDetail = document.documentElement.classList.contains('is-detail-embed');
  const modalHost = anchor?.closest(isEmbeddedDetail
    ? 'dialog[open]'
    : 'dialog[open]:not([data-presentation="panel"])');
  const host = modalHost || document.body;
  let tooltip = document.querySelector('.form-custom-tooltip');

  if (!tooltip) {
    tooltip = document.createElement('div');
    tooltip.className = 'chart-custom-tooltip form-custom-tooltip';
  }
  if (tooltip.parentElement !== host) host.appendChild(tooltip);

  return tooltip;
}

function renderEloStyleTooltipItem({
  playerName,
  elo,
  oldElo = null,
  delta,
  deltaClass = 'neu',
  gameLabel = '',
  matchContext = null,
  interveningEvents = [],
  showElo = true
}) {
  return `<div class="elo-tooltip-item">
    ${playerName ? `<div class="elo-tooltip-name">${escapeHtml(playerName)}</div>` : ''}
    ${interveningEvents.length ? `<div class="elo-tooltip-intervening">
      <span>Zwischenzeitlich</span>
      ${interveningEvents.map(event => `<div>${escapeHtml(event.seasonLabel || event.seasonId)} · ${escapeHtml(event.matchLabel || 'Partie')}: <strong class="${getDeltaClass(Number(event.delta))}">${escapeHtml(formatEloDelta(Number(event.delta)))} Elo</strong></div>`).join('')}
    </div>` : ''}
    ${showElo ? `<div class="elo-tooltip-main">${oldElo !== null && oldElo !== undefined && Number.isFinite(Number(oldElo)) ? `${escapeHtml(oldElo)} → ` : ''}${escapeHtml(elo)} Elo ${delta ? `<span class="elo-tooltip-delta ${deltaClass}">${escapeHtml(delta)}</span>` : ''}</div>` : ''}
    ${matchContext ? `
      <div>Ergebnis: ${escapeHtml(matchContext.result)}</div>
      <div>Mit: ${escapeHtml(matchContext.partner)}</div>
      <div>vs. ${escapeHtml(matchContext.opponents)}</div>
    ` : gameLabel ? `
      <div>${escapeHtml(gameLabel)}</div>
    ` : ''}
  </div>`;
}

function positionHelpTooltip(anchor) {
  const wrapper = anchor.closest('.th-help-wrap');
  if (!wrapper) return;

  const wrapperRect = wrapper.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  const anchorViewportX = anchorRect.left + anchorRect.width / 2;
  const anchorOffsetX = anchorViewportX - wrapperRect.left;
  const anchorOffsetY = anchorRect.top - wrapperRect.top;
  const tooltip = wrapper.querySelector('.help-tooltip');
  const tooltipGap = 10;
  const tooltipWidth = tooltip?.offsetWidth || 260;
  const clippingContainer = anchor.closest('.ranking-wrap');
  const clippingRect = clippingContainer?.getBoundingClientRect();
  const boundaryLeft = Math.max(0, clippingRect?.left ?? 0);
  const boundaryRight = Math.min(window.innerWidth, clippingRect?.right ?? window.innerWidth);
  const availableLeft = anchorRect.left - boundaryLeft;
  const availableRight = boundaryRight - anchorRect.right;
  const requiredSpace = tooltipWidth + tooltipGap;
  const opensRight = availableRight >= requiredSpace
    || (availableLeft < requiredSpace && availableRight >= availableLeft);

  wrapper.style.setProperty('--help-tooltip-anchor-x', `${anchorOffsetX}px`);
  wrapper.style.setProperty('--help-tooltip-anchor-y', `${anchorOffsetY}px`);
  wrapper.classList.toggle('help-tooltip-opens-right', opensRight);
  wrapper.classList.toggle('help-tooltip-opens-left', !opensRight);

  if (wrapper.classList.contains('ranking-unrated-wrap')) {
    const isMobile = isMobileViewport();
    const viewportPadding = 16;
    const tooltipWidth = Math.min(isMobile ? 190 : 260, window.innerWidth - viewportPadding * 2);
    const tooltipHeight = tooltip?.getBoundingClientRect().height || 48;
    const unclampedLeft = isMobile
      ? anchorViewportX - tooltipWidth / 2
      : opensRight ? anchorRect.right + 10 : anchorRect.left - tooltipWidth - 10;
    const tooltipLeft = Math.max(
      viewportPadding,
      Math.min(unclampedLeft, window.innerWidth - tooltipWidth - viewportPadding)
    );
    const tooltipTop = Math.max(
      viewportPadding,
      Math.min(anchorRect.bottom + 8, window.innerHeight - tooltipHeight - viewportPadding)
    );
    wrapper.style.setProperty('--ranking-tooltip-left', `${tooltipLeft}px`);
    wrapper.style.setProperty('--ranking-tooltip-top', `${tooltipTop}px`);
  }
}

function closePinnedHelpTooltips(exceptWrapper = null) {
  document.querySelectorAll('.th-help-wrap.is-open').forEach(wrapper => {
    if (wrapper === exceptWrapper) return;
    wrapper.classList.remove('is-open');
    wrapper.querySelector('[data-help-tooltip-anchor]')?.setAttribute('aria-expanded', 'false');
  });
}

function getChartTooltipHorizontalTransform(chartInstance, tooltip) {
  const canvasRect = chartInstance.canvas.getBoundingClientRect();
  const anchorViewportX = canvasRect.left + tooltip.caretX;

  return anchorViewportX <= window.innerWidth / 2
    ? 'translate(12px, -50%)'
    : 'translate(calc(-100% - 12px), -50%)';
}

function positionChartTooltip(chartInstance, tooltip, tooltipEl) {
  const isMobile = isMobileViewport();

  tooltipEl.style.opacity = 1;

  if (isMobile) {
    const parentHeight = chartInstance.canvas.parentNode.clientHeight;
    const tooltipHeight = tooltipEl.offsetHeight || 0;
    const top = Math.min(
      Math.max(tooltip.caretY + 16, 12),
      Math.max(parentHeight - tooltipHeight - 12, 12)
    );

    tooltipEl.style.left = '50%';
    tooltipEl.style.top = `${top}px`;
    tooltipEl.style.transform = 'translateX(-50%)';
    return;
  }

  tooltipEl.style.left = `${tooltip.caretX}px`;
  tooltipEl.style.top = `${tooltip.caretY}px`;
  tooltipEl.style.transform = getChartTooltipHorizontalTransform(chartInstance, tooltip);
}

function positionFormTooltip(anchor, tooltipEl) {
  const rect = anchor.getBoundingClientRect();
  const gap = 10;
  const viewportPadding = 12;
  const isMobile = isMobileViewport();

  tooltipEl.style.opacity = 1;
  tooltipEl.style.transform = 'none';
  tooltipEl.style.left = `${viewportPadding}px`;
  tooltipEl.style.top = `${rect.bottom + gap}px`;

  const tooltipWidth = tooltipEl.offsetWidth || 240;
  const tooltipHeight = tooltipEl.offsetHeight || 80;

  if (isMobile) {
    const top = Math.min(rect.bottom + gap, window.innerHeight - tooltipHeight - viewportPadding);
    tooltipEl.style.left = `${viewportPadding}px`;
    tooltipEl.style.right = `${viewportPadding}px`;
    tooltipEl.style.top = `${Math.max(top, viewportPadding)}px`;
    return;
  }

  tooltipEl.style.right = 'auto';

  let left = rect.right + gap;
  if (left + tooltipWidth > window.innerWidth - viewportPadding) {
    left = rect.left - tooltipWidth - gap;
  }
  if (left < viewportPadding) left = viewportPadding;

  let top = rect.top + rect.height / 2 - tooltipHeight / 2;
  top = Math.max(viewportPadding, Math.min(top, window.innerHeight - tooltipHeight - viewportPadding));

  tooltipEl.style.left = `${left}px`;
  tooltipEl.style.top = `${top}px`;
}

function showFormTooltip(anchor) {
  const playerName = anchor.dataset.formPlayer;
  const tooltipEl = getOrCreateFormTooltip(anchor);
  const hasEmbeddedContext = anchor.hasAttribute('data-form-competition');

  if (hasEmbeddedContext) {
    const matchContext = {
      result: anchor.dataset.formResult || '—',
      partner: anchor.dataset.formPartner || '—',
      opponents: anchor.dataset.formOpponents || '—'
    };
    tooltipEl.innerHTML = `
      <div class="elo-tooltip-title">${formatChartTooltipTitle([anchor.dataset.formDate, anchor.dataset.formCompetition].filter(Boolean).join(' · '))}</div>
      ${renderEloStyleTooltipItem({ playerName, matchContext, showElo: false })}
    `;
    positionFormTooltip(anchor, tooltipEl);
    return;
  }

  const match = getMatchById(anchor.dataset.formMatchId);
  const matchContext = getPlayerMatchContext(playerName, match);

  if (!match || !matchContext) {
    tooltipEl.style.opacity = 0;
    return;
  }

  const eloTooltipData = getPlayerMatchEloTooltipData(playerName, match);

  tooltipEl.innerHTML = `
    <div class="elo-tooltip-title">${formatChartTooltipTitle(formatMatchMeta(match))}</div>
    ${renderEloStyleTooltipItem({
      playerName,
      ...eloTooltipData,
      matchContext,
      showElo: true
    })}
  `;
  positionFormTooltip(anchor, tooltipEl);
}

function hideFormTooltip() {
  const tooltipEl = document.querySelector('.form-custom-tooltip');
  if (tooltipEl) tooltipEl.style.opacity = 0;
}

function externalEloTooltip(context) {
  const { chart: chartInstance, tooltip } = context;
  const tooltipEl = getOrCreateChartTooltip(chartInstance, 'elo-chart-tooltip');

  if (tooltip.opacity === 0) {
    tooltipEl.style.opacity = 0;
    return;
  }

  const items = tooltip.dataPoints || [];
  const title = items.find(item => item.dataset.eventTitles?.[item.dataIndex])?.dataset.eventTitles?.[items[0]?.dataIndex] || '';

  tooltipEl.innerHTML = `
    ${title ? `<div class="elo-tooltip-title">${formatChartTooltipTitle(title)}</div>` : ''}
    ${items.map(item => {
      const delta = item.dataset.deltaLabels?.[item.dataIndex] || '';
      const deltaClass = item.dataset.deltas?.[item.dataIndex] > 0
        ? 'pos'
        : item.dataset.deltas?.[item.dataIndex] < 0 ? 'neg' : 'neu';
      const gameLabel = item.dataset.gameLabels?.[item.dataIndex] || '';
      const matchContext = item.dataset.matchContexts?.[item.dataIndex];
      const oldElo = item.dataset.oldElos?.[item.dataIndex];
      const interveningEvents = item.dataset.interveningEvents?.[item.dataIndex] || [];

      return renderEloStyleTooltipItem({
        playerName: item.dataset.label,
        elo: item.parsed.y,
        oldElo,
        delta,
        deltaClass,
        gameLabel,
        matchContext,
        interveningEvents
      });
    }).join('')}
  `;

  positionChartTooltip(chartInstance, tooltip, tooltipEl);
}

function externalPlacementTooltip(context) {
  const { chart: chartInstance, tooltip } = context;
  const tooltipEl = getOrCreateChartTooltip(chartInstance, 'placement-chart-tooltip');

  if (tooltip.opacity === 0) {
    tooltipEl.style.opacity = 0;
    return;
  }

  const items = (tooltip.dataPoints || [])
    .filter(item => item.dataset.playedFlags?.[item.dataIndex]);

  if (!items.length) {
    tooltipEl.style.opacity = 0;
    return;
  }

  tooltipEl.innerHTML = items.map(item => {
    const stats = item.dataset.statsByPoint?.[item.dataIndex];
    const diff = stats ? formatStatDiff(stats.spielDiff) : '—';
    const diffClass = getDeltaClass(stats?.spielDiff);
    const points = stats && Number.isFinite(Number(stats.punkte)) ? String(stats.punkte) : '0';
    const wins = stats && Number.isFinite(Number(stats.siege)) ? String(stats.siege) : '0';

    return `<div class="elo-tooltip-item">
      <div class="elo-tooltip-name">${escapeHtml(item.dataset.label)}</div>
      <div>${escapeHtml(getPlacementTooltipRank(item.dataset, item.dataIndex))}</div>
      <div>Pkt.: ${escapeHtml(points)} · Siege: ${escapeHtml(wins)} · Diff.: <span class="elo-tooltip-delta ${diffClass}">${escapeHtml(diff)}</span></div>
    </div>`;
  }).join('');

  positionChartTooltip(chartInstance, tooltip, tooltipEl);
}

function formatEloDelta(delta) {
  if (!Number.isFinite(delta) || delta === 0) return delta === 0 ? '±0' : '';
  return delta > 0 ? `+${delta}` : `${delta}`;
}

function getPlayerSeries(player, events) {
  const completedEloMatchCount = (player.history || []).filter(historyEntry =>
    historyEntry.matchId && Number.isFinite(Number(historyEntry.elo))
  ).length;
  const historyByEvent = new Map(
    (player.history || [])
      .map(historyEntry => [getHistoryEventKey(historyEntry), historyEntry])
      .filter(([key, entry]) => key && Number.isFinite(Number(entry.elo)))
  );
  let previousElo = null;
  const series = {
    eloValues: [],
    deltas: [],
    deltaLabels: [],
    gameLabels: [],
    eventTitles: [],
    matchContexts: [],
    oldElos: [],
    interveningEvents: []
  };

  events.forEach(event => {
    if (event.isFinal) {
      const hasFinalValue = completedEloMatchCount >= 6 && Number.isFinite(previousElo);
      series.eloValues.push(hasFinalValue ? previousElo : null);
      series.deltas.push(null);
      series.deltaLabels.push('');
      series.gameLabels.push(hasFinalValue ? 'Final' : '');
      series.eventTitles.push(hasFinalValue ? 'Final' : '');
      series.matchContexts.push(null);
      series.oldElos.push(null);
      series.interveningEvents.push([]);
      return;
    }

    const historyEntry = historyByEvent.get(event.key);
    if (!historyEntry) {
      series.eloValues.push(null);
      series.deltas.push(null);
      series.deltaLabels.push('');
      series.gameLabels.push('');
      series.eventTitles.push('');
      series.matchContexts.push(null);
      series.oldElos.push(null);
      series.interveningEvents.push([]);
      return;
    }

    const elo = Number(historyEntry.elo);
    const isSeasonBoundary = ['season-start', 'season-end'].includes(historyEntry.eventType);
    const oldElo = !isSeasonBoundary
      && historyEntry.oldElo !== null && historyEntry.oldElo !== undefined
      && Number.isFinite(Number(historyEntry.oldElo))
      ? Number(historyEntry.oldElo)
      : isSeasonBoundary ? null : previousElo;
    const delta = !isSeasonBoundary
      && historyEntry.delta !== null && historyEntry.delta !== undefined
      && Number.isFinite(Number(historyEntry.delta))
      ? Number(historyEntry.delta)
      : isSeasonBoundary || oldElo === null ? null : elo - oldElo;
    previousElo = elo;

    series.eloValues.push(elo);
    series.deltas.push(delta);
    series.deltaLabels.push(formatEloDelta(delta));
    series.gameLabels.push(event.gameLabel);
    const eventTitle = event.gameLabel === 'Start' || event.gameLabel === 'Final'
      ? event.gameLabel
      : event.match ? formatMatchMeta(event.match) : formatMatchDate({ datum: event.date });
    series.eventTitles.push(isAllTimeStatistics() && event.match?.seasonLabel
      ? `${event.match.seasonLabel} · ${eventTitle}`
      : eventTitle);
    series.matchContexts.push(getPlayerMatchContext(player.name, event.match));
    series.oldElos.push(oldElo);
    series.interveningEvents.push(historyEntry.interveningEvents || []);
  });

  return series;
}

function getPlacementSeries() {
  const matchDays = [...new Set(PADEL_DATA.matches.filter(countsForRanking).map(m => m.spieltag))].sort((a, b) => a - b);
  const placementsByPlayer = new Map(PADEL_DATA.players.map(p => [p.name, []]));
  const displayPlacementsByPlayer = new Map(PADEL_DATA.players.map(p => [p.name, []]));
  const tiedNamesByPlayer = new Map(PADEL_DATA.players.map(p => [p.name, []]));
  const playedByPlayer = new Map(PADEL_DATA.players.map(p => [p.name, []]));
  const byeByPlayer = new Map(PADEL_DATA.players.map(p => [p.name, []]));
  const statsByPlayer = new Map(PADEL_DATA.players.map(p => [p.name, []]));

  matchDays.forEach(spieltag => {
    const matchesUntilDay = PADEL_DATA.matches.filter(m => countsForRanking(m) && m.sieger !== null && m.spieltag <= spieltag);
    const scheduledMatchesAtDay = PADEL_DATA.matches.filter(m => countsForRanking(m) && m.spieltag === spieltag);
    const playedMatchesAtDay = scheduledMatchesAtDay.filter(m => m.sieger !== null);
    const ranked = getRankedPlayers(matchesUntilDay);
    const groups = new Map();
    ranked.forEach(player => {
      if (!groups.has(player.rank)) groups.set(player.rank, []);
      groups.get(player.rank).push(player.name);
    });
    ranked.forEach(player => {
      const isInMatch = match => match.team1.spieler.includes(player.name) || match.team2.spieler.includes(player.name);
      const tiedNames = groups.get(player.rank);
      placementsByPlayer.get(player.name).push(player.rank);
      tiedNamesByPlayer.get(player.name).push(tiedNames.filter(name => name !== player.name));
      statsByPlayer.get(player.name).push(player.stats);
      playedByPlayer.get(player.name).push(playedMatchesAtDay.some(isInMatch));
      byeByPlayer.get(player.name).push(!scheduledMatchesAtDay.some(isInMatch));
    });
  });

  // Gleichstände vom nächsten Verlauf aus auffächern, damit beim Auflösen
  // keine Kreuzungen allein durch die ursprüngliche Spielerreihenfolge entstehen.
  for (let dayIndex = matchDays.length - 1; dayIndex >= 0; dayIndex--) {
    const groups = new Map();
    PADEL_DATA.players.forEach(({ name }) => {
      const rank = placementsByPlayer.get(name)[dayIndex];
      if (!groups.has(rank)) groups.set(rank, []);
      groups.get(rank).push(name);
    });
    groups.forEach((names, rank) => {
      names.sort((a, b) => {
        if (dayIndex + 1 < matchDays.length) {
          const nextDifference = displayPlacementsByPlayer.get(a)[dayIndex + 1]
            - displayPlacementsByPlayer.get(b)[dayIndex + 1];
          if (nextDifference) return nextDifference;
        }
        // Endet der Verlauf im Gleichstand, die eingehende Reihenfolge behalten.
        for (let previous = dayIndex - 1; previous >= 0; previous--) {
          const difference = placementsByPlayer.get(a)[previous] - placementsByPlayer.get(b)[previous];
          if (difference) return difference;
        }
        return 0;
      });
      names.forEach((name, index) => {
        displayPlacementsByPlayer.get(name)[dayIndex] = getPlacementDisplayRank(rank, index, names.length);
      });
    });
  }

  return { matchDays, placementsByPlayer, displayPlacementsByPlayer, tiedNamesByPlayer, playedByPlayer, byeByPlayer, statsByPlayer };
}

// Nur die Zeichenposition auffächern; Rang und Tooltip bleiben sportliche Ganzzahlen.
function getPlacementDisplayRank(rank, groupIndex, groupSize) {
  if (groupSize < 2) return rank;
  return rank + (groupIndex / (groupSize - 1) - 0.5) * 0.36;
}

function getPlacementTooltipRank(dataset, pointIndex) {
  const rank = dataset.actualRanksByPoint[pointIndex];
  const others = dataset.tiedNamesByPoint[pointIndex] || [];
  return others.length ? `Geteilter ${rank}. Platz mit ${others.join(', ')}` : `Platz: ${rank}`;
}

function getPlacementLabelPositions(entries, top, bottom) {
  const labels = entries.map(entry => ({ ...entry, labelY: entry.point.y })).sort((a, b) => a.point.y - b.point.y);
  const gap = labels.length > 1 ? Math.min(14, (bottom - top) / (labels.length - 1)) : 0;
  labels.forEach((entry, index) => {
    entry.labelY = Math.max(entry.point.y, index ? labels[index - 1].labelY + gap : top);
  });
  for (let index = labels.length - 1; index >= 0; index--) {
    labels[index].labelY = Math.min(labels[index].labelY, index === labels.length - 1 ? bottom : labels[index + 1].labelY - gap);
  }
  return labels;
}

const placementLabelPlugin = {
  id: 'placementLabelPlugin',
  afterDatasetsDraw(chartInstance) {
    const { ctx, chartArea } = chartInstance;
    ctx.save();
    ctx.textBaseline = 'middle';

    chartInstance.$placementLabelBoxes = [];
    const entries = chartInstance.data.datasets.flatMap((dataset, datasetIndex) => {
      const meta = chartInstance.getDatasetMeta(datasetIndex);
      if (meta.hidden || !meta.data.length) return [];
      const point = meta.data[meta.data.length - 1];
      return point && !point.skip ? [{ dataset, point }] : [];
    });
    const labels = getPlacementLabelPositions(entries, chartArea.top + 7, chartArea.bottom - 7);
    labels.forEach(({ dataset, point, labelY }) => {
      const x = Math.min(point.x + 12, chartArea.right + 12);
      if (Math.abs(labelY - point.y) > 1) {
        ctx.beginPath();
        ctx.strokeStyle = getThemeValue('--border');
        ctx.lineWidth = 1;
        ctx.moveTo(point.x + 2, point.y);
        ctx.lineTo(x - 3, labelY);
        ctx.stroke();
      }
      ctx.font = `${getPlacementLabelWeight(dataset.label)} 11px ${getThemeValue('--font-body')}`;
      ctx.fillStyle = getPlacementChartColor(dataset.baseColor || dataset.borderColor, dataset.label);
      ctx.fillText(dataset.label, x, labelY);
      chartInstance.$placementLabelBoxes.push({
        playerName: dataset.label,
        left: x,
        right: x + ctx.measureText(dataset.label).width,
        top: labelY - 7,
        bottom: labelY + 7
      });
    });

    ctx.restore();
  },
  afterEvent(chartInstance, args) {
    const { event } = args;
    if (event.type === 'mouseout') {
      setHoveredPlacementChartPlayer(null);
      return;
    }
    if (event.type !== 'mousemove') return;

    const label = (chartInstance.$placementLabelBoxes || []).find(box =>
      event.x >= box.left && event.x <= box.right && event.y >= box.top && event.y <= box.bottom
    );
    setHoveredPlacementChartPlayer(label?.playerName || null);
  }
};

const eloFinalStraightSegmentPlugin = {
  id: 'eloFinalStraightSegmentPlugin',
  beforeDatasetsDraw(chartInstance) {
    chartInstance.data.datasets.forEach((dataset, datasetIndex) => {
      const finalIndex = dataset.finalPointIndex;
      if (!Number.isInteger(finalIndex) || finalIndex < 1 || dataset.data[finalIndex] === null) return;

      const points = chartInstance.getDatasetMeta(datasetIndex).data;
      const finalPoint = points[finalIndex];
      if (!finalPoint || finalPoint.skip) return;

      let previousIndex = finalIndex - 1;
      while (previousIndex >= 0 && (!points[previousIndex] || points[previousIndex].skip)) {
        previousIndex -= 1;
      }
      if (previousIndex < 0) return;

      const previousPoint = points[previousIndex];
      previousPoint.cp2x = previousPoint.x;
      previousPoint.cp2y = previousPoint.y;
      finalPoint.cp1x = finalPoint.x;
      finalPoint.cp1y = finalPoint.y;
    });
  }
};

function getStatisticsEloChartBounds(datasets = []) {
  const values = datasets
    .flatMap(dataset => dataset.data || [])
    .filter(value => value !== null && value !== undefined && Number.isFinite(Number(value)))
    .map(Number);
  if (!values.length) return { min: 0, max: 100 };

  return {
    min: Math.max(0, Math.floor((Math.min(...values) - 50) / 50) * 50),
    max: Math.ceil((Math.max(...values) + 50) / 50) * 50
  };
}

function initChart() {
  if (!window.Chart) {
    void ensureChartLibrary().then(() => {
      if (document.getElementById('verlauf')?.classList.contains('active')) {
        if (statisticsLoadError.startsWith('Die Diagramme')) statisticsLoadError = '';
        renderStatisticsModeState();
        initChart();
      }
    }).catch(error => {
      statisticsLoadError = 'Die Diagramme konnten nicht geladen werden. Öffne die Statistik erneut, um es noch einmal zu versuchen.';
      renderStatisticsModeState();
      console.error(error);
    });
    return;
  }
  if (chart) {
    if (!isAllTimeStatistics()) initPlacementChart();
    return;
  }
  const data = getStatisticsData();
  const players = data.players;
  const activePlayers = getStatisticsPlayerFilter();
  const chartEvents = getChartEvents(data);
  const finalPointIndex = chartEvents.findIndex(event => event.isFinal);

  const datasets = players.map((p, i) => {
    const series = getPlayerSeries(p, chartEvents);
    const color = getEloChartColor(getChartBaseColor(p, i), p.name);
    return {
      label: p.name,
      playerId: p.id,
      data: series.eloValues,
      deltas: series.deltas,
      deltaLabels: series.deltaLabels,
      gameLabels: series.gameLabels,
      eventTitles: series.eventTitles,
      matchContexts: series.matchContexts,
      oldElos: series.oldElos,
      interveningEvents: series.interveningEvents,
      finalPointIndex,
      borderColor: color,
      backgroundColor: 'transparent',
      pointBackgroundColor: color,
      pointBorderColor: color,
      pointHoverBackgroundColor: color,
      pointHoverBorderColor: color,
      borderWidth: getEloChartLineWidth(p.name),
      ...getEloChartPointSizes(p.name, series.eloValues),
      order: getEloChartOrder(p.name),
      tension: 0.3,
      spanGaps: true,
      hidden: !activePlayers.has(p.id)
    };
  });
  const eloBounds = getStatisticsEloChartBounds(datasets);

  const ctx = document.getElementById('eloChart').getContext('2d');
  chart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: chartEvents.map(event => new Date(event.date).toLocaleDateString('de-DE', {
        day: '2-digit',
        month: '2-digit',
        ...(isAllTimeStatistics() ? { year: '2-digit' } : {})
      })),
      datasets
    },
    plugins: [eloFinalStraightSegmentPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'nearest', intersect: true },
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: false,
          external: externalEloTooltip
        }
      },
      scales: {
        x: { grid: { color: getThemeValue('--border') }, ticks: { color: getThemeValue('--muted'), font: { family: getThemeValue('--font-body'), size: 12 } } },
        y: {
          min: eloBounds.min, max: eloBounds.max,
          grid: { color: getThemeValue('--border') },
          ticks: { color: getThemeValue('--muted'), font: { family: getThemeValue('--font-body'), size: 12 } }
        }
      }
    }
  });
  chart.$players = players;
  if (!isAllTimeStatistics()) initPlacementChart();
  renderFilter();
}

function getPlacementSegmentColor(context, playedFlags, color) {
  const fromPlayed = playedFlags[context.p0DataIndex];
  const toPlayed = playedFlags[context.p1DataIndex];

  if (fromPlayed && toPlayed) return color;
  const fadedColor = fadeChartColor(color);
  if (!fromPlayed && !toPlayed) return fadedColor;

  const xScale = context.chart.scales.x;
  const x0 = xScale.getPixelForValue(context.p0DataIndex);
  const x1 = xScale.getPixelForValue(context.p1DataIndex);
  const gradient = context.chart.ctx.createLinearGradient(x0, 0, x1, 0);

  gradient.addColorStop(0, fromPlayed ? color : fadedColor);
  gradient.addColorStop(1, toPlayed ? color : fadedColor);

  return gradient;
}

function initPlacementChart() {
  if (placementChart) return;
  hoveredPlacementChartPlayerName = null;
  const { matchDays, placementsByPlayer, displayPlacementsByPlayer, tiedNamesByPlayer, playedByPlayer, byeByPlayer, statsByPlayer } = getPlacementSeries();
  const maxPlace = PADEL_DATA.players.length;
  const datasets = PADEL_DATA.players.map((p, i) => {
    const playedFlags = playedByPlayer.get(p.name);
    const byeFlags = byeByPlayer.get(p.name);
    const baseColor = getChartBaseColor(p, i);
    const color = getPlacementChartColor(baseColor, p.name);
    return {
      label: p.name,
      data: displayPlacementsByPlayer.get(p.name),
      actualRanksByPoint: placementsByPlayer.get(p.name),
      tiedNamesByPoint: tiedNamesByPlayer.get(p.name),
      playedFlags,
      byeFlags,
      statsByPoint: statsByPlayer.get(p.name),
      baseColor,
      borderColor: color,
      backgroundColor: 'transparent',
      pointBackgroundColor: playedFlags.map(hasMatch => hasMatch ? color : 'transparent'),
      pointBorderColor: playedFlags.map((hasMatch, pointIndex) => hasMatch || byeFlags[pointIndex] ? color : 'transparent'),
      borderWidth: getPlacementChartLineWidth(p.name),
      pointStyle: 'circle',
      pointRadius: playedFlags.map((hasMatch, pointIndex) =>
        getPlacementChartPointRadius(p.name, hasMatch, byeFlags[pointIndex])
      ),
      pointBorderWidth: playedFlags.map((hasMatch, pointIndex) => hasMatch || byeFlags[pointIndex] ? 1 : 0),
      pointHitRadius: playedFlags.map(hasMatch => hasMatch ? 8 : 0),
      pointHoverRadius: playedFlags.map(hasMatch => hasMatch ? 5 : 0),
      tension: 0,
      order: getPlacementChartOrder(p.name),
      segment: {
        borderColor: ctx => getPlacementSegmentColor(ctx, playedFlags, color)
      }
    };
  });

  const ctx = document.getElementById('placementChart').getContext('2d');
  placementChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: matchDays.map(day => `ST ${day}`),
      datasets
    },
    plugins: [placementLabelPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { right: 90 } },
      interaction: { mode: 'point', intersect: true },
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: false,
          mode: 'point',
          intersect: true,
          filter: item => item.dataset.playedFlags?.[item.dataIndex],
          external: externalPlacementTooltip
        }
      },
      scales: {
        x: {
          title: { display: true, text: 'Spieltag', color: getThemeValue('--dim'), font: { family: getThemeValue('--font-body'), size: 14, weight: '600' } },
          grid: { color: getThemeValue('--border') },
          ticks: { color: getThemeValue('--muted'), font: { family: getThemeValue('--font-body'), size: 12 } }
        },
        y: {
          reverse: true,
          min: 0.5,
          max: maxPlace + 0.5,
          title: { display: true, text: 'Platz', color: getThemeValue('--dim'), font: { family: getThemeValue('--font-body'), size: 14, weight: '600' } },
          grid: { color: getThemeValue('--border') },
          ticks: {
            stepSize: 1,
            color: getThemeValue('--muted'),
            font: { family: getThemeValue('--font-body'), size: 12 },
            callback: value => Number.isInteger(value) ? value : ''
          }
        }
      }
    }
  });
}


function getPlayerCompany(player) {
  return (window.PADEL_PLAYERS || []).find(item => item.id === player?.id)?.firma || player?.firma || null;
}

function getStatisticsCompanyPlayers(company) {
  return getStatisticsPlayers().filter(player => getPlayerCompany(player) === company);
}

function renderCompanyFilter() {
  const activePlayers = getStatisticsPlayerFilter();
  document.getElementById('filter-company-row').innerHTML = COMPANIES_WITH_LOGO.map(company => {
    const companyPlayers = getStatisticsCompanyPlayers(company);
    if (!companyPlayers.length) return '';
    const on = companyPlayers.every(player => activePlayers.has(player.id));
    return `<button
      class="fb-toggle fb-company fb-company-${company} ${on ? 'on' : ''}"
      data-company-toggle="${company}"
      aria-pressed="${on}"
    >${company}</button>`;
  }).join('');
}

function renderFilter() {
  renderCompanyFilter();
  const activePlayers = getStatisticsPlayerFilter();
  document.getElementById('filter-row').innerHTML = getStatisticsPlayers().map((p,i) => {
    const on = activePlayers.has(p.id);
    const color = getChartBaseColor(p, i);
    const selectedIcon = isSelectedPlayer(p.name)
      ? `<span class="fb-selected-icon" title="Ausgewählter Spieler" aria-label="Ausgewählter Spieler">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="8.5"></circle>
          <circle class="fb-selected-icon-dot" cx="12" cy="12" r="3"></circle>
        </svg>
      </span>`
      : '';
    return `<button
      class="fb ${on?'on':''}"
      style="${on ? `--player-color:${color};` : ''}"
      data-player-toggle-id="${p.id}"
      data-player-toggle-index="${i}"
      data-player-toggle-name="${escapeHtml(p.name)}"
    >${p.name}${selectedIcon}</button>`;
  }).join('');
}

function toggleP(id, i, btn) {
  if (!chart) return;
  const ds = chart.data.datasets[i];
  const activePlayers = getStatisticsPlayerFilter();
  const player = getStatisticsPlayers()[i];
  const color = getChartBaseColor(player, i);
  if (activePlayers.has(player.id)) { activePlayers.delete(player.id); btn.classList.remove('on'); btn.style = ''; }
  else { activePlayers.add(player.id); btn.classList.add('on'); btn.style = `--player-color:${color};`; }
  ds.hidden = isEloChartDatasetHidden(player, activePlayers);
  chart.update();
  renderCompanyFilter();
}

function toggleAll(on) {
  if (!chart) return;
  const activePlayers = getStatisticsPlayerFilter();
  getStatisticsPlayers().forEach((p, i) => {
    if (on) activePlayers.add(p.id); else activePlayers.delete(p.id);
    chart.data.datasets[i].hidden = isEloChartDatasetHidden(p, activePlayers);
  });
  chart.update();
  renderFilter();
}

function toggleCompany(company) {
  if (!chart) return;
  const activePlayers = getStatisticsPlayerFilter();
  const companyPlayers = getStatisticsCompanyPlayers(company);
  const on = !companyPlayers.every(player => activePlayers.has(player.id));
  getStatisticsPlayers().forEach((player, i) => {
    if (getPlayerCompany(player) !== company) return;
    if (on) activePlayers.add(player.id); else activePlayers.delete(player.id);
    chart.data.datasets[i].hidden = isEloChartDatasetHidden(player, activePlayers);
  });
  chart.update();
  renderFilter();
}

// ── INIT ──────────────────────────────────────────────────────────
function finishInitialLoading() {
  const main = document.querySelector('main');
  const status = document.getElementById('page-load-status');
  main?.setAttribute('aria-busy', 'false');
  if (status) status.textContent = 'Inhalte geladen.';
}

async function initApp() {
  try {
    await loadActiveSeason();
    const requestedSection = window.PadelSeasonRouting.getRequestedSection();
    normalizeLegacySeasonUrl();
    window.PadelSeasonRouting.normalizeCurrentMatchUrl(selectedSeason.id, PADEL_DATA.matches);
    window.PadelSeasonRouting.normalizeCurrentLiveUrl(selectedSeason.id, PADEL_DATA.matches);
    if (!isDetailEmbed) window.PadelSeasonRouting.normalizeCurrentPlayerProfileUrl(selectedSeason.id, window.PADEL_PLAYERS || []);
    applySeasonMetadata();
    resetSeasonState();
    updateViewerPicker();
    appReady = true;
    invalidateSections();
    updateSectionLinks();
    const hasDetail = window.PadelSeasonRouting.getRequestedMatchId(PADEL_DATA.matches)
      || window.PadelSeasonRouting.getRequestedLiveRoute(PADEL_DATA.matches)
      || window.PadelSeasonRouting.getRequestedPlayerProfileId(window.PADEL_PLAYERS || []);
    const initialSection = document.getElementById(requestedSection)?.hidden
      ? (document.body.classList.contains('is-cup-season') ? 'partien' : 'rangliste') : requestedSection;
    nav(initialSection, null, { updateUrl: false });
    if (!hasDetail && !isDetailEmbed) {
      const url = window.PadelSeasonRouting.isAccountPath()
        ? new URL(window.location.href)
        : window.PadelSeasonRouting.getSectionUrl(selectedSeason.id, initialSection, { preserveSearch: true, preserveHash: true });
      window.PadelSeasonRouting.ensureDocumentBase(url);
      // Ein offener oder nach dem Neuladen wiederkehrender Konto-Eintrag behält seine Kennung.
      const { accountPage, mobileDialogPage } = window.history.state || {};
      window.history.replaceState({ ...(accountPage ? { accountPage, mobileDialogPage } : {}), leagueSection: initialSection }, '', url);
    }
  } catch (error) {
    document.querySelector('main').innerHTML = `<div class="hint">Die Saison-Daten konnten nicht geladen werden.</div>`;
    document.querySelector('main')?.setAttribute('aria-busy', 'false');
    console.error(error);
    if (isDetailEmbed) postToDetailEmbedParent({ type: 'padel:detail-closed' });
    return;
  }

  window.addEventListener('padel:training-data-changed', () => {
    void refreshPublicTrainingFeed();
  });
  window.addEventListener('padel:home-matchday-date-changed', () => {
    void refreshPublicTrainingFeed();
  });

  finishInitialLoading();
  if (window.location.hash) requestAnimationFrame(revealSearchTarget);
  void refreshHomePredictionLeaderboard();
  if (isDetailEmbed) initDetailEmbed();

  const url = new URL(window.location.href);
  const requestedStatistics = window.PadelSeasonRouting.getRequestedMatchId(PADEL_DATA.matches);
  const requestedLive = requestedStatistics ? null : window.PadelSeasonRouting.getRequestedLiveRoute(PADEL_DATA.matches);
  const requestedLiveMatch = requestedLive?.matchId || null;
  const requestedPlayerProfile = window.PadelSeasonRouting.getRequestedPlayerProfileId(window.PADEL_PLAYERS || []);
  let liveTickerInitialized = false;

  try {
    if (requestedStatistics) await window.PadelMatchStatistics?.open(requestedStatistics, { updateUrl: false, direct: true });
    if (requestedLiveMatch) {
      await window.PadelLiveTicker?.init();
      liveTickerInitialized = true;
      nav('partien', document.getElementById('partien-nav-button'), { updateUrl: false });
      const liveUrl = new URL(url);
      const baseUrl = window.PadelSeasonRouting.getSeasonUrl(selectedSeason.id, 'league', {
        preserveSearch: true,
        preserveHash: true
      });
      baseUrl.searchParams.delete('live');
      baseUrl.searchParams.delete('liveView');
      window.history.replaceState({ liveBase: true }, '', `${baseUrl.pathname}${baseUrl.search}${baseUrl.hash}`);
      window.history.pushState({ liveMatchId: requestedLiveMatch }, '', `${liveUrl.pathname}${liveUrl.search}${liveUrl.hash}`);
      await openLiveTicker(requestedLiveMatch, {
        updateUrl: false,
        view: requestedLive.view
      });
    }
    if (requestedPlayerProfile && !requestedStatistics && isDetailEmbed) {
      url.searchParams.delete('spielerprofil');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      await openPlayerProfile(requestedPlayerProfile, null, { forceModal: true });
    } else if (requestedPlayerProfile && !requestedStatistics) {
      // Direkt verlinkte Profile erhalten wie Partien die Liga als Rückweg.
      const baseUrl = window.PadelSeasonRouting.getPlayerProfileUrl(selectedSeason.id, null, {
        preserveSearch: true,
        preserveHash: true
      });
      window.history.replaceState({}, '', `${baseUrl.pathname}${baseUrl.search}${baseUrl.hash}`);
      playerProfileShownRoute = `profile-${++playerProfileRouteNumber}`;
      playerProfileRouteIds.set(playerProfileShownRoute, requestedPlayerProfile);
      window.history.pushState({
        playerProfile: requestedPlayerProfile,
        profileRoute: playerProfileShownRoute,
        detailBase: 0,
        detailDepth: 1
      }, '', `${url.pathname}${url.search}${url.hash}`);
      await openPlayerProfile(requestedPlayerProfile, null, { forceModal: true, fromHistory: true });
    }
  } catch (error) {
    console.error('Die verlinkte Detailansicht konnte nicht initialisiert werden:', error);
  }
  if (isDetailEmbed) postToDetailEmbedParent({ type: 'padel:detail-ready' });

  try {
    if (!liveTickerInitialized) {
      void window.PadelLiveTicker?.init()?.catch(error => {
        console.error('Der Liveticker konnte nicht initialisiert werden:', error);
      });
    }
    await window.PadelKonto?.init();
  } catch (error) {
    console.error('Das Konto konnte nicht initialisiert werden:', error);
  }

  await loadActiveSeasonForecasts();
  await window.PadelMatchStatistics?.refreshForecast?.();
}

// Eingebettet zeigt die Liga nur ihre Detailansichten wie Spielerprofil und Partie über der Tippseite an.
function postToDetailEmbedParent(message) {
  const targetOrigin = window.location.protocol === 'file:' ? '*' : window.location.origin;
  window.parent.postMessage(message, targetOrigin);
}

function reportDetailEmbedState() {
  const open = [...document.querySelectorAll('dialog')].some(dialog => dialog.open);
  postToDetailEmbedParent({ type: open ? 'padel:detail-opened' : 'padel:detail-closed' });
}

function initDetailEmbed() {
  window.addEventListener('message', event => {
    const validOrigin = window.location.protocol === 'file:'
      ? event.origin === 'null'
      : event.origin === window.location.origin;
    if (!validOrigin || event.source !== window.parent) return;
    if (event.data?.type === 'padel:detail-panel-availability') {
      window.PadelMatchStatistics?.setEmbeddedPanelAvailability?.(event.data.available);
      window.PadelLigaSetEmbeddedPlayerProfilePanelAvailability?.(event.data.available);
      return;
    }
    if (event.data?.type === 'padel:detail-sequence') {
      window.PadelMatchStatistics?.setSequence?.(event.data.sequence);
      return;
    }
    if (event.data?.type === 'padel:close-detail') {
      if (window.PadelMatchStatistics?.active) window.PadelMatchStatistics.restore();
      else if (document.getElementById('player-profile-dialog')?.open) closePlayerProfile({ immediate: true });
      reportDetailEmbedState();
      return;
    }
    if (event.data?.type !== 'padel:open-detail') return;
    const opening = event.data.playerId
      ? openPlayerProfile(event.data.playerId, null, {
          panelAvailable: event.data.panelAvailable,
          sharedDetail: Boolean(window.PadelMatchStatistics?.active && event.data.panelAvailable)
        })
      : window.PadelMatchStatistics?.open(event.data.matchId, {
          sequence: event.data.sequence,
          panelAvailable: event.data.panelAvailable
        });
    // Auch eine abgelehnte Detailansicht meldet ihren Zustand, damit die Tippseite nicht verdeckt bleibt.
    void Promise.resolve(opening).finally(reportDetailEmbedState);
  });
  window.addEventListener('padel:match-forecast-changed', () => postToDetailEmbedParent({ type: 'padel:match-forecast-changed' }));
  const observer = new MutationObserver(() => setTimeout(reportDetailEmbedState));
  document.querySelectorAll('dialog').forEach(dialog => {
    observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });
    dialog.addEventListener('close', reportDetailEmbedState);
  });
}

const mobileViewportQuery = window.matchMedia('(max-width: 768px)');
mobileViewportQuery.addEventListener?.('change', () => {
  if (!mobileViewportQuery.matches) {
    document.querySelectorAll('.played-match-list')
      .forEach(matchList => matchList.classList.remove('played-details-visible'));
  }
  invalidateSections(['rangliste']);
  if (renderedSections.has('verlauf') && isAllTimeStatistics()) renderAllTimeRanking();
  renderActiveSection();
  // Den Menü-Bereich gibt es nur mobil; breite Ansichten zeigen stattdessen die Startseite.
  if (!mobileViewportQuery.matches && document.getElementById('menu')?.classList.contains('active')) {
    nav(document.body.classList.contains('is-cup-season') ? 'partien' : 'start', null, { replaceHistory: true });
  }
});

document.querySelectorAll('.played-match-list').forEach(matchList => {
  matchList.addEventListener('click', event => {
    if (!mobileViewportQuery.matches) return;
    if (!event.target.closest('.match-card:has(.match-result-detail, [data-match-result])')) return;
    if (event.target.closest('button, a, input, select, textarea')) return;
    matchList.classList.toggle('played-details-visible');
  });
});

// Mobil per horizontalem Wischen zwischen den Bereichen der unteren Leiste einschließlich Menü wechseln.
function getSwipeableSections() {
  return [...document.querySelectorAll('nav.site-nav > a[data-section]')]
    .filter(link => !link.hidden && link.getClientRects().length)
    .map(link => link.dataset.section);
}

// Infos und Rechner liegen im Menü: Zurück-Button und Wischen nach rechts führen wie die Zurück-Geste dorthin zurück.
function swipeBackToMenu(sectionId) {
  if (!sectionId || !document.querySelector(`#menu a[data-section="${sectionId}"]`)) return false;
  if (window.history.state?.menuReturn) window.history.back();
  else nav('menu', null, { replaceHistory: true });
  window.PadelSwipeGesture?.animateIn(document.getElementById('menu'), -1);
  return true;
}

window.PadelSwipeGesture?.attach(document.querySelector('main'), {
  enabled: () => mobileViewportQuery.matches,
  onSwipe: (step, { fromEdge } = {}) => {
    const activeId = document.querySelector('main > .section.active')?.id;
    if (step < 0 && swipeBackToMenu(activeId)) return;
    if (fromEdge) return;
    const sections = getSwipeableSections();
    const currentIndex = sections.indexOf(activeId);
    const targetId = currentIndex === -1 ? null : sections[currentIndex + step];
    if (!targetId) return;
    nav(targetId);
    window.PadelSwipeGesture.animateIn(document.getElementById(targetId), step);
  }
});

window.addEventListener('popstate', syncPlayerProfileWithHistory);
window.addEventListener('popstate', syncSectionWithHistory);

const playerProfileDialog = document.getElementById('player-profile-dialog');
playerProfileDialog?.addEventListener('cancel', event => {
  event.preventDefault();
  closePlayerProfile();
});
playerProfileDialog?.querySelector('.player-profile-shell')?.addEventListener('scroll', updatePlayerProfileHeroCondensed, { passive: true });

// Profilbilder im Spielerprofil und im Konto fahren beim Anklicken aus ihrer Position auf höchstens 600 × 600 Pixel auf.
const playerProfileAvatarButton = document.getElementById('player-profile-avatar-button');
const playerProfileImageZoom = document.getElementById('player-profile-image-zoom');
const playerProfileImageZoomImage = document.getElementById('player-profile-image-zoom-image');
let playerProfileImageZoomClosing = false;
let playerProfileImageZoomOrigin = null;

function getPlayerProfileImageZoomOffset() {
  if (!playerProfileImageZoomOrigin?.isConnected) return null;
  const from = playerProfileImageZoomOrigin.getBoundingClientRect();
  const to = playerProfileImageZoomImage.getBoundingClientRect();
  if (!from.width || !to.width) return null;
  const scale = from.width / to.width;
  // Der Eckenradius wird vor der Skalierung angewendet und deshalb auf die große Bildgröße umgerechnet.
  const originRadius = parseFloat(getComputedStyle(playerProfileImageZoomOrigin).borderTopLeftRadius) || 0;
  return {
    transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${scale})`,
    borderRadius: `${Math.min(originRadius / scale, to.width / 2)}px`
  };
}

function shouldAnimatePlayerProfileImageZoom() {
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function openPlayerProfileImageZoom(origin) {
  const source = origin?.querySelector('img');
  if (!source?.src || source.hidden || !playerProfileImageZoom || playerProfileImageZoom.open) return;
  playerProfileImageZoomOrigin = origin;
  playerProfileImageZoomImage.src = source.src;
  playerProfileImageZoomImage.alt = source.alt || 'Profilbild';
  playerProfileImageZoomClosing = false;
  playerProfileImageZoom.showModal();
  const offset = getPlayerProfileImageZoomOffset();
  if (!offset || !shouldAnimatePlayerProfileImageZoom()) return;
  const finalRadius = getComputedStyle(playerProfileImageZoomImage).borderRadius;
  playerProfileImageZoomImage.animate(
    [offset, { transform: 'none', borderRadius: finalRadius }],
    { duration: 260, easing: 'cubic-bezier(.2, .8, .2, 1)' }
  );
  playerProfileImageZoom.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, pseudoElement: '::backdrop' });
}

function closePlayerProfileImageZoom() {
  if (!playerProfileImageZoom?.open || playerProfileImageZoomClosing) return;
  const offset = getPlayerProfileImageZoomOffset();
  if (!offset || !shouldAnimatePlayerProfileImageZoom()) {
    playerProfileImageZoom.close();
    return;
  }
  playerProfileImageZoomClosing = true;
  const finalRadius = getComputedStyle(playerProfileImageZoomImage).borderRadius;
  playerProfileImageZoom.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, pseudoElement: '::backdrop', fill: 'forwards' });
  playerProfileImageZoomImage.animate(
    [{ transform: 'none', borderRadius: finalRadius }, offset],
    { duration: 220, easing: 'cubic-bezier(.4, 0, .6, 1)', fill: 'forwards' }
  );
  // Ein Zeitgeber statt des Animationsendes schließt auch dann, wenn der Browser Animationen pausiert.
  setTimeout(() => {
    playerProfileImageZoomClosing = false;
    playerProfileImageZoom.close();
    playerProfileImageZoomImage.getAnimations().forEach(animation => animation.cancel());
    playerProfileImageZoom.getAnimations({ subtree: true }).forEach(animation => animation.cancel());
  }, 220);
}

playerProfileAvatarButton?.addEventListener('click', () => openPlayerProfileImageZoom(playerProfileAvatarButton));
document.addEventListener('click', event => {
  const accountPreview = event.target.closest?.('button[data-account-profile-image-zoom]');
  if (accountPreview) openPlayerProfileImageZoom(accountPreview);
});
playerProfileImageZoom?.addEventListener('click', closePlayerProfileImageZoom);
playerProfileImageZoom?.addEventListener('cancel', event => {
  event.preventDefault();
  closePlayerProfileImageZoom();
});
playerProfileImageZoom?.addEventListener('close', () => {
  const origin = playerProfileImageZoomOrigin;
  playerProfileImageZoomOrigin = null;
  if (origin?.isConnected && origin.closest('dialog')?.open) origin.focus({ preventScroll: true });
});

window.addEventListener('padel:branding-change', refreshThemeDependentCharts);

let playerProfileResizeFrame = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(playerProfileResizeFrame);
  playerProfileResizeFrame = requestAnimationFrame(reconcilePlayerProfilePresentation);
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || playerProfilePresentation !== 'panel' || !playerProfileDialog?.open) return;
  if (document.querySelector('dialog:modal')) return;
  event.preventDefault();
  closePlayerProfile();
});

const detailViewDialog = document.getElementById('detail-view-dialog');
detailViewDialog?.addEventListener('cancel', event => {
  event.preventDefault();
  closeLiveTicker();
});

applyNoticeVisibility();
initApp();
