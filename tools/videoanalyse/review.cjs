// The visual pass owns the list. Detector-only proposals never count as hits.
const {evaluateContacts}=require('./benchmark.js');
const {rallies,checkSequence,summarize}=require('./statistics.js');
const {names,referenceId}=require('./data.js');

function compare(doc,proposals) {
  return evaluateContacts([{from:0,to:doc.duration,events:doc.events}],proposals).matches;
}

// Fully labelled references support time matching. Selective reviews only
// supply labels for explicit decisions tied to an original AI prediction.
// Sparse groups fall back to the overall rate. This ranks work, not accuracy.
function features(events,i) {
  const e=events[i],gap=j=>events[j]?Math.abs(events[j].time-e.time):Infinity;
  return [e.id<2?'nah':'fern',e.type==='Aufschlag'?'Aufschlag':'Spiel',
    e.review?'unsicher':'klar',Math.min(gap(i-1),gap(i+1))<.85?'schnell':'normal'].join('/');
}
function learn(samples,excludeKey) {
  const buckets={},keys=new Set();
  let total=0,errors=0;
  for(const {ai,truth} of samples){
    if(ai.key!==truth.key || truth.key===excludeKey || keys.has(truth.key))continue;
    const labels=new Map();
    if(truth.inspection){
      const original=new Map(ai.events.map(e=>[e.time,e]));
      for(const e of truth.events){
        if(e.verified && e.prediction?.method==='ai')labels.set(original.get(e.prediction.time),e);
      }
      for(const e of truth.removed)if(e.method==='ai')labels.set(original.get(e.time),null);
      labels.delete(undefined);
    }else if(truth.events.length&&truth.events.every(e=>e.verified)){
      for(const m of compare(truth,ai.events))if(m.found)labels.set(m.found,m.expected);
    }
    if(!labels.size)continue;
    keys.add(truth.key);
    ai.events.forEach((e,i)=>{
      if(!labels.has(e))return;
      const expected=labels.get(e);
      const error=!expected || Math.abs(expected.time-e.time)>.200000001 ||
        expected.id!==e.id || (expected.type==='Aufschlag')!==(e.type==='Aufschlag');
      const group=buckets[features(ai.events,i)]??={count:0,errors:0};
      group.count++;total++;
      if(error){group.errors++;errors++}
    });
  }
  return {videos:keys.size,total,errors,buckets};
}
function plan(ai,automatic,model=learn([])){
  const flags=[];
  const add=(time,reason,priority=1)=>flags.push({time,reason,priority});
  const byTime=new Map(compare(ai,automatic).filter(m=>m.expected).map(m=>[m.expected,m.found]));
  const labels=ai.aliases.map((n,i)=>n||names[i]);
  ai.events.forEach((e,i)=>{
    const p=byTime.get(e);
    const g=model.buckets[features(ai.events,i)];
    const prior=(model.errors+1)/(model.total+2);
    const risk=g ? (g.errors+8*prior)/(g.count+8) : prior;
    if(e.reason||e.review)add(e.time,e.reason||'KI kann Kontakt oder Spieler nicht sicher erkennen.',3+risk);
    if(e.resolved)return;
    if(p && e.id!==p.id)add(e.time,'Spieler prüfen. KI sieht '+labels[e.id]+', das Programm '+labels[p.id]+'.',2+risk);
    if(p && (p.type==='Aufschlag')!==(e.type==='Aufschlag'))add(e.time,'Unterschiedliche Einschätzung zum Aufschlag.',2+risk);
    const prev=ai.events[i-1];
    if(prev && e.time-prev.time<.32)add(e.time,'Zwei sehr nahe Zeitmarken. Doppelzählung prüfen.',2+risk);
  });
  const groups=rallies(ai.events,ai.options?.gap);
  for(const h of checkSequence(groups))if(!h.hit.resolved)add(h.hit.time,h.reason,2);
  for(const g of groups)if(g.hits.length>1&&!g.serve&&!g.hits[0].resolved)
    add(g.start,'Beginn ohne Aufschlag. Fehlt der Anfang?',1);
  // A single weak detection during a pause should not create a review task.
  // Codex inspects unmatched candidates separately before handing off.
  for(const s of ai.scenes||[])add(s.time,s.reason,4);
  const scenes=[];
  for(const f of flags.sort((a,b)=>a.time-b.time)){
    let s=scenes.at(-1);
    if(!s || f.time-s.last>2.2 || f.time-s.first>7){
      s={first:f.time,last:f.time,priority:0,reasons:[],done:false};
      scenes.push(s);
    }
    s.last=f.time;
    s.priority=Math.max(s.priority,f.priority);
    if(!s.reasons.includes(f.reason))s.reasons.push(f.reason);
  }
  return scenes.map((s,i)=>({...s,id:i+1,from:Math.max(0,s.first-1.6),to:Math.min(ai.duration,s.last+1.6)}));
}

// No raw images, tracks, annotations or private paths in the website payload.
function results(doc,height) {
  const opt=doc.options;
  const cal={net:height*doc.net/100,back:height*opt.back/100,service:height*opt.service/100,
    tilt:opt.tilt,width:9.6*opt.width};
  const {active,players,groups}=summarize(doc.events,doc.timeline,cal,opt.gap);
  const exchanges=groups.filter(g=>g.duration>0&&g.hits.length>1);
  const round=x=>Math.round(x*100)/100;
  const mean=k=>exchanges.length?round(exchanges.reduce((s,g)=>s+k(g),0)/exchanges.length):null;
  return {version:'padel-summary-1',estimated:true,contacts:doc.events.length,
    manuallyChecked:doc.events.filter(e=>e.verified).length,activeSeconds:round(active),
    rallies:exchanges.length,averageShots:mean(g=>g.hits.length),averageSeconds:mean(g=>g.duration),
    longest:exchanges.reduce((n,g)=>Math.max(n,g.hits.length),0),
    players:players.map((p,id)=>{
      const cells=Array(100).fill(0);
      for(const pt of p.points)cells[Math.min(9,Math.floor(pt.depth*10))*10+Math.min(9,Math.floor(pt.x*10))]+=pt.seconds;
      const total=p.hits+players[id^1].hits;
      return {id,position:names[referenceId(id,doc.swaps)],contacts:p.hits,serves:p.serves,
        teamShare:total?round(p.hits/total):null,coverage:active?round(p.seen/active):null,
        zonesSeconds:p.seen?p.zones.map(round):null,heatmapSeconds:p.seen?cells.map(round):null};
    }),heatmap:'10x10, zeilenweise vom Netz zur Rückwand, links nach rechts aus Teamsicht'};
}
module.exports={plan,compare,learn,results};
