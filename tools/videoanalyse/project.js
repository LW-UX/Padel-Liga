let projectKey, db;
const projectControls = [...hands,net,$('#keep'),$('#method'),$('#forwardCorrection'),$('#showPlayers')];
for (const control of projectControls) control.addEventListener('change',()=>saveProject());

function resetProject() {
  projectKey=null;
  setOptions({});
  showReport(false);
  clip=null;
  $('#clipFile').value='';
  $('#clipStart').value=0;
  updateClip();
  removed=[];
  net.value=64;
  net.oninput();
  hands.forEach(h=>h.checked=false);
  $('#forwardCorrection').checked=$('#showPlayers').checked=true;
  $('#storage').textContent='';
}

function snapshot() {
  return {version:analysisData.version,key:projectKey,duration:video.duration,
    ...(reviewSession ? {inspection:reviewSession.inspection} : {}),
    aliases:aliases.map(a=>a.value.trim()),swaps:swaps(),options:reportOptions(),
    video:videoName(),position:video.currentTime,net:Number(net.value),
    hands:hands.map(h=>h.checked),method:$('#method').value,
    keep:Math.max(0,Number($('#keep').value)||0),forward:$('#forwardCorrection').checked,
    show:$('#showPlayers').checked,events,removed,timeline};
}

function restoreProject(doc) {
  analysisData.validate(doc,projectKey,video.duration);
  setOptions(doc);
  events=doc.events;
  timeline=doc.timeline;
  removed=doc.removed;
  hands.forEach((h,i)=>h.checked=doc.hands[i]);
  net.value=doc.net;
  net.oninput();
  $('#keep').value=doc.keep;
  $('#method').value=doc.method;
  $('#method').onchange();
  $('#forwardCorrection').checked=doc.forward!==false;
  $('#showPlayers').checked=doc.show!==false;
  video.pause();
  video.currentTime=Number.isFinite(doc.position) ? doc.position : 0;
  render();
  updateAnchors();
  showPlayers();
  updateClip();
}

async function openProject() {
  const current=file.files[0];
  const src=video.src;
  statusText.textContent='Suche lokalen Bearbeitungsstand …';
  try {
    const key=await analysisData.fingerprint(current);
    if (src!==video.src) return;
    projectKey=key;
    db ??= await analysisData.database();
    const saved=await analysisData.storage(db,key);
    if (src!==video.src) return;
    if (saved) restoreProject(saved);
    $('#storage').textContent=saved ? 'Gespeichertes Projekt geladen.' : 'Automatisches Speichern aktiv.';
  } catch (error) {
    if (src!==video.src) return;
    console.error(error);
    $('#storage').textContent='Lokaler Stand nicht verfügbar. Bitte Projekt als Datei sichern.';
  }
  if (src!==video.src) return;
  $('#workspace').hidden=false;
  statusText.textContent='Bereit · '+Math.round(video.duration)+' Sekunden · '+events.length+' Schläge';
}

async function saveProject() {
  if (!projectKey || !db) return;
  const key=projectKey;
  try {
    $('#storage').textContent='Speichert …';
    await analysisData.storage(db,key,snapshot());
    if (key===projectKey) $('#storage').textContent='Im Browser gespeichert.';
  } catch (error) {
    console.error(error);
    if (key===projectKey) $('#storage').textContent='Speichern fehlgeschlagen. Bitte Projekt als Datei sichern.';
  }
}

function downloadJSON(name,data) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
  link.download=name+'.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
$('#backup').onclick=()=>downloadJSON('padel-projekt',snapshot());
$('#restore').onclick=()=>$('#projectFile').click();
$('#projectFile').onchange=async()=>{
  const input=$('#projectFile'), source=video.src;
  if (!input.files.length) return;
  try {
    const doc=JSON.parse(await input.files[0].text());
    if (source!==video.src || $('#start').disabled) return;
    analysisData.validate(doc,projectKey,video.duration);
    if ((events.length || timeline.length || removed.length) && !confirm('Den aktuellen Stand durch das gesicherte Projekt ersetzen?')) return;
    restoreProject(doc);
    saveProject();
    statusText.textContent='Projekt geladen · '+events.length+' Schläge';
  } catch {
    statusText.textContent='Ungültige Projektdatei oder anderes Video. Der aktuelle Stand bleibt erhalten.';
  } finally { input.value=''; }
};

