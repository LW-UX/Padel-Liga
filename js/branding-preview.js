// Angemeldete Konten können auf ihrem Gerät ein anderes Branding wählen; ohne Auswahl gilt das
// mit tools/apply-branding.mjs gesetzte Standard-Branding. Ein kleines Inline-Skript im Seitenkopf
// schaltet die gespeicherte Auswahl schon vor dem ersten Zeichnen ein und merkt sich den ursprünglichen Link.
// Die Farben je Branding dienen nur der Webseiten-Skizze auf den Designkarten im Konto und müssen zur Branding-Datei passen.
(function () {
  var STORAGE_KEY = 'padel-branding-preview';
  var MODE_KEY = 'padel-branding-mode';
  var POOL_KEY = 'padel-branding-pool';
  var BRANDINGS = [
    {
      name: 'og-design',
      label: 'OG-Design',
      colors: { bg: '#07080C', surface: '#131620', border: '#343C4E', text: '#F3F4F1', dim: '#B9BBC2', accent: '#d4f53a' }
    },
    {
      name: 'hanako-leben',
      label: 'Hanako Leben',
      colors: { bg: '#F7F4EE', surface: '#FFFFFF', border: '#E6E1D7', text: '#14303D', dim: '#4F6670', accent: '#397a98' }
    },
    {
      name: 'centre-court',
      label: 'Centre Court',
      colors: { bg: '#0E2A21', surface: '#15382C', border: '#3A6657', text: '#F5F1E4', dim: '#C8D2C6', accent: '#F0DC4E' }
    },
    {
      name: 'envidual',
      label: 'Envidual',
      colors: { bg: '#EEF6FA', surface: '#FFFFFF', border: '#A4C6D7', text: '#05171F', dim: '#0B2D3E', accent: '#1B719C' }
    },
    {
      name: 'hanako',
      label: 'Hanako',
      colors: { bg: '#F6F6F6', surface: '#FFFFFF', border: '#DCDCDC', text: '#1A1A1A', dim: '#555555', accent: '#D9672C' }
    },
    {
      name: 'headsquare',
      label: 'Headsquare',
      colors: { bg: '#0A0B1A', surface: '#121426', border: '#43465E', text: '#FFFFFF', dim: '#E3E3E3', accent: '#FF0000' }
    }
  ];

  var link = document.querySelector('link[rel="stylesheet"][href*="branding/"]');
  var publishedHref = link && (link.dataset.publishedHref || link.getAttribute('href'));
  var match = publishedHref && publishedHref.match(/^(.*branding\/)([a-z0-9-]+)\.css/);
  if (!match) return;
  var basePath = match[1];
  var publishedName = match[2];
  var themeColor = document.querySelector('meta[name="theme-color"]');
  var publishedThemeColor = themeColor && themeColor.getAttribute('content');

  function isKnown(name) {
    return BRANDINGS.some(function (branding) { return branding.name === name; });
  }

  function readStored() {
    try { return window.localStorage.getItem(STORAGE_KEY); } catch (error) { return null; }
  }

  function writeStored(name) {
    try {
      if (name === publishedName) window.localStorage.removeItem(STORAGE_KEY);
      else window.localStorage.setItem(STORAGE_KEY, name);
    } catch (error) { /* Ohne Speicher gilt die Vorschau nur bis zum Neuladen. */ }
  }

  function readRandomMode() {
    try { return window.localStorage.getItem(MODE_KEY) === 'random'; } catch (error) { return false; }
  }

  // Ohne gespeicherte Teilauswahl wechselt der Random-Modus zwischen allen Designs, auch künftigen.
  function readPool() {
    var stored = '';
    try { stored = window.localStorage.getItem(POOL_KEY) || ''; } catch (error) { /* Dann gelten alle Designs. */ }
    var pool = stored.split(',').filter(isKnown);
    return pool.length ? pool : allNames();
  }

  function writeRandomMode(name) {
    try {
      // Im Random-Modus wird auch das veröffentlichte Design gespeichert, damit es beim Navigieren erhalten bleibt.
      window.localStorage.setItem(STORAGE_KEY, name);
      if (selection.length === BRANDINGS.length) window.localStorage.removeItem(POOL_KEY);
      else window.localStorage.setItem(POOL_KEY, selection.join(','));
      window.localStorage.setItem(MODE_KEY, 'random');
    } catch (error) { /* Ohne Speicher gilt der Modus nur bis zum Neuladen. */ }
  }

  function clearRandomMode() {
    try {
      window.localStorage.removeItem(MODE_KEY);
      window.localStorage.removeItem(POOL_KEY);
    } catch (error) { /* Der lokale Zustand gilt trotzdem. */ }
  }

  function allNames() {
    return BRANDINGS.map(function (branding) { return branding.name; });
  }

  function pickDifferent(name) {
    var choices = selection.filter(function (choice) { return choice !== name; });
    return choices[Math.floor(Math.random() * choices.length)];
  }

  function apply(name) {
    var target = isKnown(name) ? name : publishedName;
    var href = target === publishedName ? publishedHref : basePath + target + '.css';
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
    if (!themeColor) return;
    if (target === publishedName) {
      themeColor.setAttribute('content', publishedThemeColor);
      return;
    }
    var colors = BRANDINGS.filter(function (branding) { return branding.name === target; })[0].colors;
    themeColor.setAttribute('content', colors.bg);
  }

  function readCurrent() {
    return isKnown(readStored()) ? readStored() : publishedName;
  }

  // Skripte, die Branding-Werte einmalig auslesen (etwa Diagramme), zeichnen nach diesem Ereignis neu.
  // Es folgt erst auf das Laden des Stylesheets, weil die neuen Werte vorher noch nicht gelten.
  link.addEventListener('load', function () {
    window.dispatchEvent(new CustomEvent('padel:branding-change'));
  });

  // Andere Tabs und die eingebettete Detailansicht der Tippseite folgen der Auswahl ohne Neuladen.
  window.addEventListener('storage', function (event) {
    if (event.key !== STORAGE_KEY && event.key !== MODE_KEY && event.key !== POOL_KEY && event.key !== null) return;
    readState();
    apply(current);
  });

  var current, randomMode, selection;
  function readState() {
    current = readCurrent();
    randomMode = readRandomMode();
    selection = randomMode ? readPool() : [current];
  }
  readState();
  apply(current);

  window.PadelBrandingPreview = {
    brandings: BRANDINGS,
    publishedName: publishedName,
    current: function () { return current; },
    isRandom: function () { return randomMode; },
    isSelected: function (name) { return selection.includes(name); },
    select: function (name) {
      current = isKnown(name) ? name : publishedName;
      randomMode = false;
      selection = [current];
      clearRandomMode();
      writeStored(current);
      apply(current);
    },
    // Ab zwei gewählten Designs gilt der Random-Modus, bei einem ist es fest. Das letzte lässt sich nicht abwählen.
    toggle: function (name, selected) {
      if (!isKnown(name) || selected === selection.includes(name)) return;
      if (!selected && selection.length === 1) return;
      selection = allNames().filter(function (choice) {
        return choice === name ? selected : selection.includes(choice);
      });
      if (selection.length === 1) {
        this.select(selection[0]);
        return;
      }
      if (selected) current = name;
      else if (current === name) current = pickDifferent(name);
      randomMode = true;
      writeRandomMode(current);
      apply(current);
    },
    selectRandom: function () {
      selection = allNames();
      current = pickDifferent(current);
      randomMode = true;
      writeRandomMode(current);
      apply(current);
    },
    reset: function () {
      if (!randomMode && current === publishedName && !readStored()) return;
      this.select(publishedName);
    }
  };
})();
