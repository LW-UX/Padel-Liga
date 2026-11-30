const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const appSource = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('PadelPost articles are rendered in the league archive', () => {
  const home = htmlSource.match(/<section id="start"[\s\S]*?(?=<!-- RANGLISTE -->)/)?.[0] || '';
  assert.match(home, /id="home-ranking"/);
  assert.doesNotMatch(home, /home-articles|widget-articles|skeleton-article/);
  assert.match(appSource, /articles\.map\(renderInfoArticle\)/);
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
