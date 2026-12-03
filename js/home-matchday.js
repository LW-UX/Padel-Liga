(function () {
  const TIME_ZONE = 'Europe/Berlin';
  const POSTER_MINUTES_AFTER_START = 45;
  const dayFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const timeFormatter = new Intl.DateTimeFormat('de-DE', {
    timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit'
  });
  let currentData = null;
  let dayTimer = null;
  let publicSeason = null;
  let visibleMatches = new Set();

  function escapeHtml(value) {
    return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
  }

  function dateKey(date) {
    const parts = Object.fromEntries(dayFormatter.formatToParts(date).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function getPosterMatches(matches, now) {
    const today = dateKey(now);
    return matches.flatMap(match => {
      if (match.type !== 'season' || !match.matchAt || match.cancelledAt || match.sieger != null
        || match.team1.playerIds.length !== 2 || match.team2.playerIds.length !== 2) return [];
      const start = new Date(match.matchAt);
      const expiresAt = start.getTime() + POSTER_MINUTES_AFTER_START * 60_000;
      return expiresAt > now.getTime() && dateKey(start) === today ? [{ match, start, expiresAt }] : [];
    }).sort((left, right) => left.start - right.start);
  }

  function renderPosterPlayer(player) {
    const images = window.PadelPlayerImages;
    const emoji = ['👨', '👩'].includes(player.profileEmoji) ? player.profileEmoji : '👤';
    const name = escapeHtml(player.name);
    return `<li class="home-match-poster-player">
      <button type="button" class="player-profile-link home-match-poster-profile" data-player-profile-id="${escapeHtml(player.id)}" aria-label="Profil von ${name} öffnen">
        <span class="home-match-poster-portrait" aria-hidden="true">
          <img ${images.attributes(player.id)} alt="" decoding="async">
          <span${images.fallbackAttribute(player.id)}>${emoji}</span>
        </span>
        <span class="home-match-poster-name">${name}</span>
      </button>
    </li>`;
  }

  function renderPoster({ match, start, expiresAt }, players, data) {
    const label = escapeHtml(publicSeason.getMatchLabel(match));
    const court = window.PadelMatchCourt.fullLabel(match);
    const userId = data?.session?.user?.id;
    const playerId = userId && data.profile?.id === userId ? data.profile.player_id : null;
    const isParticipant = playerId && [match.team1, match.team2].some(team => team.playerIds.includes(playerId));
    const action = isParticipant
      ? '<button class="secondary-button" type="button" data-home-matchday-open>Zu meiner Partie</button>'
      : publicSeason.renderAction(match);
    let hallCode = '';
    if (/^H[1-4]$/.test(window.PadelMatchCourt.shortLabel(match))) {
      hallCode = userId
        ? `<div class="hall-code" data-hall-code-surface="home-poster" data-hall-code-match="${escapeHtml(match.id)}" data-hall-code-court="${escapeHtml(court)}" data-hall-code-until="${expiresAt}" role="status" aria-live="polite" hidden></div>`
        : '<div class="hall-code">Code: <button type="button" class="text-link hall-code-login" data-auth-open>Login</button></div>';
    }
    const team = playerIds => `<ul class="home-match-poster-team" role="list">${playerIds.map(id => renderPosterPlayer(players.get(id))).join('')}</ul>`;
    return `<article class="home-match-poster" aria-label="${label}">
      <div class="home-match-poster-matchup">
        ${team(match.team1.playerIds)}
        <span class="home-match-poster-vs" aria-hidden="true">VS</span><span class="sr-only">gegen</span>
        ${team(match.team2.playerIds)}
      </div>
      <footer class="home-match-poster-footer">
        <div class="home-match-poster-meta"><time datetime="${start.toISOString()}">${timeFormatter.format(start)} Uhr</time><span>${label}</span>${court ? `<span>${escapeHtml(court)}</span>` : ''}</div>
        ${hallCode}
        ${action}
      </footer>
    </article>`;
  }

  function setPublicSeason(season) {
    if (publicSeason?.matches === season?.matches && publicSeason?.players === season?.players) return;
    publicSeason = season;
    render(currentData);
  }

  function scheduleDayRefresh(now, nextPosterExpiry) {
    if (!publicSeason?.matches.length) return;
    const today = dateKey(now);
    const time = now.getTime();
    const delay = Math.min(60_000 - time % 60_000, nextPosterExpiry - time);
    dayTimer = window.setTimeout(() => {
      const currentTime = new Date();
      if (currentTime.getTime() >= nextPosterExpiry || dateKey(currentTime) !== today) {
        render(currentData, currentTime);
      } else {
        scheduleDayRefresh(currentTime, nextPosterExpiry);
      }
    }, delay);
  }

  function refreshHallCodes() {
    void currentData?.onHallCodesRendered?.();
  }

  function render(data, now = new Date()) {
    currentData = data;
    const target = document.getElementById('home-match-posters');
    if (!target) return;
    window.clearTimeout(dayTimer);
    const matches = getPosterMatches(publicSeason?.matches || [], now);
    const players = new Map(matches.length ? publicSeason.players.map(player => [player.id, player]) : []);
    target.hidden = !matches.length;
    target.querySelector('[data-home-match-posters]').innerHTML = matches.map(item => renderPoster(item, players, data)).join('');
    const matchIds = new Set(matches.map(item => item.match.id));
    if (matchIds.size !== visibleMatches.size || [...matchIds].some(id => !visibleMatches.has(id))) {
      visibleMatches = matchIds;
      window.dispatchEvent(new Event('padel:home-matchday-changed'));
    }
    refreshHallCodes();
    scheduleDayRefresh(now, matches[0]?.expiresAt ?? Number.POSITIVE_INFINITY);
  }

  document.addEventListener('click', event => {
    if (event.target.closest('[data-home-matchday-open]')) window.PadelKonto?.openDialog();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) render(currentData);
  });
  document.addEventListener('error', event => {
    const image = event.target;
    if (!image.matches?.('.home-match-poster-portrait > img')) return;
    image.hidden = true;
    image.nextElementSibling.hidden = false;
  }, true);
  window.PadelHomeMatchday = {
    render, setPublicSeason, refreshHallCodes,
    showsMatch: id => visibleMatches.has(id)
  };
})();
