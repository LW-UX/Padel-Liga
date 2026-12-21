function showReport(open) {
  $('#editor').hidden=open;
  $('#results').hidden=!open;
  $('#editorTab').setAttribute('aria-pressed',String(!open));
  $('#reportTab').setAttribute('aria-pressed',String(open));
  if (open) {
    video.pause();
    renderReport();
  } else showPlayers();
}
$('#editorTab').onclick=()=>showReport(false);
$('#reportTab').onclick=()=>showReport(true);
$('#settings').onchange=()=>{
  const values=reportOptions();
  for (const [key,value] of Object.entries(values)) $('#'+key).value=value;
  net.oninput();
  renderReport();
  saveProject();
};

function drawCourt(canvas,points) {
  const size=240;
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d');
  // Accumulate time, not detection counts. Scale each court to its own peak.
  const heat=new Float32Array(size*size);
  let peak=0;
  for (const {x,depth,seconds} of points) {
    const cx=Math.round(x*size),cy=Math.round(depth*size);
    for(let i=Math.max(0,cy-35);i<Math.min(size,cy+36);i++){
      for(let j=Math.max(0,cx-35);j<Math.min(size,cx+36);j++){
        const d=(i-cy)**2+(j-cx)**2;
        const v=heat[i*size+j]+=seconds*Math.exp(-d/280);
        peak=Math.max(peak,v);
      }
    }
  }
  const pixels=ctx.createImageData(size,size);
  const ramp=[[23,50,73],[27,111,151],[42,197,196],[184,236,108],[255,209,82]];
  heat.forEach((v,i)=>{
    const t=peak ? Math.sqrt(v/peak)*4 : 0;
    const k=Math.min(3,Math.floor(t));
    for (let c=0;c<3;c++) pixels.data[i*4+c]=ramp[k][c]+(ramp[k+1][c]-ramp[k][c])*(t-k);
    pixels.data[i*4+3]=255;
  });
  ctx.putImageData(pixels,0,0);
  ctx.strokeStyle='#e6f4fbc9';
  ctx.lineWidth=1.6;
  ctx.strokeRect(1,1,238,238);
  ctx.beginPath();
  ctx.moveTo(0,168);ctx.lineTo(240,168);
  ctx.moveTo(120,0);ctx.lineTo(120,168);
  ctx.stroke();
  ctx.fillStyle='#f6fafb';
  ctx.fillRect(0,0,240,4);
  if (!peak) {
    ctx.fillStyle='#10181f';
    ctx.fillRect(12,101,216,38);
    ctx.fillStyle='white';
    ctx.font='15px system-ui';
    ctx.textAlign='center';
    ctx.fillText('Keine Positionsdaten',120,126);
  }
}

