const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261106190000_court_booking_workflow.sql'), 'utf8');
const account = fs.readFileSync(path.join(root, 'js/account.js'), 'utf8');
const availability = fs.readFileSync(path.join(root, 'js/court-availability.js'), 'utf8');
const pages = [
  fs.readFileSync(path.join(root, 'index.html'), 'utf8'),
  fs.readFileSync(path.join(root, 'tipp/index.html'), 'utf8')
];

test('a confirmed booking is atomically matched to the same official start time', () => {
  assert.match(migration, /check \(ends_at - starts_at in \(interval '60 minutes', interval '90 minutes'\)\)/);
  assert.match(migration, /p_ends_at - p_starts_at not in \(interval '60 minutes', interval '90 minutes'\)/);
  assert.match(migration, /selected_booking\.starts_at <> scheduled_at/);
  assert.match(migration, /selected_booking\.match_id is not null and selected_booking\.match_id <> p_match_id/);
  assert.match(migration, /set match_id = p_match_id,[\s\S]*assigned_by = current_user_id/);
  assert.match(migration, /cancellation_resolution = 'replaced'/);
  assert.match(migration, /update public\.matches set match_at = scheduled_at/);
  assert.match(account, /p_court_booking_id: bookingId/);
});

test('90-minute reservations cover their full visible window, including a partially visible reservation', () => {
  const booking = { booking_id: 1, court_name: 'Halle', starts_at: '2099-11-04T17:00:00Z', ends_at: '2099-11-04T18:30:00Z' };
  const grid = { innerHTML: '', style: {}, scrollTop: 0, scrollLeft: 0, contains: () => false };
  const context = { window: {}, grid, planning: null, dialog: { querySelector: () => ({ classList: { toggle() {} } }) }, document: { activeElement: null }, ownBookings: [booking],
    options: {},
    data: { date: '2099-11-04', opening: { from: '07:00', until: '24:00' }, slots: [],
      courts: [{ id: 'hall', name: 'Halle', location: 'indoor' }] },
    filter: 'indoor', hoursFilter: 'office', selected: null, preview: null };
  vm.createContext(context);
  const helpers = availability.slice(0, availability.indexOf('  const dialog ='));
  const functions = availability.slice(availability.indexOf('  function paintRange()'), availability.indexOf('  async function load('));
  vm.runInContext(helpers + functions + 'window.visibleBookedSlots = visibleBookedSlots; window.renderGrid = renderGrid; })();', context);
  const slots = context.window.visibleBookedSlots(context.data);
  assert.equal(slots.length, 1);
  assert.equal(slots[0].duration, 90);
  context.window.renderGrid();
  const cellClass = time => grid.innerHTML.match(new RegExp(`data-court-time="${time}" class="([^"]*)"`))?.[1];
  assert.equal(cellClass('18:00'), 'is-booked is-booked-start');
  assert.equal(cellClass('18:30'), 'is-booked');
  assert.equal(cellClass('19:00'), 'is-booked is-booked-end');
  assert.equal(cellClass('19:30'), 'is-unavailable');
  context.ownBookings = [{ ...booking, starts_at: '2099-11-04T18:00:00Z', ends_at: '2099-11-04T19:30:00Z' }];
  assert.equal(context.window.visibleBookedSlots(context.data).length, 1, 'the occupied 19:00–20:00 section stays marked');
  assert.equal(context.window.visibleBookedSlots(context.data, 'all').length, 1);
});

