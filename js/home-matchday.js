(function () {
  const TIME_ZONE = 'Europe/Berlin';
  const POSTER_MINUTES_AFTER_START = 75;
  const dayFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const timeFormatter = new Intl.DateTimeFormat('de-DE', {
    timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit'
  });
  let currentData = null;
  let dayTimer = null;
  let publicSeason = null;
  let visiblePosters = new Set();
  let renderedDay = dateKey(new Date());

  function escapeHtml(value) {
    return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
  }

  function dateKey(date) {
    const parts = Object.fromEntries(dayFormatter.formatToParts(date).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function getPosters(season, now) {
    if (!season) return [];
    const today = dateKey(now);
    const time = now.getTime();
    const matches = season.matches
      .filter(match => match.type === 'season' && match.matchAt && !match.cancelledAt && match.sieger == null
        && match.team1.playerIds.length === 2 && match.team2.playerIds.length === 2)
      .map(match => ({ item: match, key: `match:${match.id}`, start: new Date(match.matchAt) }));
    const trainings = (season.trainings || [])
      .filter(training => training.sessionId && training.participants.length === 4)
      .map(training => ({ item: training, key: `training:${training.sessionId}`, training: true,
        start: new Date(season.getTrainingTimestamp(training)) }));
    return [...matches, ...trainings].flatMap(poster => {
      const { start } = poster;
      const expiresAt = start.getTime() + POSTER_MINUTES_AFTER_START * 60_000;
      if (!(expiresAt > time) || dateKey(start) !== today) return [];
      return [{ ...poster, expiresAt }];
    }).sort((left, right) => left.start - right.start);
  }

  function renderPosterPlayer(player) {
    const images = window.PadelPlayerImages;
    const emoji = ['👨', '👩'].includes(player.profileEmoji) ? player.profileEmoji : '👤';
    const name = escapeHtml(player.name);
    const portrait = `<span class="home-match-poster-portrait" aria-hidden="true">
      ${player.id ? `<img ${images.attributes(player.id)} alt="" decoding="async">` : ''}
      <span${player.id ? images.fallbackAttribute(player.id) : ''}>${emoji}</span>
    </span>`;
    const content = `${portrait}<span class="home-match-poster-name">${name}</span>`;
    return `<li class="home-match-poster-player">${player.id
      ? `<button type="button" class="player-profile-link home-match-poster-profile" data-player-profile-id="${escapeHtml(player.id)}" aria-label="Profil von ${name} öffnen">${content}</button>`
      : content}</li>`;
  }

  function renderPoster({ item, start, training, expiresAt }, players, data) {
    const label = training ? 'Training' : escapeHtml(publicSeason.getMatchLabel(item));
    const court = window.PadelMatchCourt.fullLabel(item);
    const userId = data?.session?.user?.id;
    const profile = userId && data.profile?.id === userId ? data.profile : null;
    const playerId = profile?.player_id;
    const isParticipant = playerId && (training
      ? item.participants.some(person => !person.isGuest && person.id === playerId)
      : [item.team1, item.team2].some(team => team.playerIds.includes(playerId)));
    const action = training ? '' : isParticipant
      ? '<button class="secondary-button" type="button" data-home-matchday-open>Zu meiner Partie</button>'
      : publicSeason.renderAction(item);
    let hallCode = '';
    if (/^H[1-4]$/.test(window.PadelMatchCourt.shortLabel(item))) {
      if (!userId) {
        hallCode = '<div class="hall-code">Code: <button type="button" class="text-link hall-code-login" data-auth-open>Login</button></div>';
      } else if (!training || profile?.app_role === 'admin' || (profile?.app_role === 'player' && isParticipant)) {
        const subject = training ? `data-hall-code-training="${escapeHtml(item.sessionId)}"` : `data-hall-code-match="${escapeHtml(item.id)}"`;
        hallCode = `<div class="hall-code" data-hall-code-surface="home-poster" ${subject} data-hall-code-court="${escapeHtml(court)}" data-hall-code-until="${expiresAt}" role="status" aria-live="polite" hidden></div>`;
      }
    }
    const team = playerIds => `<ul class="home-match-poster-team" role="list">${playerIds.map(id => renderPosterPlayer(players.get(id))).join('')}</ul>`;
    const participants = training
      ? `<ul class="home-match-poster-training" role="list">${item.participants.map(person => renderPosterPlayer({
        id: person.isGuest ? null : person.id,
        name: person.displayName,
        profileEmoji: person.isGuest ? null : players.get(person.id)?.profileEmoji
      })).join('')}</ul>`
      : `<div class="home-match-poster-matchup">
          ${team(item.team1.playerIds)}
          <span class="home-match-poster-vs" aria-hidden="true">VS</span><span class="sr-only">gegen</span>
          ${team(item.team2.playerIds)}
        </div>`;
    return `<article class="home-match-poster" aria-label="${label}">
      ${participants}
      <footer class="home-match-poster-footer">
        <div class="home-match-poster-meta">
          <time datetime="${start.toISOString()}">${timeFormatter.format(start)} Uhr</time>
          <span>${label}</span>
          ${court ? `<span>${escapeHtml(court)}</span>` : ''}
          ${hallCode}
        </div>
        ${action}
      </footer>
    </article>`;
  }

  function setPublicSeason(season) {
    if (publicSeason?.matches === season?.matches && publicSeason?.players === season?.players
      && publicSeason?.trainings === season?.trainings) return;
    publicSeason = season;
    render(currentData);
  }

  function scheduleDayRefresh(now, nextExpiry) {
    if (!publicSeason) return;
    const today = dateKey(now);
    const time = now.getTime();
    const delay = Math.min(60_000 - time % 60_000, nextExpiry - time);
    dayTimer = window.setTimeout(() => {
      const currentTime = new Date();
      if (currentTime.getTime() >= nextExpiry || dateKey(currentTime) !== today) {
        render(currentData, currentTime);
      } else {
        scheduleDayRefresh(currentTime, nextExpiry);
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
    const today = dateKey(now);
    const dayChanged = publicSeason && renderedDay !== today;
    if (publicSeason) renderedDay = today;
    const posters = getPosters(publicSeason, now);
    const players = new Map(posters.length ? publicSeason.players.map(player => [player.id, player]) : []);
    target.hidden = !posters.length;
    target.querySelector('[data-home-match-posters]').innerHTML = posters.map(item => renderPoster(item, players, data)).join('');
    const keys = new Set(posters.map(poster => poster.key));
    if (keys.size !== visiblePosters.size || [...keys].some(key => !visiblePosters.has(key))) {
      visiblePosters = keys;
      window.dispatchEvent(new Event('padel:home-matchday-changed'));
    }
    if (dayChanged) window.dispatchEvent(new Event('padel:home-matchday-date-changed'));
    refreshHallCodes();
    scheduleDayRefresh(now, posters[0]?.expiresAt ?? Number.POSITIVE_INFINITY);
  }

  document.addEventListener('click', event => {
    if (event.target.closest('[data-home-matchday-open]')) window.PadelKonto?.openDialog({ tab: 'games' });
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
    showsMatch: id => visiblePosters.has(`match:${id}`),
    showsTraining: id => visiblePosters.has(`training:${id}`)
  };
})();
