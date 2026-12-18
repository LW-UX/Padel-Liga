const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const appSource = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('PadelPost is rendered on the league home and in the league archive', () => {
  const home = htmlSource.match(/<section id="start"[\s\S]*?(?=<!-- RANGLISTE -->)/)?.[0] || '';
  const [left, right] = home.split('<div class="home-side">');
  assert.match(left, /<div class="home-main">[\s\S]*id="home-articles"/);
  assert.doesNotMatch(left, /id="home-(ranking|next-matches|recent-matches)"/);
  assert.match(right, /id="home-ranking"[\s\S]*id="home-next-matches"[\s\S]*id="home-recent-matches"/);
  assert.match(appSource, /const article = getCurrentArticle\(PADEL_DATA\.articles\);[\s\S]*?renderArticleCard\(article, \{\s*bodyId: 'home-article-body'/);
  assert.match(appSource, /articles\.map\(renderInfoArticle\)/);
});

test('league home shows the active issue, then keeps it until another issue is published', () => {
  const getCurrentArticle = vm.runInNewContext(`(${appSource.match(
    /^function getCurrentArticle\([^]*?^\}/m
  )[0]})`);
  const editorial = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'data', 'data-2026-winter.js'), 'utf8'), editorial);
  const articles = editorial.window.PADEL_SEASON.articles;
  assert.equal(getCurrentArticle(articles, '2026-12-02').title, 'Prognosen sind auch nur Zahlen');
  assert.equal(getCurrentArticle(articles, '2026-12-14').title, 'Prognosen sind auch nur Zahlen');
  assert.equal(getCurrentArticle(articles, '2026-11-01'), null);
});

test('home announcement stays on the league home page above the league widgets', () => {
  assert.match(appSource, /homeAnnouncement: editorialSeason\.homeAnnouncement \|\| null/);
  assert.match(appSource, /getElementById\('home-announcement'\)/);
  assert.match(htmlSource, /id="home-announcement"[\s\S]*home-notice[\s\S]*id="home-ranking"/);
});

test('home announcement expires exactly at the configured Berlin start time', () => {
  const helperSource = appSource.match(
    /function getVisibleHomeAnnouncement\(announcement, now = new Date\(\)\) \{[\s\S]*?\n\}/
  )?.[0] || '';
  const getVisibleHomeAnnouncement = Function(
    `"use strict"; ${helperSource}; return getVisibleHomeAnnouncement;`
  )();
  const announcement = { expiresAt: '2026-10-08T18:00:00+02:00' };

  assert.equal(
    getVisibleHomeAnnouncement(announcement, new Date('2026-10-08T15:59:59Z')),
    announcement
  );
  assert.equal(
    getVisibleHomeAnnouncement(announcement, new Date('2026-10-08T16:00:00Z')),
    null
  );
  assert.match(appSource, /window\.setTimeout\([\s\S]*?renderHomeAnnouncement/);
});