test('selecting a 90-minute booking carries its full duration into the match picker and highlight', () => {
  const source = account.slice(account.indexOf('  function courtBookingSlot('), account.indexOf('  function renderCourtBookingInbox('));
  const context = { getBerlinMatchAtParts: () => ({ date: '2099-11-04', time: '18:00' }) };
  vm.createContext(context);
  vm.runInContext(source + ';globalThis.slot = courtBookingSlot({ booking_id: 1, starts_at: "2099-11-04T17:00:00Z", ends_at: "2099-11-04T18:30:00Z" });', context);
  assert.equal(context.slot.duration, 90);
  const cells = ['18:00', '18:30', '19:00', '19:30'].map(time => {
    const classes = new Set();
    return { dataset: { courtCell: 'hall', courtTime: time }, classes,
      classList: { toggle: (name, active) => active ? classes.add(name) : classes.delete(name) } };
  });
  const highlight = { selected: { ...context.slot, courtId: 'hall' }, preview: null,
    minute: time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3)),
    grid: { querySelectorAll: () => cells } };
  vm.createContext(highlight);
  const paint = availability.slice(availability.indexOf('  function paintRange()'), availability.indexOf('  function normalizeCourtName('));
  vm.runInContext(paint + 'paintRange();', highlight);
  assert.deepEqual(cells.filter(cell => cell.classes.has('is-selected')).map(cell => cell.dataset.courtTime), ['18:00', '18:30', '19:00']);
});

