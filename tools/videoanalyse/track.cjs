// Run the same tracking code as "Nur Spieler erkennen" in an isolated profile.
// Serve the existing MediaPipe dependencies from the local cache only.
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {archive,write}=require('./prepare.cjs');
const {assign}=require('./players.js');
async function track(dir){
  const runtime=path.join(archive,'.runtime');
  const {chromium}=require(require.resolve('playwright-core',{paths:[runtime,__dirname]}));
  const signals=require(path.join(dir,'Signale.json'));
  const info=require(path.join(dir,'Aufnahme.json'));
  const ai=require(path.join(dir,'KI.json'));
  if(ai.key!==info.key||signals.key!==info.key)throw Error('Aufnahme stimmt nicht überein');
  const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--disable-background-networking']});
  try{
    const p=await browser.newPage({offline:true});
    const files=['vision_bundle.mjs','wasm/vision_wasm_internal.js','wasm/vision_wasm_internal.wasm'];
    await p.route(/^https?:/,route=>{
      const url=route.request().url();
      const f=files.find(n=>url.endsWith('/'+n))|| (url.endsWith('/pose_landmarker_lite.task')?'pose.task':null);
      return f?route.fulfill({path:path.join(runtime,f),headers:{'Access-Control-Allow-Origin':'*'},
        contentType:f.endsWith('wasm')?'application/wasm':f.endsWith('js')?'application/javascript':'application/octet-stream'}):route.abort();
    });
    await p.goto(pathToFileURL(path.join(__dirname,'index.html')).href);
    await p.setInputFiles('#file',path.join(dir,'Video.mp4'));
    await p.waitForSelector('#workspace:visible');
    const timeline=await p.evaluate(async ({ai,key,netHeight})=>{
      if(projectKey!==key)throw Error('Videodatei geändert');
      net.value=netHeight;
      setOptions(ai);
      const model=await loadModel(true);
      try{return await scanPlayers(model,ai.events,ai.hands||[false,false,false,false],0,true)}
      finally{model.close()}
    },{ai,key:info.key,netHeight:signals.net});
    const events=assign(signals.events,timeline,ai.hands||[false,false,false,false]);
    write(path.join(dir,'Positionen.json'),{key:info.key,events,timeline});
    console.log(timeline.length+' Zeitpunkte, davon '+timeline.filter(f=>f.players.length).length+' mit Spielern');
  } finally {await browser.close()}
}
module.exports=track;
