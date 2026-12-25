// Endkarte des Wrapped: zeichnet das Bild zum Teilen auf ein Canvas.
(() => {
  const WIDTH = 960;
  const HEIGHT = 1700;
  const range = length => Array.from({ length }, (_, index) => index);

  // Kopfmuster aus den Motiven der Story: Courtlinien, die Linie des Pinselübergangs und der Ball.
  const COURT = new Path2D('M240 40H920V760H240ZM580 0V800M200 400H960M240 210H920M240 590H920');
  const BRUSH = new Path2D('M170 700C260 660 300 780 420 750S600 560 720 640S900 800 925 640S780 420 860 330S1000 180 900 90S640 130 560 60S420 -40 330 40S250 220 170 200');
  const SEAMS = new Path2D('M20 22c18 16 18 40 0 56M80 22c-18 16-18 40 0 56');
  function pattern(context, look) {
    context.strokeStyle = look.ink;
    context.lineWidth = 8;
    context.stroke(COURT);
    context.strokeStyle = look.accent;
    context.lineWidth = 48;
    context.stroke(BRUSH);
  }
  function ball(context, x, y, size) {
    context.save();
    context.translate(x, y);
    context.scale(size / 100, size / 100);
    context.beginPath();
    context.arc(50, 50, 42, 0, 7);
    context.fillStyle = '#d4f53a';
    context.fill();
    context.strokeStyle = '#fff';
    context.lineWidth = 8;
    context.stroke();
    context.strokeStyle = '#07080C';
    context.lineWidth = 5;
    context.stroke(SEAMS);
    context.restore();
  }

  const once = load => { const cache = new Map(); return key => cache.get(key) || cache.set(key, load(key)).get(key); };
  // Der Umweg über blob() hält das Canvas exportierbar, auch wenn das Bild schon ohne CORS im Zwischenspeicher liegt.
  const loadFace = once(async id => {
    const url = window.PadelPlayerImages.url(id);
    if (!url) return null;
    try { return await createImageBitmap(await (await fetch(url, { cache: 'no-store' })).blob()); } catch { return null; }
  });
  // Farben, Schriften und Ecken kommen aus der Branding-Datei, damit sie nur dort gepflegt werden.
  const loadDesign = once(async name => {
    const base = new URL(`../branding/${name}.css`, location.href);
    const css = await (await fetch(base)).text();
    const read = (source, key) => source.match(new RegExp(`(?:^|[\\s;{])${key}:\\s*([^;]+);`))?.[1].trim();
    const heading = pixels => `${read(css, '--heading-font-weight')} ${pixels}px ${read(css, '--font-heading')}`;
    const body = pixels => `600 ${pixels}px ${read(css, '--font-body')}`;
    for (const [, rule] of css.matchAll(/@font-face\s*{([^}]+)}/g)) {
      const [family, source] = [read(rule, 'font-family'), rule.match(/url\('([^']+)'\)/)[1]];
      if (read(rule, 'font-style') === 'normal' && (heading(1) + body(1)).includes(family)) {
        document.fonts.add(new FontFace(family.replaceAll("'", ''), `url("${new URL(source, base)}")`, { weight: read(rule, 'font-weight') }));
      }
    }
    await Promise.all([heading(40), body(40), '400 40px "Bebas Neue"'].map(font => document.fonts.load(font)));
    // Die Maße sind für die schmale Bebas Neue angelegt; breitere Überschriften werden entsprechend kleiner.
    const context = document.createElement('canvas').getContext('2d');
    const measure = font => { context.font = font; return context.measureText('Padel 2026').width; };
    const fit = Math.min(1, 1.2 * measure('400 100px "Bebas Neue"') / measure(heading(100)));
    const [bg, ink, dim, accent, second] = ['bg', 'text', 'dim', 'accent', 'team-two'].map(key => read(css, `--${key}`));
    // Schreibweise und Laufweite wie auf der Webseite: Oberzeilen immer groß, Titel und Wortmarke je nach Design.
    const title = { font: pixels => heading(pixels * fit), tracking: fit * parseFloat(read(css, '--heading-letter-spacing')), caps: /^h1,\s*h2[^{]*{\s*text-transform:\s*uppercase/m.test(css) };
    const brand = { ...title, caps: !/\.site-footer-brand\)\s*{\s*text-transform:\s*none/.test(css) };
    return { bg, ink, dim, accent, second, title, brand, body: { font: body, tracking: 0 }, label: { font: body, tracking: 0.12, caps: true }, year: heading(208), radius: 4 * parseFloat(read(css, '--container-radius-base')) };
  });
  function cover(context, image, x, y, width, height) {
    const scale = Math.max(width / image.width, height / image.height);
    const [w, h] = [width / scale, height / scale];
    context.drawImage(image, (image.width - w) / 2, (image.height - h) / 2, w, h, x, y, width, height);
  }
  const written = (value, style) => [...(style.caps ? value.toUpperCase() : value)];
  function widthOf(context, value, size, style) {
    const letters = written(value, style);
    context.font = style.font(size);
    return context.measureText(letters.join('')).width + (letters.length - 1) * style.tracking * size;
  }
  // Jedes Zeichen steht einzeln, weil nicht jeder Browser die Laufweite auf dem Canvas kennt. align: 0 links, 0.5 mittig, 1 rechts.
  function text(context, value, x, y, size, style, maxWidth, align = 0) {
    // Zweimal messen: Manche Schriften laufen in kleinen Größen von selbst etwas weiter.
    const fitted = [1, 2].reduce(pixels => pixels * Math.min(1, maxWidth / widthOf(context, value, pixels, style)), size);
    const width = widthOf(context, value, fitted, style);
    written(value, style).forEach((letter, index, letters) => {
      const offset = context.measureText(letters.slice(0, index).join('')).width + index * style.tracking * fitted;
      context.fillText(letter, x - align * width + offset, y);
    });
  }

  async function draw(canvas, card, design) {
    const [look, faces] = await Promise.all([loadDesign(design), Promise.all(card.faces.map(loadFace))]);
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.beginPath();
    context.roundRect(0, 0, WIDTH, HEIGHT, look.radius);
    context.clip();
    context.fillStyle = look.bg;
    context.fillRect(0, 0, WIDTH, HEIGHT);

    // Kopf: Muster, Jahreszahl als Streifen, Bild
    context.save();
    context.beginPath();
    context.rect(0, 0, WIDTH, 800);
    context.clip();
    pattern(context, look);
    context.fillStyle = look.accent;
    context.fillRect(0, 0, 200, 800);
    context.translate(172, 776);
    context.rotate(-Math.PI / 2);
    context.fillStyle = look.bg;
    context.font = look.year;
    const stretch = 752 / context.measureText('2026').width;
    context.scale(stretch, 1);
    context.fillText('2026', 0, 0);
    context.restore();

    // Gespeicherte Profilbilder haben höchstens 600 Pixel; in dieser Größe werden sie nicht hochgerechnet.
    const photo = { x: 280, y: 100, size: 600 };
    context.fillStyle = look.second;
    context.fillRect(photo.x, photo.y, photo.size, photo.size);
    const slots = Math.max(1, faces.length);
    range(slots).forEach(index => {
      const width = photo.size / slots;
      if (faces[index]) return cover(context, faces[index], photo.x + index * width, photo.y, width, photo.size);
      context.fillStyle = look.bg;
      text(context, (card.name || '?')[0].toUpperCase(), photo.x + (index + 0.5) * width, photo.y + 450, 420, look.title, width, 0.5);
    });
    ball(context, 790, 610, 150);

    context.fillStyle = look.ink;
    text(context, card.name, 72, 925, 104, look.title, WIDTH - 144);
    const columnX = index => index ? 500 : 72;
    const columnWidth = index => index ? 388 : 372;
    // Alle Oberzeilen einer Karte sind gleich groß, die längste gibt das Maß vor.
    const labels = [...card.columns.map(column => column.title), ...card.stats.map(([label]) => label)];
    const labelSize = 28 * Math.min(1, ...labels.map(label => columnWidth(0) / widthOf(context, label, 28, look.label)));
    card.columns.forEach((column, index) => {
      const [x, width] = [columnX(index), columnWidth(index)];
      context.fillStyle = look.dim;
      text(context, column.title, x, 1000, labelSize, look.label, width);
      context.fillStyle = look.ink;
      column.items.forEach((item, row) => text(context, column.plain ? item : `${row + 1}  ${item}`, x, 1056 + row * 54, 40, look.body, width));
    });
    card.stats.forEach(([label, value], index) => {
      const [x, width, y] = [columnX(index % 2), columnWidth(index % 2), 1262 + Math.floor(index / 2) * 158];
      context.fillStyle = look.dim;
      text(context, label, x, y, labelSize, look.label, width);
      context.fillStyle = look.accent;
      text(context, value, x, y + 88, 92, look.title, width);
    });

    // Fußzeile mit dem Ball aus dem App-Symbol
    context.fillStyle = look.ink;
    context.beginPath();
    context.arc(102, 1614, 32, 0, 7);
    context.fill();
    context.strokeStyle = look.bg;
    context.lineWidth = 6;
    context.beginPath();
    context.arc(62, 1614, 32, -0.85, 0.85);
    context.moveTo(142 - 32 * Math.cos(0.85), 1614 + 32 * Math.sin(0.85));
    context.arc(142, 1614, 32, Math.PI - 0.85, Math.PI + 0.85);
    context.stroke();
    text(context, 'PadelLiga Wrapped', WIDTH - 72, 1630, 46, look.brand, 600, 1);
  }

  // Zum Teilen steht die Karte auf der Akzentfarbe des Designs im Story-Format.
  async function toFile(canvas, design) {
    const look = await loadDesign(design);
    const story = document.createElement('canvas');
    story.width = 1080;
    story.height = 1920;
    const outer = story.getContext('2d');
    outer.fillStyle = look.accent;
    outer.fillRect(0, 0, 1080, 1920);
    outer.drawImage(canvas, 60, 110);
    const blob = await new Promise(resolve => story.toBlob(resolve, 'image/png'));
    return new File([blob], 'padelliga-wrapped-2026.png', { type: 'image/png' });
  }

  async function share(file) {
    if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try { return await navigator.share({ files: [file] }); } catch (error) { if (error.name === 'AbortError') return; }
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  const describe = card => [card.name, ...card.columns.map(column => `${column.title}: ${column.items.join(', ')}`), ...card.stats.map(([label, value]) => `${label}: ${value}`)].join('. ');

  window.PadelWrappedCard = Object.freeze({ describe, draw, toFile, share });
})();
