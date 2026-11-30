const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const invitation = fs.readFileSync(path.join(root, 'js', 'tipp-invitation.js'), 'utf8');
const accountStyle = fs.readFileSync(path.join(root, 'account.css'), 'utf8');

function runInvitation({ enabled = true, search = '', pathname = '/', seen = false, embedded = false } = {}) {
  const storage = new Map(seen ? [['padel-liga:tipp-invitation-seen', 'winter-2026']] : []);
  const listeners = new Map();
  const dialog = {
    open: false,
    showCount: 0,
    listeners: new Map(),
    tippLink: { dataset: {}, addEventListener(type, listener) { this.listener = listener; } },
    querySelector() { return this.tippLink; },
    addEventListener(type, listener) { this.listeners.set(type, listener); },
    showModal() {
      this.open = true;
      this.showCount += 1;
    },
    close() {
      this.open = false;
    }
  };
  const window = {
    location: { search, pathname, assign(href) { this.assignedHref = href; } },
    localStorage: {
      getItem: key => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value)
    },
    addEventListener: (type, listener) => listeners.set(type, listener)
  };
  const document = {
    documentElement: { classList: { contains: name => embedded && name === 'is-detail-embed' } },
    getElementById: id => id === 'tipp-invitation-dialog' ? dialog : null
  };

  vm.runInNewContext(invitation, { document, URLSearchParams, window });
  const fire = () => listeners.get('padel:season-ready')({
    detail: { predictionsEnabled: enabled, tippHref: 'http://localhost/tipp/?saison=2026-winter' }
  });
  return { dialog, fire, storage };
}

test('the first-visit prompt offers both requested actions and an accessible close control', () => {
  assert.match(html, /id="tipp-invitation-dialog"[^>]*aria-labelledby="tipp-invitation-title"[^>]*aria-describedby="tipp-invitation-copy"/);
  assert.match(html, /data-tipp-invitation-close[^>]*aria-label="Tipp-Hinweis schließen"/);
  assert.match(html, /data-tipp-invitation-close>Nicht jetzt</);
  assert.match(html, /data-tipp-invitation-link>Jetzt tippen</);
  assert.match(html, /id="tipp-invitation-title">Schon getippt\?</);
  assert.match(html, /<p class="dialog-copy" id="tipp-invitation-copy">/);
  assert.match(html, /class="tipp-invitation-icon"[\s\S]*?<svg/);
  assert.match(html, /<div class="player-email-actions">[\s\S]*class="secondary-button"[\s\S]*class="primary-button"/);
  assert.doesNotMatch(html, /tipp-invitation\.css|class="[^"]*tipp-invitation-(?:actions|link)/);
  assert.match(accountStyle, /\.tipp-invitation-card \{[\s\S]*?align-items: center;[\s\S]*?text-align: center;/);
  assert.match(accountStyle, /#tipp-invitation-dialog \.dialog-copy \{[\s\S]*?font-size: var\(--text-base\);/);
  assert.doesNotMatch(accountStyle, /\.tipp-invitation-(?:actions|link)|\.tipp-invitation[^}]*\.primary-button|\.tipp-invitation[^}]*\.secondary-button/);
});

test('the prompt persists only after interaction and respects eligibility', () => {
  assert.match(app, /new CustomEvent\('padel:season-ready'/);
  const firstVisit = runInvitation();
  firstVisit.fire();
  firstVisit.fire();
  assert.equal(firstVisit.dialog.showCount, 1);
  assert.equal(firstVisit.storage.has('padel-liga:tipp-invitation-seen'), false);

  firstVisit.dialog.listeners.get('cancel')();
  assert.equal(firstVisit.storage.get('padel-liga:tipp-invitation-seen'), 'winter-2026');

  const tippVisit = runInvitation();
  tippVisit.fire();
  tippVisit.dialog.tippLink.listener();
  assert.equal(tippVisit.storage.get('padel-liga:tipp-invitation-seen'), 'winter-2026');
  assert.equal(tippVisit.dialog.tippLink.dataset.href, 'http://localhost/tipp/?saison=2026-winter');

  for (const options of [
    { seen: true },
    { enabled: false },
    { embedded: true },
    { search: '?partie=season-2026-partie-1' },
    { pathname: '/Padel-Liga/wi26/partie/1/' },
    { pathname: '/Padel-Liga/so26/live/' }
  ]) {
    const { fire, dialog } = runInvitation(options);
    fire();
    assert.equal(dialog.showCount, 0, JSON.stringify(options));
  }
});
