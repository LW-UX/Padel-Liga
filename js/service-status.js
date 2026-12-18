// Öffentliche Statusseite: lädt den Zustand der Dienste und zeichnet den
// Verlauf je Kalendertag (Berliner Zeit). Die Berechnungen sind reine
// Funktionen und werden auch von den Tests verwendet.
(function (root) {
  'use strict';

  var DAY_MS = 24 * 60 * 60 * 1000;
  var HOUR_MS = 60 * 60 * 1000;
  var RUN_HOURS = [7, 11, 15];
  var SERVICES = [
    { id: 'website', name: 'Website', description: 'Prüft, ob die Startseite der PadelLiga erreichbar ist und die erwarteten Inhalte liefert.' },
    { id: 'supabase', name: 'Datenbank und Konten', description: 'Supabase stellt Spieldaten, Anmeldung und Tipps bereit. Die festen Prüfläufe zeigen, ob die Datenbank erreichbar war.' },
    { id: 'court_availability', name: 'Freie Plätze', description: 'Zeigt, ob freie Plätze bei Lucky Star live über Playtomic abgerufen werden können. Bei einer Störung kann ein gültiger Backup-Stand die Anzeige übernehmen.' },
    { id: 'court_access', name: 'Hallencode', description: 'Prüft anhand einer anstehenden Buchung, ob der Hallencode bei Playtomic abrufbar ist. Bei Außenplätzen wird nur die Anmeldung geprüft.' },
    { id: 'outlook', name: 'Outlook-Kalender', description: 'Prüft den Kalenderzugriff für den Abgleich freier Zeiten bei der Platzsuche.' },
    { id: 'mail', name: 'E-Mail', description: 'Umfasst den Versand von Benachrichtigungen und Kalendereinladungen sowie den Empfang weitergeleiteter Buchungsbestätigungen.' }
  ];
  var CATEGORIES = {
    unreachable: 'Website nicht erreichbar',
    http_error: 'Website liefert einen Fehler',
    invalid_content: 'Website liefert unerwarteten Inhalt',
    playtomic_timeout: 'Playtomic antwortet nicht rechtzeitig',
    playtomic_unavailable: 'Playtomic ist nicht erreichbar',
    playtomic_access_denied: 'Playtomic weist die Abfrage ab',
    playtomic_login_required: 'Playtomic weist die Abfrage ab',
    playtomic_rate_limited: 'Playtomic begrenzt die Abfragen',
    playtomic_invalid_response: 'Playtomic liefert unlesbare Daten',
    availability_unavailable: 'Abfrage fehlgeschlagen',
    login_required: 'Playtomic-Anmeldung abgelaufen',
    configuration: 'Lesezugang fehlt oder ist ungültig',
    code_unavailable: 'Hallencode nicht lesbar',
    unavailable: 'Abruf fehlgeschlagen',
    reconnect: 'Verbindung muss erneuert werden',
    calendar_unavailable: 'Kalender nicht abrufbar',
    dispatch_stalled: 'Versandlauf steht still',
    send_failed: 'Versanddienst nimmt keine Mails an',
    receive_failed: 'Buchungseingang gestört'
  };
  // Backup-Datei der Cloud-Aufgabe (Branch lucky-star-backup); sie existiert nur während einer Störung der Live-Abfrage.
  var BACKUP_URL = 'https://raw.githubusercontent.com/LW-UX/Padel-Liga/lucky-star-backup/lucky-star-backup.json';
  var STATES = {
    operational: 'Betriebsbereit',
    outage: 'Störung',
    degraded: 'Eingeschränkt (Backup)',
    not_configured: 'Nicht eingerichtet',
    unknown: 'Noch keine Prüfung',
    unreachable: 'Zustand unbekannt'
  };

  var berlinParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
  });

  function partsOf(ms) {
    var parts = {};
    berlinParts.formatToParts(new Date(ms)).forEach(function (part) { parts[part.type] = part.value; });
    return parts;
  }

  function berlinDate(ms) {
    var parts = partsOf(ms);
    return parts.year + '-' + parts.month + '-' + parts.day;
  }

  // Beginn eines Berliner Kalendertags beziehungsweise einer Berliner Stunde in UTC-Millisekunden.
  function berlinTime(date, hour) {
    var values = date.split('-').map(Number);
    var guess = Date.UTC(values[0], values[1] - 1, values[2], hour || 0);
    for (var step = 0; step < 2; step++) {
      var parts = partsOf(guess);
      var shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour));
      guess -= shown - Date.UTC(values[0], values[1] - 1, values[2], hour || 0);
    }
    return guess;
  }

  function nextDate(date) {
    return berlinDate(berlinTime(date) + DAY_MS + 3 * HOUR_MS);
  }

  // Die letzten `count` Berliner Kalendertage, ältester zuerst, heute zuletzt.
  function dayList(now, count) {
    var days = [berlinDate(now)];
    while (days.length < count) days.unshift(berlinDate(berlinTime(days[0]) - 3 * HOUR_MS));
    return days.map(function (date) {
      var start = berlinTime(date);
      return { date: date, start: start, end: Math.min(berlinTime(nextDate(date)), now) };
    });
  }

  function incidentPeriods(incidents, day, now, backup) {
    return (incidents || []).flatMap(function (incident) {
      var start = Math.max(Date.parse(incident.start), day.start);
      var end = Math.min(incident.end ? Date.parse(incident.end) : now, day.end);
      if (!(start < end)) return [];
      return [{ start: start, end: end, category: incident.category, backup: backup,
        ongoing: !incident.end && end === now }];
    });
  }

  // Tageszustand aus Störungszeiträumen: grün ohne Störung, gelb unter einer
  // Stunde Störung oder bei Backup-Zeit, rot ab einer Stunde, grau ohne Prüfung.
  function serviceDays(service, now, count) {
    var observed = {};
    (service.observedDays || []).forEach(function (date) { observed[String(date).slice(0, 10)] = true; });
    var sum = function (periods) {
      return periods.reduce(function (total, period) { return total + period.end - period.start; }, 0);
    };
    return dayList(now, count).map(function (day) {
      var outages = incidentPeriods(service.incidents, day, now, false);
      var backups = incidentPeriods(service.degradedIncidents, day, now, true);
      var outage = sum(outages);
      var degraded = sum(backups);
      var state = !observed[day.date] && outage === 0 && degraded === 0 ? 'none'
        : outage >= HOUR_MS ? 'major' : outage > 0 || degraded > 0 ? 'minor' : 'ok';
      return { date: day.date, state: state, outageMs: outage, degradedMs: degraded,
        periods: outages.concat(backups).sort(function (a, b) { return a.start - b.start; }),
        durationMs: Math.max(0, day.end - day.start) };
    });
  }

  // Supabase: Jeder gelaufene Prüflauf zeigt, dass die Datenbank lief. Ein
  // ausgefallener Lauf wird gelb, ein Tag ohne jeden erwarteten Lauf rot.
  function supabaseDays(runs, now, count) {
    var times = (runs || []).map(Date.parse).filter(Number.isFinite);
    var first = times.length ? Math.min.apply(null, times) : null;
    return dayList(now, count).map(function (day) {
      var actual = times.filter(function (time) { return berlinDate(time) === day.date; }).length;
      var expected = first === null ? 0 : RUN_HOURS.filter(function (hour) {
        var slot = berlinTime(day.date, hour);
        return slot >= first - 5 * 60 * 1000 && slot <= now - 10 * 60 * 1000;
      }).length;
      expected = Math.max(expected, actual);
      var state = expected === 0 ? 'none' : actual >= expected ? 'ok' : actual > 0 ? 'minor' : 'major';
      return { date: day.date, state: state, runs: actual, expected: expected };
    });
  }

  function availabilityPercent(days) {
    var observed = 0, outage = 0;
    days.forEach(function (day) {
      if (day.state === 'none') return;
      if (day.expected !== undefined) { observed += day.expected; outage += day.expected - day.runs; return; }
      observed += day.durationMs;
      outage += Math.min(day.outageMs, day.durationMs);
    });
    return observed > 0 ? Math.max(0, 1 - outage / observed) : null;
  }

  function formatPercent(value) {
    if (value === null) return '–';
    var rounded = Math.floor(value * 1000) / 10;
    return rounded.toLocaleString('de-DE', { minimumFractionDigits: rounded === 100 ? 0 : 1, maximumFractionDigits: 1 }) + ' %';
  }

  function formatDuration(ms) {
    var minutes = Math.max(1, Math.round(ms / 60000));
    if (minutes < 60) return minutes + ' Min.';
    var hours = Math.floor(minutes / 60);
    var rest = minutes % 60;
    return hours + ' Std.' + (rest ? ' ' + rest + ' Min.' : '');
  }

  var dayFormat = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'full' });
  var timeFormat = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  var dateTimeFormat = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  function formatMoment(value, now) {
    var ms = Date.parse(value);
    if (!Number.isFinite(ms)) return '';
    return berlinDate(ms) === berlinDate(now) ? 'heute ' + timeFormat.format(new Date(ms)) + ' Uhr'
      : dateTimeFormat.format(new Date(ms)) + ' Uhr';
  }

  function formatDay(date) {
    return dayFormat.format(new Date(berlinTime(date)));
  }

  function daySummary(day) {
    if (day.state === 'none') return 'keine Prüfung';
    if (day.expected !== undefined) {
      return day.runs + ' von ' + day.expected + (day.expected === 1 ? ' Prüflauf' : ' Prüfläufen');
    }
    var parts = [];
    if (day.outageMs) parts.push('Störung ' + formatDuration(day.outageMs));
    if (day.degradedMs) parts.push('Backup ' + formatDuration(day.degradedMs));
    return parts.length ? parts.join(', ') : 'keine Störung';
  }

  function dayLabel(day) {
    return formatDay(day.date) + ': ' + daySummary(day);
  }

  function summary(services, unreachable) {
    if (unreachable) return { state: 'major', text: 'Supabase ist nicht erreichbar' };
    var names = function (state) {
      return services.filter(function (service) { return service.state === state; }).map(function (service) {
        var meta = SERVICES.filter(function (entry) { return entry.id === service.id; })[0];
        return meta ? meta.name : service.id;
      });
    };
    var parts = [];
    if (names('outage').length) parts.push('Störung: ' + names('outage').join(', '));
    if (names('degraded').length) parts.push('Eingeschränkt: ' + names('degraded').join(', '));
    return parts.length ? { state: 'minor', text: parts.join(' · ') } : { state: 'ok', text: 'Alle Dienste laufen' };
  }

  // Backup-Zeiträume der Cloud-Aufgabe aus der Backup-Datei, als Millisekunden-Paare.
  function backupSpans(backup) {
    if (!backup) return [];
    var spans = Array.isArray(backup.coverage) ? backup.coverage : [{ start: backup.fetchedAt, end: backup.validUntil }];
    return spans.map(function (span) { return [Date.parse(span && span.start), Date.parse(span && span.end)]; })
      .filter(function (span) { return isFinite(span[0]) && isFinite(span[1]) && span[0] < span[1]; })
      .sort(function (a, b) { return a[0] - b[0]; });
  }

  // Teilt Live-Störungen in Zeit mit gültigem Backup (gelb) und ohne (rot).
  function splitIncidents(incidents, spans, now) {
    var red = [], yellow = [];
    var iso = function (ms) { return new Date(ms).toISOString(); };
    (incidents || []).forEach(function (incident) {
      var from = Date.parse(incident.start);
      var to = incident.end ? Date.parse(incident.end) : now;
      if (!isFinite(from) || !isFinite(to) || from >= to) return;
      var cursor = from;
      spans.forEach(function (span) {
        var start = Math.max(span[0], cursor), end = Math.min(span[1], to);
        if (start >= end) return;
        if (start > cursor) red.push({ start: iso(cursor), end: iso(start), category: incident.category });
        yellow.push({ start: iso(start), end: iso(end), category: 'backup_active' });
        cursor = end;
      });
      if (cursor < to) red.push({ start: iso(cursor), end: incident.end ? iso(to) : null, category: incident.category });
    });
    return { red: red, yellow: yellow };
  }

  // Freie Plätze mit Backup-Datei der Cloud-Aufgabe: Backup-Zeit zählt im Verlauf gelb und als
  // verfügbar; eine gestörte Live-Abfrage mit gültigem Backup ist aktuell gelb statt rot.
  function withBackup(services, backup, now) {
    var spans = backupSpans(backup);
    var fetchedAt = Date.parse(backup && backup.fetchedAt);
    var valid = Date.parse(backup && backup.validUntil) > now && isFinite(fetchedAt);
    if (!spans.length && !valid) return services;
    return services.map(function (service) {
      if (service.id !== 'court_availability') return service;
      var copy = {};
      Object.keys(service).forEach(function (key) { copy[key] = service[key]; });
      var parts = splitIncidents(service.incidents, spans, now);
      copy.incidents = parts.red;
      copy.degradedIncidents = parts.yellow;
      if (service.state === 'outage' && valid) {
        copy.state = 'degraded';
        copy.backupFetchedAt = new Date(fetchedAt).toISOString();
      }
      return copy;
    });
  }

  var api = {
    SERVICES: SERVICES, CATEGORIES: CATEGORIES, STATES: STATES,
    berlinDate: berlinDate, berlinTime: berlinTime, dayList: dayList,
    serviceDays: serviceDays, supabaseDays: supabaseDays, availabilityPercent: availabilityPercent,
    formatPercent: formatPercent, formatDuration: formatDuration, dayLabel: dayLabel, summary: summary,
    withBackup: withBackup, BACKUP_URL: BACKUP_URL
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PadelServiceStatus = api;
  if (typeof document === 'undefined') return;

  // ── Darstellung ──
  var container = document.querySelector('[data-status-services]');
  var summaryPanel = document.querySelector('[data-status-state]');
  var summaryText = document.querySelector('[data-status-summary]');
  var updated = document.querySelector('[data-status-updated]');
  if (!container) return;

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  var activeTooltip;

  function createTooltip(id) {
    var tooltip = element('div', 'status-tooltip');
    tooltip.id = id;
    tooltip.hidden = true;
    tooltip.setAttribute('role', 'tooltip');
    return tooltip;
  }

  function closeTooltip(tooltip) {
    if (!activeTooltip || (tooltip && activeTooltip.tooltip !== tooltip)) return;
    activeTooltip.tooltip.hidden = true;
    activeTooltip.trigger.removeAttribute('aria-describedby');
    activeTooltip.anchor.classList.remove('is-selected');
    activeTooltip = null;
  }

  function showTooltip(tooltip, trigger, anchor, pinned) {
    closeTooltip();
    var bounds = tooltip.parentElement.getBoundingClientRect();
    var position = anchor.getBoundingClientRect();
    var center = (position.left - bounds.left + position.width / 2) / bounds.width;
    tooltip.style.setProperty('--tooltip-center', center * 100 + '%');
    tooltip.hidden = false;
    var height = tooltip.offsetHeight + 6;
    tooltip.classList.toggle('status-tooltip--above', height > window.innerHeight - bounds.bottom && height <= bounds.top);
    trigger.setAttribute('aria-describedby', tooltip.id);
    if (anchor !== trigger) anchor.classList.add('is-selected');
    activeTooltip = { tooltip: tooltip, trigger: trigger, anchor: anchor, pinned: pinned };
  }

  function dismissOnLeave(region, tooltip) {
    region.addEventListener('pointerleave', function (event) {
      if (event.pointerType === 'mouse' && activeTooltip && !activeTooltip.pinned) closeTooltip(tooltip);
    });
  }

  document.addEventListener('click', function (event) {
    if (activeTooltip && !activeTooltip.trigger.contains(event.target) && !activeTooltip.tooltip.contains(event.target)) {
      closeTooltip();
    }
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && activeTooltip) closeTooltip();
  });

  function renderServiceHelp(head, title, meta) {
    var button = element('button', 'help-icon status-service-help', '?');
    button.type = 'button';
    button.setAttribute('aria-label', meta.name + ' erklären');
    title.appendChild(button);
    var tooltip = createTooltip('status-help-' + meta.id);
    tooltip.appendChild(element('p', 'help-block', meta.description));
    head.appendChild(tooltip);
    bindHelpTooltip(button, tooltip);
  }

  function bindHelpTooltip(button, tooltip) {
    button.addEventListener('pointerenter', function (event) {
      if (event.pointerType === 'mouse') showTooltip(tooltip, button, button, false);
    });
    button.addEventListener('focus', function () {
      if (button.matches(':focus-visible')) showTooltip(tooltip, button, button, true);
    });
    button.addEventListener('click', function () {
      if (activeTooltip && activeTooltip.tooltip === tooltip && activeTooltip.pinned) closeTooltip();
      else showTooltip(tooltip, button, button, true);
    });
    button.addEventListener('blur', function () { closeTooltip(tooltip); });
    dismissOnLeave(tooltip.parentElement, tooltip);
  }

  function describePeriod(period, date) {
    var start = timeFormat.format(new Date(period.start));
    var end = berlinDate(period.end) === date ? timeFormat.format(new Date(period.end)) : '24:00';
    return (period.ongoing ? start + ' Uhr bis jetzt · dauert an' : start + '–' + end + ' Uhr')
      + ' · ' + formatDuration(period.end - period.start);
  }

  function renderDayDetails(tooltip, day) {
    tooltip.replaceChildren(element('strong', 'status-tooltip-date', formatDay(day.date)));
    if (day.state === 'none') {
      tooltip.appendChild(element('p', '', 'Für diesen Tag liegt keine Prüfung vor.'));
    } else if (day.expected !== undefined) {
      tooltip.appendChild(element('p', '', daySummary(day) + ' erfolgt.'));
      if (day.runs < day.expected) {
        var missed = day.expected - day.runs;
        tooltip.appendChild(element('p', '', missed + (missed === 1 ? ' Prüflauf ausgefallen.' : ' Prüfläufe ausgefallen.')));
      }
    } else if (!day.periods.length) {
      tooltip.appendChild(element('p', '', 'An diesem Tag wurde keine Störung aufgezeichnet.'));
    } else {
      var list = element('ul', 'status-tooltip-incidents');
      day.periods.forEach(function (period) {
        var item = element('li');
        var label = period.backup ? 'Platzanzeige aus dem Backup'
          : Object.hasOwn(CATEGORIES, period.category) ? CATEGORIES[period.category] : 'Störung';
        item.append(element('strong', '', label), element('span', '', describePeriod(period, day.date)));
        list.appendChild(item);
      });
      tooltip.appendChild(list);
    }
  }

  function renderBar(days, meta) {
    var timeline = element('div', 'status-timeline');
    var bar = element('div', 'status-bar');
    var tooltip = createTooltip('status-day-' + meta.id);
    var announcement = element('div', 'sr-only');
    announcement.setAttribute('aria-live', 'polite');
    timeline.append(bar, tooltip, announcement);
    bar.tabIndex = 0;
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Tagesverlauf für ' + meta.name + ' (mit Pfeiltasten durchgehen)');
    days.forEach(function (day, index) {
      var cell = element('span', 'status-bar-day status-bar-day--' + day.state);
      cell.dataset.index = String(index);
      cell.setAttribute('aria-hidden', 'true');
      bar.appendChild(cell);
    });

    var select = function (cell, pinned, announce) {
      renderDayDetails(tooltip, days[cell.dataset.index]);
      showTooltip(tooltip, bar, cell, pinned);
      if (announce) announcement.textContent = tooltip.innerText;
    };
    bar.addEventListener('pointerover', function (event) {
      if (event.pointerType === 'mouse' && event.target.matches('.status-bar-day')) select(event.target, false);
    });
    bar.addEventListener('click', function (event) {
      if (!event.target.matches('.status-bar-day')) return;
      if (activeTooltip && activeTooltip.anchor === event.target && activeTooltip.pinned) closeTooltip(tooltip);
      else select(event.target, true);
    });
    bar.addEventListener('focus', function () {
      if (bar.matches(':focus-visible')) select(bar.lastElementChild, true, true);
    });
    bar.addEventListener('keydown', function (event) {
      var first = window.matchMedia('(max-width: 768px)').matches ? days.length - 30 : 0;
      var last = days.length - 1;
      var index = activeTooltip && activeTooltip.trigger === bar ? Number(activeTooltip.anchor.dataset.index) : last;
      if (event.key === 'ArrowLeft') index--;
      else if (event.key === 'ArrowRight') index++;
      else if (event.key === 'Home') index = first;
      else if (event.key === 'End') index = last;
      else return;
      event.preventDefault();
      select(bar.children[Math.max(first, Math.min(last, index))], true, true);
    });
    bar.addEventListener('blur', function () { closeTooltip(tooltip); });
    dismissOnLeave(timeline, tooltip);
    return timeline;
  }

  function renderService(meta, service, history, now, unreachable) {
    var state = unreachable && meta.id !== 'supabase' ? 'unreachable' : service.state;
    var row = element('article', 'status-service status-service--' + state);
    var head = element('div', 'status-service-head');
    var title = element('div', 'status-service-title');
    title.appendChild(element('h3', 'status-service-name', meta.name));
    head.appendChild(title);
    var status = element('div', 'status-service-status');
    var checkedAt = formatMoment(service.checkedAt, now);
    if (checkedAt) status.appendChild(element('span', 'hint status-service-checked', 'Zuletzt geprüft: ' + checkedAt));
    status.appendChild(element('span', 'status-chip status-chip--' + state, STATES[state] || STATES.unknown));
    head.appendChild(status);
    renderServiceHelp(head, title, meta);
    row.appendChild(head);

    var facts = [];
    if (state === 'outage' || state === 'degraded') {
      if (service.category) facts.push(CATEGORIES[service.category] || 'Störung');
      if (service.since) facts.push('seit ' + formatMoment(service.since, now));
    }
    if (state === 'degraded') facts.push('Backup-Stand ' + formatMoment(service.backupFetchedAt, now));
    // Versand und Empfang nur aufschlüsseln, wenn E-Mail nicht betriebsbereit ist.
    if (service.parts && state !== 'operational') {
      facts.push('Versand: ' + (STATES[service.parts.send] || STATES.unknown)
        + ' · Empfang: ' + (STATES[service.parts.receive] || STATES.unknown));
    }
    // Zusatzinfos als Hinweiskasten in Zustandsfarbe; die Fehlerart steht
    // hervorgehoben vorn.
    if (facts.length) {
      var factBox = element('p', 'status-service-facts status-service-facts--' + state);
      var lead = (state === 'outage' || state === 'degraded') && service.category ? facts.shift() : null;
      if (lead) factBox.appendChild(element('strong', '', lead));
      if (facts.length) factBox.appendChild(document.createTextNode((lead ? ' · ' : '') + facts.join(' · ')));
      row.appendChild(factBox);
    }

    if (history) {
      var long = history(90), short = long.slice(-30);
      row.appendChild(renderBar(long, meta));
      var legend = element('div', 'status-bar-legend hint');
      legend.appendChild(element('span', 'status-range-long', 'vor 90 Tagen'));
      legend.appendChild(element('span', 'status-range-short', 'vor 30 Tagen'));
      var percent = element('span', 'status-bar-percent');
      percent.appendChild(element('span', 'status-range-long', formatPercent(availabilityPercent(long)) + ' verfügbar'));
      percent.appendChild(element('span', 'status-range-short', formatPercent(availabilityPercent(short)) + ' verfügbar'));
      legend.appendChild(percent);
      legend.appendChild(element('span', '', 'heute'));
      row.appendChild(legend);

    }
    return row;
  }

  function render(data, unreachable, backup) {
    var now = Date.now();
    var services = withBackup((data && data.services) || [], backup, now);
    var byId = {};
    services.forEach(function (service) { byId[service.id] = service; });
    var supabase = { id: 'supabase', state: unreachable ? 'outage' : 'operational',
      category: null, checkedAt: data && data.generatedAt };
    var result = summary(services, unreachable);
    summaryText.textContent = result.text;
    summaryPanel.dataset.statusState = result.state;
    updated.textContent = unreachable ? 'Die Statusabfrage hat nicht geantwortet. Neuer Versuch in einer Minute.'
      : 'Aktualisiert ' + formatMoment(new Date(now).toISOString(), now);

    if (activeTooltip && container.contains(activeTooltip.trigger)) closeTooltip();
    container.textContent = '';
    SERVICES.forEach(function (meta) {
      var service = meta.id === 'supabase' ? supabase : byId[meta.id] || { id: meta.id, state: 'unknown' };
      var history = unreachable ? null : meta.id === 'supabase'
        ? function (count) { return supabaseDays(data.runs, now, count); }
        : function (count) { return serviceDays(service, now, count); };
      container.appendChild(renderService(meta, service, history, now, unreachable));
    });
  }

  var loading = false;
  function load() {
    var config = window.PADEL_SUPABASE_CONFIG || {};
    if (loading || !config.url || !config.publishableKey) {
      if (!loading) render(null, true);
      return;
    }
    loading = true;
    // Die Backup-Datei liefert auch außerhalb einer Störung den gelben Verlauf.
    var backupRequest = fetch(BACKUP_URL, { cache: 'no-store' })
      .then(function (response) { return response.ok ? response.json() : null; })
      .catch(function () { return null; });
    fetch(config.url.replace(/\/$/, '') + '/rest/v1/rpc/get_public_service_status', {
      method: 'POST', cache: 'no-store',
      headers: { apikey: config.publishableKey, 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined
    }).then(function (response) {
      if (!response.ok) throw new Error('status_unavailable');
      return response.json();
    }).then(function (data) {
      if (!data || !Array.isArray(data.services)) throw new Error('status_unavailable');
      return backupRequest.then(function (backup) { render(data, false, backup); });
    }).catch(function () {
      render(null, true);
    }).finally(function () {
      loading = false;
    });
  }

  bindHelpTooltip(document.getElementById('status-measurement-button'), document.getElementById('status-measurement-tooltip'));
  load();
  window.setInterval(function () { if (document.visibilityState === 'visible') load(); }, 60000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') load(); });
})(typeof window !== 'undefined' ? window : globalThis);
