(function () {
  const ACCOUNT_SUCCESS_MESSAGE_DURATION = 5000;
  const AUTH_MAIL_COOLDOWN_MS = 10 * 60 * 1000;
  const AUTH_MAIL_COOLDOWN_KEY = 'padel-auth-mail-sent-at';
  const ACCOUNT_TASK_PROMPT_SESSION_KEY = 'padel-account-task-prompts';
  const accountDesktop = window.matchMedia('(width > 768px)');
  const initialSearch = String(window.location?.search || '');
  const initialHash = String(window.location?.hash || '');
  const readInitialUrlParam = (source, name) => {
    const value = source.match(new RegExp(`(?:^[?#]|[&])${name}=([^&]*)`))?.[1];
    if (value === undefined) return null;
    try {
      return decodeURIComponent(value.replaceAll('+', ' '));
    } catch (_error) {
      return null;
    }
  };
  const requestedConfirmationUrl = readInitialUrlParam(initialSearch, 'auth') === 'confirm'
    ? readInitialUrlParam(initialSearch, 'confirmation_url')
      || (/^https?:\/\//i.test(String(window.location.hash || '').slice(1))
        ? String(window.location.hash).slice(1)
        : null)
    : null;
  const requestedConfirmationPurpose = readInitialUrlParam(initialSearch, 'purpose') || 'invite';
  const initialAuthError = readInitialUrlParam(initialSearch, 'error_description')
    || readInitialUrlParam(initialHash, 'error_description')
    || (readInitialUrlParam(initialSearch, 'error') || readInitialUrlParam(initialHash, 'error')
      ? 'Der Link ist ungültig oder abgelaufen.'
      : null);
  const requestedAccountOpen = readInitialUrlParam(initialSearch, 'konto') === '1'
    || Boolean(window.PadelSeasonRouting?.isAccountPath());
  // Beim Neuladen der mobilen Kontoseite bleibt der Bereich darunter verdeckt, bis das Konto wieder offen ist.
  const hasStoredSession = (() => {
    try {
      return Object.keys(window.localStorage).some(key => /^sb-.+-auth-token$/.test(key));
    } catch {
      return false;
    }
  })();
  if (requestedAccountOpen && hasStoredSession && !accountDesktop.matches) {
    document.documentElement.classList.add('account-page-pending');
  }
  // Supabase verwirft ?auth=…, wenn die Zieladresse nicht freigegeben ist; type=… im Hash kommt immer mit.
  const requestedAuthFlow = String(window.location?.search || '')
    .match(/(?:^|[?&])auth=(invite|recovery)(?:&|$)/)?.[1]
    || String(window.location?.hash || '').match(/(?:^#|&)type=(invite|recovery)(?:&|$)/)?.[1]
    || null;
  const state = {
    client: null,
    session: null,
    sessionChecked: false,
    profile: null,
    authMode: 'login',
    passwordFlow: requestedAuthFlow,
    confirmationUrl: requestedConfirmationUrl,
    confirmationPurpose: requestedConfirmationPurpose,
    accountTab: null,
    profileImageBusy: false,
    profileImageDeleteArmed: false,
    notificationPreferences: {
      resultEntry: true,
      resultConfirmation: true,
      predictionReminder: true,
      calendarInvitation: true,
      calendarExtraTime: false,
      hallCodeMail: false
    },
    calendarExtraTimeSupported: false,
    hallCodeMailSupported: false,
    notificationPreferencesReady: false,
    notificationPreferencesAvailable: true,
    courtAccessHealth: null,
    resultTaskScope: 'relevant',
    resultTasks: [],
    trainingTasks: [],
    courtBookings: [],
    courtCancellationTasks: [],
    players: [],
    invitationPlayers: [],
    invitationDraft: null,
    extendedPlayerFeatures: true,
    playerToolsVersion: 0,
    playerToolsReady: false,
    playerMatchDataReady: false,
    playerMatchDataLoadedAt: 0,
    playerToolsLoadedAt: 0,
    playerToolsLoading: false,
    playerToolsError: null,
    ready: false,
    error: null,
    bound: false
  };
  let initPromise = null;
  let authMailCooldownTimer = null;
  let playerToolsPromise = null;
  let playerMatchDataPromise = null;
  let playerToolsTimer = null;
  const PLAYER_TOOLS_MAX_AGE = 10 * 60 * 1000;
  let unscheduleTrigger = null;
  let trainingDeleteTrigger = null;
  let unrateTrigger = null;
  let accountMessageTimer = null;
  let accountTaskPromptTarget = null;
  let pendingAccountMatchFocus = null;
  let hallCodeRun = 0;
  let courtAccessHealthRun = 0;
  let hallCodeTimer = null;
  let hallCodeCacheUser = null;
  let hallCodeTooltipId = 0;
  const hallCodeCache = new Map();
  const hallCodeRequests = new Map();
  const shownAccountTaskPromptKeys = new Set();
  let shouldOpenAccountFromLink = requestedAccountOpen;
  let keepAccountOpenAfterLogin = requestedAccountOpen;
  let courtAccountRequested = false;
  let pendingCourtSlot = null;
  let replacementCancellationTask = null;
  const TRAINING_GUEST_OPTION = '__guest__';
  const TRAINING_GUEST_KEY_PATTERN = /^guest:([1-4])$/;
  const RACKET_CHECK_DELAY_MS = 450;
  const RACKET_CHECK_TIMEOUT_MS = 12000;
  const RACKET_AUTO_SYNC_LIMIT = 10;
  const racketCheckTimers = new WeakMap();
  const racketStatusCache = new Map();
  const racketSyncAttempted = new Set();
  let racketStatusRun = Promise.resolve();
  let racketStatusExpiryTimer = null;

  const browserUserAgent = String(window.navigator?.userAgent || '');
  const browserPlatform = String(window.navigator?.platform || '');
  const isIosWebKit = /iP(?:hone|ad|od)/.test(browserUserAgent)
    || (browserPlatform === 'MacIntel' && Number(window.navigator?.maxTouchPoints) > 1);
  const isDesktopSafari = /Safari\//.test(browserUserAgent)
    && !/(?:Chrome|Chromium|CriOS|Edg|EdgiOS|OPR|OPiOS|FxiOS|Android)\//.test(browserUserAgent);
  document.documentElement?.classList?.toggle('has-controlled-datetime-hints', isIosWebKit || isDesktopSafari);

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  // Auf schmalen Ansichten öffnet ein Tipp auf das ganze Feld die Auswahl, nicht nur auf das kleine Kalendersymbol. iOS macht das selbst.
  function openDateTimePickerOnTap(target) {
    if (isIosWebKit || !target.matches?.('[data-datetime-field] input') || !window.matchMedia('(max-width: 768px)').matches) return;
    try {
      target.showPicker?.();
    } catch (error) {
      console.warn('Datumsauswahl konnte nicht geöffnet werden:', error);
    }
  }

  function syncScheduleTimeField(field) {
    const name = field.dataset.scheduleTimeField;
    const hour = field.querySelector(`[name="${name}Hour"]`)?.value;
    const minute = field.querySelector(`[name="${name}Minute"]`)?.value;
    const target = field.querySelector(`[name="${name}"]`);
    if (target) target.value = hour && minute ? `${hour}:${minute}` : '';
  }

  function syncDateTimeHint(input) {
    if (input?.matches?.('[data-schedule-time-field]')) syncScheduleTimeField(input);
    if (!input?.matches?.('input:is([type="date"], [type="time"])')) return;
    input.closest('[data-datetime-field]')?.classList.toggle('is-empty', !input.value);
  }

  function syncDateTimeHints(root = document) {
    root?.querySelectorAll?.('[data-datetime-field] input:is([type="date"], [type="time"])')
      .forEach(syncDateTimeHint);
    root?.querySelectorAll?.('[data-schedule-time-field]').forEach(syncScheduleTimeField);
  }

  // Neue Termine folgen dem halbstündigen Platzraster; Ergebniszeiten bleiben unabhängig davon.
  const SCHEDULE_HOUR_OPTIONS = Array.from({ length: 20 - 7 + 1 }, (_, index) => String(7 + index).padStart(2, '0'));
  const SCHEDULE_MINUTE_OPTIONS = ['00', '30'];
  const RESULT_MINUTE_OPTIONS = ['00', '15', '30', '45'];
  // Trainingszeiten und Abwesenheiten bieten nur die buchbaren Platzzeiten von 07:00 bis 20:30 Uhr an.
  const COURT_HOUR_TIME_FIELDS = new Set(['displayTime', 'startsTime', 'endsTime', 'weeklyStartsTime', 'weeklyEndsTime']);

  let scheduleTimePickerCount = 0;

  function renderScheduleTimePicker(name, label, options, value) {
    const values = value && !options.includes(value) ? [...options, value].sort() : options;
    scheduleTimePickerCount += 1;
    return renderTrainingPicker({
      label,
      name,
      value,
      menuId: `schedule-time-menu-${scheduleTimePickerCount}`,
      // Der Platzhalter zeigt nur den leeren Anfangszustand und ist im Menü nicht wählbar.
      options: [{ value: '', label: '--', isPlaceholder: true }, ...values.map(option => ({ value: option, label: option }))]
    });
  }

  function renderScheduleTimeControls(name, value = '') {
    const [hour = '', savedMinute = ''] = String(value || '').slice(0, 5).split(':');
    const minuteOptions = name === 'playedTime' ? RESULT_MINUTE_OPTIONS : SCHEDULE_MINUTE_OPTIONS;
    const minute = name === 'playedTime' || minuteOptions.includes(savedMinute) ? savedMinute : '';
    const hours = COURT_HOUR_TIME_FIELDS.has(name) ? SCHEDULE_HOUR_OPTIONS : Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));
    return `<input type="hidden" name="${name}" value="${hour && minute ? `${hour}:${minute}` : ''}">${renderScheduleTimePicker(`${name}Hour`, 'Stunde', hours, hour)}<span aria-hidden="true">:</span>${renderScheduleTimePicker(`${name}Minute`, 'Minute', minuteOptions, minute)}`;
  }

  function renderScheduleTimeField(name, value = '') {
    const time = String(value || '').slice(0, 5);
    return `<span class="schedule-time-field" data-schedule-time-field="${name}" data-schedule-time-default="${escapeHtml(time)}">${renderScheduleTimeControls(name, time)}</span>`;
  }

  // Ohne gespeicherten Termin übernimmt die erste Stundenwahl volle Stunde; beim Ändern bleibt die Minute stehen.
  function presetScheduleMinute(picker, inputName) {
    const field = picker?.closest('[data-schedule-time-field]');
    if (!field || field.dataset.scheduleTimeDefault || inputName !== `${field.dataset.scheduleTimeField}Hour`) return;
    const minutePicker = field.querySelector(`[name="${field.dataset.scheduleTimeField}Minute"]`)?.closest('[data-training-picker]');
    if (minutePicker && !minutePicker.querySelector('input[type="hidden"]')?.value) setTrainingPickerValue(minutePicker, '00');
  }

  function resetScheduleTimeFields(root = document) {
    root.querySelectorAll('[data-schedule-time-field]').forEach(field => {
      field.innerHTML = renderScheduleTimeControls(field.dataset.scheduleTimeField, field.dataset.scheduleTimeDefault);
    });
  }

  function getMatchAtTimestamp(value, fallback = Number.POSITIVE_INFINITY) {
    const timestamp = value ? new Date(value).getTime() : NaN;
    return Number.isNaN(timestamp) ? fallback : timestamp;
  }

  function getTrainingTaskTimestamp(task, fallback = Number.POSITIVE_INFINITY) {
    const rawTime = String(task?.display_time || '23:59').replace('.', ':');
    const time = /^\d{1,2}:\d{2}$/.test(rawTime) ? `${rawTime}:00` : rawTime;
    return getMatchAtTimestamp(`${task?.played_on || '9999-12-31'}T${time}`, fallback);
  }

  function isScheduledTrainingTask(task) {
    return task?.status === 'scheduled';
  }

  function isScheduledTrainingDue(task, now = Date.now()) {
    return isScheduledTrainingTask(task) && getTrainingTaskTimestamp(task) <= now;
  }

  function getBerlinMatchAtParts(value) {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return { date: null, time: null };
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(date).map(part => [part.type, part.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
  }

  function buildMatchAtValue(dateValue, timeValue) {
    return `${dateValue}T${timeValue}:00`;
  }

  async function invokeRacketBooking(body) {
    if (!state.client?.functions) return { state: 'unavailable' };
    try {
      const { data, error } = await state.client.functions.invoke('racket-booking', { body });
      if (error) throw error;
      return data?.state ? data : { state: 'unavailable' };
    } catch (error) {
      console.warn('Schläger-Status nicht prüfbar:', error);
      return { state: 'unavailable' };
    }
  }

  function describeRacketCheck(result) {
    const slot = result?.from && result?.until ? ` · ${result.from}–${result.until}` : '';
    switch (result?.state) {
      case 'checking': return { text: 'Schläger werden geprüft …', tone: 'is-pending' };
      case 'free': return { text: `✓ Schläger frei${slot}`, tone: 'is-free' };
      case 'partial': return { text: `✓ Schläger frei, wegen der Bürozeiten nur ${result.from}–${result.until}`, tone: 'is-free' };
      case 'covered': return { text: `✓ Schläger bereits gebucht von ${result.coveredBy} · ${result.busyFrom}–${result.busyUntil}`, tone: 'is-free' };
      case 'busy': return { text: `⚠ Schläger ${result.busyFrom}–${result.busyUntil} schon belegt. Der Termin lässt sich trotzdem speichern.`, tone: 'is-busy' };
      case 'outside_hours': return {
        text: result.openFrom
          ? `⚠ Schläger nur zu Bürozeiten (${result.openFrom}–${result.openUntil}) buchbar.`
          : '⚠ Schläger sind an diesem Tag nicht buchbar.',
        tone: 'is-busy'
      };
      case 'unavailable': return { text: 'Schläger-Status gerade nicht prüfbar.', tone: 'is-pending' };
      default: return null;
    }
  }

  function describeRacketBooking(result) {
    switch (result?.state) {
      case 'booked': return { text: `✓ Schläger reserviert · ${result.from}–${result.until}`, tone: 'is-free' };
      case 'partial': return { text: `✓ Schläger reserviert · ${result.from}–${result.until} (Bürozeiten)`, tone: 'is-free' };
      case 'covered': return { text: `✓ Schläger bereits gebucht von ${result.coveredBy} · ${result.busyFrom}–${result.busyUntil}`, tone: 'is-free' };
      case 'busy': return { text: `⚠ Keine Schläger reserviert – ${result.busyFrom}–${result.busyUntil} schon belegt`, tone: 'is-busy' };
      case 'outside_hours': return { text: '⚠ Keine Schläger reserviert – außerhalb der Bürozeiten', tone: 'is-busy' };
      case 'failed': return { text: '⚠ Schlägerbuchung fehlgeschlagen', tone: 'is-busy' };
      default: return null;
    }
  }

  function getBookedCourtNumber(name) {
    const match = String(name || '').trim().match(/(?:^|\s)(H[1-4]|10|[1-9])$/i);
    if (!match || (/\b(?:indoor|halle)\b/i.test(name) && !/^H/i.test(match[1]))) return '';
    return match[1].toUpperCase();
  }

  function getCourtBookingWindow(target) {
    const from = target?.dataset.courtBookingFrom;
    const until = target?.dataset.courtBookingUntil;
    const number = getBookedCourtNumber(target?.dataset.courtBookingNumber);
    return from && until ? { from, until, number } : null;
  }

  function describeCourtAndRacket(result, target, saved = false) {
    const court = getCourtBookingWindow(target);
    const racket = saved ? describeRacketBooking(result) : describeRacketCheck(result);
    if (!court) return racket;
    const racketFrom = result?.state === 'covered' ? result.busyFrom : result?.from;
    const racketUntil = result?.state === 'covered' ? result.busyUntil : result?.until;
    const place = court.number ? `Platz ${court.number}` : 'Platz';
    if (['booked', 'covered'].includes(result?.state)
      && racketFrom === court.from && racketUntil === court.until) {
      return { text: `✓ ${place} und Schläger gebucht: ${court.from}–${court.until} Uhr`, tone: 'is-free' };
    }
    const courtText = `✓ ${place} gebucht von ${court.from}–${court.until} Uhr`;
    if (!racket) return { text: courtText, tone: 'is-free' };
    return {
      text: `${courtText}\n${racket.text}`,
      tone: racket.tone
    };
  }

  function renderRacketNote(target, description) {
    if (!target) return;
    target.hidden = !description;
    target.textContent = description?.text || '';
    target.className = `${target.dataset.racketCheck !== undefined ? 'racket-check' : 'racket-status'}${description ? ` ${description.tone}` : ''}`;
  }

  function getRacketFormContext(form) {
    if (form?.matches('.match-schedule-form')) {
      return {
        subjectType: 'match',
        subjectId: form.dataset.matchSchedule,
        date: String(form.querySelector('[name="scheduledDate"]')?.value || ''),
        time: String(form.querySelector('[name="scheduledTime"]')?.value || '')
      };
    }
    if (form?.matches('.training-form') && !form.dataset.trainingAlternative) {
      const playerIds = getTrainingParticipantIds(form);
      const guestNames = getTrainingGuestNames(form);
      if (playerIds.length !== 4 || new Set(playerIds).size !== 4 || playerIds.some(id => !id)
        || playerIds.filter(isTrainingGuestKey).some(id => !guestNames[id] || guestNames[id].length < 2 || guestNames[id].length > 40)) return null;
      return {
        subjectType: 'training',
        subjectId: form.dataset.trainingScheduled || null,
        playerIds,
        date: String(form.querySelector('[name="playedOn"]')?.value || ''),
        time: String(form.querySelector('[name="displayTime"]')?.value || '')
      };
    }
    return null;
  }

  function syncCourtBookingWindow(form, context) {
    if (!form?.matches('.match-schedule-form, .training-form')) return;
    const bookingInput = form.querySelector('[name="courtBookingId"]');
    const target = form.querySelector('[data-racket-check]');
    if (!bookingInput?.value || !target) return;
    const booking = state.courtBookings.find(entry => String(entry.booking_id) === bookingInput.value);
    if (!booking) return;
    const startsAt = getBerlinMatchAtParts(booking.starts_at);
    const date = context?.date || form.querySelector('[name="playedOn"]')?.value;
    const time = context?.time || form.querySelector('[name="displayTime"]')?.value;
    if (startsAt.date === date && startsAt.time === time) return;
    bookingInput.value = '';
    delete target.dataset.courtBookingFrom;
    delete target.dataset.courtBookingUntil;
    delete target.dataset.courtBookingNumber;
  }

  function scheduleRacketCheck(form) {
    const target = form?.querySelector('[data-racket-check]');
    if (!target) return;
    const context = getRacketFormContext(form);
    syncCourtBookingWindow(form, context);
    const timestamp = context?.date && context?.time
      ? getMatchAtTimestamp(buildMatchAtValue(context.date, context.time), NaN)
      : NaN;
    if (form.closest('[hidden]') || !Number.isFinite(timestamp) || timestamp <= Date.now()) {
      window.clearTimeout(racketCheckTimers.get(form));
      delete target.dataset.racketRequest;
      renderRacketNote(target, null);
      return;
    }
    // Datum und Uhrzeit melden eine Änderung oft doppelt; eine laufende Prüfung derselben Eingabe bleibt bestehen.
    const requestKey = JSON.stringify(context);
    if (target.dataset.racketRequest === requestKey) return;
    window.clearTimeout(racketCheckTimers.get(form));
    target.dataset.racketRequest = requestKey;
    renderRacketNote(target, describeCourtAndRacket({ state: 'checking' }, target));
    racketCheckTimers.set(form, window.setTimeout(async () => {
      const result = await Promise.race([
        invokeRacketBooking({ action: 'check', ...context }),
        new Promise(resolve => window.setTimeout(() => resolve({ state: 'unavailable' }), RACKET_CHECK_TIMEOUT_MS))
      ]);
      if (target.dataset.racketRequest === requestKey) renderRacketNote(target, describeCourtAndRacket(result, target));
    }, RACKET_CHECK_DELAY_MS));
  }

  async function syncRacketBooking(subjectType, subjectId) {
    const key = `${subjectType}:${subjectId}`;
    racketSyncAttempted.add(key);
    const result = await invokeRacketBooking({ action: 'sync', subjectType, subjectId: String(subjectId) });
    if (result.state !== 'unavailable') racketStatusCache.set(key, result);
    return result;
  }

  function withRacketNote(message, result, target = null) {
    const note = describeCourtAndRacket(result, target, true)?.text.replace(/^[✓⚠]\s*/, '');
    return note ? `${message} ${note}.` : message;
  }

  // Die Datenbank hält Kalendermails 15 Minuten zurück, außer der Termin beginnt innerhalb von zwei Stunden.
  function withCalendarNote(message, matchAtValue) {
    const startsIn = new Date(matchAtValue).getTime() - Date.now();
    if (!(startsIn > 0)) return message;
    return startsIn <= 2 * 60 * 60 * 1000
      ? `${message} Kalendereinladungen werden gleich verschickt.`
      : `${message} Kalendereinladungen werden in etwa 15 Minuten verschickt.`;
  }

  function isRacketStatusUpcoming(target, now = Date.now()) {
    return Number(target.dataset.racketStartsAt) > now;
  }

  // Ab Spielbeginn entfällt der Schläger-Hinweis, auch wenn die Liste bis dahin nicht neu aufgebaut wird.
  function applyRacketStatuses(root = document) {
    const now = Date.now();
    let nextStart = Number.POSITIVE_INFINITY;
    root.querySelectorAll('[data-racket-status]').forEach(target => {
      const upcoming = isRacketStatusUpcoming(target, now);
      if (upcoming) nextStart = Math.min(nextStart, Number(target.dataset.racketStartsAt));
      renderRacketNote(target, upcoming ? describeCourtAndRacket(racketStatusCache.get(target.dataset.racketStatus), target, true) : null);
    });
    window.clearTimeout?.(racketStatusExpiryTimer);
    if (Number.isFinite(nextStart)) {
      racketStatusExpiryTimer = window.setTimeout?.(() => applyRacketStatuses(), Math.min(nextStart - now + 1000, 2 ** 31 - 1));
    }
  }

  // Läufe werden nacheinander ausgeführt, damit derselbe Termin nie doppelt nachgebucht wird.
  function loadRacketStatuses() {
    racketStatusRun = racketStatusRun.then(runRacketStatusLoad, runRacketStatusLoad);
    return racketStatusRun;
  }

  async function runRacketStatusLoad() {
    const keys = [...document.querySelectorAll('#result-task-list [data-racket-status]')]
      .filter(target => isRacketStatusUpcoming(target))
      .map(target => target.dataset.racketStatus);
    applyRacketStatuses();
    const missing = keys.filter(key => !racketStatusCache.has(key));
    if (!missing.length) return;
    const ids = type => missing.filter(key => key.startsWith(`${type}:`)).map(key => key.slice(type.length + 1));
    const response = await invokeRacketBooking({ action: 'status', matchIds: ids('match'), trainingIds: ids('training') });
    (response?.bookings || []).forEach(row => racketStatusCache.set(`${row.subjectType}:${row.subjectId}`, row));
    applyRacketStatuses();
    // Termine ohne eigene Buchung werden einmal je Seitenaufruf nachgebucht; so fällt auf, wenn ein Spieler
    // die Schläger selbst gebucht oder eine fremde Belegung storniert wurde.
    const pending = keys.filter(key => !racketSyncAttempted.has(key)
      && (!racketStatusCache.has(key) || ['failed', 'busy', 'covered'].includes(racketStatusCache.get(key)?.state)));
    for (const key of pending.slice(0, RACKET_AUTO_SYNC_LIMIT)) {
      const [type, ...idParts] = key.split(':');
      await syncRacketBooking(type, idParts.join(':'));
      applyRacketStatuses();
    }
  }

  function hideHallCode(target) {
    target.textContent = '';
    delete target.dataset.hallCodeState;
    target.hidden = true;
  }

  function clearHallAccessCodes() {
    hallCodeRun++;
    window.clearTimeout(hallCodeTimer);
    hallCodeTimer = null;
    document.querySelectorAll('[data-hall-code-match], [data-hall-code-training]').forEach(hideHallCode);
  }

  function renderAvailableHallCode(target, code) {
    if (target.querySelector('[data-hall-code-value]')?.textContent === code) return;
    const tooltipId = `hall-code-tooltip-${++hallCodeTooltipId}`;
    target.innerHTML = `Code: <span data-hall-code-value>${code}</span><button class="help-icon hall-code-help" type="button" popovertarget="${tooltipId}" aria-describedby="${tooltipId}" aria-label="Hinweis zum Öffnen der Hallentür">?</button>
      <span class="help-tooltip hall-code-tooltip" id="${tooltipId}" role="tooltip" popover><span class="help-block">Nach dem Bestätigen des Codes leuchtet das ganze Display rot. Das ist normal. Warte 1–2 Sekunden und zieh dann an der Tür. Falls sie klemmt, zieh etwas kräftiger.</span></span>`;
  }

  async function loadHallAccessCodes() {
    const run = ++hallCodeRun;
    window.clearTimeout(hallCodeTimer);
    hallCodeTimer = null;
    const userId = state.session?.user?.id;
    if (hallCodeCacheUser !== userId) {
      hallCodeCache.clear();
      hallCodeRequests.clear();
      hallCodeCacheUser = userId;
    }
    if (!userId || document.hidden) {
      clearHallAccessCodes();
      return;
    }
    // Das Codefeld startet ausgeblendet. Für den Abruf zählt die Sichtbarkeit der Karte.
    const visible = target => {
      const { hallCodeSurface } = target.dataset;
      if (hallCodeSurface === 'account-match') {
        return document.getElementById('auth-dialog')?.open
          && target.closest('.result-task-card, .scheduled-training-card')?.getClientRects().length > 0;
      }
      if (hallCodeSurface === 'home-poster') {
        const card = target.closest('.home-match-poster');
        return document.getElementById('home-match-posters')?.hidden === false
          && card?.getClientRects().length > 0;
      }
      return false;
    };
    const targets = [...document.querySelectorAll('[data-hall-code-match], [data-hall-code-training]')].filter(visible);
    let nextRefresh = Number.POSITIVE_INFINITY;
    for (const target of targets) {
      const active = () => run === hallCodeRun && state.session?.user?.id === userId
        && target.isConnected && visible(target) && !document.hidden;
      if (!active()) return;
      const { hallCodeMatch: matchId, hallCodeTraining: trainingId, hallCodeCourt, hallCodeUntil, hallCodeBooking } = target.dataset;
      const expiresAt = Number(hallCodeUntil);
      if (!(expiresAt > Date.now())) {
        hideHallCode(target);
        continue;
      }
      target.hidden = false;
      const subject = trainingId ? `training:${trainingId}` : `match:${matchId}`;
      const key = `${subject}:${hallCodeCourt || ''}:${hallCodeUntil}:${hallCodeBooking || ''}`;
      let cached = hallCodeCache.get(key);
      if (!cached || cached.until <= Date.now()) {
        target.dataset.hallCodeState = 'loading';
        target.textContent = 'Code wird geladen …';
        if (!hallCodeRequests.has(key)) {
          const request = (async () => {
            let result;
            try {
              const body = trainingId ? { trainingId } : { matchId };
              const response = await state.client.functions.invoke('court-access-code', { body });
              if (!response.error) result = response.data;
              if (state.profile?.app_role === 'admin') void loadCourtAccessHealth();
            } catch (_error) { /* Keine Schlüssel oder Antwortinhalte protokollieren. */ }
            const until = result?.state === 'available'
              ? Math.min(Date.parse(result.refreshAt || result.endsAt), Date.parse(result.endsAt))
              : result?.state === 'pending' ? Math.max(Date.now() + 1000, Date.parse(result.retryAt) || 0)
              : Math.max(Date.now() + 60000, Date.parse(result?.retryAt) || 0);
            const entry = { result, until: Number.isFinite(until) ? until : Date.now() + 60000 };
            if (state.session?.user?.id === userId) hallCodeCache.set(key, entry);
            return entry;
          })();
          hallCodeRequests.set(key, request);
          void request.finally(() => { if (hallCodeRequests.get(key) === request) hallCodeRequests.delete(key); });
        }
        cached = await hallCodeRequests.get(key);
      }
      if (!active()) return;
      const result = cached.result;
      const until = Math.min(expiresAt, Date.parse(result?.endsAt));
      if (result?.state === 'none' || !(expiresAt > Date.now())) {
        hideHallCode(target);
      } else if (result?.state === 'available' && /^\d{4}#$/.test(result.code) && until > Date.now()) {
        target.dataset.hallCodeState = 'available';
        // Der Code ist oben auf vier Ziffern und # geprüft.
        renderAvailableHallCode(target, result.code);
        nextRefresh = Math.min(nextRefresh, until, cached.until);
      } else if (result?.state === 'pending') {
        target.dataset.hallCodeState = 'loading';
        target.textContent = 'Code wird geladen …';
        nextRefresh = Math.min(nextRefresh, cached.until, expiresAt);
      } else {
        target.dataset.hallCodeState = 'unavailable';
        target.textContent = 'Code gerade nicht verfügbar';
        // Nach einem Fehler nur die Anzeige zum Ablauf entfernen.
        nextRefresh = Math.min(nextRefresh, expiresAt);
      }
    }
    if (Number.isFinite(nextRefresh) && run === hallCodeRun) {
      hallCodeTimer = window.setTimeout(() => { void loadHallAccessCodes(); }, Math.min(2 ** 31 - 1, Math.max(100, nextRefresh - Date.now())));
    }
  }

  function getProfileDisplayName() {
    return deriveDisplayNameFromEmail(state.session?.user?.email);
  }

  function renderCourtAccessHealth() {
    const target = document.querySelector('[data-court-access-health]');
    if (!target) return;
    const health = state.courtAccessHealth;
    target.hidden = !state.session?.user || state.profile?.app_role !== 'admin' || !health?.active;
    target.textContent = target.hidden ? '' : health.reason === 'login_required'
      ? 'Hallencode-Abruf gestört: Die Playtomic-Anmeldung ist abgelaufen oder ungültig. Bitte neu anmelden und den gespeicherten Cookie ersetzen.'
      : health.reason === 'configuration'
      ? 'Hallencode-Abruf gestört: Der Playtomic-Lesezugang fehlt oder ist ungültig. Bitte einen aktuellen Cookie hinterlegen.'
      : 'Hallencode-Abruf gerade gestört. Bitte den Playtomic-Abruf prüfen. Bei einer vorübergehenden Störung kann ein späterer Aufruf wieder funktionieren.';
  }

  async function loadCourtAccessHealth() {
    const run = ++courtAccessHealthRun;
    const userId = state.session?.user?.id;
    if (!userId || state.profile?.app_role !== 'admin') {
      state.courtAccessHealth = null;
      renderCourtAccessHealth();
      return;
    }
    try {
      const { data, error } = await state.client.rpc('get_my_court_access_health');
      if (run !== courtAccessHealthRun || state.session?.user?.id !== userId || state.profile?.app_role !== 'admin') return;
      if (!error) state.courtAccessHealth = data;
    } catch (_error) { /* Ein Statusfehler darf weder Konto noch Codeabruf blockieren. */ }
    renderCourtAccessHealth();
  }

  function deriveDisplayNameFromEmail(email) {
    const localPart = String(email || '').trim().split('@')[0] || '';
    const parts = localPart.split('.').map(part => part.trim()).filter(Boolean);
    const capitalize = value => value
      ? `${value.charAt(0).toLocaleUpperCase('de-DE')}${value.slice(1).toLocaleLowerCase('de-DE')}`
      : '';
    if (parts.length >= 2) {
      return `${capitalize(parts[0])} ${parts.at(-1).charAt(0).toLocaleUpperCase('de-DE')}`;
    }
    return capitalize(localPart) || 'Konto';
  }

  function getAccountTab() {
    const tab = state.accountTab;
    if (tab && (tab !== 'profile' || state.profile?.app_role === 'admin')) return tab;
    return state.profile?.app_role === 'tipper' ? 'settings' : 'games';
  }

  // Das Profilbild steht auf dem Desktop unter „Profil“ und eröffnet mobil die Einstellungen.
  function placeProfileImageSettings() {
    const section = document.querySelector('[data-account-profile-image]');
    const header = document.querySelector('.account-header');
    const settings = document.querySelector('.account-settings');
    if (!section || !header || !settings) return;
    if (accountDesktop.matches) {
      if (header.nextElementSibling !== section) header.after(section);
    } else if (settings.firstElementChild !== section) settings.prepend(section);
  }

  function renderAccountTabs() {
    placeProfileImageSettings();
    const activeTab = getAccountTab();
    for (const button of document.querySelectorAll('[data-account-tab]')) {
      const selected = button.dataset.accountTab === activeTab;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      const panel = document.getElementById(button.getAttribute('aria-controls'));
      if (!panel) continue;
      panel.hidden = !accountDesktop.matches && !selected;
      if (accountDesktop.matches) {
        panel.removeAttribute('role');
        panel.setAttribute('aria-labelledby', `account-${button.dataset.accountTab}-title`);
        panel.removeAttribute('tabindex');
      } else {
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', button.id);
        panel.tabIndex = 0;
      }
    }
  }

  const accountSectionIcons = {
    'account-display-name': 'user',
    'account-profile-image-title': 'camera',
    'account-admin-title': 'shield',
    'account-games-review-title': 'check',
    'account-games-past-title': 'edit',
    'account-games-future-title': 'calendar',
    'account-games-planned-title': 'list',
    'account-availability-title': 'clock',
    'account-calendar-title': 'calendar',
    'account-notification-title': 'mail',
    'account-branding-title': 'palette'
  };

  // Das Desktop-Menü bündelt Profil, Profilbild und Admin unter „Konto“.
  function renderAccountSectionNav() {
    const nav = document.querySelector('.account-section-nav');
    if (!nav || !accountDesktop.matches) return;
    // Im geöffneten Dialog zählen nur gezeichnete Überschriften; CSS blendet etwa eine leere Verfügbarkeit aus.
    const visible = heading => heading?.id && !heading.closest('[hidden]')
      && (!heading.closest('dialog')?.open || heading.getClientRects().length > 0);
    // Der erste Punkt einer Gruppe springt zu deren Seitenüberschrift, damit „Einstellungen“ beziehungsweise „Partienübersicht“ sichtbar bleibt.
    // Wie mobil an der Partienübersicht steht die Zahl offener Aufgaben hinter „Zu bestätigen“ und „Ergebnis eintragen“.
    const counts = getResultTaskGroupCounts();
    const item = (heading, anchor = '', label = heading.dataset.accountMenuLabel || heading.textContent.trim()) => {
      const icon = window.PadelMenuIcon(accountSectionIcons[heading.id]);
      const count = counts[heading.closest('[data-result-task-group]')?.dataset.resultTaskGroup] || 0;
      const badge = count ? `<span class="auth-task-badge account-section-count" aria-hidden="true">${count}</span>` : '';
      const ariaLabel = count ? ` aria-label="${escapeHtml(`${label} · ${count} offen`)}"` : '';
      return `<button type="button" class="menu-item-with-icon" data-account-section="${escapeHtml(heading.id)}"${anchor ? ` data-account-anchor="${anchor}"` : ''}${ariaLabel}>${icon}<span>${escapeHtml(label)}</span>${badge}</button>`;
    };
    const group = (title, headings, anchor) => `<h3>${escapeHtml(title)}</h3>${headings.map((heading, index) => item(heading, index ? '' : anchor)).join('')}`;
    const profile = document.getElementById('account-display-name');
    const profileSections = Array.from(document.querySelectorAll('.account-profile-panel > .match-group > h3'))
      .filter(heading => heading !== profile && visible(heading));
    const games = Array.from(document.querySelectorAll('#result-task-list > .match-group > h3')).filter(visible);
    const settings = Array.from(document.querySelectorAll('.account-settings > .match-group h3')).filter(visible);
    const markup = [
      visible(profile) ? `<h3>Konto</h3>${item(profile, 'account-profile-title', 'Profil')}${profileSections.map(heading => item(heading)).join('')}` : '',
      group('Partienübersicht', games, 'account-games-title'),
      visible(document.getElementById('account-settings-title')) ? group('Einstellungen', settings, 'account-settings-title') : ''
    ].join('');
    if (nav.dataset.markup !== markup) {
      nav.dataset.markup = markup;
      nav.innerHTML = markup;
    }
    syncAccountSectionNav();
  }

  // Markiert den Abschnitt, der das obere Drittel des Kontos erreicht hat. Ein angeklickter Punkt bleibt markiert, bis wieder selbst gescrollt wird.
  let pinnedAccountSection = null;
  function syncAccountSectionNav() {
    const nav = document.querySelector('.account-section-nav');
    const scroll = nav?.closest('.dialog-card');
    if (!scroll || !accountDesktop.matches) return;
    const buttons = Array.from(nav.querySelectorAll('[data-account-section]'));
    let current = buttons.find(button => button.dataset.accountSection === pinnedAccountSection) || null;
    if (!current) {
      const line = scroll.getBoundingClientRect().top + scroll.clientHeight / 3;
      current = buttons[0] || null;
      buttons.forEach(button => {
        const marker = document.getElementById(button.dataset.accountAnchor || button.dataset.accountSection);
        if (marker?.getClientRects().length && marker.getBoundingClientRect().top <= line) current = button;
      });
      if (buttons.length && scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2) current = buttons.at(-1);
      if (scroll.scrollTop <= 1) current = buttons[0] || null;
    }
    buttons.forEach(button => {
      const active = button === current;
      if (button.classList.contains('active') !== active) button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'location');
      else button.removeAttribute('aria-current');
    });
  }

  function scrollToAccountHeading(id, { focus = false, anchor = '' } = {}) {
    const heading = document.getElementById(id);
    const scroll = heading?.closest('.dialog-card');
    if (!scroll || heading.closest('[hidden]')) return;
    if (focus) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    const target = document.getElementById(anchor) || heading;
    scroll.scrollTo({
      top: scroll.scrollTop + target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 40,
      behavior: focus && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant'
    });
  }

  function selectAccountTab(tab) {
    const previous = getAccountTab();
    state.accountTab = tab;
    if (tab === previous) return;
    renderAccountTabs();
    renderPlayerAbsences();
    const dialog = document.getElementById('auth-dialog');
    const scroll = dialog?.querySelector('.dialog-card');
    if (scroll) scroll.scrollTop = 0;
    if (tab === 'games' && dialog?.open) maybeShowAccountTaskPrompt();
  }

  function isPlayerAccount() {
    return state.profile?.app_role === 'admin'
      || (state.profile?.app_role === 'player' && Boolean(state.profile?.player_id));
  }

  function isTrainingTaskVisible(task) {
    if (state.profile?.app_role === 'admin') return true;
    const playerId = state.profile?.player_id;
    return Boolean(playerId && Array.isArray(task?.player_ids) && task.player_ids.includes(playerId));
  }

  function isResultTaskOpen(task) {
    if (typeof task?.is_open === 'boolean') return task.is_open;
    if (task?.task_type === 'review' || task?.task_type === 'waiting') return true;
    if (task?.task_type === 'completed') return false;
    return getMatchAtTimestamp(task?.match_at) <= Date.now();
  }

  function isTestResultTask(task) {
    const seasonId = String(task?.season_id || '');
    return seasonId === '2026-test' || seasonId === 'test-2026';
  }

  function getVisibleResultTasks() {
    if (state.profile?.app_role !== 'admin' || state.resultTaskScope === 'all') return state.resultTasks;
    return state.resultTasks.filter(task => !isTestResultTask(task));
  }

  function getPlayerResultTaskGroups(tasks = [], now = Date.now(), includeAll = false) {
    const compareBySchedule = (first, second) => getMatchAtTimestamp(first.match_at)
      - getMatchAtTimestamp(second.match_at);
    const scopedTasks = includeAll
      ? tasks
      : tasks.filter(task => [1, 2].includes(Number(task?.my_team)));
    const resultEntries = scopedTasks.filter(task => task.task_type === 'enter');
    const scheduledEntries = resultEntries.filter(task => task.match_at);

    return [
      {
        key: 'review',
        label: 'Zu bestätigen',
        tasks: scopedTasks
          .filter(task => task.task_type === 'review' || task.task_type === 'waiting')
          .sort(compareBySchedule)
      },
      {
        key: 'past',
        label: 'Ergebnis eintragen',
        tasks: scheduledEntries
          .filter(task => getMatchAtTimestamp(task.match_at) <= now)
          .sort(compareBySchedule)
      },
      {
        key: 'future',
        label: 'Terminierte Partien',
        tasks: scheduledEntries
          .filter(task => getMatchAtTimestamp(task.match_at) > now)
          .sort(compareBySchedule)
      },
      {
        key: 'planned',
        label: 'Geplante Partien',
        tasks: resultEntries
          .filter(task => !task.match_at)
          .sort((first, second) => Number(first.matchday) - Number(second.matchday)
            || String(first.match_id).localeCompare(String(second.match_id), 'de', { numeric: true }))
      }
    ];
  }

  // Offene Aufgaben je Partiegruppe: „Zu bestätigen“ und „Ergebnis eintragen“ samt fälliger Trainings.
  function getResultTaskGroupCounts() {
    if (!state.session?.user) return { review: 0, past: 0 };
    const groups = getPlayerResultTaskGroups(
      getVisibleResultTasks(),
      Date.now(),
      state.profile?.app_role === 'admin'
    );
    const trainings = state.trainingTasks.filter(isTrainingTaskVisible);
    return {
      review: groups.find(group => group.key === 'review').tasks.filter(task => task.task_type === 'review').length
        + trainings.filter(task => !isScheduledTrainingTask(task) && !task.created_by_me).length,
      past: groups.find(group => group.key === 'past').tasks.length
        + trainings.filter(task => isScheduledTrainingDue(task)).length
    };
  }

  function getAccountTaskPromptCandidates() {
    if (!state.session?.user || !isPlayerAccount() || !state.playerToolsReady) return [];
    const promptResultTasks = state.resultTasks.filter(task => !isTestResultTask(task));
    const groups = getPlayerResultTaskGroups(promptResultTasks, Date.now(), false);
    const reviewTasks = groups.find(group => group.key === 'review').tasks
      .filter(task => task.task_type === 'review' && (
        state.profile?.app_role !== 'admin'
        || ([1, 2].includes(Number(task.proposed_by_team))
          && Number(task.proposed_by_team) !== Number(task.my_team))
      ));
    const resultEntryTasks = groups.find(group => group.key === 'past').tasks
      .filter(task => !window.PadelLiveTicker?.isMatchLive(task.match_id));
    return [
      ...state.courtCancellationTasks.filter(task => !isTestResultTask(task)).map(task => ({
        task,
        type: 'court-cancellation',
        key: `${state.session.user.id}:court-cancellation:${task.booking_id}`
      })),
      ...reviewTasks.map(task => ({
        task,
        type: 'review',
        key: `${state.session.user.id}:review:${task.match_id}:${task.proposal_id}`
      })),
      ...resultEntryTasks.map(task => ({
        task,
        type: 'entry',
        key: `${state.session.user.id}:entry:${task.match_id}`
      }))
    ];
  }

  function getSeenAccountTaskPromptKeys() {
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(ACCOUNT_TASK_PROMPT_SESSION_KEY) || '[]');
      if (Array.isArray(stored)) stored.forEach(key => shownAccountTaskPromptKeys.add(String(key)));
    } catch (_error) {
      // Ohne Session-Speicher verhindert das Laufzeit-Set weiterhin doppelte Hinweise auf derselben Seite.
    }
    return shownAccountTaskPromptKeys;
  }

  function markAccountTaskPromptsSeen(candidates) {
    candidates.forEach(candidate => shownAccountTaskPromptKeys.add(candidate.key));
    try {
      window.sessionStorage.setItem(ACCOUNT_TASK_PROMPT_SESSION_KEY, JSON.stringify([...shownAccountTaskPromptKeys]));
    } catch (_error) {
      // Private Browsermodi können Session-Speicher blockieren; der Hinweis bleibt trotzdem nutzbar.
    }
  }

  function getTaskPromptLabel(task) {
    return `${getTaskLeagueLabel(task)} · ${getTaskMatchLabel(task)}`;
  }

  function renderAccountTaskPrompt(candidates) {
    const title = document.getElementById('account-task-prompt-title');
    const copy = document.querySelector('[data-account-task-prompt-copy]');
    const action = document.querySelector('[data-account-task-prompt-open]');
    const alternative = document.querySelector('[data-account-task-prompt-alternative]');
    if (!title || !copy || !action) return;
    if (alternative) alternative.hidden = true;
    const cancellation = candidates.find(candidate => candidate.type === 'court-cancellation');
    if (cancellation) {
      const task = cancellation.task;
      title.textContent = 'Platzbuchung aufgehoben';
      copy.textContent = `Die Platzbuchung für ${getTaskLeagueLabel(task)} · ${getTaskMatchLabel(task)} am ${formatMatchAt(task.starts_at)} wurde storniert. Möchtest du den Termin der Partie aufheben oder eine neue Buchung zuordnen?`;
      action.textContent = 'Termin aufheben';
      if (alternative) alternative.hidden = false;
      return;
    }
    const reviewTasks = candidates.filter(candidate => candidate.type === 'review');
    const entryTasks = candidates.filter(candidate => candidate.type === 'entry');

    if (candidates.length === 1 && reviewTasks.length) {
      title.textContent = 'Ergebnis bestätigen';
      copy.textContent = `Das andere Team hat für ${getTaskPromptLabel(reviewTasks[0].task)} ein Ergebnis eingetragen. Bitte prüfe, ob es stimmt.`;
      action.textContent = 'Im Konto bestätigen';
      return;
    }
    if (candidates.length === 1) {
      title.textContent = 'Ergebnis eintragen';
      copy.textContent = `Der Termin für ${getTaskPromptLabel(entryTasks[0].task)} ist vorbei. Du kannst jetzt das Ergebnis eintragen.`;
      action.textContent = 'Im Konto eintragen';
      return;
    }

    title.textContent = 'Ausstehende Ergebnisse';
    const parts = [];
    if (reviewTasks.length) parts.push(`${reviewTasks.length} ${reviewTasks.length === 1 ? 'Ergebnis wartet' : 'Ergebnisse warten'} auf deine Bestätigung`);
    if (entryTasks.length) parts.push(`Für ${entryTasks.length} ${entryTasks.length === 1 ? 'Partie kannst' : 'Partien kannst'} du das Ergebnis eintragen`);
    copy.textContent = `${parts.join('. ')}. Du findest alles gesammelt in deinem Konto.`;
    action.textContent = 'Zum Konto';
  }

  function maybeShowAccountTaskPrompt() {
    const dialog = document.getElementById('account-task-prompt-dialog');
    if (!dialog || dialog.open || state.playerToolsLoading) return;
    let candidates = getAccountTaskPromptCandidates()
      .filter(candidate => !getSeenAccountTaskPromptKeys().has(candidate.key));
    if (!candidates.length) return;

    // Stornierungen werden einzeln bestätigt. So kann nach der ersten Reaktion
    // eine weitere betroffene Partie in derselben Sitzung folgen.
    const cancellation = candidates.find(candidate => candidate.type === 'court-cancellation');
    if (cancellation) candidates = [cancellation];

    const accountDialog = document.getElementById('auth-dialog');
    if (accountDialog?.open) {
      if (!cancellation && getAccountTab() === 'games') markAccountTaskPromptsSeen(candidates);
      return;
    }
    if ([...document.querySelectorAll('dialog[open]')].some(openDialog => openDialog !== dialog)) return;

    accountTaskPromptTarget = candidates[0];
    renderAccountTaskPrompt(candidates);
    markAccountTaskPromptsSeen(candidates);
    dialog.showModal();
  }

  function focusAccountTask(target = accountTaskPromptTarget) {
    if (!target) return;
    const card = document.querySelector(`[data-result-task-match="${CSS.escape(String(target.task.match_id))}"]`);
    if (!card) return;
    card.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const control = target.type === 'review'
      ? card.querySelector('[data-result-confirm]')
      : card.querySelector('[data-result-score]');
    control?.focus({ preventScroll: true });
    accountTaskPromptTarget = null;
  }

  function openAccountTaskPromptTarget() {
    const target = accountTaskPromptTarget;
    if (target?.type === 'court-cancellation') {
      void confirmCancelledCourtBooking(target);
      return;
    }
    document.getElementById('account-task-prompt-dialog')?.close();
    openAuthDialog({ tab: 'games' });
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => focusAccountTask(target)));
  }

  // Aus den Partiedetails geöffnet: Das Konto springt nach dem Laden zur Partiekarte und öffnet ihre nächste Aktion.
  function openAccountMatch(matchId) {
    if (!matchId) return;
    pendingAccountMatchFocus = String(matchId);
    openAuthDialog({ tab: 'games' });
    window.requestAnimationFrame(() => window.requestAnimationFrame(focusPendingAccountMatch));
  }

  // Für die Partiedetails: undefined, solange die Aufgaben noch laden; null, wenn es keine Aufgabe gibt.
  function getAccountResultTask(matchId) {
    if (!matchId || !state.session?.user || !isPlayerAccount() || !state.extendedPlayerFeatures) return null;
    if (!state.playerMatchDataReady) {
      void refreshPlayerMatchData().catch(error => console.error('Partien konnten nicht geladen werden:', error));
      return undefined;
    }
    return state.resultTasks.find(task => String(task.match_id) === String(matchId)) || null;
  }

  function focusPendingAccountMatch() {
    if (!pendingAccountMatchFocus) return;
    if (!document.getElementById('auth-dialog')?.open || getAccountTab() !== 'games') {
      pendingAccountMatchFocus = null;
      return;
    }
    if (state.playerToolsLoading) return;
    const card = document.querySelector(`[data-result-task-match="${CSS.escape(pendingAccountMatchFocus)}"]`);
    if (!card) {
      // Ohne geladene Aufgaben wird später erneut gesucht; danach fehlt die Partie tatsächlich.
      if (!state.playerToolsReady && !state.playerToolsError) return;
      pendingAccountMatchFocus = null;
      if (state.playerToolsReady) setAuthMessage('Diese Partie steht gerade nicht in deinen Kontoaufgaben.');
      return;
    }
    pendingAccountMatchFocus = null;
    const scheduleToggle = card.querySelector('[data-match-schedule-toggle]');
    const scheduleForm = card.querySelector('.match-schedule-form');
    if (scheduleToggle && scheduleForm?.hidden) {
      scheduleForm.hidden = false;
      scheduleToggle.textContent = 'Termin schließen';
      scheduleRacketCheck(scheduleForm);
    }
    card.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const control = (scheduleForm && !scheduleForm.hidden && scheduleForm.querySelector('[type="submit"]'))
      || card.querySelector('[data-result-confirm]')
      || card.querySelector('[data-result-score]');
    control?.focus({ preventScroll: true });
  }

  function publishAuthenticatedPlayer() {
    const playerId = state.profile?.player_id || null;
    if (typeof window.PadelLigaSetAuthenticatedPlayer === 'function') {
      window.PadelLigaSetAuthenticatedPlayer(playerId);
      return;
    }
    window.dispatchEvent(new CustomEvent('padel:authenticated-player', {
      detail: { playerId }
    }));
  }

  function publishOfficialResultChange(matchId = null) {
    window.dispatchEvent(new CustomEvent('padel:official-result-changed', {
      detail: { matchId }
    }));
  }

  function isMissingAppRoleColumn(error) {
    const message = `${error?.message || ''} ${error?.details || ''}`.toLowerCase();
    return message.includes('app_role') && (
      message.includes('does not exist')
      || message.includes('not found')
      || error?.code === '42703'
      || error?.code === 'PGRST204'
    );
  }

  function renderAuthButton() {
    const button = document.getElementById('auth-button');
    if (!button || !state.sessionChecked) return;

    const isLoggedIn = Boolean(state.session?.user);
    const displayName = getProfileDisplayName();
    const groupCounts = getResultTaskGroupCounts();
    const taskCount = isLoggedIn ? groupCounts.review + groupCounts.past
      + state.courtCancellationTasks.length
      + Number(window.PadelLiveTicker?.pendingTaskCount || 0) : 0;
    const label = button.querySelector('.auth-button-label');
    const badge = button.querySelector('.auth-task-badge');
    label.textContent = isLoggedIn ? 'Konto' : 'Login';
    label.hidden = false;
    badge.textContent = taskCount || '';
    badge.hidden = !taskCount;
    window.PadelGlobalActions?.setAccountTaskCount(taskCount);
    button.classList.remove('is-auth-pending');
    button.classList.toggle('is-authenticated', isLoggedIn);
    button.classList.toggle('secondary-button', isLoggedIn);
    button.classList.toggle('primary-button', !isLoggedIn);
    button.setAttribute('aria-label', isLoggedIn ? `Konto von ${displayName} öffnen` : 'Einloggen');
    button.title = isLoggedIn ? displayName : '';
    renderMenuAccount(taskCount);
    renderAccountSectionNav();
  }

  // Der mobile Einstieg „Konto“ führt Admins zu den Admin-Werkzeugen.
  function renderMenuAccount(taskCount = 0) {
    const isLoggedIn = Boolean(state.session?.user);
    const playerId = isPlayerAccount() ? state.profile?.player_id || '' : '';
    const profileRow = document.querySelector('[data-menu-account-profile]');
    if (profileRow) {
      profileRow.hidden = !isLoggedIn;
      profileRow.disabled = !playerId;
      profileRow.setAttribute('aria-label', playerId ? `Spielerprofil von ${getProfileDisplayName()} öffnen` : getProfileDisplayName());
      profileRow.querySelector('[data-menu-account-name]').textContent = isLoggedIn ? getProfileDisplayName() : '';
      profileRow.querySelector('[data-menu-account-email]').textContent = state.session?.user?.email || '';
      const image = profileRow.querySelector('[data-menu-account-image]');
      const emoji = profileRow.querySelector('[data-menu-account-emoji]');
      const profileEmoji = (window.PADEL_PLAYERS || []).find(player => player.id === playerId)?.profileEmoji;
      emoji.textContent = ['👨', '👩'].includes(profileEmoji) ? profileEmoji : '👤';
      if (playerId && window.PadelPlayerImages) {
        if (image.dataset.playerImage !== playerId) {
          image.dataset.playerImage = playerId;
          image.dataset.playerImageVariant = 'profile';
        }
        window.PadelPlayerImages.apply(profileRow);
      } else {
        delete image.dataset.playerImage;
        image.removeAttribute('src');
        image.hidden = true;
      }
      emoji.hidden = !image.hidden;
    }
    document.querySelectorAll('[data-menu-account-tab]').forEach(row => {
      row.hidden = !isLoggedIn || (row.dataset.menuAccountTab === 'profile' && state.profile?.app_role !== 'admin');
    });
    const count = document.querySelector('[data-menu-account-count]');
    if (count) {
      count.textContent = taskCount || '';
      count.hidden = !isLoggedIn || !taskCount;
    }
  }

  async function openOwnPlayerProfile(playerId) {
    if (!playerId) return;
    closeAuthDialog();
    if (typeof window.PadelLigaOpenPlayerProfile === 'function') {
      await window.PadelLigaOpenPlayerProfile(playerId, document.querySelector('[data-menu-account-profile]:not([hidden])') || document.querySelector('[data-auth-open]'));
    } else {
      const seasonId = window.PadelSeasonRouting?.getRequestedSeasonId();
      const ligaUrl = window.PadelSeasonRouting?.getSeasonUrl(seasonId, 'league') || new URL('../', window.location.href);
      ligaUrl.searchParams.set('spielerprofil', playerId);
      window.location.assign(ligaUrl);
    }
  }

  function renderAuthState() {
    renderAuthButton();
    const guestView = document.getElementById('auth-guest-view');
    const accountView = document.getElementById('auth-account-view');
    const passwordView = document.getElementById('auth-password-view');
    const confirmationView = document.getElementById('auth-confirmation-view');
    if (!guestView || !accountView || !passwordView || !confirmationView) return;
    renderCourtAccessHealth();

    const isLoggedIn = Boolean(state.session?.user);
    const isAdmin = isLoggedIn && state.profile?.app_role === 'admin';
    for (const element of document.querySelectorAll('[data-account-admin], #account-profile-tab')) {
      element.hidden = !isAdmin;
    }
    if (!isAdmin) closePlayerInviteDialog();
    const isConfirmingLink = Boolean(state.confirmationUrl);
    const isSettingPassword = isLoggedIn && ['invite', 'recovery', 'change'].includes(state.passwordFlow);
    const wasAccountHidden = accountView.hidden;
    const displayName = getProfileDisplayName();
    guestView.hidden = isLoggedIn || isConfirmingLink;
    accountView.hidden = !isLoggedIn || isSettingPassword || isConfirmingLink;
    passwordView.hidden = !isSettingPassword;
    confirmationView.hidden = !isConfirmingLink;

    if (isConfirmingLink) {
      const confirmationContent = {
        signup: {
          title: 'E-Mail-Adresse bestätigen',
          copy: 'Bestätige jetzt deine E-Mail-Adresse. Der eigentliche Einmal-Link wird erst durch deinen Klick verwendet.',
          button: 'E-Mail-Adresse bestätigen'
        },
        recovery: {
          title: 'Passwort zurücksetzen',
          copy: 'Öffne jetzt den geschützten Einmal-Link, um anschließend ein neues Passwort festzulegen.',
          button: 'Weiter zum neuen Passwort'
        },
        invite: {
          title: 'Spielerzugang einrichten',
          copy: 'Bestätige jetzt deine Einladung. Der eigentliche Einmal-Link wird erst durch deinen Klick verwendet.',
          button: 'Einladung bestätigen'
        },
        email_change: {
          title: 'E-Mail-Adresse ändern',
          copy: 'Bestätige jetzt die Änderung deiner E-Mail-Adresse. Der eigentliche Einmal-Link wird erst durch deinen Klick verwendet.',
          button: 'Änderung bestätigen'
        }
      }[state.confirmationPurpose] || {
        title: 'Link bestätigen',
        copy: 'Öffne jetzt den geschützten Einmal-Link.',
        button: 'Weiter'
      };
      document.getElementById('auth-confirmation-title').textContent = confirmationContent.title;
      document.getElementById('auth-confirmation-copy').textContent = confirmationContent.copy;
      document.querySelector('[data-auth-confirmation-continue]').textContent = confirmationContent.button;
    }

    if (isSettingPassword) {
      const isChangingPassword = state.passwordFlow === 'change';
      document.getElementById('auth-password-title').textContent = isChangingPassword ? 'Passwort ändern' : 'Passwort festlegen';
      document.getElementById('auth-password-copy').textContent = isChangingPassword
        ? 'Bestätige dein aktuelles Passwort und lege ein neues mit mindestens 8 Zeichen fest.'
        : 'Lege ein persönliches Passwort mit mindestens 8 Zeichen fest.';
      const currentPasswordField = document.querySelector('[data-current-password-field]');
      const currentPasswordInput = currentPasswordField?.querySelector('input');
      if (currentPasswordField) currentPasswordField.hidden = !isChangingPassword;
      if (currentPasswordInput) currentPasswordInput.required = isChangingPassword;
      const cancelButton = document.querySelector('[data-password-change-cancel]');
      if (cancelButton) cancelButton.hidden = !isChangingPassword;
    }

    const dialog = document.getElementById('auth-dialog');
    dialog?.setAttribute('aria-labelledby', isConfirmingLink
      ? 'auth-confirmation-title'
      : isSettingPassword ? 'auth-password-title' : isLoggedIn ? 'account-display-name' : 'auth-dialog-title');

    if (isLoggedIn) {
      document.getElementById('account-display-name').textContent = displayName;
      document.getElementById('account-email').textContent = state.session.user.email || '';
      const showPlayerArea = isPlayerAccount() && state.extendedPlayerFeatures;
      const playerArea = document.getElementById('account-player-area');
      if (playerArea) playerArea.hidden = !showPlayerArea;
      const gamesHelp = document.querySelector('[data-account-games-help]');
      if (gamesHelp) gamesHelp.hidden = !showPlayerArea;
      const trainingButton = document.querySelector('[data-training-toggle]');
      if (trainingButton) {
        trainingButton.hidden = !showPlayerArea;
        trainingButton.disabled = state.playerToolsLoading || !state.playerToolsReady;
      }
      const resultScopeToggle = document.querySelector('[data-account-result-scope-toggle]');
      if (resultScopeToggle) {
        resultScopeToggle.hidden = state.profile?.app_role !== 'admin';
        resultScopeToggle.querySelectorAll('[data-account-result-scope]').forEach(button => {
          const isActive = button.dataset.accountResultScope === state.resultTaskScope;
          button.classList.toggle('active', isActive);
          button.setAttribute('aria-pressed', String(isActive));
        });
      }
      const gamesEmpty = document.getElementById('account-games-empty');
      if (gamesEmpty) gamesEmpty.hidden = showPlayerArea;
      const playerProfileButton = document.querySelector('[data-account-player-profile]');
      if (playerProfileButton) {
        playerProfileButton.hidden = !isPlayerAccount() || !state.profile?.player_id;
        if (state.profile?.player_id) playerProfileButton.dataset.playerId = state.profile.player_id;
        else delete playerProfileButton.dataset.playerId;
      }
      renderAccountTabs();
      // Tipper bekommen nur die Tipp-Erinnerung. Der Kalender gehört zu den eigenen Partien.
      const isTipperAccount = state.profile?.app_role === 'tipper';
      const calendarSettings = document.querySelector('[data-account-calendar-settings]');
      if (calendarSettings) calendarSettings.hidden = isTipperAccount;
      document.querySelectorAll('[data-email-notification]').forEach(input => {
        const key = input.dataset.emailNotification;
        const row = input.closest('.account-setting-row');
        if (row) row.hidden = (isTipperAccount && key !== 'predictionReminder')
          || (key === 'calendarExtraTime' && (!state.calendarExtraTimeSupported || !state.profile?.player_id))
          || (key === 'hallCodeMail' && (!state.hallCodeMailSupported || !state.profile?.player_id));
        input.checked = Boolean(state.notificationPreferences[key]);
        input.disabled = !state.notificationPreferencesReady || !state.notificationPreferencesAvailable;
      });
      renderBrandingPreview();
      renderProfileImageSettings();
      renderPlayTimeSetting();
      const settingsMessage = document.querySelector('[data-account-settings-message]');
      if (settingsMessage && !state.notificationPreferencesAvailable) {
        settingsMessage.textContent = 'Die E-Mail- und Kalendereinstellungen sind gerade nicht verfügbar.';
        settingsMessage.className = 'auth-message account-settings-message error';
      }
    }
    renderPlayerAbsences();
    renderAccountSectionNav();
    syncAccountPresentation();
    if (accountDesktop.matches && dialog?.open && wasAccountHidden && !accountView.hidden) {
      if (getAccountTab() === 'settings') scrollToAccountHeading('account-settings-title');
      else dialog.querySelector('.dialog-card').scrollTop = 0;
    }
  }

  function renderBrandingPreview() {
    const preview = window.PadelBrandingPreview;
    const section = document.querySelector('[data-account-branding]');
    const options = document.querySelector('[data-account-branding-options]');
    const randomChoice = document.querySelector('[data-account-branding-random]');
    if (!section || !options) return;
    section.hidden = !preview;
    if (section.hidden) return;
    if (randomChoice) randomChoice.checked = preview.isRandom();
    if (options.childElementCount) {
      options.querySelectorAll('[data-account-branding-choice]').forEach(input => {
        input.checked = preview.isSelected(input.value);
      });
      return;
    }
    options.innerHTML = preview.brandings.map(branding => {
      const colors = Object.entries(branding.colors).map(([key, value]) => `--wf-${key}: ${value}`).join('; ');
      return `<label class="account-branding-option">
        <span class="account-branding-wireframe" style="${escapeHtml(colors)}" aria-hidden="true">
          <span class="wf-header"><span class="wf-logo"></span><span class="wf-menu"><span></span><span></span><span class="wf-pill"></span></span></span>
          <span class="wf-hero"><span class="wf-title"></span><span class="wf-line short"></span></span>
          <span class="wf-tabs"><span class="active"></span><span></span><span></span></span>
          <span class="wf-cards">
            <span class="wf-card"><span class="wf-line"></span><span class="wf-line short"></span><span class="wf-button"></span></span>
            <span class="wf-card"><span class="wf-line"></span><span class="wf-line"></span><span class="wf-line short"></span></span>
          </span>
        </span>
        <span class="account-branding-caption">
          <span><strong>${escapeHtml(branding.label)}</strong></span>
          <input class="account-branding-check" type="checkbox" value="${escapeHtml(branding.name)}" data-account-branding-choice${preview.isSelected(branding.name) ? ' checked' : ''}>
        </span>
      </label>`;
    }).join('');
  }

  function formatTaskDate(dateValue, timeValue) {
    if (!dateValue) return 'Termin noch offen';
    const date = new Date(`${dateValue}T12:00:00`);
    const label = Number.isNaN(date.getTime())
      ? dateValue
      : new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
    const time = String(timeValue || '').slice(0, 5).replace('.', ':');
    return `${label}${time ? ` · ${time} Uhr` : ''}`;
  }

  function formatMatchAt(value) {
    const { date, time } = getBerlinMatchAtParts(value);
    return formatTaskDate(date, time);
  }

  function getTodayInputValue() {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60_000;
    return new Date(now.getTime() - offset).toISOString().slice(0, 10);
  }

  function getResultFormDate(task) {
    return getBerlinMatchAtParts(task.proposed_match_at || task.match_at).date || getTodayInputValue();
  }

  function getResultFormTime(task) {
    const stored = getBerlinMatchAtParts(task.proposed_match_at || task.match_at).time;
    if (stored) return stored;
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }

  const UNCHANGED_PROPOSAL_MESSAGE = 'Das entspricht dem bestehenden Vorschlag. Bitte bestätige das Ergebnis stattdessen.';

  function isUnchangedResultProposal(task, resultDetails, actualSets, winner, playedOn, playedTime) {
    if (!task || task.task_type !== 'review') return false;
    const proposedTime = getBerlinMatchAtParts(task.proposed_match_at);
    return String(task.proposed_result || '').trim() === String(resultDetails || '').trim()
      && String(task.proposed_sets || '') === String(actualSets || '')
      && Number(task.proposed_winner) === Number(winner)
      && proposedTime.date === playedOn
      && proposedTime.time === String(playedTime || '').slice(0, 5);
  }

  function getTaskNumber(task) {
    return task.match_id.match(/\d+$/)?.[0] || task.match_id;
  }

  function getTaskMatchLabel(task) {
    if (task.display_label) return task.display_label;
    const number = getTaskNumber(task);
    switch (task.competition_stage) {
      case 'quarterfinal': return `Viertelfinale ${number}`;
      case 'semifinal': return `Halbfinale ${number}`;
      case 'final_four': return `Final Four ${number}`;
      case 'final': return 'Finale';
      default: return `Partie ${number}`;
    }
  }

  function getTaskLeagueLabel(task) {
    return task.league_label || task.league_id || 'Liga';
  }

  function parseScorePair(value) {
    const match = String(value || '').trim().match(/^(\d+)\s*:\s*(\d+)$/);
    return match ? [Number(match[1]), Number(match[2])] : [];
  }

  function parseResultScores(resultDetails) {
    const [regularPart = '', matchTiebreakPart = ''] = String(resultDetails || '').split(/\s*[–-]\s*/, 2);
    const sets = regularPart
      .split(/\s*,\s*/)
      .filter(Boolean)
      .slice(0, 2)
      .map(part => {
        const match = part.match(/^\s*(\d+)\s*:\s*(\d+)(?:\s*\(\s*(\d+)\s*:\s*(\d+)\s*\))?\s*$/);
        return match ? {
          score: [Number(match[1]), Number(match[2])],
          tiebreak: match[3] === undefined ? [] : [Number(match[3]), Number(match[4])]
        } : { score: [], tiebreak: [] };
      });
    return {
      sets,
      matchTiebreak: parseScorePair(matchTiebreakPart)
    };
  }

  function hasSplitFirstTwoSets(scores) {
    return scores.length >= 2
      && scores.slice(0, 2).every(score => score.every(Number.isInteger) && score[0] !== score[1])
      && (scores[0][0] > scores[0][1]) !== (scores[1][0] > scores[1][1]);
  }

  function renderScorePair(label, kind, setIndex, score = [], disabled = false, required = false) {
    return `<div class="score-counter-pair">
      ${[1, 2].map((team, teamIndex) => `<div class="score-counter-field">
        <button class="score-counter-step" type="button" tabindex="-1" data-result-score-step="-1" aria-label="${label}, Team ${team}: eins abziehen"${disabled ? ' disabled' : ''}>−</button>
        <input
          type="text"
          inputmode="numeric"
          pattern="[0-9]*"
          maxlength="2"
          autocomplete="off"
          ${required ? 'required' : ''}
          name="${kind}_${setIndex}_${teamIndex}"
          data-result-score
          data-score-kind="${kind}"
          data-score-set="${setIndex}"
          data-score-team="${teamIndex}"
          value="${score[teamIndex] ?? ''}"
          aria-label="${label}, Team ${team}"
          ${disabled ? 'disabled' : ''}
        >
        <button class="score-counter-step" type="button" tabindex="-1" data-result-score-step="1" aria-label="${label}, Team ${team}: eins addieren"${disabled ? ' disabled' : ''}>+</button>
      </div>`).join('<span class="score-counter-separator">:</span>')}
    </div>`;
  }

  function renderScoreCounters(resultDetails = '', format = 'best-of-three') {
    const values = parseResultScores(resultDetails);
    const regularSetCount = format === 'single-set' ? 1 : 2;
    const regularScores = values.sets.map(set => set.score);
    const decisionEnabled = format !== 'single-set' && hasSplitFirstTwoSets(regularScores);
    return `<div class="result-score-entry">
      ${Array.from({ length: regularSetCount }, (_, setIndex) => {
        const set = values.sets[setIndex] || { score: [], tiebreak: [] };
        const label = format === 'single-set' ? 'Satz' : `Satz ${setIndex + 1}`;
        const needsTiebreak = Math.max(...set.score) === 7 && Math.min(...set.score) === 6;
        return `<div class="result-score-set" data-result-regular-set="${setIndex}">
          ${format === 'single-set' ? '<span class="result-score-label">Satz</span>' : ''}
          ${renderScorePair(label, 'set', setIndex, set.score, false, true)}
          <div class="result-score-tiebreak" data-result-set-tiebreak="${setIndex}" ${needsTiebreak ? '' : 'hidden'}>
            <span class="result-score-label">Satz-Tiebreak</span>
            ${renderScorePair(`${label}, Satz-Tiebreak`, 'set-tiebreak', setIndex, set.tiebreak, !needsTiebreak, needsTiebreak)}
          </div>
        </div>`;
      }).join('')}
      ${format === 'single-set' ? '' : `<div class="result-score-set" data-result-decision>
        ${renderScorePair('Match-Tiebreak', 'match-tiebreak', 0, values.matchTiebreak, !decisionEnabled, decisionEnabled)}
      </div>`}
    </div>`;
  }

  function renderTaskTeamLabel(label, authenticatedPlayerName) {
    const normalizedAuthenticatedName = String(authenticatedPlayerName || '').trim().toLocaleLowerCase('de-DE');
    return String(label || '')
      .split(' / ')
      .map(playerName => {
        const escapedName = escapeHtml(playerName);
        const isAuthenticatedPlayer = normalizedAuthenticatedName
          && playerName.trim().toLocaleLowerCase('de-DE') === normalizedAuthenticatedName;
        return `<span class="match-player${isAuthenticatedPlayer ? ' viewer-player' : ''}">${escapedName}</span>`;
      })
      .join('<span class="team-sep">&amp;</span>');
  }

  function renderTaskMatchup(task) {
    const authenticatedPlayerName = state.profile?.player_id
      ? getPlayerName(state.profile.player_id)
      : '';
    return `<div class="account-task-matchup">
      <div class="match-team">${renderTaskTeamLabel(task.team_one_label, authenticatedPlayerName)}</div>
      <span>vs.</span>
      <div class="match-team">${renderTaskTeamLabel(task.team_two_label, authenticatedPlayerName)}</div>
    </div>`;
  }

  function leaguePlayerName(id) {
    return state.players.find(p=>p.id===id)?.display_name || id;
  }

  function renderLeagueActions() {
    const me=state.profile?.player_id;
    const action=(code,label,season,match='',owner='')=>
      `<button type="button" class="secondary-button" data-league-action="${code}" data-season="${escapeHtml(season)}"
        data-fixture="${escapeHtml(match)}" data-owner="${escapeHtml(owner)}">${label}</button>`;
    return state.leagues.map(d=>{
      const cards=[];
      if(!d.released) {
        const deadline=d.state==='offered'?d.expires:d.deadline;
        const eligible=!deadline || Date.parse(deadline)>Date.now();
        const text=d.notice || ({invited:'Du bist eingeladen.',waiting:'Angemeldet · Platzvergabe steht aus.',
          confirmed:'Du hast einen Startplatz.'}[d.state] || 'Offene Anmeldung');
        const joined=['confirmed','waiting'].includes(d.state);
        cards.push(`<article class="account-task-card"><strong>${escapeHtml(d.title)}</strong><p>${escapeHtml(text)}
          ${deadline?' · bis '+escapeHtml(formatMatchAt(deadline)):''}</p><div class="result-entry-buttons">
          ${eligible&&!joined&&(d.state!=='left'||d.open)?action('join','Verbindlich zusagen',d.id):''}
          ${joined||['invited','offered'].includes(d.state)?action('leave',joined?'Abmelden':'Absagen',d.id):''}</div></article>`);
      }
      for(const m of d.fixtures) {
        if(m.result||m.cancelled||!m.slots) continue;
        const involved=m.slots.some(s=>s.owner_id===me && s.state==='regular');
        for(const s of m.slots) {
          const offer=s.state==='open'&&!m.slots.some(p=>[p.owner_id,p.helper].includes(me));
          if(!offer && !(s.state==='offered'&&involved)) continue;
          cards.push(`<article class="account-task-card"><strong>${escapeHtml(d.title+' · '+m.label)}</strong>
            <p>${escapeHtml(m.teams)}</p><p>${escapeHtml((offer?'Aushilfe gesucht':leaguePlayerName(s.helper))+' für '+leaguePlayerName(s.owner_id))}</p>
            ${action(offer?'offer':'accept',offer?'Ich helfe aus':'Aushilfe bestätigen',d.id,m.id,s.owner_id)}</article>`);
        }
      }
      return cards.join('');
    }).join('');
  }

  function lateHelper(task) {
    const {fixture,league}=task;
    if(!fixture?.slots || state.profile?.app_role==='admin') return '';
    const options=ids=>ids.map(value=>({value,label:leaguePlayerName(value)}));
    const owners=fixture.slots.filter(s=>s.owner_id!==state.profile?.player_id&&['regular','open'].includes(s.state));
    if(!owners.length) return '';
    const available=league.players.filter(id=>!fixture.slots.some(s=>[s.owner_id,s.helper].includes(id)));
    return `<details><summary>Aushilfe nachtragen</summary>
      ${renderTrainingPicker({name:'absent',label:'Ausfall',value:'',menuId:'absent-'+task.match_id,
        options:[{value:'',label:'Kein Ausfall'},...options(owners.map(s=>s.owner_id))]})}
      ${renderTrainingPicker({name:'substitute',label:'Aushilfe',value:'',menuId:'sub-'+task.match_id,
        options:[{value:'',label:'Gast'},...options(available)]})}
      <label>Name bei Gast<input type="text" name="guestName" maxlength="60"></label>
      <p>Die Gegenseite bestätigt die Aushilfe zusammen mit dem Ergebnis.</p></details>`;
  }

  function renderResultForm(task, counter = false, collapsed = false, allowUnschedule = false, allowCancel = false) {
    const initialResult = counter ? task.proposed_result : '';
    const matchFormat = task.match_format || 'best-of-three';
    return `<form class="result-entry-form ${counter ? 'is-counterproposal' : ''}" data-result-submit="${escapeHtml(task.match_id)}" data-result-format="${escapeHtml(matchFormat)}" ${counter || collapsed ? 'hidden' : ''}>
      <div class="result-entry-timing">
        <label>
          <span>Datum</span>
          <span class="datetime-input-shell" data-datetime-field data-datetime-hint="TT.MM.JJJJ"><input type="date" name="playedOn" required max="${getTodayInputValue()}" value="${escapeHtml(getResultFormDate(task))}"></span>
        </label>
        <div class="schedule-time-label" role="group" aria-label="Uhrzeit">
          <span>Uhrzeit</span>
          ${renderScheduleTimeField('playedTime', getResultFormTime(task))}
        </div>
      </div>
      ${!counter && task.fixture ? lateHelper(task) : ''}
      ${renderScoreCounters(initialResult, matchFormat)}
      <div class="result-entry-actions">
        <div class="result-entry-summary" data-result-summary aria-live="polite">Satzergebnis wird automatisch berechnet.</div>
        <div class="result-entry-buttons">
          ${allowCancel ? renderCancelMatchButton(task) : ''}
          ${allowUnschedule ? `<button class="secondary-button" type="button" data-match-unschedule="${escapeHtml(task.match_id)}">Termin löschen</button>` : ''}
          <button class="primary-button" type="submit">${state.profile?.app_role === 'admin' ? 'Ergebnis eintragen' : counter ? 'Alternative senden' : 'Zur Bestätigung senden'}</button>
        </div>
      </div>
    </form>`;
  }

  function courtBookingWindowAttributes(booking) {
    if (!booking) return '';
    const from = getBerlinMatchAtParts(booking.starts_at).time;
    const until = getBerlinMatchAtParts(booking.ends_at).time;
    return from && until
      ? ` data-court-booking-from="${escapeHtml(from)}" data-court-booking-until="${escapeHtml(until)}" data-court-booking-number="${escapeHtml(getBookedCourtNumber(booking.court_name))}"`
      : '';
  }

  function renderScheduleForm(task, collapsed = false, allowCancel = false) {
    const matchTime = getBerlinMatchAtParts(task.match_at);
    const linkedBooking = state.courtBookings.find(booking => booking.match_id === task.match_id);
    return `<form class="match-schedule-form" data-match-schedule="${escapeHtml(task.match_id)}" ${collapsed ? 'hidden' : ''}>
      <input type="hidden" name="courtBookingId" value="${linkedBooking?.booking_id || ''}">
      <div class="result-entry-timing">
        <label>
          <span>Datum</span>
          <span class="datetime-input-shell" data-datetime-field data-datetime-hint="TT.MM.JJJJ"><input type="date" name="scheduledDate" required value="${escapeHtml(matchTime.date || '')}"></span>
        </label>
        <div class="schedule-time-label" role="group" aria-label="Uhrzeit">
          <span>Uhrzeit</span>
          ${renderScheduleTimeField('scheduledTime', matchTime.time)}
        </div>
      </div>
      <div class="racket-check" data-racket-check${courtBookingWindowAttributes(linkedBooking)} role="status" aria-live="polite" hidden></div>
      <div class="match-schedule-actions">
        ${allowCancel ? renderCancelMatchButton(task) : ''}
        <button class="secondary-button" type="button" data-court-match-open="${escapeHtml(task.match_id)}">Freie Plätze prüfen</button>
        <button class="${task.match_at ? 'secondary-button' : 'primary-button'}" type="submit">${task.match_at ? 'Termin speichern' : 'Terminieren'}</button>
      </div>
    </form>`;
  }

  function renderResultTaskStatus(task) {
    if (task.task_type === 'completed') return '<span class="account-task-status is-complete">Bestätigt</span>';
    if (task.task_type === 'waiting') return '<span class="account-task-status">Auf Bestätigung warten</span>';
    if (task.task_type === 'review') return '<span class="account-task-status is-open">Zu bestätigen</span>';
    return isResultTaskOpen(task)
      ? '<span class="account-task-status is-open">Offen</span>'
      : `<span class="account-task-status">${task.match_at ? 'Terminiert' : 'Geplant'}</span>`;
  }

  function renderCancelMatchButton(task) {
    if (state.profile?.app_role !== 'admin' || task.competition_stage !== 'league') return '';
    return `<button class="secondary-button match-cancel-button" type="button" data-match-cancel="${escapeHtml(task.match_id)}">Nicht werten</button>`;
  }

  function renderProposedResult(task, ownProposal = false) {
    const pending=task.fixture?.slots?.find(s=>s.state==='pending');
    return `<div class="result-proposal">
      ${pending?'<strong>Aushilfe · '+escapeHtml((pending.guest||leaguePlayerName(pending.helper))+' für '+leaguePlayerName(pending.owner_id))+'</strong>':''}
      <span>${ownProposal ? 'Dein Vorschlag' : 'Vorschlag des anderen Teams'}<br>${escapeHtml(formatMatchAt(task.proposed_match_at))}</span>
      <strong>${escapeHtml(task.proposed_sets)} · ${escapeHtml(task.proposed_result)}</strong>
    </div>`;
  }

  function renderResultTaskBody(task, groupKey) {
    if (task.task_type === 'completed') {
      return `<div class="result-proposal">
        <span>Bestätigtes Ergebnis</span>
        <strong>${escapeHtml(task.official_sets)} · ${escapeHtml(task.official_result)}</strong>
      </div>`;
    }
    if (window.PadelLiveTicker?.isMatchLive(task.match_id)) {
      return `<div class="result-proposal">
          <span>Diese Partie wird gerade im Liveticker geführt.</span>
          <strong>LIVE</strong>
        </div>
        <div class="account-task-actions">
          <button class="secondary-button" type="button" data-live-open-match="${escapeHtml(task.match_id)}">Liveticker öffnen</button>
        </div>`;
    }
    if (task.task_type === 'waiting') {
      return `${renderProposedResult(task, true)}
        <div class="account-task-actions"><span class="hint account-waiting">Auf Bestätigung warten</span></div>`;
    }
    if (task.task_type === 'review') {
      return `${renderProposedResult(task)}
        <div class="account-task-actions result-review-actions">
          <button class="secondary-button" type="button" data-counterproposal-toggle="${escapeHtml(task.match_id)}">Alternative eingeben</button>
          <button class="primary-button" type="button" data-result-confirm="${task.proposal_id}">Ergebnis bestätigen</button>
        </div>
        ${renderResultForm(task, true)}`;
    }
    if (groupKey === 'planned') {
      return renderScheduleForm(task, false, true);
    }
    if (groupKey === 'future') {
      return `<div class="account-task-actions scheduled-result-actions">
          ${renderCancelMatchButton(task)}
          <button class="secondary-button" type="button" data-match-unschedule="${escapeHtml(task.match_id)}">Termin löschen</button>
          <button class="secondary-button" type="button" data-match-schedule-toggle="${escapeHtml(task.match_id)}">Termin ändern</button>
        </div>
        ${renderResultForm(task, false, true)}
        ${renderScheduleForm(task, true)}`;
    }
    if (groupKey === 'past') {
      return renderResultForm(task, false, false, true, true);
    }
    return renderResultForm(task, false, false, false, true);
  }

  function renderResultTaskCard(task, groupKey) {
    const isActionable = task.task_type === 'review' || groupKey === 'past';
    const isWaiting = task.task_type === 'waiting';
    const hasAuthenticatedPlayer = [1, 2].includes(Number(task.my_team));
    const linkedBooking = state.courtBookings.find(booking => booking.match_id === task.match_id);
    const startsAt = getMatchAtTimestamp(task.match_at);
    const court = getBookedCourtNumber(linkedBooking?.court_name);
    const canShowHallCode = groupKey === 'future' && task.task_type === 'enter' && startsAt > Date.now()
      && (hasAuthenticatedPlayer || state.profile?.app_role === 'admin')
      && /^H[1-4]$/.test(court) && Date.parse(linkedBooking.starts_at) === startsAt;
    return `<div class="result-task-wrap">
      <article class="account-task-card result-task-card${hasAuthenticatedPlayer ? ' has-authenticated-player' : ''}${isActionable ? ' is-actionable' : ''}${isWaiting ? ' is-waiting' : ''}" data-result-task-match="${escapeHtml(task.match_id)}">
        <div class="account-task-meta">
          <span class="match-meta">${escapeHtml(getTaskLeagueLabel(task))} · ${escapeHtml(getTaskMatchLabel(task))}</span>
          ${renderResultTaskStatus(task)}
        </div>
        ${renderTaskMatchup(task)}
        ${groupKey === 'future' ? `<div class="result-card-timing">${escapeHtml(formatMatchAt(task.proposed_match_at || task.match_at))}</div>` : ''}
        ${groupKey === 'future' ? `<div class="result-card-resources">
          <div class="racket-status" data-racket-status="match:${escapeHtml(task.match_id)}" data-racket-starts-at="${Date.parse(task.match_at) || 0}"${courtBookingWindowAttributes(linkedBooking)} hidden></div>
          ${linkedBooking ? '' : '<div class="court-booking-missing">Platzbuchung steht aus.</div>'}
          ${canShowHallCode ? `<div class="hall-code" data-hall-code-surface="account-match" data-hall-code-match="${escapeHtml(task.match_id)}" data-hall-code-court="${court}" data-hall-code-booking="${escapeHtml(linkedBooking.booking_id)}" data-hall-code-until="${startsAt}" role="status" aria-live="polite" hidden></div>` : ''}
        </div>` : ''}
        ${renderResultTaskBody(task, groupKey)}
        ${typeof window !== 'undefined' ? window.PadelLiveTicker?.renderGameAssignment(task.match_id) || '' : ''}
      </article>
    </div>`;
  }

  function renderResultTaskGroups(target, groups, trainingTasks = []) {
    if (!target) return;
    const groupedItems = groups.map(group => {
      const items = group.tasks.map(task => ({ kind: 'league', task }));
      if (group.key === 'review') {
        trainingTasks
          .filter(task => !isScheduledTrainingTask(task))
          .forEach((task, index) => items.push({ kind: 'training', task, index }));
      }
      if (group.key === 'past') {
        trainingTasks
          .filter(task => isScheduledTrainingDue(task))
          .forEach((task, index) => items.push({ kind: 'training-scheduled', task, index }));
      }
      if (group.key === 'future') {
        trainingTasks
          .filter(task => isScheduledTrainingTask(task) && !isScheduledTrainingDue(task))
          .forEach((task, index) => items.push({ kind: 'training-scheduled', task, index }));
      }
      if (group.key !== 'planned') {
        items.sort((first, second) => {
          const getItemTimestamp = item => item.kind.startsWith('training')
            ? getTrainingTaskTimestamp(item.task)
            : getMatchAtTimestamp(item.task.match_at);
          return getItemTimestamp(first) - getItemTimestamp(second);
        });
      }
      return { ...group, items };
    });
    target.innerHTML = groupedItems
      .filter(group => group.items.length || group.key === 'planned')
      .map(group => `<section class="match-group" data-result-task-group="${group.key}">
          <h3 id="account-games-${group.key}-title"><span>${escapeHtml(group.label)}</span></h3>
          ${group.items.length
            ? `<div class="account-task-list">${group.items.map(item => item.kind === 'training'
                ? renderTrainingTaskCard(item.task, item.index)
                : item.kind === 'training-scheduled'
                  ? renderScheduledTrainingTaskCard(item.task, group.key)
                : renderResultTaskCard(item.task, group.key)).join('')}</div>`
            : '<div class="hint">Derzeit keine Partie.</div>'}
        </section>`)
      .join('');
  }

  function renderResultTasks() {
    renderCourtMatchSelection();
    renderCourtBookingInbox();
    const target = document.getElementById('result-task-list');
    if (target && isPlayerAccount() && (state.playerToolsLoading || state.playerToolsError)) {
      target.setAttribute('aria-busy', String(state.playerToolsLoading));
      target.innerHTML = state.playerToolsLoading
        ? '<div class="hint" role="status">Partien werden geladen …</div>'
        : '<div class="hint" role="status">Partien konnten nicht geladen werden. <button class="text-link" type="button" data-account-tasks-retry>Erneut versuchen</button></div>';
      renderAccountSectionNav();
      return;
    }
    target?.setAttribute('aria-busy', 'false');
    const isAdmin = state.profile?.app_role === 'admin';
    const groups = getPlayerResultTaskGroups(getVisibleResultTasks(), Date.now(), isAdmin);
    const visibleTrainingTasks = state.trainingTasks.filter(isTrainingTaskVisible);
    renderResultTaskGroups(target, groups, visibleTrainingTasks);
    if (state.leagues?.length) target?.insertAdjacentHTML('afterbegin',renderLeagueActions());
    renderAccountSectionNav();
    visibleTrainingTasks.forEach(task => {
      if (isScheduledTrainingTask(task)) {
        const form = document.querySelector(`[data-training-scheduled="${CSS.escape(String(task.session_id))}"]`);
        if (form) {
          renderTrainingPlayerFields(task.player_ids, task.guest_names, form);
          if (isScheduledTrainingDue(task)) {
            renderTrainingRounds([], form, 1);
          }
          syncTrainingFormMode(form);
        }
        return;
      }
      if (!task.created_by_me) {
        const form = document.querySelector(`[data-training-alternative="${CSS.escape(String(task.session_id))}"]`);
        if (form) renderTrainingForm(task.player_ids, getTrainingRoundValues(task), form, task.guest_names);
      }
    });
    syncDateTimeHints(document.getElementById('result-task-list'));
    void loadRacketStatuses();
    if (document.getElementById('auth-dialog')?.open) void loadHallAccessCodes();
    maybeShowAccountTaskPrompt();
  }

  function courtSelectableTasks() {
    const isAdmin = state.profile?.app_role === 'admin';
    return getVisibleResultTasks().filter(task => task.task_type === 'enter'
      && (isAdmin || [1, 2].includes(Number(task.my_team)))
      && (!task.match_at || getMatchAtTimestamp(task.match_at) > Date.now()));
  }

  function canManageTraining(task) {
    return task.created_by_me || state.profile?.app_role === 'admin';
  }

  function courtSelectableTrainings(slot) {
    const playerId = state.profile?.player_id;
    return state.trainingTasks.filter(task => task.status === 'scheduled'
      && (canManageTraining(task) ? getTrainingTaskTimestamp(task, 0) > Date.now() : (
        slot?.reserved && slot.bookingId && playerId && task.player_ids.includes(playerId)
        && Date.parse(slot.start) > Date.now()
        && task.played_on === slot.date && String(task.display_time).slice(0, 5) === slot.time
        && !state.courtBookings.some(booking => String(booking.training_session_id) === String(task.session_id))
      )))
      .sort((a, b) => getTrainingTaskTimestamp(a) - getTrainingTaskTimestamp(b));
  }

  function courtBookingSlot(booking) {
    const parts = getBerlinMatchAtParts(booking.starts_at);
    return {
      id: `booking-${booking.booking_id}`,
      bookingId: Number(booking.booking_id),
      courtId: booking.court_resource_id || '',
      courtName: booking.court_name,
      date: parts.date,
      time: parts.time,
      start: booking.starts_at,
      end: booking.ends_at,
      duration: (Date.parse(booking.ends_at) - Date.parse(booking.starts_at)) / 60000,
      reserved: true
    };
  }

  function renderCourtMatchOptions() {
    const tasks = [...courtSelectableTasks()].sort((first, second) =>
      getTaskLeagueLabel(first).localeCompare(getTaskLeagueLabel(second), 'de', { numeric: true })
      || getTaskMatchLabel(first).localeCompare(getTaskMatchLabel(second), 'de', { numeric: true })
      || String(first.match_id).localeCompare(String(second.match_id), 'de', { numeric: true }));
    const authenticatedPlayerName = state.profile?.player_id
      ? getPlayerName(state.profile.player_id)
      : '';
    if (state.playerToolsError) {
      return '<p class="hint">Partien konnten nicht geladen werden. <button type="button" class="text-link" data-account-tasks-retry>Erneut versuchen</button></p>';
    }
    if (isPlayerAccount() && (state.playerToolsLoading || !state.playerToolsReady)) {
      return '<p class="hint">Partien werden geladen …</p>';
    }
    const trainings = courtSelectableTrainings(pendingCourtSlot);
    const trainingOptions = `<button type="button" class="secondary-button secondary-button--with-icon court-training-add" data-court-training-select="new">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14"></path><path d="M12 5v14"></path></svg>
        <span>Training hinzufügen</span>
      </button>`
      + trainings.map(task => `<button type="button" class="secondary-button match-card is-already-scheduled" data-court-training-select="${escapeHtml(task.session_id)}"${canManageTraining(task) ? '' : ` aria-pressed="${String(task.session_id) === pendingCourtSlot?.trainingToLinkId}"`}>
        <span class="account-task-meta"><span class="match-meta">Training · Partie ${escapeHtml(task.training_number || task.session_id)}</span><span class="account-task-status">${escapeHtml(formatTaskDate(task.played_on, task.display_time))}</span></span>
        <span class="match-team court-training-players">${task.player_ids.map(playerId => {
          const isAuthenticated = playerId === state.profile?.player_id;
          const isGuest = isTrainingGuestKey(playerId);
          return `<span class="match-player${isAuthenticated ? ' viewer-player' : ''}${isGuest ? ' is-guest' : ''}">${escapeHtml(getPlayerName(playerId, task.guest_names, task.player_ids))}</span>`;
        }).join('')}</span>
      </button>`).join('');
    return trainingOptions + tasks.map(task => `<button type="button" class="secondary-button match-card${task.match_at ? ' is-already-scheduled' : ''}" data-court-match-select="${escapeHtml(task.match_id)}">
        <span class="account-task-meta">
          <span class="match-meta">${escapeHtml(getTaskLeagueLabel(task))} · ${escapeHtml(getTaskMatchLabel(task))}</span>
          <span class="account-task-status">${task.match_at ? escapeHtml(formatMatchAt(task.match_at)) : 'Nicht terminiert'}</span>
        </span>
        <span class="account-task-matchup">
          <span class="match-team">${renderTaskTeamLabel(task.team_one_label, authenticatedPlayerName)}</span>
          <span>vs.</span>
          <span class="match-team">${renderTaskTeamLabel(task.team_two_label, authenticatedPlayerName)}</span>
        </span>
      </button>`).join('');
  }

  function renderCourtBookingInbox() {
    const panel = document.getElementById('court-booking-inbox');
    if (!panel) return;
    const bookings = state.courtBookings.filter(booking => !booking.match_id && !booking.training_session_id && Date.parse(booking.ends_at) > Date.now());
    const isChoosingMatch = Boolean(pendingCourtSlot?.reserved && !replacementCancellationTask);
    const trainingToLink = isChoosingMatch && pendingCourtSlot.trainingToLinkId
      ? courtSelectableTrainings(pendingCourtSlot).find(task => String(task.session_id) === pendingCourtSlot.trainingToLinkId)
      : null;
    panel.hidden = !state.session?.user || (!bookings.length && !replacementCancellationTask && !isChoosingMatch);
    if (panel.hidden) return;
    panel.innerHTML = `<h3>${replacementCancellationTask ? 'Neue Platzbuchung zuordnen' : 'Gebuchte Plätze'}</h3>
      ${replacementCancellationTask
        ? `<p class="hint">Wähle die Ersatzbuchung für ${escapeHtml(getTaskLeagueLabel(replacementCancellationTask))} · ${escapeHtml(getTaskMatchLabel(replacementCancellationTask))}. Erst „Termin speichern“ übernimmt sie für die Partie.</p>`
        : `<p class="hint">${isChoosingMatch ? 'Wähle das passende Training oder die passende Partie für diese Buchung.' : 'Diese Zeiten wurden durch eine eingegangene Buchungsbestätigung erkannt.'}</p>`}
      <div class="court-account-selection-options">${bookings.length ? bookings.map(booking => `<button type="button" class="secondary-button" data-court-booking-select="${booking.booking_id}" aria-pressed="${Number(booking.booking_id) === Number(pendingCourtSlot?.bookingId)}"><span class="court-booking-time">${escapeHtml(formatMatchAt(booking.starts_at))}–${escapeHtml(getBerlinMatchAtParts(booking.ends_at).time)} Uhr</span><strong class="court-booking-court">${escapeHtml(booking.court_name)}</strong></button>`).join('') : '<p class="hint">Noch keine neue Buchungsbestätigung eingegangen.</p>'}</div>
      ${isChoosingMatch ? `<div class="court-booking-match-selection">
          <div class="heading-row heading-row--between">
            <h4>Training oder Partie auswählen</h4>
            <button type="button" class="text-link" data-court-selection-cancel>Auswahl verwerfen</button>
          </div>
          <div class="court-account-selection-options">${renderCourtMatchOptions()}</div>
          ${trainingToLink ? '<button type="button" class="primary-button" data-court-training-link>Platzbuchung verknüpfen</button>' : ''}
        </div>` : ''}
      ${replacementCancellationTask ? '<button type="button" class="text-link" data-court-replacement-cancel>Abbrechen</button>' : ''}`;
  }

  function renderCourtMatchSelection() {
    const panel = document.getElementById('court-match-selection');
    if (!panel) return;
    panel.hidden = !pendingCourtSlot || !state.session?.user || pendingCourtSlot.reserved;
    if (pendingCourtSlot?.reserved && state.session?.user) {
      renderCourtBookingInbox();
    }
    if (panel.hidden) return;
    const duration = pendingCourtSlot.duration || 60;
    panel.innerHTML = `<h3>Für welche Partie möchtest du diese Zeit übernehmen?</h3>
      <p class="hint">${escapeHtml(pendingCourtSlot.date.split('-').reverse().join('.'))} · ${escapeHtml(pendingCourtSlot.time)} Uhr · ${escapeHtml(duration)} Minuten. ${pendingCourtSlot.reserved ? `Der Platz ${escapeHtml(pendingCourtSlot.courtName || '')} ist bereits gebucht.` : 'Der Platz ist dadurch nicht reserviert.'}</p>
      <div class="court-account-selection-options">${renderCourtMatchOptions()}</div>
      <button type="button" class="text-link" data-court-selection-cancel>Auswahl verwerfen</button>`;
  }

  function applyCourtSlot(matchId, slot) {
    if (!courtSelectableTasks().some(task => task.match_id === matchId) || Date.parse(slot.start) <= Date.now()) {
      setAuthMessage('Die Zeit kann dieser Partie nicht mehr zugewiesen werden. Bitte prüfe die Auswahl erneut.', 'error');
      return;
    }
    const form = document.querySelector(`[data-match-schedule="${CSS.escape(matchId)}"]`);
    if (!form) return;
    form.hidden = false;
    const toggle = form.closest('.result-task-card')?.querySelector('[data-match-schedule-toggle]');
    if (toggle) toggle.textContent = 'Termin schließen';
    form.querySelector('[name="scheduledDate"]').value = slot.date;
    const bookingInput = form.querySelector('[name="courtBookingId"]');
    if (bookingInput) bookingInput.value = slot.bookingId || '';
    const resourceStatus = form.querySelector('[data-racket-check]');
    if (resourceStatus) {
      if (slot.reserved) {
        resourceStatus.dataset.courtBookingFrom = slot.time;
        resourceStatus.dataset.courtBookingUntil = getBerlinMatchAtParts(slot.end).time;
        resourceStatus.dataset.courtBookingNumber = getBookedCourtNumber(slot.courtName);
      } else {
        delete resourceStatus.dataset.courtBookingFrom;
        delete resourceStatus.dataset.courtBookingUntil;
        delete resourceStatus.dataset.courtBookingNumber;
      }
    }
    const timeField = form.querySelector('[data-schedule-time-field="scheduledTime"]');
    timeField.dataset.scheduleTimeDefault = slot.time;
    timeField.innerHTML = renderScheduleTimeControls('scheduledTime', slot.time);
    syncDateTimeHints(form);
    scheduleRacketCheck(form);
    pendingCourtSlot = null;
    courtAccountRequested = false;
    replacementCancellationTask = null;
    renderCourtMatchSelection();
    renderCourtBookingInbox();
    form.scrollIntoView({ block: 'center', behavior: 'smooth' });
    form.querySelector('[type="submit"]')?.focus({ preventScroll: true });
    setAuthMessage(slot.reserved
      ? 'Gebuchte Zeit übernommen. Bitte die Zuordnung mit „Terminieren“ beziehungsweise „Termin speichern“ bestätigen.'
      : 'Zeit übernommen. Bitte die Partie mit „Terminieren“ beziehungsweise „Termin speichern“ bestätigen. Der Platz ist noch nicht reserviert.');
  }

  function applyTrainingCourtSlot(sessionId, slot) {
    if (Date.parse(slot.start) <= Date.now()
      || (sessionId !== 'new' && !courtSelectableTrainings().some(task => String(task.session_id) === sessionId))) {
      setAuthMessage('Die Zeit kann diesem Training nicht mehr zugewiesen werden. Bitte prüfe die Auswahl erneut.', 'error');
      return;
    }
    const form = sessionId === 'new' ? document.getElementById('training-form')
      : document.querySelector(`[data-training-scheduled="${CSS.escape(sessionId)}"]`);
    if (!form) return;
    if (sessionId === 'new') {
      openNewTrainingForm(form);
    } else {
      form.hidden = false;
      const toggle = form.closest('.training-task-card')?.querySelector('[data-training-schedule-toggle]');
      if (toggle) toggle.textContent = 'Termin schließen';
    }
    form.querySelector('[name="playedOn"]').value = slot.date;
    form.querySelector('[name="courtBookingId"]').value = slot.bookingId || '';
    const target = form.querySelector('[data-racket-check]');
    delete target.dataset.racketRequest;
    if (slot.reserved) {
      target.dataset.courtBookingFrom = slot.time;
      target.dataset.courtBookingUntil = getBerlinMatchAtParts(slot.end).time;
      target.dataset.courtBookingNumber = getBookedCourtNumber(slot.courtName);
    } else {
      delete target.dataset.courtBookingFrom;
      delete target.dataset.courtBookingUntil;
      delete target.dataset.courtBookingNumber;
    }
    const timeField = form.querySelector('[data-schedule-time-field="displayTime"]');
    timeField.dataset.scheduleTimeDefault = slot.time;
    timeField.innerHTML = renderScheduleTimeControls('displayTime', slot.time);
    syncDateTimeHints(form);
    syncTrainingFormMode(form);
    pendingCourtSlot = null;
    courtAccountRequested = false;
    renderCourtMatchSelection();
    renderCourtBookingInbox();
    const group = form.closest('[data-training-form-group]');
    const opening = group?.getAnimations().find(animation => animation.transitionProperty === 'grid-template-rows');
    const scrollToForm = () => {
      form.scrollIntoView({
        block: 'center',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
      });
    };
    if (opening) opening.finished.then(scrollToForm, () => {});
    else scrollToForm();
    setAuthMessage(slot.reserved
      ? 'Gebuchte Zeit übernommen. Bitte die Teilnehmer prüfen und die Platzzuordnung mit dem Training speichern.'
      : 'Zeit übernommen. Bitte die Teilnehmer prüfen und das Training speichern. Der Platz ist noch nicht reserviert.');
  }

  async function linkTrainingCourtBooking(button) {
    const slot = pendingCourtSlot;
    if (!slot?.trainingToLinkId || !courtSelectableTrainings(slot).some(task => String(task.session_id) === slot.trainingToLinkId)) {
      setAuthMessage('Diese Platzbuchung kann dem Training nicht mehr zugeordnet werden.', 'error');
      return;
    }
    button.disabled = true;
    setAuthMessage('Platzbuchung wird zugeordnet …');
    try {
      const { error } = await state.client.rpc('assign_court_booking_to_training', {
        p_session_id: Number(slot.trainingToLinkId),
        p_court_booking_id: slot.bookingId
      });
      if (error) throw error;
      if (pendingCourtSlot === slot) {
        pendingCourtSlot = null;
        courtAccountRequested = false;
        renderCourtMatchSelection();
        renderCourtBookingInbox();
      }
      setAuthMessage('Platzbuchung wurde dem Training zugeordnet.', 'success');
      await refresh();
      window.dispatchEvent(new CustomEvent('padel:training-data-changed'));
    } catch (error) {
      setAuthMessage(getFriendlyAuthError(error), 'error');
    } finally {
      button.disabled = false;
    }
  }

  function chooseCourtMatch(slot) {
    pendingCourtSlot = slot;
    courtAccountRequested = true;
    openAuthDialog({ tab: 'games' });
    renderCourtMatchSelection();
  }

  async function getCourtBookings(date = null) {
    await init();
    if (!state.session?.user || !isPlayerAccount() || !state.client) return [];
    const cached = state.courtBookings.filter(booking => !date
      || getBerlinMatchAtParts(booking.starts_at).date === date);
    const { data, error } = await state.client.rpc('get_my_court_bookings', { p_date: date });
    if (error) return cached;
    const fresh = data || [];
    if (date) {
      state.courtBookings = [
        ...state.courtBookings.filter(booking => getBerlinMatchAtParts(booking.starts_at).date !== date),
        ...fresh
      ];
    } else state.courtBookings = fresh;
    return fresh;
  }

  async function getCourtAppointments(date) {
    await init();
    if (!state.session?.user || !isPlayerAccount() || !state.client) return [];
    const version = state.playerToolsVersion;
    await refreshPlayerMatchData({ force: true });
    if (version !== state.playerToolsVersion || !state.session?.user) return [];
    const booked = new Set(state.courtBookings.map(booking => booking.match_id).filter(Boolean));
    const bookedTrainings = new Set(state.courtBookings.map(booking => String(booking.training_session_id || '')).filter(Boolean));
    const matches = getVisibleResultTasks().filter(task => task.task_type === 'enter' && !booked.has(task.match_id))
      .map(task => ({ id: `match:${task.match_id}`, kind: 'match', start: getMatchAtTimestamp(task.match_at, NaN),
        shortLabel: `P.${getTaskNumber(task)}`, label: [getTaskLeagueLabel(task), getTaskMatchLabel(task)].join(' · '),
        participants: (task.match_players || []).map(member => getPlayerName(member.player_id)).join(', ') }));
    const trainings = state.trainingTasks.filter(task => task.status === 'scheduled' && !bookedTrainings.has(String(task.session_id)))
      .map(task => ({ id: `training:${task.session_id}`, kind: 'training', start: getTrainingTaskTimestamp(task, NaN),
        shortLabel: 'TR', label: 'Training',
        participants: (task.player_ids || []).map(id => getPlayerName(id, task.guest_names, task.player_ids)).join(', ') }));
    return [...matches, ...trainings].filter(entry => Number.isFinite(entry.start)
      && getBerlinMatchAtParts(new Date(entry.start).toISOString()).date === date
      && entry.start + 60 * 60 * 1000 > Date.now())
      .map(entry => ({ ...entry, time: getBerlinMatchAtParts(new Date(entry.start).toISOString()).time, duration: 60 }));
  }

  function chooseReplacementCourtBooking(target) {
    replacementCancellationTask = target.task;
    document.getElementById('account-task-prompt-dialog')?.close();
    openAuthDialog({ tab: 'games' });
    renderCourtBookingInbox();
    window.requestAnimationFrame(() => document.getElementById('court-booking-inbox')?.scrollIntoView({ block: 'center' }));
  }

  async function confirmCancelledCourtBooking(target) {
    const task = target?.task;
    if (!task) return;
    const dialog = document.getElementById('account-task-prompt-dialog');
    const button = dialog?.querySelector('[data-account-task-prompt-open]');
    if (button) button.disabled = true;
    try {
      const { data, error } = await state.client.rpc('confirm_court_booking_cancellation', {
        p_booking_id: Number(task.booking_id)
      });
      if (error) throw error;
      dialog?.close();
      accountTaskPromptTarget = null;
      if (data?.status === 'unscheduled') await syncRacketBooking('match', task.match_id);
      setAuthMessage(data?.status === 'unscheduled'
        ? 'Der Termin wurde für alle Beteiligten aufgehoben.'
        : 'Die Platzstornierung wurde bereits bearbeitet.', 'success');
      await refresh({ includeTasks: true });
    } catch (error) {
      setAuthMessage(error.message || 'Der Termin konnte nicht aufgehoben werden.', 'error');
      openAuthDialog();
    } finally {
      if (button) button.disabled = false;
    }
  }

  function isTrainingGuestKey(value) {
    return TRAINING_GUEST_KEY_PATTERN.test(String(value || ''));
  }

  function normalizeTrainingGuestNames(guestNames = {}) {
    if (!guestNames || typeof guestNames !== 'object' || Array.isArray(guestNames)) return {};
    return Object.fromEntries(Object.entries(guestNames)
      .filter(([key, name]) => isTrainingGuestKey(key) && String(name || '').trim())
      .map(([key, name]) => [key, String(name).trim()]));
  }

  function getTrainingGuestDisplayName(playerId, guestNames = {}, participantIds = []) {
    const normalizedGuestNames = normalizeTrainingGuestNames(guestNames);
    const guestName = normalizedGuestNames[playerId];
    if (!guestName) return null;
    const matchingGuests = (participantIds.length ? participantIds : Object.keys(normalizedGuestNames))
      .filter(id => normalizedGuestNames[id]?.toLocaleLowerCase('de-DE') === guestName.toLocaleLowerCase('de-DE'));
    const duplicateIndex = matchingGuests.indexOf(playerId);
    return matchingGuests.length > 1
      ? `${guestName} · Gast ${duplicateIndex + 1}`
      : `${guestName} · Gast`;
  }

  function getPlayerName(playerId, guestNames = {}, participantIds = []) {
    const guestDisplayName = getTrainingGuestDisplayName(playerId, guestNames, participantIds);
    if (guestDisplayName) return guestDisplayName;
    return state.players.find(player => player.id === playerId)?.display_name
      || (window.PADEL_PLAYERS || []).find(player => player.id === playerId)?.name
      || playerId;
  }

  function renderTrainingTaskTeam(playerIds = [], guestNames = {}, participantIds = []) {
    return playerIds.map(playerId => {
      const isAuthenticated = playerId === state.profile?.player_id;
      const isGuest = isTrainingGuestKey(playerId);
      return `<span class="match-player${isAuthenticated ? ' viewer-player' : ''}${isGuest ? ' is-guest' : ''}">${escapeHtml(getPlayerName(playerId, guestNames, participantIds))}</span>`;
    }).join('<span class="team-sep">&amp;</span>');
  }

  function getTrainingFormatConfig(format = 'one_set') {
    return {
      one_set: { regularSetCount: 1, sectionCount: 1, label: '1 Satz' },
      two_sets: { regularSetCount: 2, sectionCount: 2, label: '2 Sätze' },
      two_sets_match_tiebreak: { regularSetCount: 2, sectionCount: 3, label: '2 Sätze + Match-Tiebreak', hasMatchTiebreak: true },
      three_sets: { regularSetCount: 3, sectionCount: 3, label: '3 Sätze' }
    }[format] || { regularSetCount: 1, sectionCount: 1, label: '1 Satz' };
  }

  function getTrainingRoundFormat(round = {}) {
    if (getTrainingFormatConfig(round.result_format).label !== '1 Satz' || round.result_format === 'one_set') {
      return round.result_format;
    }
    if (Number(round.set_count) === 3) {
      return /\s[–-]\s/.test(String(round.result_details || '')) ? 'two_sets_match_tiebreak' : 'three_sets';
    }
    return Number(round.set_count) === 2 ? 'two_sets' : 'one_set';
  }

  function parseTrainingSetSegment(value) {
    const match = String(value || '').match(/^\s*(\d+)\s*:\s*(\d+)(?:\s*\(\s*(\d+)\s*:\s*(\d+)\s*\))?\s*$/);
    return match ? {
      score: [Number(match[1]), Number(match[2])],
      tiebreak: match[3] === undefined ? [] : [Number(match[3]), Number(match[4])]
    } : { score: [], tiebreak: [] };
  }

  function parseTrainingResultValues(resultDetails = '', format = 'one_set') {
    const config = getTrainingFormatConfig(format);
    const [regularPart = '', matchTiebreakPart = ''] = String(resultDetails || '').split(/\s*[–-]\s*/, 2);
    const parsedSets = regularPart.split(/\s*,\s*/).filter(Boolean).map(parseTrainingSetSegment);
    return {
      sets: Array.from({ length: config.regularSetCount }, (_, index) => parsedSets[index] || { score: [], tiebreak: [] }),
      matchTiebreak: parseScorePair(matchTiebreakPart)
    };
  }

  function renderTrainingResultDetails(round) {
    const [regularPart = '', matchTiebreakPart = ''] = String(round.result_details || '').split(/\s*[–-]\s*/, 2);
    const regularParts = regularPart.split(/\s*,\s*/).filter(Boolean);
    const renderedSets = regularParts.map(part => {
      const parsed = parseTrainingSetSegment(part);
      const classification = window.PadelScoreInput.classifyRegularSet(parsed.score[0], parsed.score[1]);
      const className = classification.state === 'complete' ? '' : ' class="training-result-partial"';
      return `<span${className}>${escapeHtml(part)}</span>`;
    });
    const regularResult = renderedSets.join('<span class="training-result-divider">,</span>');
    if (matchTiebreakPart) {
      const matchTiebreak = parseScorePair(matchTiebreakPart);
      const classification = window.PadelScoreInput.classifyTiebreak(matchTiebreak[0], matchTiebreak[1], 10);
      const className = classification.state === 'complete' ? '' : ' class="training-result-partial"';
      return `${regularResult}<span class="training-result-divider">–</span><span${className}>${escapeHtml(matchTiebreakPart)}</span>`;
    }
    return regularResult;
  }

  function renderTrainingTaskRound(task, round, roundIndex, roundCount) {
    const proposalLabel = task.created_by_me ? 'Dein Vorschlag' : 'Vorschlag des anderen Teams';
    const roundLabel = roundCount > 1 ? ` · Partie ${roundIndex + 1}` : '';
    return `<div class="training-task-round">
      <div class="account-task-matchup">
        <div class="match-team">${renderTrainingTaskTeam(round.team_one_ids, task.guest_names, task.player_ids)}</div>
        <span>vs.</span>
        <div class="match-team">${renderTrainingTaskTeam(round.team_two_ids, task.guest_names, task.player_ids)}</div>
      </div>
      <div class="result-proposal">
        <span>${proposalLabel}${roundLabel}<br>${escapeHtml(formatTaskDate(task.played_on, task.display_time))}</span>
        <strong class="training-result-details" title="${round.is_complete === false ? 'Vollständige Sätze werden einzeln gewertet' : 'Vollständiges Ergebnis'}">${renderTrainingResultDetails(round)}</strong>
      </div>
    </div>`;
  }

  function readScorePair(root, kind, setIndex) {
    return [0, 1].map(teamIndex => {
      const input = root.querySelector(`[data-score-kind="${kind}"][data-score-set="${setIndex}"][data-score-team="${teamIndex}"]`);
      const raw = String(input?.value ?? '').trim();
      return raw === '' ? null : Number(raw);
    });
  }

  function readTrainingRoundValues(form = document) {
    return [...form.querySelectorAll('[data-training-round]')].map(round => {
      const resultFormat = round.querySelector('[name="resultFormat"]')?.value || 'one_set';
      const config = getTrainingFormatConfig(resultFormat);
      return {
        pairing: round.querySelector('[name="pairing"]')?.value || 'ab_cd',
        resultFormat,
        sets: Array.from({ length: config.regularSetCount }, (_, setIndex) => ({
          score: readScorePair(round, 'set', setIndex),
          tiebreak: readScorePair(round, 'set-tiebreak', setIndex)
        })),
        matchTiebreak: config.hasMatchTiebreak ? readScorePair(round, 'match-tiebreak', 0) : [null, null]
      };
    });
  }

  function renderTrainingPickerText(option, showMatchup = false) {
    if (showMatchup && Array.isArray(option?.teams) && option.teams.length === 2) {
      const renderTeam = (players, side) => `<span class="training-picker-team training-picker-team--${side}">
        ${players.map((player, index) => `<span class="training-picker-player">
          <span class="training-picker-player-name">${escapeHtml(player)}</span>${index === 0 ? '<span class="team-sep training-picker-separator">&amp;</span>' : ''}
        </span>`).join('')}
      </span>`;
      return `<span class="training-picker-matchup">
        ${renderTeam(option.teams[0], 'left')}
        <span class="team-sep training-picker-versus">vs.</span>
        ${renderTeam(option.teams[1], 'right')}
      </span>`;
    }
    return `<span class="training-picker-display-line">${escapeHtml(option?.label || 'Auswählen')}</span>`;
  }

  function renderTrainingPicker({ label, name, value, options, menuId, searchable = false, playerField = false }) {
    const selected = options.find(option => option.value === value) || options[0];
    const toggle = `<button class="secondary-button secondary-button--dropdown training-picker-toggle" type="button" data-training-picker-toggle aria-label="${escapeHtml(selected?.label || 'Auswählen')}" aria-haspopup="listbox" aria-expanded="false" aria-controls="${escapeHtml(menuId)}">
        <span class="training-picker-display" data-training-picker-label>${renderTrainingPickerText(selected)}</span>
      </button>`;
    return `<div class="training-picker" data-training-picker${playerField ? ' data-training-player-field' : ''}>
      <span class="training-picker-label">${escapeHtml(label)}</span>
      <input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(selected?.value || '')}">
      ${searchable ? `<div class="training-picker-search-control">
        ${toggle}
        <input class="training-picker-search-input" type="search" data-training-picker-search role="combobox" aria-label="${escapeHtml(label)} suchen" aria-controls="${escapeHtml(menuId)}" aria-expanded="false" autocomplete="off" spellcheck="false" placeholder="Spieler suchen …" disabled>
      </div>` : toggle}
      <div class="picker-menu training-picker-menu" id="${escapeHtml(menuId)}" role="listbox" aria-label="${escapeHtml(label)} auswählen">
        ${options.map(option => `<button
          class="picker-option training-picker-option${option.value === selected?.value ? ' active' : ''}"
          type="button"
          role="option"
          aria-label="${escapeHtml(option.label)}"
          aria-selected="${option.value === selected?.value}"
          data-training-picker-value="${escapeHtml(option.value)}"
          data-training-picker-search-text="${escapeHtml(option.label)} ${escapeHtml(option.meta || '')}"
          ${option.isGuestAction ? 'data-training-guest-option' : ''}
          ${option.isPlaceholder ? 'hidden' : ''}
        ><span class="training-picker-option-label">${renderTrainingPickerText(option, true)}</span>${option.meta ? `<span>${escapeHtml(option.meta)}</span>` : ''}</button>`).join('')}
        ${searchable ? '<div class="picker-search-empty" data-training-picker-search-empty hidden>Kein Spieler gefunden.</div>' : ''}
      </div>
    </div>`;
  }

  function renderTrainingScoreCounters(value, format) {
    const config = getTrainingFormatConfig(format);
    const sets = value?.sets || [];
    const regularScores = sets.map(set => set.score || []);
    const regularSetsComplete = regularScores.length === config.regularSetCount
      && regularScores.every(score => window.PadelScoreInput.classifyRegularSet(score[0], score[1]).state === 'complete');
    const decisionEnabled = Boolean(config.hasMatchTiebreak && regularSetsComplete && hasSplitFirstTwoSets(regularScores));
    return `<div class="result-score-entry training-score-entry">
      ${Array.from({ length: config.regularSetCount }, (_, setIndex) => {
        const set = sets[setIndex] || { score: [], tiebreak: [] };
        const needsTiebreak = Math.max(...(set.score || [])) === 7 && Math.min(...(set.score || [])) === 6;
        return `<div class="result-score-set" data-result-regular-set="${setIndex}">
          ${renderScorePair(`Satz ${setIndex + 1}`, 'set', setIndex, set.score, false, false)}
          <div class="result-score-tiebreak" data-result-set-tiebreak="${setIndex}" ${needsTiebreak ? '' : 'hidden'}>
            <span class="result-score-label">Satz-Tiebreak</span>
            ${renderScorePair(`Satz ${setIndex + 1}, Satz-Tiebreak`, 'set-tiebreak', setIndex, set.tiebreak, !needsTiebreak, false)}
          </div>
        </div>`;
      }).join('')}
      ${config.hasMatchTiebreak ? `<div class="result-score-set" data-result-decision>
        ${renderScorePair('Match-Tiebreak', 'match-tiebreak', 0, value?.matchTiebreak || [], !decisionEnabled, false)}
      </div>` : ''}
    </div>`;
  }

  function getTrainingPairingOptions(form) {
    const selectedPlayerIds = getTrainingParticipantIds(form);
    const guestNames = getTrainingGuestNames(form);
    const playerLabels = Array.from({ length: 4 }, (_, index) => {
      const playerId = selectedPlayerIds[index];
      return playerId ? getPlayerName(playerId, guestNames, selectedPlayerIds) : `Spieler ${index + 1}`;
    });
    const pairingOption = (value, first, second, third, fourth) => {
      const teams = [
        [playerLabels[first], playerLabels[second]],
        [playerLabels[third], playerLabels[fourth]]
      ];
      return {
        value,
        label: `${teams[0].join(' & ')} vs. ${teams[1].join(' & ')}`,
        teams
      };
    };
    return [
      pairingOption('ab_cd', 0, 1, 2, 3),
      pairingOption('ac_bd', 0, 2, 1, 3),
      pairingOption('ad_bc', 0, 3, 1, 2)
    ];
  }

  function renderTrainingRounds(preserved = [], form = document.getElementById('training-form'), roundCount = null) {
    const target = form?.querySelector('[data-training-rounds]');
    if (!target) return;
    const pairingOptions = getTrainingPairingOptions(form);
    const resolvedRoundCount = roundCount ?? Math.max(1, preserved.length || 1);
    const menuPrefix = form.dataset.trainingAlternative
      ? `training-alternative-${form.dataset.trainingAlternative}`
      : 'training';
    const formatOptions = [
      { value: 'one_set', label: '1 Satz' },
      { value: 'two_sets', label: '2 Sätze' },
      { value: 'two_sets_match_tiebreak', label: '2 Sätze + Match-Tiebreak' },
      { value: 'three_sets', label: '3 Sätze' }
    ];
    target.innerHTML = Array.from({ length: resolvedRoundCount }, (_, index) => {
      const value = preserved[index] || { pairing: 'ab_cd', resultFormat: 'one_set', sets: [], matchTiebreak: [] };
      return `<div class="training-round-field" data-training-round="${index}">
        <div class="training-round-head">
          ${renderTrainingPicker({ label: 'Paarung', name: 'pairing', value: value.pairing, options: pairingOptions, menuId: `${menuPrefix}-pairing-menu-${index}` })}
          ${renderTrainingPicker({ label: 'Ergebnisformat', name: 'resultFormat', value: value.resultFormat, options: formatOptions, menuId: `${menuPrefix}-format-menu-${index}` })}
          <button class="training-round-remove" type="button" data-training-round-remove="${index}" aria-label="${index === 0 ? 'Trainingseingabe schließen' : `Paarung ${index + 1} entfernen`}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6 18 18M18 6 6 18"/></svg></button>
        </div>
        ${renderTrainingScoreCounters(value, value.resultFormat)}
        <div class="result-entry-summary training-round-summary" data-training-round-summary aria-live="polite">Satzergebnis wird automatisch berechnet.</div>
      </div>`;
    }).join('');
    target.querySelectorAll('[data-training-round]').forEach(updateTrainingRoundSummary);
  }

  function isTestTrainingPlayer(player) {
    return ['ludi_gmail', 'ludi_gmx', 'ludi_ionos', 'test_net'].includes(String(player?.id || ''));
  }

  function getSelectableTrainingPlayers(players = state.players, profile = state.profile) {
    const authenticatedPlayer = players.find(player => String(player.id) === String(profile?.player_id));
    const canSeeTestPlayers = profile?.app_role === 'admin' || isTestTrainingPlayer(authenticatedPlayer);
    return canSeeTestPlayers ? players : players.filter(player => !isTestTrainingPlayer(player));
  }

  function getTrainingParticipantIds(form = document) {
    return [...form.querySelectorAll('[data-training-player-fields] [name="playerId"]')]
      .map(input => String(input.value || ''));
  }

  function syncTrainingPlayerPickerOptions(form = document) {
    const selectedPlayerIds = getTrainingParticipantIds(form).filter(Boolean);
    form.querySelectorAll('[data-training-player-fields] [data-training-picker]').forEach(picker => {
      const currentValue = String(picker.querySelector('input[name="playerId"]')?.value || '');
      picker.querySelectorAll('[data-training-picker-value]').forEach(option => {
        const value = String(option.dataset.trainingPickerValue || '');
        option.disabled = Boolean(value
          && value !== TRAINING_GUEST_OPTION
          && value !== currentValue
          && selectedPlayerIds.includes(value));
      });
    });
  }

  function getTrainingGuestNames(form = document) {
    return Object.fromEntries([...form.querySelectorAll('[data-training-guest-name]')]
      .map(input => [String(input.dataset.trainingGuestName), String(input.value || '').trim()])
      .filter(([key, name]) => isTrainingGuestKey(key) && name));
  }

  function renderTrainingGuestField(label, playerId, guestName = '') {
    return `<div class="training-picker training-guest-field" data-training-player-field>
      <span class="training-picker-label">${escapeHtml(label)}</span>
      <input type="hidden" name="playerId" value="${escapeHtml(playerId)}">
      <div class="training-guest-control">
        <span class="training-guest-badge">Gast</span>
        <input
          class="training-guest-name-input"
          type="text"
          name="guestName"
          value="${escapeHtml(guestName)}"
          minlength="2"
          maxlength="40"
          required
          autocomplete="off"
          placeholder="Name des Gastes"
          aria-label="${escapeHtml(label)}: Name des Gastes"
          data-training-guest-name="${escapeHtml(playerId)}"
        >
        <button class="training-guest-remove" type="button" data-training-guest-remove aria-label="Gast entfernen und Spieler auswählen">×</button>
      </div>
    </div>`;
  }

  function renderTrainingPlayerFields(playerIds = null, guestNames = {}, form = document.getElementById('training-form')) {
    const target = form?.querySelector('[data-training-player-fields]');
    if (!target || !state.players.length) return;
    const selectablePlayers = getSelectableTrainingPlayers();
    const normalizedGuestNames = normalizeTrainingGuestNames(guestNames);
    const menuPrefix = form.dataset.trainingAlternative
      ? `training-alternative-${form.dataset.trainingAlternative}`
      : 'training';
    target.innerHTML = Array.from({ length: 4 }, (_, index) => {
      const selectedId = playerIds?.[index] || (index === 0 ? state.profile?.player_id || '' : '');
      if (isTrainingGuestKey(selectedId)) {
        return renderTrainingGuestField(`Spieler ${index + 1}`, selectedId, normalizedGuestNames[selectedId] || '');
      }
      return renderTrainingPicker({
        label: `Spieler ${index + 1}`,
        name: 'playerId',
        value: selectedId,
        options: [
          { value: '', label: 'Auswählen' },
          ...selectablePlayers.map(player => ({ value: player.id, label: player.display_name, meta: player.initials || '' })),
          { value: TRAINING_GUEST_OPTION, label: '+ Gast hinzufügen', meta: 'Name eingeben', isGuestAction: true }
        ],
        menuId: `${menuPrefix}-player-menu-${index}`,
        searchable: true,
        playerField: true
      });
    }).join('');
    syncTrainingPlayerPickerOptions(form);
    scheduleRacketCheck(form);
  }

  function renderTrainingForm(playerIds = null, roundValues = [], form = document.getElementById('training-form'), guestNames = {}) {
    renderTrainingPlayerFields(playerIds, guestNames, form);
    renderTrainingRounds(roundValues, form, Math.max(1, roundValues.length || 1));
    syncTrainingFormMode(form);
  }

  function getTrainingFormTimestamp(form) {
    const dateValue = String(form?.querySelector('[name="playedOn"]')?.value || '');
    const timeValue = String(form?.querySelector('[name="displayTime"]')?.value || '');
    if (!dateValue || !timeValue) return NaN;
    return getMatchAtTimestamp(`${dateValue}T${timeValue}:00`, NaN);
  }

  function getFutureTrainingCourtDate(form, timestamp = getTrainingFormTimestamp(form)) {
    const date = form.querySelector('[name="playedOn"]')?.value;
    const now = Date.now();
    const future = Number.isFinite(timestamp) ? timestamp > now
      : date > getBerlinMatchAtParts(new Date(now).toISOString()).date;
    return future ? date : null;
  }

  function openTrainingCourtAvailability(trigger) {
    const form = trigger.closest('.training-form');
    if (!form || form.hidden || !isPlayerAccount()) return;
    const date = getFutureTrainingCourtDate(form);
    if (!date) return;
    const trainingId = form.dataset.trainingScheduled;
    if (trainingId && !courtSelectableTrainings().some(task => String(task.session_id) === trainingId)) return;
    window.PadelCourtAvailability?.open({
      trigger, date, trainingId,
      seasonId: window.PadelSeasonRouting?.getRequestedSeasonId()
        || window.PADEL_SEASONS?.find(season => season.default)?.id,
      label: 'Training',
      onSelect: slot => applyTrainingCourtSlot(trainingId || 'new', slot),
    });
  }

  function syncTrainingFormMode(form) {
    if (!form || form.dataset.trainingAlternative) return;
    const timestamp = getTrainingFormTimestamp(form);
    const hasCompleteTime = Number.isFinite(timestamp);
    const schedulesFuture = hasCompleteTime && timestamp > Date.now();
    const resultFields = form.querySelector('[data-training-result-fields]');
    if (resultFields) resultFields.hidden = !hasCompleteTime || schedulesFuture;
    if (hasCompleteTime && !schedulesFuture && !form.querySelector('[data-training-round]')) {
      renderTrainingRounds([], form, 1);
    }
    form.dataset.trainingMode = schedulesFuture ? 'scheduled' : 'result';
    const courtButton = form.querySelector('[data-court-training-open]');
    if (courtButton) courtButton.hidden = !getFutureTrainingCourtDate(form, timestamp);
    scheduleRacketCheck(form);
    const submit = form.querySelector('[type="submit"]');
    if (!submit) return;
    if (schedulesFuture) submit.textContent = form.dataset.trainingScheduled ? 'Termin speichern' : 'Training terminieren';
    else submit.textContent = state.profile?.app_role === 'admin' ? 'Training eintragen' : 'Zur Bestätigung senden';
  }

  function closeTrainingPickerMenus(exceptPicker = null) {
    document.querySelectorAll('[data-training-picker].open').forEach(picker => {
      if (picker === exceptPicker) return;
      picker.classList.remove('open');
      picker.querySelector('[data-training-picker-toggle]')?.setAttribute('aria-expanded', 'false');
      const searchInput = picker.querySelector('[data-training-picker-search]');
      if (searchInput) {
        searchInput.value = '';
        searchInput.setAttribute('aria-expanded', 'false');
        searchInput.blur();
        searchInput.disabled = true;
        filterTrainingPlayerOptions(picker);
      }
    });
  }

  function normalizeTrainingPlayerSearch(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLocaleLowerCase('de-DE');
  }

  function filterTrainingPlayerOptions(picker, query = '') {
    if (!picker) return;
    const normalizedQuery = normalizeTrainingPlayerSearch(query);
    let visibleOptions = 0;
    picker.querySelectorAll('[data-training-picker-value]').forEach(option => {
      const matches = option.hasAttribute('data-training-guest-option') || !normalizedQuery
        || normalizeTrainingPlayerSearch(option.dataset.trainingPickerSearchText).includes(normalizedQuery);
      option.hidden = !matches;
      if (matches) visibleOptions += 1;
    });
    const emptyState = picker.querySelector('[data-training-picker-search-empty]');
    if (emptyState) emptyState.hidden = visibleOptions > 0;
  }

  function getScrollParent(element) {
    let scrollParent = element.parentElement;
    while (scrollParent && scrollParent !== document.body) {
      const { overflowY } = window.getComputedStyle(scrollParent);
      if (/(auto|scroll|overlay)/.test(overflowY)
        && scrollParent.scrollHeight > scrollParent.clientHeight) return scrollParent;
      scrollParent = scrollParent.parentElement;
    }
    return null;
  }

  function keepTrainingPickerSearchVisible(searchInput) {
    if (!searchInput || !window.matchMedia('(max-width: 768px)').matches) return;
    const alignInput = () => {
      if (document.activeElement !== searchInput) return;
      const viewportTop = window.visualViewport?.offsetTop || 0;
      const viewportHeight = window.visualViewport?.height || window.innerHeight;
      const targetOffset = Math.min(200, Math.max(80, viewportHeight * 0.4));
      const scrollDelta = searchInput.getBoundingClientRect().top - viewportTop - targetOffset;
      if (Math.abs(scrollDelta) < 8) return;

      const scrollTarget = getScrollParent(searchInput) || window;
      scrollTarget.scrollBy({ top: scrollDelta, behavior: 'smooth' });
    };

    requestAnimationFrame(alignInput);
    window.setTimeout(alignInput, 350);
  }

  // Scrollt nur so weit, dass das offene Menü vollständig sichtbar ist und sein Auslöser nicht oben herausfällt.
  function keepTrainingPickerMenuVisible(picker) {
    const menu = picker?.querySelector('.training-picker-menu');
    const toggle = picker?.querySelector('[data-training-picker-toggle]');
    if (!menu || !toggle) return;
    const selectedOption = menu.querySelector('.training-picker-option.active:not([data-training-picker-value=""])');
    if (selectedOption) menu.scrollTop = selectedOption.offsetTop - (menu.clientHeight - selectedOption.offsetHeight) / 2;
    const scrollParent = getScrollParent(picker);
    const parentRect = scrollParent?.getBoundingClientRect();
    const viewportTop = window.visualViewport?.offsetTop || 0;
    const viewportBottom = viewportTop + (window.visualViewport?.height || window.innerHeight);
    const visibleTop = Math.max(viewportTop, parentRect?.top ?? viewportTop) + 16;
    const visibleBottom = Math.min(viewportBottom, parentRect?.bottom ?? viewportBottom) - 16;
    const scrollDelta = Math.min(
      menu.getBoundingClientRect().bottom - visibleBottom,
      toggle.getBoundingClientRect().top - visibleTop
    );
    if (scrollDelta > 0) (scrollParent || window).scrollBy({ top: scrollDelta, behavior: 'smooth' });
  }

  function setTrainingPickerValue(picker, value) {
    if (!picker) return;
    const input = picker.querySelector('input[type="hidden"]');
    const label = picker.querySelector('[data-training-picker-label]');
    const selectedOption = [...picker.querySelectorAll('[data-training-picker-value]')]
      .find(option => option.dataset.trainingPickerValue === value);
    if (input) input.value = selectedOption ? value : '';
    if (label) {
      const selectedLabel = selectedOption?.getAttribute('aria-label') || 'Auswählen';
      label.innerHTML = renderTrainingPickerText({ label: selectedLabel });
      label.closest('[data-training-picker-toggle]')?.setAttribute('aria-label', selectedLabel);
    }
    picker.querySelectorAll('[data-training-picker-value]').forEach(option => {
      const isSelected = option === selectedOption;
      option.classList.toggle('active', isSelected);
      option.setAttribute('aria-selected', String(isSelected));
    });
  }

  function toggleTrainingPickerMenu(toggle) {
    const picker = toggle.closest('[data-training-picker]');
    if (!picker) return;
    const shouldOpen = !picker.classList.contains('open');
    closeTrainingPickerMenus(picker);
    picker.classList.toggle('open', shouldOpen);
    toggle.setAttribute('aria-expanded', String(shouldOpen));
    if (shouldOpen && picker.closest('[data-schedule-time-field], [data-absence-repeat]')) keepTrainingPickerMenuVisible(picker);
    const searchInput = picker.querySelector('[data-training-picker-search]');
    if (searchInput) {
      searchInput.setAttribute('aria-expanded', String(shouldOpen));
      if (shouldOpen) {
        searchInput.disabled = false;
        searchInput.value = '';
        filterTrainingPlayerOptions(picker);
        searchInput.focus({ preventScroll: true });
        keepTrainingPickerSearchVisible(searchInput);
      } else {
        searchInput.blur();
        searchInput.disabled = true;
      }
    }
  }

  function selectTrainingPickerOption(option) {
    if (option.disabled) return;
    const picker = option.closest('[data-training-picker]');
    const restoreToggleFocus = picker?.classList.contains('open');
    const form = picker?.closest('.training-form');
    const inputName = picker?.querySelector('input[type="hidden"]')?.name;
    if (form && inputName === 'playerId' && option.dataset.trainingPickerValue === TRAINING_GUEST_OPTION) {
      const preservedRounds = readTrainingRoundValues(form);
      const participantIds = getTrainingParticipantIds(form);
      const guestNames = getTrainingGuestNames(form);
      const playerFields = [...form.querySelectorAll('[data-training-player-fields] [data-training-player-field]')];
      const playerIndex = playerFields.indexOf(picker);
      const guestKey = `guest:${playerIndex + 1}`;
      const searchedName = String(picker.querySelector('[data-training-picker-search]')?.value || '').trim();
      participantIds[playerIndex] = guestKey;
      guestNames[guestKey] = searchedName;
      closeTrainingPickerMenus();
      renderTrainingPlayerFields(participantIds, guestNames, form);
      renderTrainingRounds(preservedRounds, form, preservedRounds.length);
      form.querySelector(`[data-training-guest-name="${CSS.escape(guestKey)}"]`)?.focus();
      setTrainingMessage('', '', form);
      return;
    }
    setTrainingPickerValue(picker, option.dataset.trainingPickerValue);
    if (form && inputName === 'playerId') {
      syncTrainingPlayerPickerOptions(form);
      scheduleRacketCheck(form);
    }
    closeTrainingPickerMenus();
    presetScheduleMinute(picker, inputName);
    picker?.closest('[data-schedule-time-field]')?.dispatchEvent(new Event('change', { bubbles: true }));
    const absenceForm = picker?.closest('[data-absence-form]');
    if (absenceForm) {
      syncAbsenceFields(absenceForm);
      showAbsenceMessage(absenceForm.closest('[data-account-absences]'));
    }
    if (form && (inputName === 'resultFormat' || inputName === 'playerId')) {
      const preserved = readTrainingRoundValues(form);
      renderTrainingRounds(preserved, form, preserved.length);
    }
    if (restoreToggleFocus) {
      picker.querySelector('[data-training-picker-toggle]')?.focus({ preventScroll: true });
    }
    setTrainingMessage('', '', form);
  }

  function getTrainingRoundValues(task) {
    return (task.rounds || []).map(round => {
      const [a, b, c, d] = task.player_ids;
      const teamOne = new Set(round.team_one_ids);
      const pairing = teamOne.has(a) && teamOne.has(c) ? 'ac_bd' : teamOne.has(a) && teamOne.has(d) ? 'ad_bc' : 'ab_cd';
      const resultFormat = getTrainingRoundFormat(round);
      return { pairing, resultFormat, ...parseTrainingResultValues(round.result_details, resultFormat) };
    });
  }

  function renderTrainingAlternativeForm(task) {
    return `<form class="training-form training-alternative-form" data-training-alternative="${escapeHtml(task.session_id)}" hidden>
      <div class="training-form-meta">
        <label><span>Datum</span><span class="datetime-input-shell" data-datetime-field data-datetime-hint="TT.MM.JJJJ"><input type="date" name="playedOn" required value="${escapeHtml(task.played_on)}"></span></label>
        <label><span>Uhrzeit</span><span class="datetime-input-shell" data-datetime-field data-datetime-hint="--:--"><input type="time" name="displayTime" required value="${escapeHtml(String(task.display_time).slice(0, 5))}"></span></label>
      </div>
      <div class="training-player-fields" data-training-player-fields></div>
      <div class="training-rounds" data-training-rounds></div>
      <div class="auth-message training-message" data-training-message role="status" aria-live="polite"></div>
      <button class="secondary-button" type="button" data-training-round-add>Weitere Paarung</button>
      <button class="primary-button" type="submit">${state.profile?.app_role === 'admin' ? 'Training eintragen' : 'Alternative senden'}</button>
    </form>`;
  }

  function renderTrainingParticipants(task) {
    return `<div class="training-task-participants">${task.player_ids.map(playerId => {
      const name = getPlayerName(playerId, task.guest_names, task.player_ids);
      const isAuthenticated = playerId === state.profile?.player_id;
      const isGuest = isTrainingGuestKey(playerId);
      return `<span class="account-task-player-name${isAuthenticated ? ' is-authenticated' : ''}${isGuest ? ' is-guest' : ''}">${escapeHtml(name)}</span>`;
    }).join('')}</div>`;
  }

  function renderScheduledTrainingForm(task, due) {
    const canManage = canManageTraining(task);
    const linkedBooking = state.courtBookings.find(booking => String(booking.training_session_id) === String(task.session_id));
    return `<form class="training-form training-alternative-form scheduled-training-form${due ? ' is-result-entry' : ''}" data-training-scheduled="${escapeHtml(task.session_id)}" ${due ? '' : 'hidden'}>
      <input type="hidden" name="courtBookingId" value="${linkedBooking?.booking_id || ''}">
      <div class="training-form-meta">
        <label><span>Datum</span><span class="datetime-input-shell" data-datetime-field data-datetime-hint="TT.MM.JJJJ"><input type="date" name="playedOn" required value="${escapeHtml(task.played_on)}"></span></label>
        <div class="schedule-time-label" role="group" aria-label="Uhrzeit"><span>Uhrzeit</span>${renderScheduleTimeField('displayTime', task.display_time)}</div>
      </div>
      <div class="racket-check" data-racket-check${courtBookingWindowAttributes(linkedBooking)} role="status" aria-live="polite" hidden></div>
      <div class="training-player-fields" data-training-player-fields></div>
      <div class="training-result-fields" data-training-result-fields ${due ? '' : 'hidden'}>
        <div class="training-rounds" data-training-rounds></div>
        <button class="secondary-button" type="button" data-training-round-add>Weitere Paarung</button>
      </div>
      <div class="auth-message training-message" data-training-message role="status" aria-live="polite"></div>
      <div class="training-form-actions">
        ${due && canManage ? `<button class="secondary-button" type="button" data-training-delete="${escapeHtml(task.session_id)}">Training löschen</button>` : ''}
        ${!due && canManage ? '<button class="secondary-button" type="button" data-court-training-open hidden>Freie Plätze prüfen</button>' : ''}
        <button class="primary-button" type="submit">${due
          ? state.profile?.app_role === 'admin' ? 'Ergebnis eintragen' : 'Zur Bestätigung senden'
          : 'Termin speichern'}</button>
      </div>
    </form>`;
  }

  function renderScheduledTrainingTaskCard(task, groupKey) {
    const due = groupKey === 'past';
    const linkedBooking = state.courtBookings.find(booking => String(booking.training_session_id) === String(task.session_id));
    const canManage = canManageTraining(task);
    const hasAuthenticatedPlayer = Boolean(state.profile?.player_id && task.player_ids.includes(state.profile.player_id));
    const startsAt = getTrainingTaskTimestamp(task, 0);
    const court = getBookedCourtNumber(linkedBooking?.court_name);
    const canShowHallCode = !due && startsAt > Date.now()
      && (hasAuthenticatedPlayer || state.profile?.app_role === 'admin')
      && /^H[1-4]$/.test(court) && Date.parse(linkedBooking.starts_at) === startsAt;
    return `<article class="account-task-card training-task-card scheduled-training-card${hasAuthenticatedPlayer ? ' has-authenticated-player' : ''}${due ? ' is-actionable' : ''}">
      <div class="account-task-meta">
        <span class="match-meta">Training · Partie ${escapeHtml(task.training_number || task.session_id)}</span>
        <span class="account-task-status${due ? ' is-open' : ''}">${due ? 'Ergebnis eintragen' : 'Terminiert'}</span>
      </div>
      ${due ? '' : `<div class="result-card-timing">${escapeHtml(formatTaskDate(task.played_on, task.display_time))}</div>`}
      ${!due ? `<div class="result-card-resources">
        <div class="racket-status" data-racket-status="training:${escapeHtml(task.session_id)}" data-racket-starts-at="${getTrainingTaskTimestamp(task, 0)}"${courtBookingWindowAttributes(linkedBooking)} hidden></div>
        ${linkedBooking ? '' : '<div class="court-booking-missing">Platzbuchung steht aus.</div>'}
        ${canShowHallCode ? `<div class="hall-code" data-hall-code-surface="account-match" data-hall-code-training="${escapeHtml(task.session_id)}" data-hall-code-court="${court}" data-hall-code-booking="${escapeHtml(linkedBooking.booking_id)}" data-hall-code-until="${startsAt}" role="status" aria-live="polite" hidden></div>` : ''}
      </div>` : ''}
      ${due ? '' : renderTrainingParticipants(task)}
      ${!due && canManage ? `<div class="account-task-actions scheduled-result-actions">
        <button class="secondary-button" type="button" data-training-delete="${escapeHtml(task.session_id)}">Termin löschen</button>
        <button class="secondary-button" type="button" data-training-schedule-toggle="${escapeHtml(task.session_id)}">Termin ändern</button>
      </div>` : ''}
      ${renderScheduledTrainingForm(task, due)}
    </article>`;
  }

  function renderTrainingTaskCard(task, index) {
    const rounds = Array.isArray(task.rounds) ? task.rounds : [];
    const hasAuthenticatedPlayer = Boolean(state.profile?.player_id && task.player_ids.includes(state.profile.player_id));
    return `<article class="account-task-card training-task-card${hasAuthenticatedPlayer ? ' has-authenticated-player' : ''}${task.created_by_me ? ' is-waiting' : ' is-actionable'}">
      <div class="account-task-meta">
        <span class="match-meta">Training · Partie ${escapeHtml(task.training_number || index + 1)}</span>
        <span class="account-task-status${task.created_by_me ? '' : ' is-open'}">${task.created_by_me ? 'Auf Bestätigung warten' : 'Zu bestätigen'}</span>
      </div>
      <div class="training-task-rounds">${rounds.map((round, roundIndex) => renderTrainingTaskRound(task, round, roundIndex, rounds.length)).join('')}</div>
      <div class="account-task-actions${task.created_by_me ? '' : ' result-review-actions'}">
        ${task.created_by_me
          ? '<span class="hint account-waiting">Auf Bestätigung warten</span>'
          : `<button class="secondary-button" type="button" data-training-edit="${task.session_id}">Alternative eingeben</button>
          <button class="primary-button" type="button" data-training-confirm="${task.session_id}">Training bestätigen</button>`}
      </div>
      ${task.created_by_me ? '' : renderTrainingAlternativeForm(task)}
    </article>`;
  }

  async function loadProfile() {
    state.profile = null;
    if (!state.session?.user) {
      publishAuthenticatedPlayer();
      return;
    }
    const userId = state.session.user.id;

    const profileResponse = await state.client
      .from('profiles')
      .select('id, display_name, player_id, app_role, players(display_name)')
      .eq('id', userId)
      .single();
    if (state.session?.user?.id !== userId) return;

    if (!profileResponse.error) {
      state.extendedPlayerFeatures = true;
      state.profile = profileResponse.data;
      publishAuthenticatedPlayer();
      return;
    }

    if (!isMissingAppRoleColumn(profileResponse.error)) throw profileResponse.error;

    // Keep login and tipping usable while the player-role migration is still pending.
    const legacyResponse = await state.client
      .from('profiles')
      .select('id, display_name, player_id, players(display_name)')
      .eq('id', userId)
      .single();
    if (state.session?.user?.id !== userId) return;
    if (legacyResponse.error) throw legacyResponse.error;

    state.extendedPlayerFeatures = false;
    state.profile = {
      ...legacyResponse.data,
      app_role: legacyResponse.data.player_id ? 'player' : 'tipper'
    };
    publishAuthenticatedPlayer();
  }

  async function loadNotificationPreferences() {
    state.notificationPreferencesReady = false;
    state.notificationPreferencesAvailable = true;
    state.calendarExtraTimeSupported = false;
    state.hallCodeMailSupported = false;
    const userId = state.session?.user?.id;
    if (!userId) return;
    const { data, error } = await state.client.rpc('get_my_email_notification_preferences');
    if (state.session?.user?.id !== userId) return;
    if (error) {
      state.notificationPreferencesAvailable = false;
      console.error('E-Mail-Einstellungen konnten nicht geladen werden:', error);
      return;
    }
    applyNotificationPreferences(data);
    state.notificationPreferencesReady = true;
  }

  function applyNotificationPreferences(data) {
    state.calendarExtraTimeSupported = typeof data?.calendarExtraTime === 'boolean';
    state.hallCodeMailSupported = typeof data?.hallCodeMail === 'boolean';
    state.notificationPreferences = {
      resultEntry: data?.resultEntry !== false,
      resultConfirmation: data?.resultConfirmation !== false,
      predictionReminder: data?.predictionReminder !== false,
      calendarInvitation: data?.calendarInvitation !== false,
      calendarExtraTime: data?.calendarExtraTime === true,
      hallCodeMail: data?.hallCodeMail === true
    };
  }

  function hasCompleteMatchLineup(match) {
    const players = match?.match_players || [];
    return players.length === 4
      && players.every(player => player.player_id)
      && new Set(players.map(player => player.player_id)).size === 4
      && players.filter(player => Number(player.team) === 1).length === 2
      && players.filter(player => Number(player.team) === 2).length === 2;
  }

  async function loadPlayerTools() {
    const version = state.playerToolsVersion;
    state.resultTasks = [];
    state.trainingTasks = [];
    state.courtBookings = [];
    state.players = [];
    state.leagues = [];
    if (!isPlayerAccount() || !state.extendedPlayerFeatures) return;
    const [playersResponse, resultResponse, trainingTaskResponse, courtBookingsResponse, leagues] = await Promise.all([
      state.client.from('players').select('id, display_name, initials, company').order('display_name'),
      state.client.rpc('get_my_result_tasks', { p_season_id: null }),
      state.client.rpc('get_my_training_tasks'),
      state.client.rpc('get_my_court_bookings', { p_date: null }),
      state.client.rpc('my_leagues')
    ]);
    if (state.playerToolsVersion !== version) return;
    const courtRpcMissing = response => response.error && (
      response.error.code === 'PGRST202'
      || /get_my_court_bookings/i.test(response.error.message || '')
    );
    const error = playersResponse.error || resultResponse.error || trainingTaskResponse.error
      || (courtRpcMissing(courtBookingsResponse) ? null : courtBookingsResponse.error);
    if (error) throw error;
    const resultTasks = resultResponse.data || [];
    let completeResultTasks = [];
    if (resultTasks.length) {
      const { data: taskMatches, error: taskMatchesError } = await state.client
        .from('matches')
        .select('id, display_label, match_players(player_id, team)')
        .in('id', resultTasks.map(task => task.match_id));
      if (taskMatchesError) throw taskMatchesError;
      if (state.playerToolsVersion !== version) return;
      const matchesById = new Map((taskMatches || []).map(match => [match.id, match]));
      completeResultTasks = resultTasks
        .filter(task => hasCompleteMatchLineup(matchesById.get(task.match_id)))
        .map(task => ({
          ...task,
          display_label: matchesById.get(task.match_id).display_label,
          match_players: matchesById.get(task.match_id).match_players
        }));
    }
    state.players = playersResponse.data || [];
    state.leagues = Array.isArray(leagues?.data)?leagues.data.filter(d=>Array.isArray(d.fixtures)):[];
    for(const league of state.leagues) for(const fixture of league.fixtures) {
      const task=completeResultTasks.find(t=>t.match_id===fixture.id);
      if(task) Object.assign(task,{league,fixture});
    }
    state.resultTasks = completeResultTasks;
    state.trainingTasks = trainingTaskResponse.data || [];
    state.courtBookings = courtBookingsResponse.error ? [] : courtBookingsResponse.data || [];
  }

  function refreshPlayerMatchData({ force = false } = {}) {
    if (!isPlayerAccount() || !state.extendedPlayerFeatures) return Promise.resolve();
    if (playerMatchDataPromise) return playerMatchDataPromise;
    if (state.playerMatchDataReady && !force) return Promise.resolve();
    const version = state.playerToolsVersion;
    state.playerMatchDataReady = false;
    renderHomeMatchday();
    const request = loadPlayerTools()
      .then(() => {
        if (state.playerToolsVersion !== version) return;
        state.playerMatchDataReady = true;
        state.playerMatchDataLoadedAt = Date.now();
        renderHomeMatchday();
        window.dispatchEvent(new CustomEvent('padel:result-tasks-changed'));
      })
      .finally(() => {
        if (playerMatchDataPromise === request) playerMatchDataPromise = null;
      });
    playerMatchDataPromise = request;
    return request;
  }

  function startHomeMatchdayLoad() {
    if (!window.PadelHomeMatchday || !document.getElementById('home-match-posters')) return;
    void refreshPlayerMatchData().catch(error => {
      console.error('Die heutigen Spieltermine konnten nicht geladen werden:', error);
    });
  }

  async function loadCourtCancellationTasks() {
    const version = state.playerToolsVersion;
    state.courtCancellationTasks = [];
    if (!isPlayerAccount() || !state.extendedPlayerFeatures) return;
    const { data, error } = await state.client.rpc('get_my_court_booking_cancellation_tasks');
    if (state.playerToolsVersion !== version) return;
    if (error && error.code !== 'PGRST202'
      && !/get_my_court_booking_cancellation_tasks/i.test(error.message || '')) throw error;
    state.courtCancellationTasks = error ? [] : data || [];
  }

  function resetPlayerTools() {
    state.playerToolsVersion += 1;
    state.playerToolsReady = false;
    state.playerMatchDataReady = false;
    state.playerMatchDataLoadedAt = 0;
    state.playerToolsLoading = false;
    state.playerToolsError = null;
    state.resultTaskScope = 'relevant';
    state.resultTasks = [];
    state.trainingTasks = [];
    state.courtBookings = [];
    state.courtCancellationTasks = [];
    state.players = [];
    playerToolsPromise = null;
    playerMatchDataPromise = null;
    window.clearTimeout(playerToolsTimer);
    playerToolsTimer = null;
  }

  function refreshPlayerTools({ force = false } = {}) {
    if (!isPlayerAccount() || !state.extendedPlayerFeatures) return Promise.resolve();
    window.clearTimeout(playerToolsTimer);
    playerToolsTimer = null;
    if (playerToolsPromise) return playerToolsPromise;
    if (state.playerToolsReady && !force) return Promise.resolve();
    const version = state.playerToolsVersion;
    state.playerToolsLoading = true;
    state.playerToolsError = null;
    render();
    const request = Promise.all([
      refreshPlayerMatchData({ force }),
      loadCourtCancellationTasks(),
      window.PadelLiveTicker?.refreshAccount()
    ])
      .then(() => {
        if (state.playerToolsVersion === version) {
          state.playerToolsReady = true;
          state.playerToolsLoadedAt = Date.now();
        }
      })
      .catch(error => {
        if (state.playerToolsVersion !== version) return;
        state.playerToolsError = error.message || 'Partien konnten nicht geladen werden.';
        console.error('Partien konnten nicht geladen werden:', error);
      })
      .finally(() => {
        if (playerToolsPromise !== request) return;
        playerToolsPromise = null;
        state.playerToolsLoading = false;
        render();
      });
    playerToolsPromise = request;
    return request;
  }

  function schedulePlayerTools() {
    if (!isPlayerAccount() || state.playerToolsReady || playerToolsPromise || playerToolsTimer !== null) return;
    // Zusatzaufgaben bleiben nachrangig; die Startseitenkarte lädt ihre Spieldaten bereits direkt.
    playerToolsTimer = window.setTimeout(() => {
      playerToolsTimer = null;
      void refreshPlayerTools();
    }, 1500);
  }


  function render() {
    renderAuthState();
    renderResultTasks();
    renderHomeMatchday();
    focusPendingAccountMatch();
  }

  function renderHomeMatchday() {
    window.PadelHomeMatchday?.render({
      session: state.session,
      profile: state.profile,
      onHallCodesRendered: loadHallAccessCodes
    });
  }

  function publishAuthState() {
    window.dispatchEvent(new CustomEvent('padel:auth-state-changed', {
      detail: { session: state.session, profile: state.profile }
    }));
  }

  async function refresh({ includeTasks = Boolean(document.getElementById('auth-dialog')?.open) } = {}) {
    if (!state.client) return;
    const userId = state.session?.user?.id;
    try {
      await loadProfile();
      if (state.session?.user?.id !== userId) return;
      publishAuthState();
      void loadCourtAccessHealth();
      void loadPlayTimePreference();
      if (includeTasks) {
        await Promise.all([loadNotificationPreferences(), refreshPlayerTools({ force: true })]);
      } else {
        startHomeMatchdayLoad();
        schedulePlayerTools();
        await loadNotificationPreferences();
      }
      if (state.session?.user?.id !== userId) return;
      state.ready = true;
      state.error = null;
    } catch (error) {
      state.error = error.message || 'Unbekannter Fehler';
      console.error('Konto konnte nicht geladen werden:', error);
    }
    render();
  }



  function clearAccountMessageTimer() {
    if (accountMessageTimer === null) return;
    window.clearTimeout?.(accountMessageTimer);
    accountMessageTimer = null;
  }

  function dismissAccountMessage() {
    clearAccountMessageTimer();
    const target = document.getElementById('account-auth-message');
    if (!target) return;
    const text = target.querySelector('[data-account-auth-message-text]');
    if (text) text.textContent = '';
    target.className = 'auth-message account-auth-message';
    target.hidden = true;
  }

  function setAuthMessage(message, type = '') {
    clearAccountMessageTimer();
    const accountMessageIsVisible = Boolean(state.session?.user)
      && !['invite', 'recovery', 'change'].includes(state.passwordFlow)
      && !state.confirmationUrl;
    const authTarget = document.getElementById('auth-message');
    const accountTarget = document.getElementById('account-auth-message');
    const accountText = accountTarget?.querySelector('[data-account-auth-message-text]');

    if (authTarget) {
      authTarget.textContent = accountMessageIsVisible ? '' : message || '';
      authTarget.className = `auth-message${!accountMessageIsVisible && type ? ` ${type}` : ''}`;
    }

    if (!accountMessageIsVisible || !message) {
      dismissAccountMessage();
      return;
    }

    if (accountText) accountText.textContent = message;
    accountTarget.className = `auth-message account-auth-message${type ? ` ${type}` : ''}`;
    accountTarget.hidden = false;

    if (type === 'success') {
      accountMessageTimer = window.setTimeout(dismissAccountMessage, ACCOUNT_SUCCESS_MESSAGE_DURATION);
    }
  }

  function setAuthMode(mode) {
    state.authMode = mode === 'signup' ? 'signup' : 'login';
    document.querySelectorAll('[data-auth-mode]').forEach(button => {
      button.classList.toggle('active', button.dataset.authMode === state.authMode);
    });
    const passwordInput = document.querySelector('#auth-form [name="password"]');
    if (passwordInput) passwordInput.autocomplete = state.authMode === 'signup' ? 'new-password' : 'current-password';
    const resetButton = document.getElementById('auth-password-reset');
    if (resetButton) resetButton.hidden = state.authMode === 'signup';
    document.getElementById('auth-dialog-title').textContent = state.authMode === 'signup' ? 'Konto erstellen' : 'Einloggen';
    updateAuthMailCooldown();
    setAuthMessage(state.authMode === 'signup' ? 'Die Registrierung ist nur mit einer freigegebenen Firmen-E-Mail möglich.' : '');
  }

  // Mobil erscheint das eingeloggte Konto als eigene Seite unter der unteren Leiste: nicht modal und ohne Schließen-Kreuz.
  // Login, Passwortmaske und Bestätigung bleiben Dialoge.
  let accountPresentationSwitches = 0;
  function isAccountPagePresentation() {
    return !accountDesktop.matches && !document.getElementById('auth-account-view')?.hidden;
  }

  function showPageDialog(dialog, asPage) {
    dialog.toggleAttribute('data-mobile-page', asPage);
    if (asPage) dialog.show();
    else dialog.showModal();
  }

  // Aus dem Menü geöffnet, gleitet der Inhalt wie bei Infos und Rechner von rechts herein.
  function slideMenuPageIn(dialogId) {
    const card = document.querySelector(`#${dialogId}[data-mobile-page][open] .dialog-card`);
    if (card) window.PadelSwipeGesture?.animateIn(card, 1);
  }

  function showAuthDialog(dialog) {
    document.documentElement?.classList.remove('account-page-pending');
    showPageDialog(dialog, isAccountPagePresentation());
  }

  function syncAccountPresentation() {
    const dialog = document.getElementById('auth-dialog');
    if (!dialog?.open || isAccountPagePresentation() === dialog.hasAttribute('data-mobile-page')) return;
    // Der Wechsel zwischen Seite und Dialog ist kein Schließen; das close-Ereignis darf den Kontozustand nicht zurücksetzen.
    accountPresentationSwitches++;
    dialog.close();
    showAuthDialog(dialog);
  }

  function openAuthDialog({ tab } = {}) {
    const dialog = document.getElementById('auth-dialog');
    const wasOpen = dialog.open;
    if (tab) selectAccountTab(tab);
    renderAuthState();
    updateAuthMailCooldown();
    setAuthMessage(state.authMode === 'signup' ? 'Die Registrierung ist nur mit einer freigegebenen Firmen-E-Mail möglich.' : '');
    if (!dialog.open) showAuthDialog(dialog);
    if (accountDesktop.matches && (!wasOpen || tab) && !document.getElementById('auth-account-view').hidden) {
      if (getAccountTab() === 'settings') scrollToAccountHeading('account-settings-title');
      else dialog.querySelector('.dialog-card').scrollTop = 0;
      renderPlayerAbsences();
    }
    void loadHallAccessCodes();
    void init().then(() => {
      void loadCourtAccessHealth();
      // Konto-Spielkarten werden zehn Minuten wiederverwendet; Aktionen und Fehler-Retry laden weiterhin sofort neu.
      if (dialog.open) return refreshPlayerTools({
        force: Date.now() - Math.max(state.playerToolsLoadedAt, state.playerMatchDataLoadedAt) >= PLAYER_TOOLS_MAX_AGE
      });
    });
  }

  function closeAuthDialog() {
    document.getElementById('auth-dialog')?.close();
  }

  // Ausgeloggt wird erst, wenn der Button bis zum vollen Ladebalken gedrückt bleibt. Loslassen oder das Schließen des Kontos bricht ab.
  const LOGOUT_HOLD = 2000;
  // So lange läuft der Balken auch nach einem kurzen Tippen, damit der Countdown erkennbar ist.
  const LOGOUT_MIN_FEEDBACK = 250;
  let logoutHold = null;
  let isLoggingOut = false;

  async function logout(button) {
    if (isLoggingOut) return;
    isLoggingOut = true;
    // Ab hier bricht Loslassen nicht mehr ab; der volle Balken bleibt stehen, bis das Konto geschlossen und ausgeblendet ist.
    logoutHold = null;
    try {
      await state.client.auth.signOut();
      state.accountTab = null;
      closeAuthDialog();
    } finally {
      window.setTimeout(() => {
        button.classList.remove('is-holding');
        isLoggingOut = false;
      }, 500);
    }
  }

  function cancelLogoutHold() {
    if (!logoutHold) return;
    const { button, timer, startedAt } = logoutHold;
    logoutHold = null;
    window.clearTimeout(timer);
    window.setTimeout(() => {
      if (logoutHold?.button !== button) button.classList.remove('is-holding');
    }, Math.max(0, LOGOUT_MIN_FEEDBACK - (performance.now() - startedAt)));
  }

  function startLogoutHold(button) {
    if (logoutHold || isLoggingOut) return;
    button.classList.add('is-holding');
    logoutHold = { button, startedAt: performance.now(), timer: window.setTimeout(() => logout(button), LOGOUT_HOLD) };
  }

  function bindLogoutButton(button) {
    const isActivationKey = event => event.key === 'Enter' || event.key === ' ';
    button.style.setProperty('--logout-hold', `${LOGOUT_HOLD}ms`);
    button.setAttribute('aria-description', 'Zum Ausloggen zwei Sekunden gedrückt halten');
    button.addEventListener('pointerdown', event => {
      if (event.button === 0) startLogoutHold(button);
    });
    ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach(type => button.addEventListener(type, cancelLogoutHold));
    // Langes Drücken öffnet mobil sonst ein Kontextmenü und bricht das Halten ab.
    button.addEventListener('contextmenu', event => event.preventDefault());
    button.addEventListener('keydown', event => {
      if (!isActivationKey(event)) return;
      event.preventDefault();
      if (!event.repeat) startLogoutHold(button);
    });
    button.addEventListener('keyup', event => {
      if (!isActivationKey(event)) return;
      event.preventDefault();
      cancelLogoutHold();
    });
    // Hilfstechnik kann nicht gedrückt halten und löst nur einen Klick ohne Zeiger aus.
    button.addEventListener('click', event => {
      if (event.detail === 0) void logout(button);
    });
  }

  function consumeRequestedAccountOpen() {
    if (!shouldOpenAccountFromLink || !state.session?.user) return;
    shouldOpenAccountFromLink = false;
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    if (!state.client) return;
    const authForm = event.currentTarget;
    const formData = new FormData(authForm);
    const email = String(formData.get('email') || '').trim();
    const password = String(formData.get('password') || '');
    const submit = document.getElementById('auth-submit');
    if (state.authMode === 'signup' && getAuthMailCooldownRemaining() > 0) {
      setAuthMessage(`Du hast gerade schon eine Mail angefordert. Bitte warte noch ${formatAuthMailCooldown(getAuthMailCooldownRemaining())} Minuten; ein neuer Link würde den ersten ungültig machen.`, 'error');
      return;
    }
    submit.disabled = true;
    setAuthMessage(state.authMode === 'signup' ? 'Konto wird erstellt …' : 'Login läuft …');

    try {
      if (state.authMode === 'signup') {
        const { data, error } = await state.client.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: getAuthRedirectUrl() }
        });
        if (error) throw error;
        if (!data.session) {
          startAuthMailCooldown();
          setAuthMessage('Bitte bestätige deine E-Mail und logge dich danach ein. Schau bitte auch in deinem Spam-Ordner nach. Durch den Firmen-Mailfilter kann die Zustellung ein paar Minuten dauern.', 'success');
          return;
        }
      } else {
        const { error } = await state.client.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
      authForm.reset();
      if (courtAccountRequested || keepAccountOpenAfterLogin) {
        renderAuthState();
        void refresh({ includeTasks: true });
      } else closeAuthDialog();
    } catch (error) {
      setAuthMessage(getFriendlyAuthError(error), 'error');
    } finally {
      submit.disabled = false;
      updateAuthMailCooldown();
    }
  }

  const AUTH_ERROR_TEXTS = {
    invalid_credentials: 'E-Mail oder Passwort stimmen nicht.',
    email_not_confirmed: 'Deine E-Mail-Adresse ist noch nicht bestätigt. Bitte klicke zuerst auf den Link in der Bestätigungsmail.',
    user_already_exists: 'Für diese E-Mail gibt es bereits ein Konto.',
    email_exists: 'Für diese E-Mail gibt es bereits ein Konto.',
    weak_password: 'Das Passwort ist zu schwach. Bitte wähle ein Passwort mit mindestens 8 Zeichen.',
    same_password: 'Das neue Passwort muss sich vom bisherigen unterscheiden.',
    email_address_invalid: 'Diese E-Mail-Adresse ist ungültig.',
    over_email_send_rate_limit: 'Es wurden gerade zu viele E-Mails verschickt. Bitte warte einige Minuten und versuche es dann erneut.',
    over_request_rate_limit: 'Zu viele Versuche in kurzer Zeit. Bitte warte einen Moment und versuche es dann erneut.',
    otp_expired: 'Der Link ist abgelaufen oder wurde bereits verwendet. Bitte fordere einen neuen an.',
    user_not_found: 'Zu dieser E-Mail gibt es kein Konto.',
    signup_disabled: 'Neue Registrierungen sind derzeit nicht möglich.',
    session_not_found: 'Deine Sitzung ist abgelaufen. Bitte ausloggen und erneut einloggen.',
    session_expired: 'Deine Sitzung ist abgelaufen. Bitte ausloggen und erneut einloggen.',
    refresh_token_not_found: 'Deine Sitzung ist abgelaufen. Bitte ausloggen und erneut einloggen.'
  };

  const AUTH_ERROR_PATTERNS = [
    [/invalid login credentials/i, AUTH_ERROR_TEXTS.invalid_credentials],
    [/email not confirmed/i, AUTH_ERROR_TEXTS.email_not_confirmed],
    [/already (been )?registered|already exists/i, AUTH_ERROR_TEXTS.user_already_exists],
    [/should be different from the old/i, AUTH_ERROR_TEXTS.same_password],
    [/password/i, null],
    [/rate limit|too many requests|security purposes.*after/i, AUTH_ERROR_TEXTS.over_request_rate_limit],
    [/link is invalid|has expired|otp.*(expired|invalid)/i, AUTH_ERROR_TEXTS.otp_expired],
    [/refresh token|jwt.*expired|invalid.*token|session.*(missing|not found|expired)/i, AUTH_ERROR_TEXTS.session_expired],
    [/(invalid|unable to validate).*email|email.*invalid/i, AUTH_ERROR_TEXTS.email_address_invalid],
    [/user not found/i, AUTH_ERROR_TEXTS.user_not_found],
    [/signups? not allowed/i, AUTH_ERROR_TEXTS.signup_disabled],
    [/failed to fetch|network ?error|load failed/i, 'Keine Verbindung zum Server. Bitte prüfe deine Internetverbindung und versuche es erneut.']
  ];

  function getFriendlyAuthError(error) {
    const message = String(error?.message || 'Anmeldung fehlgeschlagen.');
    const codeText = AUTH_ERROR_TEXTS[String(error?.code || '')];
    if (codeText) return codeText;
    for (const [pattern, text] of AUTH_ERROR_PATTERNS) {
      if (!pattern.test(message)) continue;
      if (text) return text;
      if (/characters|at least|short/i.test(message)) return 'Das Passwort muss mindestens 8 Zeichen lang sein.';
      if (/weak|pwned|easy to guess/i.test(message)) return AUTH_ERROR_TEXTS.weak_password;
    }
    // Eigene Datenbankmeldungen sind bereits deutsch; nur englische Supabase-Texte werden ersetzt.
    if (!/[äöüß]/i.test(message) && /\b(the|is|not|invalid|failed|error|unable|must|should|please|request|user|could|unexpected|something|occurred)\b/i.test(message)) {
      return 'Das hat leider nicht geklappt. Bitte versuche es erneut.';
    }
    return message;
  }

  function getSafeConfirmationUrl() {
    if (!state.confirmationUrl) return null;
    try {
      const confirmationUrl = new URL(state.confirmationUrl);
      const supabaseUrl = new URL(window.PADEL_SUPABASE_CONFIG?.url || '');
      if (confirmationUrl.protocol !== 'https:' || confirmationUrl.origin !== supabaseUrl.origin) return null;
      if (confirmationUrl.pathname !== '/auth/v1/verify') return null;
      if (!confirmationUrl.searchParams.get('token') || !confirmationUrl.searchParams.get('type')) return null;
      return confirmationUrl;
    } catch (_error) {
      return null;
    }
  }

  function continueAuthConfirmation() {
    const confirmationUrl = getSafeConfirmationUrl();
    if (!confirmationUrl) {
      setAuthMessage('Dieser Bestätigungslink ist ungültig. Bitte fordere einen neuen Link an.', 'error');
      return;
    }
    window.location.assign(confirmationUrl.href);
  }

  function openPasswordChange() {
    if (!state.session?.user) return;
    state.passwordFlow = 'change';
    setAuthMessage('');
    renderAuthState();
  }

  function cancelPasswordChange() {
    if (state.passwordFlow !== 'change') return;
    state.passwordFlow = null;
    document.getElementById('auth-password-form')?.reset();
    setAuthMessage('');
    renderAuthState();
  }

  function getAuthRedirectUrl(flow) {
    if (!['http:', 'https:'].includes(window.location.protocol)) return undefined;
    const redirectUrl = new URL(window.location.pathname, window.location.origin);
    if (flow) redirectUrl.searchParams.set('auth', flow);
    return redirectUrl.href;
  }

  function getAuthMailCooldownRemaining() {
    try {
      const sentAt = Number(window.localStorage.getItem(AUTH_MAIL_COOLDOWN_KEY));
      return Number.isFinite(sentAt) ? Math.max(0, sentAt + AUTH_MAIL_COOLDOWN_MS - Date.now()) : 0;
    } catch (_error) {
      return 0;
    }
  }

  function formatAuthMailCooldown(remainingMs) {
    const seconds = Math.ceil(remainingMs / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function startAuthMailCooldown() {
    try {
      window.localStorage.setItem(AUTH_MAIL_COOLDOWN_KEY, String(Date.now()));
    } catch (_error) {
      // Ohne Speicher gilt die Sperre nur bis zum Neuladen.
    }
    updateAuthMailCooldown();
  }

  function updateAuthMailCooldown() {
    window.clearTimeout(authMailCooldownTimer);
    const remaining = getAuthMailCooldownRemaining();
    const resetButton = document.getElementById('auth-password-reset');
    if (resetButton) {
      resetButton.disabled = remaining > 0;
      resetButton.textContent = remaining > 0
        ? `Neuer Link in ${formatAuthMailCooldown(remaining)} möglich`
        : 'Passwort vergessen?';
    }
    const submitButton = document.getElementById('auth-submit');
    if (submitButton) {
      const blocked = state.authMode === 'signup' && remaining > 0;
      submitButton.disabled = blocked;
      submitButton.textContent = blocked
        ? `Neue Mail in ${formatAuthMailCooldown(remaining)} möglich`
        : (state.authMode === 'signup' ? 'Konto erstellen' : 'Einloggen');
    }
    if (remaining > 0) authMailCooldownTimer = window.setTimeout(updateAuthMailCooldown, 1000);
  }

  async function requestPasswordReset() {
    const emailInput = document.querySelector('#auth-form [name="email"]');
    const email = String(emailInput?.value || '').trim();
    if (!email || !emailInput?.checkValidity()) {
      emailInput?.reportValidity();
      setAuthMessage('Bitte gib zuerst deine E-Mail-Adresse ein.', 'error');
      return;
    }

    if (getAuthMailCooldownRemaining() > 0) {
      setAuthMessage(`Du hast gerade schon einen Link angefordert. Bitte warte noch ${formatAuthMailCooldown(getAuthMailCooldownRemaining())} Minuten; ein neuer Link würde den ersten ungültig machen.`, 'error');
      return;
    }
    setAuthMessage('Link wird gesendet …');
    const { error } = await state.client.auth.resetPasswordForEmail(email, {
      redirectTo: getAuthRedirectUrl('recovery')
    });
    if (error) setAuthMessage(getFriendlyAuthError(error), 'error');
    else {
      startAuthMailCooldown();
      setAuthMessage('Du erhältst eine E-Mail zum Zurücksetzen deines Passworts. Durch den Firmen-Mailfilter kann die Zustellung ein paar Minuten dauern. Schau bitte auch in deinem Spam-Ordner nach. Fordere bitte keinen zweiten Link an, sonst wird der erste ungültig.', 'success');
    }
  }

  function setAccountSettingsMessage(message, type = '') {
    const target = document.querySelector('[data-account-settings-message]');
    if (!target) return;
    target.textContent = message || '';
    target.className = `auth-message account-settings-message${type ? ` ${type}` : ''}`;
  }

  // Eigene Profilbilder liegen unter <spieler-id>/ im Bildspeicher; ohne Bild erscheint das Emoji.
  const PROFILE_IMAGE_BUCKET = 'player-images';
  const PROFILE_IMAGE_FILES = ['profile.webp', 'thumb.jpg'];

  function renderProfileImageSettings() {
    const section = document.querySelector('[data-account-profile-image]');
    if (!section) return;
    const playerId = isPlayerAccount() ? state.profile?.player_id : '';
    section.hidden = !playerId || !window.PadelPlayerImages || !window.PadelProfileImageEditor;
    if (section.hidden) return;
    const preview = section.querySelector('[data-account-profile-image-preview]');
    const emoji = section.querySelector('[data-account-profile-image-emoji]');
    const profileEmoji = (window.PADEL_PLAYERS || []).find(player => player.id === playerId)?.profileEmoji;
    emoji.textContent = ['👨', '👩'].includes(profileEmoji) ? profileEmoji : '👤';
    if (preview.dataset.playerImage !== playerId) {
      preview.dataset.playerImage = playerId;
      preview.dataset.playerImageVariant = 'profile';
    }
    window.PadelPlayerImages.apply(section);
    const hasImage = window.PadelPlayerImages.has(playerId);
    const zoomButton = section.querySelector('[data-account-profile-image-zoom]');
    if (zoomButton) zoomButton.disabled = !hasImage;
    const uploadButton = section.querySelector('[data-account-profile-image-upload]');
    const deleteButton = section.querySelector('[data-account-profile-image-delete]');
    uploadButton.textContent = hasImage ? 'Bild ändern' : 'Bild hochladen';
    uploadButton.disabled = state.profileImageBusy;
    deleteButton.hidden = !hasImage;
    deleteButton.disabled = state.profileImageBusy;
    deleteButton.textContent = state.profileImageDeleteArmed ? 'Wirklich löschen?' : 'Bild löschen';
    deleteButton.classList.toggle('is-armed', state.profileImageDeleteArmed);
  }

  async function uploadProfileImage(file) {
    const playerId = state.profile?.player_id;
    if (!file || !playerId || state.profileImageBusy) return;
    if (!file.type.startsWith('image/')) {
      setAuthMessage('Bitte wähle eine Bilddatei aus.', 'error');
      return;
    }
    state.profileImageDeleteArmed = false;
    let images;
    try {
      images = await window.PadelProfileImageEditor.open(file);
    } catch (error) {
      console.error('Profilbild konnte nicht geöffnet werden:', error);
      setAuthMessage('Das Bild konnte nicht geöffnet werden. Bitte versuche ein anderes Bild.', 'error');
      return;
    }
    if (!images) return;

    state.profileImageBusy = true;
    renderProfileImageSettings();
    setAuthMessage('Profilbild wird gespeichert …');
    try {
      const bucket = state.client.storage.from(PROFILE_IMAGE_BUCKET);
      for (const [name, blob] of [['profile.webp', images.profile], ['thumb.jpg', images.thumb]]) {
        const { error } = await bucket.upload(`${playerId}/${name}`, blob, {
          upsert: true,
          contentType: blob.type,
          cacheControl: '31536000'
        });
        if (error) throw error;
      }
      const { data: version, error } = await state.client.rpc('set_my_profile_image');
      if (error) throw error;
      window.PadelPlayerImages.setVersion(playerId, version);
      setAuthMessage('Profilbild gespeichert.', 'success');
    } catch (error) {
      console.error('Profilbild konnte nicht gespeichert werden:', error);
      setAuthMessage('Das Profilbild konnte nicht gespeichert werden. Bitte versuche es erneut.', 'error');
    } finally {
      state.profileImageBusy = false;
      renderProfileImageSettings();
    }
  }

  async function deleteProfileImage() {
    const playerId = state.profile?.player_id;
    if (!playerId || state.profileImageBusy) return;
    if (!state.profileImageDeleteArmed) {
      state.profileImageDeleteArmed = true;
      renderProfileImageSettings();
      return;
    }
    state.profileImageDeleteArmed = false;
    state.profileImageBusy = true;
    renderProfileImageSettings();
    setAuthMessage('Profilbild wird gelöscht …');
    try {
      const { error: removeError } = await state.client.rpc('remove_my_profile_image');
      if (removeError) throw removeError;
      window.PadelPlayerImages.setVersion(playerId, null);
      const { error } = await state.client.storage
        .from(PROFILE_IMAGE_BUCKET)
        .remove(PROFILE_IMAGE_FILES.map(name => `${playerId}/${name}`));
      if (error) console.error('Profilbild-Dateien konnten nicht entfernt werden:', error);
      setAuthMessage('Profilbild gelöscht.', 'success');
    } catch (error) {
      console.error('Profilbild konnte nicht gelöscht werden:', error);
      setAuthMessage('Das Profilbild konnte nicht gelöscht werden. Bitte versuche es erneut.', 'error');
    } finally {
      state.profileImageBusy = false;
      renderProfileImageSettings();
    }
  }

  let playTimeSetting = null;

  function styleAccountCheckbox(input) {
    input.classList.toggle('primary-button', input.checked);
    input.classList.toggle('secondary-button', !input.checked);
  }

  function renderPlayTimeSetting() {
    const row = document.querySelector('[data-account-play-time-row]');
    if (!row) return;
    const setting = playTimeSetting;
    row.hidden = !isPlayerAccount() || !state.profile?.player_id || !setting
      || setting.userId !== state.session?.user?.id || setting.value === undefined;
    if (row.hidden) return;
    for (const input of row.querySelectorAll('[data-account-play-time]')) {
      input.checked = (setting.pending ?? setting.value).includes(input.value);
      styleAccountCheckbox(input);
    }
  }

  async function loadPlayTimePreference() {
    const userId = state.session?.user?.id;
    if (!userId || !isPlayerAccount() || !state.profile?.player_id || playTimeSetting?.userId === userId) return;
    const setting = { userId, value: undefined, pending: null };
    playTimeSetting = setting;
    const { data, error } = await Promise.resolve(state.client.rpc('get_my_preferred_play_times')).catch(() => ({ error: true }));
    if (playTimeSetting !== setting || state.session?.user?.id !== userId) return;
    if (error) playTimeSetting = null;
    else setting.value = data ?? [];
    renderPlayTimeSetting();
  }

  async function savePlayTimePreference(input) {
    const setting = playTimeSetting;
    const userId = state.session?.user?.id;
    if (!setting || setting.userId !== userId || setting.value === undefined) return;
    const wasSaving = setting.pending !== null;
    const checked = input.closest('[data-account-play-time-row]').querySelectorAll('[data-account-play-time]:checked');
    setting.pending = Array.from(checked, option => option.value);
    renderPlayTimeSetting();
    if (wasSaving) return;

    while (setting.pending !== null) {
      const preferences = setting.pending;
      const { data, error } = await Promise.resolve(state.client.rpc('set_my_preferred_play_times', { p_preferences: preferences }))
        .catch(() => ({ error: true }));
      if (state.session?.user?.id !== userId || playTimeSetting !== setting) {
        setting.pending = null;
        return;
      }
      if (!error) setting.value = data ?? [];
      if (setting.pending !== preferences) continue;

      setting.pending = null;
      renderPlayTimeSetting();
      setAccountSettingsMessage(error ? 'Die Spielzeiten konnten nicht gespeichert werden.' : 'Bevorzugte Spielzeiten gespeichert.',
        error ? 'error' : 'success');
    }
  }

  let playerAbsences = null;
  const absenceWeekdays = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
  // Ohne eigene Wahl deckt eine Abwesenheit die gesamte buchbare Platzzeit ihrer Tage ab.
  const absenceDefaultTimes = { startsTime: '07:00', endsTime: '20:30', weeklyStartsTime: '07:00', weeklyEndsTime: '20:30' };

  function showAbsenceMessage(section, message = '', error = false) {
    const status = section.querySelector('[data-absence-message]');
    status.textContent = message;
    status.classList.toggle('error', error);
  }

  function syncAbsenceFields(form) {
    const weekly = form.elements.repeat.value === 'weekly';
    const onceFields = form.querySelector('[data-absence-once]');
    const weeklyFields = form.querySelector('[data-absence-weekly]');
    onceFields.hidden = onceFields.disabled = weekly;
    weeklyFields.hidden = weeklyFields.disabled = !weekly;
  }

  function showAbsenceEditor(section, absence = null, open = true) {
    const form = section.querySelector('[data-absence-form]');
    form.reset();
    form.removeAttribute('aria-busy');
    form.querySelectorAll('button, input').forEach(control => { control.disabled = false; });
    form.dataset.absenceId = absence?.id || '';
    const weekdays = absence?.weekdays || [];
    form.querySelector('[data-absence-repeat]').innerHTML = renderTrainingPicker({
      label: 'Wiederholung', name: 'repeat', value: weekdays.length ? 'weekly' : 'once',
      options: [{ value: 'once', label: 'Einmalig' }, { value: 'weekly', label: 'Jede Woche' }],
      menuId: 'account-absence-repeat-menu'
    });
    const onceAbsence = weekdays.length ? null : absence;
    const [startsOn = '', startsTime = ''] = String(onceAbsence?.starts_at || '').split('T');
    const [endsOn = '', endsTime = ''] = String(onceAbsence?.ends_at || '').split('T');
    form.elements.starts_on.value = startsOn;
    form.elements.ends_on.value = endsOn;
    const times = {
      startsTime, endsTime,
      weeklyStartsTime: weekdays.length ? absence.starts_at_time : '',
      weeklyEndsTime: weekdays.length ? absence.ends_at_time : ''
    };
    for (const [name, time] of Object.entries(times)) {
      const field = form.querySelector(`[data-schedule-time-field="${name}"]`);
      field.dataset.scheduleTimeDefault = String(time || '').slice(0, 5) || absenceDefaultTimes[name];
      field.innerHTML = renderScheduleTimeControls(name, field.dataset.scheduleTimeDefault);
    }
    syncDateTimeHints(form);
    for (const input of form.querySelectorAll('[name="weekday"]')) {
      input.checked = weekdays.includes(Number(input.value));
      styleAccountCheckbox(input);
    }
    form.querySelector('[data-absence-delete]').hidden = !absence;
    form.hidden = !open;
    placeAbsenceForm(section, form, open ? absence : null);
    syncAbsenceFields(form);
    if (open) form.querySelector('[data-training-picker-toggle]').focus();
  }

  // Bearbeiten öffnet das Formular unter dem Eintrag, eine neue Abwesenheit unter der Liste.
  function placeAbsenceForm(section, form, absence = null) {
    const item = absence && Array.from(section.querySelectorAll('[data-absence-edit]'))
      .find(button => button.dataset.absenceEdit === absence.id)?.closest('li');
    if (item) item.append(form);
    else section.querySelector('[data-absence-message]').before(form);
  }

  function renderAbsenceList(section, entries) {
    const list = section.querySelector('[data-absence-list]');
    const form = section.querySelector('[data-absence-form]');
    if (list.contains(form)) placeAbsenceForm(section, form);
    list.innerHTML = entries.map(absence => {
      const label = absence.weekdays?.length
        ? `Jede Woche · ${absence.weekdays.map(day => absenceWeekdays[day - 1]).join(', ')} · ${absence.starts_at_time.slice(0, 5)}–${absence.ends_at_time.slice(0, 5)} Uhr`
        : `Einmalig · ${formatTaskDate(...absence.starts_at.split('T'))} bis ${formatTaskDate(...absence.ends_at.split('T'))}`;
      return `<li><span>${escapeHtml(label)}</span><button type="button" class="text-link"
        data-absence-edit="${escapeHtml(absence.id)}" aria-label="${escapeHtml(`Bearbeiten: ${label}`)}">Bearbeiten</button></li>`;
    }).join('');
    list.hidden = !entries.length;
  }

  function renderPlayerAbsences() {
    const section = document.querySelector('[data-account-absences]');
    if (!section) return;
    const userId = state.session?.user?.id;
    const playerId = isPlayerAccount() && state.profile?.player_id;
    section.hidden = !userId || !playerId;
    if (section.hidden) {
      if (playerAbsences) clearAbsenceView(section);
      playerAbsences = null;
      return;
    }
    if (playerAbsences?.userId !== userId || playerAbsences.playerId !== playerId) {
      clearAbsenceView(section);
      playerAbsences = { userId, playerId, entries: [], loading: false, loaded: false, saving: false };
    }
    const settingsVisible = accountDesktop.matches
      ? Boolean(section.closest('dialog[open]') && !section.closest('[hidden]'))
      : getAccountTab() === 'settings';
    if (settingsVisible && !playerAbsences.loaded && !playerAbsences.loading
      && section.querySelector('[data-absence-retry]').hidden) void loadPlayerAbsences(section);
  }

  function clearAbsenceView(section) {
    showAbsenceEditor(section, null, false);
    renderAbsenceList(section, []);
    showAbsenceMessage(section);
    section.querySelector('[data-absence-add]').hidden = true;
    section.querySelector('[data-absence-retry]').hidden = true;
  }

  async function loadPlayerAbsences(section) {
    const view = playerAbsences;
    if (!view || view.loading) return;
    view.loading = true;
    const retry = section.querySelector('[data-absence-retry]');
    retry.hidden = true;
    showAbsenceMessage(section, 'Abwesenheiten werden geladen …');
    const { data, error } = await Promise.resolve(state.client.rpc('get_my_player_absences_v2')).catch(() => ({ error: true }));
    if (playerAbsences !== view || state.session?.user?.id !== view.userId) return;
    view.loading = false;
    view.loaded = !error;
    if (error) {
      retry.hidden = false;
      showAbsenceMessage(section, 'Die Abwesenheiten konnten nicht geladen werden.', true);
      return;
    }
    view.entries = data ?? [];
    renderAbsenceList(section, view.entries);
    section.querySelector('[data-absence-add]').hidden = false;
    showAbsenceMessage(section);
  }

  async function savePlayerAbsence(form, deleting = false) {
    const view = playerAbsences;
    if (!view?.loaded || view.saving || form.hidden) return;
    const section = form.closest('[data-account-absences]');
    const values = new FormData(form);
    const weekly = values.get('repeat') === 'weekly';
    const weekdays = weekly ? values.getAll('weekday').map(Number) : null;
    const id = form.dataset.absenceId || null;
    if (deleting && !id) return;
    const startTime = values.get(weekly ? 'weeklyStartsTime' : 'startsTime');
    const endTime = values.get(weekly ? 'weeklyEndsTime' : 'endsTime');
    if (!deleting && (!startTime || !endTime)) {
      showAbsenceMessage(section, 'Bitte Stunde und Minute auswählen.', true);
      return;
    }
    const from = weekly ? startTime : `${values.get('starts_on')}T${startTime}`;
    const until = weekly ? endTime : `${values.get('ends_on')}T${endTime}`;
    if (!deleting && weekly && !weekdays.length) {
      showAbsenceMessage(section, 'Wähle mindestens einen Wochentag aus.', true);
      form.querySelector('[name="weekday"]').focus();
      return;
    }
    if (!deleting && (!from || !until || from >= until)) {
      showAbsenceMessage(section, 'Das Ende muss nach dem Beginn liegen.', true);
      return;
    }
    view.saving = true;
    form.setAttribute('aria-busy', 'true');
    const controls = form.querySelectorAll('button, input');
    controls.forEach(control => { control.disabled = true; });
    const { data, error } = await Promise.resolve(deleting
      ? state.client.rpc('delete_my_player_absence_v2', { p_id: id })
      : state.client.rpc('save_my_player_absence_v2', {
        p_id: id, p_starts_at: weekly ? null : from, p_ends_at: weekly ? null : until,
        p_weekdays: weekdays,
        p_starts_at_time: weekly ? from : null, p_ends_at_time: weekly ? until : null
      })).catch(() => ({ error: true }));
    if (playerAbsences !== view || state.session?.user?.id !== view.userId) return;
    view.saving = false;
    form.removeAttribute('aria-busy');
    controls.forEach(control => { control.disabled = false; });
    if (error) {
      showAbsenceMessage(section, deleting ? 'Die Abwesenheit konnte nicht gelöscht werden.' : 'Die Abwesenheit konnte nicht gespeichert werden.', true);
      return;
    }
    view.entries = data ?? [];
    renderAbsenceList(section, view.entries);
    showAbsenceEditor(section, null, false);
    showAbsenceMessage(section, deleting ? 'Abwesenheit gelöscht.' : 'Abwesenheit gespeichert.');
    section.querySelector('[data-absence-add]').focus();
  }

  async function saveNotificationPreferences(changedInput) {
    const userId = state.session?.user?.id;
    if (!userId || !state.notificationPreferencesReady) return;
    const key = changedInput?.dataset?.emailNotification;
    if (!Object.hasOwn(state.notificationPreferences, key)) return;
    const previous = { ...state.notificationPreferences };
    state.notificationPreferences[key] = Boolean(changedInput.checked);
    state.notificationPreferencesReady = false;
    setAccountSettingsMessage('Einstellung wird gespeichert …');
    renderAuthState();

    const preferenceRpc = {
      calendarExtraTime: 'update_my_calendar_extra_time_preference',
      hallCodeMail: 'update_my_hall_code_mail_preference'
    }[key];
    const request = preferenceRpc
      ? state.client.rpc(preferenceRpc, { p_enabled: state.notificationPreferences[key] })
      : state.client.rpc('update_my_email_notification_preferences', {
        p_result_entry: state.notificationPreferences.resultEntry,
        p_result_confirmation: state.notificationPreferences.resultConfirmation,
        p_prediction_reminder: state.notificationPreferences.predictionReminder,
        p_calendar_invitation: state.notificationPreferences.calendarInvitation
      });
    const { data, error } = await request;
    if (state.session?.user?.id !== userId) return;
    if (error) {
      state.notificationPreferences = previous;
      state.notificationPreferencesReady = true;
      renderAuthState();
      setAccountSettingsMessage(getFriendlyAuthError(error), 'error');
      return;
    }
    applyNotificationPreferences(data);
    state.notificationPreferencesReady = true;
    renderAuthState();
    setAccountSettingsMessage('Einstellung gespeichert.', 'success');
  }

  function finishPasswordFlow() {
    state.passwordFlow = null;
    const url = new URL(window.location.href);
    url.searchParams.delete('auth');
    window.history.replaceState({}, '', `${url.pathname}${url.search}`);
    renderAuthState();
  }

  async function handlePasswordSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const currentPassword = String(formData.get('currentPassword') || '');
    const password = String(formData.get('password') || '');
    const confirmation = String(formData.get('passwordConfirmation') || '');
    if (password !== confirmation) {
      setAuthMessage('Die beiden Passwörter stimmen nicht überein.', 'error');
      return;
    }

    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    setAuthMessage('Passwort wird gespeichert …');
    if (state.passwordFlow === 'change') {
      const { error: signInError } = await state.client.auth.signInWithPassword({
        email: state.session?.user?.email || '',
        password: currentPassword
      });
      if (signInError) {
        setAuthMessage(/invalid login credentials/i.test(String(signInError.message || ''))
          ? 'Das aktuelle Passwort stimmt nicht.'
          : getFriendlyAuthError(signInError), 'error');
        submit.disabled = false;
        return;
      }
    }
    const { error } = await state.client.auth.updateUser({ password });
    if (error) setAuthMessage(getFriendlyAuthError(error), 'error');
    else {
      form.reset();
      finishPasswordFlow();
      setAuthMessage('Dein Passwort wurde gespeichert.', 'success');
    }
    submit.disabled = false;
  }

  function setPlayerInviteMessage(message, type = '') {
    const target = document.getElementById('player-invite-message');
    if (!target) return;
    target.textContent = message || '';
    target.className = `auth-message ${type}`.trim();
  }

  const PLAYER_INVITE_SUBJECT = 'Du bist zur PadelLiga eingeladen';

  function buildPlayerInviteGreeting(playerName) {
    const firstName = playerName?.trim().split(/\s+/)[0];
    return firstName ? `Hallo ${firstName},` : 'Hallo,';
  }

  function buildPlayerInviteCopy(actionLink, playerName) {
    return `Du bist zur PadelLiga eingeladen

${buildPlayerInviteGreeting(playerName)} für dich wurde ein persönliches Spielerprofil vorbereitet. Lege über den folgenden Link dein eigenes Passwort fest und aktiviere deinen Zugang.

Zugang einrichten
${actionLink}

Mit deinem Spielerzugang kannst du:

- deine anstehenden Partien und offenen Aufgaben sehen,
- Termine für deine Partien eintragen,
- Spielergebnisse melden und Vorschläge bestätigen,
- Trainings erfassen und bestätigen.

Dein persönliches Passwort stellt sicher, dass nur du Aktionen für dein Spielerprofil ausführen kannst. Der Administrator kennt dein Passwort nicht.

Falls du diese Einladung nicht erwartet hast, kannst du diese E-Mail ignorieren.

Viele Grüße
Dein Hanako-Leben-Squad`;
  }

  function buildPlayerInviteHtml(actionLink, playerName) {
    const safeLink = escapeHtml(actionLink);
    const safeGreeting = escapeHtml(buildPlayerInviteGreeting(playerName));
    return `<p><strong>Du bist zur PadelLiga eingeladen</strong></p>
<p>${safeGreeting} für dich wurde ein persönliches Spielerprofil vorbereitet. Lege über den folgenden Link dein eigenes Passwort fest und aktiviere deinen Zugang.</p>
<p><a href="${safeLink}"><strong>Zugang einrichten</strong></a></p>
<p>Mit deinem Spielerzugang kannst du:</p>
<ul>
  <li>deine anstehenden Partien und offenen Aufgaben sehen,</li>
  <li>Termine für deine Partien eintragen,</li>
  <li>Spielergebnisse melden und Vorschläge bestätigen,</li>
  <li>Trainings erfassen und bestätigen.</li>
</ul>
<p>Dein persönliches Passwort stellt sicher, dass nur du Aktionen für dein Spielerprofil ausführen kannst. Der Administrator kennt dein Passwort nicht.</p>
<p>Falls du diese Einladung nicht erwartet hast, kannst du diese E-Mail ignorieren.</p>
<p>Viele Grüße<br>Dein Hanako-Leben-Squad</p>`;
  }

  function renderPlayerInviteDraft() {
    const output = document.getElementById('player-invite-output');
    const subject = document.getElementById('player-invite-subject');
    const copy = document.getElementById('player-invite-copy');
    if (!output || !subject || !copy) return;
    output.hidden = !state.invitationDraft;
    subject.value = state.invitationDraft?.subject || '';
    copy.innerHTML = state.invitationDraft?.html || '';
  }

  function clearPlayerInviteDraft() {
    state.invitationDraft = null;
    renderPlayerInviteDraft();
  }

  async function writeClipboardText(value, htmlValue = '') {
    if (htmlValue && navigator.clipboard?.write && window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob([value], { type: 'text/plain' }),
        'text/html': new Blob([htmlValue], { type: 'text/html' })
      })]);
      return;
    }
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }

    const previousFocus = document.activeElement;
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    const container = previousFocus?.closest('dialog[open]') || document.querySelector('dialog[open]') || document.body;
    container.append(textarea);
    try {
      textarea.select();
      if (!document.execCommand('copy')) throw new Error('Kopieren fehlgeschlagen.');
    } finally {
      textarea.remove();
      previousFocus?.focus({ preventScroll: true });
    }
  }

  async function copyPlayerInviteText(value, successMessage, htmlValue = '') {
    if (!value) return;
    try {
      await writeClipboardText(value, htmlValue);
      setPlayerInviteMessage(successMessage, 'success');
    } catch (_error) {
      setPlayerInviteMessage('Kopieren war nicht möglich. Markiere den Text bitte direkt im Feld.', 'error');
    }
  }

  function renderInvitePlayerOptions() {
    const select = document.getElementById('player-invite-player');
    if (!select) return;
    const selectedValue = select.value;
    select.replaceChildren(new Option('Spieler auswählen', ''));
    state.invitationPlayers.forEach(player => {
      const suffix = player.account_status === 'active'
        ? ' · Konto vorhanden'
        : player.account_status === 'pending'
          ? ' · Einladung offen'
          : player.account_status === 'assigned' ? ' · E-Mail hinterlegt' : '';
      const option = new Option(`${player.display_name}${suffix}`, player.player_id);
      select.add(option);
    });
    if (state.invitationPlayers.some(player => player.player_id === selectedValue)) {
      select.value = selectedValue;
    }
  }

  async function openPlayerInviteDialog() {
    if (!state.session?.user || state.profile?.app_role !== 'admin') return;
    state.invitationPlayers = [];
    clearPlayerInviteDraft();
    renderInvitePlayerOptions();
    const select = document.getElementById('player-invite-player');
    if (select) select.disabled = true;
    setPlayerInviteMessage('Spieler werden geladen …');
    const dialog = document.getElementById('player-invite-dialog');
    if (dialog && !dialog.open) dialog.showModal();

    const { data, error } = await state.client.rpc('get_admin_player_invitation_options');
    if (error) setPlayerInviteMessage(getFriendlyAuthError(error), 'error');
    else {
      state.invitationPlayers = data || [];
      renderInvitePlayerOptions();
      setPlayerInviteMessage('');
    }
    if (select) select.disabled = Boolean(error);
  }

  function closePlayerInviteDialog() {
    document.getElementById('player-invite-dialog')?.close();
  }

  async function getFunctionErrorMessage(error) {
    try {
      const payload = await error?.context?.json();
      if (payload?.error) return String(payload.error);
    } catch (_error) {
      // The generic SDK error below still gives the admin a useful failure state.
    }
    return String(error?.message || 'Die Einladung konnte nicht vorbereitet werden.');
  }

  async function handlePlayerInviteSubmit(event) {
    event.preventDefault();
    if (state.profile?.app_role !== 'admin') return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    const action = event.submitter?.dataset.playerEmailAction === 'prepare' ? 'prepare' : 'assign';
    const buttons = [...form.querySelectorAll('button[type="submit"]')];
    buttons.forEach(button => { button.disabled = true; });
    clearPlayerInviteDraft();
    setPlayerInviteMessage(action === 'prepare' ? 'Einladungslink wird erstellt …' : 'E-Mail wird zugeordnet …');

    const payload = {
      p_player_id: String(formData.get('playerId') || ''),
      p_email: String(formData.get('email') || '').trim()
    };
    const response = action === 'prepare'
      ? await state.client.functions.invoke('invite-player', {
          body: { playerId: payload.p_player_id, email: payload.p_email }
        })
      : await state.client.rpc('save_player_email_assignment', payload);
    const { data, error } = response;
    if (error) {
      setPlayerInviteMessage(
        action === 'prepare' ? await getFunctionErrorMessage(error) : getFriendlyAuthError(error),
        'error'
      );
    }
    else {
      const invitedPlayer = state.invitationPlayers.find(player => player.player_id === String(formData.get('playerId') || ''));
      if (invitedPlayer) {
        invitedPlayer.account_status = data?.status === 'linked'
          ? 'active'
          : action === 'prepare'
            ? (data?.accountStatus === 'active' ? 'active' : 'pending')
            : 'assigned';
      }
      if (data?.status === 'prepared' && data?.actionLink) {
        const invitedPlayerName = invitedPlayer?.display_name;
        state.invitationDraft = {
          actionLink: data.actionLink,
          subject: PLAYER_INVITE_SUBJECT,
          message: buildPlayerInviteCopy(data.actionLink, invitedPlayerName),
          html: buildPlayerInviteHtml(data.actionLink, invitedPlayerName)
        };
        renderPlayerInviteDraft();
      }
      form.reset();
      renderInvitePlayerOptions();
      setPlayerInviteMessage(
        data?.status === 'linked'
          ? 'Das bestehende Konto wurde mit dem Spieler verknüpft.'
          : action === 'prepare' ? 'Die Einladung ist vorbereitet und kann jetzt kopiert werden.' : 'Arbeits-E-Mail wurde hinterlegt.',
        'success'
      );
    }
    buttons.forEach(button => { button.disabled = false; });
  }

  function isValidTiebreakScore(score, target) {
    return window.PadelScoreInput.isValidTiebreak(
      window.PadelScoreInput.parseScorePair(score[0], score[1]),
      target
    );
  }

  function validateResultSet(score, label) {
    if (score.every(value => value === null)) throw new Error(`${label} fehlt.`);
    if (!score.every(value => Number.isInteger(value) && value >= 0)) throw new Error(`${label}: Score unvollständig.`);
    if (score[0] === score[1]) throw new Error(`${label} benötigt einen eindeutigen Sieger.`);
    if (!window.PadelScoreInput.isValidRegularSet(window.PadelScoreInput.parseScorePair(score[0], score[1]))) {
      throw new Error(`${label}: Nur 6:X, 7:5 oder 7:6 sind gültig.`);
    }
    return score[0] > score[1] ? 1 : 2;
  }

  function validateSetTiebreak(form, score, setIndex, setWinner, label) {
    const needsTiebreak = Math.max(...score) === 7 && Math.min(...score) === 6;
    if (!needsTiebreak) return null;
    const tiebreak = readScorePair(form, 'set-tiebreak', setIndex);
    if (tiebreak.some(value => value === null)) throw new Error(`${label}: Satz-Tiebreak fehlt.`);
    if (!isValidTiebreakScore(tiebreak, 7)) {
      throw new Error(`${label}: Der Satz-Tiebreak benötigt einen regelkonformen Endstand.`);
    }
    const tiebreakWinner = tiebreak[0] > tiebreak[1] ? 1 : 2;
    if (tiebreakWinner !== setWinner) throw new Error(`${label}: Satz- und Tiebreak-Sieger stimmen nicht überein.`);
    return tiebreak;
  }

  function formatResultSet(score, tiebreak = null) {
    return `${score[0]}:${score[1]}${tiebreak ? ` (${tiebreak[0]}:${tiebreak[1]})` : ''}`;
  }

  function readResultScore(form) {
    const format = form.dataset?.resultFormat || 'best-of-three';
    const regularSetCount = format === 'single-set' ? 1 : 2;
    const scores = Array.from({ length: regularSetCount }, (_, setIndex) => readScorePair(form, 'set', setIndex));
    const setWinners = scores.map((score, setIndex) => validateResultSet(
      score,
      format === 'single-set' ? 'Der Satz' : `Satz ${setIndex + 1}`
    ));
    const setTiebreaks = scores.map((score, setIndex) => validateSetTiebreak(
      form,
      score,
      setIndex,
      setWinners[setIndex],
      format === 'single-set' ? 'Der Satz' : `Satz ${setIndex + 1}`
    ));
    const regularResult = scores.map((score, index) => formatResultSet(score, setTiebreaks[index])).join(', ');

    if (format === 'single-set') {
      return {
        actualSets: setWinners[0] === 1 ? '1:0' : '0:1',
        winner: setWinners[0],
        resultDetails: regularResult
      };
    }

    const firstTwoWins = setWinners.reduce((wins, winner) => {
      wins[winner - 1] += 1;
      return wins;
    }, [0, 0]);
    const matchTiebreak = readScorePair(form, 'match-tiebreak', 0);
    const decidingStarted = matchTiebreak.some(value => value !== null);
    if (firstTwoWins[0] === firstTwoWins[1] && !decidingStarted) {
      throw new Error('Bei 1:1 bitte auch den Match-Tiebreak eingeben.');
    }
    if (firstTwoWins[0] !== firstTwoWins[1] && decidingStarted) {
      throw new Error('Bei einem Ergebnis von 2:0 ist kein Match-Tiebreak mehr nötig.');
    }
    if (decidingStarted && !isValidTiebreakScore(matchTiebreak, 10)) {
      throw new Error('Der Match-Tiebreak benötigt einen regelkonformen Endstand.');
    }

    const setWins = [...firstTwoWins];
    if (decidingStarted) setWins[matchTiebreak[0] > matchTiebreak[1] ? 0 : 1] += 1;
    const actualSets = `${setWins[0]}:${setWins[1]}`;
    return {
      actualSets,
      winner: setWins[0] === 2 ? 1 : 2,
      resultDetails: decidingStarted ? `${regularResult} – ${matchTiebreak[0]}:${matchTiebreak[1]}` : regularResult
    };
  }

  function updateResultSummary(form) {
    if (!form) return;
    const format = form.dataset?.resultFormat || 'best-of-three';
    const regularSetCount = format === 'single-set' ? 1 : 2;
    const regularScores = Array.from({ length: regularSetCount }, (_, setIndex) => readScorePair(form, 'set', setIndex));
    regularScores.forEach((score, setIndex) => {
      const needsTiebreak = score.every(Number.isInteger) && Math.max(...score) === 7 && Math.min(...score) === 6;
      const tiebreak = form.querySelector(`[data-result-set-tiebreak="${setIndex}"]`);
      if (tiebreak) tiebreak.hidden = !needsTiebreak;
      tiebreak?.querySelectorAll('input, button').forEach(control => {
        if (!needsTiebreak && control.matches('input')) control.value = '';
        if (control.matches('input')) control.required = needsTiebreak;
        control.disabled = !needsTiebreak;
      });
    });
    const validRegularScores = regularScores.every(score => window.PadelScoreInput.isValidRegularSet(
      window.PadelScoreInput.parseScorePair(score[0], score[1])
    ));
    const decisionEnabled = format !== 'single-set' && validRegularScores && hasSplitFirstTwoSets(regularScores);
    form.querySelector('[data-result-decision]')?.querySelectorAll('input, button').forEach(control => {
      if (!decisionEnabled && control.matches('input')) control.value = '';
      if (control.matches('input')) control.required = decisionEnabled;
      control.disabled = !decisionEnabled;
    });

    const target = form.querySelector('[data-result-summary]');
    if (!target) return;
    target.classList.remove('is-valid', 'is-invalid', 'is-partial');
    try {
      const result = readResultScore(form);
      target.textContent = `${result.resultDetails} · automatisch ${result.actualSets}`;
      target.classList.add('is-valid');
    } catch (error) {
      const hasStarted = [...form.querySelectorAll('[data-result-score]:not(:disabled)')]
        .some(input => String(input.value).trim() !== '');
      if (!hasStarted) {
        target.textContent = 'Satzergebnis wird automatisch berechnet.';
        return;
      }
      target.textContent = error.message || 'Bitte das Ergebnis prüfen.';
      target.classList.add(/fehlt|Match-Tiebreak eingeben/i.test(target.textContent) ? 'is-partial' : 'is-invalid');
    }
  }

  function initializeResultScorePair(input) {
    if (!input || String(input.value).trim() === '') return;
    const pair = input.closest('.score-counter-pair');
    const inputs = [...(pair?.querySelectorAll('[data-result-score]') || [])];
    const changedTeamIndex = inputs.indexOf(input);
    const nextValues = window.PadelScoreInput.initializePairValues(inputs.map(field => field.value), changedTeamIndex);
    inputs.forEach((field, teamIndex) => { field.value = nextValues[teamIndex]; });
  }

  async function handleScheduleSubmit(event) {
    event.preventDefault();
    const form = event.target;
    const data = new FormData(form);
    if (!data.get('scheduledTime')) {
      setAuthMessage('Bitte Stunde und Minute auswählen.', 'error');
      return;
    }
    const button = form.querySelector('[type="submit"]');
    if (button) button.disabled = true;
    setAuthMessage('Partie wird terminiert …');
    const matchAt = buildMatchAtValue(
      String(data.get('scheduledDate') || ''),
      String(data.get('scheduledTime') || '')
    );
    try {
      const bookingId = data.get('courtBookingId') ? Number(data.get('courtBookingId')) : null;
      let response = await state.client.rpc('schedule_match', {
        p_match_id: form.dataset.matchSchedule,
        p_match_at: matchAt,
        p_court_booking_id: bookingId
      });
      if (response.error?.code === 'PGRST202' && !bookingId) {
        response = await state.client.rpc('schedule_match', {
          p_match_id: form.dataset.matchSchedule,
          p_match_at: matchAt
        });
      }
      if (response.error) throw response.error;
      setAuthMessage('Partie wurde terminiert. Schläger werden gebucht …');
      const racket = await syncRacketBooking('match', form.dataset.matchSchedule);
      setAuthMessage(withCalendarNote(withRacketNote('Partie wurde terminiert.', racket, form.querySelector('[data-racket-check]')), matchAt), 'success');
      await refresh();
    } catch (error) {
      setAuthMessage(error.message || 'Die Partie konnte nicht terminiert werden.', 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  function openUnscheduleDialog(button) {
    const dialog = document.getElementById('unschedule-match-dialog');
    if (!dialog) return;
    dialog.dataset.matchId = button.dataset.matchUnschedule;
    unscheduleTrigger = button;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('.secondary-button:not(.modal-close-button)[data-unschedule-close]')?.focus();
  }

  function closeUnscheduleDialog() {
    document.getElementById('unschedule-match-dialog')?.close();
  }

  function openTrainingDeleteDialog(button) {
    const dialog = document.getElementById('delete-training-dialog');
    if (!dialog) return;
    dialog.dataset.sessionId = button.dataset.trainingDelete;
    trainingDeleteTrigger = button;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('.secondary-button:not(.modal-close-button)[data-training-delete-close]')?.focus();
  }

  function closeTrainingDeleteDialog() {
    document.getElementById('delete-training-dialog')?.close();
  }

  function openUnrateDialog(button) {
    const dialog = document.getElementById('unrate-match-dialog');
    if (!dialog) return;
    dialog.dataset.matchId = button.dataset.matchCancel;
    unrateTrigger = button;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('.secondary-button:not(.modal-close-button)[data-unrate-close]')?.focus();
  }

  function closeUnrateDialog() {
    document.getElementById('unrate-match-dialog')?.close();
  }

  async function handleUnscheduleMatch(matchId, button) {
    if (button) button.disabled = true;
    setAuthMessage('Termin wird gelöscht …');
    try {
      const { error } = await state.client.rpc('unschedule_match', { p_match_id: matchId });
      if (error) throw error;
      await syncRacketBooking('match', matchId);
      setAuthMessage('Termin wurde gelöscht.', 'success');
      await refresh();
    } catch (error) {
      setAuthMessage(error.message || 'Der Termin konnte nicht gelöscht werden.', 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function handleCancelMatch(matchId, button) {
    if (button) button.disabled = true;
    setAuthMessage('Partie wird aus der Wertung genommen …');
    try {
      const { error } = await state.client.rpc('cancel_match', { p_match_id: matchId });
      if (error) throw error;
      await syncRacketBooking('match', matchId);
      setAuthMessage('Partie wurde als „ohne Wertung“ markiert.', 'success');
      await refresh();
      publishOfficialResultChange(matchId);
    } catch (error) {
      setAuthMessage(error.message || 'Die Partie konnte nicht aus der Wertung genommen werden.', 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function handleResultSubmit(event) {
    event.preventDefault();
    const form = event.target;
    const data = new FormData(form);
    const playedOn = String(data.get('playedOn') || '');
    const playedTime = String(data.get('playedTime') || '');
    if (!playedTime) {
      setAuthMessage('Bitte Stunde und Minute auswählen.', 'error');
      return;
    }
    const button = form.querySelector('[type="submit"]');
    const resultIsOfficialImmediately = state.profile?.app_role === 'admin';
    try {
      const { resultDetails, actualSets, winner } = readResultScore(form);
      const task = state.resultTasks.find(item => String(item.match_id) === String(form.dataset.resultSubmit));
      if (isUnchangedResultProposal(task, resultDetails, actualSets, winner, playedOn, playedTime)) {
        const summary = form.querySelector('[data-result-summary]');
        if (summary) {
          summary.textContent = UNCHANGED_PROPOSAL_MESSAGE;
          summary.className = 'result-entry-summary is-invalid';
        }
        return;
      }
      button.disabled = true;
      setAuthMessage('Ergebnis wird gespeichert …');
      const absent=form.elements?.absent?.value;
      const { error } = await state.client.rpc(absent?'league_submit_result':'submit_match_result', {
        ...(absent?{p_owner:absent,p_helper:form.elements.substitute.value||null,p_guest:form.elements.guestName.value||null}:{}),
        p_match_id: form.dataset.resultSubmit,
        p_result_details: resultDetails,
        p_actual_sets: actualSets,
        p_winner: winner,
        p_match_at: buildMatchAtValue(playedOn, playedTime)
      });
      if (error) throw error;
      setAuthMessage(resultIsOfficialImmediately ? 'Ergebnis wurde direkt eingetragen.' : 'Ergebnis wurde an das andere Team gesendet.', 'success');
      await refresh();
      if (resultIsOfficialImmediately) publishOfficialResultChange(form.dataset.resultSubmit);
    } catch (error) {
      setAuthMessage(error.message || 'Das Ergebnis konnte nicht gespeichert werden.', 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function confirmResult(proposalId, button) {
    if (button) button.disabled = true;
    setAuthMessage('Ergebnis wird bestätigt …');
    try {
      const { error } = await state.client.rpc('confirm_match_result', { p_proposal_id: Number(proposalId) });
      if (error) throw error;
      setAuthMessage('Ergebnis bestätigt. Rangliste und Elo wurden aktualisiert.', 'success');
      await refresh();
      publishOfficialResultChange();
    } catch (error) {
      setAuthMessage(error.message || 'Das Ergebnis konnte nicht bestätigt werden.', 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  function getTrainingPairing(playerIds, pairing) {
    if (pairing === 'ac_bd') return [[playerIds[0], playerIds[2]], [playerIds[1], playerIds[3]]];
    if (pairing === 'ad_bc') return [[playerIds[0], playerIds[3]], [playerIds[1], playerIds[2]]];
    return [[playerIds[0], playerIds[1]], [playerIds[2], playerIds[3]]];
  }

  function getTrainingProposalSignature(proposal) {
    return JSON.stringify({
      playedOn: String(proposal?.played_on || proposal?.playedOn || ''),
      displayTime: String(proposal?.display_time || proposal?.displayTime || '').slice(0, 5),
      playerIds: [...(proposal?.player_ids || proposal?.playerIds || [])].map(String).sort(),
      guestNames: Object.entries(normalizeTrainingGuestNames(proposal?.guest_names || proposal?.guestNames || {}))
        .sort(([left], [right]) => left.localeCompare(right)),
      rounds: (proposal?.rounds || []).map(round => ({
        teamOneIds: [...(round.team_one_ids || round.teamOneIds || [])].map(String).sort(),
        teamTwoIds: [...(round.team_two_ids || round.teamTwoIds || [])].map(String).sort(),
        resultFormat: String(round.result_format || round.resultFormat || ''),
        resultDetails: String(round.result_details || round.resultDetails || '').trim()
      }))
    });
  }

  function getTrainingSetData(round, setIndex) {
    const label = `Satz ${setIndex + 1}`;
    const score = readScorePair(round, 'set', setIndex);
    const classification = window.PadelScoreInput.classifyRegularSet(score[0], score[1]);
    if (classification.state === 'invalid') {
      throw new Error(`${label}: Nur erreichbare Zwischenstände sowie 6:X, 7:5 oder 7:6 sind gültig.`);
    }
    if (classification.state === 'empty') {
      return {
        state: 'empty',
        score,
        tiebreak: [null, null],
        details: '',
        payload: { team_one: null, team_two: null, tiebreak_team_one: null, tiebreak_team_two: null }
      };
    }

    let tiebreak = [null, null];
    const needsTiebreak = classification.state === 'complete'
      && Math.max(...score) === 7
      && Math.min(...score) === 6;
    if (needsTiebreak) {
      tiebreak = readScorePair(round, 'set-tiebreak', setIndex);
      const tiebreakClassification = window.PadelScoreInput.classifyTiebreak(tiebreak[0], tiebreak[1], 7);
      if (tiebreakClassification.state !== 'complete') {
        throw new Error(`${label}: Der Satz-Tiebreak benötigt einen regelkonformen Endstand.`);
      }
      const setWinner = score[0] > score[1] ? 1 : 2;
      const tiebreakWinner = tiebreak[0] > tiebreak[1] ? 1 : 2;
      if (setWinner !== tiebreakWinner) {
        throw new Error(`${label}: Satz- und Tiebreak-Sieger stimmen nicht überein.`);
      }
    }

    return {
      state: classification.state,
      score,
      tiebreak,
      details: `${score[0]}:${score[1]}${needsTiebreak ? ` (${tiebreak[0]}:${tiebreak[1]})` : ''}`,
      payload: {
        team_one: score[0],
        team_two: score[1],
        tiebreak_team_one: needsTiebreak ? tiebreak[0] : null,
        tiebreak_team_two: needsTiebreak ? tiebreak[1] : null
      }
    };
  }

  function getTrainingResultData(round) {
    const resultFormat = round.querySelector('[name="resultFormat"]').value;
    const config = getTrainingFormatConfig(resultFormat);
    const sets = Array.from({ length: config.regularSetCount }, (_, setIndex) => getTrainingSetData(round, setIndex));
    let foundEmptySet = false;
    sets.forEach(set => {
      if (set.state === 'empty') foundEmptySet = true;
      else if (foundEmptySet) throw new Error('Zwischen ausgefüllten Sätzen darf kein Satz leer bleiben.');
    });
    const enteredSets = sets.filter(set => set.state !== 'empty');
    if (!enteredSets.length || !enteredSets.some(set => set.score.some(value => Number(value) > 0))) {
      throw new Error('Bitte mindestens einen Spielstand eingeben.');
    }

    const completedSetCount = sets.filter(set => set.state === 'complete').length;
    const regularScores = sets.map(set => set.score);
    let matchTiebreak = { state: 'empty', score: [null, null], details: '' };
    if (config.hasMatchTiebreak) {
      const firstTwoComplete = sets.every(set => set.state === 'complete');
      const splitSets = firstTwoComplete && hasSplitFirstTwoSets(regularScores);
      const score = readScorePair(round, 'match-tiebreak', 0);
      const classification = window.PadelScoreInput.classifyTiebreak(score[0], score[1], 10);
      if (firstTwoComplete && !splitSets) {
        throw new Error('Beim Format „2 Sätze + Match-Tiebreak“ müssen die ersten beiden Sätze 1:1 enden.');
      }
      if (!splitSets && classification.state !== 'empty') {
        throw new Error('Der Match-Tiebreak wird erst nach einem Satzstand von 1:1 eingegeben.');
      }
      if (classification.state === 'invalid') {
        throw new Error('Der Match-Tiebreak benötigt einen erreichbaren Zwischen- oder Endstand.');
      }
      matchTiebreak = {
        state: splitSets ? classification.state : 'empty',
        score,
        details: splitSets && classification.state !== 'empty' ? `${score[0]}:${score[1]}` : ''
      };
    }

    const regularResult = enteredSets.map(set => set.details).join(', ');
    const resultDetails = matchTiebreak.details ? `${regularResult} – ${matchTiebreak.details}` : regularResult;
    const isComplete = sets.every(set => set.state === 'complete')
      && (!config.hasMatchTiebreak || matchTiebreak.state === 'complete');
    return {
      resultDetails,
      resultFormat,
      setCount: config.sectionCount,
      isComplete,
      completedSetCount,
      matchWeight: completedSetCount * 0.5,
      sets: sets.map(set => set.payload),
      matchTiebreak: config.hasMatchTiebreak ? {
        team_one: matchTiebreak.score[0],
        team_two: matchTiebreak.score[1]
      } : null
    };
  }

  function isTrainingSetComplete(round, setIndex) {
    try {
      return getTrainingSetData(round, setIndex).state === 'complete';
    } catch (_error) {
      return false;
    }
  }

  function updateScoreSummaryFor(input) {
    const trainingRound = input.closest('[data-training-round]');
    if (trainingRound) updateTrainingRoundSummary(trainingRound);
    else updateResultSummary(input.closest('[data-result-submit]'));
  }

  function updateTrainingRoundSummary(round) {
    if (!round) return;
    const format = round.querySelector('[name="resultFormat"]')?.value || 'one_set';
    const config = getTrainingFormatConfig(format);
    const scores = Array.from({ length: config.regularSetCount }, (_, setIndex) => readScorePair(round, 'set', setIndex));
    scores.forEach((score, setIndex) => {
      const needsTiebreak = score.every(Number.isInteger) && Math.max(...score) === 7 && Math.min(...score) === 6;
      const tiebreak = round.querySelector(`[data-result-set-tiebreak="${setIndex}"]`);
      if (tiebreak) tiebreak.hidden = !needsTiebreak;
      tiebreak?.querySelectorAll('input, button').forEach(control => {
        if (!needsTiebreak && control.matches('input')) control.value = '';
        control.disabled = !needsTiebreak;
      });
    });

    const decisionEnabled = Boolean(config.hasMatchTiebreak
      && scores.every((_score, setIndex) => isTrainingSetComplete(round, setIndex))
      && hasSplitFirstTwoSets(scores));
    round.querySelector('[data-result-decision]')?.querySelectorAll('input, button').forEach(control => {
      if (!decisionEnabled && control.matches('input')) control.value = '';
      control.disabled = !decisionEnabled;
    });

    const target = round.querySelector('[data-training-round-summary]');
    if (!target) return;
    target.classList.remove('is-valid', 'is-invalid', 'is-partial');
    const hasStarted = [...round.querySelectorAll('[data-result-score]:not(:disabled)')]
      .some(input => String(input.value).trim() !== '');
    if (!hasStarted) {
      target.textContent = 'Satzergebnis wird automatisch berechnet.';
      return;
    }
    try {
      const result = getTrainingResultData(round);
      const weightLabel = result.matchWeight.toLocaleString('de-DE');
      target.textContent = `${result.resultDetails} · ${result.isComplete ? 'vollständig' : 'unvollständig'} · ${weightLabel} Wertung`;
      target.classList.add(result.isComplete ? 'is-valid' : 'is-partial');
    } catch (error) {
      target.textContent = error.message || 'Bitte das Ergebnis prüfen.';
      target.classList.add('is-invalid');
    }
  }

  function setTrainingMessage(message, type = '', form = document.getElementById('training-form')) {
    const target = form?.querySelector('[data-training-message]');
    if (!target) return;
    target.textContent = message || '';
    target.className = `auth-message training-message${type ? ` ${type}` : ''}`;
  }

  function setTrainingToggleState(open) {
    const group = document.getElementById('training-form-group');
    if (!group) return;
    const trainingToggle = document.querySelector('[data-training-toggle]');
    trainingToggle?.setAttribute('aria-expanded', String(open));
    trainingToggle?.setAttribute('aria-label', open ? 'Training schließen' : 'Training hinzufügen');
    if (!open) {
      group.querySelector(':popover-open')?.hidePopover();
      if (group.contains(document.activeElement)) trainingToggle?.focus({ preventScroll: true });
    }
    group.inert = !open;
  }

  function openNewTrainingForm(form) {
    if (!form.closest('[data-training-form-group]').inert) return;
    form.reset();
    syncDateTimeHints(form);
    resetScheduleTimeFields(form);
    setTrainingMessage('', '', form);
    setTrainingToggleState(true);
    renderTrainingForm();
  }

  function closeTrainingForm(form = document.getElementById('training-form')) {
    if (!form) return;
    closeTrainingPickerMenus();
    if (form.id === 'training-form') {
      setTrainingToggleState(false);
      return;
    }
    form.hidden = true;
    setTrainingMessage('', '', form);
    if (form.dataset.trainingAlternative) {
      const task = state.trainingTasks.find(item => Number(item.session_id) === Number(form.dataset.trainingAlternative));
      if (task) renderTrainingForm(task.player_ids, getTrainingRoundValues(task), form, task.guest_names);
      const toggle = form.closest('.training-task-card')?.querySelector('[data-training-edit]');
      if (toggle) toggle.textContent = 'Alternative eingeben';
      return;
    }
    form.reset();
    syncDateTimeHints(form);
    resetScheduleTimeFields(form);
    renderTrainingForm();
  }

  function handleTrainingInvalid(event) {
    const form = event.target.closest('.training-form');
    if (!form) return;
    if (form.querySelector(':invalid') !== event.target) return;
    const label = event.target.closest('label')?.querySelector('span')?.textContent?.trim()
      || event.target.getAttribute('aria-label')
      || 'Pflichtfeld';
    setTrainingMessage(`Bitte „${label}“ ausfüllen.`, 'error', form);
  }

  async function handleTrainingSubmit(event) {
    event.preventDefault();
    const form = event.target;
    setTrainingMessage('', '', form);
    const data = new FormData(form);
    if (!data.get('displayTime')) {
      setTrainingMessage('Bitte Stunde und Minute auswählen.', 'error', form);
      return;
    }
    const playerIds = data.getAll('playerId').map(String);
    if (new Set(playerIds).size !== 4 || playerIds.some(id => !id)) {
      setTrainingMessage('Bitte vier verschiedene Spieler oder Gäste auswählen.', 'error', form);
      return;
    }
    const guestNames = getTrainingGuestNames(form);
    const guestIds = playerIds.filter(isTrainingGuestKey);
    if (guestIds.some(id => !guestNames[id] || guestNames[id].length < 2 || guestNames[id].length > 40)) {
      setTrainingMessage('Bitte für jeden Gast einen Namen mit 2 bis 40 Zeichen eingeben.', 'error', form);
      return;
    }
    const button = form.querySelector('[type="submit"]');
    const editingTrainingId = form.dataset.trainingAlternative || null;
    const scheduledTrainingId = form.dataset.trainingScheduled || null;
    const trainingTimestamp = getTrainingFormTimestamp(form);
    if (!Number.isFinite(trainingTimestamp)) {
      setTrainingMessage('Bitte Datum und Uhrzeit vollständig eintragen.', 'error', form);
      return;
    }
    const schedulesFuture = trainingTimestamp > Date.now();
    if (editingTrainingId && schedulesFuture) {
      setTrainingMessage('Ein Ergebnisvorschlag darf nicht in der Zukunft liegen.', 'error', form);
      return;
    }
    let rounds = [];
    if (!schedulesFuture) {
      try {
        rounds = [...form.querySelectorAll('[data-training-round]')].map(round => {
          const [teamOne, teamTwo] = getTrainingPairing(playerIds, round.querySelector('[name="pairing"]').value);
          const result = getTrainingResultData(round);
          return {
            team_one_ids: teamOne,
            team_two_ids: teamTwo,
            result_format: result.resultFormat,
            result_details: result.resultDetails,
            sets: result.sets,
            match_tiebreak: result.matchTiebreak
          };
        });
      } catch (error) {
        setTrainingMessage(error.message, 'error', form);
        return;
      }
    }
    const bookingId = data.get('courtBookingId') ? Number(data.get('courtBookingId')) : null;
    const rpcName = schedulesFuture
      ? bookingId ? 'save_training_with_court_booking' : scheduledTrainingId ? 'update_scheduled_training' : 'schedule_training_session'
      : scheduledTrainingId ? 'submit_scheduled_training_result'
        : editingTrainingId ? 'replace_pending_training_session' : 'create_training_session';
    const payload = {
      p_played_on: String(data.get('playedOn')),
      p_display_time: String(data.get('displayTime')),
      p_player_ids: playerIds,
      p_guest_names: guestNames
    };
    if (schedulesFuture && bookingId) {
      payload.p_session_id = scheduledTrainingId ? Number(scheduledTrainingId) : null;
      payload.p_court_booking_id = bookingId;
    }
    if (!schedulesFuture) payload.p_rounds = rounds;
    if (editingTrainingId) payload.p_session_id = Number(editingTrainingId);
    if (scheduledTrainingId) payload.p_session_id = Number(scheduledTrainingId);
    const editedTraining = editingTrainingId
      ? state.trainingTasks.find(item => Number(item.session_id) === Number(editingTrainingId))
      : null;
    if (editedTraining && getTrainingProposalSignature(editedTraining) === getTrainingProposalSignature({
      playedOn: payload.p_played_on,
      displayTime: payload.p_display_time,
      playerIds,
      guestNames,
      rounds
    })) {
      setTrainingMessage(UNCHANGED_PROPOSAL_MESSAGE, 'error', form);
      button.disabled = false;
      return;
    }
    button.disabled = true;
    setTrainingMessage(schedulesFuture ? 'Training wird terminiert …' : 'Training wird gespeichert …', '', form);
    let savedTrainingId = null;
    try {
      const { data: savedId, error } = await state.client.rpc(rpcName, payload);
      if (error) throw error;
      savedTrainingId = scheduledTrainingId || savedId;
    } catch (error) {
      setTrainingMessage(getFriendlyAuthError(error), 'error', form);
      button.disabled = false;
      return;
    }
    const racket = schedulesFuture && savedTrainingId
      ? await syncRacketBooking('training', savedTrainingId)
      : null;
    button.disabled = false;
    if (form.id === 'training-form') {
      closeTrainingForm(form);
    } else {
      setTrainingMessage('', '', form);
      form.reset();
      syncDateTimeHints(form);
      resetScheduleTimeFields(form);
      form.hidden = true;
    }
    setAuthMessage(schedulesFuture
      ? withCalendarNote(
        withRacketNote(scheduledTrainingId ? 'Trainingstermin wurde geändert.' : 'Training wurde terminiert.', racket, form.querySelector('[data-racket-check]')),
        buildMatchAtValue(payload.p_played_on, payload.p_display_time)
      )
      : state.profile?.app_role === 'admin' ? 'Training wurde direkt eingetragen.' : 'Training wurde zur Bestätigung gesendet.', 'success');
    await refresh();
    window.dispatchEvent(new CustomEvent('padel:training-data-changed'));
  }

  function editTraining(sessionId) {
    const task = state.trainingTasks.find(item => Number(item.session_id) === Number(sessionId));
    if (!task) return;
    const form = document.querySelector(`[data-training-alternative="${CSS.escape(String(sessionId))}"]`);
    if (!form) return;
    const opening = form.hidden;
    form.hidden = !opening;
    const toggle = form.closest('.training-task-card')?.querySelector('[data-training-edit]');
    if (toggle) toggle.textContent = opening ? 'Alternative schließen' : 'Alternative eingeben';
    if (opening) {
      renderTrainingForm(task.player_ids, getTrainingRoundValues(task), form, task.guest_names);
      form.querySelector('[name="playedOn"]').value = task.played_on;
      form.querySelector('[name="displayTime"]').value = String(task.display_time).slice(0, 5);
      syncDateTimeHints(form);
      setTrainingMessage('', '', form);
    }
  }

  async function confirmTraining(sessionId) {
    setAuthMessage('Training wird bestätigt …');
    const { error } = await state.client.rpc('confirm_training_session', { p_session_id: Number(sessionId) });
    if (error) return setAuthMessage(error.message, 'error');
    setAuthMessage('Training bestätigt.', 'success');
    await refresh();
    window.dispatchEvent(new CustomEvent('padel:profile-data-changed'));
    window.dispatchEvent(new CustomEvent('padel:training-data-changed'));
  }

  async function deleteScheduledTraining(sessionId, button) {
    if (button) button.disabled = true;
    setAuthMessage('Trainingstermin wird gelöscht …');
    try {
      const { error } = await state.client.rpc('delete_scheduled_training', { p_session_id: Number(sessionId) });
      if (error) throw error;
      await syncRacketBooking('training', sessionId);
      setAuthMessage('Trainingstermin wurde gelöscht.', 'success');
      await refresh();
      window.dispatchEvent(new CustomEvent('padel:training-data-changed'));
    } catch (error) {
      setAuthMessage(getFriendlyAuthError(error), 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  function positionAccountHelpPopover(tooltip) {
    const anchor = tooltip.previousElementSibling.getBoundingClientRect();
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    const below = anchor.bottom + 8;
    const viewport = document.documentElement;
    const left = Math.max(12, Math.min(anchor.right - width, viewport.clientWidth - width - 12));
    const top = below + height <= viewport.clientHeight - 12 ? below : Math.max(12, anchor.top - height - 8);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  function bindEvents() {
    document.querySelectorAll('[data-auth-logout]').forEach(bindLogoutButton);
    const accountScroll = document.querySelector('#auth-dialog .dialog-card');
    accountScroll?.addEventListener('scroll', syncAccountSectionNav, { passive: true });
    ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach(type => accountScroll?.addEventListener(type, event => {
      if (type === 'pointerdown' && event.target.closest('.account-section-nav')) return;
      if (type === 'keydown' && !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) return;
      pinnedAccountSection = null;
    }, { passive: true }));
    accountDesktop.addEventListener('change', () => {
      renderAccountTabs();
      renderAccountSectionNav();
      renderPlayerAbsences();
      syncAccountPresentation();
      const dialog = document.getElementById('auth-dialog');
      if (!dialog?.open || document.getElementById('auth-account-view').hidden) return;
      if (accountDesktop.matches && getAccountTab() === 'settings') scrollToAccountHeading('account-settings-title');
      else dialog.querySelector('.dialog-card').scrollTop = 0;
    });
    document.addEventListener('pointerover', event => {
      const trigger = event.target.closest('.hall-code-help, .account-booking-help > .help-icon');
      if (trigger && event.pointerType === 'mouse') positionAccountHelpPopover(trigger.nextElementSibling);
    });
    document.addEventListener('toggle', event => {
      const tooltip = event.target;
      if (!tooltip.matches?.('.hall-code-tooltip, .account-booking-help-panel')) return;
      if (event.newState === 'open') positionAccountHelpPopover(tooltip);
    }, true);
    window.addEventListener('padel:live-account-updated', () => {
      renderAuthState();
      renderResultTasks();
    });
    document.addEventListener('click', async event => {
      if (!event.target.closest('[data-training-picker]')) closeTrainingPickerMenus();
      openDateTimePickerOnTap(event.target);
      const courtOpen = event.target.closest('[data-court-match-open]');
      if (courtOpen) {
        const matchId = courtOpen.dataset.courtMatchOpen;
        const task = courtSelectableTasks().find(item => item.match_id === matchId);
        if (!task) return;
        const form = courtOpen.closest('[data-match-schedule]');
        window.PadelCourtAvailability?.open({
          trigger: courtOpen, date: form.querySelector('[name="scheduledDate"]')?.value,
          seasonId: task.season_id || task.league_id,
          label: `${getTaskLeagueLabel(task)} · ${getTaskMatchLabel(task)}`,
          matchId,
          onSelect: slot => applyCourtSlot(matchId, slot),
        });
        return;
      }
      const trainingCourtOpen = event.target.closest('[data-court-training-open]');
      if (trainingCourtOpen) { openTrainingCourtAvailability(trainingCourtOpen); return; }
      const trainingCourtSelect = event.target.closest('[data-court-training-select]');
      if (trainingCourtSelect && pendingCourtSlot) {
        const sessionId = trainingCourtSelect.dataset.courtTrainingSelect;
        const task = courtSelectableTrainings(pendingCourtSlot).find(item => String(item.session_id) === sessionId);
        if (task && !canManageTraining(task)) {
          pendingCourtSlot = { ...pendingCourtSlot, trainingToLinkId: sessionId };
          renderCourtBookingInbox();
          document.querySelector('[data-court-training-link]')?.focus();
        } else {
          applyTrainingCourtSlot(sessionId, pendingCourtSlot);
        }
        return;
      }
      const trainingCourtLink = event.target.closest('[data-court-training-link]');
      if (trainingCourtLink) { await linkTrainingCourtBooking(trainingCourtLink); return; }
      const courtSelect = event.target.closest('[data-court-match-select]');
      if (courtSelect && pendingCourtSlot) { applyCourtSlot(courtSelect.dataset.courtMatchSelect, pendingCourtSlot); return; }
      const bookedCourtSelect = event.target.closest('[data-court-booking-select]');
      if (bookedCourtSelect) {
        const booking = state.courtBookings.find(item => Number(item.booking_id) === Number(bookedCourtSelect.dataset.courtBookingSelect));
        if (!booking) return;
        if (!replacementCancellationTask && Number(pendingCourtSlot?.bookingId) === Number(booking.booking_id)) {
          pendingCourtSlot = null;
          courtAccountRequested = false;
          renderCourtMatchSelection();
          renderCourtBookingInbox();
          return;
        }
        const slot = courtBookingSlot(booking);
        if (replacementCancellationTask) applyCourtSlot(replacementCancellationTask.match_id, slot);
        else chooseCourtMatch(slot);
        return;
      }
      if (event.target.closest('[data-court-replacement-cancel]')) {
        replacementCancellationTask = null;
        renderCourtBookingInbox();
        return;
      }
      if (event.target.closest('[data-court-selection-cancel]')) {
        pendingCourtSlot = null;
        courtAccountRequested = false;
        renderCourtMatchSelection();
        renderCourtBookingInbox();
        return;
      }
      const menuAccountTab = event.target.closest('[data-menu-account-tab]');
      if (menuAccountTab) {
        openAuthDialog({ tab: menuAccountTab.dataset.menuAccountTab });
        slideMenuPageIn('auth-dialog');
        return;
      }
      if (event.target.closest('[data-menu-account-profile]')) {
        await openOwnPlayerProfile(isPlayerAccount() ? state.profile?.player_id : '');
        return;
      }
      const open = event.target.closest('[data-auth-open]');
      if (open) {
        event.preventDefault();
        if (open.hasAttribute('data-account-link')) keepAccountOpenAfterLogin = true;
        openAuthDialog();
        return;
      }
      if (event.target.closest('[data-account-task-prompt-open]')) {
        openAccountTaskPromptTarget();
        return;
      }
      if (event.target.closest('[data-account-task-prompt-alternative]') && accountTaskPromptTarget?.type === 'court-cancellation') {
        chooseReplacementCourtBooking(accountTaskPromptTarget);
        return;
      }
      if (event.target.closest('[data-account-task-prompt-close]')) {
        document.getElementById('account-task-prompt-dialog')?.close();
        accountTaskPromptTarget = null;
        return;
      }
      if (event.target.closest('[data-account-tasks-retry]')) {
        void refreshPlayerTools({ force: true });
        return;
      }
      const resultScopeButton = event.target.closest('[data-account-result-scope]');
      if (resultScopeButton && state.profile?.app_role === 'admin') {
        state.resultTaskScope = resultScopeButton.dataset.accountResultScope === 'all' ? 'all' : 'relevant';
        render();
        return;
      }
      if (event.target.closest('[data-auth-close]')) {
        closeAuthDialog();
        return;
      }
      if (event.target.closest('[data-account-auth-message-dismiss]')) {
        dismissAccountMessage();
        return;
      }
      const mode = event.target.closest('[data-auth-mode]');
      if (mode) {
        setAuthMode(mode.dataset.authMode);
        return;
      }
      if (event.target.closest('[data-password-reset]')) {
        await requestPasswordReset();
        return;
      }
      if (event.target.closest('[data-auth-confirmation-continue]')) {
        continueAuthConfirmation();
        return;
      }
      if (event.target.closest('[data-password-change]')) {
        openPasswordChange();
        return;
      }
      if (event.target.closest('[data-account-profile-image-upload]')) {
        state.profileImageDeleteArmed = false;
        renderProfileImageSettings();
        document.querySelector('[data-account-profile-image-input]')?.click();
        return;
      }
      if (event.target.closest('[data-account-profile-image-delete]')) {
        await deleteProfileImage();
        return;
      }
      if (state.profileImageDeleteArmed) {
        state.profileImageDeleteArmed = false;
        renderProfileImageSettings();
      }
      const accountTab = event.target.closest('[data-account-tab]');
      if (accountTab) {
        selectAccountTab(accountTab.dataset.accountTab);
        return;
      }
      const accountSection = event.target.closest('[data-account-section]');
      if (accountSection) {
        const id = accountSection.dataset.accountSection;
        const panel = document.getElementById(id)?.closest('#account-profile-panel, #account-games-panel, #account-settings-panel');
        if (panel) state.accountTab = panel.id.split('-')[1];
        pinnedAccountSection = id;
        syncAccountSectionNav();
        scrollToAccountHeading(id, { focus: true, anchor: accountSection.dataset.accountAnchor });
        if (state.accountTab === 'games') maybeShowAccountTaskPrompt();
        return;
      }
      const absenceAction = event.target.closest('[data-absence-add], [data-absence-edit], [data-absence-cancel], [data-absence-delete], [data-absence-retry]');
      if (absenceAction) {
        const section = absenceAction.closest('[data-account-absences]');
        if (absenceAction.matches('[data-absence-retry]')) {
          void loadPlayerAbsences(section);
          return;
        }
        if (!playerAbsences?.loaded || playerAbsences.saving) return;
        showAbsenceMessage(section);
        if (absenceAction.matches('[data-absence-delete]')) {
          void savePlayerAbsence(section.querySelector('[data-absence-form]'), true);
        } else if (absenceAction.matches('[data-absence-cancel]')) {
          showAbsenceEditor(section, null, false);
          section.querySelector('[data-absence-add]').focus();
        } else {
          const entry = playerAbsences.entries.find(absence => absence.id === absenceAction.dataset.absenceEdit);
          showAbsenceEditor(section, entry);
        }
        return;
      }
      if (event.target.closest('[data-password-change-cancel]')) {
        cancelPasswordChange();
        return;
      }
      if (event.target.closest('[data-player-invite-open]')) {
        await openPlayerInviteDialog();
        return;
      }
      if (event.target.closest('[data-page-back]')) {
        event.target.closest('dialog').close();
        window.PadelMobileDialogPages?.slideMenuIn();
        return;
      }
      if (event.target.closest('[data-player-invite-close]')) {
        closePlayerInviteDialog();
        return;
      }
      if (event.target.closest('[data-player-invite-copy-link]')) {
        await copyPlayerInviteText(state.invitationDraft?.actionLink, 'Einladungslink wurde kopiert.');
        return;
      }
      if (event.target.closest('[data-player-invite-copy-message]')) {
        await copyPlayerInviteText(
          state.invitationDraft?.message,
          'Nachricht und Link wurden kopiert.',
          state.invitationDraft?.html
        );
        return;
      }
      const playerProfileButton = event.target.closest('[data-account-player-profile]');
      if (playerProfileButton) {
        await openOwnPlayerProfile(playerProfileButton.dataset.playerId || state.profile?.player_id);
        return;
      }
      const confirmResultButton = event.target.closest('[data-result-confirm]');
      if (confirmResultButton) {
        await confirmResult(confirmResultButton.dataset.resultConfirm, confirmResultButton);
        return;
      }
      const counterproposalToggle = event.target.closest('[data-counterproposal-toggle]');
      if (counterproposalToggle) {
        const card = counterproposalToggle.closest('.result-task-card');
        const form = card?.querySelector('.result-entry-form.is-counterproposal');
        if (form) {
          form.hidden = !form.hidden;
          counterproposalToggle.textContent = form.hidden ? 'Alternative eingeben' : 'Alternative schließen';
          if (!form.hidden) updateResultSummary(form);
        }
        return;
      }
      const scheduleToggle = event.target.closest('[data-match-schedule-toggle]');
      if (scheduleToggle) {
        const card = scheduleToggle.closest('.result-task-card');
        const form = card?.querySelector('.match-schedule-form');
        if (form) {
          form.hidden = !form.hidden;
          scheduleToggle.textContent = form.hidden ? 'Termin ändern' : 'Termin schließen';
          scheduleRacketCheck(form);
        }
        return;
      }
      const leagueButton=event.target.closest('[data-league-action]');
      if(leagueButton) {
        const {leagueAction,season,fixture,owner}=leagueButton.dataset;
        leagueButton.disabled=true;
        try {
          const {error}=fixture?
            await state.client.rpc('league_helper',{p_match:fixture,p_owner:owner,p_action:leagueAction}):
            await state.client.rpc('league_registration',{p_season:season,p_action:leagueAction});
          if(error) throw error;
          await refresh();
          setAuthMessage('Änderung gespeichert.','success');
        } catch(error) {
          leagueButton.disabled=false;
          setAuthMessage(error.message,'error');
        }
        return;
      }
      const unscheduleButton = event.target.closest('[data-match-unschedule]');
      if (unscheduleButton) {
        openUnscheduleDialog(unscheduleButton);
        return;
      }
      if (event.target.closest('[data-unschedule-close]')) {
        closeUnscheduleDialog();
        return;
      }
      if (event.target.closest('[data-unschedule-confirm]')) {
        const dialog = document.getElementById('unschedule-match-dialog');
        const matchId = dialog?.dataset.matchId;
        const trigger = unscheduleTrigger;
        closeUnscheduleDialog();
        if (matchId) await handleUnscheduleMatch(matchId, trigger);
        return;
      }
      const cancelMatchButton = event.target.closest('[data-match-cancel]');
      if (cancelMatchButton) {
        openUnrateDialog(cancelMatchButton);
        return;
      }
      if (event.target.closest('[data-unrate-close]')) {
        closeUnrateDialog();
        return;
      }
      if (event.target.closest('[data-unrate-confirm]')) {
        const dialog = document.getElementById('unrate-match-dialog');
        const matchId = dialog?.dataset.matchId;
        const trigger = unrateTrigger;
        closeUnrateDialog();
        if (matchId) await handleCancelMatch(matchId, trigger);
        return;
      }
      const scoreStep = event.target.closest('[data-result-score-step]');
      if (scoreStep) {
        const input = scoreStep.parentElement?.querySelector('[data-result-score]');
        if (!input) return;
        const step = Number(scoreStep.dataset.resultScoreStep);
        const value = window.PadelScoreInput.stepScoreValue(input.value, step);
        if (value === null) return;
        input.value = value;
        if (step > 0) initializeResultScorePair(input);
        window.PadelScoreInput.setActivePair(input.closest('.score-counter-pair'));
        updateScoreSummaryFor(input);
        return;
      }
      const trainingToggle = event.target.closest('[data-training-toggle]');
      if (trainingToggle) {
        const form = document.getElementById('training-form');
        if (trainingToggle.getAttribute('aria-expanded') === 'true') closeTrainingForm(form);
        else openNewTrainingForm(form);
        return;
      }
      const trainingScheduleToggle = event.target.closest('[data-training-schedule-toggle]');
      if (trainingScheduleToggle) {
        const form = trainingScheduleToggle.closest('.training-task-card')
          ?.querySelector('[data-training-scheduled]');
        if (form) {
          form.hidden = !form.hidden;
          trainingScheduleToggle.textContent = form.hidden ? 'Termin ändern' : 'Termin schließen';
          if (!form.hidden) syncTrainingFormMode(form);
        }
        return;
      }
      const trainingPickerToggle = event.target.closest('[data-training-picker-toggle]');
      if (trainingPickerToggle) {
        toggleTrainingPickerMenu(trainingPickerToggle);
        return;
      }
      const trainingPickerOption = event.target.closest('[data-training-picker-value]');
      if (trainingPickerOption) {
        selectTrainingPickerOption(trainingPickerOption);
        return;
      }
      const removeTrainingGuest = event.target.closest('[data-training-guest-remove]');
      if (removeTrainingGuest) {
        const form = removeTrainingGuest.closest('.training-form');
        const guestField = removeTrainingGuest.closest('[data-training-player-field]');
        if (!form || !guestField) return;
        const preservedRounds = readTrainingRoundValues(form);
        const participantIds = getTrainingParticipantIds(form);
        const guestNames = getTrainingGuestNames(form);
        const playerFields = [...form.querySelectorAll('[data-training-player-fields] [data-training-player-field]')];
        const playerIndex = playerFields.indexOf(guestField);
        delete guestNames[participantIds[playerIndex]];
        participantIds[playerIndex] = '';
        renderTrainingPlayerFields(participantIds, guestNames, form);
        renderTrainingRounds(preservedRounds, form, preservedRounds.length);
        form.querySelectorAll('[data-training-player-field]')[playerIndex]
          ?.querySelector('[data-training-picker-toggle]')?.focus();
        setTrainingMessage('', '', form);
        return;
      }
      if (event.target.closest('[data-training-round-add]')) {
        const form = event.target.closest('.training-form');
        if (!form) return;
        const preserved = readTrainingRoundValues(form);
        renderTrainingRounds(preserved, form, preserved.length + 1);
        return;
      }
      const removeRound = event.target.closest('[data-training-round-remove]');
      if (removeRound) {
        const removeIndex = Number(removeRound.dataset.trainingRoundRemove);
        const form = removeRound.closest('.training-form');
        if (!form) return;
        if (removeIndex === 0) {
          if (form.dataset.trainingScheduled) {
            renderTrainingRounds([], form, 1);
            return;
          }
          closeTrainingForm(form);
          return;
        }
        const preserved = readTrainingRoundValues(form);
        preserved.splice(removeIndex, 1);
        renderTrainingRounds(preserved, form, preserved.length);
        return;
      }
      const confirmTrainingButton = event.target.closest('[data-training-confirm]');
      if (confirmTrainingButton) {
        await confirmTraining(confirmTrainingButton.dataset.trainingConfirm);
        return;
      }
      const deleteTrainingButton = event.target.closest('[data-training-delete]');
      if (deleteTrainingButton) {
        openTrainingDeleteDialog(deleteTrainingButton);
        return;
      }
      if (event.target.closest('[data-training-delete-close]')) {
        closeTrainingDeleteDialog();
        return;
      }
      if (event.target.closest('[data-training-delete-confirm]')) {
        const dialog = document.getElementById('delete-training-dialog');
        const sessionId = dialog?.dataset.sessionId;
        const trigger = trainingDeleteTrigger;
        closeTrainingDeleteDialog();
        if (sessionId) await deleteScheduledTraining(sessionId, trigger);
        return;
      }
      const editTrainingButton = event.target.closest('[data-training-edit]');
      if (editTrainingButton) {
        editTraining(editTrainingButton.dataset.trainingEdit);
        return;
      }
    });

    document.getElementById('auth-form')?.addEventListener('submit', handleAuthSubmit);
    document.getElementById('auth-password-form')?.addEventListener('submit', handlePasswordSubmit);
    document.getElementById('player-invite-form')?.addEventListener('submit', handlePlayerInviteSubmit);
    document.addEventListener('submit', event => {
      if (event.target.matches('[data-match-schedule]')) handleScheduleSubmit(event);
      else if (event.target.matches('[data-result-submit]')) handleResultSubmit(event);
      else if (event.target.matches('.training-form')) handleTrainingSubmit(event);
      else if (event.target.matches('[data-absence-form]')) {
        event.preventDefault();
        void savePlayerAbsence(event.target);
      }
    });
    document.addEventListener('invalid', event => {
      if (event.target.closest('.training-form')) handleTrainingInvalid(event);
    }, true);
    document.addEventListener('input', event => {
      syncDateTimeHint(event.target);
      if (event.target.matches('.match-schedule-form input:is([type="date"], [type="time"])')) {
        scheduleRacketCheck(event.target.closest('.match-schedule-form'));
        return;
      }
      if (event.target.matches('.training-form input:is([type="date"], [type="time"])')) {
        syncTrainingFormMode(event.target.closest('.training-form'));
        return;
      }
      const trainingPickerSearch = event.target.closest('[data-training-picker-search]');
      if (trainingPickerSearch) {
        filterTrainingPlayerOptions(
          trainingPickerSearch.closest('[data-training-picker]'),
          trainingPickerSearch.value
        );
        return;
      }
      if (event.target.matches('[data-training-guest-name]')) {
        setTrainingMessage('', '', event.target.closest('.training-form'));
        scheduleRacketCheck(event.target.closest('.training-form'));
        return;
      }
      if (event.target.matches('[data-result-score]')) {
        event.target.value = window.PadelScoreInput.sanitizeScoreValue(event.target.value);
        initializeResultScorePair(event.target);
        window.PadelScoreInput.setActivePair(event.target.closest('.score-counter-pair'));
        updateScoreSummaryFor(event.target);
      }
    });
    document.addEventListener('padel:player-images-changed', renderProfileImageSettings);
    document.addEventListener('change', event => {
      syncDateTimeHint(event.target);
      if (event.target.matches('[data-absence-form] [name="weekday"]')) {
        styleAccountCheckbox(event.target);
        showAbsenceMessage(event.target.closest('[data-account-absences]'));
        return;
      }
      if (event.target.matches('[data-account-profile-image-input]')) {
        const file = event.target.files?.[0];
        event.target.value = '';
        void uploadProfileImage(file);
        return;
      }
      if (event.target.matches('[data-account-play-time]')) {
        void savePlayTimePreference(event.target);
        return;
      }
      if (event.target.matches('[data-email-notification]')) {
        void saveNotificationPreferences(event.target);
        return;
      }
      if (event.target.matches('[data-account-branding-random]')) {
        const preview = window.PadelBrandingPreview;
        if (event.target.checked) preview?.selectRandom();
        else preview?.select(preview.current());
        renderBrandingPreview();
        return;
      }
      if (event.target.matches('[data-account-branding-choice]')) {
        window.PadelBrandingPreview?.toggle(event.target.value, event.target.checked);
        renderBrandingPreview();
        return;
      }
      if (event.target.matches('.match-schedule-form :is(input[type="date"], input[type="time"], [data-schedule-time-field])')) {
        scheduleRacketCheck(event.target.closest('.match-schedule-form'));
        return;
      }
      if (event.target.matches('.training-form :is(input[type="date"], input[type="time"], [data-schedule-time-field])')) {
        syncTrainingFormMode(event.target.closest('.training-form'));
        return;
      }
      if (event.target.matches('[data-training-guest-name]')) {
        const form = event.target.closest('.training-form');
        if (!form) return;
        const preservedRounds = readTrainingRoundValues(form);
        renderTrainingRounds(preservedRounds, form, preservedRounds.length);
      }
    });
    document.addEventListener('pointerdown', event => {
      const scoreControl = event.target.closest('[data-result-score], [data-result-score-step]');
      if (!scoreControl) return;
      window.PadelScoreInput.setActivePair(scoreControl.closest('.score-counter-pair'));
      const input = event.target.closest('[data-result-score]');
      if (input && input.value) {
        input.value = '';
        updateScoreSummaryFor(input);
      }
    });
    document.addEventListener('focusin', event => {
      const scoreControl = event.target.closest('[data-result-score], [data-result-score-step]');
      if (scoreControl) window.PadelScoreInput.setActivePair(scoreControl.closest('.score-counter-pair'));
    });
    document.addEventListener('keydown', event => {
      const accountTab = event.target.closest('[data-account-tab]');
      if (accountTab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const tabs = [...accountTab.parentElement.querySelectorAll('[data-account-tab]')];
        const index = tabs.indexOf(accountTab);
        const nextIndex = { ArrowLeft: (index + tabs.length - 1) % tabs.length,
          ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
        tabs[nextIndex].click();
        tabs[nextIndex].focus({ preventScroll: true });
        return;
      }
      const trainingPickerSearch = event.target.closest('[data-training-picker-search]');
      if (trainingPickerSearch) {
        const picker = trainingPickerSearch.closest('[data-training-picker]');
        const visibleOptions = [...picker.querySelectorAll('[data-training-picker-value]')]
          .filter(option => !option.hidden && !option.disabled);
        if (event.key === 'Escape') {
          event.preventDefault();
          closeTrainingPickerMenus();
          picker.querySelector('[data-training-picker-toggle]')?.focus();
          return;
        }
        if (event.key === 'ArrowDown' && visibleOptions.length) {
          event.preventDefault();
          visibleOptions[0].focus();
          return;
        }
        if (event.key === 'Enter' && trainingPickerSearch.value && visibleOptions.length) {
          event.preventDefault();
          selectTrainingPickerOption(visibleOptions[0]);
          return;
        }
      }
      if (event.key === 'Enter' && event.target.matches('[data-result-score]')) {
        event.preventDefault();
        return;
      }
      if (event.key === 'Escape') closeTrainingPickerMenus();
    });
    document.getElementById('auth-dialog')?.addEventListener('click', event => {
      if (event.target === event.currentTarget) closeAuthDialog();
    });
    // Ein Tab der unteren Leiste verlässt das Konto. Erst nach dessen Zurück-Schritt wechselt die Navigation
    // den Bereich, damit der Zurück-Schritt nicht den neuen Bereich zurücknimmt. Der darunterliegende Bereich bleibt dabei stehen.
    document.addEventListener('click', event => {
      const dialog = document.querySelector('dialog[data-mobile-page][open]');
      if (!dialog) return;
      const tab = event.target.closest('nav.site-nav > a[data-section]');
      if (!tab || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const leavesHistoryEntry = Boolean(window.history.state?.mobileDialogPage);
      let done = false;
      const navigate = () => {
        if (done) return;
        done = true;
        if (!document.getElementById(tab.dataset.section)?.classList.contains('active')) tab.click();
      };
      dialog.close();
      if (!leavesHistoryEntry) return navigate();
      window.addEventListener('popstate', () => setTimeout(navigate), { once: true });
      setTimeout(navigate, 600);
    }, true);
    document.getElementById('account-task-prompt-dialog')?.addEventListener('click', event => {
      if (event.target === event.currentTarget) {
        event.currentTarget.close();
        accountTaskPromptTarget = null;
      }
    });
    document.getElementById('account-task-prompt-dialog')?.addEventListener('close', () => {
      accountTaskPromptTarget = null;
    });
    document.addEventListener('close', event => {
      if (!event.target.matches?.('dialog') || event.target.id === 'account-task-prompt-dialog') return;
      window.setTimeout(maybeShowAccountTaskPrompt, 0);
    }, true);
    document.getElementById('auth-dialog')?.addEventListener('close', event => {
      if (accountPresentationSwitches) {
        accountPresentationSwitches--;
        return;
      }
      closePlayerInviteDialog();
      cancelLogoutHold();
      event.currentTarget.querySelectorAll('.account-booking-help-panel:popover-open').forEach(panel => {
        panel.hidePopover();
      });
      document.querySelectorAll('[data-hall-code-surface="account-match"]').forEach(hideHallCode);
      void loadHallAccessCodes();
      keepAccountOpenAfterLogin = false;
      shouldOpenAccountFromLink = false;
      pendingCourtSlot = null;
      courtAccountRequested = false;
      replacementCancellationTask = null;
      renderCourtMatchSelection();
      renderCourtBookingInbox();
    });
    document.addEventListener('visibilitychange', () => {
      void loadHallAccessCodes();
      if (!document.hidden && document.getElementById('auth-dialog')?.open) void loadCourtAccessHealth();
    });
    document.getElementById('player-invite-dialog')?.addEventListener('click', event => {
      if (event.target === event.currentTarget) closePlayerInviteDialog();
    });
    document.getElementById('unschedule-match-dialog')?.addEventListener('click', event => {
      if (event.target === event.currentTarget) closeUnscheduleDialog();
    });
    document.getElementById('unschedule-match-dialog')?.addEventListener('close', event => {
      delete event.currentTarget.dataset.matchId;
      unscheduleTrigger = null;
    });
    document.getElementById('delete-training-dialog')?.addEventListener('click', event => {
      if (event.target === event.currentTarget) closeTrainingDeleteDialog();
    });
    document.getElementById('delete-training-dialog')?.addEventListener('close', event => {
      delete event.currentTarget.dataset.sessionId;
      trainingDeleteTrigger = null;
    });
    document.getElementById('unrate-match-dialog')?.addEventListener('click', event => {
      if (event.target === event.currentTarget) closeUnrateDialog();
    });
    document.getElementById('unrate-match-dialog')?.addEventListener('close', event => {
      delete event.currentTarget.dataset.matchId;
      unrateTrigger = null;
    });
    window.addEventListener('padel:live-status-changed', renderResultTasks);
    resetScheduleTimeFields();
    syncDateTimeHints();
  }

  async function initialize() {
    render();
    const config = window.PADEL_SUPABASE_CONFIG;
    if (!config?.url || !config?.publishableKey || !window.supabase?.createClient) {
      state.error = 'Supabase ist nicht vollständig konfiguriert.';
      render();
      return;
    }

    state.client = window.PADEL_SUPABASE_CLIENT || window.supabase.createClient(config.url, config.publishableKey);
    window.PADEL_SUPABASE_CLIENT = state.client;
    if (!state.bound) {
      bindEvents();
      state.bound = true;
    }
    setAuthMode('login');
    const { data: { session }, error } = await state.client.auth.getSession();
    if (error) {
      state.error = getFriendlyAuthError(error);
      render();
      return;
    }
    state.session = session;
    state.sessionChecked = true;
    renderAuthButton();
    state.client.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'INITIAL_SESSION') return;
      if (event === 'SIGNED_OUT') { pendingCourtSlot = null; courtAccountRequested = false; replacementCancellationTask = null; }
      if (event === 'PASSWORD_RECOVERY') state.passwordFlow = 'recovery';
      state.session = nextSession;
      if (event === 'TOKEN_REFRESHED') return;
      resetPlayerTools();
      renderAuthButton();
      renderHomeMatchday();
      window.setTimeout(async () => {
        await refresh();
        if (nextSession && ['invite', 'recovery'].includes(state.passwordFlow)) openAuthDialog();
        else if (nextSession && shouldOpenAccountFromLink) {
          consumeRequestedAccountOpen();
          openAuthDialog();
        }
      }, 0);
    });
    await refresh({ includeTasks: false });
    if (state.confirmationUrl) {
      openAuthDialog();
      if (!getSafeConfirmationUrl()) {
        setAuthMessage('Dieser Bestätigungslink ist ungültig. Bitte fordere einen neuen Link an.', 'error');
      }
    } else if (state.session && ['invite', 'recovery'].includes(state.passwordFlow)) openAuthDialog();
    else if (!state.session && (['invite', 'recovery'].includes(state.passwordFlow) || initialAuthError)) {
      openAuthDialog();
      setAuthMessage(initialAuthError || 'Dieser Link ist ungültig, abgelaufen oder wurde durch einen neueren Link ersetzt. Bitte nutze die zuletzt gesendete Mail oder fordere einen neuen Link an.', 'error');
    } else if (shouldOpenAccountFromLink) {
      consumeRequestedAccountOpen();
      openAuthDialog();
    }
  }

  function init() {
    if (!initPromise) {
      initPromise = initialize().catch(error => {
        state.error = error?.message || 'Das Konto konnte nicht initialisiert werden.';
        console.error('Konto konnte nicht initialisiert werden:', error);
        render();
      }).finally(() => {
        document.documentElement?.classList.remove('account-page-pending');
        window.dispatchEvent(new CustomEvent('padel:account-initialized'));
      });
    }
    return initPromise;
  }

  window.PadelKonto = {
    init,
    refresh,
    render,
    openDialog: openAuthDialog,
    openMatch: openAccountMatch,
    getResultTask: getAccountResultTask,
    setMessage: setAuthMessage,
    getClient: () => state.client,
    getSession: () => state.session,
    getProfile: () => state.profile,
    getDisplayName: getProfileDisplayName,
    chooseCourtMatch,
    getCourtBookings,
    getCourtAppointments
  };
})();