test('our bookings block every overlapping free start and cannot be assigned to a different match', () => {
  const booking = { booking_id: 12, court_resource_id: 'hall', court_name: 'Halle',
    starts_at: '2099-11-04T17:00:00Z', ends_at: '2099-11-04T18:30:00Z',
    match_id: 'match-one', match_label: 'Partie 1' };
  const grid = { innerHTML: '', style: {}, scrollTop: 0, scrollLeft: 0, contains: () => false };
  const context = { window: {}, grid, planning: null, dialog: { querySelector: () => ({ classList: { toggle() {} } }) }, document: { activeElement: null },
    ownBookings: [booking], options: { matchId: 'match-two' },
    data: { date: '2099-11-04', opening: { from: '07:00', until: '24:00' },
      courts: [{ id: 'hall', name: 'Halle', location: 'indoor' }, { id: 'other', name: 'Nebenplatz', location: 'indoor' }],
      slots: ['16:00', '16:30', '17:00', '17:30', '18:00', '18:30'].flatMap(time => ['hall', 'other'].map(courtId => ({
        id: `${courtId}-${time}`, courtId, start: `2099-11-04T${time}:00Z`,
        end: new Date(Date.parse(`2099-11-04T${time}:00Z`) + 3600000).toISOString(),
        time: `${Number(time.slice(0, 2)) + 1}:${time.slice(3)}`
      }))) }, filter: 'indoor', hoursFilter: 'all', selected: null, preview: null };
  vm.createContext(context);
  const helpers = availability.slice(0, availability.indexOf('  const dialog ='));
  const functions = availability.slice(availability.indexOf('  function paintRange()'), availability.indexOf('  async function load('));
  vm.runInContext(helpers + functions + 'window.helpers = { visibleBookedSlots, visibleSlots, findSelectableSlot, renderGrid }; })();', context);
  const api = context.window.helpers;
  api.renderGrid();
  assert.doesNotMatch(grid.innerHTML, /Von uns gebucht|court-booking-label/);
  assert.match(grid.innerHTML, /class="is-booked is-assigned is-booked-start"/, 'linked bookings receive the grey assigned state');
  assert.match(grid.innerHTML, /Platz bereits gebucht, Halle, 18:00 bis 19:30, Partie 1/);
  assert.match(grid.innerHTML, /court-booking-match-number[^>]*>P\.1<\/span>/);
  assert.equal([...grid.innerHTML.matchAll(/court-booking-match-number/g)].length, 1,
    'the compact match number stays entirely in the first booking cell');
  assert.doesNotMatch(grid.innerHTML, /data-court-slot="booking-12"/, 'a booking linked elsewhere is visible but cannot be reassigned');
  assert.equal(api.findSelectableSlot('hall-16:00')?.id, 'hall-16:00', 'an hour ending exactly at the reservation stays free');
  assert.equal(api.findSelectableSlot('hall-18:30')?.id, 'hall-18:30', 'an hour starting exactly after the reservation stays free');
  for (const time of ['16:30', '17:00', '17:30', '18:00']) {
    assert.equal(api.findSelectableSlot(`hall-${time}`), undefined, `overlapping ${time} UTC is blocked`);
    assert.equal(api.findSelectableSlot(`other-${time}`)?.courtId, 'other', 'other courts stay available');
  }
  context.options.matchId = 'match-one';
  assert.equal(api.findSelectableSlot('booking-12')?.bookingId, 12, 'the linked match can select its own reservation');
  context.ownBookings = [{ ...booking, match_id: null, training_session_id: 42 }];
  assert.equal(api.findSelectableSlot('booking-12'), undefined, 'a match cannot select a training reservation');
  context.options = { trainingId: '42' };
  assert.equal(api.findSelectableSlot('booking-12')?.bookingId, 12, 'the linked training can select its own reservation');
  context.options = { trainingId: '43' };
  assert.equal(api.findSelectableSlot('booking-12'), undefined, 'another training cannot select this reservation');
  context.options = { matchId: 'match-one' };
  context.ownBookings = [booking];
  vm.runInContext('Date.now = () => Date.parse("2099-11-04T17:15:00Z");', context);
  assert.equal(api.visibleBookedSlots(context.data, 'all').length, 1, 'an ongoing reservation remains occupied');
  assert.equal(api.findSelectableSlot('booking-12'), undefined, 'an ongoing reservation cannot be selected as a new start');
  vm.runInContext('Date.now = () => Date.parse("2099-11-04T00:00:00Z");', context);
  context.options = {};
  context.ownBookings = [{ ...booking, match_id: null }];
  api.renderGrid();
  assert.doesNotMatch(grid.innerHTML, /is-assigned/, 'an unassigned booking keeps only its accent outline');
  assert.doesNotMatch(grid.innerHTML, /court-booking-match-number/, 'an unassigned booking does not guess a match number');
  assert.match(grid.innerHTML, /class="is-booked is-booked-start"/);
  assert.equal([...grid.innerHTML.matchAll(/data-court-slot="booking-12"/g)].length, 3, 'the complete marked booking range stays clickable');
  assert.equal(api.findSelectableSlot('booking-12')?.bookingId, 12, 'an unassigned booking remains available for explicit assignment');
  context.ownBookings = [];
  api.renderGrid();
  assert.equal(api.findSelectableSlot('hall-17:00')?.id, 'hall-17:00', 'a removed or cancelled reservation no longer blocks the returned availability');
  context.selected = api.findSelectableSlot('hall-17:00');
  context.setSelection = slot => { context.selected = slot; };
  context.status = { textContent: '' };
  context.ownBookings = [booking];
  api.renderGrid();
  assert.equal(context.selected, null, 'a stale free selection is cleared when its reservation arrives');
  assert.match(context.status.textContent, /nicht mehr verfügbar/);
  context.ownBookings = [{ ...booking, starts_at: '2099-11-05T17:00:00Z', ends_at: '2099-11-05T18:30:00Z' }];
  assert.equal(api.visibleBookedSlots(context.data, 'all').length, 0, 'a different date cannot occupy this grid');
});

