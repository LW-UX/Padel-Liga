const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const style = [
  fs.readFileSync(path.join(root, 'style.css'), 'utf8'),
  fs.readFileSync(path.join(root, 'account.css'), 'utf8')
].join('\n');
const accountScript = fs.readFileSync(path.join(root, 'js', 'account.js'), 'utf8');
const appScript = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');

test('account task labels display Berlin time with a colon, including legacy training times', () => {
  const context = vm.createContext({});
  for (const name of ['getBerlinMatchAtParts', 'formatTaskDate', 'formatMatchAt']) {
    const source = accountScript.match(new RegExp('  function ' + name + '\\([^]*?\\n  }'))[0];
    vm.runInContext(source, context);
  }
  assert.equal(context.formatMatchAt('2026-11-20T11:00:00Z'), '20.11.2026 · 12:00 Uhr');
  assert.equal(context.formatTaskDate('2026-11-20', '12:30:00'), '20.11.2026 · 12:30 Uhr');
  assert.equal(context.formatTaskDate('2026-11-20', '12.30'), '20.11.2026 · 12:30 Uhr');
});

test('planned time controls offer only half hours and require replacing legacy minutes', () => {
  const source = accountScript.slice(accountScript.indexOf('  const SCHEDULE_HOUR_OPTIONS'), accountScript.indexOf('  function renderScheduleTimeField'));
  const pickers = [];
  const context = { renderTrainingPicker: picker => { pickers.push(picker); return ''; } };
  vm.createContext(context);
  vm.runInContext(source, context);
  for (const name of ['scheduledTime', 'displayTime']) {
    pickers.length = 0;
    const html = vm.runInContext(`renderScheduleTimeControls('${name}', '18:15')`, context);
    assert.match(html, /value=""/);
    assert.deepEqual(Array.from(pickers[1].options, option => option.value), ['', '00', '30']);
    assert.equal(pickers[1].value, '');
    assert.match(vm.runInContext(`renderScheduleTimeControls('${name}', '18:30')`, context), /value="18:30"/);
  }
  pickers.length = 0;
  assert.match(vm.runInContext("renderScheduleTimeControls('playedTime', '18:17')", context), /value="18:17"/);
  assert.equal(pickers[1].value, '17', 'actual result time remains editable');
  const courtHours = Array.from({ length: 14 }, (_, index) => String(7 + index).padStart(2, '0'));
  for (const name of ['displayTime', 'startsTime', 'endsTime', 'weeklyStartsTime', 'weeklyEndsTime']) {
    pickers.length = 0;
    vm.runInContext(`renderScheduleTimeControls('${name}', '')`, context);
    assert.deepEqual(Array.from(pickers[0].options.slice(1), option => option.value), courtHours, `${name} offers only court hours`);
  }
  pickers.length = 0;
  vm.runInContext("renderScheduleTimeControls('startsTime', '06:00')", context);
  assert.equal(pickers[0].options[1].value, '06', 'saved absence times outside court hours stay visible');
});
const ligaPage = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const tippspielPage = fs.readFileSync(path.join(root, 'tipp', 'index.html'), 'utf8');
const pages = [ligaPage, tippspielPage];

