const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');

function navigation() {
  function element(id) {
    const classes = new Set(id === 'rechner' ? ['active'] : []);
    return { id, hidden: false, dataset: { section: id }, classList: {
      add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name)
    }, setAttribute() {}, removeAttribute() {} };
  }
  const sections = ['start', 'rangliste', 'rechner', 'infos'].map(element);
  const links = sections.map(section => element(section.id));
  const entries = [{ state: { leagueSection: 'rechner' }, url: new URL('https://padelliga.envidual.com/rechner/') }];
  let cursor = 0;
  const window = {
    location: entries[0].url, scrollY: 430, PADEL_SEASONS: [],
    history: {
      get state() { return entries[cursor].state; },
      replaceState(state, _, url) { entries[cursor] = { state, url: new URL(url, window.location) }; window.location = entries[cursor].url; },
      pushState(state, _, url) { entries.splice(++cursor); entries.push({ state, url: new URL(url, window.location) }); window.location = entries[cursor].url; },
      back() { window.location = entries[--cursor].url; },
      forward() { window.location = entries[++cursor].url; }
    },
    scrollTo(options) { window.scrollY = options.top; }
  };
  const document = {
    baseURI: 'https://padelliga.envidual.com/',
    querySelector(selector) {
      if (selector === 'base') return {};
      if (selector === 'main > .section.active') return sections.find(section => section.classList.contains('active'));
      return links.find(link => selector.includes('data-section="' + link.id + '"')) || null;
    },
    querySelectorAll(selector) { return selector === '.section' ? sections : links; },
    getElementById(id) { return sections.find(section => section.id === id) || null; }
  };
  const context = vm.createContext({ window, document, URL, URLSearchParams,
    appReady: true, isDetailEmbed: false, selectedSeason: { id: '2026-winter' },
    calculatorResults: new Map([['partie-1', '6:4']]),
    playerProfilePresentation: 'modal', playerProfileRouteNumber: 0, playerProfileShownRoute: null,
    playerProfileRouteIds: new Map(),
    isNavigationPinned: () => false, getPlayerProfilePanelContext: () => null,
    closePlayerProfile() {}, renderActiveSection() {}, scrollToTopInstantly() {},
    requestAnimationFrame: callback => callback()
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'data/seasons.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/season-routing.js'), 'utf8'), context);
  vm.runInContext(app.slice(app.indexOf('function rememberSectionHistory('), app.indexOf('async function openLiveTicker(')), context);
  vm.runInContext(app.slice(app.indexOf('function pushPlayerProfileHistory('), app.indexOf('function rememberPlayerProfileHistoryEntry(')), context);
  return { context, window, sections, links, entries };
}

test('tab changes support back and forward without resetting calculator inputs', () => {
  const { context, window, sections, links, entries } = navigation();
  context.updateSectionLinks();
  assert.equal(links.find(link => link.id === 'rechner').href, 'https://padelliga.envidual.com/rechner/');
  context.nav('rangliste');
  assert.equal(window.location.pathname, '/rangliste/');
  assert.equal(entries.length, 2);
  assert.ok(links.find(link => link.id === 'rangliste').classList.contains('active'));
  window.scrollY = 0;
  window.history.back();
  context.syncSectionWithHistory();
  assert.ok(sections.find(section => section.id === 'rechner').classList.contains('active'));
  assert.equal(window.scrollY, 430);
  assert.equal(context.calculatorResults.get('partie-1'), '6:4');
  assert.equal(entries.length, 2, 'restoring history must not create an entry');
  window.history.forward();
  context.syncSectionWithHistory();
  assert.ok(sections.find(section => section.id === 'rangliste').classList.contains('active'));
});

test('opening a profile preserves calculator URL, inputs and scroll as its return target', () => {
  const { context, window, entries } = navigation();
  context.pushPlayerProfileHistory('agnes_k', false);
  assert.equal(window.location.pathname, '/spieler/agnes_k/');
  assert.equal(entries[0].state.sectionScrollY, 430);
  assert.equal(entries[0].state.leagueSection, 'rechner');
  window.scrollY = 0;
  window.history.back();
  context.syncSectionWithHistory();
  assert.equal(window.location.pathname, '/rechner/');
  assert.equal(window.scrollY, 430);
  assert.equal(context.calculatorResults.get('partie-1'), '6:4');
});

