const test = require('node:test');
const assert = require('node:assert/strict');
const createTracker = require('../tools/videoanalyse/strokes.js');

function pose(x,y,right=0,left=0) {
  const point = (x,y) => ({x,y,visibility:1});
  const p = [];
  p[11] = p[12] = point(x,y-.1);
  p[23] = p[24] = point(x,y);
  p[27] = p[28] = point(x,y+.15);
  p[16] = point(x+right,y);
  p[15] = point(x+left,y);
  return p;
}

test('Schlagseite berücksichtigt Kamerarichtung und Schlaghand unabhängig von der Erkennungsreihenfolge', () => {
  const tracker = createTracker(.55,1,[false,true,false,true]);
  const frame = d => [pose(.25,.6,d),pose(.75,.6,0,d),pose(.25,.3,d),pose(.75,.3,0,d)];
  assert.equal(tracker.frame(0,frame(0)),4);
  tracker.frame(.1,frame(.08).reverse());
  tracker.frame(.2,frame(0));
  assert.deepEqual(tracker.events.sort((a,b) => a.id-b.id).map(e => e.type),
    ['Vorhand','Rückhand','Rückhand','Vorhand']);
});

test('Laufen und Wiederauftauchen nach einer Pause erzeugen keinen Schlag', () => {
  const tracker = createTracker(.55,1,[]);
  tracker.frame(0,[pose(.25,.6)]);
  tracker.frame(.1,[pose(.33,.6)]);
  tracker.frame(.6,[pose(.33,.6,.1)]);
  assert.equal(tracker.events.length,0);
});

const {ballEvents, peaks} = require('../tools/videoanalyse/ball.js');

function flightFrames() {
  return [100,185,250,300,340,370,396].map((x,index) => ({
    time:1+index/25,
    index,
    balls:[{x,y:350-index*8,score:190}],
    shirts:[],
    motion:Array(40).fill(0)
  }));
}

test('Ballflug erzeugt nur einen Vorschlag, eine passende Tonspitze ergänzt die Gegenseite', () => {
  const frames = flightFrames();
  assert.equal(ballEvents(frames,[],346,[]).length,1);
  const hits = ballEvents(frames,[{time:1.13,power:4},{time:2.5,power:5}],346,[]);
  assert.deepEqual(hits.map(hit=>hit.id),[0,3]);
  assert.ok(Math.abs(hits[0].time-.99)<.001);
  assert.equal(hits[1].time,2.35);
});

test('Geräusche, stehende gelbe Objekte und einzelne Bilder lösen allein keinen Schlag aus', () => {
  const frames = flightFrames();
  frames.forEach(frame=>frame.balls[0].x=240);
  assert.deepEqual(ballEvents(frames,[{time:2,power:20}],346,[]),[]);
  assert.deepEqual(ballEvents(flightFrames().slice(0,2),[],346,[]),[]);
});

test('Tonspitzen bleiben bei geändertem Aufnahmepegel erhalten und Stille liefert keine', () => {
  const sound = Array(500).fill(.01);
  sound[200] = .15;
  sound[205] = .08;
  for (const factor of [1,.2]) {
    assert.deepEqual(peaks(sound.map(v=>v*factor)).map(s=>s.time),[1]);
  }
  assert.deepEqual(peaks(Array(500).fill(0)),[]);
});

const players = require('../tools/videoanalyse/players.js');

function athlete(x,shorts,shoes) {
  return {
    x,y:365,near:true,top:250,size:55,quality:2,
    shirt:[[18,18,18,3]],shorts:[shorts],shoes:[shoes],
    build:[1,.5,1.3,.3],wrists:[null,null]
  };
}

test('Gleiche schwarze Shirts, getauschte Positionen und verschiedene Hosen oder Schuhe', () => {
  const dark=[24,24,24,4],light=[220,220,220,4];
  for (const [shorts,shoes] of [[light,null],[dark,light]]) {
    const a=athlete(225,dark,dark), b=athlete(730,shorts,shoes);
    const frames=[
      {time:0,people:[a,b]},
      {time:1,people:[]},
      {time:3,people:[{...b,x:230},{...a,x:710}]}
    ];
    const hit={time:3,contactX:725,id:1,type:'Vorhand'};
    const hands=[true,false];
    const timeline=players.identify(frames,[hit],hands);
    assert.deepEqual(timeline[2].players.map(p=>p.id),[1,0]);
    const [assigned]=players.assign([hit],timeline,hands);
    assert.equal(assigned.id,0);
    assert.equal(assigned.type,'Rückhand');
  }
});

