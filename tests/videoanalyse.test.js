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
