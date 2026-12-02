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

function match(changes = {}) {
  return {
    match_id: 'winter-1', season_label: 'Winter 2026', match_at: '2026-11-06T17:00:00Z',
    task_type: 'enter', my_team: 2, display_label: 'Partie 1',
    match_players: [
      { player_id: 'a', team: 1 }, { player_id: 'b', team: 1 },
      { player_id: 'me', team: 2 }, { player_id: 'partner', team: 2 }
    ], ...changes
  };
}

function data(changes = {}) {
  return {
    ready: true, session: { user: { id: 'account' } },
    profile: { id: 'account', player_id: 'me', app_role: 'player' },
    resultTasks: [match()], trainingTasks: [], courtBookings: [],
    getMatchLabel: task => task.display_label,
    getPlayerName: (id, guests = {}) => guests[id] || ({ me: 'Ich', a: 'Anna', b: 'Ben', partner: 'Paula' })[id] || id,
    ...changes
  };
}

test('only the signed-in linked player sees their own appointments, including for admins', () => {
  const { getEntries } = setup();
  assert.equal(getEntries(data(), now).length, 1);
  for (const changes of [
    { session: null }, { ready: false },
    { profile: { id: 'other-account', player_id: 'me', app_role: 'player' } },
    { profile: { id: 'account', app_role: 'admin' } },
    { profile: { id: 'account', player_id: 'me', app_role: 'tipper' } },
    { profile: { id: 'account', player_id: 'someone-else', app_role: 'admin' } }
  ]) assert.equal(getEntries(data(changes), now).length, 0);
});

test('Berlin calendar day is used across midnight and daylight saving time', () => {
  const { getEntries } = setup();
  const appointments = data({ resultTasks: [
    match({ match_id: 'today', match_at: '2026-11-05T23:30:00Z' }),
    match({ match_id: 'tomorrow', match_at: '2026-11-06T23:30:00Z' })
  ] });
  assert.deepEqual(Array.from(getEntries(appointments, now), entry => entry.id), ['today']);
  const summer = getEntries(data({ resultTasks: [match({ match_at: '2026-07-01T22:30:00Z' })] }), new Date('2026-07-02T08:00:00Z'));
  assert.equal(summer[0].time, '00:30');
});

test('untimed, other-day, completed and already proposed matches are omitted', () => {
  const { getEntries } = setup();
  for (const changes of [
    { match_at: null }, { match_at: 'invalid' }, { match_at: '2026-11-07T17:00:00Z' },
    { task_type: 'completed' }, { task_type: 'waiting' }, { task_type: 'review' }
  ]) assert.equal(getEntries(data({ resultTasks: [match(changes)] }), now).length, 0);
});

test('partner and opponents follow the actual team, and the court must match the official start', () => {
  const { getEntries } = setup();
  const appointment = data({ courtBookings: [{ match_id: 'winter-1', starts_at: '2026-11-06T18:00:00+01:00', court_name: 'Indoor 2' }] });
  const [entry] = getEntries(appointment, now);
  assert.equal(entry.partner, 'Paula');
  assert.deepEqual(Array.from(entry.opponents), ['Anna', 'Ben']);
  assert.equal(entry.court, 'Indoor 2');
  appointment.courtBookings[0].starts_at = '2026-11-06T18:00:00Z';
  assert.equal(getEntries(appointment, now)[0].court, '');
});

test('own scheduled training with guests joins matches from multiple seasons in time order', () => {
  const { getEntries } = setup();
  const appointments = data({
    resultTasks: [match(), match({ match_id: 'cup-1', season_label: 'Cup 2027', match_at: '2026-11-06T12:00:00Z' })],
    trainingTasks: [
      { session_id: 1, status: 'scheduled', played_on: '2026-11-06', display_time: '16:30:00', player_ids: ['me', 'a', 'b', 'guest:4'], guest_names: { 'guest:4': 'Alex' } },
      { session_id: 2, status: 'pending', played_on: '2026-11-06', display_time: '11:00:00', player_ids: ['me'] },
      { session_id: 3, status: 'scheduled', played_on: '2026-11-06', display_time: '11:00:00', player_ids: ['other'] }
    ]
  });
  const entries = getEntries(appointments, now);
  assert.deepEqual(Array.from(entries, entry => entry.id), ['cup-1', 1, 'winter-1']);
  assert.deepEqual(Array.from(entries[1].participants), ['Anna', 'Ben', 'Alex']);
});