test('Bewegungsrichtung trennt gleich gekleidete Spieler beim Kreuzen', () => {
  const frames=[[320,640],[430,530],[510,450]].map(([x,y],i)=>({
    time:i*.2,people:[athlete(x,null,null),athlete(y,null,null)]
  }));
  const timeline=players.identify(frames,[],[]);
  assert.deepEqual(timeline[2].players.map(p=>p.id),[1,0]);
});

test('Ohne gemeinsames Referenzbild bleibt die ursprüngliche Zuordnung prüfbedürftig', () => {
  const event={time:1,contactX:245,id:0,type:'Unklar'};
  const timeline=players.identify([{time:1,people:[athlete(245,null,null)]}],[event],[]);
  assert.deepEqual(players.assign([event],timeline,[]),[{...event,review:true}]);
});

test('Bei ähnlicher Kleidung liefern Körperproportionen und Schlaghand weitere Hinweise', () => {
  const a=athlete(380,null,null), b=athlete(580,null,null);
  b.build=[1.35,.8,1.8,.5];
  const frames=[{time:0,people:[a,b]}, {time:2,people:[{...a,x:580},{...b,x:380}]}];
  assert.deepEqual(players.identify(frames,[],[])[1].players.map(p=>p.id),[1,0]);

  const wrists=[{x:0,y:0},{x:0,y:0}];
  const centre={...athlete(480,null,null),wrists:[{x:1,y:0},{x:0,y:0}]};
  const samples=[{time:0,people:[{...a,wrists},{...athlete(580,null,null),wrists}]},
    {time:.2,people:[centre]}];
  const hit={time:.2,contactX:490,id:0};
  assert.equal(players.identify(samples,[hit],[false,true])[1].players[0].id,1);
  assert.equal(players.identify(samples,[hit],[true,false])[1].players[0].id,0);
});

test('Ein einzelner Ausreißer nach einer Lücke wird durch benachbarte Beobachtungen korrigiert', () => {
  const left=athlete(380,[0,0,0,0],null);
  const right=athlete(580,[255,255,255,0],null);
  const frames=[
    {time:0,people:[left,right]},
    {time:3,people:[{...left,x:575}]},
    {time:4,people:[left,right]},
    {time:4.2,people:[left,right]}
  ];
  const timeline=players.identify(frames,[],[]);
  assert.equal(timeline[1].players[0].id,1);
  assert.equal(timeline[1].players[0].uncertain,true);
  assert.deepEqual(timeline[2].players.map(p=>p.id),[0,1]);
});

function marking(id,x,colour) {
  const observation=athlete(x,[colour,colour,colour,0],null);
  return {id,x,y:observation.y,size:observation.size,observation};
}

test('Manuelle Korrektur folgt dem Spieler und belässt schon richtige Bilder und das andere Team', () => {
  const frames=[0,1,2,3].map(time=>({time,players:[
    marking(time===3 ? 3 : 2,540-time*3,20),marking(0,200,30)
  ]}));
  const ids=()=>frames.map(f=>f.players[0].id);
  const edit=()=>players.correct(frames,frames[1],frames[1].players[0]);
  edit();
  assert.deepEqual(ids(),[2,3,3,3]);
  assert.ok(frames.every(f=>f.players[1].id===0));
  assert.equal(frames[2].players[0].inherited,true);
  edit();
  assert.deepEqual(ids(),[2,2,2,3]);
  players.correct(frames,frames[1],frames[1].players[0],false);
  assert.deepEqual(ids(),[2,3,2,3]);
});

