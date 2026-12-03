const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'js/home-matchday.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
const now = new Date('2026-11-06T10:00:00Z');

function setup() {
  const target = { hidden: true, innerHTML: '' };
  const posterList = { innerHTML: '' };
  const posters = { hidden: true, querySelector: () => posterList };
  const timers = [];
  const timerDelays = [];
  const listeners = {};
  let time = now;
  let session = null;
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [time])); }
  }
  const window = {
    clearTimeout() {},
    setTimeout(callback, delay) { timers.push(callback); timerDelays.push(delay); return timers.length; },
    addEventListener: (name, callback) => { listeners[name] = callback; },
    dispatchEvent: event => { listeners[event.type]?.(event); },
    PadelKonto: { getSession: () => session },
    PadelMatchCourt: require('../js/match-court.js'),
    PadelPlayerImages: {
      attributes: id => id === 'me' ? 'src="portrait.webp"' : 'hidden',
      fallbackAttribute: id => id === 'me' ? ' hidden' : ''
    }
  };
  const document = {
    getElementById: id => ({ 'home-matchday': target, 'home-match-posters': posters })[id],
    addEventListener: (name, callback) => { listeners[name] = callback; }
  };
  vm.runInNewContext(source, { window, document, Intl, Date: Clock, Event });
  return {
    ...window.PadelHomeMatchday, target, posters, posterList, timers, timerDelays, listeners, document,
    setTime: value => { time = value; }, setSession: value => { session = value; }
  };
}

function publicMatch(changes = {}) {
  return {
    id: 'public-1', type: 'season', displayLabel: 'Partie 1', matchAt: '2026-11-06T17:00:00Z', sieger: null,
    team1: { playerIds: ['a', 'b'] }, team2: { playerIds: ['me', 'partner'] }, ...changes
  };
}

function publicSeason(matches) {
  return {
    matches,
    players: [
      { id: 'a', name: 'Anna', profileEmoji: '👩' }, { id: 'b', name: 'Ben' },
      { id: 'me', name: 'Ich' }, { id: 'partner', name: 'Paula & Co.' }
    ],
    getMatchLabel: item => item.displayLabel,
    renderAction: () => '<button>Partie ansehen</button>'
  };
}

test('all visitors see both teams, and signed-in accounts can request only indoor codes', () => {
  const app = setup();
  app.setPublicSeason(publicSeason([
    publicMatch({ id: 'm1', displayLabel: 'Erste', courtCode: 'H1' }),
    publicMatch({ id: 'm2', displayLabel: 'Zweite', courtCode: 'H2', matchAt: '2026-11-06T18:00:00Z' }),
    publicMatch({ id: 'm3', displayLabel: 'Dritte', courtCode: 'C10', matchAt: '2026-11-06T19:00:00Z' })
  ]));
  assert.equal(app.posters.hidden, false);
  assert.match(app.posterList.innerHTML, /Erste[\s\S]*Indoor H1[\s\S]*Zweite[\s\S]*Indoor H2[\s\S]*Dritte[\s\S]*Outdoor C10/);
  assert.match(app.posterList.innerHTML, /Anna[\s\S]*Ben[\s\S]*>VS<[\s\S]*Ich[\s\S]*Paula &amp; Co\./);
  assert.doesNotMatch(app.posterList.innerHTML, /data-hall-code-match/);
  assert.equal((app.posterList.innerHTML.match(/Code: <button[^>]+data-auth-open>Login<\/button>/g) || []).length, 2);
  assert.doesNotMatch(app.posterList.innerHTML.split('Outdoor C10')[1], /data-auth-open/);
  for (const profile of [{ id: 'account', player_id: 'me' }, { id: 'account', app_role: 'tipper' }]) {
    app.render({ session: { user: { id: 'account' } }, profile });
    assert.match(app.posterList.innerHTML, /data-hall-code-match="m1"[\s\S]*data-hall-code-match="m2"/);
    assert.doesNotMatch(app.posterList.innerHTML, /data-hall-code-match="m3"|data-auth-open/);
    assert.match(app.posterList.innerHTML, /Dritte/);
    assert.equal(app.posterList.innerHTML.includes('Zu meiner Partie'), profile.player_id === 'me');
    assert.equal(app.showsMatch('m3'), true);
  }
  app.render({ session: null });
  assert.doesNotMatch(app.posterList.innerHTML, /data-hall-code-match|Zu meiner Partie/);
  assert.match(app.posterList.innerHTML, /Code: <button[^>]+data-auth-open>Login<\/button>/);
  assert.match(app.posterList.innerHTML, /Dritte/);
});

