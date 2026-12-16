const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fixture = require('./fixtures/match-statistics.cjs');

const root = path.join(__dirname, '..');
const tipPage = fs.readFileSync(path.join(root, 'js', 'tipp-page.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');

test('closing an embedded detail removes its full-screen frame', () => {
  assert.match(tipPage, /const returnFocus = ligaDetailFrame\.returnFocus;[\s\S]*frame\.remove\(\);[\s\S]*ligaDetailFrame\.element = null;[\s\S]*ligaDetailFrame\.ready = false;/);
  assert.match(app, /if \(isDetailEmbed\) postToDetailEmbedParent\(\{ type: 'padel:detail-closed' \}\);[\s\S]*PadelMatchStatistics\.close\(\);/);
  assert.match(app, /dialog\.addEventListener\('close', reportDetailEmbedState\);/);
});

test('file URLs exchange detail messages through their opaque origin', () => {
  assert.match(tipPage, /window\.location\.protocol === 'file:' \? '\*' : window\.location\.origin/);
  assert.match(tipPage, /window\.location\.protocol === 'file:'[\s\S]*event\.origin === 'null'/);
  assert.match(app, /const targetOrigin = window\.location\.protocol === 'file:' \? '\*' : window\.location\.origin;/);
  assert.match(app, /const validOrigin = window\.location\.protocol === 'file:'[\s\S]*event\.origin === 'null'/);
});

test('an embedded profile replaces the match and synchronizes panel or full-screen presentation', () => {
  assert.match(tipPage, /activeView: null/);
  assert.match(tipPage, /type === 'padel:detail-active-view'[\s\S]*?activeView = event\.data\.view === 'profile'/);
  assert.match(tipPage, /type === 'padel:detail-presentation'[\s\S]*?event\.data\.view[\s\S]*?applyLigaDetailFramePresentation/);
  assert.match(tipPage, /activeView === 'profile'[\s\S]*?Spielerprofil als Seitenpanel geöffnet/);
  assert.match(app, /window\.PadelMatchStatistics\?\.syncProfilePresentation\?\.\(presentation/);
});

test('opening and resizing a tip match keeps one iframe and follows the saved presentation', {
  skip: !process.env.PADEL_PLAYWRIGHT_MODULE,
  timeout: 30000
}, async () => {
  const { chromium } = await import(pathToFileURL(process.env.PADEL_PLAYWRIGHT_MODULE).href);
  const browser = await chromium.launch({
    executablePath: process.env.PADEL_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const detail = fixture('analysis');
    const { matchId, result, sets, winner, matchAt } = detail;
    const participants = detail.players.map(player => ({ playerId: player.playerId, startElo: player.elo.before, eloHistory: [] }));
    const season = {
      id: '2026', participants, startDate: '2026-07-01',
      matches: [{
        id: matchId, type: 'season', stage: 'league', seasonId: '2026', matchday: 1, matchAt, result, sets, winner,
        team1: { playerIds: participants.slice(0, 2).map(player => player.playerId) },
        team2: { playerIds: participants.slice(2).map(player => player.playerId) }
      }]
    };
    const databaseMatch = { id: matchId, actual_sets: sets, result_details: result, match_at: matchAt };
    await page.route('**/*', async route => {
      const { hostname, pathname } = new URL(route.request().url());
      if (hostname !== '127.0.0.1') return route.fulfill({ status: 204 });
      if (pathname === '/js/account.js') return route.fulfill({
        contentType: 'text/javascript',
        body: 'window.PadelKonto = { init: async () => {}, getClient: () => window.PADEL_SUPABASE_CLIENT, getSession: () => null };'
      });
      const file = path.join(root, pathname.endsWith('/') ? `${pathname}index.html` : pathname);
      if (!fs.existsSync(file)) return route.fulfill({ status: 404 });
      return route.fulfill({ path: file });
    });
    await page.addInitScript(({ detail, season, databaseMatch }) => {
      window.reportedPresentations = [];
      window.addEventListener('message', event => {
        if (event.data?.type === 'padel:detail-presentation') window.reportedPresentations.push(event.data.presentation);
      });
      const responses = { get_public_season: season, get_public_match_detail: detail, get_public_match_forecast: null };
      window.PADEL_SUPABASE_CLIENT = {
        rpc: async name => ({ data: Object.hasOwn(responses, name) ? responses[name] : [] }),
        from: () => ({ select: () => ({
          in: async () => ({ data: [databaseMatch] }),
          not: async () => ({ data: [] })
        }) })
      };
    }, { detail, season, databaseMatch });

    await page.goto('http://127.0.0.1/tipp/?saison=2026&bereich=tippen');
    const link = page.locator('#prediction-matches [data-match-statistics]').first();
    const frame = page.locator('.liga-detail-frame');
    const view = frame.contentFrame();
    const dialog = view.locator('#detail-view-dialog[open]');
    const close = dialog.locator('[data-detail-view-back]');
    const toggle = dialog.locator('[data-match-statistics-presentation-toggle]');
    const expectPresentation = async presentation => {
      await page.locator(`iframe[data-presentation="${presentation}"]:not(.is-loading)`).waitFor();
      await view.locator(`#detail-view-dialog[data-presentation="${presentation}"][open]`).waitFor();
      await dialog.locator('.match-detail-player').first().waitFor();
    };

    await link.click();
    await expectPresentation('panel');
    assert.equal(await page.evaluate(() => window.reportedPresentations[0]), 'panel');
    assert.ok((await frame.boundingBox()).x > 420);
    await dialog.evaluate(dialog => { dialog.dataset.testState = 'preserved'; });
    await page.setViewportSize({ width: 1099, height: 900 });
    await expectPresentation('modal');
    assert.equal((await frame.boundingBox()).x, 0);
    assert.equal(await dialog.getAttribute('data-test-state'), 'preserved');
    await page.setViewportSize({ width: 1100, height: 900 });
    await expectPresentation('panel');
    assert.equal(await dialog.getAttribute('data-test-state'), 'preserved');
    await close.click();
    await frame.waitFor({ state: 'detached' });

    await page.setViewportSize({ width: 1099, height: 900 });
    await link.click();
    await expectPresentation('modal');
    await page.setViewportSize({ width: 1100, height: 900 });
    await expectPresentation('panel');
    await toggle.click();
    await expectPresentation('modal');
    await close.click();
    await frame.waitFor({ state: 'detached' });

    await link.click();
    await expectPresentation('modal');
    await toggle.click();
    await expectPresentation('panel');
  } finally {
    await browser.close();
  }
});
