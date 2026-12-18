let projectKey, db;
const projectControls = [...hands,net,$('#keep'),$('#method'),$('#forwardCorrection'),$('#showPlayers')];
for (const control of projectControls) control.addEventListener('change',()=>saveProject());

function resetProject() {
  projectKey=null;
  removed=[];
  net.value=64;
  net.oninput();
  hands.forEach(h=>h.checked=false);
  $('#forwardCorrection').checked=$('#showPlayers').checked=true;
  $('#storage').textContent='';
}

function snapshot() {
  return {version:analysisData.version,key:projectKey,duration:video.duration,
    video:file.files[0].name,position:video.currentTime,net:Number(net.value),
    hands:hands.map(h=>h.checked),method:$('#method').value,
    keep:Math.max(0,Number($('#keep').value)||0),forward:$('#forwardCorrection').checked,
    show:$('#showPlayers').checked,events,removed,timeline};
}

function restoreProject(doc) {
  analysisData.validate(doc,projectKey,video.duration);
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