// Anchor previous corrections to their original observation, even if a
// second run sampled slightly different timestamps around a shot.
function retainCorrections(old,latest) {
  const edits=old.filter(f=>f.players.some(p=>p.manual));
  if (!edits.length) return latest;
  if (!latest.length) return old;
  const result=latest.filter(f=>!edits.some(e=>Math.abs(e.time-f.time)<.001)).concat(edits).sort((a,b)=>a.time-b.time);
  for (const first of [0,2]) {
    const frame=edits.find(f=>f.players.some(p=>p.manual && (p.id & ~1)===first));
    if (!frame) continue;
    playerTracking.applyCorrections(result,first);
  }
  return result;
}

const settings={gap:5,back:56.5,service:95.5,width:46,tilt:0};
function reportOptions() {
  const values={};
  for (const key of Object.keys(settings)) {
    const input=$('#'+key);
    values[key]=input.checkValidity() && input.value ? input.valueAsNumber : settings[key];
  }
  return values;
}
function setOptions(doc) {
  aliases.forEach((input,i)=>input.value=doc.aliases?.[i] || '');
  $('#swapNear').checked=!!doc.swaps?.[0];
  $('#swapFar').checked=!!doc.swaps?.[1];
  $('#verifiedOnly').checked=false;
  for (const key of Object.keys(settings)) {
    const input=$('#'+key);
    input.value=Number.isFinite(doc.options?.[key]) ? doc.options[key] : settings[key];
    if (!input.checkValidity()) input.value=settings[key];
  }
}
$('#identity').onchange=()=>{
  render();
  showPlayers();
  updateClip();
  saveProject();
};

let clip;
function updateClip() {
  const start=$('#clipStart').valueAsNumber;
  const valid=Number.isFinite(start) && start>=0 && start<video.duration;
  $('#previewStart').disabled=!valid;
  $('#previewHit').disabled=$('#insertClip').disabled=true;
  const info=$('#clipInfo');
  info.textContent='';
  if (!clip) return;
  if (!valid || start+clip.duration>video.duration+.001) {
    info.textContent='Der Ausschnitt liegt außerhalb des Videos.';
    return;
  }
  const plan=analysisData.transfer(snapshot(),clip,start);
  $('#previewHit').disabled=$('#insertClip').disabled=false;
  info.textContent=plan.ids.map((id,i)=>(clip.aliases?.[i] || names[i])+' → '+playerName(id)).join(' · ')+
    '. '+clip.events.length+' Schläge aus dem Clip ersetzen '+plan.replaced+' Einträge. Prüfe Start und ersten Schlag vor der Übernahme.';
  return plan;
}
$('#clipFile').onchange=async()=>{
  const selected=$('#clipFile').files[0],source=video.src;
  if (!selected) return;
  clip=null;
  updateClip();
  try {
    const doc=JSON.parse(await selected.text());
    if (source!==video.src || selected!==$('#clipFile').files[0]) return;
    analysisData.validate(doc,doc.key,doc.duration);
    if (!doc.events.length || doc.key===projectKey || doc.duration>=video.duration) throw Error();
    clip=doc;
    updateClip();
  } catch {
    $('#clipInfo').textContent='Bitte ein kürzeres Projekt mit Schlägen auswählen.';
  }
};
$('#clipStart').oninput=updateClip;
function previewClip(delta) {
  video.pause();
  video.currentTime=$('#clipStart').valueAsNumber+delta;
  $('#screen').scrollIntoView({block:'center'});
}
$('#previewStart').onclick=()=>previewClip(0);
$('#previewHit').onclick=()=>previewClip(Math.min(...clip.events.map(e=>e.time)));
$('#insertClip').onclick=()=>{
  const plan=updateClip();
  if (!plan || !confirm($('#clipInfo').textContent+' Jetzt übernehmen?')) return;
  events=plan.events;
  removed=plan.removed;
  plan.ids.forEach((id,i)=>{if (!aliases[id].value) aliases[id].value=clip.aliases?.[i] || '';});
  $('#keep').value=Math.max(Number($('#keep').value),$('#clipStart').valueAsNumber+clip.duration);
  render();
  saveProject();
  updateClip();
  statusText.textContent=clip.events.length+' Schläge übernommen · '+events.length+' insgesamt';
  previewClip(0);
};
video.addEventListener('loadedmetadata',updateClip);