test('clicking the selected booking collapses its match choices, while another booking switches the selection', () => {
  const handler = account.slice(account.indexOf('      const bookedCourtSelect ='), account.indexOf("      if (event.target.closest('[data-court-replacement-cancel]'))"));
  const bookings = [{ booking_id: 1 }, { booking_id: 2 }];
  const calls = [];
  const context = vm.createContext({
    state: { courtBookings: bookings }, pendingCourtSlot: null, courtAccountRequested: false,
    replacementCancellationTask: null,
    event: { target: { closest: () => ({ dataset: { courtBookingSelect: '1' } }) } },
    courtBookingSlot: booking => ({ bookingId: booking.booking_id, reserved: true }),
    renderCourtMatchSelection: () => calls.push('selection'),
    renderCourtBookingInbox: () => calls.push('inbox'),
    applyCourtSlot: (matchId, slot) => calls.push([matchId, slot.bookingId])
  });
  vm.runInContext(`function chooseCourtMatch(slot) { pendingCourtSlot = slot; courtAccountRequested = true; }
    function clickBooking() { ${handler} }`, context);
  context.clickBooking();
  assert.equal(context.pendingCourtSlot.bookingId, 1);
  assert.equal(context.courtAccountRequested, true);
  context.clickBooking();
  assert.equal(context.pendingCourtSlot, null);
  assert.equal(context.courtAccountRequested, false);
  assert.deepEqual(calls, ['selection', 'inbox']);
  context.clickBooking();
  context.event.target.closest = () => ({ dataset: { courtBookingSelect: '2' } });
  context.clickBooking();
  assert.equal(context.pendingCourtSlot.bookingId, 2);
  context.replacementCancellationTask = { match_id: 'replacement' };
  context.clickBooking();
  assert.deepEqual(calls.at(-1), ['replacement', 2]);
});

test('a participant can select and confirm a booking for their existing training', async () => {
  const booking = { booking_id: 7, court_name: 'Halle', starts_at: '2099-12-20T11:30:00Z', ends_at: '2099-12-20T13:00:00Z' };
  const training = { session_id: 21, training_number: 4, played_on: '2099-12-20', display_time: '12:30:00',
    status: 'scheduled', player_ids: ['participant'], created_by_me: false };
  const panel = {};
  const confirmButton = { focus() { this.focused = true; } };
  const writes = [];
  const context = vm.createContext({
    state: {
      profile: { player_id: 'participant', app_role: 'player' }, session: { user: {} }, playerToolsReady: true,
      courtBookings: [booking],
      trainingTasks: [training, { ...training, session_id: 22, player_ids: ['other'] },
        { ...training, session_id: 23, display_time: '13:00:00' }],
      client: { rpc: async (name, payload) => { writes.push([name, { ...payload }]); return {}; } }
    },
    document: { getElementById: () => panel, querySelector: () => confirmButton },
    window: { dispatchEvent() {} }, CustomEvent: class {},
    pendingCourtSlot: null, replacementCancellationTask: null, courtAccountRequested: false,
    renderCourtMatchSelection() {}, setAuthMessage() {}, refresh() {},
    escapeHtml: String, getPlayerName: String, formatMatchAt: String, formatTaskDate: String,
    getLeagueLabel: String, getTaskLeagueLabel: String, isTrainingGuestKey: () => false,
    isPlayerAccount: () => true, courtSelectableTasks: () => []
  });
  const selectionSource = account.slice(account.indexOf('  function canManageTraining('),
    account.indexOf('  function renderCourtMatchSelection('));
  const actionSource = account.slice(account.indexOf('  async function linkTrainingCourtBooking('),
    account.indexOf('  function chooseCourtMatch('));
  const dateSource = account.slice(account.indexOf('  function getMatchAtTimestamp('),
    account.indexOf('  function buildMatchAtValue('));
  const clickSource = account.slice(account.indexOf('      const trainingCourtSelect ='),
    account.indexOf('      const courtSelect ='));
  vm.runInContext(`${dateSource}${selectionSource}${actionSource}
    async function clickTraining(target) {
      const event = { target: { closest: selector => target[selector] } };
      ${clickSource}
    }`, context);
  context.pendingCourtSlot = context.courtBookingSlot(booking);
  context.renderCourtBookingInbox();
  assert.match(panel.innerHTML, /data-court-training-select="21"/);
  assert.doesNotMatch(panel.innerHTML, /data-court-training-select="2[23]"/);
  await context.clickTraining({ '[data-court-training-select]': { dataset: { courtTrainingSelect: '21' } } });
  assert.match(panel.innerHTML, /data-court-training-select="21" aria-pressed="true"/);
  assert.equal(confirmButton.focused, true);
  assert.equal(writes.length, 0, 'selecting the training does not save before confirmation');
  await context.clickTraining({ '[data-court-training-link]': confirmButton });
  assert.deepEqual(writes, [['assign_court_booking_to_training', { p_session_id: 21, p_court_booking_id: 7 }]]);
});

