const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const liga = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const tipp = fs.readFileSync(path.join(root, 'tipp', 'index.html'), 'utf8');
const style = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
const actions = fs.readFileSync(path.join(root, 'js', 'global-actions.js'), 'utf8');
const account = fs.readFileSync(path.join(root, 'js', 'account.js'), 'utf8');
const liveTicker = fs.readFileSync(path.join(root, 'js', 'live-ticker.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');

const navigation = fs.readFileSync(path.join(root, 'js', 'site-navigation.js'), 'utf8');
const routing = fs.readFileSync(path.join(root, 'js', 'season-routing.js'), 'utf8');

test('Liga and PadelTipp share the mobile tab bar with a menu section instead of a speed dial', () => {
  [liga, tipp].forEach(page => {
    assert.match(page, /style\.css\?v=[^\"]+\"/);
    assert.match(page, /account\.css\?v=[^\"]+\"/);
    assert.match(page, /global-actions\.js[^>]*>/);
    assert.match(page, /class="context-actions global-actions"[^>]*data-global-actions/);
    assert.match(page, /data-global-actions-list/);
    assert.doesNotMatch(page, /data-global-actions-(?:toggle|dismiss|badge)/);
    assert.match(page, /data-auth-open/);
    assert.match(page, /id="season-picker"/);
    assert.match(page, /class="primary-button auth-button global-action is-auth-pending" id="auth-button"[^>]*aria-label="Konto öffnen"/);
    assert.match(page, /data-auth-open[\s\S]*class="auth-user-icon"[\s\S]*d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm7 8a7 7 0 0 0-14 0"[\s\S]*class="auth-button-label" hidden><\/span>/);
    assert.match(page, /data-season-toggle[\s\S]*class="season-picker-trophy"[\s\S]*viewBox="0 0 28 32"[\s\S]*class="season-picker-trophy-line"[\s\S]*id="season-picker-label"/);
    // Jeder Tab der Leiste trägt Symbol und Beschriftung; „Menü“ steht zuletzt.
    const bar = page.match(/<nav class="site-nav"[\s\S]*?<\/nav>/)[0];
    assert.match(bar, /class="site-nav-start"[\s\S]*class="site-nav-icon"[\s\S]*class="site-nav-label">Start</);
    assert.match(bar, /<a class="site-nav-menu" data-section="(?:tipp)?menu"[^>]*>[\s\S]*class="site-nav-label">Menü<\/span><span class="site-nav-badge" data-menu-badge hidden><\/span><\/a>\s*<button class="site-nav-more-toggle"/);
    // Der Menü-Bereich ist eine eigene Seite mit festen Plätzen für Suche, LIVE, Konto, Saison und Seiten.
    const menu = page.match(/<section id="(?:tipp)?menu" class="section site-menu"[\s\S]*?<\/section>/)[0];
    // Mobil stehen Name, Konto für Admins und Partienübersicht unter „Für dich“.
    assert.match(menu, /data-menu-slot="search"[\s\S]*data-menu-slot="live"[\s\S]*<h3>Für dich<\/h3>[\s\S]*data-menu-slot="account"[\s\S]*data-menu-account-profile[\s\S]*data-menu-account-tab="profile" hidden>[\s\S]*data-menu-account-tab="games"[\s\S]*<h3>Ansicht<\/h3>[\s\S]*data-menu-slot="season"/);
    assert.doesNotMatch(menu, /data-menu-account-invites|>E-Mails</);
    assert.match(menu, /<h3>Mehr von Padel(?:Liga|Tipp)<\/h3>\s*<nav class="site-menu-list" aria-label="Weitere Seiten">[\s\S]*data-menu-slot="infos"[\s\S]*data-menu-slot="website"[\s\S]*data-menu-slot="game"/);
    assert.match(menu, /<h3>Einstellungen und Recht<\/h3>[\s\S]*data-menu-account-tab="settings"[\s\S]*>Status<[\s\S]*>Impressum<[\s\S]*>Datenschutz</);
  });

  const ligaBar = liga.match(/<nav class="site-nav"[\s\S]*?<\/nav>/)[0];
  assert.match(ligaBar, /data-section="start"[\s\S]*data-section="rangliste"[\s\S]*data-section="partien"[\s\S]*site-nav-icon--league[\s\S]*site-nav-icon--cup[\s\S]*data-section="rechner"[\s\S]*data-section="verlauf"[\s\S]*data-section="infos"[\s\S]*data-section="menu"/);
  assert.match(liga, /data-menu-slot="account"[\s\S]*data-menu-slot="viewer"[\s\S]*data-menu-slot="season"/);
  assert.match(liga, /data-menu-slot="infos"[\s\S]*data-menu-slot="rechner"[\s\S]*data-menu-slot="whats-new"[\s\S]*data-menu-slot="website"[\s\S]*data-menu-slot="game"/);
  assert.match(tipp, /data-section="tippuebersicht">[\s\S]*?site-nav-label-long">Tipprangliste<\/span><span class="site-nav-label-short">Rangliste</);
  assert.match(tipp, /data-section="tipptabelle">[\s\S]*?site-nav-label-short">Übersicht</);
  assert.match(tipp, /data-section="tippen">[\s\S]*?site-nav-label-short">Tippen</);
  assert.doesNotMatch(tipp, /data-menu-slot="viewer"/);
  assert.match(liga, /<nav class="site-nav"[\s\S]*class="site-nav-more-view"[\s\S]*id="season-picker"[\s\S]*class="site-nav-website"[\s\S]*id="tipp-link"[\s\S]*<\/nav>/);
  assert.match(liga, /data-global-actions-list[\s\S]*id="external-game-link"[\s\S]*data-live-open-active[\s\S]*id="whats-new-button"[\s\S]*id="viewer-picker"[\s\S]*data-site-search-open/);
  assert.match(liga, /class="secondary-button secondary-button--with-icon global-action" id="tipp-link"[^>]*aria-label="PadelTipp öffnen"[\s\S]*<svg viewBox="0 0 24 24"[\s\S]*<span class="global-action-label">PadelTipp<\/span>/);
  assert.match(tipp, /<nav class="site-nav"[\s\S]*class="site-nav-more-view"[\s\S]*id="season-picker"[\s\S]*class="site-nav-website"[\s\S]*id="liga-link"[\s\S]*<\/nav>/);
  assert.match(tipp, /id="liga-link"[^>]*>[\s\S]*<svg class="liga-link-label-mobile" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5m6-6-6 6 6 6"\/><\/svg>[\s\S]*<span class="liga-link-label-desktop">PadelLiga<\/span>[\s\S]*<span class="liga-link-label-mobile">Zurück zur Liga<\/span>/);
  assert.match(style, /\.secondary-button--icon svg,\s*\.global-actions \.text-link svg \{ width: 20px; height: 20px;/);
});

test('the menu is a regular section with its own path that only exists on narrow screens', () => {
  assert.match(routing, /infos: 'infos', menu: 'menue' \}/);
  assert.match(routing, /tippinfos: 'infos', tippmenu: 'menue' \}/);
  assert.match(routing, /desktop && \['menu', 'tippmenu'\]\.includes\(section\)\) return area === 'tipp' \? 'tippstart' : 'start'/);
  assert.match(app, /!mobileViewportQuery\.matches && document\.getElementById\('menu'\)\?\.classList\.contains\('active'\)/);
  assert.match(app, /!\['partien', 'infos', 'menu'\]\.includes\(section\.id\)/);
  // Wischen folgt genau den sichtbaren Tabs der Leiste einschließlich Menü.
  assert.match(app, /function getSwipeableSections\(\) \{\s*return \[\.\.\.document\.querySelectorAll\('nav\.site-nav > a\[data-section\]'\)\]/);
  // Rechner und Infos wandern mobil in den Menü-Bereich und markieren dort den Menü-Tab.
  assert.match(navigation, /if \(isMenuPage\(link\)\) menuSlot\(link\.dataset\.section === 'rechner' \? 'rechner' : 'infos'\)\?\.append\(link\)/);
  assert.match(navigation, /return moreLinks\.includes\(link\) && !\(cup && link\.dataset\.section === 'infos'\)/);
  assert.match(navigation, /activeLink === menuTab \|\| Boolean\(activeLink && isMenuPage\(activeLink\)\)/);
});

test('the tab bar floats at the bottom, hides behind dialogs and the keyboard, and the menu lists rows', () => {
  assert.match(style, /\.site-app-bar > \.site-nav \{[\s\S]*position: fixed;[\s\S]*bottom: calc\(var\(--tab-bar-offset\) \+ env\(safe-area-inset-bottom\)\);[\s\S]*border-radius: var\(--radius-full\);[\s\S]*background: var\(--surface\);/);
  assert.match(style, /body:has\(dialog\[open\]:not\(\[data-mobile-page\]\)\) \.site-app-bar > \.site-nav,\s*body:has\(:is\(input[^{]*\):focus\) \.site-app-bar > \.site-nav \{\s*display: none;/);
  // Das eingeloggte Konto ist mobil eine Seite im Menü: unter der Leiste, ohne Schließen-Kreuz, mit markiertem Menü-Tab.
  assert.match(style, /#auth-dialog\[data-mobile-page\] \{\s*position: fixed;\s*z-index: 1100;/);
  assert.match(style, /#auth-dialog\[data-mobile-page\] \.modal-close-button \{ display: none; \}/);
  assert.match(account, /if \(asPage\) dialog\.show\(\);\s*else dialog\.showModal\(\);/);
  assert.match(navigation, /accountPage \|\| activeLink === menuTab/);
  assert.match(style, /\.site-nav-icon,\s*\.site-nav-menu,\s*\.site-nav-label-short \{ display: none; \}/);
  assert.match(style, /\.site-menu-list \{[\s\S]*gap: 2px;[\s\S]*border-radius: var\(--container-radius-sm\);/);
  assert.match(style, /\.site-menu \.picker-menu \{\s*left: 0;\s*width: auto;\s*\}/);
  assert.doesNotMatch(style, /\.global-actions-(?:toggle|dismiss)/);
  assert.doesNotMatch(`${liga}\n${tipp}\n${account}`, /auth-login-icon/);
});

test('the account button stays icon-only until the session check and updates before private data loads', async () => {
  for (const isLoggedIn of [false, true]) {
    let resolveSession;
    let finishRefresh;
    let authChanged;
    let startRefresh;
    const refreshStarted = new Promise(resolve => { startRefresh = resolve; });
    const classes = new Set(['primary-button', 'is-auth-pending']);
    const label = { hidden: true, textContent: '' };
    const badge = { hidden: true, textContent: '' };
    const button = {
      querySelector: selector => selector === '.auth-button-label' ? label : badge,
      classList: {
        remove: key => classes.delete(key),
        toggle: (key, active) => active ? classes.add(key) : classes.delete(key)
      },
      setAttribute: () => {}
    };
    const context = vm.createContext({
      state: { bound: true, session: null, sessionChecked: false, courtCancellationTasks: [], trainingTasks: [] },
      document: { getElementById: () => button },
      window: {
        PADEL_SUPABASE_CONFIG: { url: 'https://project.example', publishableKey: 'key' },
        supabase: { createClient: () => ({ auth: {
          getSession: () => new Promise(resolve => { resolveSession = resolve; }),
          onAuthStateChange: callback => { authChanged = callback; }
        } }) },
        setTimeout: () => {}
      },
      setAuthMode: () => {},
      render: () => context.renderAuthButton(),
      getProfileDisplayName: () => 'Testkonto',
      renderMenuAccount: () => {},
      getResultTaskGroupCounts: () => ({ review: 0, past: 0 }),
      renderAccountSectionNav: () => {},
      refresh: () => new Promise(resolve => {
        finishRefresh = resolve;
        startRefresh();
      }),
      resetPlayerTools: () => {},
      renderHomeMatchday: () => {},
      initialAuthError: null,
      shouldOpenAccountFromLink: false
    });
    for (const name of ['renderAuthButton', 'initialize']) {
      vm.runInContext(account.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0], context);
    }

    const initialization = context.initialize();
    assert.equal(label.hidden, true);
    assert.equal(classes.has('primary-button'), true);
    resolveSession({ data: { session: isLoggedIn ? { user: { id: 'test' } } : null } });
    await refreshStarted;
    assert.equal(label.hidden, false);
    assert.equal(label.textContent, isLoggedIn ? 'Konto' : 'Login');
    assert.equal(classes.has('is-auth-pending'), false);
    assert.equal(classes.has('secondary-button'), isLoggedIn);
    assert.equal(classes.has('primary-button'), !isLoggedIn);
    finishRefresh();
    await initialization;
    if (isLoggedIn) {
      authChanged('SIGNED_OUT', null);
      assert.equal(label.textContent, 'Login');
      assert.equal(classes.has('primary-button'), true);
    }
  }
});

test('the menu badge gives LIVE priority and otherwise adds account tasks and open tips', () => {
  const elements = new Map();
  const element = (name, extra = {}) => {
    const attributes = new Map();
    const classes = new Set();
    const node = {
      name, hidden: true, textContent: '', children: [],
      append(...items) { this.children.push(...items.filter(Boolean)); },
      setAttribute: (key, value) => attributes.set(key, value),
      removeAttribute: key => attributes.delete(key),
      getAttribute: key => attributes.get(key) ?? null,
      querySelector: () => null,
      classList: { toggle: (key, active) => active ? classes.add(key) : classes.delete(key), contains: key => classes.has(key), remove: key => classes.delete(key) },
      ...extra
    };
    elements.set(name, node);
    return node;
  };
  const list = element('list');
  const root = element('root', { querySelector: selector => selector === '[data-global-actions-list]' ? list : null });
  const slots = Object.fromEntries(['search', 'live', 'account', 'viewer', 'season', 'whats-new', 'website', 'game']
    .map(name => [name, element(`slot:${name}`)]));
  const ids = {
    'season-picker': element('season'), 'viewer-picker': element('viewer'), 'whats-new-button': element('release'),
    'external-game-link': element('game'), 'tipp-link': element('tipp')
  };
  const selectors = {
    '[data-site-search-open]': element('search'), '[data-live-open-active]': element('live'),
    '[data-auth-open]': element('account'), '.site-nav-menu': element('menu-tab'), '[data-menu-badge]': element('badge')
  };
  const listeners = new Map();
  const window = {
    matchMedia: () => ({ matches: true, addEventListener() {} }),
    addEventListener: (type, callback) => listeners.set(type, callback)
  };
  vm.runInNewContext(actions, {
    window,
    document: {
      body: element('body'),
      querySelectorAll: () => [root],
      getElementById: id => ids[id] || null,
      querySelector: selector => selector.startsWith('[data-menu-slot=')
        ? slots[selector.match(/"(.+)"/)[1]] : selectors[selector] || null
    }
  });

  assert.deepEqual(slots.account.children.map(item => item.name), ['account']);
  assert.deepEqual(slots.season.children.map(item => item.name), ['season']);
  assert.deepEqual(slots.website.children.map(item => item.name), ['tipp']);
  assert.deepEqual(slots.search.children.map(item => item.name), ['search']);
  const badge = selectors['[data-menu-badge]'];
  const tab = selectors['.site-nav-menu'];
  assert.equal(badge.hidden, true);
  window.PadelGlobalActions.setAccountTaskCount(2);
  listeners.get('padel:open-predictions-count')({ detail: { count: 3 } });
  assert.equal(badge.hidden, false);
  assert.equal(badge.textContent, '5');
  assert.equal(tab.getAttribute('aria-label'), 'Menü · 2 Kontoaufgaben · 3 offene Tipps');
  window.PadelGlobalActions.setLiveActive(true);
  assert.equal(badge.textContent, '');
  assert.equal(badge.classList.contains('is-live'), true);
  assert.match(tab.getAttribute('aria-label'), /^Menü · Ein Livespiel läuft/);
  window.PadelGlobalActions.setLiveActive(false);
  window.PadelGlobalActions.setAccountTaskCount(0);
  listeners.get('padel:open-predictions-count')({ detail: { count: 0 } });
  assert.equal(badge.hidden, true);
  assert.equal(tab.getAttribute('aria-label'), null);
  assert.match(account, /PadelGlobalActions\?\.setAccountTaskCount\(taskCount\)/);
  assert.match(liveTicker, /PadelGlobalActions\?\.setLiveActive\(showGlobalLiveAction\)/);
});

test('choosing a player returns focus to the player picker on every screen size', () => {
  const selectViewerSource = app.slice(app.indexOf('function selectViewer(id)'), app.indexOf('function updateViewerProfileImage'));
  for (const mobile of [true, false]) {
    const calls = [];
    const picker = {
      classList: { contains: () => true },
      querySelector: () => ({ focus: () => calls.push('picker-focus') })
    };
    const context = {
      document: { getElementById: () => picker },
      window: {},
      selectedViewerId: 'previous',
      storeViewerId: id => calls.push(`store:${id}`),
      closeViewerMenu: () => calls.push('picker-close'),
      isMobileViewport: () => mobile,
      isParticipantView: () => true,
      updateViewerPicker: () => calls.push('picker-update'),
      updateChartViewerFocus() {},
      invalidateSections() {},
      renderActiveSection() {}
    };
    vm.runInNewContext(`${selectViewerSource}\nselectViewer('chosen');`, context);
    assert.equal(context.selectedViewerId, 'chosen');
    assert.deepEqual(calls, ['store:chosen', 'picker-close', 'picker-update', 'picker-focus']);
  }
});