test('Spätere manuelle Entscheidung bleibt auch nach Rücknahme einer früheren bestehen', () => {
  const frames=[0,1,2,3].map(time=>({time,players:[marking(0,200,10),marking(1,750,250)]}));
  const edit=i=>players.correct(frames,frames[i],frames[i].players[0]);
  const ids=()=>frames.map(f=>f.players.map(p=>p.id));
  edit(0);
  assert.deepEqual(ids(),[[1,0],[1,0],[1,0],[1,0]]);
  edit(2);
  assert.deepEqual(ids(),[[1,0],[1,0],[0,1],[0,1]]);
  edit(0);
  assert.deepEqual(ids(),[[0,1],[0,1],[0,1],[0,1]]);
  assert.ok(frames[2].players[0].manual);
  edit(0);
  assert.deepEqual(ids(),[[1,0],[1,0],[0,1],[0,1]]);
});

const analysis = require('../tools/videoanalyse/data.js');

test('Projekt behält alle neun Schlagarten und weist ungültige Daten oder andere Videos ab', () => {
  const types=['Aufschlag','Vorhand','Rückhand','Vorhandvolley','Rückhandvolley','Smash','Überkopf','Lob','Unklar'];
  assert.deepEqual(analysis.types,types);
  const doc={
    version:analysis.version,key:'test',duration:10,hands:[false,true,false,false],
    keep:0,method:'players',net:64,timeline:[],removed:[],
    events:types.map((type,time)=>({time,type,id:time%4,source:'manual'}))
  };
  assert.deepEqual(analysis.validate(JSON.parse(JSON.stringify(doc)),'test',10),doc);
  assert.throws(()=>analysis.validate(doc,'other',10));
  assert.throws(()=>analysis.validate({...doc,events:[{time:2,id:4,type:'Vorhand'}]},'test',10));
  assert.throws(()=>analysis.validate({...doc,events:[{time:2,id:0,type:'Bandeja'}]},'test',10));
});

test('Trainingsdaten halten Originalvorschlag, Korrektur und Prüfung getrennt', () => {
  const e=analysis.predicted({time:2,id:0,type:'Überkopf'},'players');
  const hands=[false,true,false,false];
  assert.equal(analysis.annotation(e,hands).verified,false);
  Object.assign(e,{time:2.1,id:1,type:'Smash',verified:true});
  const result=analysis.annotation(e,hands);
  assert.deepEqual(result.prediction,{player:'Nah links',time:2,type:'Überkopf',method:'players'});
  assert.equal(result.player,'Nah rechts');
  assert.equal(result.hand,'Links');
  assert.equal(result.type,'Smash');
  assert.ok(result.corrected && result.verified);
  assert.equal(analysis.annotation({id:0,type:'Lob',source:'csv',time:3},hands).prediction,null);
});

test('Keine erfundene Ballrichtung bei fehlenden oder stehenden Kandidaten', () => {
  const samples=[0,.04].map(time=>({time,balls:[{x:10,y:15,score:160}]}));
  assert.equal(analysis.ballPath([],0),null);
  assert.equal(analysis.ballPath(samples,0),null);
  samples[1].balls[0].x=30;
  assert.equal(analysis.ballPath(samples,0).vx,500);
});

test('Markierungen bewegen sich zwischen echten Beobachtungen und bleiben einer Aufnahme zugeordnet', () => {
  const frames=[
    {time:0,players:[{...marking(2,400,40),top:230}]},
    {time:.4,players:[]},
    {time:.8,players:[{...marking(2,416,40),top:234}]}
  ];
  const marker=players.visibleAt(frames,.4)[2];
  assert.equal(marker.x,408);
  assert.equal(marker.top,232);
  assert.equal(marker.frame,frames[0]);
  assert.equal(marker.player,frames[0].players[0]);
  assert.equal(players.visibleAt(frames,1.3)[2],null);
  assert.deepEqual(players.visibleAt([],1),[null,null,null,null]);
});

test('Bei einer wechselnden Zuordnung erscheint am selben Ort nur ein Name', () => {
  const frames=[
    {time:1,players:[{...marking(2,405,40),top:230}]},
    {time:1.4,players:[{...marking(3,410,40),top:233}]}
  ];
  const visible=players.visibleAt(frames,1.3);
  assert.equal(visible[2],null);
  assert.equal(visible[3].player,frames[1].players[0]);
});

const videoStats=require('../tools/videoanalyse/statistics.js');

