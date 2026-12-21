const analysisData = (() => {
  const types = ['Aufschlag','Vorhand','Rückhand','Vorhandvolley','Rückhandvolley','Smash','Überkopf','Lob','Unklar'];
  // Keep the original annotations for project, CSV and training round trips.
  const categories=['Aufschlag','Vorhand','Rückhand','Unklar'];
  function category(type) {
    if (type==='Vorhandvolley') return 'Vorhand';
    if (type==='Rückhandvolley') return 'Rückhand';
    return categories.includes(type) ? type : 'Unklar';
  }
  const serveLabels={fault:'1. Aufschlagfehler',second:'2. Aufschlag',doubleFault:'Doppelfehler'};
  const names = ['Nah links','Nah rechts','Fern links','Fern rechts'];
  const version = 'padel-project-1';

  async function fingerprint(file) {
    // Bound memory use for large recordings, and allow files to be renamed.
    const n=128*1024;
    const offsets=[0,Math.max(0,Math.floor((file.size-n)/2)),Math.max(0,file.size-n)];
    const parts=offsets.map(start=>file.slice(start,start+n));
    const bytes=await new Blob(parts).arrayBuffer();
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    return file.size+'-'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  }

  function database(name='padel-videoanalyse') {
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open(name,1);
      request.onupgradeneeded=()=>request.result.createObjectStore('projects');
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>resolve(request.result);
    });
  }

  function storage(db,key,project) {
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('projects',project ? 'readwrite' : 'readonly');
      const store=tx.objectStore('projects');
      const request=project ? store.put(project,key) : store.get(key);
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(tx.error);
    });
  }

  function validate(doc,key,duration) {
    const time=t=>Number.isFinite(t) && t>=0 && t<=duration+.001;
    const id=i=>Number.isInteger(i) && i>=0 && i<4;
    const shot=e=>e && time(e.time) && id(e.id) && types.includes(e.type) &&
      (e.serveStatus===undefined || (e.type==='Aufschlag' && typeof e.serveStatus==='string' &&
        Object.hasOwn(serveLabels,e.serveStatus)));
    const point=p=>p && Number.isFinite(p.x) && Number.isFinite(p.y);
    const player=p=>{
      const o=p.observation;
      return point(p) && id(p.id) && Number.isFinite(p.top) && p.size>0 && Number.isFinite(p.size)
        && (p.originalId===undefined || id(p.originalId))
        && (!p.correction || (id(p.correction.id) && typeof p.correction.forward==='boolean'))
        && o && Array.isArray(o.build) && ['shirt','shorts','shoes'].every(k=>Array.isArray(o[k]) &&
          o[k].every(patch=>patch===null || (Array.isArray(patch) && patch.every(Number.isFinite))));
    };
    if (!doc || doc.version!==version || doc.key!==key || !key || Math.abs(duration-doc.duration)>.01 ||
        !Number.isFinite(doc.duration) || !Array.isArray(doc.hands) || doc.hands.length!==4 ||
        (doc.aliases!==undefined && (!Array.isArray(doc.aliases) || doc.aliases.length!==4 ||
          !doc.aliases.every(n=>typeof n==='string' && n.length<=24))) ||
        (doc.swaps!==undefined && (!Array.isArray(doc.swaps) || doc.swaps.length!==2 ||
          !doc.swaps.every(b=>typeof b==='boolean'))) ||
        !doc.hands.every(h=>typeof h==='boolean') || !Number.isFinite(doc.net) || doc.net<10 || doc.net>90 ||
        !['players','pose','ball'].includes(doc.method) || !Number.isFinite(doc.keep) || doc.keep<0 ||
        !Array.isArray(doc.events) || !doc.events.every(e=>shot(e) && (!e.prediction || shot(e.prediction))) ||
        !Array.isArray(doc.removed) || !doc.removed.every(shot) ||
        !Array.isArray(doc.timeline) || !doc.timeline.every((f,i)=>time(f.time) && (!i || f.time>=doc.timeline[i-1].time)
          && Array.isArray(f.players) && f.players.every(player) && new Set(f.players.map(p=>p.id)).size===f.players.length)) {
      throw Error('Ungültiger Stand oder anderes Video');
    }
    return doc;
  }

  function predicted(e,method) {
    return {...e,source:'automatic',prediction:{time:e.time,id:e.id,type:e.type,method}};
  }

  function label(e,hands) {
    return {time:e.time,player:names[e.id],hand:hands[e.id]?'Links':'Rechts',type:e.type,
      ...(e.serveStatus ? {serveStatus:e.serveStatus} : {})};
  }

  function annotation(e,hands) {
    const old=e.prediction;
    return {...label(e,hands),source:e.source,verified:!!e.verified,uncertainPlayer:!!e.review,
      prediction:old ? {time:old.time,player:names[old.id],type:old.type,method:old.method} : null,
      corrected:old ? e.time!==old.time || e.id!==old.id || e.type!==old.type || e.serveStatus!==old.serveStatus : null};
  }

  // Pick a short, continuous sequence of moving colour candidates. Keep the
  // raw alternatives in the export so a bad estimate can be reviewed.
  function ballPath(samples,time,contactX) {
    let best=null, bestCost=Infinity;
    for (let i=0;i<samples.length-1;i++) {
      const current=samples[i],next=samples[i+1];
      const dt=next.time-current.time;
      if (dt<=0 || dt>.1) continue;
      for (const a of current.balls) for (const b of next.balls) {
        const dx=b.x-a.x,dy=b.y-a.y;
        const speed=Math.hypot(dx,dy)/dt;
        if (speed<60 || speed>4800) continue;
        const cost=Math.abs((current.time+next.time)/2-time)*900
          + (Number.isFinite(contactX) ? Math.abs(a.x-contactX)*.3 : 0)
          - Math.min(a.score,b.score)*.25;
        if (cost>=bestCost) continue;
        bestCost=cost;
        best={time:current.time,x:a.x,y:a.y,nextTime:next.time,vx:dx/dt,vy:dy/dt};
      }
    }
    return best;
  }
  // Clip positions are local keys. Map through the shared starting lineup.
  function referenceId(id,swaps) {
    return swaps?.[id>>1] ? id^1 : id;
  }
  function transfer(target,clip,start) {
    if (!Number.isFinite(start) || start<0 || !clip.events.length ||
        start+clip.duration>target.duration+.001 || clip.key===target.key) throw Error('Ausschnitt passt nicht');
    const map=id=>referenceId(referenceId(id,clip.swaps),target.swaps);
    const shift=e=>({...e,time:e.time+start,id:map(e.id)});
    const imported=clip.events.map(e=>e.prediction ? {...shift(e),prediction:shift(e.prediction)} : shift(e));
    const outside=e=>e.time<start || e.time>start+clip.duration;
    const kept=target.events.filter(outside);
    return {events:kept.concat(imported).sort((a,b)=>a.time-b.time),
      removed:target.removed.filter(outside).concat(clip.removed.map(shift)),
      replaced:target.events.length-kept.length,ids:names.map((_,i)=>map(i))};
  }
  const csvHeader='Sekunden;Position;Schlag';
  function toCSV(events) {
    const attempts=events.some(e=>e.serveStatus);
    const lines=events.map(e=>{
      const fields=[e.time.toFixed(3).replace('.',','),names[e.id],e.type];
      if (attempts) fields.push(serveLabels[e.serveStatus] || '');
      return fields.join(';');
    });
    return [csvHeader+(attempts ? ';Aufschlagversuch' : ''),...lines].join('\n');
  }

  function fromCSV(text,duration) {
    const lines=text.trim().split(/\r?\n/);
    const header=lines.shift(),attempts=header===csvHeader+';Aufschlagversuch';
    if ((!attempts && header!==csvHeader) || !lines.length) throw Error();
    return lines.map(line=>{
      const fields=line.split(';');
      const [stamp,position,type,attempt]=fields;
      const time=Number(stamp.replace(',','.')),id=names.indexOf(position);
      if (fields.length!==(attempts ? 4 : 3) || !stamp.trim() || !Number.isFinite(time) ||
          time<0 || time>duration+.001 || id<0 || !types.includes(type)) throw Error();
      const hit={time,id,type,source:'csv'};
      if (attempt) {
        hit.serveStatus=Object.keys(serveLabels).find(k=>serveLabels[k]===attempt);
        if (!hit.serveStatus || type!=='Aufschlag') throw Error();
      }
      return hit;
    });
  }

  return {categories,category,serveLabels,toCSV,fromCSV,referenceId,transfer,types,names,version,fingerprint,database,storage,validate,predicted,annotation,ballPath};
})();
if (typeof module!=='undefined') module.exports=analysisData;
