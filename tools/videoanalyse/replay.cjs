// Repeat the detector on frozen scanFrame, peaks and MediaPipe output.
// Usage: node replay.cjs observations.json.gz reference.json result.json
// Only raw observations enter the detector, never corrected IDs or contacts.
const fs=require('node:fs');
const {gunzipSync}=require('node:zlib');
const data=require('./data.js');
const {ballEvents}=require('./ball.js');
const tracking=require('./players.js');
const {reviewedRuns,evaluateContacts}=require('./benchmark.js');

function replay({frames,observations,sounds,height,net,hands}) {
  const events=ballEvents(frames,sounds,height*net/100,hands);
  const timeline=tracking.identify(observations,events,hands);
  return tracking.assign(events,timeline,hands).map(hit=>data.predicted(hit,'players'));
}

if(require.main===module){
  const [input,reference,output]=process.argv.slice(2);
  const sample=JSON.parse(gunzipSync(fs.readFileSync(input)).toString());
  if(sample.version!=='padel-observations-1')throw Error('Unbekanntes Format für die Beobachtungen');
  const events=replay(sample);
  const {key,duration,net,hands}=sample;
  const truth=data.validate(JSON.parse(fs.readFileSync(reference,'utf8')),key,duration);
  const runs=reviewedRuns(truth.events,duration);
  if(!runs.length)throw Error('Keine geprüften Schläge in der Referenz');
  const doc={version:data.version,key,duration,net,hands,method:'players',
    video:truth.video,aliases:truth.aliases,swaps:truth.swaps,position:0,keep:0,
    events,removed:[],timeline:[]};
  data.validate(doc,key,duration);
  const {matches,...scores}=evaluateContacts(runs,events);
  fs.writeFileSync(output,JSON.stringify(doc),{flag:'wx'});
  console.log(JSON.stringify(scores,null,2));
}
module.exports={replay};