test('render clears personal content immediately on logout and updates after a day change', () => {
  const app = setup();
  app.render(data(), now);
  assert.equal(app.target.hidden, false);
  assert.match(app.target.innerHTML, /Heute ist Spieltag/);
  assert.match(app.target.innerHTML, /18:00/);
  assert.match(app.target.innerHTML, /Du &amp; Paula/);
  assert.match(app.target.innerHTML, /Platz noch offen/);
  app.render(data(), new Date('2026-11-07T00:00:00Z'));
  assert.equal(app.target.hidden, true);
  app.render(data(), now);
  app.render(data({ session: null }), now);
  assert.equal(app.target.hidden, true);
  assert.equal(app.target.innerHTML, '');
  assert.ok(app.timers.length);
});

test('names, match labels and court names are escaped before rendering', () => {
  const app = setup();
  app.render(data({ getPlayerName: () => '<img src=x onerror=alert(1)>', getMatchLabel: () => '<script>bad</script>' }), now);
  assert.doesNotMatch(app.target.innerHTML, /<img|<script>/);
  assert.match(app.target.innerHTML, /&lt;img/);
});

test('Hallencodes erscheinen am Spieltag nur für passende aktive H1–H4-Buchungen', () => {
  const app = setup();
  const booking = { booking_id: 1, match_id: 'winter-1', starts_at: '2026-11-06T17:00:00Z', ends_at: '2026-11-06T18:00:00Z', court_name: 'CUPRA Indoor H1' };
  app.render(data({ courtBookings: [booking] }), now);
  assert.match(app.target.innerHTML, /data-hall-code-surface="home"/);
  app.render(data({ courtBookings: [{ ...booking, court_name: 'Court 1' }] }), now);
  assert.doesNotMatch(app.target.innerHTML, /data-hall-code-match/);
  app.render(data({ courtBookings: [booking], resultTasks: [match({ task_type: 'waiting' })] }), now);
  assert.doesNotMatch(app.target.innerHTML, /data-hall-code-match/);
});

test('Trainings mit passender Hallenbuchung zeigen Platz und Trainingscode', () => {
  const app = setup();
  const training = { session_id: 5, status: 'scheduled', played_on: '2026-11-06', display_time: '16:30:00', player_ids: ['me', 'a', 'b', 'partner'] };
  const booking = { booking_id: 2, training_session_id: 5, starts_at: '2026-11-06T15:30:00Z', ends_at: '2026-11-06T16:30:00Z', court_name: 'CUPRA Indoor H3' };
  app.render(data({ resultTasks: [], trainingTasks: [training], courtBookings: [booking] }), now);
  assert.match(app.target.innerHTML, /data-hall-code-training="5"/);
  assert.equal(app.showsAppointment('training', '5'), true);
  assert.equal(app.showsAppointment('match', '5'), false);
  assert.match(app.target.innerHTML, /Lucky Star Padel<span class="home-matchday-location-separator"> · <\/span><span class="home-matchday-court">CUPRA Indoor H3<\/span>/);
  app.render(data({ resultTasks: [], trainingTasks: [{ ...training, display_time: '17:00:00' }], courtBookings: [booking] }), now);
  assert.doesNotMatch(app.target.innerHTML, /data-hall-code-training/);
  assert.match(app.target.innerHTML, /Ort wie vereinbart/);
});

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

test('the poster waits for the account session and switches with sign-in and logout', () => {
  const app = setup();
  app.setPublicSeason(publicSeason([publicMatch({ courtCode: 'H1' })]));
  assert.equal(app.posters.hidden, true);
  app.setSession(data().session);
  app.listeners['padel:account-initialized']();
  app.render(data());
  assert.equal(app.posters.hidden, true);
  assert.equal(app.target.hidden, false);

  app.render(data({ session: null }));
  assert.equal(app.posters.hidden, false);
  assert.equal(app.target.hidden, true);
  assert.match(app.posterList.innerHTML, /Anna[\s\S]*Ben[\s\S]*>VS<[\s\S]*Ich[\s\S]*Paula &amp; Co\./);
  assert.match(app.posterList.innerHTML, /src="portrait.webp"/);
  assert.match(app.posterList.innerHTML, /👩/);
  assert.match(app.posterList.innerHTML, /18:00 Uhr/);
  assert.match(app.posterList.innerHTML, /Indoor H1/);
  assert.match(app.posterList.innerHTML, /Partie ansehen/);
  assert.doesNotMatch(app.posterList.innerHTML, /hall-code|Zu meiner Partie/);

  app.render(data({ profile: null, ready: false }));
  assert.equal(app.posters.hidden, true);
  assert.equal(app.posterList.innerHTML, '');
});

