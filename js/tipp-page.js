(function () {
  function getAllSeasonOptions() {
    return Array.isArray(window.PADEL_SEASONS) ? window.PADEL_SEASONS : [];
  }

  function getSeasonOptions() {
    return getAllSeasonOptions().filter(option => !option.hidden);
  }

  function getSelectedSeason() {
    const options = getSeasonOptions();
    const requested = window.PadelSeasonRouting.getRequestedSeasonId();
    return getAllSeasonOptions().find(option => option.id === requested)
      || options.find(option => option.default)
      || options[0];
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

  // Partien, Teilnehmer und Elo stammen wie auf der Ligaseite ausschließlich aus der Datenbank.
  async function loadDatabaseSeason(selected) {
    const client = window.PadelKonto.getClient?.();
    if (!client) throw new Error('Supabase ist nicht vollständig konfiguriert.');
    const { data, error } = await client.rpc('get_public_season', { p_season_id: selected.databaseId || selected.id });
    if (error) throw error;
    if (!data?.matches || !data?.participants) throw new Error(`Saison ${selected.id} ist in der Datenbank nicht verfügbar.`);
    window.PadelSiteSearch?.rememberSeason(selected.id, data);
    return data;
  }

  // Ob ein Cup aktiv ist, weiß nur die Datenbank; erst damit steht fest, ob die Leiste ihn wie auf der Ligaseite als Schildchen nennt.
  async function syncCupSeasonReset(selected) {
    if (selected.visualTheme !== 'cup') return;
    const { data, error } = await window.PadelKonto.getClient().rpc('get_public_seasons');
    if (error || !Array.isArray(data)) return;
    selected.active = data.some(season => season.is_active && season.id === (selected.databaseId || selected.id));
    window.PadelSiteNavigation?.setSeasonOptions(getSeasonOptions(), selected);
  }

  // Die Saisondatei liefert nur noch redaktionelle Inhalte wie Artikel und Infotexte.
  function mergeEditorialSeason(selected, databaseSeason, editorialSeason) {
    return {
      ...databaseSeason,
      id: selected.id,
      databaseId: selected.databaseId || databaseSeason.id,
      label: selected.label || databaseSeason.label,
      articles: editorialSeason.articles || [],
      shortInfo: databaseSeason.shortInfo?.length ? databaseSeason.shortInfo : editorialSeason.shortInfo || [],
      organizations: databaseSeason.organizations?.length ? databaseSeason.organizations : editorialSeason.organizations || [],
      matches: databaseSeason.matches.map(match => ({ ...match, seasonId: selected.id }))
    };
  }

  function hydrateSeason(rawSeason) {
    const players = new Map((window.PADEL_PLAYERS || []).map(player => [player.id, player]));
    const names = (match,team) => match['team'+team].playerIds.map((id,index) => {
      const slot = match.slots?.find(s => s.team === team && s.position === index+1);
      const name = slot?.guest || players.get(id)?.name || id;
      return slot?.helper ? name+' (Aushilfe)' : name;
    });
    return {
      ...rawSeason,
      matches: rawSeason.matches.map(match => ({
        ...match,
        spieltag: match.matchday,
        datum: match.date,
        uhrzeit: match.time,
        ergebnis: match.result,
        saetze: match.sets,
        sieger: match.winner,
        team1: {
          ...match.team1,
          spieler: names(match,1)
        },
        team2: {
          ...match.team2,
          spieler: names(match,2)
        }
      }))
    };
  }

  function renderSeasonPicker(selected) {
    const picker = document.getElementById('season-picker');
    const toggle = picker.querySelector('[data-season-toggle]');
    const menu = document.getElementById('season-menu');
    window.PadelSiteNavigation?.setSeasonOptions(getSeasonOptions(), selected);

    toggle.addEventListener('click', () => {
      const isOpen = picker.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(isOpen));
    });
    menu.addEventListener('click', event => {
      const option = event.target.closest('[data-season-id]');
      if (!option) return;
      if (option.dataset.seasonId === selected.id) {
        picker.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
        return;
      }
      disposeLigaDetailFrame();
      const url = window.PadelSeasonRouting.getSeasonUrl(option.dataset.seasonId, 'tipp', {
        preserveSearch: true,
        preserveHash: true,
        clearDetails: true
      });
      window.location.assign(url);
    });
    document.addEventListener('click', event => {
      if (picker.contains(event.target)) return;
      picker.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !picker.classList.contains('open')) return;
      picker.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.focus({ preventScroll: true });
    });
    const ligaLink = document.getElementById('liga-link');
    const ligaUrl = window.PadelSeasonRouting.getSeasonUrl(selected.id, 'league').href;
    ligaLink.href = ligaUrl;
  }

  function showSection(id) {
    closePredictionTableHelp();
    // Wie auf der Ligaseite beginnt ein Bereich am Inhaltsanfang, sobald die Seite darunter gescrollt ist.
    const mobile = window.matchMedia('(max-width: 768px)').matches;
    const headerHeight = document.querySelector('.site-header')?.offsetHeight || 0;
    const navigation = document.querySelector('.site-app-bar');
    const navigationPinned = mobile
      ? window.scrollY > headerHeight
      : Boolean(navigation) && navigation.getBoundingClientRect().top <= 1;
    if (id !== 'tippen' && ligaDetailFrame.element) closeLigaDetail();
    document.querySelectorAll('main > .section').forEach(section => section.classList.toggle('active', section.id === id));
    document.querySelectorAll('nav a[data-section]').forEach(link => {
      const active = link.dataset.section === id;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    if (navigationPinned) window.scrollTo({
      top: mobile ? headerHeight : 0,
      behavior: 'instant'
    });
    window.PadelTippspiel?.onSectionShown?.(id);
  }

  function bindPredictionTableHelp() {
    const helpSelector = '[data-prediction-help]';
    let active = null;
    let pinned = false;

    function close() {
      if (!active) return;
      active.tooltip.hidden = true;
      active.button.setAttribute('aria-expanded', 'false');
      active = null;
      pinned = false;
    }

    function position() {
      if (!active) return;
      const { button, tooltip, wrap } = active;
      const anchor = button.getBoundingClientRect();
      const bounds = wrap.getBoundingClientRect();
      const margin = 12;
      const width = document.documentElement.clientWidth;
      if (!anchor.width || anchor.right <= bounds.left || anchor.left >= bounds.right
        || anchor.bottom <= 0 || anchor.top >= window.innerHeight) {
        close();
        return;
      }
      tooltip.style.left = `${Math.max(margin, Math.min(anchor.right - tooltip.offsetWidth, width - tooltip.offsetWidth - margin))}px`;
      const bottom = anchor.bottom + 8;
      const top = bottom + tooltip.offsetHeight <= window.innerHeight - margin
        ? bottom : Math.max(margin, anchor.top - tooltip.offsetHeight - 8);
      tooltip.style.top = `${top}px`;
    }

    function show(button) {
      if (active?.button !== button) {
        const tooltip = document.getElementById(button.getAttribute('aria-describedby'));
        const wrap = button.closest('.ranking-wrap, .prediction-table-wrap');
        if (!tooltip || !wrap) return;
        close();
        active = { button, tooltip, wrap };
        tooltip.hidden = false;
        button.setAttribute('aria-expanded', 'true');
      }
      position();
    }

    // Beide Tabellen bauen ihre Zeilen beim Sortieren und Ansichtswechsel neu auf.
    document.addEventListener('pointerover', event => {
      const button = event.target.closest(helpSelector);
      if (button && event.pointerType === 'mouse' && !button.contains(event.relatedTarget)) show(button);
    });
    document.addEventListener('pointerout', event => {
      const button = event.target.closest(helpSelector);
      if (button && active?.button === button && !pinned && !button.contains(event.relatedTarget)
        && !button.matches(':focus-visible')) close();
    });
    document.addEventListener('focusin', event => {
      const button = event.target.closest(helpSelector);
      if (button?.matches(':focus-visible')) show(button);
    });
    document.addEventListener('focusout', event => {
      if (active?.button === event.target) close();
    });
    document.addEventListener('click', event => {
      const button = event.target.closest(helpSelector);
      if (!button || (active?.button === button && pinned)) close();
      else {
        show(button);
        pinned = active?.button === button;
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') close();
    });
    const rowObserver = new MutationObserver(() => {
      if (active && !active.button.isConnected) close();
    });
    document.querySelectorAll('#prediction-ranking-body, #prediction-table').forEach(table => {
      rowObserver.observe(table, { childList: true });
    });
    window.addEventListener('scroll', position, { capture: true, passive: true });
    window.addEventListener('resize', position);
    return close;
  }

  function bindNavigation(selected) {
    const routing = window.PadelSeasonRouting;
    const sectionUrl = (id, options) => routing.getSectionUrl(selected.id, id, { area: 'tipp', ...options });
    const links = document.querySelectorAll('nav a[data-section]');
    links.forEach(link => { link.href = sectionUrl(link.dataset.section).href; });
    document.querySelectorAll('a[data-tip-nav="tippstart"]').forEach(link => {
      link.href = sectionUrl('tippstart').href;
    });

    const mobileViewportQuery = window.matchMedia('(max-width: 768px)');
    // Den Menü-Bereich gibt es nur mobil; breite Ansichten zeigen stattdessen die Startseite.
    mobileViewportQuery.addEventListener?.('change', () => {
      if (mobileViewportQuery.matches || !document.getElementById('tippmenu')?.classList.contains('active')) return;
      const url = sectionUrl('tippstart', { preserveSearch: true });
      if (url.protocol !== 'file:') {
        routing.ensureDocumentBase(url);
        window.history.replaceState(window.history.state, '', url.href);
      }
      showSection('tippstart');
    });

    function navigate(id) {
      const current = document.querySelector('main > .section.active')?.id;
      if (current !== id) {
        const url = sectionUrl(id, { preserveSearch: true });
        if (url.protocol === 'file:') {
          window.location.assign(url);
          return;
        }
        routing.ensureDocumentBase(url);
        window.history.replaceState({ ...window.history.state, sectionScrollY: window.scrollY }, '', window.location.href);
        // Aus dem Menü geöffnete Bereiche merken sich den Rückweg für das Zurück-Wischen.
        window.history.pushState(current === 'tippmenu' ? { menuReturn: true } : null, '', url.href);
      }
      showSection(id);
      // Seiten unter „Menü“ gleiten beim Öffnen von rechts herein; der Rückweg läuft umgekehrt.
      if (current === 'tippmenu' && mobileViewportQuery.matches && document.querySelector(`#tippmenu a[data-section="${id}"]`)) {
        window.PadelSwipeGesture?.animateIn(document.getElementById(id), 1);
      }
    }

    document.addEventListener('click', event => {
      const control = event.target.closest('nav a[data-section], [data-tip-nav]');
      if (!control || event.defaultPrevented || event.button !== 0
        || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const id = control.dataset.section || control.dataset.tipNav;
      if (!document.getElementById(id)) return;
      event.preventDefault();
      if (control.closest('nav.site-nav') && mobileViewportQuery.matches
        && document.getElementById(id).classList.contains('active')) {
        // Erneutes Antippen des aktiven Tabs führt an den Anfang des Bereichs.
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: 0, behavior: reduce ? 'instant' : 'smooth' });
        return;
      }
      navigate(id);
    });
    window.addEventListener('popstate', () => {
      const state = window.history.state;
      if (state?.mobileDialogPage) return;
      const id = routing.getRequestedSection('tipp');
      if (id !== document.querySelector('main > .section.active')?.id) showSection(id);
      if (Number.isFinite(state?.sectionScrollY)) {
        const scrollY = state.sectionScrollY;
        requestAnimationFrame(() => window.scrollTo({ top: scrollY, behavior: 'instant' }));
      }
    });
    // Aus dem Menü geöffnete Bereiche führen per Zurück-Button und Wischen nach rechts dorthin zurück.
    function backToMenu() {
      if (window.history.state?.menuReturn) window.history.back();
      else navigate('tippmenu');
      window.PadelSwipeGesture?.animateIn(document.getElementById('tippmenu'), -1);
    }
    document.addEventListener('click', event => {
      if (event.target.closest('[data-menu-back]')) backToMenu();
    });
    // Mobil per horizontalem Wischen zwischen den Bereichen der unteren Leiste einschließlich Menü wechseln.
    window.PadelSwipeGesture?.attach(document.querySelector('main'), {
      enabled: () => mobileViewportQuery.matches,
      onSwipe: (step, { fromEdge } = {}) => {
        const activeId = document.querySelector('main > .section.active')?.id;
        if (step < 0 && activeId && document.querySelector(`#tippmenu a[data-section="${activeId}"]`)) {
          backToMenu();
          return;
        }
        if (fromEdge) return;
        const sections = [...document.querySelectorAll('nav.site-nav > a[data-section]')]
          .filter(link => !link.hidden && link.getClientRects().length)
          .map(link => link.dataset.section);
        const currentIndex = sections.indexOf(activeId);
        const targetId = currentIndex === -1 ? null : sections[currentIndex + step];
        if (!targetId) return;
        navigate(targetId);
        window.PadelSwipeGesture.animateIn(document.getElementById(targetId), step);
      }
    });
  }

  // Spielerprofile und Partiedetails erscheinen über der Tippseite; dafür wird die Liga im Detailmodus eingebettet.
  // Die Tippliste nutzt dieselbe Aufteilung wie die Partienliste der Liga.
  const panelLayout = window.PadelLigaPanelLayout;
  const matchPresentationStore = panelLayout.createPresentationPreference('padel-liga-match-statistics-presentation');
  const profilePresentationStore = panelLayout.createPresentationPreference('padel-liga-player-profile-presentation');
  const ligaDetailFrame = {
    element: null,
    ready: false,
    pendingDetail: null,
    returnFocus: null,
    forecastChanged: false,
    panelEligible: false,
    activeMatchId: null,
    activeView: null
  };
  const detailMessageTargetOrigin = () => window.location.protocol === 'file:' ? '*' : window.location.origin;
  const acceptsDetailMessageOrigin = event => window.location.protocol === 'file:'
    ? event.origin === 'null'
    : event.origin === window.location.origin;

  function canUseDetailPanel() {
    return ligaDetailFrame.panelEligible
      && document.getElementById('tippen')?.classList.contains('active')
      && panelLayout.hasPanelSpace(panelLayout.layouts.matchList);
  }

  function getPredictionMatchSequence() {
    return [...new Set([...document.querySelectorAll('#prediction-matches [data-match-statistics]')]
      .map(control => control.dataset.matchStatistics)
      .filter(Boolean))];
  }

  function updatePredictionDetailHighlights() {
    document.querySelectorAll('#prediction-matches [data-match-statistics]').forEach(control => {
      const selected = control.dataset.matchStatistics === ligaDetailFrame.activeMatchId
        && ligaDetailFrame.activeView === 'match'
        && ligaDetailFrame.element?.dataset.presentation === 'panel';
      control.setAttribute('aria-expanded', String(selected));
      control.setAttribute('aria-controls', 'prediction-statistics-panel-host');
      control.closest('.prediction-match-card')?.classList.toggle('match-statistics-open-highlight', selected);
    });
  }

  function applyLigaDetailFramePresentation(nextPresentation) {
    const frame = ligaDetailFrame.element;
    if (!frame) return;
    const presentation = nextPresentation === 'panel' && canUseDetailPanel() ? 'panel' : 'modal';
    frame.dataset.presentation = presentation;
    document.body.classList.toggle('match-statistics-panel-open', presentation === 'panel');
    if (presentation === 'panel') {
      panelLayout.applySplitLeft(panelLayout.layouts.matchList, '--match-statistics-split-left');
    } else {
      document.body.style.removeProperty('--match-statistics-split-left');
    }
    updatePredictionDetailHighlights();
    const status = document.getElementById('prediction-statistics-panel-status');
    if (status) status.textContent = presentation === 'panel'
      ? ligaDetailFrame.activeView === 'profile'
        ? 'Spielerprofil als Seitenpanel geöffnet.'
        : 'Partievorschau oder Partierückschau als Seitenpanel geöffnet.'
      : '';
  }

  function disposeLigaDetailFrame() {
    const frame = ligaDetailFrame.element;
    if (!frame) return;
    const returnFocus = ligaDetailFrame.returnFocus;
    const activeMatchId = ligaDetailFrame.activeMatchId;
    const forecastChanged = ligaDetailFrame.forecastChanged;
    frame.remove();
    document.body.classList.remove('match-statistics-panel-open');
    document.body.style.removeProperty('--match-statistics-split-left');
    ligaDetailFrame.element = null;
    ligaDetailFrame.ready = false;
    ligaDetailFrame.pendingDetail = null;
    ligaDetailFrame.returnFocus = null;
    ligaDetailFrame.forecastChanged = false;
    ligaDetailFrame.panelEligible = false;
    ligaDetailFrame.activeMatchId = null;
    ligaDetailFrame.activeView = null;
    updatePredictionDetailHighlights();
    const status = document.getElementById('prediction-statistics-panel-status');
    if (status) status.textContent = '';
    window.PadelMobileDialogPages?.sync();
    const focusTarget = returnFocus?.isConnected
      ? returnFocus
      : (activeMatchId
          ? document.querySelector(`#prediction-matches [data-match-statistics="${CSS.escape(activeMatchId)}"]`)
          : null)
        || document.querySelector('#prediction-sort-toggle .active, nav.site-nav [data-section="tippen"]');
    focusTarget?.focus?.({ preventScroll: true });
    if (forecastChanged) void window.PadelTippspiel?.refresh();
  }

  function closeLigaDetail() {
    const frame = ligaDetailFrame.element;
    if (!frame) return;
    if (!ligaDetailFrame.ready) {
      disposeLigaDetailFrame();
      return;
    }
    frame.contentWindow.postMessage({ type: 'padel:close-detail' }, detailMessageTargetOrigin());
  }

  function postLigaDetail(detail) {
    const frame = ligaDetailFrame.element;
    frame.contentWindow.postMessage({
      type: 'padel:open-detail',
      ...detail,
      sequence: detail.matchId ? getPredictionMatchSequence() : undefined,
      panelAvailable: ligaDetailFrame.panelEligible ? canUseDetailPanel() : null
    }, detailMessageTargetOrigin());
  }

  function openLigaDetail(detail, trigger = null) {
    if (!detail.playerId && !detail.matchId) return;
    ligaDetailFrame.returnFocus = trigger || document.activeElement;
    ligaDetailFrame.activeView = detail.matchId ? 'match' : 'profile';
    ligaDetailFrame.panelEligible = Boolean(
      (detail.matchId || detail.playerId)
      && trigger?.closest('#prediction-matches')
      && document.getElementById('tippen')?.classList.contains('active')
    );
    if (detail.matchId) ligaDetailFrame.activeMatchId = detail.matchId;
    if (ligaDetailFrame.element) {
      applyLigaDetailFramePresentation(ligaDetailFrame.element.dataset.presentation);
      if (ligaDetailFrame.ready) postLigaDetail(detail);
      else ligaDetailFrame.pendingDetail = detail;
      return;
    }
    const seasonId = getSelectedSeason()?.id || '';
    const url = window.PadelSeasonRouting.getSeasonUrl(seasonId, 'league');
    url.searchParams.set('einbettung', 'detail');
    const element = document.createElement('iframe');
    element.className = 'liga-detail-frame is-loading';
    element.title = detail.playerId ? 'Spielerprofil' : 'Partiedetails';
    element.src = url.href;
    ligaDetailFrame.element = element;
    ligaDetailFrame.pendingDetail = detail;
    const preference = detail.matchId ? matchPresentationStore.get() : profilePresentationStore.get();
    applyLigaDetailFramePresentation(preference || 'panel');
    // Ein Umhängen des iframes würde die eingebettete Seite neu laden.
    const host = ligaDetailFrame.panelEligible ? document.getElementById('prediction-statistics-panel-host') : document.body;
    host.append(element);
    window.PadelMobileDialogPages?.sync();
  }

  function bindLigaDetails() {
    window.PadelLigaOpenPlayerProfile = (playerId, trigger) => openLigaDetail({ playerId }, trigger);
    window.PadelMobileDialogPages?.register({
      isOpen: () => Boolean(ligaDetailFrame.element),
      close: disposeLigaDetailFrame
    });
    document.addEventListener('click', event => {
      const link = event.target.closest('[data-player-profile-id], [data-match-statistics]');
      if (!link || event.defaultPrevented || event.button !== 0
        || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openLigaDetail(link.dataset.playerProfileId
        ? { playerId: link.dataset.playerProfileId }
        : { matchId: link.dataset.matchStatistics }, link);
    });
    window.addEventListener('message', event => {
      const frame = ligaDetailFrame.element;
      if (!frame || !acceptsDetailMessageOrigin(event) || event.source !== frame.contentWindow) return;
      const type = event.data?.type;
      if (type === 'padel:match-forecast-changed') ligaDetailFrame.forecastChanged = true;
      if (type === 'padel:detail-active-match') {
        ligaDetailFrame.activeMatchId = event.data.matchId || null;
        ligaDetailFrame.activeView = 'match';
        updatePredictionDetailHighlights();
        return;
      }
      if (type === 'padel:detail-active-view') {
        ligaDetailFrame.activeView = event.data.view === 'profile' ? 'profile' : 'match';
        if (frame) frame.title = ligaDetailFrame.activeView === 'profile' ? 'Spielerprofil' : 'Partiedetails';
        updatePredictionDetailHighlights();
        return;
      }
      if (type === 'padel:detail-presentation') {
        if (event.data.view) ligaDetailFrame.activeView = event.data.view;
        applyLigaDetailFramePresentation(event.data.presentation);
        return;
      }
      if (type === 'padel:detail-ready') {
        ligaDetailFrame.ready = true;
        const pendingDetail = ligaDetailFrame.pendingDetail;
        ligaDetailFrame.pendingDetail = null;
        if (pendingDetail) postLigaDetail(pendingDetail);
        return;
      }
      if (type === 'padel:detail-opened') {
        frame.classList.remove('is-loading');
        if (frame.dataset.presentation === 'modal') frame.focus();
        return;
      }
      if (type === 'padel:detail-closed') disposeLigaDetailFrame();
    });
    const predictionMatches = document.getElementById('prediction-matches');
    let sequenceUpdateFrame = 0;
    new MutationObserver(() => {
      cancelAnimationFrame(sequenceUpdateFrame);
      sequenceUpdateFrame = requestAnimationFrame(() => {
        updatePredictionDetailHighlights();
      });
    }).observe(predictionMatches, { childList: true, subtree: true });
    let detailResizeFrame = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(detailResizeFrame);
      detailResizeFrame = requestAnimationFrame(() => {
        const frame = ligaDetailFrame.element;
        if (!frame || !ligaDetailFrame.panelEligible) return;
        const available = canUseDetailPanel();
        if (!available && frame.dataset.presentation === 'panel') applyLigaDetailFramePresentation('modal');
        if (ligaDetailFrame.ready) {
          frame.contentWindow.postMessage({
            type: 'padel:detail-panel-availability',
            available
          }, detailMessageTargetOrigin());
        }
      });
    });
  }

  function renderBonusSeasonInfo(season) {
    const info = document.getElementById('prediction-bonus-season-info');
    if (!info) return;
    if (season.id === '2026-sommer') {
      info.hidden = false;
      info.textContent = 'Für Sommer 2026 werden die sechs Bonustipps rückblickend anhand der offiziellen Ergebnisse angezeigt. Nachträgliche Abgaben sind nicht möglich.';
      return;
    }
    if (season.id === '2026-winter') {
      info.hidden = false;
      info.textContent = 'Die sechs Bonustipps für Winter 2026 können bis Montag, 16. November 2026, 00:00 Uhr abgegeben und geändert werden.';
      return;
    }
    info.hidden = true;
  }

  async function init() {
    try {
      const accountReady = window.PadelKonto.init();
      const client = window.PadelKonto.getClient?.();
      const catalog = window.PadelAdminCatalog?.seasons(client);
      const requested = window.PadelSeasonRouting.getRequestedSeasonId?.();
      if (requested && !getAllSeasonOptions().some(s => s.id === requested)) await catalog;
      window.PadelSeasonRouting.normalizeCurrentUrl('tipp');
      const selected = getSelectedSeason();
      if (!selected) throw new Error('Keine Saison vorhanden.');
      renderSeasonPicker(selected);
      bindNavigation(selected);
      showSection(window.PadelSeasonRouting.getRequestedSection('tipp'));
      window.PADEL_SEASON = null;
      void syncCupSeasonReset(selected).catch(() => {});
      const [databaseSeason] = await Promise.all([
        loadDatabaseSeason(selected),
        selected.file ? loadScript(`../${selected.file}`) : Promise.resolve(),
        loadScript('../js/tippspiel.js?v=2026-12-18-aufraeumen'),
        window.PadelAdminCatalog?.players(client),
        catalog
      ]);
      if (catalog) window.PadelSiteNavigation?.setSeasonOptions(getSeasonOptions(), selected);
      const season = hydrateSeason(mergeEditorialSeason(selected, databaseSeason, window.PADEL_SEASON || {}));
      renderBonusSeasonInfo(season);
      if (!window.PadelTippspiel?.init) throw new Error('Das Tippspiel-Modul ist nicht verfügbar.');
      document.querySelector('main').setAttribute('aria-busy', 'false');
      await window.PadelTippspiel.init(season, { accountReady });
    } catch (error) {
      document.querySelector('main').innerHTML = `<div class="hint">Die Tippspiel-Daten konnten nicht geladen werden.</div>`;
      document.querySelector('main').setAttribute('aria-busy', 'false');
      console.error(error);
    }
  }

  bindLigaDetails();
  const closePredictionTableHelp = bindPredictionTableHelp();
  init();
})();