test('Aufschlag und Pause trennen Folgen, einzelne Kontakte bleiben sichtbar',()=>{
  const events=[{time:0,id:0,type:'Aufschlag'},{time:1,id:2},{time:2,id:0,type:'Aufschlag'},
    {time:7,id:3},{time:8,id:0}];
  const result=videoStats.summarize(events.reverse(),[],{},5);
  assert.deepEqual(result.groups.map(g=>g.duration),[1,0,1]);
  assert.equal(result.returns,1);
  assert.equal(result.active,2);
  assert.equal(result.players[0].hits,3);
  assert.equal(result.players[0].open,1);
});

test('Heatmaps zeigen beide Hälften mit Blick zum Netz, auch bei einem Platztausch',()=>{
  const calibration={net:340,back:300,service:510,width:440};
  const project=(id,x)=>videoStats.project({id,size:40,observation:{joints:{
    leftAnkle:{x,y:id<2 ? 375 : 315}
  }}},calibration);
  assert.ok(project(0,420).x<.5 && project(1,540).x>.5);
  assert.ok(project(2,420).x>.5 && project(3,540).x<.5);
  assert.deepEqual(project(2,540),project(3,540));
  assert.deepEqual(project(3,420),project(2,420));
  assert.equal(project(2,420).depth,project(2,540).depth);
});

test('Überlappende Ausschnitte ergänzen ferne Spieler nur einmal und behalten die Bildkoordinaten',()=>{
  const image={width:960,height:540,data:new Uint8ClampedArray(960*540*4)};
  const video={videoWidth:1920};
  let left,top,width,height,calls=0;
  const view={drawImage(source,x,y,w,h){
    assert.equal(source,video);
    [left,top,width,height]=[x,y,w,h].map(n=>n/2);
  }};
  const canvas={height:540,ownerDocument:{createElement:()=>({getContext:()=>view})}};
  const model={detect(){
    calls++;
    // Both feet can be seen in two adjacent crops. A player with hidden
    // ankles must not produce a second location.
    const landmarks=[428,520].filter(x=>x>=left && x<left+width).map(x=>{
      const joints=Array.from({length:33},()=>({visibility:0}));
      for (const [i,y] of [[11,275],[12,275],[23,288],[24,288],[27,306],[28,306]]) {
        if (x===520 && i>=27) continue;
        joints[i]={x:(x-left)/width,y:(y-top)/height,visibility:1};
      }
      return joints;
    });
    return {landmarks};
  }};
  const found=players.recoverFar(model,video,canvas,.636,[],image);
  assert.equal(found.length,1);
  assert.deepEqual([found[0].x,found[0].y,found[0].near],[428,288,false]);
  const complete=[...found,{near:false,x:520,y:288,size:13}];
  const before=calls;
  assert.equal(players.recoverFar(model,video,canvas,.636,complete,image),complete);
  assert.equal(calls,before);
});

test('Ferne Schuhe am Netz werden bis zur blauen Bodenfläche vermessen',()=>{
  const image={width:32,height:32,data:new Uint8ClampedArray(32*32*4)};
  for (let i=2;i<image.data.length;i+=4) image.data[i]=230;
  const ankle={x:16,y:10};
  assert.equal(players.soleY(image,ankle,16),null);
  for(let y=10;y<16;y++) for(let x=14;x<18;x++) image.data[4*(y*32+x)+2]=50;
  assert.equal(players.soleY(image,ankle,16),16);
  const cal={net:342.36,back:305.1,service:515.16,width:441.6,tilt:-1.4};
  const at=y=>({id:3,size:16,x:530,y:295,observation:{joints:{leftAnkle:{x:530,y:318,soleY:y}}}});
  assert.ok(videoStats.project(at(324),cal).depth<1/3);
  assert.ok(videoStats.project(at(322),cal).depth>1/3);
  const frames=[0,.5,1].map(time=>({time,players:[at(324)]}));
  const {players:rows}=videoStats.summarize([{time:0,id:0},{time:1,id:3}],frames,cal);
  assert.equal(rows[3].zones[0],1);
  assert.equal(rows[3].frontMin,0);
  assert.equal(rows[3].frontMax,1);
});