test('three same-day posters keep their courts and only the player’s own matches can request a code', () => {
  const app = setup();
  const first = publicMatch({ id: 'winter-1', displayLabel: 'Erste', courtCode: 'H1' });
  const second = publicMatch({ id: 'winter-2', displayLabel: 'Zweite', courtCode: 'H4', matchAt: '2026-11-06T18:00:00Z' });
  const third = publicMatch({ id: 'winter-3', displayLabel: 'Dritte', courtCode: 'C10', matchAt: '2026-11-06T19:00:00Z' });
  app.setPublicSeason(publicSeason([third, second, first]));
  app.listeners['padel:account-initialized']();
  assert.match(app.posterList.innerHTML, /Erste[\s\S]*Indoor H1[\s\S]*Zweite[\s\S]*Indoor H4[\s\S]*Dritte[\s\S]*Outdoor C10/);
  assert.doesNotMatch(app.posterList.innerHTML, /data-hall-code/);

  const appointments = data({
    resultTasks: [match(), match({ match_id: second.id, match_at: second.matchAt }), match({ match_id: 'cup-1' })],
    courtBookings: [
      { booking_id: 1, match_id: first.id, starts_at: first.matchAt, ends_at: second.matchAt, court_name: 'CUPRA Indoor H1' },
      { booking_id: 4, match_id: second.id, starts_at: second.matchAt, ends_at: third.matchAt, court_name: 'CUPRA Indoor H4' }
    ]
  });
  app.render(appointments, now);
  assert.match(app.posterList.innerHTML, /CUPRA Indoor H1[\s\S]*data-hall-code-match="winter-1" data-hall-code-booking="1"/);
  assert.match(app.posterList.innerHTML, /CUPRA Indoor H4[\s\S]*data-hall-code-match="winter-2" data-hall-code-booking="4"/);
  assert.match(app.posterList.innerHTML, /Zu meiner Partie/);
  assert.doesNotMatch(app.posterList.innerHTML, /Dritte|Outdoor C10/);
  assert.equal(app.target.hidden, false);
  assert.equal([...app.target.innerHTML.matchAll(/class="home-matchday-entry/g)].length, 1);
  assert.equal(app.showsAppointment('match', first.id), true);
  assert.equal(app.showsAppointment('match', third.id), false);
  assert.equal(app.showsAppointment('match', 'cup-1'), true);

  app.render({ ...appointments, resultTasks: [match({ task_type: 'waiting' })] }, now);
  assert.equal(app.posters.hidden, true);
  assert.equal(app.posterList.innerHTML, '');
  app.render(data({ session: null }), now);
  assert.match(app.posterList.innerHTML, /Outdoor C10/);
  assert.doesNotMatch(app.posterList.innerHTML, /data-hall-code|CUPRA/);
  assert.equal(app.showsAppointment('match', third.id), true);
  assert.equal(app.showsAppointment('match', 'cup-1'), false);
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
  app.listeners['padel:account-initialized']();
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
  app.listeners['padel:account-initialized']();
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

test('the private appointment carries its hall code after the poster expires', () => {
  const app = setup();
  const booking = { booking_id: 1, match_id: 'winter-1', starts_at: '2026-11-06T17:00:00Z', ends_at: '2026-11-06T18:00:00Z', court_name: 'CUPRA Indoor H1' };
  app.setPublicSeason(publicSeason([publicMatch({ id: 'winter-1', courtCode: 'H1' })]));
  app.render(data({ courtBookings: [booking] }), new Date('2026-11-06T17:44:59Z'));
  assert.match(app.posterList.innerHTML, /data-hall-code-surface="home-poster" data-hall-code-match="winter-1"/);
  assert.equal(app.target.hidden, true);

  app.setTime(new Date('2026-11-06T17:45:00Z'));
  app.timers.at(-1)();
  assert.equal(app.posters.hidden, true);
  assert.equal(app.target.hidden, false);
  assert.match(app.target.innerHTML, /data-hall-code-surface="home" data-hall-code-match="winter-1"/);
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
      PadelHomeMatchday: { showsAppointment: (kind, id) => kind === 'match' ? id === 'poster' : id === 2 }
    },
    isCancelledMatch: match => Boolean(match.cancelledAt),
    isCompletedSeasonMatch: match => match.sieger !== null,
    renderHomeTrainingCard: training => `training ${training.sessionId};`,
    renderHomeMatchCard: match => `match ${match.id};`
  };
  const functions = ['getBerlinDateTimeParts', 'formatMatchTime', 'getHomeFeedTimestamp', 'getHomeTrainingTimestamp', 'renderHomeNextMatches', 'refreshHomeNextMatches'];
  const code = functions.map(name => appSource.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}`, 'm'))[0]).join('\n');
  vm.runInNewContext(`let homeNextMatchesTimer;\n${code}\nrenderHomeNextMatches();`, context);
  assert.equal(next.innerHTML, 'training 3;match future;');
  assert.equal(delay, 600_000);

  time += delay;
  refresh();
  assert.equal(next.innerHTML, 'match future;');
  time += delay;
  refresh();
  assert.match(next.innerHTML, /Keine weiteren Partien terminiert/);
});
