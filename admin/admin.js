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
  const capacity = r => r.format==='cup' ? Number(r.places)*(r.partners==='fixed'?2:1) : 20;
  const basis = {rank:'Platzierung',elo:'Elo',random:'Zufall'};
  const pairing = {strong:'Stärkste gegen Schwächste',balanced:'Ausgeglichen'};
  const nextRound = {bracket:'Fester Turnierbaum',repeat:'Verfahren erneut anwenden',random:'Neu auslosen'};
  const finals = {classic:'Siegerdoppel',four:'Final Four'};
  const canRelease = r => r.format==='cup' ? data.knockout && capacity(r)>=4 && ['one','tiebreak'].includes(r.sets)
    : r.format === 'league' && r.partners === 'rotating' && r.theme !== 'cup'
    && r.sets === 'tiebreak' && r.scoring === 'liga' && Number(r.games) === 6
    && [0,4,8,...(data.knockout?[16]:[])].includes(Number(r.places));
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
    const competitionsList = Array.isArray(values);
    if (!competitionsList && name !== 'format') {
      const entries = Object.entries(values);
      if (entries.length > 0 && entries.length <= 4) {
        const selected = entries.find(([key]) => key === String(value)) || entries[0];
        return `<fieldset class="radio-group"><legend>${esc(label)}</legend>
          ${entries.map(([key, text]) => `<label class="radio-option">
            <input type="radio" name="${name}" value="${esc(key)}"${key === selected[0] ? ' checked' : ''}>
            ${esc(text)}</label>`).join('')}</fieldset>`;
      }
    }
    const items = competitionsList ? competitionOptions(values,value) : options(values,value);
    return `<div class="training-picker"><label id="${name}-label" for="${name}-toggle">${esc(label)}</label>
      <select name="${name}" hidden>${name==='picker'?'<option value="">Alle Wettbewerbe</option>':''}${items}</select>
      <button type="button" class="secondary-button secondary-button--dropdown" id="${name}-toggle"
        aria-labelledby="${name}-label ${name}-toggle" aria-haspopup="listbox" aria-expanded="false"
        aria-controls="${name}-menu" popovertarget="${name}-menu"></button>
      <div class="picker-menu" id="${name}-menu" popover role="listbox" aria-labelledby="${name}-label"></div>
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
      const toggle = field.nextElementSibling;
      toggle.textContent = field.selectedOptions[0]?.label || 'Keine Auswahl';
      toggle.disabled = !field.length;
    }
  }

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
    const result = await client.rpc(name.startsWith('league_') || name==='cancel_match' ? name : 'padel_admin_' + name,args);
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
    return {...defaults, format:cup?'cup':'league',theme:d.theme,tips:d.tips,places:cup ? 16 : d.places};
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
      if (d.managed && d.roster.length<capacity(d.rules) && d.entries.some(e=>e.state==='waiting') && !d.schedule)
        tasks.push(line(d.title,'Freier Platz · Warteliste prüfen',button('Zur Vergabe','detail',d.id)));
      if (d.managed && d.schedule && !d.blockers.length)
        tasks.push(line(d.title,'Bereit zum Abschluss',button('Prüfen','detail',d.id)));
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
      ['PadelTipp',r.tips?'Aktiv':'Aus'],...ruleSummary(r),
      ...(!d.kind ? [['Offene Partien',d.open+' von '+d.games],['Ausstehende Bestätigungen',d.pending]] : []),
      ...((d.predecessor||d.source) ? [['Vorgänger',find(d.predecessor||d.source)?.title]] : []),
      ...data.seasons.filter(s => s.source === d.id).map(s => ['Folgesaison',s.title])
    ])}</section>` +
      (d.locked ? `<p class="note">Regeln gesperrt seit ${date(d.locked)} · ${esc(d.reason||'Verbindliche Zusage')}</p>` : '') +
      (d.managed ? leagueDetail(d) : '') +
      section(`${d.kind?'Vorgemerkt':'Teilnehmer'} (${d.roster.length})`,d.roster.map(id => {
        const p = person(id);
        return line(p?.name || id,p?.firma,esc(p?.elo ?? '–')+' Elo aktuell'+(d.managed&&!d.completed&&!(d.schedule&&r.format==='cup')?button(d.schedule?'Ersatz':'Abmelden',d.schedule?'replace':'leave',id,'subtle'):''));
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
    dialog.toggleAttribute('data-dialog-backdrop',footer.includes('data-dialog-close'));
    dialog.innerHTML = `<button class="secondary-button modal-close-button" type="button" aria-label="Dialog schließen" data-dialog-close="icon"></button>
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
    const suggestions = data.seasons.filter(s=>s.roster.length && s.theme!=='cup').map(s=>{
      const ratings=s.roster.map(id=>person(id)?.elo).filter(Boolean);
      return ['Durchschnitt · '+s.title,Math.round(ratings.reduce((a,b)=>a+b,0)/ratings.length)];
    }).concat(data.players.filter(x=>x.elo && x.id!==id).map(x=>[x.name,x.elo])).filter(([,n])=>n);
    const fields = input('name','Anzeigename',p.name,'maxlength="60"') +
      input('initials','Kürzel',p.initials,'maxlength="8"') +
      input('firma','Firma oder Gruppe',p.firma,'maxlength="60"') +
      input('elo',p.published?'Aktuelle Elo':'Ersteinstufung (Elo)',p.published ? p.elo : (p.elo ?? median),
        'type="number" min="1" '+(p.published?'disabled':'')) +
      (p.published?'':select('reference','Elo übernehmen von',Object.fromEntries([['','Eigener Wert'],
        ...suggestions.map(([label,n],i)=>['r'+i,label+' · '+n])]),'')) +
      select('profileEmoji','Profilbild',{ '👩':'👩 Frau','👨':'👨 Mann' },p.profileEmoji) +
      select('handedness','Schlaghand',{right:'Rechts',left:'Links'},p.handedness) +
      input('racket','Schläger',p.racket,'maxlength="100"') +
      select('racketShape','Schlägerform',{round:'Rund',teardrop:'Tropfen',diamond:'Diamant'},p.racketShape);
    const form=modal(id?'Spieler bearbeiten':'Spieler hinzufügen',
      `<div class="fields">${fields}</div><p class="note">${p.published ?
        'Änderungen an den Stammdaten sind öffentlich. Die Elo und der Kontozugang bleiben unverändert.' :
        'Das Profil bleibt bis zur ersten Ligafreigabe privat. Es wird keine Einladung verschickt. '+
        (median ? `Als Orientierung liegt die mittlere Elo (Median) bei ${median}.` : '')}</p>`,
      submitButton(p.published?'Öffentlich speichern':'Speichern'),async (_,values) => {
        await rpc('player',{p_id:id||null,p_revision:p.revision||0,p_data:Object.fromEntries(values)});
        await saved('Spielerprofil gespeichert.','players');
      });
    if (!p.published) form.onchange=event=>{
      if (event.target.name === 'reference' && event.target.value) {
        form.elements.elo.value = suggestions[Number(event.target.value.slice(1))][1];
      }
    };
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

  function ruleSummary(r) {
    const k=r.ko;
    const count=r.format==='cup'?capacity(r):Number(r.places);
    return [
      ...(r.format==='cup' ? [['Startplätze',capacity(r)+' Spieler'],['Finale',finals[k?.final||'classic']]]
        : [['Partien pro Person',r.games],['Endrunde',r.places?'Top '+r.places:'Keine'],['Tabellenpunkte',scoring[r.scoring]]]),
      ...(k && (count>=8||r.format==='cup'&&k.final==='classic') ? [
        ['Setzung',basis[k.basis]],...(k.basis==='random'?[]:[['Paarungen',pairing[k.pairing]]]),
        ...(count>=(k.final==='classic'?8:16)?[['Folgerunden',nextRound[k.next]]]:[])
      ] : []),
      ['Satzformat',sets[r.sets]],['Elo',r.weight+' %']
    ];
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
    const k=r.ko||{};
    const leagues=data.seasons.filter(s=>s.mode!=='knockout_redraw'&&s.theme!=='cup');
    const knockout=data.knockout?`<details id="ko"><summary>K.-o.-Runden</summary><div class="fields">
      ${select('final','Finale',finals,k.final)}
      ${select('basis','Grundlage',basis,k.basis)}
      ${select('source','Setzliste',{elo:'Elo-Rangliste',season:'Ligatabelle',manual:'Manuell'},k.source)}
      ${select('season','Ligatabelle',leagues,k.season)}
      ${select('pairing','Paarungen',pairing,k.pairing)}
      ${select('next','Folgerunden',nextRound,k.next||'repeat')}
      ${select('keep','Siegerpaare',{mix:'Neu zusammenstellen',keep:'Beibehalten'},k.partners)}
    </div></details>`:'';
    const controls = select('theme','Saison',themes,r.theme) +
      select('partners','Partner',partners,r.partners) +
      input('games','Partien pro Person',r.games,'type="number" min="1"') +
      select('places','Endrunde',{},r.places) +
      select('sets','Satzformat',sets,r.sets) +
      select('scoring','Tabellenpunkte',scoring,r.scoring) +
      input('weight','Elo-Gewichtung (%)',r.weight,'type="number" min="0"') +
      select('finish','Abschluss',finish,r.finish) +
      `<label class="check"><input type="checkbox" name="tips" ${r.tips?'checked':''}>Partietipps</label>`;
    const registration = select('registration','Anmeldung',registrationModes,r.registration||'manual')+
      '<div id="admission" class="fields">'+select('allocation','Platzvergabe',allocations,r.allocation||'order')+
      select('promotion','Nachrücken',{auto:'Automatisch',ask:'Zusage',manual:'Manuell'},r.promotion||'auto')+
      (template?'':timestamp('deadline','Anmeldefrist',doc.deadline))+'</div>';
    const bonus=Object.entries(questions).map(([key,title])=>
      `<div class="bonus-row"><label class="check"><input type="checkbox" name="question" value="${key}" ${r.questions?.[key]?'checked':''}>${title}</label>
      <input type="number" min="1" max="999" name="${key}" aria-label="Punkte für ${title}" value="${Number(r.questions?.[key])||4}"></div>`).join('');
    const players = template?'':`<details><summary id="count"></summary>
      <p>Die Auswahl bleibt bis zur Veröffentlichung unverbindlich. Bei Einladung und offener Anmeldung entscheiden die Spieler selbst.</p>
      <div class="roster">${data.players.map(p =>
        `<label class="check"><input name="players" type="checkbox" value="${esc(p.id)}" ${doc.roster.includes(p.id)?'checked':''}>
        <span>${esc(p.name)} · ${esc(p.firma)}</span>${esc(p.elo ?? '–')}</label>`).join('') || '<p>Lege zuerst Spieler an.</p>'}</div></details>`;
    const form = modal(template?'Vorlage bearbeiten':editing?'Entwurf bearbeiten':'Wettbewerb einrichten',
      `<div class="fields">${input('title',template?'Vorlagenname':'Name',doc.title,'maxlength="60" autofocus')}
        ${template?'':'<label>Startdatum<input type="date" name="starts_on" value="'+esc(doc.starts_on)+'"></label>'}
        ${select('format','Format',formats,r.format)}</div>
        <details><summary>Erweiterte Einstellungen</summary><div class="fields">${controls}</div></details>
        ${knockout}<details><summary>Anmeldung und Warteliste</summary><div class="stack">${registration}</div></details>
        <details><summary>Bonusfragen</summary><p>Punkte je richtiger Auswahl</p>${bonus}
        ${template?'':timestamp('bonus_deadline','Gemeinsamer Tippschluss',doc.bonus_deadline)}</details>
        ${players}<div class="note" id="preview"></div>`,
      (template?'':submitButton('Entwurf speichern','save','secondary-button'))+
        submitButton(template?'Vorlage speichern':'Zur Prüfung',template?'save':'review'),
      async (_,v,intent) => {
        const payload = {
          kind:doc.kind,title:v.get('title').trim(),starts_on:v.get('starts_on')||null,
          deadline:v.get('registration')==='manual'?null:instant(v.get('deadline')),bonus_deadline:instant(v.get('bonus_deadline')),
          predecessor:doc.predecessor,roster:v.getAll('players'),
          rules:{format:v.get('format'),partners:v.get('partners'),theme:v.get('format')==='cup'?'cup':v.get('theme'),
            ...(knockout && ['league','cup'].includes(v.get('format')) ? {ko:{
              basis:v.get('basis'),pairing:v.get('pairing'),source:v.get('source'),season:v.get('season'),
              next:v.get('next'),partners:v.get('keep'),final:v.get('format')==='league'?'four':v.get('partners')==='fixed'?'classic':v.get('final')
            }}:{}),
            sets:v.get('sets'),scoring:v.get('scoring'),weight:Number(v.get('weight')),
            registration:v.get('registration'),allocation:v.get('allocation'),promotion:v.get('promotion'),
            questions:Object.fromEntries(v.getAll('question').map(k=>[k,Number(v.get(k))])),
            places:Number(v.get('places')),games:Number(v.get('games')),finish:v.get('finish'),tips:v.has('tips')}
        };
        if (!data.classicLeague && (payload.rules.registration!=='manual' || payload.rules.finish==='manual' ||
            Object.keys(payload.rules.questions).length)) {
          throw new Error('Anmeldung, Bonusfragen und manueller Abschluss brauchen die Datenbankfreigabe für Phase 1.2.');
        }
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
    let previousFormat;
    function update(first) {
      const mode=f.format.value;
      const cup=mode==='cup';
      const changed=previousFormat!==mode;
      previousFormat=mode;
      const rotating=f.partners.value==='rotating';
      const prev=first&&r.places?r.places:changed?(cup?16:4):Number(f.places.value);
      const sizes = [2,4,8,16,32,64,128].filter(n => n===128 ? mode==='cup' && rotating : n!==2 || !rotating);
      f.places.innerHTML=options({...(!cup?{0:'Keine'}:{}),...Object.fromEntries(sizes.map(n=>[n,cup?n+(rotating?' Spieler':' Doppel'):'Top '+n]))},prev);
      $('#places-label').textContent=cup?'Feldgröße':'Endrunde';
      if (knockout) {
        const show=(name,on)=>{
          const field=form.querySelector('[name="'+name+'"]');
          (field.closest('fieldset,.training-picker')||field.parentElement).hidden=!on;
        };
        if(changed && !(first && r.ko)){
          f.basis.value=cup?'random':'rank';
          f.next.value=cup?'random':'repeat';
          f.final.value=cup?'classic':'four';
        }
        if(changed && !first && !cup && f.theme.value==='cup') f.theme.value='neutral';
        form.querySelector('[name=source][value=season]').disabled=!leagues.length;
        if(!leagues.length&&f.source.value==='season') f.source.value='elo';
        if(cup) f.scoring.value='liga';
        show('theme',!cup); show('games',!cup); show('scoring',!cup); show('weight',!cup);
        const count=Number(f.places.value)*(rotating?1:2);
        const hasDraw=cup||count>=8;
        const ranked=cup&&f.basis.value==='rank';
        $('#ko').hidden=!['cup','league'].includes(mode)||!hasDraw;
        show('final',cup&&rotating);
        const directFour=cup&&rotating&&count===4&&f.final.value==='four';
        show('basis',!directFour);
        show('source',ranked&&!directFour);
        show('season',ranked&&!directFour&&f.source.value==='season');
        show('pairing',f.basis.value!=='random'&&!directFour);
        show('next',count>=(cup&&(!rotating||f.final.value==='classic')?8:16));
        show('keep',rotating&&count>=(cup&&f.final.value==='classic'?8:16));
        for(const option of f.sets.options) option.disabled=cup&&!['one','tiebreak'].includes(option.value);
        if(f.sets.selectedOptions[0].disabled) f.sets.value='tiebreak';
      }
      if (f.sets.value!=='best3' && f.scoring.value==='fip') f.scoring.value='liga';
      form.querySelector('[name=scoring][value=fip]').disabled=f.sets.value!=='best3';
      updatePickers(form);
      f.weight.readOnly=['league','cup'].includes(mode);
      if (f.weight.readOnly) f.weight.value=100;
      if (!template) $('#count').textContent=`Spieler vormerken (${form.querySelectorAll('[name=players]:checked').length})`;
      $('#admission').hidden=f.registration.value==='manual';
      for(const field of form.querySelectorAll('[name=question]')) {
        const final=['champion','final_four_players'].includes(field.value);
        const unavailable=cup && ['company_winner','league_winner'].includes(field.value);
        field.closest('.bonus-row').hidden=unavailable;
        if(field.value==='champion') field.nextSibling.textContent=cup?'Cup-Sieger':'Sieger des Final Four';
        field.disabled=unavailable || (final && !Number(f.places.value));
        if(field.disabled) field.checked=false;
        f[field.value].disabled=!field.checked;
      }
      const supported=canRelease(Object.fromEntries(new FormData(form)));
      $('#preview').textContent=cup && data.knockout ?
        `${f.places.selectedOptions[0].label} · ${basis[f.basis.value]} · ${rotating?finals[f.final.value]:'Siegerdoppel'}` : supported ?
        `${partners[f.partners.value]} · ${f.games.value} Partien pro Person · ${Number(f.places.value)?'Top '+f.places.value:'Ohne Endrunde'} · PadelTipp ${f.tips.checked?'an':'aus'}` :
        'Diese Variante lässt sich als Entwurf speichern. Für die klassische Liga sind sechs Spiele pro Person, wechselnde Partner, Match-Tiebreak und PadelLiga-Punkte vorgesehen.';
    }
    form.onchange=() => update(false);
    update(true);
  }

  function review(d) {
    const r=d.rules;
    const reasons=[];
    if (!d.starts_on) reasons.push('Startdatum fehlt.');
    if (!canRelease(r)) reasons.push('Diese Variante ist derzeit nur als Entwurf verfügbar.');
    const manual=r.registration==='manual';
    if (!d.roster.length && r.registration!=='open') reasons.push('Bitte Spieler auswählen.');
    if (!data.classicLeague && (r.registration!=='manual' || r.finish==='manual' || Object.keys(r.questions).length)) reasons.push('Datenbankfreigabe für Phase 1.2 fehlt.');
    if (manual && d.roster.length>capacity(r)) reasons.push('Maximal '+capacity(r)+' Zusagen.');
    if (r.registration==='open' && !d.deadline) reasons.push('Anmeldefrist fehlt.');
    if (!manual && r.allocation==='rank' && !d.predecessor) reasons.push('Die Platzierung erfordert eine Folgesaison.');
    if (Object.keys(r.questions).length && !d.bonus_deadline) reasons.push('Tippschluss für Bonusfragen fehlt.');
    if (d.roster.some(id=>!person(id)?.elo)) reasons.push('Mindestens eine Ersteinstufung fehlt.');
    modal('Freigabe prüfen',summary([['Wettbewerb',d.title],['Beginn',date(d.starts_on)],
      ['Format',formats[r.format]],['Partner',partners[r.partners]],...ruleSummary(r),
      ['Anmeldung',registrationModes[r.registration]],['Vergabe',manual?'Manuell':allocations[r.allocation]],
      ['Partietipps',r.tips?'Aktiv':'Aus'],['Bonusfragen',Object.keys(r.questions).length],['Abschluss',finish[r.finish]],['Saison',themes[r.theme]]])+
      `<div><h3>${d.roster.length} Teilnehmer</h3><p>${d.roster.map(id=>esc(person(id)?.name)).join(', ')}</p></div>`+
      (reasons.length ? `<p class="note">Entwurf gespeichert. ${reasons.join(' ')}</p>` :
        `<p class="note">Die Saison und die ausgewählten Spieler werden öffentlich sichtbar. Der Spielplan folgt später. ${manual?'Die Standardsaison bleibt aktiv.':'Die Anmeldung erscheint im Spielerkonto. Es werden keine E-Mails verschickt.'}</p>
        <label class="check"><input type="checkbox" required>${manual?'Alle ausgewählten Spieler haben verbindlich zugesagt. Die sportlichen Regeln werden gesperrt.':'Anmeldung veröffentlichen. Die erste Zusage oder Tippabgabe sperrt die sportlichen Regeln.'}</label>`),
      button('Zurück','edit',d.id)+(reasons.length?button('Schließen','close'):submitButton(r.format==='cup'?'Cup veröffentlichen':'Liga veröffentlichen')),
      async (_,values) => {
        if (reasons.length || !values) return;
        selected=await rpc('publish',{p_id:d.id,p_revision:d.revision,p_confirmed:true});
        await saved((r.format==='cup'?'Cup':'Liga')+' veröffentlicht. Die Saison ist in der Saisonauswahl verfügbar.','detail');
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

  const registrationModes={manual:'Manuell',invite:'Einladung',open:'Offen'};
  const allocations={order:'Reihenfolge der Anmeldung',lot:'Los',elo:'Elo',rank:'Platz der Vorsaison',manual:'Manuell'};
  const questions={champion:'Sieger des Final Four',final_four_players:'Finalisten',league_winner:'Ligasieger',
    league_game_difference:'Beste Spieldifferenz',league_elo_gain:'Größter Elo-Gewinn',league_wins:'Meiste Siege',
    league_rate:'Beste Siegquote',company_winner:'Beste Firma im Schnitt'};
  const instant=value=>value?new Date(value).toISOString():null;
  const timestamp=(name,label,value)=>{
    const date=value && new Date(value);
    const local=date?new Date(date-date.getTimezoneOffset()*60000).toISOString().slice(0,16):'';
    return `<label>${esc(label)}<input type="datetime-local" name="${name}" value="${local}"></label>`;
  };
  const names=ids=>ids.map(id=>person(id)?.name||id).join(', ');
  const people=ids=>Object.fromEntries(ids.map(id=>[id,person(id)?.name||id]));
  const jobNames={queued:'Wartet auf den Server',running:'Suche läuft',paused:'Zwischenstand gespeichert',
    impossible:'Beide Gegnerstufen sind unlösbar',solved:'Geprüft und bereit zur Freigabe',
    stale:'Teilnehmer geändert',published:'Veröffentlicht'};
  const checkNames={sixDays:'Sechs Spieltage',fiveMatchesPerDay:'Fünf Partien je Spieltag',twoDoubles:'Zwei Doppel',
    oncePerDay:'Ein Einsatz je Spieltag',teamEloGap:'Maximal 120 Elo Abstand',sixMatches:'Sechs Einsätze',
    uniquePartners:'Kein doppelter Partner',atLeastElevenOpponents:'Mindestens elf Gegner',
    noThirdMeeting:'Kein drittes Duell',fourPerHalf:'Vier Gegner je Hälfte'};
  function leagueDetail(d) {
    if (d.completed) return `<a class="secondary-button" href="../?saison=${encodeURIComponent(d.id)}">Archiv öffnen</a>`;
    const job=d.draw;
    const canDraw=d.roster.length===20 && d.allocated && (!job||['impossible','stale'].includes(job.status));
    const entries=d.entries.filter(e=>!['confirmed','left'].includes(e.state));
    const state={waiting:d.allocated?'Warteliste':'Angemeldet',invited:'Eingeladen',offered:'Zusage ausstehend'};
    const signup=d.schedule?'':section('Anmeldung',[
      line(d.roster.length+' von '+capacity(d.rules)+' Plätzen',registrationModes[d.rules.registration]+(d.deadline?' · bis '+date(d.deadline):''),
        button('Spieler hinzufügen','enrol')+(!d.allocated?button('Plätze vergeben','allocate'):'')+
        (d.rules.registration!=='manual'?button('Frist ändern','deadline'):'')+(!d.locked&&d.rules.format==='league'?button('Endrunde','places'):'')),
      ...entries.map(e=>line(names([e.player_id]),state[e.state]+(e.expires?' bis '+date(e.expires):''),
        (e.state!=='offered'&&d.roster.length<capacity(d.rules)?button('Zusage bestätigen','confirm',e.player_id):'')+
        button('Abmelden','leave',e.player_id,'subtle')))
    ]);
    const cup=d.rules.format==='cup';
    const ready=d.roster.length===capacity(d.rules)&&d.allocated;
    const draw=cup?section('Turnierbaum',[line(d.schedule?'Freigegeben':ready?'Setzliste prüfen':'Zusagen ausstehend',
      basis[d.rules.ko.basis]+' · '+finals[d.rules.ko.final],ready?button(d.schedule?'Setzliste ansehen':'Setzliste öffnen','cup','','primary-button'):'')])
      :section('Spielplan',[line(job?jobNames[job.status]:'Noch nicht ausgelost',job?
      'Seed '+job.input.seed+' · '+job.input.ruleVersion:'20 Zusagen · 6 Spieltage · 30 Ligapartien',
      (canDraw?button('Auslosung vorbereiten','draw','','primary-button'):'')+
      (job?.report&&job.status!=='stale'?button('Prüfbericht','report','','primary-button'):'')+
      (['queued','paused','running'].includes(job?.status)?button('Stand aktualisieren','refresh'):''))]);
    if(!d.schedule) {
      if(cup) return signup+draw;
      const count=d.roster.length;
      const games=Math.ceil(count*6/4);
      const flexible=count>0 && count<20 ? `<p class="hint">Für die klassische Auslosung fehlen ${20-count} Zusagen.
        Rechnerisch wären mit ${count} Spielern mindestens ${games} Partien und ${4*games-6*count} Aushilfseinsätze nötig.
        Bei sechs Spieltagen wären es ${6*Math.ceil(count/4)} Partien und ${6*(4*Math.ceil(count/4)-count)} Aushilfseinsätze.</p>` : '';
      return signup+draw+flexible;
    }
    const days=[...new Set(d.fixtures.map(m=>m.day))].map(day=>{
      const w=!cup&&d.windows?.[day-1];
      return `<details><summary>${cup?esc(d.fixtures.find(m=>m.day===day).label.replace(/ \d+$/,'')):day+'. Spieltag'}${w?' · '+date(w[0])+' – '+date(w[1]):''}</summary>`+
        (w?button('Zeitraum verlängern','extend',day,'subtle'):'')+
        d.fixtures.filter(m=>m.day===day).map(m=>line(m.label+' · '+(m.result||(m.cancelled?'Ohne Wertung':'Offen')),m.teams,
          m.cancelled?'':button(m.result?'Korrigieren':'Bearbeiten','fixture',m.id))).join('')+'</details>';
    });
    const waiting=d.entries.filter(e=>e.state==='waiting').length;
    const deadline=d.rules.registration!=='manual' && !d.fixtures.some(m=>m.result)?button('Frist ändern','deadline'):'';
    return draw+deadline+'<div class="stack">'+days.join('')+'</div>'+section('Abschluss',[
      line(d.blockers.length?d.blockers.length+' offene Punkte':'Alle Partien entschieden',finish[d.rules.finish],
        d.blockers.length?'':button(cup?'Cup abschließen':'Liga abschließen','complete','','primary-button')),
      d.roster.length+waiting<d.places?button('Endrunde verkleinern','reduce'):'',
      d.blockers.length?`<details><summary>Offene Punkte anzeigen</summary>${d.blockers.map(b=>b.mid?
        button(b.reason,'fixture',b.mid,'subtle'):'<p>'+esc(b.reason)+'</p>').join('<br>')}</details>`:''
    ]);
  }

  function drawEditor(d) {
    const day=i=>new Date(Date.parse(d.starts_on)+i*86400000).toISOString().slice(0,10);
    const windows=Array.from({length:6},(_,i)=>`<div class="fields">
      ${input('from',`${i+1}. Spieltag ab`,day(i*7),'type="date"')}
      ${input('until','Bis',day(i*7+6),'type="date"')}</div>`).join('');
    modal('Auslosung vorbereiten',`<p>Sechs Spieltage mit je fünf Doppeln. Je Spieler werden sechs verschiedene Partner und möglichst zwölf verschiedene Gegner gesucht.</p>
      ${windows}<h3>Planungs-Elo</h3><p>Die offizielle Elo und die Startwerte bleiben unverändert.</p>
      <div class="fields">${d.roster.map(id=>input('rating',names([id])+' · offiziell '+person(id).elo,person(id).elo,'type="number" min="1"')).join('')}</div>
      <label class="check"><input type="checkbox" required>Die erste gültige Lösung ist verbindlich. Eine neue Auslosung ist ausgeschlossen.</label>`,
      submitButton('Einmalig auslosen'),async (_,v)=>{
        const ratings=v.getAll('rating'), end=v.getAll('until');
        await rpc('draw',{p_season:d.id,p_players:d.roster.map((id,i)=>({id,planningElo:Number(ratings[i])})),
          p_windows:v.getAll('from').map((start,i)=>[start,end[i]])});
        await saved('Auftrag gespeichert. Die Suche läuft auch bei geschlossenem Tab weiter.','detail');
      });
  }
  function report(d) {
    const r=d.draw.report;
    const rows=r.matchdays.map((games,i)=>`<details><summary>${i+1}. Spieltag · ${date(d.draw.windows[i][0])} – ${date(d.draw.windows[i][1])}</summary>`+
      games.map(g=>line(names(g.team1)+' – '+names(g.team2),`Team-Elo ${g.team1Elo} zu ${g.team2Elo} · Abstand ${g.difference}`)).join('')+'</details>');
    modal('Prüfbericht',summary([['Regelversion',r.ruleVersion],['Seed',r.seed],['Gegnerstufe',r.tier],['Partien',30]])+
      `<details open><summary>Regelprüfung</summary>${summary(Object.entries(r.checks).map(([k,v])=>[checkNames[k]||k,v]))}</details>`+
      rows.join('')+`<details><summary>Doppelte Gegnerpaare (${r.repeatedOpponents.length})</summary>
      ${r.repeatedOpponents.map(pair=>'<p>'+esc(names(pair))+'</p>').join('')||'<p>Keine</p>'}</details><h3>Einzelwerte</h3>`+
      r.players.map(p=>`<details><summary>${esc(names([p.id]))} · ${p.planningElo} Elo</summary>
        ${summary([['Partner',names(p.partners)],['Gegner ('+p.opponentCount+')',names(p.opponents)],
          ['Oben / unten',p.upperCount+' / '+p.lowerCount],['Eigene Hälfte',p.half==='upper'?'Oben':'Unten'],
          ['Elo-Saldo',p.totalDifference],['Siegchance im Mittel',(p.averageWinProbability*100).toFixed(1)+' %']])}</details>`).join('')+
      (d.schedule?'':'<label class="check"><input type="checkbox" required>Ich habe alle Paarungen geprüft und möchte den Spielplan veröffentlichen.</label>'),
      d.schedule?button('Schließen','close'):submitButton('Spielplan freigeben'),async ()=>{
        if(d.schedule) return;
        await rpc('release',{p_season:d.id,p_seed:r.seed});
        await saved('Spielplan veröffentlicht. Die Ergebniseingabe ist aktiv.','detail');
      });
  }

  function fixture(d,id) {
    const m=d.fixtures.find(x=>x.id===id);
    const title=m.label+' · '+d.title;
    if(m.result) {
      const args={p_match:id,p_before:m.result};
      return modal('Ergebnis korrigieren',line(title,m.teams)+input('score','Neues Ergebnis',m.result),submitButton('Auswirkungen prüfen'),async (_,v)=>{
        args.p_result=v.get('score').trim();
        if(args.p_result===args.p_before) throw new Error('Das Ergebnis ist unverändert.');
        const impact=await rpc('correct',{...args,p_apply:false});
        modal('Korrektur prüfen',line(m.teams,m.result+' → '+args.p_result)+summary([
          ['Elo neu berechnen',impact.ratings+' Partien'],['Partietipps',impact.tips],['Neue Besetzung prüfen',impact.rounds+' Partien']])+
          (impact.rounds&&d.rules.ko?select('started','Hat die nächste Runde bereits begonnen?',{'':'Bitte auswählen',yes:'Ja, Paarungen behalten',no:'Nein, neu berechnen'},''):'')+
          '<p>Tabelle und Bonuswertung werden aktualisiert. Begonnene Runden und abgeschlossene Wettbewerbe bleiben erhalten.</p>',
          button('Zurück','fixture',id)+submitButton('Korrektur speichern'),async (_,values)=>{
            if(values.has('started')){
              if(!values.get('started')) throw new Error('Bitte den Stand der nächsten Runde angeben.');
              args.p_started=values.get('started')==='yes';
            }
            await rpc('correct',{...args,p_apply:true});
            await saved('Ergebnis und Wertungen aktualisiert.','detail');
          });
      });
    }
    const available=m.slots?.filter(s=>!['filled','pending'].includes(s.state))||[];
    const others=d.roster.filter(id=>!m.slots?.some(s=>s.owner_id===id||s.helper===id));
    const average=Math.round(d.roster.reduce((sum,id)=>sum+person(id).elo,0)/d.roster.length);
    const form=modal(m.label,line(d.title,m.teams)+
      (available.length?select('owner','Ausfall',people(available.map(s=>s.owner_id)))+
      select('helper','Ersatz',{open:'Zur Selbstmeldung freigeben',guest:'Gast',...people(others)},'open')+
      `<div id="guest" class="fields">${input('guestName','Name des Gasts','','maxlength="60"')}${input('strength','Gast-Elo',average,'type="number" min="1"')}</div>
      <p class="note" id="gap" hidden></p>`:'<p>Die Spieler tragen das Ergebnis im Konto ein. Offene Vorschläge müssen dort bestätigt werden.</p>')+
      '<a class="text-link" href="../?konto=1">Partien im Konto öffnen</a>',
      (m.slots?button('Ohne Wertung','cancelMatch',id,'subtle danger'):'')+(available.length?submitButton('Besetzung speichern'):button('Schließen','close')),
      async (_,v)=>{
        const helper=v.get('helper');
        await rpc('league_helper',{p_match:id,p_owner:v.get('owner'),p_action:helper==='open'?'open':'assign',
          p_helper:['open','guest'].includes(helper)?null:helper,p_guest:v.get('guestName'),p_strength:Number(v.get('strength'))||null});
        await saved('Besetzung aktualisiert.','detail');
      });
    if(!available.length) return;
    form.oninput=form.onchange=()=>{
      const f=form.elements, helper=f.helper.value;
      $('#guest').hidden=helper!=='guest';
      f.guestName.disabled=f.strength.disabled=helper!=='guest';
      const ratings=m.slots.map(s=>s.owner_id===f.owner.value?
        (helper==='guest'?Number(f.strength.value):person(helper)?.elo):s.strength||person(s.helper||s.owner_id)?.elo);
      const team=(a,b)=>.7*Math.min(a,b)+.3*Math.max(a,b);
      const gap=Math.abs(team(ratings[0],ratings[1])-team(ratings[2],ratings[3]));
      $('#gap').hidden=!(gap>120);
      $('#gap').textContent=`Die Team-Elo liegt ${gap.toFixed(1)} Punkte auseinander. Der Einsatz ist trotzdem möglich.`;
    };
    form.onchange();
  }
  const register=(d,action,player='',value=null)=>rpc('league_registration',{p_season:d.id,p_action:action,p_player:player,p_value:value});
  function decision(title,body,label,work) {
    const form=modal(title,body,'<button type="button" class="secondary-button" data-dialog-close autofocus>Abbrechen</button>'+submitButton(label),async (_,v)=>{
      await work(v);
      await saved('Änderung gespeichert.','detail');
    });
    form.querySelector('[data-dialog-close]').focus({preventScroll:true});
    return form;
  }
  async function cupEditor(d) {
    const k=d.rules.ko;
    const fixed=d.rules.partners==='fixed';
    const size=fixed?2:1;
    const request=(action,state)=>rpc('cup',{p_season:d.id,p_action:action,p_revision:state?.revision||0,
      p_order:state?.seeds||null,p_snapshot:state?.snapshot||null});
    let state=await request('read');
    const editable=!state.released;
    const ranked=k.basis==='rank';
    const refresh=editable&&(k.basis==='elo'||(ranked&&k.source!=='manual'));
    let swap,prior;
    const form=modal('Setzliste',line(d.title,basis[k.basis]+(ranked?' · '+({season:find(k.season)?.title,elo:'Elo-Rangliste',manual:'Manuell'})[k.source]:''))+
      (editable&&fixed?'<p>Zum Tauschen die beiden Spieler nacheinander auswählen. Je zwei aufeinanderfolgende Spieler bilden ein Doppel.</p>':'')+
      '<div id="seeds"></div>'+
      (editable?'<p class="note">Die Freigabe fixiert die Setzliste und die aktuelle Elo für alle Runden. Der Turnierbaum wird öffentlich.</p>':''),
      editable?(refresh?submitButton('Werte abrufen','preview','subtle'):'')+submitButton('Speichern','save','secondary-button')+
        submitButton('Freigabe prüfen','review'):button('Schließen','close'),async (_,values,action)=>{
        if(action==='preview'){
          if(prior) throw new Error('Zuerst die aktuelle Vorschau übernehmen oder verwerfen.');
          if(swap) throw new Error('Zuerst den Tausch abschließen.');
          const updated=await request('preview',state);
          prior=state;
          state=updated;
          renderSeeds();
          form.scrollTop=0;
        }else if(action==='review'){
          if(swap) throw new Error('Zuerst den Tausch abschließen oder den Spieler erneut auswählen.');
          if(prior) throw new Error('Aktualisierung zuerst übernehmen oder verwerfen.');
          const reviewForm=modal('Turnierbaum freigeben',summary([['Wettbewerb',d.title],['Teilnehmer',state.seeds.length],
            ['Grundlage',basis[k.basis]],['Finale',finals[k.final]]])+
            '<label class="check"><input type="checkbox" required>Setzliste und Besetzung geprüft. Die Auslosung ist verbindlich.</label>',
            '<button type="button" class="secondary-button" id="back-seeds">Zurück</button>'+submitButton('Turnierbaum freigeben'),async ()=>{
              await request('release',state);
              await saved('Turnierbaum veröffentlicht.','detail');
            });
          reviewForm.querySelector('#back-seeds').onclick=()=>{
            reviewForm.replaceWith(form);
            form.querySelector('[value=review]').focus();
          };
        }else{
          if(prior||swap) throw new Error('Änderung zuerst abschließen.');
          await request('save',state);
          await saved('Setzliste gespeichert.','detail');
        }
      });
    const list=form.querySelector('#seeds');
    function renderSeeds(){
      swap=null;
      const rows=state.seeds.map((pid,i)=>{
        const value=state.snapshot[pid];
        const info=[value.rank?'Platz '+value.rank:k.source==='season'&&ranked?'Ohne Platzierung':'',
          value.elo+' Elo'];
        if (fixed && i%2===0) {
          const partner=state.snapshot[state.seeds[i+1]];
          const low=Math.min(value.elo,partner.elo);
          const high=Math.max(value.elo,partner.elo);
          info.push('Team-Elo '+(7*low+3*high)/10);
          if(value.rank&&partner.rank) info.push('Ø Platz '+(value.rank+partner.rank)/2);
        }
        if(prior) info.push('Vorher Nr. '+(Math.floor(prior.seeds.indexOf(pid)/size)+1));
        const name=names([pid]);
        const pos=Math.floor(i/size)+1;
        const move=editable&&ranked&&!prior&&i%size===0;
        return line(pos+'. '+name,info.filter(Boolean).join(' · '),
          (move?`<label>Platz<input required aria-label="Setzplatz für ${esc(name)}" type="number" min="1" max="${state.seeds.length/size}" value="${pos}" data-pos="${i}"></label>`:'')+
          (editable&&fixed&&!prior?`<button type="button" class="secondary-button" data-swap="${i}">Tauschen</button>`:''));
      });
      list.innerHTML=(prior?'<p class="note">Vorschau der aktuellen Reihenfolge. Manuelle Verschiebungen werden beim Übernehmen ersetzt.</p><div class="actions"><button type="button" class="secondary-button" id="undo">Verwerfen</button><button type="button" class="primary-button" id="accept">Übernehmen</button></div>':'')+rows.join('');
      if(prior){
        list.querySelector('#undo').onclick=()=>{state=prior;prior=null;renderSeeds();};
        list.querySelector('#accept').onclick=()=>{prior=null;renderSeeds();};
      }
    }
    list.onchange=({target})=>{
      if(!target.matches('[data-pos]')||!target.reportValidity()||!target.value) return;
      const index=(Number(target.value)-1)*size;
      state.seeds.splice(index,0,...state.seeds.splice(Number(target.dataset.pos),size));
      renderSeeds();
      list.querySelector('[data-pos="'+index+'"]').focus();
    };
    list.onclick=({target})=>{
      if(!target.matches('[data-swap]')) return;
      if(!swap){swap=target;target.textContent='Abbrechen';return;}
      const a=Number(swap.dataset.swap),b=Number(target.dataset.swap);
      [state.seeds[a],state.seeds[b]]=[state.seeds[b],state.seeds[a]];
      renderSeeds();
      list.querySelector('[data-swap="'+b+'"]').focus();
    };
    renderSeeds();
  }

  const leagueActions={
    cup:cupEditor,
    draw:drawEditor,report,fixture,
    enrol:d=>decision('Spieler hinzufügen',select('player','Spieler',people(data.players.filter(p=>!d.roster.includes(p.id)).map(p=>p.id)))+
      select('mode','Teilnahme',{invite:'Einladen',confirm:'Zusage bestätigen'},'invite')+
      '<p>Eine Einladung erscheint im Konto. Bei einer bestätigten Zusage wird der Startplatz direkt vergeben.</p>',
      'Übernehmen',v=>register(d,v.get('mode'),v.get('player'))),
    leave:(d,id)=>decision('Abmeldung',line(names([id]),'Ein laufender Auftrag wird bei einer Kaderänderung ungültig.'),'Abmelden',()=>register(d,'leave',id)),
    confirm:(d,id)=>decision('Zusage bestätigen',line(names([id]),d.title),'Verbindlich aufnehmen',()=>register(d,'confirm',id)),
    allocate:d=>decision('Plätze vergeben',line(allocations[d.rules.allocation],'Die Anmeldung endet jetzt. Übrige Zusagen bleiben auf der Warteliste.'),
      'Anmeldung beenden',()=>register(d,'allocate')),
    deadline:d=>decision('Anmeldefrist ändern',timestamp('end','Neue Frist',d.deadline),'Speichern',v=>register(d,'deadline','',instant(v.get('end')))),
    places:d=>decision('Endrunde festlegen',select('size','Qualifikation',{0:'Keine',4:'Top 4',8:'Top 8',...(d.rules.ko?{16:'Top 16'}:{})},d.places),'Speichern',v=>register(d,'places','',v.get('size'))),
    reduce:d=>decision('Endrunde verkleinern','<p>Bei zu wenigen verbleibenden Spielern wird die nächstmögliche Größe verwendet.</p>',
      'Verkleinern',()=>rpc('reduce',{p_season:d.id,p_places:d.roster.length>=8?8:d.roster.length>=4?4:0})),
    replace:(d,id)=>decision('Dauerhafter Ausstieg',line(names([id]),'Die bisherigen Partien bleiben erhalten. Ein dauerhafter Ersatz übernimmt Punkte und Qualifikation.')+
      select('next','Offene Partien',{'':'Für Aushilfen öffnen',...people(data.players.filter(p=>!d.entries.some(e=>e.player_id===p.id&&['confirmed','left'].includes(e.state))).map(p=>p.id))},''),
      'Ausstieg bestätigen',v=>rpc('replace',{p_season:d.id,p_old:id,p_new:v.get('next')||null})),
    extend:(d,day)=>decision('Spieltag verlängern',input('end','Neues Ende',d.windows[day-1][1],'type="date"'),'Verlängern',
      v=>rpc('window',{p_season:d.id,p_day:Number(day),p_end:v.get('end')})),
    cancelMatch:(d,id)=>decision('Ohne Wertung abschließen',line(d.fixtures.find(m=>m.id===id).teams,'Die Partie zählt weder für die Tabelle noch für die Elo. Dieser Schritt ist endgültig.'),
      'Ohne Wertung abschließen',()=>rpc('cancel_match',{p_match_id:id})),
    complete:d=>decision(d.rules.format==='cup'?'Cup abschließen':'Liga abschließen',line(d.title,'Tabelle, Ergebnisse, Elo und Tipps werden dauerhaft eingefroren.'),
      'Endgültig abschließen',()=>rpc('complete',{p_season:d.id}))
  };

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
    if (leagueActions[action]) return leagueActions[action](find(selected),id);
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