test('Heatmap gewichtet Spielzeit, schließt Pausen und unsichere Beobachtungen aus',()=>{
  const calibration={net:340,back:300,service:510,width:440};
  const ankle=(id,y)=>({id,size:40,observation:{joints:{leftAnkle:{x:480,y:y-4.2,soleY:y}}}});
  const observed=[ankle(0,350),ankle(1,510),{...ankle(2,300),uncertain:true},ankle(3,300)];
  const frames=[0,.25,.3,.5,1,4,8].map(time=>({time,players:observed}));
  const events=[0,1,8,9].map(time=>({time,id:0}));
  const stats=videoStats.summarize(events,frames,calibration);
  assert.ok(Math.abs(stats.players[0].zones[0]-1.28)<1e-9);
  assert.ok(Math.abs(stats.players[1].zones[2]-1.28)<1e-9);
  assert.equal(stats.players[2].seen,0);
  assert.ok(Math.abs(stats.players[3].zones[2]-1.28)<1e-9);
  assert.ok(Math.abs(stats.teams[0].split-1.28)<1e-9);
  assert.equal(stats.teams[1].joint,0);
  assert.equal(videoStats.project(ankle(0,300),calibration),null);
  assert.equal(videoStats.project({id:0},calibration),null);
});

test('Clip-Übernahme wechselt die lokalen Plätze genau einmal und ersetzt nur das Zeitfenster',()=>{
  const hit={id:0,time:1.046,verified:true,prediction:{id:1,time:1}};
  const clip={key:'clip',duration:10,swaps:[true,false],events:[hit,{id:2,time:2}],removed:[]};
  const target={key:'full',duration:80,events:[{time:36},{time:40},{time:48}],removed:[]};
  const plan=analysis.transfer(target,clip,37.955);
  assert.equal(plan.replaced,1);
  assert.deepEqual(plan.events.map(e=>e.id),[undefined,1,2,undefined]);
  assert.equal(plan.events[1].prediction.id,0);
  assert.equal(plan.events[1].verified,true);
  assert.ok(Math.abs(plan.events[1].time-39.001)<.00001);
  assert.equal(hit.id,0);
  assert.deepEqual(analysis.transfer({...target,events:plan.events},clip,37.955).events,plan.events);
  assert.throws(()=>analysis.transfer(target,clip,75));
});

test('Ein ferner Aufschlag benötigt Ton und einen passenden ankommenden Ballflug',()=>{
  const frames=[460,485,500,520,540,570].map((x,i)=>({time:i*.1,index:i,balls:[{x,y:290+i*21,score:180}]}))
    .concat(flightFrames().map(f=>({...f,index:f.index+6})));
  assert.equal(ballEvents(frames,[],346,[]).length,1);
  const hits=ballEvents(frames,[{time:.01,power:4}],346,[]);
  assert.equal(hits[0].type,'Aufschlag');
  assert.equal(hits[0].id,2);
  assert.equal(hits.length,2);
});

test('Plausibilitätshinweise lassen die geprüften Zuordnungen unberührt',()=>{
  const hits=[{time:0,id:0},{time:1,id:0,type:'Aufschlag'},{time:6,id:3},
    {time:7,id:0},{time:8,id:0},{time:9,id:1}].map(hit=>({...hit,verified:true}));
  const saved=structuredClone(hits);
  const hints=videoStats.checkSequence(videoStats.rallies(hits));
  assert.deepEqual(hints.map(h=>h.hit.time),[1,8,9]);
  assert.deepEqual(hits,saved);
});

test('Die Übersicht fasst Details zusammen, alte Schlaglisten bleiben verlustfrei',()=>{
  assert.deepEqual(analysis.categories,['Aufschlag','Vorhand','Rückhand','Unklar']);
  assert.deepEqual(analysis.types.map(analysis.category),
    ['Aufschlag','Vorhand','Rückhand','Vorhand','Rückhand','Unklar','Unklar','Unklar','Unklar']);
  const hits=analysis.types.map((type,time)=>({id:0,time,type,source:'csv'}));
  const csv=analysis.toCSV(hits);
  assert.equal(csv.split('\n')[0],'Sekunden;Position;Schlag');
  assert.deepEqual(analysis.fromCSV(csv,20),hits);
});

