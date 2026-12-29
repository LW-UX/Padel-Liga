// Lässt Zahlen nach einem Neurendern vom alten zum neuen Wert zählen statt zu springen.
// Nutzung: PadelNumberMotion.update(rootElement, () => render(), { ignore: '.hint' });
// `ignore` nimmt zusätzliche Bereiche aus, z. B. kleine Unterzeilen.
(function () {
  const DURATION_MS = 650;
  const SKIP_SELECTOR = 'a, .stat-match-link, input, select, option, textarea, script, style, svg, canvas, time, [data-number-motion="off"]';
  const ANCHOR_SELECTOR = '[data-motion-key], [data-ranking-entry], [data-player-profile-id]';
  const NUMBER_PATTERN = /([+\-−±]?)(\d+(?:[.,]\d+)*)/g;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');

  function parseNumberToken(sign, digits, before, after) {
    if (/[\d:/.]/.test(before) || /^[:/.]\d?/.test(after)) return null;
    let style;
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(digits) || /^\d+,\d+$/.test(digits)) {
      style = { decimal: ',', group: '.' };
    } else if (/^\d+(\.\d+)?$/.test(digits)) {
      style = { decimal: '.', group: '' };
    } else {
      return null;
    }
    const [integer, fraction = ''] = digits.split(style.decimal);
    const magnitude = Number(`${integer.replaceAll(style.group || '\u0000', '')}.${fraction || 0}`);
    if (!Number.isFinite(magnitude)) return null;
    // Ein Bindestrich direkt nach einem Wort (z. B. „Top-4“) ist kein Vorzeichen.
    const realSign = sign && /[\p{L}\d]/u.test(before) ? '' : sign;
    const negative = realSign === '-' || realSign === '−';
    return {
      prefix: sign && !realSign ? sign : '',
      value: negative ? -magnitude : magnitude,
      decimals: fraction.length,
      hasGrouping: digits.includes(style.group) && style.group !== '',
      plus: realSign === '+',
      plusMinus: realSign === '±',
      minus: negative ? realSign : '',
      style
    };
  }

  // Uhrzeiten zählen nur in ausdrücklich markierten Elementen, damit Ergebnisse wie 6:4 unverändert bleiben.
  function tokenizeTime(text) {
    const match = text.match(/^(\s*)(\d{1,2}):(\d{2})(\s*)$/);
    if (!match) return null;
    const [, before, hours, minutes, after] = match;
    return {
      template: '#time',
      parts: [before, after],
      numbers: [{ time: true, padHours: hours.length === 2, value: Number(hours) * 60 + Number(minutes), decimals: 0 }]
    };
  }

  // Zerlegt einen Text in feste Textteile und zählbare Zahlen.
  function tokenize(text) {
    const parts = [];
    const numbers = [];
    let lastIndex = 0;
    for (const match of text.matchAll(NUMBER_PATTERN)) {
      const [whole, sign, digits] = match;
      const before = text[match.index - 1] || '';
      const after = text.slice(match.index + whole.length, match.index + whole.length + 2);
      const token = parseNumberToken(sign, digits, before, after);
      if (!token) continue;
      parts.push(text.slice(lastIndex, match.index) + token.prefix);
      numbers.push(token);
      lastIndex = match.index + whole.length;
    }
    if (!numbers.length) return null;
    parts.push(text.slice(lastIndex));
    return { template: parts.join('#'), parts, numbers };
  }

  function getPath(node, stop) {
    const steps = [];
    let current = node;
    while (current && current !== stop) {
      const parent = current.parentNode;
      if (!parent) break;
      const siblings = Array.from(parent.childNodes).filter(child => child.nodeType === current.nodeType);
      steps.push(`${current.nodeName}${siblings.indexOf(current)}`);
      current = parent;
    }
    return steps.reverse().join('/');
  }

  function getKeys(textNode, root) {
    const positional = getPath(textNode, root);
    const anchor = textNode.parentElement?.closest(ANCHOR_SELECTOR);
    if (!anchor || !root.contains(anchor) || anchor === root) return { positional, anchored: null };
    const anchorId = anchor.dataset.motionKey || anchor.dataset.rankingEntry || anchor.dataset.playerProfileId;
    const container = anchor.parentElement?.closest('[id]');
    return {
      positional,
      anchored: `${container && root.contains(container) ? container.id : ''}|${anchorId}|${getPath(textNode, anchor)}`
    };
  }

  function collect(root, ignore) {
    const entries = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!/\d/.test(node.nodeValue) || node.parentElement?.closest(SKIP_SELECTOR)) continue;
      if (ignore && node.parentElement?.closest(ignore)) continue;
      const parsed = node.parentElement?.closest('[data-number-motion="time"]')
        ? tokenizeTime(node.nodeValue)
        : tokenize(node.nodeValue);
      if (parsed) entries.push({ node, parsed, ...getKeys(node, root) });
    }
    return entries;
  }

  function capture(roots, ignore) {
    return roots.map(root => {
      const anchored = new Map();
      const positional = new Map();
      collect(root, ignore).forEach(entry => {
        if (entry.anchored) anchored.set(entry.anchored, entry.parsed);
        positional.set(entry.positional, entry.parsed);
      });
      return { root, anchored, positional };
    });
  }

  function formatValue(value, from, to) {
    if (to.time) {
      const total = Math.round(value);
      const hours = String(Math.floor(total / 60));
      return `${to.padHours ? hours.padStart(2, '0') : hours}:${String(total % 60).padStart(2, '0')}`;
    }
    // Während des Zählens bleiben Nachkommastellen sichtbar, damit z. B. 5,5 → 5 nicht über 6 läuft.
    const decimals = Math.max(from.decimals, to.decimals);
    const style = { ...to.style, decimal: to.decimals ? to.style.decimal : from.decimals ? from.style.decimal : to.style.decimal };
    const rounded = Number(Math.abs(value).toFixed(decimals));
    let [integer, fraction] = rounded.toFixed(decimals).split('.');
    // Tausenderpunkt bleibt erhalten, solange er nicht mit dem Dezimalzeichen verwechselt werden kann.
    const group = to.hasGrouping ? to.style.group : from.hasGrouping ? from.style.group : '';
    if (group && (group !== style.decimal || !decimals)) integer = integer.replace(/\B(?=(\d{3})+(?!\d))/g, group);
    const digits = fraction ? `${integer}${style.decimal}${fraction}` : integer;
    if (rounded === 0) return (to.plusMinus || from.plusMinus) ? `±${digits}` : digits;
    if (value < 0) return `${to.minus || from.minus || '-'}${digits}`;
    return (to.plus || from.plus) ? `+${digits}` : digits;
  }

  const easeOutCubic = progress => 1 - (1 - progress) ** 3;

  function animate(snapshots, ignore, getPreviousText) {
    const animations = [];
    snapshots.forEach(({ root, anchored, positional }) => {
      if (!root.isConnected) return;
      collect(root, ignore).forEach(entry => {
        // Werte mit Spielerbezug zählen nur vom eigenen alten Wert, nie von dem eines anderen Spielers.
        const visible = entry.anchored ? anchored.get(entry.anchored) : positional.get(entry.positional);
        const previous = visible ?? (getPreviousText && tokenize(getPreviousText(entry.node.parentElement) ?? ''));
        if (!previous || previous.template !== entry.parsed.template) return;
        const pairs = entry.parsed.numbers.map((to, index) => ({ from: previous.numbers[index], to }));
        if (pairs.every(({ from, to }) => from.value === to.value)) return;
        animations.push({ node: entry.node, finalText: entry.node.nodeValue, parts: entry.parsed.parts, pairs });
      });
    });
    if (!animations.length) return;

    const render = progress => animations.forEach(animation => {
      if (!animation.node.isConnected) return;
      animation.node.nodeValue = animation.parts.reduce((text, part, index) => {
        const pair = animation.pairs[index - 1];
        const value = pair.from.value + (pair.to.value - pair.from.value) * progress;
        return text + formatValue(value, pair.from, pair.to) + part;
      });
    });

    render(0);
    let start = null;
    const step = now => {
      start ??= now;
      const progress = Math.min(1, Math.max(0, (now - start) / DURATION_MS));
      if (progress >= 1) {
        animations.forEach(animation => {
          if (animation.node.isConnected) animation.node.nodeValue = animation.finalText;
        });
        return;
      }
      render(easeOutCubic(progress));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function toRoots(target) {
    const list = Array.isArray(target) ? target : [target];
    return list
      .map(item => typeof item === 'string' ? document.querySelector(item) : item)
      .filter(Boolean);
  }

  // Merkt die sichtbaren Zahlen, rendert neu und lässt geänderte Zahlen zum Ziel laufen.
  // `getPreviousText` kann für neue Elemente einen vorher nicht sichtbaren Zahlenwert liefern.
  function update(target, renderFn, { ignore = '', getPreviousText } = {}) {
    if (reducedMotion?.matches) return renderFn();
    const snapshots = capture(toRoots(target), ignore);
    const result = renderFn();
    animate(snapshots, ignore, getPreviousText);
    return result;
  }

  window.PadelNumberMotion = Object.freeze({ update });
})();