function renderReport() {
  const report=$('#report');
  report.replaceChildren();
  const options=reportOptions(),height=960*video.videoHeight/video.videoWidth;
  const calibration={net:height*net.value/100,back:height*options.back/100,
    service:height*options.service/100,width:9.6*options.width,tilt:options.tilt};
  const verifiedOnly=$('#verifiedOnly').checked;
  const selected=events.filter(e=>!verifiedOnly || e.verified);
  const stats=videoStats.summarize(events,timeline,calibration,options.gap,verifiedOnly);
  const {groups,players,teams,active,returns}=stats;
  const order=names.map((_,i)=>analysisData.referenceId(i,swaps()));
  const sequences=groups.filter(g=>g.hits.length>1);
  const singles=groups.filter(g=>g.hits.length===1).length;
  const totalServes=players.reduce((sum,p)=>sum+p.serves,0);
  const playableServes=groups.filter(g=>g.serve && g.hits.length).length;
  const unverified=selected.filter(e=>!e.verified).length;
  const fmt=value=>value.toFixed(1).replace('.',',');
  const sec=value=>fmt(value)+' s';
  const pct=(n,d)=>d ? Math.round(n*100/d)+' %' : '–';
  function add(parent,tag,text,cls) {
    const child=document.createElement(tag);
    if (text!==undefined) child.textContent=text;
    if (cls) child.className=cls;
    parent.append(child);
    return child;
  }
  function pair(parent,left,right) {
    const line=add(parent,'div',undefined,'pair');
    add(line,'span',left);
    add(line,'span',right);
  }
  function heading(text) { add(report,'h2',text); }
  heading(videoName());
  add(report,'p',(verifiedOnly ? 'Nur geprüft · ' : '')+
    (selected.length-unverified)+' geprüft · '+unverified+' ungeprüft'+
    (unverified ? ' · Die Zahlen enthalten automatische Vorschläge und können Lücken haben.' : ''),'notice');
  $('#exportStats').disabled=!selected.length;
  if (!selected.length) {
    add(report,'p',verifiedOnly ? 'Noch keine geprüften Schläge.' : 'Ergänze Schläge oder analysiere das Video.');
    return;
  }
  const cards=add(report,'div',undefined,'cards');
  const sizes=sequences.map(g=>g.hits.length);
  for (const [value,title,detail] of [
    [selected.length,'Schläge',totalServes+(totalServes===1 ? ' Aufschlag' : ' Aufschläge')],
    [sequences.length,'Ballwechsel',singles+(singles===1 ? ' Einzelschlag separat' : ' Einzelschläge separat')],
    [sizes.length ? fmt(sizes.reduce((a,b)=>a+b)/sizes.length) : '–','Ø Schläge',sizes.length ? 'Maximal '+Math.max(...sizes) : 'Ab zwei Kontakten'],
    [sizes.length ? sec(active/sizes.length) : '–','Ø Dauer',sec(active)+' erfasste Spielzeit']
  ]) {
    const card=add(cards,'div',undefined,'tile');
    add(card,'small',title);
    add(card,'b',value);
    add(card,'small',detail);
  }
  heading('Wer hat wie oft geschlagen?');
  const balances=add(report,'div',undefined,'duo');
  for(const first of [0,2]) {
    const ids=order.slice(first,first+2);
    const total=players[first].hits+players[first+1].hits;
    const open=players[first].open+players[first+1].open;
    const team=add(balances,'div',undefined,first ? 'tile far' : 'tile near');
    add(team,'h3',(first ? 'Fern' : 'Nah')+' · '+total+' Schläge');
    for (const id of ids) {
      const row=players[id];
      pair(team,playerName(id),row.hits+'  ·  '+pct(row.hits,total));
      const bar=add(team,'div',undefined,'share');
      add(bar,'div').style.width=(row.hits*100/(total||1))+'%';
      add(team,'small',positionName(id)+' · '+row.serves+(row.serves===1 ? ' Aufschlag · ' : ' Aufschläge · ')+row.review+' ungeprüft');
      if (row.firstFaults || row.secondServes)
        add(team,'p','Erste Aufschlagfehler '+row.firstFaults+' · Zweite Versuche '+row.secondServes+' · Doppelfehler '+row.doubleFaults);
    }
    add(team,'p','Ohne Aufschläge');
    for (const id of ids) pair(team,playerName(id),players[id].open+'  ·  '+pct(players[id].open,open));
  }
  add(report,'p','Die Anteile beziehen sich auf das eigene Team. Wer häufiger schlägt, kann auch mehr Bälle in der Mitte übernehmen. Die Zielrichtung des Gegners bleibt offen.');
  heading('Positionen während der Ballwechsel');
  add(report,'p','Beide Teams schauen von ihrer Rückwand zum Netz oben. Die Startplätze sind aus Kamerasicht benannt. „Fern links“ beginnt deshalb auf der Heatmap rechts und „Fern rechts“ links. Gelb zeigt die häufigsten Standorte pro Spieler.');
  if (calibration.net<=calibration.back || calibration.net>=calibration.service)
    add(report,'p','Bitte die Kalibrierung prüfen. Das Netz muss zwischen Rückwand und Aufschlaglinie liegen.','notice');
  else if (!timeline.length) add(report,'p','Wähle im Video „Nur Spieler erkennen“, um die Heatmaps zu füllen.','notice');
  else {
    const sparse=players.filter(p=>p.seen<active/2);
    if (sparse.length) {
      const names=order.filter(id=>sparse.includes(players[id])).map(id=>playerName(id));
      add(report,'p','Weniger als die Hälfte der Spielzeit erfasst bei '+names.join(', ')+
        '. Verdeckte oder weit entfernte Spieler fehlen häufiger. Dadurch können Positionen am Netz zu stark gewichtet sein. „Nur Spieler erkennen“ prüft fehlende Spieler auf der fernen Seite in vergrößerten Ausschnitten.','notice');
    }
    const courts=add(report,'div',undefined,'cards maps');
    for (const id of order) {
      const row=players[id];
      const card=add(courts,'div',undefined,id<2 ? 'tile near' : 'tile far');
      add(card,'h3',playerName(id));
      add(card,'small',positionName(id));
      const canvas=add(card,'canvas',undefined,'court');
      canvas.setAttribute('aria-label','Aufenthaltsdauer auf dem Feld für '+playerName(id));
      drawCourt(canvas,row.points);
      ['Vorne','Mitte','Hinten'].forEach((zone,i)=>pair(card,zone,row.seen ? sec(row.zones[i])+' · '+pct(row.zones[i],row.seen) : '–'));
      add(card,'small',sec(row.seen)+' erfasst · '+pct(row.seen,active)+' der Spielzeit');
    }
    add(report,'p','„Vorne“ umfasst das erste Drittel ab dem Netz. Die Anteile beziehen sich auf die erfasste Zeit während der Ballwechsel. Pausen, fehlende Fußpositionen und unsichere Zuordnungen zählen nicht mit.');
    const precision=add(report,'details');
    add(precision,'summary','Wie genau ist der Anteil vorne?');
    add(precision,'p','An der Grenze zur Mitte können wenige Pixel die Zuordnung ändern. So stark würde der Anteil vorne schwanken, wenn die Grenze im Analysebild um einen Pixel nach vorne oder hinten verschoben wäre. Die erfasste Zeit bleibt dabei gleich.');
    for (const id of order) {
      const row=players[id];
      pair(precision,playerName(id),row.seen ? pct(row.frontMin,row.seen)+' bis '+pct(row.frontMax,row.seen) : '–');
    }
    const together=add(report,'div',undefined,'duo');
    teams.forEach((team,i)=>{
      const box=add(together,'div',undefined,i ? 'tile far' : 'tile near');
      add(box,'h3',(i ? 'Fern' : 'Nah')+' · beide sichtbar');
      for (const [label,key] of [['Beide vorne','front'],['Beide hinten','back'],['Einer vorne, einer hinten','split']])
        pair(box,label,team.joint ? sec(team[key])+' · '+pct(team[key],team.joint) : '–');
      add(box,'small',sec(team.joint)+' gemeinsam erfasst · '+pct(team.joint,active)+' der Spielzeit');
    });
  }
  function jumpTo(hit) {
    showReport(false);
    video.currentTime=hit.time;
    render(hit);
    $('#screen').scrollIntoView({block:'center'});
  }
  heading('Ballwechsel im Verlauf');
  if (totalServes) {
    add(report,'p','Aufschlagversuche insgesamt '+totalServes+' · Ohne erfassten Fehler '+playableServes+' · Davon mit direktem Gegenschlag '+returns);
    if (players.some(p=>p.firstFaults || p.secondServes))
      add(report,'p','Fehlversuche zählen beim Spieler mit. Bei einem zweiten Aufschlag beginnen Schlagzahl, Dauer und Heatmap des Ballwechsels erst mit diesem Versuch. Ein Doppelfehler beendet die Folge ohne Ballwechsel.');
  }
  add(report,'p','Ein neuer Aufschlag oder eine Pause ab '+fmt(options.gap)+' s trennt die Folgen. Zwei Versuche desselben Aufschlags bleiben zusammen. Ab zwei Kontakten im Spiel zählt die Folge als Ballwechsel. Daraus ergibt sich kein Punktestand.');
  const hints=videoStats.checkSequence(groups);
  if (hints.length) {
    const details=add(report,'details');
    add(details,'summary','Auffällige Schlagfolgen prüfen ('+hints.length+')');
    add(details,'p','Möglicherweise fehlt ein Schlag oder die Zuordnung stimmt nicht. Die Einträge und ihr Prüfstatus bleiben unverändert.');
    for (const {hit,reason} of hints) {
      const row=add(details,'div');
      add(row,'button',formatSeconds(hit.time)).onclick=()=>jumpTo(hit);
      add(row,'span',playerName(hit.id)+' · '+reason);
    }
  }
  const table=add(add(report,'div',undefined,'stats'),'table');
  const header=table.createTHead().insertRow();
  for (const label of ['Videozeit','Spieler','Beginn','Schläge im Spiel','Dauer','Ungeprüft']) add(header,'th',label);
  const body=table.createTBody();
  for (const [index,group] of groups.entries()) {
    const row=body.insertRow(),times=row.insertCell();
    const hit=group.hits[0] || group.faults.at(-1);
    for (const contact of [...group.faults,...group.hits.slice(0,1)]) {
      const jump=add(times,'button',formatSeconds(contact.time));
      jump.title=group.faults.includes(contact) ? 'Fehlversuch zeigen' : 'Zum ersten Schlag im Spiel';
      jump.onclick=()=>jumpTo(contact);
    }
    const start=!group.hits.length ? serveLabels[hit.serveStatus] :
      group.second ? '2. Aufschlag' : group.serve ? 'Aufschlag' : index ? 'Pause' : 'Clipstart';
    const duration=group.hits.length>1 ? sec(group.duration) : group.hits.length ? 'Einzeln' : '–';
    const review=[...group.faults,...group.hits].filter(e=>!e.verified).length;
    for(const text of [playerName(hit.id),start,group.hits.length,duration,review])
      row.insertCell().textContent=text;
  }
  $('#exportStats').onclick=()=>downloadJSON('padel-statistik',{
    video:videoName(),verifiedOnly,options,net:Number(net.value),active,returns,teams,
    coordinates:{position:'camera',x:'team-left to team-right',depth:'net to back wall'},
    players:order.map(id=>({...players[id],id,name:playerName(id),position:positionName(id)})),groups
  });
}