function serve(time,serveStatus,id=0) {
  return {time,id,type:'Aufschlag',verified:true,...(serveStatus ? {serveStatus} : {})};
}

test('Beide Aufschlagversuche zählen persönlich, nur der zweite zählt im Ballwechsel',()=>{
  for (const [first,second] of [['fault',undefined],[undefined,'second'],['fault','second']]) {
    const hits=[serve(1,first),serve(12,second),{time:13,id:2,type:'Rückhand'}];
    const frames=[1,4,8,11,12,12.5,13].map(time=>({time,players:[
      {id:0,size:30,observation:{joints:{leftAnkle:{x:470,y:380}}}}
    ]}));
    const stats=videoStats.summarize(hits,frames,{net:340,back:300,service:510,width:440});
    assert.equal(stats.groups.length,1);
    assert.deepEqual(stats.groups[0].faults,[hits[0]]);
    assert.deepEqual(stats.groups[0].hits,hits.slice(1));
    assert.equal(stats.groups[0].start,12);
    assert.equal(stats.active,1);
    assert.equal(stats.returns,1);
    assert.equal(stats.players[0].seen,1);
    assert.equal(stats.players[0].hits,2);
    assert.equal(stats.players[0].serves,2);
    assert.equal(stats.players[0].firstFaults,1);
    assert.equal(stats.players[0].secondServes,1);
    assert.deepEqual(videoStats.checkSequence(stats.groups),[]);
  }
});

test('Doppelfehler und fehlender erster Versuch erzeugen keine zusätzlichen Kontakte',()=>{
  const stats=videoStats.summarize([serve(1,'fault'),serve(2,'doubleFault'),serve(3)],[],{});
  assert.equal(stats.groups.length,2);
  assert.equal(stats.groups[0].hits.length,0);
  assert.equal(stats.players[0].hits,3);
  assert.equal(stats.players[0].doubleFaults,1);
  assert.equal(stats.active,0);
  const clip=videoStats.summarize([serve(0,'second'),{time:1,id:2}],[],{});
  assert.equal(clip.players[0].firstFaults,0);
  assert.equal(clip.players[0].hits,1);
  assert.equal(clip.returns,1);
});

test('Kein automatischer Fehler bei zwei offenen Aufschlägen, Spielerwechsel oder ausgefiltertem Return',()=>{
  const pending=videoStats.rallies([serve(1),serve(9)]);
  assert.equal(pending.length,2);
  assert.match(videoStats.checkSequence(pending)[0].reason,/zweiter Aufschlag/);
  assert.equal(videoStats.rallies([serve(1,'fault'),serve(7,undefined,1)]).length,2);
  assert.equal(videoStats.rallies([serve(1),{id:2,time:2},serve(8,'second')],5,true).length,2);
  assert.equal(videoStats.rallies([serve(1,'fault'),{time:2,id:2}]).length,2);
});

test('Aufschlagvarianten überstehen CSV, Projekt und Trainingsdaten',()=>{
  const hits=[serve(1,'fault'),serve(2,'second'),serve(3,'doubleFault'),{id:2,type:'Vorhand',time:4}];
  const csv=analysis.toCSV(hits);
  assert.deepEqual(analysis.fromCSV(csv,10),hits.map(({verified,...e})=>({...e,source:'csv'})));
  assert.throws(()=>analysis.fromCSV(csv.replace('Vorhand;','Vorhand;Doppelfehler'),10));
  const doc={version:analysis.version,key:'test',duration:10,hands:[false,false,false,false],
    keep:0,method:'players',net:64,timeline:[],removed:[],events:hits};
  assert.equal(analysis.validate(doc,'test',10),doc);
  assert.equal(analysis.annotation(hits[1],doc.hands).serveStatus,'second');
  assert.throws(()=>analysis.validate({...doc,events:[serve(1,'other')]},'test',10));
});

const {reviewedRuns,evaluateContacts}=require('../tools/videoanalyse/benchmark.js');

