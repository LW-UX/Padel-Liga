// Use the decoded video image at the annotation time. A rounded frame
// number from an assumed frame rate would be unreliable for phone videos.
async function trainingSample(event,canvas,getModel,observations) {
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const w=canvas.width,h=canvas.height;
  const motion=[],ballSamples=[];
  let image,previous,displayTime=null;
  for (const delta of [-.16,-.08,-.04,0,.04,.08,.16]) {
    if (stopped) return;
    const time=event.time+delta;
    if (delta && (time<0 || time>=video.duration)) continue;
    await seekFrame(Math.min(time,Math.max(0,video.duration-.001)));
    ctx.drawImage(video,0,0,w,h);
    if (delta===0) {
      image=canvas.toDataURL('image/jpeg',.92);
      if (typeof VideoFrame!=='undefined') {
        try {
          const frame=new VideoFrame(video);
          displayTime=frame.timestamp/1e6;
          frame.close();
        } catch { /* Optional decoded timestamp is unavailable on some browsers. */ }
      }
    }
    const pixels=ctx.getImageData(0,0,w,h).data;
    if (previous) ballSamples.push({time,balls:scanFrame(pixels,previous,w,h,net.value/100).balls});
    previous=pixels;
    if (delta!==0 && Math.abs(delta)!==.16) continue;
    const tracked=timeline.find(f=>Math.abs(f.time-time)<.001);
    let players=tracked?.players;
    if (!players?.length) {
      const model=await getModel();
      const poses=model ? playerTracking.detect(model,video,canvas,net.value/100) : [];
      observations.push({time,people:poses});
      // Keep ambiguous poses unassigned instead of treating a court side as a player ID.
      const adjacent=timeline.filter(f=>Math.abs(f.time-time)<.28)
        .sort((a,b)=>Math.abs(a.time-time)-Math.abs(b.time-time))[0];
      const used=new Set();
      players=poses.map(o=>{
        const matches=adjacent?.players.filter(p=>(p.id<2)===o.near && !used.has(p.id)
          && Math.hypot(p.x-o.x,p.y-o.y)<o.size*1.5) || [];
        const id=matches.length===1 ? matches[0].id : null;
        if (id!==null) used.add(id);
        return {id,x:o.x,y:o.y,observation:o,uncertain:true};
      });
    }
    motion.push({time,players:players.map(p=>({
      player:names[p.id]??null,half:p.observation.near?'near':'far',
      hip:{x:p.x,y:p.y},joints:p.observation.joints??null,
      manual:!!p.manual,inherited:!!p.inherited,uncertain:!!p.uncertain
    }))});
  }
  return {...analysisData.annotation(event,hands.map(h=>h.checked)),
    image,displayTime,motion,ballEstimate:analysisData.ballPath(ballSamples,event.time,event.contactX),ballSamples};
}

$('#training').onclick=async()=>{
  const canvas=document.createElement('canvas');
  canvas.width=960;
  canvas.height=Math.round(960*video.videoHeight/video.videoWidth);
  const position=video.currentTime;
  const controls=[file,...document.querySelectorAll('#workspace input,#workspace select,#workspace button')].filter(c=>!c.disabled);
  controls.forEach(c=>c.disabled=true);
  stopped=false;
  $('#stop').disabled=false;
  video.pause();
  video.controls=false;
  showPlayers();
  const observations=[];
  let model;
  const getModel=async()=>{
    if (model===undefined) model=await loadModel(true).catch(()=>null);
    return model;
  };
  const training={version:'padel-training-1',
    lineup:names.map((local,i)=>({local,player:playerName(i),position:positionName(i)})),key:projectKey,video:file.files[0].name,duration:video.duration,
    width:canvas.width,height:canvas.height,types:analysisData.types,serveLabels,
    units:'Seconds from video start, pixels from top left, +x right, +y down. Estimated ball velocity in pixels per second.',
    hands:Object.fromEntries(names.map((name,i)=>[name,hands[i].checked?'Links':'Rechts'])),
    corrections:timeline.flatMap(f=>f.players.filter(p=>p.manual || p.inherited).map(p=>({
      time:f.time,original:names[p.originalId],player:names[p.id],manual:p.manual,forward:p.correction?.forward
    }))),
    rejected:removed.map(e=>({time:e.time,type:e.type,player:names[e.id],method:e.method})),
    shots:[]};
  try {
    $('progress').value=0;
    for (const event of events) {
      statusText.textContent='Trainingsdaten · Schlag '+(training.shots.length+1)+' von '+events.length;
      const sample=await trainingSample(event,canvas,getModel,observations);
      if (stopped) {statusText.textContent='Export gestoppt.';return;}
      training.shots.push(sample);
      $('progress').value=training.shots.length/events.length;
    }
    // A standalone CSV has no prior tracking pass. Estimate identities over
    // all sampled poses, keeping the manual shot labels independent.
    if (!timeline.length && observations.length) {
      observations.sort((a,b)=>a.time-b.time);
      const estimated=playerTracking.identify(observations,events,hands.map(h=>h.checked));
      if (estimated.some(f=>f.players.length)) {
        timeline=estimated;
        $('#showPlayers').checked=true;
      }
      const byTime=new Map(estimated.map(f=>[f.time,f.players]));
      for (const shot of training.shots) {
        for (const frame of shot.motion) {
          const estimates=byTime.get(frame.time) || [];
          for (const pose of frame.players) {
            const match=estimates.find(p=>p.x===pose.hip.x && p.y===pose.hip.y);
            if (match) pose.player=names[match.id];
          }
        }
      }
    }
    downloadJSON('padel-training',training);
    statusText.textContent='Trainingsdatei erstellt · '+training.shots.length+' Schläge. '+
      (model===null ? 'Körpererkennung konnte nicht geladen werden. ' : '')+
      'Nicht erkannte Körper- oder Balldaten fehlen im jeweiligen Eintrag.';
  } catch (error) {
    console.error(error);
    statusText.textContent='Export fehlgeschlagen. Der Bearbeitungsstand bleibt erhalten.';
  } finally {
    model?.close();
    video.currentTime=position;
    video.controls=true;
    controls.forEach(c=>c.disabled=false);
    $('#stop').disabled=true;
    if (observations.length && timeline.length) {
      updateAnchors();
      saveProject();
    }
    showPlayers();
  }
};