test('unavailable sections do not change the URL or history', () => {
  const { context, window, sections, entries } = navigation();
  sections.find(section => section.id === 'infos').hidden = true;
  context.nav('infos');
  assert.equal(window.location.pathname, '/rechner/');
  assert.equal(entries.length, 1);
});

test('opening the PadelPost archive scrolls to the archive after rendering Infos', () => {
  const { context, window, sections, entries } = navigation();
  context.selectedSeason.id = '2026-sommer';
  const infosClasses = sections.find(section => section.id === 'infos').classList;
  const activate = infosClasses.add;
  infosClasses.add = name => {
    activate(name);
    window.scrollY = 0;
  };
  const getElementById = context.document.getElementById;
  let archive;
  let scrolled = false;
  context.document.getElementById = id => id === 'artikel' ? archive : getElementById(id);
  context.renderActiveSection = () => {
    archive = { classList: { contains: () => false }, scrollIntoView: () => { scrolled = true; } };
  };
  vm.runInContext(app.slice(app.indexOf('function revealSearchTarget()'), app.indexOf('window.PadelLigaRevealSearchTarget =')), context);

  context.nav('infos', null, { hash: '#artikel' });

  assert.equal(window.location.href, 'https://padelliga.envidual.com/so26/infos/#artikel');
  assert.equal(scrolled, true);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].state.sectionScrollY, 430);
});

test('desktop selection lists open in available space and the player list expands to the right', () => {
  const source = fs.readFileSync(path.join(root, 'js/site-navigation.js'), 'utf8');
  const position = source.slice(source.indexOf('  function positionViewSelections()'), source.indexOf('  function closeViewSelections('));

  for (const [top, bottom, viewportHeight, expectedTop, expectedHeight] of [
    [170, 208, 400, '214px', '120px'],
    [300, 338, 400, '174px', '120px'],
    [42, 80, 400, '86px', '120px'],
    [79, 117, 180, '8px', '65px']
  ]) {
    const list = {
      style: {}, scrollHeight: 118,
      get offsetWidth() { return this.style.width === 'max-content' ? 152 : Number.parseInt(this.style.width, 10); },
      get clientHeight() { return this.offsetHeight - 2; },
      get offsetHeight() { return Number.parseInt(this.style.maxHeight || '120', 10); }
    };
    let left = 700;
    const picker = {
      classList: { contains: () => true },
      getBoundingClientRect: () => ({ top, bottom, left, width: 138 })
    };
    const context = vm.createContext({
      moreMenu: { hidden: false }, viewPickers: [{ picker, list }],
      seasonPicker: picker, viewerPicker: null,
      document: { documentElement: { clientWidth: 800, clientHeight: viewportHeight } }
    });
    vm.runInContext(position, context);
    context.positionViewSelections();
    assert.equal(list.style.top, expectedTop);
    assert.equal(list.style.maxHeight, expectedHeight);
    assert.equal(list.style.width, '152px');
    assert.equal(list.style.left, '640px');

    context.viewerPicker = picker;
    context.positionViewSelections();
    assert.equal(list.style.width, '170px');
    assert.equal(list.style.left, '622px');

    left = 500;
    context.positionViewSelections();
    assert.equal(list.style.left, '500px');
  }
});

test('desktop menu hover passages allow diagonal paths in both directions', () => {
  const source = fs.readFileSync(path.join(root, 'js/site-navigation.js'), 'utf8');
  const shape = source.match(/^  function isInMenuHoverTriangle\([^]*?^  }/m)[0];
  const context = vm.createContext({});
  vm.runInContext(shape, context);

  const towardMenu = { originX: 550, originY: 40, left: 390, right: 790, edgeY: 54 };
  assert.equal(context.isInMenuHoverTriangle(490, 47, towardMenu), true);
  assert.equal(context.isInMenuHoverTriangle(420, 42, towardMenu), false);
  assert.equal(context.isInMenuHoverTriangle(550, 32, towardMenu), false);

  const towardTrigger = { originX: 470, originY: 48, left: 525, right: 585, edgeY: 32 };
  assert.equal(context.isInMenuHoverTriangle(510, 40, towardTrigger), true);
  assert.equal(context.isInMenuHoverTriangle(600, 42, towardTrigger), false);
});