test('Zeitvergleich ignoriert ungeprüfte Lücken, bevorzugt vollständige Zuordnungen und zählt jedes Ereignis einmal',()=>{
  const ref=[1,1.3,1.7,10].map(time=>({time,id:0,type:'Vorhand',verified:time!==1.7}));
  const runs=reviewedRuns(ref,12);
  assert.equal(runs.length,2);
  assert.equal(runs[0].to,1.5);
  const pred=[.82,1.11,1.7,5,9.95,10.03].map(time=>({time,id:1,type:'Rückhand'}));
  const result=evaluateContacts(runs,pred);
  assert.equal(result.count,3);
  assert.equal(result.matched,3);
  assert.equal(result.extra,1);
  assert.equal(result.correctPlayer,0);
  assert.equal(result.correctType,0);
  assert.deepEqual(result.matches.filter(m=>m.expected).map(m=>m.found.time),[.82,1.11,10.03]);
  assert.equal(evaluateContacts(runs,pred,.1).matched,1);
});

test('Exakte Toleranzgrenze, einzelne Treffer und ungeklärte Schlagseiten im Vergleich',()=>{
  const expected=[{time:3,id:0,type:'Unklar',verified:true},{time:3.3,id:1,type:'Vorhand',verified:true}];
  const runs=reviewedRuns(expected,5);
  const result=evaluateContacts(runs,[{time:3.1,id:0,type:'Rückhand'},{time:3.5,id:1,type:'Vorhandvolley'}]);
  assert.equal(result.matched,2);
  assert.equal(result.known,1);
  assert.equal(result.complete,1);
  assert.equal(result.f1,1);
  assert.equal(evaluateContacts(runs,[{time:3.15,id:0,type:'Vorhand'}]).missed,1);
  assert.equal(evaluateContacts(runs,[]).median,null);
  assert.equal(evaluateContacts([],[]).f1,0);
});

test('Steiler Lob mit Ton zählt auch bei wenig seitlicher Bewegung, Nebengeräusch ohne Flug nicht',()=>{
  const frames=Array.from({length:10},(_,i)=>({index:i,time:1+i/30,shirts:[],motion:Array(40).fill(0),
    balls:[{x:530-i*3,y:383-i*19,score:190}]}));
  const shots=ballEvents(frames,[{time:1.14,power:4}],346,[]);
  assert.equal(shots.length,1);
  assert.equal(shots[0].id,1);
  assert.ok(Math.abs(shots[0].time-1)<.01);
  assert.equal(ballEvents(frames.map(f=>({...f,balls:[]})),[{time:1.14,power:4}],346,[]).length,0);
});

test('Durchgehender diagonaler Flug kann verdeckten Aufschlag ohne Ton belegen',()=>{
  const serveFrames=Array.from({length:14},(_,index)=>({index,time:index*.04,
    balls:[{x:463+index*10,y:280+index*9,score:180}]}));
  const incoming=serveFrames.concat(flightFrames().map(f=>({...f,index:f.index+serveFrames.length})));
  const hits=ballEvents(incoming,[],346,[]);
  assert.equal(hits[0].type,'Aufschlag');
  assert.equal(hits[0].id,2);
  assert.equal(hits.length,2);
});

test('Spielerzuordnung nutzt die führende Hand vor dem Kontakt und bewahrt Aufschläge',()=>{
  const frames=[-.16,0,.2].map(dt=>({time:1+dt,players:[{id:0,x:240,size:50,observation:{joints:{
    rightShoulder:{x:255,y:240},rightWrist:{x:dt>0?195:305,y:255}
  }}}]}));
  const hits=['Rückhand','Aufschlag'].map(type=>({type,id:0,time:1,contactX:275}));
  assert.deepEqual(players.assign(hits,frames,[]).map(h=>h.type),['Vorhand','Aufschlag']);
});

test('Zwischenkontakte bei ausdrücklich markiertem zweiten Versuch bleiben erhalten und lösen eine Prüfung aus',()=>{
  const first=serve(1,'fault'),second=serve(12,'second');
  const hits=[first,{time:2,id:3,type:'Vorhand'},second];
  const groups=videoStats.rallies(hits);
  const hints=videoStats.checkSequence(groups);
  assert.equal(groups.length,3);
  assert.equal(hints.length,1);
  assert.equal(hints[0].hit,first);
  assert.deepEqual(videoStats.checkSequence(videoStats.rallies([first,second])),[]);
});
