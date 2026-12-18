(() => {
  const routing = window.PadelSeasonRouting;
  const desktop = window.matchMedia('(width > 768px)');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const seasons = window.PADEL_SEASONS || [];
  const area = document.body.classList.contains('tip-page') ? 'tipp' : 'league';
  const main = document.querySelector('main');
  const seasonMenu = document.getElementById('season-menu');
  const seasonPicker = document.getElementById('season-picker');
  const seasonLabel = document.getElementById('season-picker-label');
  const logo = document.getElementById('app-bar-logo');
  const websiteMenu = document.getElementById('app-bar-website-menu');
  const websiteControls = websiteMenu.querySelector('.app-bar-website-controls');
  const bar = document.querySelector('.site-app-bar');
  const nav = bar.querySelector('.site-nav');
  const moreToggle = nav.querySelector('.site-nav-more-toggle');
  const moreMenu = document.getElementById('site-nav-more-menu');
  const morePages = moreMenu.querySelector('.site-nav-more-pages');
  const viewerPicker = document.getElementById('viewer-picker');
  const websitePickers = [viewerPicker, seasonPicker].filter(Boolean).map(picker => ({
    picker,
    list: picker.querySelector('.picker-menu')
  }));
  const gameLink = document.getElementById('external-game-link');
  const links = [...nav.querySelectorAll('[data-section]')];
  const moreLinks = ['infos', 'tippinfos', 'rechner']
    .map(section => links.find(link => link.dataset.section === section)).filter(Boolean);
  const menuTab = nav.querySelector('.site-nav-menu');
  const menuSlot = name => document.querySelector(`[data-menu-slot="${name}"]`);
  const cupTrophy = '<path d="M7 3h10v6c0 3-2 5-5 6-3-1-5-3-5-6V3ZM7 5H3v2c0 3 2 5 5 5m9-7h4v2c0 3-2 5-5 5m-4 3v5m-5 1h10"/><path d="m12 6 .8 1.6 1.8.3-1.3 1.2.3 1.8-1.6-.9-1.6.9.3-1.8-1.3-1.2 1.8-.3z"/>';
  const leagueTrophy = `
    <g stroke-width="1.1">
      <path d="M8.2 1.5C6.5 2.4 5.9 3.5 6.7 4.8Q8.8 6.8 12 7.8Q15.2 6.8 17.3 4.8C18.1 3.5 17.5 2.4 15.8 1.5M8.2 1.5l1.9 4.2m5.7-4.2-1.9 4.2"/>
      <path d="M6.7 4.8 8 8.8Q9.7 10.4 12 11.3Q14.3 10.4 16 8.8l1.3-4M8 8.8l2.8 8h2.4L16 8.8"/>
      <path d="m10.8 16.8-.7 2.7m3.1-2.7.7 2.7M9.3 19.5h5.4l.6 3H8.7z"/>
    </g>`;
  let seasonOptions = [];
  let selectedSeason;
  let closeOpenMenu;

  function renderSeasonOptions() {
    routing.setSeasonPickerLabel(selectedSeason);
    if (desktop.matches && selectedSeason) seasonLabel.textContent = selectedSeason.label;
    // seasons.js führt die öffentlichen Saisons chronologisch, mobil gilt die bisherige Reihenfolge.
    const order = new Map((window.PADEL_SEASONS || seasons).map((season, index) => [season.id, index]));
    const options = desktop.matches ? [...seasonOptions].sort((left, right) => {
      const byStart = left.startDate && right.startDate ? right.startDate.localeCompare(left.startDate) : 0;
      return byStart || order.get(right.id) - order.get(left.id);
    }) : seasonOptions;
    seasonMenu.replaceChildren(...options.map(season => {
      const option = document.createElement('button');
      const active = selectedSeason?.id === season.id;
      option.type = 'button';
      option.className = 'picker-option';
      option.classList.toggle('active', active);
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(active));
      option.dataset.seasonId = season.id;
      const trophy = season.visualTheme === 'cup' ? cupTrophy : leagueTrophy;
      option.innerHTML = `<svg class="season-option-trophy" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${trophy}</svg>
        <span class="season-option-label"></span>`;
      option.querySelector('.season-option-label').textContent = season.label;
      return option;
    }));
  }

  function setSeasonOptions(options, selected) {
    seasonOptions = options;
    selectedSeason = selected;
    renderSeasonOptions();
  }

  function setLeagueLogo(cup) {
    logo.querySelector('.app-bar-wordmark').innerHTML = cup ? 'Padel<em>Cup</em>' : 'Padel<em>Liga</em>';
  }

  function positionMoreMenu() {
    if (moreMenu.hidden) return;
    const anchor = moreToggle.getBoundingClientRect();
    const navBounds = nav.getBoundingClientRect();
    const width = moreMenu.offsetWidth;
    const centered = anchor.left + (anchor.width - width) / 2;
    const left = Math.max(8, Math.min(centered, document.documentElement.clientWidth - width - 8));
    moreMenu.style.left = `${left - navBounds.left}px`;
    moreMenu.style.top = `${anchor.bottom - navBounds.top + 6}px`;
  }

  function positionWebsiteSelections() {
    if (websiteMenu.hidden) return;
    const gap = 6;
    const edge = 8;
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    for (const { picker, list } of websitePickers) {
      if (!picker.classList.contains('open')) continue;
      const anchor = picker.getBoundingClientRect();
      if (picker === seasonPicker) list.style.width = 'max-content';
      const desiredWidth = Math.max(anchor.width, picker === viewerPicker ? 170 : list.offsetWidth);
      const width = Math.min(desiredWidth, viewportWidth - edge * 2);
      list.style.width = `${width}px`;
      list.style.left = `${Math.max(edge, Math.min(anchor.left, viewportWidth - width - edge))}px`;
      const fullHeight = Math.min(list.scrollHeight + list.offsetHeight - list.clientHeight, 360);
      const above = Math.max(0, anchor.top - gap - edge);
      const below = Math.max(0, viewportHeight - anchor.bottom - gap - edge);
      const opensAbove = fullHeight <= above || (fullHeight > below && above > below);
      list.style.maxHeight = `${Math.min(fullHeight, opensAbove ? above : below)}px`;
      list.style.top = `${opensAbove ? anchor.top - gap - list.offsetHeight : anchor.bottom + gap}px`;
    }
  }

  function closeWebsiteSelections() {
    seasonPicker.classList.remove('open');
    seasonPicker.querySelector('[data-season-toggle]').setAttribute('aria-expanded', 'false');
    if (viewerPicker?.classList.contains('open')) window.closeViewerMenu?.();
  }

  function isInMenuHoverTriangle(x, y, { originX, originY, left, right, edgeY }) {
    if (originY === edgeY) return false;
    const progress = (y - originY) / (edgeY - originY);
    return progress >= 0 && progress <= 1
      && x >= originX + (left - originX) * progress - 8
      && x <= originX + (right - originX) * progress + 8;
  }

  function bindDesktopMenu(toggle, menu, { onOpen, onClose, hasOpenSelection } = {}) {
    const closedBadge = toggle.querySelector('[data-open-predictions-count]');
    const openBadge = menu.querySelector('[data-open-predictions-count]');
    let badgeAnimation;
    let openedByHover = false;
    let passage = null;
    let closeTimeout;

    function cancelHoverClose() {
      clearTimeout(closeTimeout);
      passage = null;
    }

    function pin() {
      openedByHover = false;
      cancelHoverClose();
    }

    function setExpanded(expanded) {
      const source = expanded ? closedBadge : openBadge;
      const destination = expanded ? openBadge : closedBadge;
      const start = desktop.matches && !reducedMotion.matches && source?.hidden === false
        ? source.getBoundingClientRect() : null;
      badgeAnimation?.cancel();
      menu.hidden = !expanded;
      toggle.setAttribute('aria-expanded', String(expanded));
      if (!start?.width || !destination || destination.hidden) return;

      const end = destination.getBoundingClientRect();
      if (!end.width) return;
      // Start from the badge's current position, including when a move is already in progress.
      badgeAnimation = destination.animate([
        { transform: `translate(${start.left - end.left}px, ${start.top - end.top}px)` },
        { transform: 'translate(0, 0)' }
      ], { duration: 200, easing: 'cubic-bezier(0.2, 0.75, 0.3, 1)' });
    }

    function close(restoreFocus = false) {
      pin();
      if (menu.hidden) return;
      closeOpenMenu = null;
      setExpanded(false);
      onClose?.();
      if (restoreFocus) toggle.focus({ preventScroll: true });
    }

    function open(byHover = false) {
      closeOpenMenu?.();
      closeOpenMenu = close;
      openedByHover = byHover;
      setExpanded(true);
      onOpen?.();
    }

    function scheduleClose(delay) {
      clearTimeout(closeTimeout);
      closeTimeout = setTimeout(close, delay);
    }

    function trackHoverExit(event, destination) {
      if (!openedByHover || event.pointerType !== 'mouse') return;
      if (toggle.contains(event.relatedTarget) || menu.contains(event.relatedTarget)) return;
      const target = destination.getBoundingClientRect();
      // The triangle fans out from the departure point to the near edge of the destination.
      passage = {
        originX: event.clientX,
        originY: event.clientY,
        left: target.left,
        right: target.right,
        edgeY: destination === menu ? target.top + 8 : target.bottom - 8,
        inside: true
      };
      scheduleClose(450);
    }

    toggle.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse' || !desktop.matches) return;
      cancelHoverClose();
      if (menu.hidden) open(true);
    });
    menu.addEventListener('pointerenter', cancelHoverClose);
    toggle.addEventListener('pointerleave', event => trackHoverExit(event, menu));
    menu.addEventListener('pointerleave', event => trackHoverExit(event, toggle));
    document.addEventListener('pointermove', event => {
      if (!passage || event.pointerType !== 'mouse') return;
      const inside = isInMenuHoverTriangle(event.clientX, event.clientY, passage);
      if (!inside && !passage.inside) return;
      passage.inside = inside;
      scheduleClose(inside ? 450 : 130);
    }, { passive: true });

    toggle.addEventListener('click', event => {
      if (menu.hidden) open();
      else if (openedByHover && event.detail > 0) pin();
      else close();
    });
    document.addEventListener('click', event => {
      if (toggle.contains(event.target)) return;
      if (!menu.contains(event.target)) close();
      else if (event.target.closest('a')) close(true);
      else if (event.target.closest('button')) pin();
    });
    document.addEventListener('focusin', event => {
      if (menu.contains(event.target)) pin();
      else if (!toggle.contains(event.target)) close();
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || menu.hidden || hasOpenSelection?.()) return;
      event.preventDefault();
      close(true);
    });
    return close;
  }

  function syncMoreSelection() {
    const active = desktop.matches && moreLinks.some(link => !link.hidden && link.getAttribute('aria-current') === 'page');
    moreToggle.classList.toggle('active', active);
  }

  // Mobil stehen die Bereiche außerhalb der unteren Leiste im Menü; im Cup bleibt Infos in der Leiste.
  function isMenuPage(link) {
    return moreLinks.includes(link) && !(cup && link.dataset.section === 'infos');
  }

  // Die mobile Kontoseite gehört zum Menü; solange sie offen ist, markiert die Leiste „Menü“ statt des Bereichs darunter.
  const accountDialog = document.getElementById('auth-dialog');
  let accountPageMarked = false;
  function syncMenuTab() {
    if (!menuTab) return;
    const activeId = main.querySelector(':scope > .section.active')?.id;
    const activeLink = links.find(link => link.dataset.section === activeId);
    const accountPage = !desktop.matches && (document.documentElement.classList.contains('account-page-pending')
      || Boolean(accountDialog?.open && accountDialog.hasAttribute('data-mobile-page')));
    if (accountPage !== accountPageMarked) {
      accountPageMarked = accountPage;
      links.forEach(link => {
        if (link !== menuTab) link.classList.toggle('active', !accountPage && link.dataset.section === activeId);
      });
    }
    const inMenu = !desktop.matches && (accountPage || activeLink === menuTab || Boolean(activeLink && isMenuPage(activeLink)));
    if (menuTab.classList.contains('active') !== inMenu) menuTab.classList.toggle('active', inMenu);
  }

  function syncDesktopMenus() {
    closeMoreMenu();
    closeWebsiteMenu();
    moreToggle.hidden = !desktop.matches;
    if (desktop.matches) {
      morePages.append(...moreLinks, gameLink);
      websiteControls.append(...websitePickers.map(({ picker }) => picker));
    } else {
      links.forEach(link => {
        if (isMenuPage(link)) menuSlot(link.dataset.section === 'rechner' ? 'rechner' : 'infos')?.append(link);
        else nav.insertBefore(link, moreToggle);
      });
      menuSlot('game')?.append(gameLink);
      websitePickers.forEach(({ list }) => {
        ['top', 'left', 'width', 'max-height'].forEach(property => list.style.removeProperty(property));
      });
    }
    syncMoreSelection();
    syncMenuTab();
  }

  const closeMoreMenu = bindDesktopMenu(moreToggle, moreMenu, { onOpen: positionMoreMenu });
  const closeWebsiteMenu = bindDesktopMenu(logo, websiteMenu, {
    onOpen: positionWebsiteSelections,
    onClose: closeWebsiteSelections,
    hasOpenSelection: () => websitePickers.some(({ picker }) => picker.classList.contains('open'))
  });

  main.querySelectorAll(':scope > .section').forEach(section => new MutationObserver(syncMenuTab)
    .observe(section, { attributes: true, attributeFilter: ['class'] }));
  if (accountDialog) new MutationObserver(syncMenuTab)
    .observe(accountDialog, { attributes: true, attributeFilter: ['open', 'data-mobile-page'] });
  new MutationObserver(syncMenuTab).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  const moreSelectionObserver = new MutationObserver(syncMoreSelection);
  moreLinks.forEach(link => moreSelectionObserver.observe(link, {
    attributes: true, attributeFilter: ['aria-current', 'hidden']
  }));

  const publicSeasons = seasons.filter(season => !season.hidden);
  const selected = seasons.find(season => season.id === routing.getRequestedSeasonId())
    || publicSeasons.find(season => season.default) || publicSeasons[0];
  const cup = area === 'league' && selected?.visualTheme === 'cup';
  if (area === 'league') setLeagueLogo(cup);

  const switchLink = document.getElementById(area === 'league' ? 'tipp-link' : 'liga-link');
  switchLink.href = routing.getSeasonUrl(selected?.id, area === 'league' ? 'tipp' : 'league').href;
  links.forEach(link => {
    link.href = routing.getSectionUrl(selected?.id, link.dataset.section, { area }).href;
  });

  // Mobil steht der Seitenkopf nur über der Startseite; der angeforderte Bereich ist deshalb schon vor dem Laden aktiv.
  function prepareMobileLoading() {
    const requested = routing.getRequestedSection(area);
    const sectionId = cup && !['infos', 'menu'].includes(requested) ? 'partien' : requested;
    if (cup) document.body.classList.add('is-cup-season');
    if (!document.getElementById(sectionId)) return;
    main.querySelectorAll(':scope > .section').forEach(section => {
      section.classList.toggle('active', section.id === sectionId);
    });
    links.forEach(link => link.classList.toggle('active', link.dataset.section === sectionId));
  }

  function prepareDesktopLoading() {
    if (!desktop.matches) return prepareMobileLoading();
    const requested = routing.getRequestedSection(area);
    const sectionId = cup && requested !== 'infos' ? 'partien' : requested;
    if (cup) {
      links.forEach(link => { link.hidden = !['partien', 'infos'].includes(link.dataset.section); });
      document.body.classList.add('is-cup-season');
      document.querySelector('#partien-nav-button .site-nav-label').textContent = 'Turnierbaum';
      document.getElementById('partien-title').textContent = 'Turnierbaum';
      document.getElementById('viewer-picker').hidden = true;
    }

    links.forEach(link => {
      const active = link.dataset.section === sectionId;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'page');
    });

    const skeletonKinds = {
      rangliste: 'table', partien: 'cards', rechner: 'cards', verlauf: 'chart', infos: 'text',
      tippuebersicht: 'table', tipptabelle: 'table', tippen: 'cards'
    };
    main.querySelectorAll(':scope > .section').forEach(section => {
      section.classList.toggle('active', section.id === sectionId);
      const heading = section.querySelector('.sh');
      const kind = skeletonKinds[section.id];
      if (!heading || !kind) return;
      const skeleton = document.createElement('div');
      skeleton.className = 'site-section-skeleton initial-section-skeleton loading-skeleton';
      skeleton.dataset.skeletonKind = kind;
      skeleton.setAttribute('aria-hidden', 'true');
      const rows = kind === 'table' ? 8 : 3;
      for (let i = 0; i < rows; i++) skeleton.append(document.createElement('span'));
      heading.after(skeleton);
    });
  }

  setSeasonOptions(publicSeasons, selected);
  prepareDesktopLoading();
  syncDesktopMenus();
  desktop.addEventListener('change', renderSeasonOptions);
  desktop.addEventListener('change', syncDesktopMenus);
  const barObserver = new ResizeObserver(() => {
    document.documentElement.style.setProperty('--site-app-bar-height', `${bar.offsetHeight}px`);
    positionMoreMenu();
    positionWebsiteSelections();
  });
  barObserver.observe(bar);
  const pickerObserver = new MutationObserver(positionWebsiteSelections);
  const pickerResizeObserver = new ResizeObserver(positionWebsiteSelections);
  pickerResizeObserver.observe(websiteMenu);
  websitePickers.forEach(({ picker, list }) => {
    pickerObserver.observe(picker, { attributes: true, attributeFilter: ['class'] });
    pickerResizeObserver.observe(picker);
    pickerResizeObserver.observe(list);
  });
  window.addEventListener('scroll', positionWebsiteSelections, { passive: true });

  // Mobil schrumpft der haftende Startseitenkopf nach dem Losscrollen; der Abstand zwischen beiden Schwellen verhindert Flackern.
  const mobileHeader = document.querySelector('.site-header--mobile');
  let mobileHeaderFrame = 0;
  const updateMobileHeader = () => {
    mobileHeaderFrame = 0;
    const scrollTop = window.scrollY;
    if (scrollTop <= 8) mobileHeader.classList.remove('is-condensed');
    else if (scrollTop > 48) mobileHeader.classList.add('is-condensed');
  };
  if (mobileHeader) {
    window.addEventListener('scroll', () => {
      if (!mobileHeaderFrame) mobileHeaderFrame = requestAnimationFrame(updateMobileHeader);
    }, { passive: true });
    updateMobileHeader();
  }

  window.PadelSiteNavigation = { setLeagueLogo, setSeasonOptions };
})();
