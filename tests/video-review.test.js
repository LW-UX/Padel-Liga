const test=require('node:test');
const assert=require('node:assert/strict');
const {learn,results,plan}=require('../tools/videoanalyse/review.cjs');
const {build,validateReturn}=require('../tools/videoanalyse/workflow.cjs');
const info={key:'clip',duration:30,height:540};
const signals={key:'clip',net:64};
const source=[{id:0,time:1,type:'Aufschlag'},{id:2,time:2},{id:1,time:3}];
const draft=()=>build(info,signals,{key:info.key,events:source});

test('Offene Schlagseite allein löst keine Prüfung aus. Lücken und Spielerwidersprüche bleiben sichtbar',()=>{
  const ai=draft();
  assert.deepEqual(plan(ai,source),[]);
  assert.equal(ai.events[1].type,'Unklar');
  ai.scenes=[{time:3.3,reason:'Fehlt ein Return?'},{time:19,reason:'Ball hinter Glas'}];
  const scenes=plan(ai,[source[0],{...source[1],id:3},{time:9,id:3}]);
  assert.equal(scenes.length,2);
  assert.equal(scenes[0].reasons.length,2);
  assert.ok(scenes[0].from<2&&scenes[0].to>3.3);
  assert.equal(scenes[1].first,19);
  assert.equal(ai.events.length,3);
  assert.ok(ai.events.every(e=>!e.verified));
});

test('Selektive Prüfung lernt nur aus bestätigten, korrigierten und entfernten Originalen',()=>{
  const ai=draft(),truth=draft();
  truth.inspection={};
  truth.events[0].verified=true;
  truth.removed.push(truth.events.pop().prediction);
  const samples=[{ai,truth},{ai,truth}];
  const stats=learn(samples,'anderer Clip');
  assert.equal(stats.total,2);
  assert.equal(stats.errors,1);
  assert.equal(learn(samples,'clip').total,0);
  truth.events[1].id=3;
  truth.events[1].verified=true;
  assert.equal(learn(samples).errors,2);
});

test('Keine Rückgabe aus fremdem Video, anderem Lauf oder mit unvollständiger Prüfung',()=>{
  const doc=draft(),check={run:'abc',scenes:[{id:1,first:1,last:3}]};
  doc.inspection=structuredClone(check);
  const validate=()=>validateReturn(doc,draft(),check);
  assert.throws(validate);
  doc.inspection.scenes[0].done=true;
  assert.doesNotThrow(validate);
  doc.inspection.run='alt';
  assert.throws(validate);
  doc.inspection.run=check.run;
  doc.key='anderes Video';
  assert.throws(validate);
  assert.throws(()=>build(info,signals,{key:'anderes Video',events:source}));
});

test('Statistik umfasst die Schätzungen und zeigt fehlende Positionsdaten ohne persönliche Details',()=>{
  const doc=draft();
  doc.events[0].verified=true;
  doc.aliases[0]='Privater Name';
  const s=results(doc,540);
  assert.equal(s.manuallyChecked,1);
  assert.equal(s.contacts,3);
  assert.equal(s.rallies,1);
  assert.equal(s.averageSeconds,2);
  assert.equal(s.players[0].teamShare,.5);
  assert.equal(s.players[2].heatmapSeconds,null);
  assert.equal(s.players[0].coverage,0);
  assert.ok(!JSON.stringify(s).includes('Privater Name'));
});
