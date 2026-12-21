// Loaded only by a generated, video-specific review file.
(async()=>{
  const {doc,run,scenes,levels,final}=JSON.parse($('#reviewPayload').textContent);
  const review=$('#review'),list=$('#list'),side=$('.grid > section:nth-child(2)');
  const clock=t=>new Date(Math.round(t*1000)).toISOString().slice(doc.duration>=3600?11:14,23).replace('.',',');
  const current=()=>scenes.find(s=>s.id===Number($('#where').value));
  let stopAt=null;
  function stop(){
    if(stopAt!==null){video.pause();video.playbackRate=1;stopAt=null}
  }
  video.addEventListener('timeupdate',()=>{if(stopAt!==null&&video.currentTime>=stopAt)stop()});
  function play(rate){
    const s=current();
    if(!s)return;
    video.currentTime=s.from;video.playbackRate=rate;stopAt=s.to;
    video.play().catch(stop);
  }
  $('#slowScene').onclick=()=>play(.5);
  $('#playScene').onclick=()=>play(1);
  // Keep the existing editor and its frame-accurate controls.
  const settings=document.createElement('details'),summary=document.createElement('summary');
  summary.textContent='Spieler und Einstellungen';
  settings.append(summary,...side.childNodes);
  side.append(review);
  const controls=$('#controls');
  $('#add').parentElement.hidden=true;
  controls.append($('#add'),list);
  side.append(settings);
  for(const id of ['start','trackOnly','method','keep','transfer','training','restore','reference','backup','stop','playerHelp','trackNote']){
    const node=$('#'+id);(node.closest('p')||node).hidden=true;
  }
  // Hide instructions referring to full scans/imports in this fixed project.
  for(const child of [...settings.children])if(child.matches('p,progress')&&!child.querySelector('#showPlayers'))child.hidden=true;
  settings.querySelectorAll('label').forEach(label=>{
    if(label.querySelector('#method,#keep'))label.hidden=true;
  });
  const finish=document.createElement('button');
  finish.id='finish';finish.textContent='Prüfung abschließen';
  $('#workspace nav').append(finish);
  const order=[...scenes].sort((a,b)=>b.priority-a.priority||a.first-b.first);
  function paint(){
    const left=scenes.filter(s=>!s.done).length;
    $('#counter').textContent=left?left+' von '+scenes.length+' Szenen offen':'Alle Hinweise erledigt';
    $('#checked').value=scenes.length?1-left/scenes.length:1;
    const s=current();
    for(const opt of $('#where').options){
      const o=scenes.find(v=>v.id===Number(opt.value));
      if(o)opt.textContent=(o.done?'✓ ':'')+clock(o.first)+' · '+o.reasons[0];
    }
    finish.disabled=left>0;
    finish.title=left?'Zuerst alle offenen Szenen prüfen':'Rückgabe für Codex speichern';
    $('#issues').replaceChildren();
    for(const text of s?.reasons||[]){
      const li=document.createElement('li');li.textContent=text;$('#issues').append(li);
    }
    $('#when').textContent=s?clock(s.from)+' – '+clock(s.to):'Gesamte Schlagliste';
    $('#done').textContent=s?.done?'Wieder öffnen':'Szene erledigt';
    $('#done').classList.toggle('closed',!!s?.done);
    for(const id of ['done','playScene','slowScene'])$('#'+id).hidden=!s;
    for(const id of ['prev','next'])$('#'+id).disabled=!order.length;
    for(const row of list.children){
      const t=row.contact.time;
      row.hidden=!!s && (t<s.from || t>s.to);
      row.classList.toggle('focus',!!s&&t>=s.first-.21&&t<=s.last+.21);
    }
  }
  function select(s){
    stop();video.pause();
    $('#where').value=String(s?.id||0);
    if(s)video.currentTime=s.first;
    paint();
    const focus=list.querySelector('.focus');
    list.scrollTop=focus?focus.getBoundingClientRect().top-list.getBoundingClientRect().top+list.scrollTop:0;
  }
  for(const s of order)$('#where').add(new Option('',s.id));
  $('#where').add(new Option('Alle Schläge anzeigen','0'));
  $('#where').onchange=()=>select(current());
  for(const [id,d] of [['prev',-1],['next',1]])$('#'+id).onclick=()=>{
    const i=order.indexOf(current());
    select(order[i<0?(d===1?0:order.length-1):(i+d+order.length)%order.length]);
  };
  $('#done').onclick=()=>{
    const s=current();
    if(!s)return;
    s.done=!s.done;
    select(s.done?order.find(o=>!o.done)||s:s);
    saveProject();
  };
  function onRender(edited){
    if(edited&&current()&&(edited.time<current().from||edited.time>current().to))$('#where').value='0';
    paint();
    if(edited)[...list.children].find(r=>r.contact===edited)?.scrollIntoView({block:'nearest'});
  }
  reviewSession={inspection:{run,scenes},onRender};
  finish.onclick=()=>{
    if(scenes.some(s=>!s.done))return;
    downloadJSON('padel-rueckgabe-'+run,snapshot());
    statusText.textContent='Rückgabe heruntergeladen. Sag Codex jetzt „Ich habe nachgetragen“.';
  };
  video.onloadeddata=null;
  video.onerror=()=>statusText.textContent='Das zugehörige Video fehlt. Die HTML-Datei und Video.mp4 müssen im selben Ordner bleiben.';
  video.src='Video.mp4';video.preload='auto';
  await new Promise(resolve=>video.addEventListener('loadedmetadata',resolve,{once:true}));
  if(Math.abs(video.duration-doc.duration)>.01)throw Error('Das Video passt nicht zu diesem Projekt.');
  projectKey=doc.key;
  let saved;
  try {
    db=await analysisData.database('padel-pruefung-'+run);
    saved=await analysisData.storage(db,projectKey);
  }catch{ $('#storage').textContent='Browser-Speicher nicht verfügbar. Vor dem Schließen Rückgabe speichern.' }
  if(saved?.inspection?.run===run && !final){
    for(const s of scenes)s.done=saved.inspection.scenes.find(o=>o.id===s.id)?.done===true;
  }else saved=null;
  $('#workspace').hidden=false;
  restoreProject(saved||doc);
  waveAudio={levels,max:levels.reduce((a,b)=>Math.max(a,b),0)};
  drawWaveform();
  select(order.find(s=>!s.done));
  statusText.textContent=events.length+' Schläge · '+(final?'Abgeschlossene Auswertung':'KI-Vorschläge und deine Korrekturen');
  if(final){
    finish.hidden=true;$('#editorTab').hidden=true;$('#settings').hidden=true;
    showReport(true);
    $('#report').querySelectorAll('button').forEach(button=>button.disabled=true);
  }
})().catch(err=>{statusText.textContent='Projekt konnte nicht geladen werden. '+err.message});