test('court and racket confirmation share one exact booking message', () => {
  const source = ['describeRacketCheck', 'describeRacketBooking', 'getBookedCourtNumber', 'getCourtBookingWindow', 'describeCourtAndRacket']
    .map(name => account.match(new RegExp(` {2}function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`))?.[0])
    .join('\n');
  const context = vm.createContext({});
  vm.runInContext(source, context);
  const target = { dataset: { courtBookingFrom: '18:00', courtBookingUntil: '19:00' } };
  assert.equal(
    context.describeCourtAndRacket({ state: 'booked', from: '18:00', until: '19:00' }, target, true).text,
    '✓ Platz und Schläger gebucht: 18:00–19:00 Uhr'
  );
  assert.equal(
    context.describeCourtAndRacket({ state: 'partial', from: '18:00', until: '18:30' }, target, true).text,
    '✓ Platz gebucht von 18:00–19:00 Uhr\n✓ Schläger reserviert · 18:00–18:30 (Bürozeiten)'
  );
  assert.equal(
    context.describeCourtAndRacket({ state: 'busy', busyFrom: '18:00', busyUntil: '19:00' }, target, true).text,
    '✓ Platz gebucht von 18:00–19:00 Uhr\n⚠ Keine Schläger reserviert – 18:00–19:00 schon belegt'
  );
  for (const number of ['H1', 'H2', 'H3', 'H4', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10']) {
    target.dataset.courtBookingNumber = number;
    assert.equal(context.describeCourtAndRacket({ state: 'booked', from: '18:00', until: '19:00' }, target, true).text,
      `✓ Platz ${number} und Schläger gebucht: 18:00–19:00 Uhr`);
    assert.equal(context.describeCourtAndRacket(null, target, true).text, `✓ Platz ${number} gebucht von 18:00–19:00 Uhr`);
  }
  assert.equal(context.getBookedCourtNumber('CUPRA Indoor H1'), 'H1');
  assert.equal(context.getBookedCourtNumber('DAS ANDERS Court 4'), '4');
  assert.equal(context.getBookedCourtNumber('Court 10'), '10');
  for (const name of ['Indoor H5', 'Court 11', 'H10', 'Indoor 1', null]) assert.equal(context.getBookedCourtNumber(name), '');
  assert.match(account, /data-court-booking-from=/);
  assert.match(account, /data-court-booking-until=/);
  assert.match(account, /syncCourtBookingWindow\(form, context\)/);
  assert.match(account, /bookingInput\.value = ''[\s\S]*delete target\.dataset\.courtBookingFrom/);
});

test('Kontokarten zeigen den Buchungsstatus und den Code bei passenden terminierten Hallenpartien', () => {
  const renderer = account.slice(account.indexOf('  function renderResultTaskCard('), account.indexOf('  function renderResultTaskGroups('));
  const trainingRenderer = account.slice(account.indexOf('  function renderScheduledTrainingTaskCard('), account.indexOf('  function renderTrainingTaskCard('));
  const courtNumber = account.slice(account.indexOf('  function getBookedCourtNumber('), account.indexOf('  function getCourtBookingWindow('));
  const context = vm.createContext({ state: { courtBookings: [] }, escapeHtml: String,
    getTaskLeagueLabel: () => 'Liga', getTaskMatchLabel: () => 'Partie', renderResultTaskStatus: () => '',
    renderTaskMatchup: () => '', renderResultTaskBody: () => '', formatMatchAt: () => '', courtBookingWindowAttributes: () => '', getMatchAtTimestamp: Date.parse,
    formatTaskDate: () => '', getTrainingTaskTimestamp: () => 0, renderTrainingParticipants: () => '',
    renderScheduledTrainingForm: () => '', canManageTraining: () => false });
  vm.runInContext(courtNumber + renderer + trainingRenderer, context);
  const task = { match_id: 'm1', match_at: '2099-11-13T11:00:00Z', my_team: 1, task_type: 'enter' };
  const training = { session_id: 7, player_ids: [] };
  for (const courtName of ['CUPRA Indoor H2', 'Court 10', null]) {
    context.state.courtBookings = courtName ? [
      { booking_id: 1, match_id: 'm1', court_name: courtName, starts_at: task.match_at, ends_at: '2099-11-13T12:00:00Z' },
      { training_session_id: 7, court_name: courtName, ends_at: '2099-11-13T12:00:00Z' }
    ] : [];
    const matchCard = context.renderResultTaskCard(task, 'future');
    const trainingCard = context.renderScheduledTrainingTaskCard(training, 'future');
    for (const html of [matchCard, trainingCard]) {
      assert.match(html, /data-racket-status=/);
      assert.equal(html.includes('Platzbuchung steht aus.'), !courtName);
    }
    assert.equal(matchCard.includes('data-hall-code-surface="account-match"'), courtName === 'CUPRA Indoor H2');
    assert.doesNotMatch(trainingCard, /hall-code/, 'ohne Teilnahme kein Code');
  }

  // Trainings: beteiligte Spieler und Admins sehen den Code bei passender Hallenbuchung bis zum Beginn.
  const trainingStart = '2099-11-13T11:00:00Z';
  context.getTrainingTaskTimestamp = () => Date.parse(trainingStart);
  context.state.profile = { player_id: 'p1', app_role: 'player' };
  const member = { session_id: 7, player_ids: ['p1'] };
  const booking = { booking_id: 3, training_session_id: 7, court_name: 'Indoor H2', starts_at: trainingStart };
  context.state.courtBookings = [booking];
  assert.match(context.renderScheduledTrainingTaskCard(member, 'future'),
    /data-hall-code-surface="account-match" data-hall-code-training="7" data-hall-code-court="H2" data-hall-code-booking="3"/);
  assert.doesNotMatch(context.renderScheduledTrainingTaskCard(member, 'past'), /hall-code/);
  assert.doesNotMatch(context.renderScheduledTrainingTaskCard({ ...member, player_ids: ['p2'] }, 'future'), /hall-code/);
  context.state.profile = { player_id: 'p9', app_role: 'admin' };
  assert.match(context.renderScheduledTrainingTaskCard(member, 'future'), /data-hall-code-training="7"/);
  for (const other of [{ court_name: 'Court 4' }, { starts_at: '2099-11-13T11:30:00Z' }]) {
    context.state.courtBookings = [{ ...booking, ...other }];
    assert.doesNotMatch(context.renderScheduledTrainingTaskCard(member, 'future'), /hall-code/);
  }
  context.state.profile = undefined;

  context.state.courtBookings = [{ booking_id: 1, match_id: 'm1', court_name: 'Indoor H2', starts_at: task.match_at }];
  assert.doesNotMatch(context.renderResultTaskCard(task, 'past'), /hall-code/);
  assert.doesNotMatch(context.renderResultTaskCard({ ...task, my_team: null }, 'future'), /hall-code/);
  assert.doesNotMatch(context.renderResultTaskCard({ ...task, match_at: '2099-11-13T12:00:00Z' }, 'future'), /hall-code/);
});

test('all affected players receive the same two-action cancellation modal', () => {
  pages.forEach(page => {
    assert.match(page, /data-account-task-prompt-alternative hidden>Neue Buchung zuordnen<\/button>/);
    assert.match(page, /data-account-task-prompt-open>Zum Konto<\/button>/);
  });
  assert.match(account, /type: 'court-cancellation'/);
  assert.match(account, /title\.textContent = 'Platzbuchung aufgehoben'/);
  assert.match(account, /action\.textContent = 'Termin aufheben'/);
  assert.match(account, /confirm_court_booking_cancellation/);
  assert.match(account, /Der Termin wurde für alle Beteiligten aufgehoben\./);
});