test('pages keep their intended context links and account dialogs group private actions in settings', () => {
  assert.match(ligaPage, /class="app-bar-context"[\s\S]*id="tipp-link"[\s\S]*class="context-actions global-actions"[\s\S]*data-auth-open/);
  assert.doesNotMatch(ligaPage, /id="tippspiel-link"/);
  assert.match(tippspielPage, /class="app-bar-context"[\s\S]*id="liga-link"[\s\S]*class="context-actions global-actions"[\s\S]*data-auth-open/);

  pages.forEach(source => {
    assert.doesNotMatch(source, /<span>Saison<\/span>/);
    assert.doesNotMatch(source, /name="displayName"/);
    assert.match(source, /class="account-content">\s*<div[^>]*id="account-profile-panel"[^>]*>\s*<div class="sh">\s*<button[^>]*data-page-back[^>]*>.*?<\/button>\s*<h2 id="account-profile-title">Konto<\/h2>\s*<\/div>\s*<section class="account-header match-group" aria-labelledby="account-display-name">\s*<h3 id="account-display-name"><\/h3>[\s\S]*?data-account-player-profile[\s\S]*?<\/section>\s*<section[^>]*data-account-admin/);
    assert.doesNotMatch(source, /data-account-settings\s+aria-expanded/);
    assert.match(source, /<aside class="account-sidebar">\s*<nav class="account-section-nav site-nav" aria-label="Kontoabschnitte"><\/nav>\s*<div class="account-sidebar-actions">\s*<button[^>]*data-password-change>Passwort ändern<\/button>\s*<button[^>]*data-auth-logout>Ausloggen<\/button>\s*<\/div>\s*<\/aside>\s*<div class="account-content">/);
    assert.match(source, /role="tablist"[^>]*>\s*<button[^>]*role="tab" aria-selected="false" aria-controls="account-profile-panel"[^>]*hidden>Konto<\/button>\s*<button[^>]*role="tab" aria-selected="true" aria-controls="account-games-panel">Partienübersicht<\/button>\s*<button[^>]*role="tab" aria-selected="false" aria-controls="account-settings-panel"[^>]*>Einstellungen<\/button>/);
    assert.match(source, /id="account-settings-panel" role="tabpanel" aria-labelledby="account-settings-tab"[^>]*hidden>\s*<div class="sh"><button class="secondary-button menu-back-button"[^>]*data-page-back[\s\S]*?<\/button><h2 id="account-settings-title">Einstellungen<\/h2><\/div>\s*<div class="account-settings">\s*<section class="account-profile-image match-group"[^>]*>\s*<h3[^>]*>Profilbild<\/h3>[\s\S]*data-account-play-time-row[\s\S]*data-account-absences[\s\S]*data-account-settings-message[^>]*><\/div>\s*<div class="auth-form-actions account-settings-footer">\s*<button[^>]*data-password-change>Passwort ändern<\/button>\s*<button[^>]*data-auth-logout>Ausloggen<\/button>\s*<\/div>\s*<\/div>\s*<\/section>/);
    assert.match(source, /<dialog class="dialog"[^>]*>\s*<button class="secondary-button modal-close-button"/);
  });
  assert.match(style, /\.modal-close-button \{[\s\S]*position: absolute;[\s\S]*top: \d+px;[\s\S]*right: \d+px;/);
  assert.match(style, /\.dialog-card \{[\s\S]*max-height: inherit;[\s\S]*overflow: auto;/);
  assert.match(style, /html:has\(dialog:modal\),[\s\S]*body:has\(dialog:modal\)[\s\S]*overflow: hidden;[\s\S]*overscroll-behavior: none;/);
  assert.match(style, /\.player-profile-shell \{[\s\S]*overflow: auto;[\s\S]*overscroll-behavior: contain;/);
  assert.match(style, /\.dialog-card \{[\s\S]*overflow: auto;[\s\S]*overscroll-behavior: contain;/);
  assert.match(style, /\.dialog \{[\s\S]*width: min\(calc\(100vw - 16px\), var\(--dialog-width, 640px\)\);/);
});

test('directly linked public dialogs open before account initialization', () => {
  const initApp = appScript.match(/async function initApp\(\) \{[\s\S]*?(?=\n\}\n\nconst mobileViewportQuery)/)?.[0] || '';
  const statisticsOpen = initApp.indexOf('PadelMatchStatistics?.open');
  const liveOpen = initApp.indexOf('openLiveTicker(requestedLiveMatch');
  const profileOpen = initApp.indexOf('openPlayerProfile(requestedPlayerProfile');
  const accountInit = initApp.indexOf('PadelKonto?.init');

  assert.ok(statisticsOpen >= 0 && statisticsOpen < accountInit);
  assert.ok(liveOpen >= 0 && liveOpen < accountInit);
  assert.ok(profileOpen >= 0 && profileOpen < accountInit);
});

test('both account dialogs expose one four-group game overview', () => {
  pages.forEach(source => {
    assert.doesNotMatch(source, /id="result-task-scope"/);
    assert.doesNotMatch(source, /id="admin-played-list"/);
    assert.doesNotMatch(source, /Gespielte Spiele/);
    assert.doesNotMatch(source, /id="admin-all-matches"/);
    assert.doesNotMatch(source, /id="training-history"/);
    assert.match(source, /id="account-games-panel" role="tabpanel"[^>]*>\s*<div class="sh sh-with-control">\s*<button class="secondary-button menu-back-button"[^>]*data-page-back[\s\S]*?<\/button>\s*<h2 class="sh-title-with-help" id="account-games-title">Partienübersicht[\s\S]*?id="account-games-help"[\s\S]*?<\/h2>/);
    assert.match(source, /class="toggle"[^>]*data-account-result-scope-toggle hidden/);
    assert.match(source, /data-account-result-scope="relevant"[^>]*>Relevant<\/button>/);
    assert.match(source, /data-account-result-scope="all"[^>]*>Alle<\/button>/);
    assert.doesNotMatch(source, /<h2>Trainingsspiele<\/h2>/);
    assert.doesNotMatch(source, /id="training-task-list"/);
    assert.match(source, /<\/h2>\s*<button[^>]*data-training-toggle[^>]*>[\s\S]*?<\/button>\s*<\/div>\s*<section[^>]*id="court-booking-inbox" hidden><\/section>\s*<section[^>]*id="court-match-selection" hidden><\/section>/);
    assert.match(source, /<button class="secondary-button secondary-button--with-icon"[^>]*data-account-player-profile hidden>[\s\S]*?<span>Spielerprofil<\/span>/);
    assert.match(source, /<button class="secondary-button secondary-button--with-icon"[^>]*data-training-toggle[^>]*aria-expanded="false"[^>]*aria-controls="training-form-group"/);
    assert.match(source, /data-auth-logout>Ausloggen<\/button>/);
    assert.match(source, /data-email-notification="resultEntry"/);
    assert.match(source, /data-email-notification="resultConfirmation"/);
    assert.match(source, /data-email-notification="predictionReminder"/);
    assert.match(source, /data-training-toggle[\s\S]*?class="training-toggle-icon-vertical"[\s\S]*?<span>Training hinzufügen<\/span>[\s\S]*?<\/button>/);
    assert.match(source, /<div id="training-form-group" data-training-form-group inert>\s*<div class="match-group">\s*<h3>[\s\S]*?Training[\s\S]*?<form class="training-form" id="training-form">/);
    assert.doesNotMatch(source, /picker-toggle-chevron/);
    assert.doesNotMatch(source, /auth-logout-button|compact-button|account-task-count|result-task-count/);
    assert.doesNotMatch(source, /Ligaübergreifend|Saisonunabhängig/);
  });
  assert.match(pages[0], /<button type="button" class="secondary-button" data-calculator-reset>Zurücksetzen<\/button>/);
  assert.match(pages[0], /class="secondary-button secondary-button--dropdown secondary-button--with-icon global-action"[^>]*data-season-toggle/);
  assert.match(pages[0], /class="secondary-button secondary-button--dropdown"[^>]*data-viewer-toggle/);
  assert.match(pages[0], /data-viewer-search role="combobox"[^>]*aria-label="Spieler suchen"[^>]*disabled/);
  assert.match(pages[0], /id="viewer-profile-image"[^>]*alt=""[^>]*hidden/);
  assert.match(pages[0], /id="viewer-profile-emoji"[^>]*aria-hidden="true">👤<\/span>/);
  assert.match(appScript, /function filterViewerOptions\(query = ''\)/);
  assert.match(appScript, /filterViewerOptions\(\);\s*searchInput\.focus\(\{ preventScroll: true \}\);/);
  assert.match(appScript, /function keepViewerSearchVisible\(searchInput\)[\s\S]*targetOffset = Math\.min\(200,[\s\S]*window\.setTimeout\(alignInput, 350\)/);
  assert.match(appScript, /searchInput\.focus\(\{ preventScroll: true \}\);\s*keepViewerSearchVisible\(searchInput\);/);
  assert.match(appScript, /function updateViewerProfileImage\(playerId = '', profileEmoji = '👤'\)/);
  assert.match(appScript, /const imageUrl = window\.PadelPlayerImages\?\.url\(playerId\) \|\| '';/);
  assert.match(appScript, /searchInput\.setAttribute\('aria-expanded', 'false'\);\s*searchInput\.blur\(\);\s*searchInput\.disabled = true;/);
  assert.match(appScript, /data-viewer-search-text="\$\{escapeHtml\(option\.name\)\}/);
  assert.match(accountScript, /searchInput\.setAttribute\('aria-expanded', 'false'\);\s*searchInput\.blur\(\);\s*searchInput\.disabled = true;/);
  assert.match(accountScript, /filterTrainingPlayerOptions\(picker\);\s*searchInput\.focus\(\{ preventScroll: true \}\);/);
  assert.match(accountScript, /function keepTrainingPickerSearchVisible\(searchInput\)[\s\S]*targetOffset = Math\.min\(200,[\s\S]*window\.setTimeout\(alignInput, 350\)/);
  assert.match(accountScript, /searchInput\.focus\(\{ preventScroll: true \}\);\s*keepTrainingPickerSearchVisible\(searchInput\);/);
  assert.match(pages[1], /class="secondary-button secondary-button--dropdown secondary-button--with-icon global-action"[^>]*data-season-toggle/);
  assert.match(style, /^\s*h2(?:,\s*\.page-title)? \{[^}]*font-size: var\(--text-heading\);[^}]*font-weight: var\(--heading-font-weight\);/m);
  assert.match(style, /\.secondary-button \{[\s\S]*font-family: var\(--font-body\);[\s\S]*font-size: 0\.78rem;[\s\S]*font-weight: 500;/);
  assert.match(style, /\.secondary-button--dropdown \{[^}]*position: relative;[^}]*padding-right: 1\.8rem;/);
  assert.doesNotMatch(style, /\.picker-toggle/);
  assert.doesNotMatch(style, /\.calculator-reset-button/);
  assert.doesNotMatch(style, /\.prediction-group-title/);
  assert.doesNotMatch(style, /\.auth-logout-button|\.compact-button|\.account-task-count|\.account-task-league/);
  assert.doesNotMatch(style, /\.picker-toggle-chevron/);
  assert.match(accountScript, /playerProfileButton\.hidden = !isPlayerAccount\(\)/);
  assert.match(accountScript, /get_my_email_notification_preferences/);
  assert.match(accountScript, /update_my_email_notification_preferences/);
  assert.match(accountScript, /resultScopeToggle\.hidden = state\.profile\?\.app_role !== 'admin'/);
  assert.match(accountScript, /state\.resultTaskScope = resultScopeButton\.dataset\.accountResultScope === 'all' \? 'all' : 'relevant'/);
  assert.match(accountScript, /function setTrainingToggleState\(open\)[\s\S]*?aria-expanded[\s\S]*?Training schließen[\s\S]*?group\.inert = !open/);
  assert.match(accountScript, /if \(trainingToggle\.getAttribute\('aria-expanded'\) === 'true'\) closeTrainingForm\(form\);\s*else openNewTrainingForm\(form\);/);
  assert.match(accountScript, /async function openOwnPlayerProfile\(playerId\) \{[\s\S]*closeAuthDialog\(\);[\s\S]*window\.PadelLigaOpenPlayerProfile\(playerId, [\s\S]*?document\.querySelector\('\[data-auth-open\]'\)\)/);
  assert.match(accountScript, /searchParams\.set\('spielerprofil', playerId\)/);
  assert.match(appScript, /window\.PadelLigaOpenPlayerProfile = openPlayerProfile/);
  assert.match(appScript, /getRequestedPlayerProfileId\(window\.PADEL_PLAYERS \|\| \[\]\)[\s\S]*openPlayerProfile\(requestedPlayerProfile, null, \{ forceModal: true, fromHistory: true \}\)/);
  assert.match(style, /:is\(#result-task-list, \.account-settings\) > \.match-group \{[^}]*margin: 2rem 0 0;[^}]*\}/);
  assert.match(style, /\.account-task-card\.is-actionable \{[\s\S]*border-color: var\(--accent\);/);
  assert.match(style, /\.account-task-card\.is-waiting[\s\S]*opacity: 0\.58/);
  assert.match(style, /\.result-entry-actions \{[\s\S]*align-items: center;[\s\S]*justify-content: space-between;/);
  assert.match(style, /\.result-entry-summary \{[^}]*line-height: 1\.35;[^}]*overflow-wrap: anywhere;/);
  assert.match(style, /\.result-entry-form :where\(input, select\),[\s\S]*\.training-form :where\(input, select\) \{/);
  assert.match(style, /\.training-form :where\(input, select\) \{[\s\S]*min-width: 0;[\s\S]*max-width: 100%;/);
  assert.match(style, /input:is\(\[type="date"\], \[type="time"\]\) \{[^}]*display: block;[^}]*width: auto;[^}]*min-inline-size: 0;[^}]*max-inline-size: 100%;[^}]*text-align: left;/);
  assert.match(style, /\.training-form-meta \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(style, /\.result-entry-timing \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
  assert.match(style, /:where\(\.result-entry-form, \.match-schedule-form, \.training-form\) input:is\(\[type="date"\], \[type="time"\]\) \{[^}]*-webkit-appearance: none;[^}]*width: auto;[^}]*inline-size: auto;[^}]*min-inline-size: 0;[^}]*max-inline-size: 100%;[^}]*align-self: flex-start;[^}]*justify-self: start;/);
  assert.doesNotMatch(style, /input\[type="date"\] \{[^}]*background-image:/);
  assert.doesNotMatch(style, /input\[type="time"\] \{[^}]*background-image:/);
  assert.doesNotMatch(style, /::-webkit-calendar-picker-indicator \{[^}]*opacity: 0;/);
  assert.doesNotMatch(style, /\.training-form input,\s*\.training-form select \{/);
  assert.doesNotMatch(style, /\.result-entry-actions \{[^}]*border-top:/);
});

test('involved players receive session-scoped result prompts that lead to the matching account card', () => {
  pages.forEach(source => {
    assert.match(source, /id="account-task-prompt-dialog"[^>]*aria-labelledby="account-task-prompt-title"/);
    assert.match(source, /data-account-task-prompt-copy/);
    assert.match(source, /data-account-task-prompt-open>Zum Konto<\/button>/);
  });
  assert.match(accountScript, /ACCOUNT_TASK_PROMPT_SESSION_KEY = 'padel-account-task-prompts'/);
  assert.match(accountScript, /promptResultTasks = state\.resultTasks\.filter\(task => !isTestResultTask\(task\)\)/);
  assert.match(accountScript, /getPlayerResultTaskGroups\(promptResultTasks, Date\.now\(\), false\)/);
  assert.match(accountScript, /state\.courtCancellationTasks\.filter\(task => !isTestResultTask\(task\)\)/);
  assert.match(accountScript, /task\.task_type === 'review'/);
  assert.match(accountScript, /state\.profile\?\.app_role !== 'admin'[\s\S]*task\.proposed_by_team[\s\S]*task\.my_team/);
  assert.match(accountScript, /group\.key === 'past'/);
  assert.match(accountScript, /!window\.PadelLiveTicker\?\.isMatchLive\(task\.match_id\)/);
  assert.match(accountScript, /review:\$\{task\.match_id\}:\$\{task\.proposal_id\}/);
  assert.match(accountScript, /window\.sessionStorage\.setItem\(ACCOUNT_TASK_PROMPT_SESSION_KEY/);
  assert.match(accountScript, /data-result-task-match="\$\{escapeHtml\(task\.match_id\)\}"/);
  assert.match(accountScript, /openAccountTaskPromptTarget\(\)[\s\S]*?openAuthDialog\(\{ tab: 'games' \}\)[\s\S]*?focusAccountTask/);
  assert.match(style, /#account-task-prompt-dialog \{ --dialog-width: 460px; \}/);
});

test('date and time hints are dimmed while Safari and iOS receive controlled text', () => {
  pages.forEach(source => {
    assert.match(source, /class="datetime-input-shell is-empty" data-datetime-field data-datetime-hint="TT\.MM\.JJJJ"><input type="date"/);
    assert.match(source, /<div class="schedule-time-label" role="group" aria-label="Uhrzeit"><span>Uhrzeit<\/span><span class="schedule-time-field" data-schedule-time-field="displayTime"><\/span><\/div>/);
    // Einmalige Abwesenheiten nutzen dieselben Datums- und Uhrzeitfelder wie Partietermine.
    const absenceOnce = source.match(/<fieldset[^>]*data-absence-once>[\s\S]*?<\/fieldset>/)?.[0] || '';
    assert.doesNotMatch(absenceOnce, /datetime-local/);
    assert.match(absenceOnce, /<input type="date" name="starts_on" required>[\s\S]*data-schedule-time-field="startsTime"[\s\S]*<input type="date" name="ends_on" required>[\s\S]*data-schedule-time-field="endsTime"/);
    const absenceWeekly = source.match(/<fieldset[^>]*data-absence-weekly[^>]*>[\s\S]*?(?=<div class="auth-form-actions">)/)?.[0] || '';
    assert.doesNotMatch(absenceWeekly, /type="time"/);
    assert.match(absenceWeekly, /data-schedule-time-field="weeklyStartsTime"[\s\S]*data-schedule-time-field="weeklyEndsTime"/);
  });
  assert.match(accountScript, /absenceDefaultTimes = \{ startsTime: '07:00', endsTime: '20:30', weeklyStartsTime: '07:00', weeklyEndsTime: '20:30' \}/);
  assert.match(accountScript, /`Einmalig · \$\{formatTaskDate/);
  assert.match(accountScript, /const hours = COURT_HOUR_TIME_FIELDS\.has\(name\) \? SCHEDULE_HOUR_OPTIONS : Array\.from\(\{ length: 24 \}/);
  assert.match(accountScript, /SCHEDULE_HOUR_OPTIONS = Array\.from\(\{ length: 20 - 7 \+ 1 \}/);
  assert.match(accountScript, /SCHEDULE_MINUTE_OPTIONS = \['00', '30'\]/);
  assert.match(accountScript, /RESULT_MINUTE_OPTIONS = \['00', '15', '30', '45'\]/);
  assert.match(accountScript, /renderScheduleTimeField\('scheduledTime', matchTime\.time\)/);
  assert.match(accountScript, /renderScheduleTimeField\('playedTime', getResultFormTime\(task\)\)/);
  assert.doesNotMatch(accountScript, /<input type="time" name="playedTime"/);
  assert.match(accountScript, /renderScheduleTimeField\('displayTime', task\.display_time\)/);
  assert.match(accountScript, /function keepTrainingPickerMenuVisible\(picker\)[\s\S]*menu\.getBoundingClientRect\(\)\.bottom - visibleBottom[\s\S]*toggle\.getBoundingClientRect\(\)\.top - visibleTop/);
  assert.match(accountScript, /picker\.closest\('\[data-schedule-time-field\](?:, [^']+)?'\)\) keepTrainingPickerMenuVisible\(picker\)/);
  assert.match(accountScript, /form\.reset\(\);\s*syncDateTimeHints\(form\);\s*resetScheduleTimeFields\(form\);/);
  assert.match(accountScript, /Bitte Stunde und Minute auswählen/);
  // Ein umschließendes label würde Klicks auf den Menürand an die Stundenauswahl weiterleiten.
  assert.doesNotMatch(accountScript, /<label>\s*<span>Uhrzeit<\/span>\s*\$\{renderScheduleTimeField/);
  assert.match(accountScript, /function openDateTimePickerOnTap\(target\)[\s\S]*target\.showPicker\?\.\(\)/);
  assert.match(accountScript, /const isIosWebKit = [\s\S]*const isDesktopSafari = [\s\S]*classList\?\.toggle\('has-controlled-datetime-hints', isIosWebKit \|\| isDesktopSafari\)/);
  assert.match(accountScript, /function syncDateTimeHint\(input\)[\s\S]*classList\.toggle\('is-empty', !input\.value\)/);
  assert.match(accountScript, /data-datetime-hint="TT\.MM\.JJJJ"><input type="date" name="(?:playedOn|scheduledDate)"/);
  assert.match(accountScript, /data-datetime-hint="--:--"><input type="time" name="(?:playedTime|scheduledTime|displayTime)"/);
  assert.match(accountScript, /document\.addEventListener\('input', event => \{\s*syncDateTimeHint\(event\.target\)/);
  assert.match(accountScript, /document\.addEventListener\('change', event => \{\s*syncDateTimeHint\(event\.target\)/);
  assert.match(accountScript, /form\.reset\(\);\s*syncDateTimeHints\(form\);/);
  assert.match(style, /\.datetime-input-shell \{ display: inline-grid; width: fit-content; max-width: 100%; \}/);
  assert.match(style, /\.datetime-input-shell\.is-empty input \{ color: var\(--dim\); \}/);
  assert.match(style, /\.has-controlled-datetime-hints \.datetime-input-shell::after \{[^}]*color: var\(--dim\);[^}]*opacity: 0;/);
  assert.match(style, /\.datetime-input-shell\.is-empty:not\(:focus-within\)::after \{ opacity: 1; \}/);
  assert.match(style, /\.datetime-input-shell\.is-empty:not\(:focus-within\) input \{[^}]*color: transparent;[^}]*-webkit-text-fill-color: transparent;/);
});
