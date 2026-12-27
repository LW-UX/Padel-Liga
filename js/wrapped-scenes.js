// Szenen des PadelLiga Wrapped. Zeiten innerhalb einer Fläche (--at) zählen ab ihrem Erscheinen (--start).
(() => {
  const COVER = 1000;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const players = new Map((window.PADEL_PLAYERS || []).map(player => [player.id, player]));
  const images = window.PadelPlayerImages;
  const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

  const escapeHtml = value => String(value ?? '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
  const plainName = id => players.get(id)?.name || 'Gast';
  const nameOf = id => escapeHtml(plainName(id));
  const namesOf = ids => ids.map(nameOf).join(' &amp; ');
  const monthsOf = best => new Intl.ListFormat('de').format(best.map(({ month }) => MONTHS[month - 1])).replace(' und ', ' & ');
  const number = value => value.toLocaleString('de-DE', { maximumFractionDigits: 1 });
  const decimal = value => value.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const at = ms => `--at:${Math.round(ms)}ms`;
  const range = length => Array.from({ length }, (_, index) => index);
  const portrait = (id, emoji = '🎾') => `<span class="portrait"><img alt="" ${images.attributes(id)}><span aria-hidden="true"${images.fallbackAttribute(id)}>${players.get(id)?.profileEmoji || emoji}</span></span>`;
  const formatDate = date => `${Number(date.slice(8))}. ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
  const formatTime = minutes => `${Math.floor(minutes / 60)}:${String(Math.round(minutes % 60)).padStart(2, '0')} Uhr`;

  // Rollende Ziffern wie bei einem Zählwerk: Jede Stelle ist ein Streifen, der nur verschoben wird.
  // Die Einerstelle beginnt, höhere Stellen kommen nach und nach dazu, alle rasten gemeinsam ein.
  function roll(value, start = 0, duration = 1800) {
    const digits = [...String(value)].map(Number);
    const last = digits.length - 1;
    return `<span class="roll" role="img" aria-label="${value}" style="--places:${last};--for:${duration}ms;${at(start)}">${digits.map((digit, index) => {
      const steps = 10 * Math.min(index, 3) + digit || 10;
      const wait = last ? 0.6 * (last - index) / last : 0;
      return `<span aria-hidden="true"><span style="--wait:${wait.toFixed(2)};--end:${(-100 * steps / (steps + 1)).toFixed(4)}%">${range(steps + 1).map(step => `<i>${step ? step % 10 : ''}</i>`).join('')}</span></span>`;
    }).join('')}</span>`;
  }

  // Ergebnisse sind aus Sicht von Team 1 gespeichert; gezeigt wird die Sicht des genannten Teams.
  const flip = (set, team) => team ? `${set[1]}:${set[0]}` : `${set[0]}:${set[1]}`;
  const score = (match, team) => `<span class="score">${match.sets.map(set => `<span>${flip(set, team)}</span>`).join('')}</span>${match.tiebreak
    ? `<span class="decider">Match-Tiebreak ${flip(match.tiebreak, team)}</span>` : ''}`;
  const plainScore = (match, team) => match.sets.map(set => flip(set, team)).join('  ') + (match.tiebreak ? ` (${flip(match.tiebreak, team)})` : '');

  const STICKERS = {
    racket: '<g stroke="#fff" stroke-width="16" stroke-linejoin="round"><path d="M50 8c26 0 40 18 40 42 0 26-18 38-30 46v42H40V96C28 88 10 76 10 50 10 26 24 8 50 8z"/></g><path fill="#07080C" d="M50 8c26 0 40 18 40 42 0 26-18 38-30 46v42H40V96C28 88 10 76 10 50 10 26 24 8 50 8z"/><g fill="#d4f53a"><circle cx="34" cy="38" r="5"/><circle cx="50" cy="32" r="5"/><circle cx="66" cy="38" r="5"/><circle cx="34" cy="56" r="5"/><circle cx="50" cy="50" r="5"/><circle cx="66" cy="56" r="5"/><circle cx="50" cy="68" r="5"/></g><path fill="#FF7A45" d="M40 112h20v26H40z"/>',
    ball: '<circle cx="50" cy="50" r="42" fill="#d4f53a" stroke="#fff" stroke-width="8"/><path d="M20 22c18 16 18 40 0 56M80 22c-18 16-18 40 0 56" fill="none" stroke="#07080C" stroke-width="5"/>',
    trophy: '<g stroke="#fff" stroke-width="14" stroke-linejoin="round"><path d="M26 12h48v28c0 20-10 30-24 30S26 60 26 40z"/><path d="M44 68h12v14H44zM30 80h40v12H30z"/></g><path d="M26 22H12c0 18 6 26 18 27M74 22h14c0 18-6 26-18 27" fill="none" stroke="#fff" stroke-width="18"/><path d="M26 22H12c0 18 6 26 18 27M74 22h14c0 18-6 26-18 27" fill="none" stroke="#FFD000" stroke-width="7"/><path fill="#FFD000" d="M26 12h48v28c0 20-10 30-24 30S26 60 26 40z"/><path fill="#C97B2E" d="M44 68h12v14H44zM30 80h40v12H30z"/>'
  };
  const stickerSvg = name => `<svg viewBox="0 0 100 ${name === 'racket' ? 146 : 100}">${STICKERS[name]}</svg>`;
  const sticker = (name, style) => `<span class="sticker" aria-hidden="true" style="${style}">${stickerSvg(name)}</span>`;

  // --- Übergänge: Jede Fläche wird von einem Element hereingetragen, dessen Linien danach im Hintergrund weiterlaufen.
  const lines = paths => paths.map((d, index) => `<path pathLength="1" style="--i:${index}" d="${d}"/>`).join('');
  const canvas = content => `<svg viewBox="0 0 100 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${content}</svg>`;
  const mesh = range(16).flatMap(index => [`M${index * 20 - 200} 0l200 200`, `M${index * 20} 0l-200 200`]);
  const net = range(46).flatMap(index => [`M${index * 20 - 500} -100l400 400`, `M${index * 20 - 300} -100l-400 400`]);
  const court = x => `M${x} 14h76v172h-76ZM${x} 54h76M${x} 146h76M${x + 38} 54v92`;
  // beyond: dieselben Linien im Maßstab der Karte, aber über das ganze Fenster; nur auf dem Desktop sichtbar.
  // Pinsel und Netz zeichnen dort auch auf der Karte die ganze Bahn, damit beide Ebenen im selben Takt laufen.
  const stroke = 'M-340 40C-300 -30 -250 60 -240 120S-170 210 -150 120S-120 -10 -80 40S-40 196 -10 158C20 120 48 196 60 150S20 96 44 74S108 96 92 44S30 34 34 8S70 -10 78 -14C94 -22 128 -10 134 40S100 150 140 168S200 90 216 50S280 20 290 90S320 190 380 150';
  const WIPES = {
    brush: { cover: canvas(lines(['M-30 0L130 24L-30 48L130 72L-30 96L130 120L-30 144L130 168L-30 192L130 216'])), trace: ['M-10 158C20 120 48 196 60 150S20 96 44 74S108 96 92 44S30 34 34 8S70-10 78-14', stroke], beyond: [stroke] },
    ball: { cover: `<div class="ball-x"><div class="ball-y">${stickerSvg('ball')}</div></div>`, trace: ['M-14 176Q6 80 26 176Q46 108 64 176Q80 132 106 176', 'M18 180h16M56 180h16M98 180h16'],
      beyond: ['M-340 60Q-290 -60 -226 176Q-170 -20 -116 176Q-64 40 -14 176Q6 80 26 176Q46 108 64 176Q80 132 106 176Q128 138 150 176Q170 148 190 176Q206 158 222 176H400', 'M-236 180h20M-126 180h20M-24 180h20M98 180h16M142 180h16M182 180h16'] },
    net: { cover: canvas(lines(mesh)) + canvas(lines(net)), trace: mesh, beyond: net },
    tiles: { cover: range(50).map(index => `<i style="--i:${(index % 5) + Math.floor(index / 5)}"></i>`).join(''), trace: ['M12 14H88V186H12Z', 'M4 100H96', 'M12 54H88M12 146H88', 'M50 54V146'], beyond: ['M4 100H-340M96 100H440', ...[-80, 104, -172, 196, -264, 288].map(court)] }
  };
  const WIPE_ORDER = ['brush', 'ball', 'net', 'tiles'];
  const COLORS = ['yellow', 'dark', 'blue', 'coral', 'violet'];

  // Farbe und Übergang ergeben sich aus der Reihenfolge, damit Nachbarn auch bei entfallenen Szenen verschieden sind.
  function finish(scenes) {
    let position = 0;
    let bar = '#fff';
    // Ohne Bewegung wird jede Fläche zu einer eigenen Szene, damit kein Zwischenbild verloren geht.
    const list = scenes.filter(Boolean).flatMap(scene => reducedMotion.matches ? scene.panels.map(({ html }) => ({ ...scene, panels: [{ at: 0, html }] })) : scene);
    return list.map(scene => {
      const colors = [[0, bar]];
      const html = scene.panels.map((panel, index) => {
        // Die Endkarte steht nie auf Schwarz, weil dunkle Karten dort ihren Rand verlieren.
        const color = COLORS[(position % COLORS.length) + (scene.card && position % COLORS.length === 1 ? 1 : 0)];
        const wipe = WIPE_ORDER[position % WIPE_ORDER.length];
        position += 1;
        bar = color === 'dark' ? '#fff' : '#07080C';
        colors.push([(panel.at + COVER - 300) / (scene.seconds * 10), bar]);
        const next = scene.panels[index + 1];
        const beyond = `<div class="beyond beyond-${wipe} ${color}" aria-hidden="true">${canvas(lines(WIPES[wipe].beyond))}${panel.beyond || ''}</div>`;
        const cover = `<div class="wipe wipe-${wipe} ${color}" aria-hidden="true">${WIPES[wipe].cover}</div>`;
        const section = `<section class="panel ${color} enter-${wipe}"><div class="trace" aria-hidden="true">${canvas(lines(WIPES[wipe].trace))}</div>${panel.html}</section>`;
        return `<div class="layer" style="--start:${panel.at + COVER}ms${next ? `;--end:${next.at}ms` : ''}">${beyond}${wipe === 'ball' ? section + cover : cover + section}</div>`;
      }).join('');
      const frames = colors.map(([percent, color]) => `${percent}%{color:${color}}`).join('');
      return { ...scene, html: `<style>@keyframes bar-color{${frames}}</style>${html}` };
    });
  }
  // stops: Zeitpunkte, an denen ein Bild fertig aufgebaut ist; ein Tipp springt zum jeweils nächsten.
  const single = (seconds, stop, html, extra = {}) => ({ seconds: seconds + COVER / 1000, stops: [stop + COVER], panels: [{ at: 0, html }], ...extra });

  // --- Gemeinsame Szenen
  // Persönliche Anekdoten ersetzen „0 Trainings“.
  const ANECDOTES = { irene_w: [2, 'gebrochene Knochen'] };
  function minutes(totals, title, anecdote) {
    const facts = [[totals.matches, totals.matches === 1 ? 'Partie' : 'Partien'], !totals.trainings && anecdote || [totals.trainings, totals.trainings === 1 ? 'Training' : 'Trainings'], [totals.sets, 'Sätze'], [totals.games, 'Spiele']];
    return single(11.5, 5600, `
      <p class="lead rise" style="${at(3700)}">${title}</p>
      <h2 class="huge pop grow">${roll(totals.minutes, 100, 3100)}</h2>
      <p class="headline small rise" style="${at(3850)}">Minuten auf dem Court</p>
      <div class="facts">${facts.map(([value, label], index) => `<p class="note rise" style="${at(4500 + index * 160)}"><strong>${value}</strong>${label}</p>`).join('')}</div>`);
  }

  // Bei Gleichstand sind alle Monate hervorgehoben. Die Walze zeigt sieben Zeilen und hält so, dass der Block mittig steht.
  function month(best) {
    const after = (from, { month }) => (month - from.month + 12) % 12;
    const [first, span] = best.map(entry => [entry, Math.max(...best.map(other => after(entry, other)))]).sort((one, two) => one[1] - two[1])[0];
    const top = Math.max(0, 3 - Math.floor(span / 2));
    const target = 24 + first.month - 1;
    const hits = best.map(entry => after(first, entry));
    const mask = range(7).map(row => `rgb(0 0 0 / ${hits.includes(row - top) ? 1 : 0.28}) ${(row / 7 * 100).toFixed(3)}% ${((row + 1) / 7 * 100).toFixed(3)}%`).join(',');
    const names = best.map(entry => MONTHS[entry.month - 1]);
    // Bei nur einem Einsatz je Monat sticht nichts heraus.
    const once = best[0].matches + best[0].trainings === 1;
    const teaser = once ? (best.length > 1 ? 'Das waren deine Padel-Monate …' : 'Das war dein Padel-Monat …')
      : best.length > 1 ? `${['', '', 'Zwei', 'Drei', 'Vier'][best.length] || 'Einige'} Monate stachen heraus …` : 'Ein Monat stach heraus …';
    const facts = ({ matches, trainings }) => [[matches, matches === 1 ? 'Partie' : 'Partien'], [trainings, trainings === 1 ? 'Training' : 'Trainings']]
      .filter(([value]) => value).map(([value, label]) => `<p class="lead"><strong>${value}</strong> ${label}</p>`).join('');
    const entries = best.map((entry, index) => `<h3 class="headline${best.length > 2 ? ' small' : ''}">${names[index]}</h3>${best.length > 1 ? `<div class="tally">${facts(entry)}</div>` : facts(entry)}`).join('');
    // Auf dem Desktop läuft der Monatsname neben der Karte weiter: lead Wörter davor, der Rest danach.
    const rows = (words, lead) => `<div class="month-rows" style="--words:${words};--lead:${lead}" aria-hidden="true">${range(3).map(index => `<p style="${at(5300 + index * 90)}"><span>${`${names[index % names.length]}&nbsp;`.repeat(words)}</span></p>`).join('')}</div>`;
    const scene = single(12, 6900, `
      <h2 class="headline beat center" style="--until:1900ms"><span class="block rise">${teaser}</span></h2>
      <div class="reel beat" style="--until:5300ms;--rows:${mask}" aria-hidden="true"><div style="--to:${top - target}">${range(target + 8).map(index => `<span${hits.includes(index - target) ? ' class="hit"' : ''}>${MONTHS[index % 12]}</span>`).join('')}</div></div>
      ${rows(5, 0)}
      <div class="ticket stamp" style="${at(5700)}"><p class="note">${best.length > 1 ? 'Aktivste Monate' : 'Aktivster Monat'}</p>${entries}</div>`);
    scene.panels[0].beyond = rows(14, 5);
    return scene;
  }

  const STEP = 4000;
  // Karten nacheinander, danach die Übersicht. entries stehen in Reihenfolge Platz 1 bis 3.
  function countdown(title, entries) {
    const order = [...entries].reverse();
    const panels = order.map((entry, index) => ({
      at: index * STEP, html: `
        <p class="lead">${title}</p>
        ${entries.length > 1 ? `<p class="rank stamp pop" style="${at(150)}">#${entries.indexOf(entry) + 1}</p>` : ''}
        <div class="disc stamp" style="--tilt:0deg;${at(450)}"><span class="faces">${entry.faces.map(id => portrait(id)).join('')}</span><div class="big">${entry.result}</div><span class="note">${entry.date}</span></div>
        <p class="lead rise" style="${at(1000)}">${entry.text}</p>`
    }));
    const stops = order.map((_, index) => index * STEP + COVER + 1700);
    if (entries.length === 1) return { seconds: 8, stops, panels };
    const last = order.length * STEP;
    panels.push({
      at: last, html: `<h2 class="headline small rise">${title}</h2>
        <ol class="board">${entries.map((entry, index) => `<li class="rise" style="${at(250 + index * 160)}"><b>${index + 1}</b><div><div class="mid">${entry.result}</div><span class="note">${entry.short}</span></div></li>`).join('')}</ol>`
    });
    return { seconds: (last + COVER + 6500) / 1000, stops: [...stops, last + COVER + 1200], panels };
  }

  const ICONS = {
    'favoritenschreck': ['Favoriten', 'schreck', 'Du gewinnst, wenn keiner damit rechnet.', '<path fill="#F3F4F1" d="M28 92V58a22 22 0 0 1 44 0v34l-7-7-8 7-7-7-7 7-8-7z"/><circle cx="42" cy="58" r="5" fill="#07080C"/><circle cx="58" cy="58" r="5" fill="#07080C"/><ellipse cx="50" cy="72" rx="5" ry="7" fill="#07080C"/>'],
    'nervenbuendel': ['Nerven', 'bündel', 'Bei dir wird es oft eng.', '<path fill="#FFD000" d="M57 30 30 70h16l-6 30 30-42H53z"/>'],
    'elo-rakete': ['Elo', 'Rakete', 'Für dich ging es 2026 steil nach oben.', '<path fill="#F3F4F1" d="M50 26c14 12 17 30 12 50H38c-5-20-2-38 12-50z"/><circle cx="50" cy="52" r="7" fill="#5B8DEF"/><path fill="#FF3F5E" d="M37 60 26 80l13-4zM63 60l11 20-13-4z"/><path fill="#FFD000" d="M42 80h16l-8 20z"/>'],
    'dampfwalze': ['Dampf', 'walze', 'Wo du spielst, wächst kein Gras mehr.', '<path fill="#FF9A4D" d="M36 40h26v24h12v14H36z"/><path fill="#07080C" d="M42 46h14v14H42z"/><circle cx="34" cy="80" r="15" fill="#ADC8D8"/><circle cx="34" cy="80" r="5" fill="#07080C"/><circle cx="68" cy="84" r="11" fill="#ADC8D8"/><circle cx="68" cy="84" r="4" fill="#07080C"/>'],
    'trainingsheld': ['Trainings', 'held', 'Andere reden vom Training. Du bist schon da.', '<path fill="#F3F4F1" d="M36 59h28v8H36z"/><path fill="#5B8DEF" d="M26 46h10v34H26zM64 46h10v34H64z"/><path fill="#ADC8D8" d="M19 53h7v20h-7zM74 53h7v20h-7z"/>'],
    'frischling': ['Frisch', 'ling', 'Gerade erst da. Die Liga sollte sich warm anziehen.', '<path fill="#3af5b4" d="M50 66c-2-20-14-28-30-28 0 18 12 28 30 28zM50 58c2-16 12-24 28-24 0 16-10 25-28 24z"/><path d="M50 58v26" stroke="#3af5b4" stroke-width="6"/><path fill="#C97B2E" d="M32 82h36l-5 18H37z"/>'],
    'frueher-vogel': ['Früher', 'Vogel', 'Andere trinken Kaffee, du schlägst schon auf.', '<path fill="#5B8DEF" d="M28 66a24 24 0 0 1 48-3c0 18-12 29-26 29-13 0-22-10-22-26z"/><path fill="#FFD000" d="m74 54 14 7-13 6z"/><circle cx="62" cy="56" r="5" fill="#F3F4F1"/><circle cx="63" cy="56" r="2.5" fill="#07080C"/><path fill="#ADC8D8" d="M32 68c10-6 22-2 26 8-10 8-22 4-26-8z"/>'],
    'kaempferherz': ['Kämpfer', 'herz', 'Du gibst keinen Ball verloren.', '<path fill="#FF3F5E" d="M50 96C20 76 22 40 40 40c6 0 9 4 10 8 1-4 4-8 10-8 18 0 20 36-10 56z"/><path d="m40 62 8 9 14-17" fill="none" stroke="#F3F4F1" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>'],
    'orakel': ['Das', 'Orakel', 'Du tippst besser als die Maschine.', '<circle cx="50" cy="56" r="26" fill="#B58CFF"/><path fill="#F3F4F1" d="m50 40 4 12 12 4-12 4-4 12-4-12-12-4 12-4z"/><path fill="#ADC8D8" d="M30 84h40l6 14H24z"/>'],
    'adlerauge': ['Adler', 'auge', 'Du siehst Sieger, die sonst keiner sieht.', '<path fill="#F3F4F1" d="M18 64c10-16 20-22 32-22s22 6 32 22c-10 14-20 20-32 20S28 78 18 64z"/><circle cx="50" cy="63" r="16" fill="#FFD000"/><circle cx="50" cy="63" r="8" fill="#07080C"/><circle cx="54" cy="59" r="3" fill="#F3F4F1"/><path d="M18 42c12-12 22-14 32-8 10-6 20-4 32 8" fill="none" stroke="#C97B2E" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>'],
    'punktlandung': ['Punkt', 'landung', 'Wenn du triffst, dann ganz genau.', '<circle cx="50" cy="62" r="30" fill="#FF3F5E"/><circle cx="50" cy="62" r="20" fill="#F3F4F1"/><circle cx="50" cy="62" r="10" fill="#FF3F5E"/><path d="m50 62 24-28" stroke="#FFD000" stroke-width="6" stroke-linecap="round"/>'],
    'siegerriecher': ['Sieger', 'riecher', 'Du riechst den Sieg schon vor dem Aufschlag.', '<path fill="#FFD000" d="M32 36h36v18c0 14-8 22-18 22s-18-8-18-22z"/><path d="M32 42H22c0 12 4 18 12 18M68 42h10c0 12-4 18-12 18" fill="none" stroke="#FFD000" stroke-width="5"/><path fill="#C97B2E" d="M46 74h8v10h-8zM36 84h28v10H36z"/>'],
    'bauchgefuehl': ['Bauch', 'gefühl', 'Statistik ist gut. Du hörst auf dein Gefühl.', '<circle cx="50" cy="62" r="28" fill="#FF9A4D"/><path d="M40 70c5 8 15 8 20 0" fill="none" stroke="#07080C" stroke-width="5" stroke-linecap="round"/><circle cx="40" cy="56" r="4" fill="#07080C"/><circle cx="60" cy="56" r="4" fill="#07080C"/>']
  };
  const typeName = type => { const [first, second] = ICONS[type]; return /^(Das|Früher)$/.test(first) ? `${first} ${second}`.replace('Das ', '') : first === 'Elo' ? 'Elo-Rakete' : first + second; };
  const shield = (icon, border, fill) => `<svg viewBox="0 0 100 126" aria-hidden="true"><path d="M50 4 92 16v76L50 122 8 92V16z" fill="${fill}" stroke="${border}" stroke-width="6" stroke-linejoin="round"/>${icon}</svg>`;

  // Der belegbare Grund unter dem Spruch. Beim Orakel ist es der Vergleich selbst, Kämpferherz und Bauchgefühl haben keinen.
  const REASONS = {
    'favoritenschreck': chance => `Sieg bei nur ${chance}&nbsp;% Siegchance`,
    'elo-rakete': delta => `+${delta} Elo im Jahr 2026`,
    'dampfwalze': lead => `Im Schnitt ${decimal(lead)} Spiele Vorsprung`,
    'nervenbuendel': count => `${count} Partien im Match-Tiebreak`,
    'trainingsheld': count => `${count} Trainings im Jahr 2026`,
    'frischling': count => count ? `${count} ${count === 1 ? 'Partie' : 'Partien'} im ersten Jahr` : '',
    'frueher-vogel': minute => `Ø-Beginn ${formatTime(minute)}`,
    'adlerauge': (right, all) => `Richtiger Sieger mit nur ${right} von ${all} Tipps`,
    'punktlandung': (exact, correct) => `${exact} von ${correct} richtigen Tipps ganz exakt`,
    'siegerriecher': (correct, all) => `${correct} von ${all} Siegern richtig getippt`
  };

  const REVEAL = 2700;
  function badge({ type, reason }, question, auto) {
    const [first, second, text, icon] = ICONS[type];
    const proof = REASONS[type]?.(...reason);
    return single(auto ? 15 : 11, REVEAL + (auto ? 4300 : 2100), `
      <div class="badge${auto ? ' compact' : ''}"><div style="${at(REVEAL)}">${shield('<text x="50" y="84" text-anchor="middle" font-family="Bebas Neue" font-size="62" fill="#7E828B">?</text>', '#343C4E', '#131620')}${shield(icon, 'var(--pop)', '#1A1F2C')}</div></div>
      <div class="swap"><h2 class="headline small beat" style="--until:${REVEAL}ms"><span class="block rise" style="${at(250)}">${question}</span></h2>
        <div class="stack"><p class="lead rise" style="${at(REVEAL + 500)}">Dein Abzeichen</p>
          <h2 class="headline"><span class="block stamp" style="${at(REVEAL + 700)}">${first}</span><span class="block stamp pop" style="--tilt:6deg;${at(REVEAL + 900)}">${second}</span></h2>
          <p class="lead rise" style="${at(REVEAL + 1300)}">${text}</p>
          ${proof ? `<p class="proof rise" style="${at(REVEAL + 1500)}">${proof}</p>` : ''}${auto ? duel(auto) : ''}</div></div>`,
      // Ein früher Tipp springt nur bis zur Drehung, damit das Fragezeichen immer vor dem Wappen zu sehen ist.
      { stops: [REVEAL, REVEAL + (auto ? 4300 : 2100)].map(stop => stop + COVER) });
  }

  // Der Vergleich mit dem Auto-Tipp zeigt zugleich, wie oft das Elo dahinter richtig lag.
  function duel({ own, points, forecast }) {
    const most = Math.max(own, points, 1);
    return `<div class="duel">
      <p class="note rise" style="${at(REVEAL + 1900)}">Punkte aus deinen eigenen Tipps</p>
      ${[['Du', own, 'mine'], ['Auto-Tipp', points, '']].map(([label, value, name], index) => `<div class="rise ${name}" style="${at(REVEAL + 2000 + index * 200)}"><i style="--share:${(value / most).toFixed(3)};${at(REVEAL + 2100 + index * 200)}"></i><span class="lead">${label}</span><b>${value}</b></div>`).join('')}
      <p class="lead rise" style="${at(REVEAL + 3000)}">Der Auto-Tipp folgt dem Elo. Das lag richtig in</p>
      <p class="proof stamp" style="--tilt:0deg;${at(REVEAL + 3500)}">${forecast.hits} von ${forecast.total} Partien</p></div>`;
  }

  const QUESTIONS = {
    partner: ['Wer ist dein Erfolgspartner?', quiz => `Zusammen habt ihr ${share(quiz)} gewonnen.`],
    opponent: ['Gegen wen gewinnst du am liebsten?', quiz => `Du hast ${share(quiz)} gewonnen.`],
    frequent: ['Mit wem hast du am häufigsten im Team gespielt?', () => 'So oft wie mit niemandem sonst.'],
    games: ['Wie viele Spiele hast du gewonnen?', quiz => `${quiz.answer} Spiele gingen auf dein Konto.`, 'Nicht Partien: Ein Satz mit 6:4 bringt dir 6 Spiele.'],
    charm: ['Wer ist dein Glücksbringer beim Tippen?', quiz => `${quiz.points} Tipppunkte aus Partien mit ${nameOf(quiz.answer)}`],
    matchday: ['Wie viele Punkte brachte dein bester Spieltag?', quiz => `${quiz.answer} Tipppunkte an einem einzigen Spieltag.`]
  };
  const share = ({ won, played }) => Number.isInteger(won) && Number.isInteger(played) ? `${won} von ${played} Partien` : `${Math.round(won / played * 100)} % der Partien`;
  function quizScene(quiz) {
    const [question, solution, hint] = QUESTIONS[quiz.kind];
    const options = [quiz.answer, ...quiz.wrong].map(value => ({ value, order: Math.random() })).sort((a, b) => a.order - b.order);
    return single(6, 0, `
      <p class="lead rise">Kleine Quizfrage</p><h2 class="headline small rise" style="${at(150)}">${question}</h2>
      ${hint ? `<p class="note rise" style="${at(300)}">${hint}</p>` : ''}
      <div class="answers">${options.map(({ value }, index) => `<button type="button" class="rise" style="${at(700 + index * 130)}" data-answer="${value === quiz.answer ? 'right' : 'wrong'}">${typeof value === 'number' ? `<span class="headline small">${value}</span>` : `${portrait(value)}<span class="lead">${nameOf(value)}</span>`}</button>`).join('')}</div>
      <p class="lead solution" role="status" data-solution="${escapeHtml(solution(quiz))}"></p>`, { quiz: true });
  }

  // --- Persönlich
  function greeting(profile, titles = []) {
    const first = (players.get(profile.player_id)?.name || profile.display_name || '').split(' ')[0];
    return single(7.5, 2000, `
      ${sticker('racket', `--turn:-18deg;--size:24cqw;--out:19cqw;top:12cqh;right:5cqw;${at(1100)}`)}${sticker('ball', `--turn:12deg;--size:19cqw;--out:-17cqw;bottom:13cqh;left:6cqw;${at(1300)}`)}
      <div class="rise">${portrait(profile.player_id, '🎟️')}</div>
      <p class="lead rise" style="${at(350)}">Hey ${escapeHtml(first)},</p>
      <h1 class="headline rise" style="${at(550)}">was für ein Padel-Jahr</h1>
      ${titles.map(({ kind, season }) => `<p class="proof rise" style="${at(1000)}">${kind === 'winner' ? 'Champion' : 'Final Four'} ${escapeHtml(season)}</p>`).join('')}
      <p class="note foot rise" style="${at(1500)}">Alles aus dem Jahr 2026</p>`);
  }

  function eloJourney({ points, delta, peak }) {
    const low = Math.min(...points);
    const spread = Math.max(1, peak - low);
    const spot = index => [12 + index * 276 / (points.length - 1), 132 - (points[index] - low) / spread * 104];
    const top = points.indexOf(peak);
    const [x, y] = spot(top);
    const peakAt = 700 + 3000 * top / (points.length - 1);
    return single(11, 4900, `
      <p class="lead rise">Deine Elo-Reise</p>
      <div class="chart"><svg viewBox="0 0 300 150" aria-hidden="true"><path class="chart-grid" d="M0 28H300M0 80H300M0 132H300"/><path class="chart-line" pathLength="1" d="M${points.map((_, index) => spot(index).map(value => value.toFixed(1)).join(' ')).join('L')}"/>
        <path class="chart-star stamp" style="${at(peakAt)};transform-origin:${x}px ${y}px" d="M${x} ${y - 13}l3.9 8.6 9.3 1-7 6.3 2 9.2-8.2-4.8-8.2 4.8 2-9.2-7-6.3 9.3-1z"/></svg></div>
      <h2 class="huge mid-size pop">${delta > 0 ? '+' : ''}${roll(delta > 0 ? delta : Math.round(peak), 2600, 1800)}</h2>
      <p class="headline small rise" style="${at(4000)}">${delta > 0 ? 'Elo im Jahr 2026' : 'Elo in der Spitze'}</p>
      <p class="lead rise" style="${at(4300)}">${delta > 0 ? `Höchststand: ${Math.round(peak)}` : 'Eine Achterbahn ist nichts dagegen.'}</p>`);
  }

  function topWins(wins, playerId) {
    return countdown(wins.length === 1 ? 'Dein größter Sieg' : 'Deine größten Siege', wins.map(match => {
      const partner = match.teams[match.own].filter(id => id !== playerId);
      return {
        faces: partner, result: score(match, match.own), date: formatDate(match.date),
        text: `mit ${namesOf(partner)}<br>gegen ${namesOf(match.teams[1 - match.own])}`, short: `mit ${namesOf(partner)}`
      };
    }));
  }

  function colleagues(count) {
    const spokes = range(count).map(index => {
      const [angle, radius] = [2 * Math.PI * index / count - Math.PI / 2, index % 2 ? 58 : 90];
      const [x, y] = [100 + Math.cos(angle) * radius, 100 + Math.sin(angle) * radius].map(value => value.toFixed(1));
      return `<path pathLength="1" d="M100 100L${x} ${y}" style="${at(200 + index * 90)}"/><circle cx="${x}" cy="${y}" r="6.5" style="${at(450 + index * 90)}"/>`;
    }).join('');
    return single(9, 3400, `
      <div class="network"><svg viewBox="0 0 200 200" aria-hidden="true">${spokes}<circle class="self" cx="100" cy="100" r="13"/></svg></div>
      <h2 class="huge mid-size pop">${roll(count, 200, 2200)}</h2>
      <p class="headline small rise" style="${at(2400)}">Kollegen</p>
      <p class="lead rise" style="${at(2700)}">standen 2026 mit dir auf dem Court</p>`);
  }

  function tipSlip(tipper) {
    const marks = [...Array(tipper.exact).fill('★'), ...Array(tipper.correct - tipper.exact).fill('✓'), ...Array(tipper.scored - tipper.correct).fill('–')];
    return single(10.5, 4600, `
      <h2 class="huge pop grow">${roll(tipper.correct, 100, 2400)}</h2>
      <p class="headline small rise" style="${at(3000)}">Sieger richtig getippt</p>
      <div class="slip rise" style="${at(3200)}"><p class="note">Dein Tippschein</p><div>${marks.map((mark, index) => `<span class="stamp" style="${at(3400 + index * 90)}">${mark}</span>`).join('')}</div><p class="note">★ exaktes Ergebnis &nbsp; ✓ richtiger Sieger</p></div>
      <div class="facts">${[[tipper.scored, tipper.scored === 1 ? 'Wertung' : 'Wertungen'], [tipper.exact, 'exakt'], [tipper.points, 'Punkte']].map(([value, label], index) => `<p class="note rise" style="${at(3900 + index * 160)}"><strong>${value}</strong>${label}</p>`).join('')}</div>`);
  }

  const twin = ({ name, shared, same }) => single(9.5, 4200, `
    <p class="lead rise">Dein Tipp-Zwilling</p>
    <div class="twins" aria-hidden="true">${range(shared).map(index => `<div class="${index < same ? 'match' : ''}"><i class="rise" style="${at(300 + index * 110)}"></i><b style="${at(1500 + index * 150)}"></b><i class="rise" style="${at(450 + index * 110)}"></i></div>`).join('')}</div>
    <h2 class="headline stamp pop" style="${at(3000)}">${escapeHtml(name)}</h2>
    <p class="lead rise" style="${at(3500)}">${same} von ${shared} gemeinsamen Tipps waren genau gleich.</p>`);

  function personalScenes(profile, { player, tipper }) {
    return finish([
      greeting(profile, player?.titles),
      ...(player ? [
        minutes(player.totals, 'Du standest 2026 rund', ANECDOTES[profile.player_id]), month(player.best), player.elo && eloJourney(player.elo),
        player.wins.length && topWins(player.wins, profile.player_id), colleagues(player.colleagues), player.quiz && quizScene(player.quiz),
        badge(player, 'Welcher <span class="nowrap">Padel-Typ</span> bist du?')
      ] : []),
      ...(tipper ? [
        tipSlip(tipper), quizScene(tipper.quiz), tipper.twin && twin(tipper.twin),
        badge(tipper, 'Welcher <span class="nowrap">Tipper-Typ</span> bist du?', tipper.auto)
      ] : []),
      endScene('Danke für dein Padel-Jahr', personalCard(profile, player, tipper))
    ]);
  }

  // --- Liga
  const everyone = crew => single(9.5, 2600 + crew.length * 60, `
    <h2 class="huge mid-size pop">${roll(crew.length, 100, 1800)}</h2>
    <p class="headline small rise" style="${at(1900)}">Kollegen haben mitgespielt</p>
    <div class="crew" aria-hidden="true">${crew.map((id, index) => `<span class="stamp" style="${at(2100 + index * 60)}">${portrait(id)}</span>`).join('')}</div>`);

  const closest = matches => countdown(matches.length === 1 ? 'Die knappste Partie' : 'Die knappsten Partien', matches.map(match => {
    const winners = match.teams[match.winner];
    return {
      faces: winners, result: score(match, match.winner), date: formatDate(match.date),
      text: `${namesOf(winners)}<br>gegen ${namesOf(match.teams[1 - match.winner])}`, short: namesOf(winners)
    };
  }));

  const duo = ({ players: pair, played, won }) => single(9, 2900, `
    <p class="lead rise">Das Duo des Jahres</p>
    <div class="collide">${pair.map((id, index) => `<div style="--side:${index ? 1 : -1};${at(300)}">${portrait(id)}</div>`).join('')}</div>
    <h2 class="headline"><span class="block stamp" style="${at(1200)}">${nameOf(pair[0])}</span><span class="block stamp pop" style="--tilt:6deg;${at(1450)}">${nameOf(pair[1])}</span></h2>
    <p class="lead rise" style="${at(2100)}">${number(won)} ${won === 1 ? 'Sieg' : 'Siege'} aus ${number(played)} gemeinsamen Partien</p>`);

  // Das Elo-Rennen läuft in 101 Schritten: Die Werte gleiten ohne Halt von Spieltag zu Spieltag. Der Platz ergibt sich aus diesen
  // Werten, so tauschen zwei Zeilen genau dann, wenn eine die andere überholt.
  const RACE = 10000;
  const TICK = RACE / 100;
  const GLIDE = 3200;
  const SWAP = 500;
  // changes: [Beginn, Differenz]; überlappende Wechsel addieren sich und bremsen gemeinsam ab.
  const ease = (first, changes, width) => range(101).map(tick => changes.reduce((total, [begin, step]) => {
    const progress = Math.min(1, Math.max(0, (tick * TICK - begin) / width));
    return total + step * progress * progress * (3 - 2 * progress);
  }, first));
  const differences = (values, begin) => values.slice(1).map((value, index) => [begin(index), value - values[index]]).filter(([, step]) => step);
  const keyframes = (name, steps) => `@keyframes ${name}{${steps.map((css, tick) => css === steps[tick - 1] && css === steps[tick + 1] ? '' : `${tick}%{${css}}`).join('')}}`;

  // Jede Person erhält eigene Keyframes für Platz, Balken und Wert; so pausiert das Rennen mit der Story.
  function race(frames) {
    const day = index => index / Math.max(1, frames.length - 2) * (RACE - SWAP - GLIDE);
    const runs = Object.keys(frames[0].elos).map(id => {
      const values = frames.map(frame => frame.elos[id]);
      return { id, elos: ease(values[0], differences(values, day), GLIDE) };
    });
    const orders = range(101).map(tick => [...runs].sort((one, two) => two.elos[tick] - one.elos[tick]));
    const all = runs.filter(run => orders.some(order => order.indexOf(run) < 8));
    const max = Math.max(...all.flatMap(run => run.elos));
    const styles = all.map((run, row) => {
      const ranks = orders.map(order => Math.min(8, order.indexOf(run)));
      return keyframes(`race-row${row}`, ease(ranks[0], differences(ranks, tick => tick * TICK), SWAP).map(rank => `transform:translateY(${(rank * 100).toFixed(1)}%);opacity:${Math.min(1, Math.max(0, 8 - rank)).toFixed(2)}`))
        + keyframes(`race-bar${row}`, run.elos.map(elo => `transform:scaleX(${((elo - 500) / (max - 500)).toFixed(4)})`))
        + keyframes(`race-value${row}`, run.elos.map(elo => `--n:${Math.round(elo)}`));
    }).join('');
    const labels = [...new Set(frames.map(frame => frame.date.slice(5, 7)))];
    const months = frames.map(frame => labels.indexOf(frame.date.slice(5, 7)));
    const month = keyframes('race-month', ease(months[0], differences(months, index => day(index) + (GLIDE - SWAP) / 2), SWAP).map(index => `transform:translateY(${(-100 * index / labels.length).toFixed(2)}%)`));
    const winner = orders[100][0];
    return single(16, 12600, `<style>${styles}${month}</style>
      <div class="race-head rise"><h2 class="headline small">Das Elo-Rennen</h2><p class="headline small pop race-month" aria-hidden="true"><span>${labels.map(label => `<i>${MONTHS[Number(label) - 1]}</i>`).join('')}</span></p></div>
      <div class="race" aria-hidden="true">${all.map(({ id }, row) => `<div style="animation-name:race-row${row}"><i style="animation-name:race-bar${row}"></i>${portrait(id)}<span class="note">${nameOf(id)}</span><b style="--value:race-value${row}"></b></div>`).join('')}</div>
      <p class="lead rise" style="${at(11600)}">${nameOf(winner.id)} geht mit ${Math.round(winner.elos[100])} Elo als Nummer 1 aus dem Jahr.</p>`);
  }

  const champion = ({ id, season, date, leagueWins, finalWins }) => single(10.5, 3600, `
    <p class="lead rise">Unser Champion ${escapeHtml(season)}</p>
    <div class="winner stamp" style="--tilt:0deg;${at(400)}">${portrait(id)}${sticker('trophy', `--turn:12deg;--size:22cqw;right:-9cqw;bottom:-2cqh;${at(1700)}`)}</div>
    <h2 class="headline stamp pop" style="${at(1100)}">${nameOf(id)}</h2>
    <p class="lead rise" style="${at(2200)}">Sieger des Final&nbsp;Four am ${formatDate(date).replace(' ', '&nbsp;')}</p>
    <div class="facts">${[[leagueWins, leagueWins === 1 ? 'Sieg in der Ligaphase' : 'Siege in der Ligaphase'], [finalWins, finalWins === 1 ? 'Sieg im Final Four' : 'Siege im Final Four']].map(([value, label], index) => `<p class="note rise" style="${at(2600 + index * 160)}"><strong>${value}</strong>${label}</p>`).join('')}</div>`);

  const climbers = list => countdown('Aufsteiger des Jahres', list.map(({ id, delta }) => ({ faces: [id], result: `<span class="score"><span>+${Math.round(delta)}</span></span>`, date: 'Elo in 2026', text: nameOf(id), short: nameOf(id) })));

  const firms = list => single(9.5, 3900, `
    <h2 class="headline rise">Firmen-Duell</h2>
    <div class="firms">${list.map((firm, index) => {
    const start = 500 + (list.length - 1 - index) * 750;
    return `<div class="${index ? '' : 'first'}"><i style="--share:${(firm.average / list[0].average).toFixed(3)};${at(start)}"></i><span class="firm-icon firm-${escapeHtml(firm.name)}" aria-hidden="true"></span><span class="lead">${escapeHtml(firm.name)}</span><b class="rise" style="${at(start + 500)}">${decimal(firm.average)}</b></div>`;
  }).join('')}</div>
    <p class="lead rise" style="${at(3100)}">Ligapunkte je Teilnehmer. ${escapeHtml(list[0].name)} liegt 2026 vorn.</p>`);

  const tipYear = tips => single(9.5, 4400, `
    <h2 class="huge pop grow">${roll(tips.correct, 100, 2600)}</h2>
    <p class="headline small rise" style="${at(3100)}">Mal den Sieger richtig getippt</p>
    <div class="facts">${[[tips.tippers, 'Tipper'], [tips.scored, 'Tipps'], [tips.exact, 'exakt']].map(([value, label], index) => `<p class="note rise" style="${at(3600 + index * 160)}"><strong>${value}</strong>${label}</p>`).join('')}</div>`);

  function surprise({ match, tips, correct }) {
    const winners = match.teams[match.winner];
    return {
      seconds: 14, stops: [COVER + 3300, 6500 + COVER + 1700], panels: [
        { at: 0, html: `<h2 class="headline small rise">Womit kaum jemand gerechnet hat</h2>
          <div class="crowd" aria-hidden="true">${range(tips).map(index => `<i class="rise ${index < correct ? 'right' : ''}" style="${at(500 + index * 90)}"></i>`).join('')}</div>
          <p class="lead rise" style="${at(2600)}">Nur ${correct} von ${tips} hatten den richtigen Sieger.</p>` },
        { at: 6500, html: `<p class="lead">Am ${formatDate(match.date)} gewannen</p><h2 class="headline">${namesOf(winners)}</h2>
          <div class="disc stamp" style="--tilt:0deg;${at(500)}"><span class="faces">${winners.map(id => portrait(id)).join('')}</span><div class="big">${score(match, match.winner)}</div></div>` }
      ]
    };
  }

  function podium({ podium: top, beatAuto }) {
    const auto = beatAuto === 0 ? 'Den Auto-Tipp schlägt niemand. Noch nicht.' : beatAuto === 1 ? 'Nur eine Person schlägt den Auto-Tipp.' : beatAuto ? `${beatAuto} Tipper schlagen den Auto-Tipp.` : '';
    return single(10, 4600, `
      <h2 class="headline rise">Tipper des Jahres</h2>
      <div class="columns">${[1, 0, 2].filter(index => top[index]).map(index => {
    const start = 500 + (2 - index) * 900;
    return `<div><span class="lead rise" style="${at(start + 600)}">${escapeHtml(top[index].name)}</span><i class="${index ? '' : 'mine'}" style="--share:${[1, 0.72, 0.5][index]};${at(start)}"><b>${index + 1}</b></i><span class="note rise" style="${at(start + 700)}">${top[index].points} Punkte</span></div>`;
  }).join('')}</div>
      <p class="lead rise" style="${at(3900)}">${auto}</p>`);
  }

  function leagueScenes(league) {
    return finish([
      minutes(league.totals, 'Die Liga stand 2026 rund'),
      everyone(league.crew), month(league.best),
      league.closest.length && closest(league.closest), league.duo && duo(league.duo), league.race.length && race(league.race),
      league.climbers.length && climbers(league.climbers), league.firms.length > 1 && firms(league.firms), league.champion && champion(league.champion),
      ...(league.tips ? [tipYear(league.tips), league.tips.surprise && surprise(league.tips.surprise), league.tips.podium.length && podium(league.tips)] : []),
      endScene('Danke für dieses Padel-Jahr', leagueCard(league))
    ]);
  }

  // --- Endkarte
  const endScene = (title, card) => single(6, 1500, `
    <h2 class="headline card-title rise">${title}</h2>
    <canvas class="card" role="img" aria-label="${escapeHtml(window.PadelWrappedCard.describe(card))}"></canvas>
    <div class="designs rise" role="group" aria-label="Design der Karte" style="${at(750)}"><div>${window.PadelBrandingPreview.brandings.map(({ name, label, colors }) => `<button type="button" data-action="design" data-design="${name}" aria-label="${label}"><canvas width="144" height="255" style="background:${colors.bg}"></canvas></button>`).join('')}</div><p class="note" role="status"></p></div>
    <div class="card-actions rise" style="${at(900)}"><button type="button" class="button" data-action="share" disabled>Als Bild teilen</button><button type="button" class="button ghost" data-action="again">Zur Auswahl</button></div>`, { card });

  const monthStat = best => [best.length > 1 ? 'Aktivste Monate' : 'Aktivster Monat', monthsOf(best)];
  function personalCard(profile, player, tipper) {
    const stats = [];
    const columns = [];
    if (player) {
      columns.push({ title: 'Top-Partner', items: player.topPartners.map(plainName) });
      columns.push(player.wins.length
        ? { title: player.wins.length === 1 ? 'Größter Sieg' : 'Größte Siege', items: player.wins.map(match => plainScore(match, match.own)) }
        : { title: 'Top-Gegner', items: player.topOpponents.map(plainName) });
      stats.push(['Minuten auf dem Court', String(player.totals.minutes)], ['Padel-Typ', typeName(player.type)]);
    }
    if (tipper) {
      if (columns.length < 2) columns.push({ title: 'Glücksbringer', items: tipper.charms.map(plainName) });
      if (columns.length < 2) columns.push({ title: 'Tippbilanz', items: [`${tipper.scored} ${tipper.scored === 1 ? 'Wertung' : 'Wertungen'}`, `${tipper.correct} ${tipper.correct === 1 ? 'richtiger' : 'richtige'} Sieger`, `${tipper.exact} ${tipper.exact === 1 ? 'exakter' : 'exakte'} Treffer`], plain: true });
      stats.push(['Tipppunkte', String(tipper.points)], ['Tipper-Typ', typeName(tipper.type)]);
    } else if (player) stats.push(['Partien', String(player.totals.matches)], monthStat(player.best));
    return { name: plainName(profile.player_id) === 'Gast' ? profile.display_name : plainName(profile.player_id), faces: profile.player_id ? [profile.player_id] : [], columns: columns.filter(column => column.items.length), stats };
  }
  const leagueCard = league => ({
    name: 'Die Liga', faces: league.duo?.players || [],
    columns: [{ title: 'Aufsteiger', items: league.climbers.map(entry => plainName(entry.id)) }, ...(league.tips ? [{ title: 'Top-Tipper', items: league.tips.podium.map(entry => entry.name) }] : [])],
    stats: [['Minuten auf dem Court', String(league.totals.minutes)], ['Partien', String(league.totals.matches)], ...(league.duo ? [['Duo des Jahres', league.duo.players.map(id => plainName(id).split(' ')[0]).join(' & ')]] : []), monthStat(league.best)]
  });

  window.PadelWrappedScenes = Object.freeze({ COVER, leagueScenes, personalScenes });
})();
