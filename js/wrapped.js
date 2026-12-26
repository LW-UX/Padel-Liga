// PadelLiga Wrapped: lädt die öffentlichen Daten und spielt sie als Story ab.
(() => {
  const $ = id => document.getElementById(id);
  const stage = $('stage');
  const config = window.PADEL_SUPABASE_CONFIG;
  const images = window.PadelPlayerImages;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const HOLD_MS = 220;
  const card = window.PadelWrappedCard;
  const at = ms => `--at:${ms}ms`;

  // --- Daten
  const state = { client: null, session: null, data: null, scenes: [], index: 0, held: false, showLogin: false };
  const fail = response => { if (response.error) throw response.error; return response.data; };
  function loadData() {
    state.data ||= Promise.all([
      state.client.rpc('get_public_all_time_statistics').then(fail),
      state.client.rpc('get_prediction_overview', { p_season_id: 'winter-2026' }).then(fail),
      state.client.rpc('get_prediction_leaderboard', { p_season_id: 'winter-2026' }).then(fail),
      state.client.from('player_achievements').select('player_id, season_id, kind').in('kind', ['winner', 'final_four']).then(fail)
    ]).then(([stats, overview, board, titles]) => ({ stats, overview, board, titles }));
    state.data.catch(() => { state.data = null; });
    return state.data;
  }

  async function leagueScenes() {
    const companies = Object.fromEntries((window.PADEL_PLAYERS || []).map(player => [player.id, player.firma]));
    return window.PadelWrappedScenes.leagueScenes(window.PadelWrappedData.buildLeague({ ...await loadData(), companies }));
  }

  async function personalScenes() {
    const [data, profile] = await Promise.all([loadData(), state.client.from('profiles').select('id, display_name, player_id').eq('id', state.session.user.id).single().then(fail)]);
    const year = window.PadelWrappedData.buildPersonal({ ...data, playerId: profile.player_id, userId: profile.id });
    return year.player || year.tipper ? window.PadelWrappedScenes.personalScenes(profile, year) : [];
  }

  // --- Auswahl
  function renderChoice(message = '') {
    state.scenes = [];
    state.index = 0;
    const loggedIn = Boolean(state.session);
    const actions = state.showLogin && !loggedIn
      ? `<form class="actions" id="login"><label class="sr" for="email">E-Mail</label><input id="email" name="email" type="email" autocomplete="username" placeholder="E-Mail" required>
          <label class="sr" for="password">Passwort</label><input id="password" name="password" type="password" autocomplete="current-password" placeholder="Passwort" required>
          <button class="button" type="submit">Einloggen</button><p class="message" role="status">${message}</p>
          <div class="links"><button type="button" class="text-button" data-action="choice">Zurück</button><a href="../konto/">Passwort vergessen oder neu hier?</a></div></form>`
      : `<div class="actions"><button type="button" class="button" data-action="league">Die Liga</button>
          <button type="button" class="button quiet" data-action="personal">${loggedIn ? 'Dein Jahr' : 'Einloggen für dein Jahr'}</button><p class="message" role="status">${message}</p></div>`;
    const digits = [['2', '-14deg'], ['0', '10deg'], ['2', '8deg'], ['6', '-12deg']].map(([digit, tilt], index) => `<span style="--tilt:${tilt};${at(index * 110)}">${digit}</span>`).join('');
    $('scene').innerHTML = `<section class="panel choice"><h1 class="sr">PadelLiga Wrapped 2026</h1><div class="year" aria-hidden="true">${digits}</div>
      <div class="band" aria-hidden="true"><div>${'<span>Wrapped</span>'.repeat(32)}</div></div>${actions}</section>`;
    $('bars').innerHTML = '<span class="bar"><i></i></span>';
    $('bars').style.removeProperty('--seconds');
    ['pause', 'back', 'next'].forEach(id => { $(id).hidden = true; });
    stage.classList.remove('is-asking', 'is-playing');
    setHeld(false);
  }

  async function start(kind) {
    const button = stage.querySelector(`[data-action="${kind}"], #login [type="submit"]`);
    if (button) { button.disabled = true; button.textContent = 'Einen Moment …'; }
    try {
      const scenes = await (kind === 'league' ? leagueScenes() : personalScenes());
      if (!scenes.length) return renderChoice('Für 2026 gibt es von dir noch keine Partien oder Tipps. Schau dir so lange die Liga an.');
      state.scenes = scenes;
      ['pause', 'back', 'next'].forEach(id => { $(id).hidden = false; });
      show(0);
    } catch (error) {
      console.error('Wrapped konnte nicht geladen werden:', error);
      renderChoice('Das hat leider nicht geklappt. Bitte versuche es erneut.');
    }
  }

  // --- Story-Steuerung
  function show(index) {
    if (index < 0) return renderChoice();
    if (index >= state.scenes.length) return;
    state.index = index;
    const scene = state.scenes[index];
    // Das bisherige Bild bleibt liegen, bis der Übergang es zugedeckt hat.
    [...$('scene').children].slice(0, -1).forEach(element => element.remove());
    const previous = $('scene').lastElementChild;
    if (previous) { previous.inert = true; previous.setAttribute('aria-hidden', 'true'); }
    const act = document.createElement('div');
    act.className = 'act';
    act.innerHTML = scene.html;
    $('scene').append(act);
    images.apply(act);
    // Das erste Segment gehört der Auswahl.
    $('bars').style.setProperty('--seconds', `${scene.seconds}s`);
    $('bars').innerHTML = `<span class="bar done"><i></i></span>${state.scenes.map((_, position) =>
      `<span class="bar ${position < index ? 'done' : position === index ? 'active' : ''}"><i></i></span>`).join('')}`;
    // Die Farbe der Balken folgt den Flächen und muss mit jeder Szene neu beginnen.
    $('bars').style.animation = 'none';
    void $('bars').offsetWidth;
    $('bars').style.animation = '';
    stage.classList.add('is-playing');
    stage.classList.toggle('is-asking', Boolean(scene.quiz));
    setHeld(false);
    if (scene.card) {
      paintCard(state.design || window.PadelBrandingPreview.current());
      paintThumbs(act, scene).catch(error => console.error('Designauswahl konnte nicht gezeichnet werden:', error));
    }
  }

  // Die Karte hat ein eigenes Design; die Webseite behält ihres.
  function paintCard(design) {
    const scene = state.scenes[state.index];
    const act = $('scene').lastElementChild;
    const canvas = act.querySelector('.card');
    const share = act.querySelector('[data-action="share"]');
    state.design = design;
    share.disabled = true;
    act.querySelectorAll('[data-design]').forEach(option => option.setAttribute('aria-pressed', option.dataset.design === design));
    act.querySelector('.designs .note').textContent = window.PadelBrandingPreview.brandings.find(({ name }) => name === design).label;
    // Nacheinander gezeichnet gewinnt bei schnellem Wechsel immer die letzte Auswahl.
    scene.painting = Promise.resolve(scene.painting)
      .then(() => card.draw(canvas, scene.card, design))
      .then(() => card.toFile(canvas, design))
      .then(file => { scene.file = file; share.disabled = state.design !== design; })
      .catch(error => console.error('Endkarte konnte nicht gezeichnet werden:', error));
  }

  // Die Auswahl zeigt die eigene Karte klein in jedem Design.
  async function paintThumbs(act, scene) {
    await scene.painting;
    const canvas = document.createElement('canvas');
    for (const option of act.querySelectorAll('[data-design]')) {
      await card.draw(canvas, scene.card, option.dataset.design);
      const thumb = option.firstElementChild;
      const context = thumb.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(canvas, 0, 0, thumb.width, thumb.height);
      thumb.style.background = 'none';
    }
  }

  const clock = () => $('bars').querySelector('.active i')?.getAnimations()[0];
  function next() {
    if (!state.scenes.length) return;
    const running = clock();
    const { stops, panels, quiz } = state.scenes[state.index];
    // Ein Tipp vollendet zuerst den Aufbau, danach geht es zur nächsten Fläche oder Szene.
    const target = running && !quiz && !reducedMotion.matches
      && [...stops, ...panels.slice(1).map(panel => panel.at)].sort((one, two) => one - two).find(time => time > running.currentTime + 1);
    if (!target) return show(state.index + 1);
    [...$('scene').lastElementChild.getAnimations({ subtree: true }), ...$('bars').getAnimations({ subtree: true })].forEach(animation => { animation.currentTime = target; });
  }
  function answer(button) {
    const quiz = button.closest('.panel');
    const right = button.dataset.answer === 'right';
    quiz.querySelectorAll('[data-answer]').forEach(option => { option.disabled = true; });
    button.classList.add('picked');
    quiz.classList.add('answered');
    const solution = quiz.querySelector('[data-solution]');
    solution.textContent = `${right ? 'Genau!' : 'Knapp daneben.'} ${solution.dataset.solution}`;
    stage.classList.remove('is-asking');
  }
  const back = () => state.scenes.length && show(state.index - 1);

  function applyPause() { stage.classList.toggle('is-paused', state.held || state.pressed || document.hidden); }
  function setHeld(held) {
    state.held = held;
    stage.classList.toggle('is-held', held);
    $('pause').setAttribute('aria-label', held ? 'Weiter abspielen' : 'Pause');
    applyPause();
  }

  $('bars').addEventListener('animationend', event => event.animationName === 'fill' && show(state.index + 1));
  document.addEventListener('visibilitychange', applyPause);
  $('pause').addEventListener('click', () => setHeld(!state.held));
  $('next').addEventListener('click', next);
  $('back').addEventListener('click', back);
  $('close').addEventListener('click', () => state.scenes.length ? renderChoice() : location.assign('../'));

  $('scene').addEventListener('pointerdown', event => {
    if (!state.scenes.length || !event.isPrimary || event.button || event.target.closest('button, a, input, canvas')) return;
    state.pressed = event.timeStamp;
    applyPause();
  });
  const release = event => {
    if (!state.pressed) return;
    const tapped = event.type === 'pointerup' && event.timeStamp - state.pressed < HOLD_MS;
    state.pressed = 0;
    applyPause();
    if (!tapped) return;
    const box = stage.getBoundingClientRect();
    if (event.clientX - box.left < box.width / 3) back(); else next();
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  stage.addEventListener('contextmenu', event => state.scenes.length && event.preventDefault());

  document.addEventListener('keydown', event => {
    if (!state.scenes.length || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'ArrowRight') next();
    else if (event.key === 'ArrowLeft') back();
    else if (event.key === 'Escape') renderChoice();
    else if (event.key === ' ' && !event.target.closest('button')) { event.preventDefault(); setHeld(!state.held); }
  });

  $('scene').addEventListener('click', event => {
    const option = event.target.closest('[data-answer]');
    if (option) return answer(option);
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (!action) return;
    if (action === 'design') return paintCard(event.target.closest('[data-design]').dataset.design);
    if (action === 'share') return void card.share(state.scenes[state.index].file);
    if (action === 'again') return renderChoice();
    if (action === 'league' || (action === 'personal' && state.session)) return void start(action);
    state.showLogin = action === 'personal';
    renderChoice();
    if (state.showLogin) $('email').focus();
  });
  $('scene').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    const { data, error } = await state.client.auth.signInWithPassword({ email: form.email.value.trim(), password: form.password.value })
      .catch(reason => ({ data: null, error: reason }));
    if (error) {
      submit.disabled = false;
      form.querySelector('.message').textContent = error.code === 'invalid_credentials' ? 'E-Mail oder Passwort stimmt nicht.' : 'Das hat leider nicht geklappt. Bitte versuche es erneut.';
      return;
    }
    state.session = data.session;
    state.showLogin = false;
    start('personal');
  });

  async function init() {
    if (!window.supabase?.createClient && !window.PADEL_SUPABASE_CLIENT) return renderChoice('Die Daten sind gerade nicht erreichbar. Bitte lade die Seite neu.');
    state.client = window.PADEL_SUPABASE_CLIENT ||= window.supabase.createClient(config.url, config.publishableKey);
    renderChoice();
    loadData().catch(() => {});
    const { data } = await state.client.auth.getSession().catch(() => ({ data: null }));
    state.session = data?.session || null;
    if (state.session && !state.scenes.length) renderChoice();
  }
  init();
})();
