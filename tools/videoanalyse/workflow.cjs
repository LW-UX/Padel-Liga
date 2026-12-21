const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto');
const {archive,prepare,scan,detail,write}=require('./prepare.cjs');
const api=require('./data.js');
const {plan,learn,results,compare}=require('./review.cjs');
const read=f=>JSON.parse(fs.readFileSync(f));
const source=f=>fs.readFileSync(path.join(__dirname,f),'utf8');

function page(dir,doc,run,scenes,levels,final=false){
  const payload=JSON.stringify({doc,run,scenes,levels,final}).replaceAll('<','\\u003c');
  const title=final?'Auswertung':'Szenen prüfen';
  const markup=source('index.html')
    .replace(/<main>[^]*?<p id="status"/,()=>'<main><small>PADEL · VIDEOANALYSE</small><h1>'+title+'</h1><input type="file" id="file" hidden><p id="status"')
    .replace(/<section>\s*<h2>Schläge prüfen<\/h2>/,'<section hidden><h2>Schläge prüfen</h2>')
    .replace('</main>',()=>source('review.html')+'</main>')
    .replace(/<script src="([\w-]+\.js)"><\/script>/g,(_,name)=>'<script>\n'+source(name)+'\n</script>')
    .replace('</html>',()=>'<script type="application/json" id="reviewPayload">'+payload+'</script>\n<script>\n'+source('review-ui.js')+'\n</script></html>');
  fs.writeFileSync(path.join(dir,final?'Auswertung.html':'Pruefen.html'),markup,{flag:'wx'});
}
function priorSamples(){
  const examples=[];
  for(const entry of fs.readdirSync(archive,{withFileTypes:true})){
    if(!entry.isDirectory()||entry.name.startsWith('Demo-'))continue;
    const base=path.join(archive,entry.name),truth=path.join(base,'Projekt-final.json');
    const ai=['Entwurf.json','Padel-Blindanalyse/Padel-Blindanalyse.json'].map(n=>path.join(base,n)).find(fs.existsSync);
    if(ai&&fs.existsSync(truth))examples.push({ai:read(ai),truth:read(truth)});
  }
  return examples;
}
function build(info,signals,ai,tracking){
  if([signals,ai,tracking].filter(Boolean).some(d=>d.key!==info.key))throw Error('Falsches Video');
  const doc={version:api.version,key:info.key,duration:info.duration,video:'Video.mp4',
    net:signals.net,aliases:[...(ai.aliases||api.names)],swaps:[false,false],hands:ai.hands||[false,false,false,false],
    options:{gap:5,back:56.5,service:95.5,width:46,tilt:0,...ai.options},
    position:0,keep:Math.ceil(info.duration),method:'players',forward:true,show:true,removed:[],
    timeline:tracking?.timeline||[],events:ai.events.map(e=>{
      const hit={time:e.time,id:e.id,type:e.type??'Unklar',...(e.serveStatus?{serveStatus:e.serveStatus}:{})};
      return {...hit,source:'ai',verified:false,review:!!(e.reason||e.review),reason:e.reason,resolved:e.resolved===true,
        prediction:{...hit,method:'ai'}};
    }).sort((a,b)=>a.time-b.time)};
  api.validate(doc,info.key,info.duration);
  if(doc.events.some((e,i)=>i&&e.time===doc.events[i-1].time))throw Error('Doppelte KI-Zeitmarke prüfen');
  if(!Array.isArray(doc.aliases)||doc.events.some(e=>e.reason!=null&&typeof e.reason!=='string')||
    (ai.scenes||[]).some(s=>!Number.isFinite(s.time)||s.time<0||s.time>doc.duration||typeof s.reason!=='string'||!s.reason.trim()))
    throw Error('Prüfhinweise und Spieler prüfen');
  if(!doc.events.length&&!ai.scenes?.length)throw Error('Keine KI-Analyse vorhanden');
  return doc;
}
function draft(dir,preview=false){
  const load=f=>read(path.join(dir,f+'.json'));
  const info=load('Aufnahme'),signals=load('Signale'),ai=load('KI');
  const tracking=fs.existsSync(path.join(dir,'Positionen.json'))?load('Positionen'):null;
  const doc=build(info,signals,ai,tracking);
  const automatic=(tracking||signals).events;
  const model=learn(priorSamples(),doc.key);
  const scenes=plan({...doc,scenes:ai.scenes},automatic,model);
  const extras=compare(doc,automatic).filter(m=>!m.expected).map(m=>m.found);
  if(preview){
    console.log(JSON.stringify({scenes,onlyProgram:extras.map(e=>({time:e.time,id:e.id,type:e.type}))}));
    return;
  }
  const run=randomUUID();
  const file=f=>path.join(dir,f);
  write(file('Entwurf.json'),doc);
  write(file('Pruefung.json'),{run,scenes,model,extras});
  page(dir,doc,run,scenes,signals.levels);
  console.log(file('Pruefen.html'),scenes.length+' Szenen · '+model.total+' Vergleichsbeispiele · '+doc.timeline.length+' Positionsbilder');
}
function validateReturn(doc,base,check){
  api.validate(doc,base.key,base.duration);
  const ins=doc.inspection;
  if(ins?.run!==check.run || !Array.isArray(ins.scenes) || ins.scenes.length!==check.scenes.length ||
    check.scenes.some((s,i)=>s.id!==ins.scenes[i]?.id || ins.scenes[i].done!==true ||
      s.first!==ins.scenes[i].first || s.last!==ins.scenes[i].last))
    throw Error('Falsche Rückgabe oder noch offene Szenen');
  if(!doc.events.every((e,i)=>!i||doc.events[i-1].time<=e.time))throw Error('Zeitfolge prüfen');
}
function finish(dir,receipt){
  const file=f=>path.join(dir,f);
  const check=read(file('Pruefung.json')),base=read(file('Entwurf.json'));
  if(!receipt){
    const folder=path.join(os.homedir(),'Downloads');
    const files=fs.readdirSync(folder).filter(n=>n.startsWith('padel-rueckgabe-'+check.run)&&n.endsWith('.json'))
      .map(n=>path.join(folder,n)).sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs);
    if(!files.length)throw Error('Noch keine Rückgabe. In der Prüfseite „Prüfung abschließen“ wählen.');
    receipt=files[0];
  }
  const doc=read(receipt);
  validateReturn(doc,base,check);
  const info=read(file('Aufnahme.json'));
  const summary=results(doc,info.height);
  const changes=doc.events.filter(e=>e.verified).map(e=>api.annotation(e,doc.hands));
  const outputs=['Projekt-final.json','Statistik.json','Rueckmeldung.json','Schlaege.csv','Auswertung.html'];
  if(outputs.some(f=>fs.existsSync(file(f))))throw Error('Abschluss vorhanden. Bestehende Dateien bleiben erhalten.');
  const temp=fs.mkdtempSync(file('.abschluss-'));
  const out=f=>path.join(temp,f);
  write(out(outputs[0]),doc);
  write(out(outputs[1]),summary);
  write(out(outputs[2]),{key:doc.key,confirmed:changes,removed:doc.removed,scenes:doc.inspection.scenes});
  fs.writeFileSync(out(outputs[3]),'\uFEFF'+api.toCSV(doc.events));
  page(temp,doc,check.run,doc.inspection.scenes,read(file('Signale.json')).levels,true);
  for(const f of outputs)fs.renameSync(out(f),file(f));
  fs.rmdirSync(temp);
  console.log(file('Auswertung.html'),summary.contacts+' Schläge · '+summary.rallies+' Ballwechsel');
}
async function main([cmd,input,...args]){
  if(cmd==='start')return prepare(input);
  const dir=path.resolve(input);
  const info=read(path.join(dir,'Aufnahme.json'));
  if(await api.fingerprint(await fs.openAsBlob(path.join(dir,'Video.mp4')))!==info.key)throw Error('Video passt nicht zur Aufnahme');
  switch(cmd){
    case 'detail':return detail(dir,...args.map(Number));
    case 'scan':return scan(dir,...args.map(Number));
    case 'track':return require('./track.cjs')(dir);
    case 'check':return draft(dir,true);
    case 'review':return draft(dir);
    case 'finish':return finish(dir,args[0]);
    default:throw Error('Unbekannter Arbeitsschritt');
  }
}
if(require.main===module)main(process.argv.slice(2)).catch(err=>{console.error(err.message);process.exitCode=1});
module.exports={build,validateReturn,page};
