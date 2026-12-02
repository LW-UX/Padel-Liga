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
  let accountInitialized = false;
  let visibleAppointments = new Set();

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

  function renderPoster({ match, start }, players, entry) {
    const label = escapeHtml(publicSeason.getMatchLabel(match));
    const court = entry?.court || window.PadelMatchCourt.fullLabel(match);
    const location = entry ? `Lucky Star Padel · ${court || 'Platz noch offen'}` : court;
    const action = entry
      ? '<button class="secondary-button" type="button" data-home-matchday-open>Zu meiner Partie</button>'
      : publicSeason.renderAction(match);
    const team = playerIds => `<ul class="home-match-poster-team" role="list">${playerIds.map(id => renderPosterPlayer(players.get(id))).join('')}</ul>`;
    return `<article class="home-match-poster" aria-label="${label}">
      <div class="home-match-poster-matchup">
        ${team(match.team1.playerIds)}
        <span class="home-match-poster-vs" aria-hidden="true">VS</span><span class="sr-only">gegen</span>
        ${team(match.team2.playerIds)}
      </div>
      <footer class="home-match-poster-footer">
        <div class="home-match-poster-meta"><time datetime="${start.toISOString()}">${timeFormatter.format(start)} Uhr</time><span>${label}</span>${location ? `<span>${escapeHtml(location)}</span>` : ''}</div>
        ${renderHallCode(entry, 'home-poster')}
        ${action}
      </footer>
    </article>`;
  }

  function renderPosters(now, entries, isGuest) {
    const target = document.getElementById('home-match-posters');
    if (!target) return { ids: new Set(), nextExpiry: Number.POSITIVE_INFINITY };
    const ownMatches = new Map(entries.filter(entry => entry.kind === 'match').map(entry => [entry.id, entry]));
    const matches = publicSeason && (isGuest || ownMatches.size)
      ? getPosterMatches(publicSeason.matches, now).filter(({ match, start }) =>
          isGuest || ownMatches.get(match.id)?.startsAt === start.getTime())
      : [];
    target.hidden = !matches.length;
    const players = new Map(matches.length ? publicSeason.players.map(player => [player.id, player]) : []);
    target.querySelector('[data-home-match-posters]').innerHTML = matches
      .map(item => renderPoster(item, players, ownMatches.get(item.match.id))).join('');
    return { ids: new Set(matches.map(item => item.match.id)), nextExpiry: matches[0]?.expiresAt ?? Number.POSITIVE_INFINITY };
  }

  function setPublicSeason(season) {
    if (publicSeason?.matches === season?.matches && publicSeason?.players === season?.players) return;
    publicSeason = season;
    render(currentData);
  }

  function getEntries(data, now = new Date()) {
    const playerId = data?.profile?.player_id;
    if (!data?.ready || !data.session?.user?.id || data.profile?.id !== data.session.user.id
      || !playerId || !['player', 'admin'].includes(data.profile.app_role)) return [];

    const today = dateKey(now);
    const matches = (data.resultTasks || []).flatMap(task => {
      const at = new Date(task.match_at);
      const ownTeam = (task.match_players || []).find(member => member.player_id === playerId)?.team;
      if (![1, 2].includes(Number(ownTeam)) || task.task_type !== 'enter'
        || !Number.isFinite(at.getTime()) || dateKey(at) !== today) return [];
      const partner = task.match_players.find(member => Number(member.team) === Number(ownTeam) && member.player_id !== playerId);
      const opponents = task.match_players.filter(member => Number(member.team) !== Number(ownTeam));
      const booking = (data.courtBookings || []).find(item => item.match_id === task.match_id
        && Date.parse(item.starts_at) === at.getTime());
      return [{
        id: task.match_id, kind: 'match', startsAt: at.getTime(), time: timeFormatter.format(at), sortTime: timeFormatter.format(at),
        label: data.getMatchLabel(task), season: task.season_label,
        partner: partner ? data.getPlayerName(partner.player_id) : '',
        opponents: opponents.map(member => data.getPlayerName(member.player_id)),
        court: booking?.court_name || '',
        hallBooking: booking && /(?:^|\s)H[1-4]$/i.test(String(booking.court_name || '').trim())
          && Date.parse(booking.ends_at) > now.getTime() ? booking : null
      }];
    });
    const trainings = (data.trainingTasks || []).flatMap(task => {
      if (task.status !== 'scheduled' || task.played_on !== today
        || !task.player_ids?.includes(playerId) || !/^\d{2}:\d{2}/.test(task.display_time || '')) return [];
      const time = task.display_time.slice(0, 5);
      const booking = (data.courtBookings || []).find(item => String(item.training_session_id) === String(task.session_id)
        && dateKey(new Date(item.starts_at)) === today && timeFormatter.format(new Date(item.starts_at)) === time);
      return [{
        id: task.session_id, kind: 'training', time, sortTime: time,
        label: 'Training', participants: task.player_ids.filter(id => id !== playerId)
          .map(id => data.getPlayerName(id, task.guest_names, task.player_ids)),
        court: booking?.court_name || '',
        hallBooking: booking && /(?:^|\s)H[1-4]$/i.test(String(booking.court_name || '').trim())
          && Date.parse(booking.ends_at) > now.getTime() ? booking : null
      }];
    });
    return [...matches, ...trainings].sort((left, right) => left.sortTime.localeCompare(right.sortTime));
  }

  function renderHallCode(entry, surface) {
    const booking = entry?.hallBooking;
    if (!booking) return '';
    return `<div class="hall-code" data-hall-code-surface="${surface}" data-hall-code-${entry.kind}="${escapeHtml(entry.id)}" data-hall-code-booking="${escapeHtml(booking.booking_id)}" data-hall-code-until="${Date.parse(booking.ends_at)}" role="status" aria-live="polite" hidden></div>`;
  }

  function renderEntry(entry) {
    const matchup = entry.kind === 'training'
      ? `<strong>Du trainierst mit</strong><p>${entry.participants.map(escapeHtml).join(' &amp; ')}</p>`
      : `<strong>Du${entry.partner ? ` &amp; ${escapeHtml(entry.partner)}` : ''}</strong><p>gegen ${entry.opponents.map(escapeHtml).join(' &amp; ')}</p>`;
    // Mobil steht der Platz in einer eigenen Zeile unter dem Ort.
    const location = entry.kind === 'training' && !entry.court
      ? 'Ort wie vereinbart'
      : `Lucky Star Padel<span class="home-matchday-location-separator"> · </span><span class="home-matchday-court">${escapeHtml(entry.court || 'Platz noch offen')}</span>`;
    return `<article class="home-matchday-entry match-card">
      <div class="home-matchday-time"><span>${escapeHtml(entry.time)}</span><span>Uhr</span></div>
      <div class="home-matchday-details">
        <div class="match-meta">${[entry.season, entry.label].filter(Boolean).map(escapeHtml).join(' · ')}</div>
        <div class="home-matchday-matchup">${matchup}</div>
        <div class="home-matchday-location"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg><span>${location}</span></div>
        ${renderHallCode(entry, 'home')}
      </div>
    </article>`;
  }

  function scheduleDayRefresh(now, isGuest, nextPosterExpiry) {
    const hasPrivateData = currentData?.session?.user && currentData.ready;
    if (!hasPrivateData && !(isGuest && publicSeason?.matches.length)) return;
    const today = dateKey(now);
    const time = now.getTime();
    const delay = Math.min(60_000 - time % 60_000, nextPosterExpiry - time);
    dayTimer = window.setTimeout(() => {
      const currentTime = new Date();
      if (hasPrivateData || currentTime.getTime() >= nextPosterExpiry || dateKey(currentTime) !== today) {
        render(currentData, currentTime);
      } else {
        scheduleDayRefresh(currentTime, isGuest, nextPosterExpiry);
      }
    }, delay);
  }

  function refreshHallCodes() {
    void currentData?.onHallCodesRendered?.();
  }

  function updateVisibleAppointments(posterIds, calendarEntries) {
    const appointments = new Set([...posterIds].map(id => `match:${id}`));
    calendarEntries.forEach(({ kind, id }) => appointments.add(`${kind}:${id}`));
    if (appointments.size === visibleAppointments.size && [...appointments].every(id => visibleAppointments.has(id))) return;
    visibleAppointments = appointments;
    window.dispatchEvent(new Event('padel:home-matchday-changed'));
  }

  function render(data, now = new Date()) {
    currentData = data;
    const target = document.getElementById('home-matchday');
    if (!target) return;
    window.clearTimeout(dayTimer);
    const isGuest = accountInitialized && !data?.session?.user;
    const appointments = getEntries(data, now);
    const { ids: posterIds, nextExpiry } = renderPosters(now, appointments, isGuest);
    const entries = appointments.filter(entry => entry.kind !== 'match' || !posterIds.has(entry.id));
    target.hidden = !entries.length;
    if (!entries.length) target.innerHTML = '';
    else {
      const format = options => new Intl.DateTimeFormat('de-DE', { timeZone: TIME_ZONE, ...options }).format(now);
      target.innerHTML = `<header class="home-matchday-header">
        <div class="home-matchday-date" aria-hidden="true"><span>${format({ month: 'short' }).replace('.', '')}</span><span>${format({ day: '2-digit' })}</span></div>
        <div><div class="eyebrow">${format({ weekday: 'long' })} · ${entries.length === 1 ? 'Dein Termin' : `${entries.length} Termine`}</div><h2 id="home-matchday-title">Heute ist Spieltag</h2></div>
      </header>
      <div class="home-matchday-list">${entries.map(renderEntry).join('')}</div>
      <button class="text-link" type="button" data-home-matchday-open>Zu meiner Partie</button>`;
    }
    updateVisibleAppointments(posterIds, entries);
    refreshHallCodes();
    // Auch eine über Mitternacht geöffnete Startseite folgt dem Berliner Spieltag.
    scheduleDayRefresh(now, isGuest, nextExpiry);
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
  window.addEventListener('padel:account-initialized', () => {
    accountInitialized = true;
    render({ ...currentData, session: window.PadelKonto?.getSession() });
  });
  window.PadelHomeMatchday = {
    render, getEntries, setPublicSeason, refreshHallCodes,
    showsAppointment: (kind, id) => visibleAppointments.has(`${kind}:${id}`)
  };
})();
