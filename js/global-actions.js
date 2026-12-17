(function () {
  // Globale Aktionen: auf breiten Ansichten in der App-Leiste, bis 768 Pixel im Menü-Bereich der unteren Leiste.
  const mobileViewport = window.matchMedia('(max-width: 768px)');
  const roots = [...document.querySelectorAll('[data-global-actions]')];
  let accountTaskCount = 0;
  let openPredictionCount = 0;
  let liveActive = false;
  const seasonPicker = document.getElementById('season-picker');
  const viewerPicker = document.getElementById('viewer-picker');
  const releaseButton = document.getElementById('whats-new-button');
  const searchButton = document.querySelector('[data-site-search-open]');
  const liveButton = document.querySelector('[data-live-open-active]');
  const accountButton = document.querySelector('[data-auth-open]');
  const gameLink = document.getElementById('external-game-link');
  const tippLink = document.getElementById('tipp-link');
  const ligaLink = document.getElementById('liga-link');
  const websiteLinkHome = document.getElementById('app-bar-website-links');
  const menuTab = document.querySelector('.site-nav-menu');
  const menuBadge = document.querySelector('[data-menu-badge]');
  const desktopActions = new Map(roots.map(root => [root, [...getList(root).children]
    .filter(action => action !== viewerPicker && action !== gameLink)]));
  const menuSlots = [
    ['search', searchButton],
    ['live', liveButton],
    ['account', accountButton],
    ['viewer', viewerPicker],
    ['season', seasonPicker],
    ['whats-new', releaseButton],
    ['website', tippLink || ligaLink],
    ['game', gameLink]
  ];

  function getList(root) {
    return root.querySelector('[data-global-actions-list]');
  }

  function closeSelections() {
    seasonPicker?.classList.remove('open');
    seasonPicker?.querySelector('[data-season-toggle]')?.setAttribute('aria-expanded', 'false');
    if (viewerPicker?.classList.contains('open')) window.closeViewerMenu?.();
  }

  function renderMenuBadge() {
    const count = accountTaskCount + openPredictionCount;
    document.body.classList.toggle('has-live-match', liveActive);
    if (!menuTab || !menuBadge) return;
    menuBadge.classList.toggle('is-live', liveActive);
    menuBadge.hidden = !liveActive && !count;
    menuBadge.textContent = liveActive || !count ? '' : String(count);
    const details = [
      liveActive && 'Ein Livespiel läuft',
      accountTaskCount && `${accountTaskCount} ${accountTaskCount === 1 ? 'Kontoaufgabe' : 'Kontoaufgaben'}`,
      openPredictionCount && `${openPredictionCount} ${openPredictionCount === 1 ? 'offener Tipp' : 'offene Tipps'}`
    ].filter(Boolean);
    if (details.length) menuTab.setAttribute('aria-label', `Menü · ${details.join(' · ')}`);
    else menuTab.removeAttribute('aria-label');
  }

  function syncViewport() {
    closeSelections();
    if (mobileViewport.matches) {
      menuSlots.forEach(([name, element]) => {
        if (element) document.querySelector(`[data-menu-slot="${name}"]`)?.append(element);
      });
      return;
    }
    roots.forEach(root => getList(root).append(...desktopActions.get(root)));
    if (websiteLinkHome && (tippLink || ligaLink)) websiteLinkHome.append(tippLink || ligaLink);
  }

  mobileViewport.addEventListener?.('change', syncViewport);
  window.addEventListener('padel:open-predictions-count', event => {
    openPredictionCount = Math.max(0, Number(event.detail?.count) || 0);
    renderMenuBadge();
  });
  syncViewport();
  renderMenuBadge();

  window.PadelGlobalActions = {
    close: closeSelections,
    setAccountTaskCount(count = 0) {
      accountTaskCount = Math.max(0, Number(count) || 0);
      renderMenuBadge();
    },
    setLiveActive(active = false) {
      liveActive = Boolean(active);
      renderMenuBadge();
    }
  };
})();
