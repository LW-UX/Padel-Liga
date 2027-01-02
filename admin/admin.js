(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const dialog = $('#editor');
  const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const formats = { league: 'Liga', cup: 'PadelCup', groups: 'Gruppenphase mit K.-o.', divisions: 'Spielklassen',
    americano: 'Americano', mexicano: 'Mexicano' };
  const sets = { tiebreak: 'Zwei Gewinnsätze mit Match-Tiebreak', best3: 'Zwei Gewinnsätze mit drittem Satz',
    two: 'Zwei feste Sätze', one: 'Ein Gewinnsatz', short: 'Ein Kurzsatz', short2: 'Zwei Kurzsätze mit Match-Tiebreak' };
  const scoring = { liga: 'PadelLiga', classic: '3–1–0', sets: 'Ein Punkt je Satz', fip: 'FIP' };
  const themes = { neutral: 'Neutral', summer: 'Sommer', winter: 'Winter', cup: 'Cup' };
  const partners = { rotating: 'Wechselnde Partner', fixed: 'Feste Doppel' };
  const finish = { automatic: 'Automatisch', manual: 'Manuelle Freigabe' };
  const accounts = { active: 'Konto aktiv', pending: 'Eingeladen', assigned: 'E-Mail zugeordnet', none: 'Ohne Konto' };
  const defaults = { format: 'league', partners: 'rotating', theme: 'neutral', sets: 'tiebreak',
    scoring: 'liga', games: 6, places: 4, weight: 100, tips: true, finish: 'automatic' };
  const canRelease = r => r.format === 'league' && r.partners === 'rotating' && r.theme !== 'cup'
    && r.sets === 'tiebreak' && r.scoring === 'liga' && r.finish === 'automatic'
    && [0,4,8].includes(Number(r.places));
  const icon = window.PadelMenuIcon;
  let client, data, userId, selected, busy = false, generation = 0, page = 'dashboard';
  const drafts = () => data.documents.filter(d => d.kind === 'draft');
  const templates = () => data.documents.filter(d => d.kind === 'template');
  const competitions = () => [...drafts(), ...data.seasons];
  const find = id => [...data.documents, ...data.seasons].find(d => d.id === id);
  const person = id => data.players.find(p => p.id === id);
  const button = (label, action, id = '', style = 'secondary-button') =>
    `<button type="button" class="${style}" data-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
  const options = (values, value) => Object.entries(values).map(([v,label]) =>
    `<option value="${esc(v)}" ${String(value) === v ? 'selected' : ''}>${esc(label)}</option>`).join('');
  function select(name,label,values,value) {
    const source = Array.isArray(values);
    const count = source ? values.length : Object.keys(values).length;
    const items = source ? competitionOptions(values,value) : options(values,value);
    const buttons = name!=='picker' && count>0 && count<=4;
    return `<div class="training-picker"><label id="${name}-label"${buttons?'':` for="${name}-toggle"`}>${esc(label)}</label>
      <select name="${name}" hidden>${name==='picker'?'<option value="">Alle Wettbewerbe</option>':''}${items}</select>
      ${buttons ? `<div class="toggle" role="group" aria-labelledby="${name}-label"></div>` : `<button type="button" class="secondary-button secondary-button--dropdown" id="${name}-toggle"
        aria-labelledby="${name}-label ${name}-toggle" aria-haspopup="listbox" aria-expanded="false"
        aria-controls="${name}-menu" popovertarget="${name}-menu"></button>
      <div class="picker-menu" id="${name}-menu" popover role="listbox" aria-labelledby="${name}-label"></div>`}
    </div>`;
  }
  const input = (name,label,value,attrs = '') =>
    `<label>${esc(label)}<input name="${name}" required value="${esc(value)}" ${attrs}></label>`;
  const section = (title,rows,empty) => `<section><h2 class="section-subtitle">${esc(title)}</h2>${rows.join('') || `<p>${esc(empty)}</p>`}</section>`;
  const line = (title,note,actions = '') => `<div class="line"><div><strong>${esc(title)}</strong>
    <small>${esc(note)}</small></div><div class="actions">${actions}</div></div>`;
  const summary = rows => `<dl class="summary">${rows.map(([key,val]) =>
    `<div><dt>${esc(key)}</dt><dd>${esc(val)}</dd></div>`).join('')}</dl>`;
  const date = d => d ? new Date(d.slice(0,10)+'T12:00:00').toLocaleDateString('de-DE') : 'Datum offen';

  // Das Formular behält seine Werte und Änderungsereignisse auch bei dynamischen Optionen.
  function updatePickers(root) {
    for (const field of root.querySelectorAll('select')) {
      const control = field.nextElementSibling;
      if (control.matches('button')) {
        control.textContent = field.selectedOptions[0]?.label || 'Keine Auswahl';
        control.disabled = !field.length;
        continue;
      }
      if (!control.childElementCount) {
        control.innerHTML = [...field.options].map(item =>
          `<button type="button" value="${esc(item.value)}">${esc(item.label)}</button>`).join('');
      }
      control.querySelectorAll('button').forEach((button,index) => {
        const item = field.options[index];
        button.disabled = item.disabled;
        button.classList.toggle('active',item.selected);
        button.setAttribute('aria-pressed',String(item.selected));
      });
    }
  }

  dialog.addEventListener('click',event => {
    const choice = event.target.closest('.toggle button');
    if (!choice || choice.disabled || choice.classList.contains('active')) return;
    const field = choice.parentElement.previousElementSibling;
    field.value = choice.value;
    updatePickers(choice.closest('.training-picker'));
    field.dispatchEvent(new Event('change',{bubbles:true}));
  });

  function openPicker(menu) {
    const toggle = menu.previousElementSibling;
    const field = toggle.previousElementSibling;
    const option = item => `<button type="button" class="picker-option${item.selected?' active':''}"
      role="option" aria-selected="${item.selected}" tabindex="-1" data-index="${item.index}"
      ${item.disabled?'disabled':''}>${esc(item.label)}</button>`;
    menu.innerHTML = [...field.children].map(item => item.matches('optgroup') ?
      `<div role="group" aria-label="${esc(item.label)}"><h3 aria-hidden="true">${esc(item.label)}</h3>
        ${[...item.children].map(option).join('')}</div>` : option(item)).join('');

    requestAnimationFrame(() => {
      if (!menu.matches(':popover-open')) return;
      positionPicker(menu);
      const active = menu.querySelector('.active') || menu.querySelector(':enabled');
      active?.focus({preventScroll:true});
      if (active) menu.scrollTop = active.offsetTop - (menu.clientHeight-active.offsetHeight)/2;
    });

    menu.onclick = event => {
      const choice = event.target.closest('[role=option]');
      if (!choice || choice.disabled) return;
      field.selectedIndex = Number(choice.dataset.index);
      toggle.textContent = field.selectedOptions[0].label;
      menu.hidePopover();
      toggle.focus({preventScroll:true});
      field.dispatchEvent(new Event('change',{bubbles:true}));
    };
  }

  document.addEventListener('beforetoggle',event => {
    const menu = event.target;
    if (!menu.matches('.picker-menu')) return;
    const open = event.newState==='open';
    menu.parentElement.classList.toggle('open',open);
    menu.previousElementSibling.setAttribute('aria-expanded',String(open));
    if (open) openPicker(menu);
  },true);
  document.addEventListener('keydown',event => {
    const picker = event.target.closest('.training-picker:has(.picker-menu)');
    if (!picker || !['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const menu = picker.querySelector('.picker-menu');
    if (!menu.matches(':popover-open')) return menu.showPopover();
    const items = [...menu.querySelectorAll('[role=option]:enabled')];
    const index = items.indexOf(event.target) + (event.key==='ArrowDown'?1:-1);
    items[event.key==='Home'?0:event.key==='End'?items.length-1:(index+items.length)%items.length]?.focus();
  });
  // Das Menü darf am Dialogrand über dessen scrollbaren Inhalt hinausragen.
  function positionPicker(menu) {
    const { left, width, bottom } = menu.parentElement.getBoundingClientRect();
    const top = bottom - menu.previousElementSibling.offsetHeight;
    if (bottom < 0 || top > innerHeight) return menu.hidePopover();
    const below = innerHeight - bottom - 16;
    menu.style.width = width+'px';
    const above = menu.scrollHeight + 2 > below && top > innerHeight-bottom;
    Object.assign(menu.style,{
      left:left+'px', top:above?'auto':bottom+8+'px', bottom:above?innerHeight-top+8+'px':'auto',
      maxHeight:Math.min(360,above?top-16:below)+'px'
    });
  }
  window.addEventListener('resize',()=>$('.picker-menu:popover-open')?.hidePopover());
  document.addEventListener('scroll',event => {
    const menu = $('.picker-menu:popover-open');
    if (menu && event.target!==menu && event.target.contains(menu)) positionPicker(menu);
  },true);
  document.addEventListener('focusin',event => {
    const menu = $('.picker-menu:popover-open');
    if (menu && !menu.parentElement.contains(event.target)) menu.hidePopover();
  });

  function deny(text) {
    generation++;
    userId = data = selected = null;
    page = 'dashboard';
    dialog.close();
    dialog.replaceChildren();
    $('#workspace').hidden = true;
    for (const id of ['#view','#message','#sidebar']) $(id).replaceChildren();
    $('#gate').hidden = false;
    $('#gate').innerHTML = `<h1 class="page-title">PadelAdmin</h1><p>${esc(text)}</p>
      <a class="primary-button" href="../?konto=1">Zum Konto</a> ${button('Erneut prüfen','retry')}`;
  }

  function notify(text, error = false) {
    const target = dialog.open ? $('#issue') : $('#message');
    target.hidden = !text;
    target.classList.toggle('error',error);
    target.textContent = text || '';
    if (text) target.scrollIntoView({block:'nearest'});
  }

  async function rpc(name, args) {
    const run = generation;
    const result = await client.rpc('padel_admin_' + name,args);
    if (run !== generation) throw new Error('Zugang wurde geändert.');
    if (result.error) {
      if (['42501','PGRST301'].includes(result.error.code)) deny('Für die Verwaltung sind Adminrechte erforderlich.');
      throw new Error(result.error.code === 'P0001' ? result.error.message :
        result.error.code === 'PGRST202' ? 'PadelAdmin ist in der Datenbank noch nicht freigeschaltet.' :
        'Die Anfrage ist fehlgeschlagen. Bitte prüfe die Verbindung und lade den Stand neu.');
    }
    return result.data;
  }

  async function load() {
    const overview = await rpc('overview');
    const profiles = new Map(window.PADEL_PLAYERS.map(p => [p.id,p]));
    overview.players = overview.players.map(p => ({...profiles.get(p.id),...p}));
    data = overview;
    if (selected && !find(selected)) selected = null;
    $('#gate').hidden = true;
    $('#workspace').hidden = false;
    render();
  }

  async function checkSession(refresh = false) {
    const run = generation;
    try {
      const session = (await client.auth.getSession()).data.session;
      if (run !== generation) return;
      if (!session) return deny('Melde dich zuerst mit deinem Admin-Konto bei der PadelLiga an.');
      if (userId && userId !== session.user.id) deny('Das Konto wurde gewechselt.');
      userId = session.user.id;
      if (!data || refresh) await load();
      else await rpc('overview'); // Check the server role without overwriting an open form.
    } catch (e) {
      if (run === generation) deny(e.message);
    }
  }

  function rulesFor(d) {
    if (d.rules) return d.rules;
    const cup = d.mode === 'knockout_redraw' || d.theme === 'cup';
    return {...defaults, format:cup?'cup':'league',theme:d.theme,tips:d.tips,places:cup ? 0 : d.places};
  }

  function status(d) {
    if (d.kind === 'draft') return ['draft','Entwurf'];
    if (d.completed) return ['done','Abgeschlossen'];
    return d.active ? ['active','Aktiv'] : ['upcoming','Vorbereitet'];
  }

  function competitionOptions(list, current) {
    return ['Vorlagen','Aktiv','Vorbereitet','Entwurf','Abgeschlossen'].map(group => {
      const items = list.filter(d => (d.kind==='template' ? 'Vorlagen' : status(d)[1]) === group);
      return items.length ? `<optgroup label="${group}">${items.map(d =>
        `<option value="${esc(d.id)}" ${current===d.id?'selected':''}>${esc(d.title)}</option>`).join('')}</optgroup>` : '';
    }).join('');
  }

  function row(d) {
    const [state,label] = status(d);
    const r = rulesFor(d);
    return line(d.title,`${formats[r.format]} · ${date(d.starts_on)} · ${d.roster.length} Spieler`,
      `<span class="pill ${state}">${label}</span>` + button('Öffnen','detail',d.id));
  }

  function dashboard() {
    const current = data.seasons.filter(d => !d.completed);
    const tasks = [];
    for (const d of current) {
      if (d.pending) tasks.push(line(d.title,`${d.pending} Ergebnisse zu bestätigen`,
        '<a class="secondary-button" href="../?konto=1">Zum Konto</a>'));
      if (!d.schedule && !d.games) tasks.push(line(d.title,'Spielplan ausstehend',button('Ansehen','detail',d.id)));
    }
    for (const d of drafts()) tasks.push(line(d.title,'Entwurf prüfen',button('Bearbeiten','edit',d.id)));
    const metrics = [[current.filter(d => d.active).length,'Aktive Wettbewerbe'],
      [drafts().length,'Entwürfe'],[data.players.length,'Spieler']];
    return `<div class="metrics">${metrics.map(([n,s]) => `<div class="metric"><strong>${n}</strong><span>${s}</span></div>`).join('')}</div>`
      + section('Offene Aufgaben',tasks,'Alles erledigt.')
      + section('Laufende und kommende Wettbewerbe',current.map(row),'Noch keine Wettbewerbe veröffentlicht.');
  }

  function detail(d) {
    const r = rulesFor(d);
    const actions = (d.kind ? button('Bearbeiten','edit',d.id,'primary-button') : '') +
      button('Kopieren','copy',d.id) + button('Als Vorlage speichern','template',d.id) +
      (d.completed ? button('Folgesaison','successor',d.id) : '') +
      (d.kind ? button('Verwerfen','discard',d.id,'subtle danger') : '');
    return `<div class="actions">${actions}</div><section>${summary([
      ['Status', status(d)[1]],['Start',date(d.starts_on)],['Format',formats[r.format]],['Partner',partners[r.partners]],
      ['PadelTipp',r.tips?'Aktiv':'Aus'],['Endrunde',r.places?`Top ${r.places}`:'–'],
      ...(d.rules ? [['Partien pro Person',r.games],['Elo',r.weight+' %'],['Satzformat',sets[r.sets]],['Tabellenpunkte',scoring[r.scoring]]] : []),
      ...(!d.kind ? [['Offene Partien',d.open+' von '+d.games],['Ausstehende Bestätigungen',d.pending]] : []),
      ...((d.predecessor||d.source) ? [['Vorgänger',find(d.predecessor||d.source)?.title]] : []),
      ...data.seasons.filter(s => s.source === d.id).map(s => ['Folgesaison',s.title])
    ])}</section>` +
      (d.locked ? '<p class="note">Die Zusagen sind verbindlich. Die sportlichen Regeln sind gesperrt.</p>' : '') +
      section(`${d.kind?'Vorgemerkt':'Teilnehmer'} (${d.roster.length})`,d.roster.map(id => {
        const p = person(id);
        return line(p?.name || id,p?.firma,esc(p?.elo ?? '–')+' Elo aktuell');
      }),'Noch keine Spieler ausgewählt.');
  }

  function render() {
    const current = selected && find(selected);
    if (page === 'detail' && !current) page = 'dashboard';
    const titles = {dashboard:'Übersicht',competitions:'Wettbewerbe',players:'Spieler',templates:'Vorlagen'};
    const navItem = (key, label, iconName = key, id = '') =>
      `<button type="button" class="menu-item-with-icon${page === key ? ' active' : ''}" data-action="${key}" data-id="${esc(id)}"${page === key ? ' aria-current="page"' : ''}>${icon(iconName)}<span>${esc(label)}</span></button>`;
    $('#sidebar').innerHTML = `<nav class="site-nav" aria-label="Verwaltung">${Object.entries(titles).map(([key,label]) =>
      navItem(key,label)).join('')}</nav>
      ${select('picker','Wettbewerb auswählen',competitions(),selected)}
      ${current ? `<nav class="site-nav" aria-label="Wettbewerb">${navItem('detail','Details und Teilnehmer','list',current.id)}</nav>` : ''}
      <button data-action="refresh" class="subtle">Aktualisieren</button>`;
    updatePickers($('#sidebar'));
    const list = page === 'players';
    const canCreate = !current && (page === 'dashboard' || page === 'competitions');
    const title = page==='detail' ? current.title : titles[page];
    const action = list ? 'Spieler hinzufügen' : 'Wettbewerb erstellen';
    let html = `<header class="sh"><h1 class="page-title">${esc(title)}</h1>
      ${list || canCreate ? `<button class="primary-button" data-action="${list ? 'player' : 'new'}">${icon('add')}${action}</button>` : ''}</header>`;
    if (page==='dashboard') html += dashboard();
    if (page==='detail') html += detail(current);
    if (page==='competitions') html += section('Entwürfe',drafts().map(row),'Keine Entwürfe vorhanden.')
      + section('Veröffentlicht',data.seasons.map(row),'Noch keine Wettbewerbe veröffentlicht.');
    if (list) html += `<div class="line"><span><input id="search" type="search" aria-label="Spieler suchen" placeholder="Name oder Firma"></span>
      <a class="secondary-button" href="../?konto=1">Spielerzugänge im Konto</a></div>
      <div id="people"></div>`;
    if (page==='templates') html += section('Gespeicherte Regeln',templates().map(d =>
      line(d.title,formats[d.rules.format]+' · '+partners[d.rules.partners],button('Verwenden','copy',d.id)+
        button('Bearbeiten','edit',d.id)+button('Löschen','discard',d.id,'subtle danger'))),
      'Öffne einen Wettbewerb und wähle „Als Vorlage speichern“.');
    $('#view').innerHTML = html;
    if (list) renderPlayers('');
  }

  function renderPlayers(term) {
    $('#people').innerHTML = data.players.filter(p => (p.name+' '+p.firma).toLowerCase().includes(term.trim().toLowerCase()))
      .map(p => line(p.name,p.firma+' · '+(p.published ? accounts[p.account] : 'Privates Profil'),
        `<span>${esc(p.elo ?? '–')} Elo</span>`+button('Bearbeiten','player',p.id))).join('') || '<p>Keine Spieler gefunden.</p>';
  }


  function modal(title,body,footer,submit) {
    dialog.innerHTML = `<button class="secondary-button modal-close-button" type="button" aria-label="Dialog schließen" data-action="close"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6 18 18M18 6 6 18"/></svg></button>
      <form class="dialog-card"><h2 id="editor-heading">${esc(title)}</h2>
      ${body}<p id="issue" role="alert" hidden></p><footer>${footer}</footer></form>`;
    const form = dialog.querySelector('form');
    form.onsubmit = event => {
      event.preventDefault();
      run(() => submit(form,new FormData(form),event.submitter?.value));
    };
    updatePickers(form);
    if (!dialog.open) dialog.showModal();
    form.scrollTop = 0;
    return form;
  }

  function submitButton(text,value='save',style='primary-button') {
    return `<button type="submit" class="${style}" value="${value}">${esc(text)}</button>`;
  }

  function playerEditor(id) {
    const p = person(id) || {};
    const typical = data.players.filter(p => p.published && p.firma !== 'Test')
      .map(p => p.elo).filter(Boolean).sort((a,b)=>a-b);
    const mid = Math.floor(typical.length/2);
    const median = typical.length ? Math.round((typical[mid] + typical[typical.length-1-mid])/2) : null;
    const fields = input('name','Anzeigename',p.name,'maxlength="60"') +
      input('initials','Kürzel',p.initials,'maxlength="8"') +
      input('firma','Firma oder Gruppe',p.firma,'maxlength="60"') +
      input('elo',p.published?'Aktuelle Elo':'Ersteinstufung (Elo)',p.published ? p.elo : (p.elo ?? median),
        'type="number" min="1" '+(p.published?'disabled':'')) +
      select('profileEmoji','Profilbild',{ '👩':'👩 Frau','👨':'👨 Mann' },p.profileEmoji) +
      select('handedness','Schlaghand',{right:'Rechts',left:'Links'},p.handedness) +
      input('racket','Schläger',p.racket,'maxlength="100"') +
      select('racketShape','Schlägerform',{round:'Rund',teardrop:'Tropfen',diamond:'Diamant'},p.racketShape);
    modal(id?'Spieler bearbeiten':'Spieler hinzufügen',
      `<div class="fields">${fields}</div><p class="note">${p.published ?
        'Änderungen an den Stammdaten sind öffentlich. Die Elo und der Kontozugang bleiben unverändert.' :
        'Das Profil bleibt bis zur ersten Ligafreigabe privat. Es wird keine Einladung verschickt. '+
        (median ? `Als Orientierung liegt die mittlere Elo (Median) bei ${median}.` : '')}</p>`,
      submitButton(p.published?'Öffentlich speichern':'Speichern'),async (_,values) => {
        await rpc('player',{p_id:id||null,p_revision:p.revision||0,p_data:Object.fromEntries(values)});
        await saved('Spielerprofil gespeichert.','players');
      });
  }

  function start() {
    const sources = [...templates(),...competitions()];
    const choices = {new:'Schnellstart',copy:'Kopie oder Vorlage',successor:'Folgesaison'};
    const form = modal('Wettbewerb erstellen',
      select('way','Einrichtung',choices,'new')+ '<div id="origin"></div><p class="note" id="explain"></p>',
      submitButton('Weiter'),(_,values) => {
        const d = find(values.get('source'));
        competitionEditor(values.get('way'),d);
      });
    const adapt = () => {
      const mode = form.elements.way.value;
      const list = sources.filter(d => mode!=='successor' || d.completed);
      $('#origin').innerHTML = mode==='new' || !list.length ? '' : select('source','Ausgangswettbewerb',list);
      updatePickers(form);
      $('#explain').textContent = mode==='new' ? 'Starte mit den bewährten Ligaregeln und passe sie bei Bedarf an.' :
        !list.length ? 'Noch keine passende Vorlage oder Saison vorhanden.' :
        mode==='copy' ? 'Übernimmt die Einstellungen ohne Termine, Teilnehmer oder Ergebnisse.' :
        'Übernimmt die Regeln und merkt die bisherigen Teilnehmer unverbindlich vor.';
      form.querySelector('[type=submit]').disabled = mode!=='new' && !list.length;
    };
    form.onchange = event => { if (event.target.name==='way') adapt(); };
    adapt();
  }

  function competitionEditor(action,source) {
    const editing = action==='edit';
    const template = action==='template' || (editing && source.kind==='template');
    const doc = editing ? source : {
      id:crypto.randomUUID(),revision:0,kind:template?'template':'draft',
      title:template?source.title+' – Vorlage':'',starts_on:'',
      roster:action==='successor'?source.roster:[],
      predecessor:action==='successor'?source.id:null,
      rules:source ? rulesFor(source) : defaults
    };
    const r = doc.rules;
    const controls = select('theme','Saison',themes,r.theme) +
      select('partners','Partner',partners,r.partners) +
      input('games','Partien pro Person',r.games,'type="number" min="1"') +
      select('places','Endrunde',{},r.places) +
      select('sets','Satzformat',sets,r.sets) +
      select('scoring','Tabellenpunkte',scoring,r.scoring) +
      input('weight','Elo-Gewichtung (%)',r.weight,'type="number" min="0"') +
      select('finish','Abschluss',finish,r.finish) +
      `<label class="check"><input type="checkbox" name="tips" ${r.tips?'checked':''}>PadelTipp</label>`;
    const players = template?'':`<details><summary id="count"></summary>
      <p>Die Auswahl ist unverbindlich. Du bestätigst die Zusagen erst bei der Veröffentlichung.</p>
      <div class="roster">${data.players.map(p =>
        `<label class="check"><input name="players" type="checkbox" value="${esc(p.id)}" ${doc.roster.includes(p.id)?'checked':''}>
        <span>${esc(p.name)} · ${esc(p.firma)}</span>${esc(p.elo ?? '–')}</label>`).join('') || '<p>Lege zuerst Spieler an.</p>'}</div></details>`;
    const form = modal(template?'Vorlage bearbeiten':editing?'Entwurf bearbeiten':'Wettbewerb einrichten',
      `<div class="fields">${input('title',template?'Vorlagenname':'Name',doc.title,'maxlength="60" autofocus')}
        ${template?'':'<label>Startdatum<input type="date" name="starts_on" value="'+esc(doc.starts_on)+'"></label>'}
        ${select('format','Format',formats,r.format)}</div>
        <details><summary>Erweiterte Einstellungen</summary><div class="fields">${controls}</div></details>
        ${players}<div class="note" id="preview"></div>`,
      (template?'':submitButton('Entwurf speichern','save','secondary-button'))+
        submitButton(template?'Vorlage speichern':'Zur Prüfung',template?'save':'review'),
      async (_,v,intent) => {
        const payload = {
          kind:doc.kind,title:v.get('title').trim(),starts_on:v.get('starts_on')||null,
          predecessor:doc.predecessor,roster:v.getAll('players'),
          rules:{format:v.get('format'),partners:v.get('partners'),theme:v.get('theme'),
            sets:v.get('sets'),scoring:v.get('scoring'),weight:Number(v.get('weight')),
            places:Number(v.get('places')),games:Number(v.get('games')),finish:v.get('finish'),tips:v.has('tips')}
        };
        const revision = await rpc('save',{p_id:doc.id,p_revision:doc.revision,p_data:payload});
        if (intent==='review') {
          const savedDoc = {...payload,revision,id:doc.id};
          data.documents = [savedDoc,...data.documents.filter(d=>d.id!==doc.id)];
          selected = doc.id;
          page = 'detail';
          render();
          review(savedDoc);
        } else {
          if (!template) selected=doc.id;
          await saved(template?'Vorlage gespeichert.':'Entwurf gespeichert.',template?'templates':'detail');
        }
      });
    const f = form.elements;
    function update(first) {
      const mode=f.format.value;
      const rotating=f.partners.value==='rotating';
      const prev=first?r.places:Number(f.places.value);
      const sizes = [2,4,8,16,32,64,128].filter(n => n===128 ? mode==='cup' && rotating : n!==2 || !rotating);
      f.places.innerHTML=options({0:'Keine',...Object.fromEntries(sizes.map(n=>[n,'Top '+n]))},prev);
      if (f.sets.value!=='best3' && f.scoring.value==='fip') f.scoring.value='liga';
      f.scoring.querySelector('[value=fip]').disabled=f.sets.value!=='best3';
      updatePickers(form);
      f.weight.readOnly=['league','cup'].includes(mode);
      if (f.weight.readOnly) f.weight.value=100;
      if (!template) $('#count').textContent=`Spieler vormerken (${form.querySelectorAll('[name=players]:checked').length})`;
      const supported=canRelease(Object.fromEntries(new FormData(form)));
      $('#preview').textContent=supported ?
        `${partners[f.partners.value]} · ${f.games.value} Partien pro Person · ${Number(f.places.value)?'Top '+f.places.value:'Ohne Endrunde'} · PadelTipp ${f.tips.checked?'an':'aus'}` :
        'Diese Variante lässt sich vorbereiten. Veröffentlicht werden kann bislang die Liga mit wechselnden Partnern, Match-Tiebreak, PadelLiga-Punkten, automatischem Abschluss und ohne Endrunde oder mit Top 4 bzw. 8.';
    }
    form.onchange=() => update(false);
    update(true);
  }

  function review(d) {
    const r=d.rules;
    const reasons=[];
    if (!d.starts_on) reasons.push('Startdatum fehlt.');
    if (!canRelease(r)) reasons.push('Diese Variante ist derzeit nur als Entwurf verfügbar.');
    if (d.roster.length<Math.max(4,r.places)) reasons.push(`Mindestens ${Math.max(4,r.places)} Spieler erforderlich.`);
    if (d.roster.some(id=>!person(id)?.elo)) reasons.push('Mindestens eine Ersteinstufung fehlt.');
    modal('Freigabe prüfen',summary([['Wettbewerb',d.title],['Beginn',date(d.starts_on)],
      ['Format',formats[r.format]],['Partner',partners[r.partners]],['Partien pro Person',r.games],
      ['Endrunde',r.places?'Top '+r.places:'Keine'],['Satzformat',sets[r.sets]],['Tabellenpunkte',scoring[r.scoring]],
      ['Elo',r.weight+' %'],['PadelTipp',r.tips?'Aktiv':'Aus'],['Abschluss',finish[r.finish]],['Saison',themes[r.theme]]])+
      `<div><h3>${d.roster.length} Teilnehmer</h3><p>${d.roster.map(id=>esc(person(id)?.name)).join(', ')}</p></div>`+
      (reasons.length ? `<p class="note">Entwurf gespeichert. ${reasons.join(' ')}</p>` :
        `<p class="note">Die Saison und die ausgewählten Spieler werden öffentlich sichtbar. Die bisherige Standardsaison bleibt aktiv. Es wird kein Spielplan erstellt und keine Einladung versendet.</p>
        <label class="check"><input type="checkbox" required>Alle ausgewählten Spieler haben verbindlich zugesagt. Die sportlichen Regeln werden gesperrt.</label>`),
      button('Zurück','edit',d.id)+(reasons.length?button('Schließen','close'):submitButton('Liga veröffentlichen')),
      async (_,values) => {
        if (reasons.length || !values) return;
        selected=await rpc('publish',{p_id:d.id,p_revision:d.revision,p_confirmed:true});
        await saved('Liga veröffentlicht. Die Saison ist in der Saisonauswahl verfügbar.','detail');
      });
  }

  async function saved(text,next) {
    dialog.close();
    page=next;
    await load();
    notify(text);
  }

  async function run(work) {
    if (busy) return;
    busy=true;
    const runId=generation;
    try {
      notify('');
      await work();
    } catch (e) {
      if (runId===generation) notify(e.message,true);
    } finally { busy=false; }
  }

  function act(action,id) {
    if (action==='retry') return window.location.reload();
    if (!data) return;
    if (action==='close') return dialog.close();
    if (action==='refresh') return checkSession(true);
    if (action==='player') return playerEditor(id);
    if (action==='new') return start();
    if (['edit','template','copy','successor'].includes(action)) return competitionEditor(action,find(id));
    if (action==='discard') {
      const doc=find(id);
      return modal('Eintrag entfernen',`<p>„${esc(doc.title)}“ endgültig entfernen?</p>`,
        button('Abbrechen','close')+submitButton('Entfernen','discard','danger-button'),async () => {
          await rpc('discard',{p_id:id,p_revision:doc.revision});
          selected=null;
          await saved('Eintrag entfernt.',doc.kind==='template'?'templates':'competitions');
        });
    }
    if (action==='detail') selected=id;
    if (action==='dashboard' || action==='competitions') selected=null;
    page=action;
    render();
  }

  document.addEventListener('click',event => {
    const control=event.target.closest('[data-action]');
    if (control) run(()=>act(control.dataset.action,control.dataset.id));
  });
  document.addEventListener('change',event=>{
    if (event.target.name==='picker') run(()=>{
      act(event.target.value?'detail':'dashboard',event.target.value);
      $('#picker-toggle').focus({preventScroll:true});
    });
  });
  document.addEventListener('input',event=>{
    if (event.target.id==='search') renderPlayers(event.target.value);
  });
  dialog.addEventListener('cancel',event=>{ if (busy) event.preventDefault(); });
  dialog.addEventListener('close',()=>{ if (!dialog.open) dialog.replaceChildren(); });

  const config=window.PADEL_SUPABASE_CONFIG;
  if (!window.supabase?.createClient || !config?.publishableKey || !config.url) {
    deny('Die Verbindung zur PadelLiga konnte nicht hergestellt werden.');
    return;
  }
  client=window.PADEL_SUPABASE_CLIENT || window.supabase.createClient(config.url,config.publishableKey);
  client.auth.onAuthStateChange((event,session)=>{
    if (!session) deny('Melde dich mit deinem Admin-Konto an.');
    else if (event==='SIGNED_IN' && userId!==session.user.id) setTimeout(()=>checkSession(),0);
  });
  window.addEventListener('pageshow',event=>{ if (event.persisted) checkSession(true); });
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden && data) checkSession(); });
  setInterval(()=>{ if (!document.hidden && data && !busy) checkSession(); },60000);
  checkSession();
})();