test('the poster uses the Berlin date and includes only open, scheduled official matches, in start order', () => {
  const app = setup();
  app.setTime(new Date('2026-11-06T00:00:00Z'));
  const matchAt = '2026-11-06T23:30:00Z';
  app.setPublicSeason(publicSeason([
    publicMatch({ displayLabel: 'Abends' }),
    publicMatch({ displayLabel: 'Morgens', matchAt: '2026-11-05T23:30:00Z' }),
    publicMatch({ displayLabel: 'Folgetag', matchAt }),
    publicMatch({ displayLabel: 'Gespielt', sieger: 1 }),
    publicMatch({ displayLabel: 'Abgesagt', cancelledAt: '2026-11-05' }),
    publicMatch({ displayLabel: 'Unbesetzt', team2: { playerIds: [] } }),
    publicMatch({ displayLabel: 'Training', type: 'training' }),
    publicMatch({ displayLabel: 'Ohne Termin', matchAt: null }),
    publicMatch({ displayLabel: 'Ungültiger Termin', matchAt: 'invalid' })
  ]));
  assert.equal(app.posters.hidden, false);
  assert.deepEqual([...app.posterList.innerHTML.matchAll(/<article[^>]+aria-label="([^"]+)"/g)].map(([, label]) => label), ['Morgens', 'Abends']);

  app.setTime(new Date(matchAt));
  app.timers.at(-1)();
  assert.match(app.posterList.innerHTML, /Folgetag/);
  assert.doesNotMatch(app.posterList.innerHTML, /Morgens|Abends/);
  app.setTime(new Date('2026-11-08T10:00:00Z'));
  app.listeners.visibilitychange();
  assert.equal(app.posters.hidden, true);
  assert.equal(app.posterList.innerHTML, '');
});

test('each guest poster expires 45 minutes after its own start without reloading the page', () => {
  const app = setup();
  app.setTime(new Date('2026-11-06T17:45:19.999Z'));
  app.setPublicSeason(publicSeason([
    publicMatch({ id: 'public-1', displayLabel: 'Erste', matchAt: '2026-11-06T17:00:20Z' }),
    publicMatch({ id: 'public-2', displayLabel: 'Zweite', matchAt: '2026-11-06T18:00:00Z' })
  ]));
  assert.match(app.posterList.innerHTML, /Erste[\s\S]*Zweite/);
  assert.equal(app.timerDelays.at(-1), 1);

  app.setTime(new Date('2026-11-06T17:45:20Z'));
  app.timers.at(-1)();
  assert.doesNotMatch(app.posterList.innerHTML, /Erste/);
  assert.match(app.posterList.innerHTML, /Zweite/);
  assert.equal(app.posters.hidden, false);

  app.setTime(new Date('2026-11-06T18:45:00Z'));
  app.timers.at(-1)();
  assert.equal(app.posters.hidden, true);
});

test('the poster removes its code at expiry even for an authenticated viewer', () => {
  const app = setup();
  app.setPublicSeason(publicSeason([publicMatch({ id: 'm1', courtCode: 'H1' })]));
  app.render({ session: { user: { id: 'account' } } }, new Date('2026-11-06T17:44:59Z'));
  assert.match(app.posterList.innerHTML, /data-hall-code-match="m1"/);
  app.setTime(new Date('2026-11-06T17:45:00Z'));
  app.timers.at(-1)();
  assert.equal(app.posters.hidden, true);
  assert.equal(app.posterList.innerHTML, '');
  assert.equal(app.showsMatch('m1'), false);
});

test('upcoming home matches mix future Berlin appointments, omit those already shown and refresh at kickoff', () => {
  const next = { innerHTML: '' };
  let time = Date.parse('2026-07-02T15:00:00Z');
  let refresh;
  let delay;
  class Clock extends Date {
    static now() { return time; }
  }
  const context = {
    Date: Clock, Intl,
    PADEL_DATA: { matches: [
      { id: 'ongoing', matchAt: '2026-07-02T15:00:00Z', sieger: null },
      { id: 'poster', matchAt: '2026-07-02T15:01:00Z', sieger: null },
      { id: 'future', matchAt: '2026-07-02T15:15:00Z', sieger: null },
      { id: 'cancelled', matchAt: '2026-07-02T15:15:00Z', sieger: null, cancelledAt: '2026-07-01' },
      { id: 'untimed', matchAt: null, sieger: null }
    ] },
    publicTrainingFeed: { upcoming: [
      { sessionId: 1, playedOn: '2026-07-02', displayTime: '16:59' },
      { sessionId: 2, playedOn: '2026-07-02', displayTime: '17:03' },
      { sessionId: 3, playedOn: '2026-07-02', displayTime: '17:10' }
    ] },
    renderedSections: new Set(['start']),
    document: { getElementById: () => next },
    window: {
      clearTimeout() {},
      setTimeout(callback, timeout) { refresh = callback; delay = timeout; },
      PadelHomeMatchday: { showsMatch: id => id === 'poster' }
    },
    isCancelledMatch: match => Boolean(match.cancelledAt),
    isCompletedSeasonMatch: match => match.sieger !== null,
    renderHomeTrainingCard: training => `training ${training.sessionId};`,
    renderHomeMatchCard: match => `match ${match.id};`
  };
  const functions = ['getBerlinDateTimeParts', 'formatMatchTime', 'getHomeFeedTimestamp', 'getHomeTrainingTimestamp', 'renderHomeNextMatches', 'refreshHomeNextMatches'];
  const code = functions.map(name => appSource.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}`, 'm'))[0]).join('\n');
  vm.runInNewContext(`let homeNextMatchesTimer;\n${code}\nrenderHomeNextMatches();`, context);
  assert.equal(next.innerHTML, 'training 2;training 3;match future;');
  assert.equal(delay, 180_000);
  time += delay;
  refresh();
  assert.equal(next.innerHTML, 'training 3;match future;');

  time += delay;
  refresh();
  assert.equal(next.innerHTML, 'match future;');
  time += delay;
  refresh();
  assert.match(next.innerHTML, /Keine weiteren Partien terminiert/);
});
