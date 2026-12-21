const $ = selector => document.querySelector(selector);
const video = $('video'), statusText = $('#status'), file = $('#file'), net = $('#net');
const {names,categories,category,serveLabels} = analysisData;
function videoName() { return file.files[0]?.name || 'Video.mp4'; }
let removed = [];
let events = [], stopped = false, timeline = [];
let reviewSession;
const aliases=names.map(name=>{
  const label=document.createElement('label'),input=document.createElement('input');
  input.maxLength=24;
  input.placeholder=name;
  label.append(name,input);
  $('#aliases').append(label);
  return input;
});
function swaps() { return [$('#swapNear').checked,$('#swapFar').checked]; }
function positionName(id) { return names[analysisData.referenceId(id,swaps())]; }
function playerName(id) { return aliases[id].value.trim() || positionName(id); }
const markers = names.map((name,id) => {
  const marker = document.createElement('button');
  marker.textContent = name;
  $('#markers').append(marker);
  return marker;
});
function updateAnchors() {
  const ready=timeline.some(f=>f.players.length);
  $('#anchors').hidden = !ready;
  $('#showControl').hidden = !ready;
  $('#trackNote').textContent = ready
    ? 'Bei Erkennungslücken können einzelne Namen fehlen. „Nur Spieler erkennen“ lässt die Schlagliste unverändert.'
    : 'Noch keine Markierungen. „Nur Spieler erkennen“ lässt die Schlagliste unverändert.';
  for (const [first,button] of [[0,$('#nearAnchor')],[2,$('#farAnchor')]]) {
    const reference = timeline.find(frame=>{
      const a=frame.players.find(p=>p.id===first);
      const b=frame.players.find(p=>p.id===first+1);
      return a && b && a.x<480 && b.x>480;
    });
    button.disabled = !reference;
    button.onclick = () => {
      if (!reference) return;
      video.pause();
      $('#showPlayers').checked = true;
      video.currentTime = reference.time;
    };
  }
}
function showPlayers() {
  const layer = $('#markers');
  layer.hidden = !timeline.length || !$('#showPlayers').checked || $('#start').disabled;
  if (layer.hidden) return;
  const t = video.currentTime;
  const visible = playerTracking.visibleAt(timeline,t);
  const height = 960*video.videoHeight/video.videoWidth;
  markers.forEach((marker,id)=>{
    marker.hidden = !visible[id];
    if (marker.hidden) return;
    const {frame,player,x,top} = visible[id];
    marker.title = player.manual ? 'Korrektur hier zurücknehmen' : 'Zu „'+playerName(id^1)+'“ wechseln';
    marker.textContent = playerName(id)+(player.manual ? ' ✓' : player.inherited ? ' ↪' : player.uncertain ? ' ?' : '');
    marker.onclick = () => {
      video.pause();
      video.currentTime = frame.time;
      playerTracking.correct(timeline,frame,player,$('#forwardCorrection').checked);
      updateAnchors();
      saveProject();
      showPlayers();
      markers[player.id].focus({preventScroll:true});
    };
    marker.style.left = Math.max(10,Math.min(90,x/9.6))+'%';
    marker.style.top = Math.max(10,top/height*100)+'%';
    marker.style.transform='';
  });
  const boxes=[];
  markers.forEach(marker=>{
    if (marker.hidden) return;
    let box=marker.getBoundingClientRect();
    let shift=0;
    while (shift<layer.clientHeight && boxes.some(b=>box.left<b.right && box.right>b.left && box.top<b.bottom && box.bottom>b.top)) {
      shift+=box.height+2;
      marker.style.transform='translate(-50%,calc(-100% - '+shift+'px))';
      box=marker.getBoundingClientRect();
    }
    boxes.push(box);
  });
}
video.onseeked = $('#showPlayers').onchange = showPlayers;
$('#method').onchange = () => $('#playerHelp').hidden = $('#method').value!=='players';
const head = $('thead').insertRow();
for (const name of ['Schlag',...names,'Alle']) {
  const th = document.createElement('th');
  th.textContent = name;
  head.append(th);
}
const handRow = $('tbody').insertRow();
handRow.insertCell().textContent = 'LH';
const hands = names.map(name=>{
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('aria-label','Linkshänder '+name);
  handRow.insertCell().append(input);
  return input;
});
handRow.insertCell();
const rows = [...categories,'Gesamt'].map(type=>{
  const row = $('tbody').insertRow();
  row.insertCell().textContent = type;
  return Array.from({length:5},()=>row.insertCell());
});
function totals() {
  const counts = rows.map(()=>Array(5).fill(0));
  for (const {id,type} of events) {
    for (const i of [id,4]) {
      counts[categories.indexOf(category(type))][i]++;
      counts[categories.length][i]++;
    }
  }
  rows.forEach((row,i)=>row.forEach((cell,j)=>cell.textContent=counts[i][j]));
  $('#save').disabled = !events.length;
  $('#training').disabled = !events.length && !removed.length;
  drawWaveform();
}
function render(edited) {
  hands.forEach((input,i)=>{
    head.cells[i+1].textContent=playerName(i);
    input.setAttribute('aria-label','Linkshänder '+playerName(i));
  });
  totals();
  const list = $('#list');
  list.replaceChildren();
  events.sort((a,b) => a.time-b.time);
  // Show implicit attempts without editing or verifying the partner entry.
  const serveOptions=new Map();
  function updateAttempts() {
    for (const option of serveOptions.values()) option.textContent='Aufschlag';
    for (const group of videoStats.rallies(events)) {
      if (!group.second) continue;
      const first=serveOptions.get(group.faults[0]);
      const second=serveOptions.get(group.hits[0]);
      if (first && !group.faults[0].serveStatus) first.textContent='Aufschlag (1. Fehler)';
      if (second && !group.hits[0].serveStatus) second.textContent='Aufschlag (2. Versuch)';
    }
  }
  let editedRow;
  for (const event of [...events].reverse()) {
    const row = document.createElement('div');
    row.contact=event;
    const verified = document.createElement('input');
    function setVerified(value) {
      event.verified = verified.checked = value;
      if (value) {
        event.review = false;
        row.querySelector('small')?.remove();
      }
      saveProject();
    }
    const seek = document.createElement('button');
    seek.textContent = formatSeconds(event.time);
    seek.onclick = () => { video.pause(); video.currentTime = event.time; };
    const retime = document.createElement('button');
    retime.textContent = 'Bildzeit übernehmen';
    retime.onclick = () => {
      video.pause();
      if (event.time === video.currentTime) return;
      event.time = video.currentTime;
      setVerified(true);
      render(event);
    };
    row.append(seek,retime);
    const person=document.createElement('select');
    person.setAttribute('aria-label','Spieler bei '+formatSeconds(event.time));
    names.forEach((_,i)=>person.add(new Option(playerName(i))));
    person.selectedIndex=event.id;
    person.onchange=()=>{
      event.id=person.selectedIndex;
      setVerified(true);
      updateAttempts();
      totals();
    };
    const stroke=document.createElement('select');
    stroke.setAttribute('aria-label','Schlag bei '+formatSeconds(event.time));
    for (const type of categories) stroke.add(new Option(type,type));
    const attempts=document.createElement('optgroup');
    attempts.label='Aufschlagversuche';
    for (const [value,label] of Object.entries(serveLabels)) attempts.append(new Option(label,value));
    stroke.append(attempts);
    const serveOption=stroke.options[0];
    serveOptions.set(event,serveOption);
    stroke.value=event.serveStatus || category(event.type);
    stroke.onchange=()=>{
      if (Object.hasOwn(serveLabels,stroke.value)) {
        event.type='Aufschlag';
        event.serveStatus=stroke.value;
      } else {
        event.type=stroke.value;
        delete event.serveStatus;
      }
      setVerified(true);
      updateAttempts();
      totals();
    };
    row.append(person,stroke);
    const check = document.createElement('label');
    verified.type = 'checkbox';
    verified.checked = !!event.verified;
    verified.onchange = () => setVerified(verified.checked);
    check.append(verified,'Geprüft');
    row.append(check);
    if (event.review) {
      const review = document.createElement('small');
      review.textContent = 'Zuordnung prüfen';
      row.append(review);
    }
    const remove = document.createElement('button');
    remove.textContent = 'Entfernen';
    remove.onclick = () => {
      if (event.prediction) removed.push(event.prediction);
      events.splice(events.indexOf(event),1);
      row.remove();
      serveOptions.delete(event);
      updateAttempts();
      totals();
      saveProject();
    };
    row.append(remove);
    list.append(row);
    if (event===edited) editedRow=row;
  }
  updateAttempts();
  list.scrollTop = editedRow ? editedRow.getBoundingClientRect().top-list.getBoundingClientRect().top+list.scrollTop : 0;
  reviewSession?.onRender(edited);
}
for (const button of document.querySelectorAll('[data-step]')) {
  button.onclick = () => {
    video.pause();
    video.currentTime = Math.max(0, Math.min(video.duration,video.currentTime+Number(button.dataset.step)));
  };
}
$('#add').onclick = () => {
  video.pause();
  const event = {time:video.currentTime,id:0,type:'Unklar',source:'manual',verified:true};
  events.push(event);
  render(event);
  saveProject();
};
$('#save').onclick = () => {
  const csv=analysisData.toCSV(events);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv'}));
  link.download = 'padel-schlaege.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),10000);
};
net.oninput = () => {
  $('#line').style.top=net.value+'%';
  $('#line').style.transform='rotate('+Math.atan(Number($('#tilt').value)/100)+'rad)';
};
file.onchange = () => {
  if (!file.files.length) return;
  $('#workspace').hidden = true;
  if (video.src) URL.revokeObjectURL(video.src);
  resetProject();
  video.src = URL.createObjectURL(file.files[0]);
  timeline = [];
  updateAnchors();
  showPlayers();
  events = [];
  $('#keep').value = 0;
  $('#reference').value = '';
  render();
  $('progress').value = 0;
  statusText.textContent = 'Video wird geladen …';
};
video.onloadeddata = () => openProject();
video.onerror = () => statusText.textContent = 'Video nicht lesbar. Versuche eine MP4-Datei mit H.264.';
function seekFrame(time) {
  if (!video.seeking && video.currentTime===time && video.readyState>=2) return Promise.resolve();
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => {
      video.removeEventListener('seeked',done);
      reject(new Error('Videobild nicht verfügbar'));
    },10000);
    function done() { clearTimeout(timer); resolve(); }
    video.addEventListener('seeked',done,{once:true});
    video.currentTime = time;
  });
}
$('#reference').onchange = async () => {
  const csv = $('#reference').files[0];
  if (!csv) return;
  const source = video.src;
  try {
    const text=await csv.text();
    if (source !== video.src || $('#start').disabled) return;
    const imported=analysisData.fromCSV(text,video.duration);
    if (events.length && !confirm('Schlagliste durch die CSV ersetzen?')) return;
    events = imported;
    removed = [];
    render();
    $('#keep').value = Math.ceil(events.at(-1).time);
    saveProject();
    statusText.textContent = events.length+' Einträge geladen. Prüfe die Grenze für das Behalten vor dem Start.';
  } catch {
    statusText.textContent = 'CSV passt nicht zum Video oder zum Exportformat. Die Liste bleibt erhalten.';
  } finally {
    $('#reference').value = '';
  }
};
$('#stop').onclick = () => { stopped = true; };
async function scanPlayers(model,shots,handedness,startProgress,refine=false) {
  const canvas=document.createElement('canvas');
  const observed=[];
  const rallies=refine ? videoStats.rallies(shots,reportOptions().gap).filter(g=>g.duration>0) : [];
  const times=new Set(Array.from({length:Math.ceil(video.duration*2.5)},(_,i)=>i/2.5));
  for (const e of shots) {
    for (const delta of [-.2,0,.2]) {
      const t=e.time+delta;
      if (t>=0 && t<video.duration) times.add(t);
    }
  }
  for (const t of [...times].sort((a,b)=>a-b)) {
    if (stopped) return [];
    await seekFrame(t);
    // Include the neighbouring samples that overlap the start or end of play.
    const retry=refine && (!rallies.length || rallies.some(g=>t>=g.start-.28 && t<=g.end+.28));
    observed.push({time:t,people:playerTracking.detect(model,video,canvas,net.value/100,retry)});
    $('progress').value=startProgress+(1-startProgress)*observed.length/times.size;
    statusText.textContent='Spieler erkennen · Bild '+observed.length+' von '+times.size;
  }
  return playerTracking.identify(observed,shots,handedness);
}

