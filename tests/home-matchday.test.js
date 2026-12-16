const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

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

function publicSeason(matches, trainings = []) {
  return {
    matches,
    trainings,
    getTrainingTimestamp: training => Date.parse(training.trainingAt),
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

test('official match posters use the Berlin date and include only open, scheduled matches, in start order', () => {
  const app = setup();
  let dateChanges = 0;
  app.listeners['padel:home-matchday-date-changed'] = () => { dateChanges++; };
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
  assert.equal(dateChanges, 1);
  assert.match(app.posterList.innerHTML, /Folgetag/);
  assert.doesNotMatch(app.posterList.innerHTML, /Morgens|Abends/);
  app.setTime(new Date('2026-11-08T10:00:00Z'));
  app.listeners.visibilitychange();
  assert.equal(app.posters.hidden, true);
  assert.equal(app.posterList.innerHTML, '');
});

test('each guest poster expires 75 minutes after its own start without reloading the page', () => {
  const app = setup();
  app.setTime(new Date('2026-11-06T18:15:19.999Z'));
  app.setPublicSeason(publicSeason([
    publicMatch({ id: 'public-1', displayLabel: 'Erste', matchAt: '2026-11-06T17:00:20Z' }),
    publicMatch({ id: 'public-2', displayLabel: 'Zweite', matchAt: '2026-11-06T18:00:00Z' })
  ]));
  assert.match(app.posterList.innerHTML, /Erste[\s\S]*Zweite/);
  assert.equal(app.timerDelays.at(-1), 1);

  app.setTime(new Date('2026-11-06T18:15:20Z'));
  app.timers.at(-1)();
  assert.doesNotMatch(app.posterList.innerHTML, /Erste/);
  assert.match(app.posterList.innerHTML, /Zweite/);
  assert.equal(app.posters.hidden, false);

  app.setTime(new Date('2026-11-06T19:15:00Z'));
  app.timers.at(-1)();
  assert.equal(app.posters.hidden, true);
});

test('the hall code and guest login expire with the poster at 75 minutes', () => {
  const cutoff = new Date('2026-11-06T18:15:20Z');
  for (const session of [null, { user: { id: 'account' } }]) {
    const app = setup();
    app.setTime(new Date(cutoff.getTime() - 1));
    app.setPublicSeason(publicSeason([publicMatch({ id: 'm1', courtCode: 'H1', matchAt: '2026-11-06T17:00:20Z' })]));
    app.render({ session });
    assert.match(app.posterList.innerHTML, session ? /data-hall-code-match="m1"/ : /data-auth-open/);
    if (session) assert.ok(app.posterList.innerHTML.includes(`data-hall-code-until="${cutoff.getTime()}"`));
    assert.equal(app.timerDelays.at(-1), 1);

    app.setTime(cutoff);
    app.timers.at(-1)();
    assert.doesNotMatch(app.posterList.innerHTML, /data-hall-code-match|data-auth-open/);
    assert.equal(app.posters.hidden, true);
    assert.equal(app.showsMatch('m1'), false);
  }
});

test('training posters mix with matches and show one participant row and a code for eligible accounts', () => {
  const app = setup();
  const participants = [
    { id: 'me', displayName: 'Ich' }, { id: 'other-season', displayName: 'Ben' },
    { id: 'partner', displayName: 'Paula' }, { id: null, displayName: 'Gast & Co.', isGuest: true }
  ];
  const trainings = [
    { sessionId: 7, participants, courtCode: 'H2', trainingAt: '2026-11-06T16:00:00Z' },
    { sessionId: 8, participants, courtCode: 'C10', trainingAt: '2026-11-06T18:00:00Z' },
    { sessionId: 9, participants, trainingAt: '2026-11-06T19:00:00Z' },
    { sessionId: 10, participants, trainingAt: '2026-11-06T23:00:00Z' }
  ];
  const articles = () => app.posterList.innerHTML.split('<article ').slice(1);
  app.setPublicSeason(publicSeason([publicMatch({ id: '7' })], trainings));
  assert.equal(articles().length, 4);
  const [indoor, match, outdoor, withoutBooking] = articles();
  assert.match(indoor, /aria-label="Training"[\s\S]*home-match-poster-training[\s\S]*Ich[\s\S]*Ben[\s\S]*Paula[\s\S]*Gast &amp; Co\.[\s\S]*Indoor H2[\s\S]*data-auth-open/);
  assert.doesNotMatch(indoor, /home-match-poster-vs|home-match-poster-team|aria-label="Profil von Gast/);
  assert.match(match, /Partie 1[\s\S]*>VS</);
  assert.match(outdoor, /Outdoor C10/);
  assert.doesNotMatch(outdoor + withoutBooking, /data-auth-open|data-hall-code-training/);
  assert.equal(app.showsTraining(7), true);
  assert.equal(app.showsTraining(10), false);
  assert.equal(app.showsMatch('7'), true);

  const session = { user: { id: 'account' } };
  for (const profile of [
    { app_role: 'player', player_id: 'me' }, { app_role: 'admin' },
    { app_role: 'player', player_id: 'a' }, { app_role: 'tipper' }
  ]) {
    app.render({ session, profile: { id: 'account', ...profile } });
    assert.equal(articles()[0].includes('data-hall-code-training="7"'), profile.app_role === 'admin' || profile.player_id === 'me');
    assert.doesNotMatch(articles()[2] + articles()[3], /data-hall-code-training/);
  }
  app.render({ session, profile: { id: 'account', app_role: 'admin' } });
  app.setTime(new Date('2026-11-06T16:45:00Z'));
  app.timers.at(-1)();
  assert.equal(app.showsTraining(7), true);
  assert.match(articles()[0], /data-hall-code-training="7"/);
  app.setTime(new Date('2026-11-06T17:15:00Z'));
  app.timers.at(-1)();
  assert.equal(app.showsTraining(7), false);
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
    publicTrainingFeed: { matchday: [{ sessionId: 100, playedOn: '2026-07-02', displayTime: '17:02' }], upcoming: [
      { sessionId: 1, playedOn: '2026-07-02', displayTime: '16:59' },
      { sessionId: 2, playedOn: '2026-07-02', displayTime: '17:03' },
      { sessionId: 3, playedOn: '2026-07-02', displayTime: '17:10' }
    ] },
    renderedSections: new Set(['start']),
    document: { getElementById: () => next },
    window: {
      clearTimeout() {},
      setTimeout(callback, timeout) { refresh = callback; delay = timeout; },
      PadelHomeMatchday: { showsMatch: id => id === 'poster', showsTraining: id => id === 100 }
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

test('the public matchday feed lists all scheduled training today and exposes only linked, non-cancelled court labels', {
  skip: !process.env.PADEL_PGLITE_MODULE && 'Requires local PGlite'
}, async () => {
  const { PGlite } = await import(pathToFileURL(process.env.PADEL_PGLITE_MODULE).href);
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema private;
      create table public.training_sessions (
        id bigint primary key, status text, played_on date, display_time time, player_ids text[], guest_names jsonb
      );
      create table public.training_rounds (session_id bigint, result_details jsonb);
      create table private.court_bookings (
        training_session_id bigint, starts_at timestamptz, ends_at timestamptz, court_name text,
        cancelled_at timestamptz, provider_booking_id text, organizer text
      );
      create function private.training_session_at(day date, start_time time) returns timestamptz
        language sql as $$ select (day + start_time) at time zone 'Europe/Berlin' $$;
      create function private.training_participant_display_name(player_id text, guests jsonb) returns text
        language sql as $$ select coalesce(guests ->> player_id, player_id) $$;
      create function private.profile_training_metrics(result jsonb) returns integer[]
        language sql as $$ select array[1] $$;
    `);
    for (const migration of ['20261026160000_scope_training_feed_to_season_end.sql', '20261203190000_training_matchday_posters.sql']) {
      await db.exec(fs.readFileSync(path.join(root, 'supabase/migrations', migration), 'utf8'));
    }
    await db.exec(`
      begin;
      insert into public.training_sessions
      select id, case id when 6 then 'pending' when 7 then 'confirmed' else 'scheduled' end,
        (now() at time zone 'Europe/Berlin')::date + case when id >= 10 then 1 when id = 9 then -1 else 0 end,
        date_trunc('second', now() at time zone 'Europe/Berlin')::time,
        array[case when id = 8 then 'test_net' else 'p1' end, 'g1', 'p2', 'p3'], '{"g1":"Gast"}'
      from generate_series(1, 13) as id;
      insert into private.court_bookings
      select id, start_time + case when id = 4 then interval '30 minutes' else interval '0' end,
        start_time + interval '1 hour', case id when 2 then 'Outdoor C10' else 'Indoor H2' end,
        case when id = 3 then now() else null end, 'private-provider-id', 'private-organizer'
      from public.training_sessions, lateral (select private.training_session_at(played_on, display_time) as start_time) as slot
      where id in (1, 2, 3, 4);
      set local role anon;
    `);
    const read = async args => (await db.query(`select public.get_public_training_feed(${args}) as feed`)).rows[0].feed;
    const feed = await read('false, null, true');
    assert.deepEqual(feed.matchday.map(row => [row.sessionId, row.courtCode]), [
      [1, 'H2'], [2, 'C10'], [3, null], [4, null], [5, null]
    ]);
    assert.deepEqual(feed.matchday[0].participants.map(({ id, displayName }) => [id, displayName]), [
      ['p1', 'p1'], [null, 'Gast'], ['p2', 'p2'], ['p3', 'p3']
    ]);
    assert.deepEqual(feed.upcoming.map(row => row.sessionId), [10, 11, 12]);
    assert.deepEqual(feed.recent.map(row => row.sessionId), [7]);
    assert.doesNotMatch(JSON.stringify(feed), /private-provider-id|private-organizer/);
    assert.equal((await read('true, null, true')).matchday.at(-1).sessionId, 8);
    assert.deepEqual((await read("true, (now() at time zone 'Europe/Berlin')::date - 1, true")).matchday, []);
    assert.equal((await read('false, null')).matchday, undefined);
  } finally { await db.close(); }
});
