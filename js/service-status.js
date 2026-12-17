// Öffentliche Statusseite: lädt den Zustand der Dienste und zeichnet den
// Verlauf je Kalendertag (Berliner Zeit). Die Berechnungen sind reine
// Funktionen und werden auch von den Tests verwendet.
(function (root) {
  'use strict';

  var DAY_MS = 24 * 60 * 60 * 1000;
  var HOUR_MS = 60 * 60 * 1000;
  var RUN_HOURS = [7, 11, 15];
  var SERVICES = [
    { id: 'website', name: 'Website', description: 'Erreichbarkeit von padelliga.envidual.com' },
    { id: 'supabase', name: 'Datenbank und Konten', description: 'Supabase: Spieldaten, Anmeldung und Tipps' },
    { id: 'court_availability', name: 'Freie Plätze', description: 'Platzverfügbarkeit bei Playtomic' },
    { id: 'court_access', name: 'Hallencode', description: 'Abruf der Zugangscodes bei Playtomic' },
    { id: 'outlook', name: 'Outlook-Kalender', description: 'Abgleich der Spielerkalender bei der Platzsuche' },
    { id: 'mail', name: 'E-Mail', description: 'Versand der Benachrichtigungen und Eingang der Buchungsmails' }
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

  function overlap(incident, start, end, now) {
    var from = Date.parse(incident.start);
    var to = incident.end ? Date.parse(incident.end) : now;
    if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
    return Math.max(0, Math.min(to, end) - Math.max(from, start));
  }

  // Tageszustand aus Störungszeiträumen: grün ohne Störung, gelb unter einer
  // Stunde Störung oder bei Backup-Zeit, rot ab einer Stunde, grau ohne Prüfung.
  function serviceDays(service, now, count) {
    var observed = {};
    (service.observedDays || []).forEach(function (date) { observed[String(date).slice(0, 10)] = true; });
    var sum = function (list, day) {
      return (list || []).reduce(function (total, incident) { return total + overlap(incident, day.start, day.end, now); }, 0);
    };
    return dayList(now, count).map(function (day) {
      var outage = sum(service.incidents, day);
      var degraded = sum(service.degradedIncidents, day);
      var state = !observed[day.date] && outage === 0 && degraded === 0 ? 'none'
        : outage >= HOUR_MS ? 'major' : outage > 0 || degraded > 0 ? 'minor' : 'ok';
      return { date: day.date, state: state, outageMs: outage, degradedMs: degraded,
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

  var dayFormat = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: 'numeric', month: 'short' });
  var timeFormat = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  var dateTimeFormat = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  function formatMoment(value, now) {
    var ms = Date.parse(value);
    if (!Number.isFinite(ms)) return '';
    return berlinDate(ms) === berlinDate(now) ? 'heute ' + timeFormat.format(new Date(ms)) + ' Uhr'
      : dateTimeFormat.format(new Date(ms)) + ' Uhr';
  }

  function dayLabel(day) {
    var label = dayFormat.format(new Date(berlinTime(day.date) + 12 * HOUR_MS));
    if (day.state === 'none') return label + ': keine Prüfung';
    if (day.expected !== undefined) {
      return label + ': ' + day.runs + ' von ' + day.expected + (day.expected === 1 ? ' Prüflauf' : ' Prüfläufen');
    }
    var parts = [];
    if (day.outageMs) parts.push('Störung ' + formatDuration(day.outageMs));
    if (day.degradedMs) parts.push('Backup ' + formatDuration(day.degradedMs));
    return label + ': ' + (parts.length ? parts.join(', ') : 'keine Störung');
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
  var summaryText = document.querySelector('[data-status-summary]');
  var summaryDot = document.querySelector('[data-status-summary-dot]');
  var updated = document.querySelector('[data-status-updated]');
  if (!container) return;

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderBar(days, labelId) {
    var bar = element('div', 'status-bar');
    bar.tabIndex = 0;
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-describedby', labelId);
    days.forEach(function (day, index) {
      var cell = element('span', 'status-bar-day status-bar-day--' + day.state);
      cell.dataset.index = String(index);
      cell.title = dayLabel(day);
      bar.appendChild(cell);
    });
    return bar;
  }

  function renderService(meta, service, history, now, unreachable) {
    var state = unreachable && meta.id !== 'supabase' ? 'unreachable' : service.state;
    var row = element('article', 'status-service status-service--' + state);
    var head = element('div', 'status-service-head');
    var titles = element('div', 'status-service-titles');
    titles.appendChild(element('h3', 'status-service-name', meta.name));
    titles.appendChild(element('p', 'hint', meta.description));
    head.appendChild(titles);
    head.appendChild(element('span', 'status-chip status-chip--' + state, STATES[state] || STATES.unknown));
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
      var labelId = 'status-day-' + meta.id;
      // Links der gewählte Tag, rechts die letzte Prüfung.
      var metaRow = element('div', 'status-service-meta hint');
      var detail = element('span', 'status-bar-detail', dayLabel(long[long.length - 1]));
      detail.id = labelId;
      detail.setAttribute('aria-live', 'polite');
      metaRow.appendChild(detail);
      if (service.checkedAt) metaRow.appendChild(element('span', '', 'zuletzt geprüft ' + formatMoment(service.checkedAt, now)));
      row.appendChild(metaRow);
      var bar = renderBar(long, labelId);
      row.appendChild(bar);
      var legend = element('div', 'status-bar-legend hint');
      legend.appendChild(element('span', 'status-range-long', 'vor 90 Tagen'));
      legend.appendChild(element('span', 'status-range-short', 'vor 30 Tagen'));
      var percent = element('span', 'status-bar-percent');
      percent.appendChild(element('span', 'status-range-long', formatPercent(availabilityPercent(long)) + ' verfügbar'));
      percent.appendChild(element('span', 'status-range-short', formatPercent(availabilityPercent(short)) + ' verfügbar'));
      legend.appendChild(percent);
      legend.appendChild(element('span', '', 'heute'));
      row.appendChild(legend);

      var selected = long.length - 1;
      var mark = function (index) {
        Array.prototype.forEach.call(bar.children, function (cell, cellIndex) {
          cell.classList.toggle('is-selected', cellIndex === index);
        });
      };
      var select = function (index) {
        selected = Math.max(0, Math.min(long.length - 1, index));
        detail.textContent = dayLabel(long[selected]);
        mark(selected);
      };
      // Ohne Zeiger oder Fokus zeigt die Zeile wieder heute, ohne Markierung.
      var reset = function () {
        selected = long.length - 1;
        detail.textContent = dayLabel(long[selected]);
        mark(-1);
      };
      var fromPointer = function (event) {
        var cell = event.target.closest && event.target.closest('.status-bar-day');
        if (cell) select(Number(cell.dataset.index));
      };
      bar.addEventListener('pointerover', fromPointer);
      bar.addEventListener('pointerdown', fromPointer);
      bar.addEventListener('keydown', function (event) {
        var firstVisible = window.matchMedia('(max-width: 768px)').matches ? long.length - 30 : 0;
        if (event.key === 'ArrowLeft') select(Math.max(firstVisible, selected - 1));
        else if (event.key === 'ArrowRight') select(selected + 1);
        else if (event.key === 'Home') select(firstVisible);
        else if (event.key === 'End') select(long.length - 1);
        else return;
        event.preventDefault();
      });
      bar.addEventListener('pointerleave', function (event) {
        if (event.pointerType === 'mouse') reset();
      });
      bar.addEventListener('blur', reset);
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
    summaryDot.className = 'status-summary-dot status-summary-dot--' + result.state;
    updated.textContent = unreachable ? 'Die Statusabfrage hat nicht geantwortet. Neuer Versuch in einer Minute.'
      : 'Aktualisiert ' + formatMoment(new Date(now).toISOString(), now);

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

  load();
  window.setInterval(function () { if (document.visibilityState === 'visible') load(); }, 60000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') load(); });
})(typeof window !== 'undefined' ? window : globalThis);