$('#trackOnly').onclick = () => analyze(true);
$('#start').onclick = () => analyze(false);
async function analyze(onlyPlayers) {
  const position=video.currentTime;
  const until = onlyPlayers ? Math.ceil(video.duration)+1 : $('#keep').valueAsNumber;
  if (!Number.isFinite(until) || until<0) {
    statusText.textContent = 'Bitte eine gültige Zeitgrenze eingeben.';
    return;
  }
  const keep = onlyPlayers ? events : events.filter(e => until>0 && e.time<=until);
  if (keep.length<events.length && !confirm('Nur die ersten '+keep.length+' Einträge behalten und die übrigen ersetzen?')) return;
  const controls = [file,net,$('#reportTab'),...document.querySelectorAll('#identity input,#transfer button,#transfer input'),$('#trackOnly'),$('#showPlayers'),$('#training'),$('#restore'),$('#backup'),...hands,...document.querySelectorAll('[data-step]'),$('#add'),$('#start'),$('#keep'),$('#reference'),$('#method'),$('#save')];
  $('#anchors').hidden = true;
  $('#list').inert = true;
  controls.forEach(c => c.disabled = true);
  $('#stop').disabled = false;
  video.pause();
  video.controls = false;
  stopped = false;
  $('progress').value = 0;
  statusText.textContent = 'Lade Körpererkennung …';
  let model, frames = 0, four = 0;
  const useBall = $('#method').value !== 'pose';
  const withPlayers = $('#method').value === 'players';
  const handsAtStart = hands.map(h=>h.checked);
  showPlayers();
  try {
    if (onlyPlayers) {
      model=await loadModel(true);
      const detected=await scanPlayers(model,events,handsAtStart,0,true);
      if (stopped) {statusText.textContent='Gestoppt. Bisherige Markierungen bleiben erhalten.';return;}
      if (!detected.some(f=>f.players.length)) {
        statusText.textContent='Keine Spieler zugeordnet. Prüfe die Netzlinie. Der bisherige Stand bleibt erhalten.';
        return;
      }
      timeline=retainCorrections(timeline,detected);
      $('#showPlayers').checked=true;
      statusText.textContent='Spielermarkierungen erstellt · '+events.length+' Schläge unverändert.';
      return;
    }
    if (useBall) {
      statusText.textContent = 'Prüfe Tonspur …';
      const sounds = await impactSounds(file.files[0]).catch(() => []);
      if (stopped) { statusText.textContent = 'Gestoppt.'; return; }
      await seekFrame(0);
      const samples = await capture(video,net.value/100,()=>stopped,time=>{
        $('progress').value = time/video.duration*(withPlayers ? .5 : 1);
        statusText.textContent = 'Ballflug · Sekunde '+Math.floor(time)+' von '+Math.ceil(video.duration);
      });
      if (stopped) { statusText.textContent = 'Gestoppt. Bisherige Liste bleibt erhalten.'; return; }
      const floor = Math.round(960*video.videoHeight/video.videoWidth)*net.value/100;
      let found = ballEvents(samples,sounds,floor,handsAtStart);
      let trackingStatus = '';
      let newTimeline = [];
      if (withPlayers) {
        try {
          statusText.textContent = 'Lade Spielererkennung …';
          model = await loadModel(true);
          newTimeline = await scanPlayers(model,[...keep,...found],handsAtStart,.5);
          if (!stopped) {
            if (newTimeline.some(f=>f.players.length)) newTimeline=retainCorrections(timeline,newTimeline);
            found = playerTracking.assign(found,newTimeline,handsAtStart);
            const teams = new Set(newTimeline.flatMap(f=>f.players.map(p=>Math.floor(p.id/2))));
            trackingStatus = teams.size===2 ? 'Startpositionen bleiben je Team erhalten. ' :
              'Für mindestens ein Team fehlt ein gemeinsames Referenzbild. Dort gilt die Bildposition. ';
          }
        } catch (error) {
          console.error(error);
          trackingStatus = 'Spielererkennung fehlgeschlagen. Nur Ball und Ton ausgewertet. ';
        }
        if (stopped) { statusText.textContent = 'Gestoppt. Bisherige Liste bleibt erhalten.'; return; }
      }
      if (newTimeline.some(f=>f.players.length)) {
        timeline = newTimeline;
        $('#showPlayers').checked=true;
      }
      events = keep.concat(found.filter(e=>!until || e.time>until).map(e=>analysisData.predicted(e,$('#method').value)));
      removed = removed.filter(e=>until && e.time<=until);
      saveProject();
      $('progress').value = 1;
      statusText.textContent = keep.length+' behalten · '+(events.length-keep.length)+' neue Vorschläge. '+
        (!sounds.length ? 'Keine nutzbare Tonspur. Nur nahe Ballflüge ausgewertet. ' : '')+
        (samples.length/video.duration<12 ? 'Wenige Videobilder erfasst. Tab sichtbar lassen. ' : '')+
        trackingStatus+'Bitte Positionen und Schlagarten prüfen.';
      video.currentTime = 0;
      return;
    }
    const tracker = createTracker(net.value/100,video.videoWidth/video.videoHeight,hands.map(h => h.checked));
    model = await loadModel(false);
    if (stopped) { statusText.textContent = 'Gestoppt.'; return; }

    for (let ms=0; ms<video.duration*1000 && !stopped; ms+=100) {
      await seekFrame(ms/1000);
      const result = model.detectForVideo(video,ms);
      if (tracker.frame(ms/1000,result.landmarks)===4) four++;
      frames++;
      $('progress').value = (ms+100)/(1000*video.duration);
      if (frames%5===1) {
        statusText.textContent = 'Analysiere Sekunde '+Math.floor(ms/1000)+' von '+Math.ceil(video.duration)+' …';
      }
    }
    if (stopped) { statusText.textContent = 'Gestoppt. Bisherige Liste bleibt erhalten.'; return; }
    events = keep.concat(tracker.events.filter(e=>!until || e.time>until).map(e=>analysisData.predicted(e,'pose')));
    removed = removed.filter(e=>until && e.time<=until);
    saveProject();
    statusText.textContent = 'Fertig · Vier Personen in '+four+' von '+frames+' Bildern zugeordnet. Bitte alle Vorschläge prüfen.';
    video.currentTime = 0;
  } catch (error) {
    console.error(error);
    statusText.textContent = onlyPlayers ? 'Spielererkennung fehlgeschlagen. Prüfe Internetverbindung und Videoformat. Die Schlagliste bleibt erhalten.' : useBall || model ? 'Analyse unterbrochen. Bitte Videoformat prüfen.' : 'KI konnte nicht starten. Prüfe Internet und WebGL. Manuelle Erfassung bleibt verfügbar.';
  } finally {
    controls.forEach(c => c.disabled = false);
    updateClip();
    $('#stop').disabled = true;
    video.controls = true;
    $('#list').inert = false;
    if (onlyPlayers) {
      video.currentTime=position;
      totals();
      saveProject();
    } else render();
    updateAnchors();
    showPlayers();
    model?.close();
  }
};

async function loadModel(crops) {
    const base = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304';
    const {FilesetResolver,PoseLandmarker} = await import(base+'/vision_bundle.mjs');
    return PoseLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(base+'/wasm'),{
      baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'},
      ...(crops ? {runningMode:'IMAGE',numPoses:3,minPoseDetectionConfidence:.25,minPosePresenceConfidence:.4}
        : {runningMode:'VIDEO',numPoses:4})
    });
}
