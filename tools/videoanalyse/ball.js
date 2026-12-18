function scanFrame(p,prev,w,h,net) {
  const balls=[], motion=[];
  // Broad bright patches on the near side help locate a visible torso.
  const shirts=Array(60).fill(0);
  for(let y=Math.max(0,Math.round(h*net)-65);y<Math.min(h,h*net+70);y+=3){
    for(let x=0;x<w;x+=3){
      const i=(y*w+x)*4;
      if(p[i]>170 && p[i+1]>150)shirts[Math.floor(x/16)]++;
    }
  }
  const top=Math.max(0,Math.round(h*net-w*.1));
  for(let y=0;y<h;y++){
    for(let x=0,i=y*w*4;x<w;x++,i+=4){
      const g=p[i+1],b=p[i+2],r=p[i];
      if(g<110 || g-b<28 || g-r<0)continue;
      const diff=g-b-(prev[i+1]-prev[i+2]);
      if(diff<28)continue;
      const score=(g-b+2*(g-r))*.5+g*.35 - Math.max(0,prev[i+1]-prev[i+2])*.7 - Math.max(0,prev[i+1]-g)*.3;
      if(score<88)continue;
      const same=balls.find(a=>Math.abs(a.x-x)<18 && Math.abs(a.y-y)<18);
      if(!same)balls.push({x,y,score});
      else if(same.score<score)Object.assign(same,{x,y,score});
    }
  }
  for(let x=320;x<640;x+=8){
    let value=0;
    for(let y=top;y<Math.min(h,top+65);y++){
      for(let i=(y*w+x)*4;i<(y*w+x+8)*4;i+=4){
        const d=Math.abs(p[i+1]-prev[i+1]);
        if(d>22)value+=Math.min(d,80);
      }
    }
    motion.push(Math.round(value/100));
  }
  return {shirts,balls:balls.sort((a,b)=>b.score-a.score).slice(0,8),motion};
}

// A flight towards the other team typically enters the wide-angle image fast
// and slows down towards the centre. Allow a short gap due to occlusion.
function flights(frames, floor) {
  const flights=[];
  for(const a of frames) {
    for(const ball of a.balls) {
      if(ball.score<125)continue;
      const dir=Math.sign(480-ball.x);
      let speed=0,end=ball,last=a.time,count=1;
      for(let j=a.index+1;j<frames.length;j++){
        const f=frames[j];
        const dt=f.time-last;
        if(f.time-a.time>.24 || dt>.1)break;
        const next=f.balls.find(b=>{
          const dx=dir*(b.x-end.x);
          const limit=count===1 ? 4200 : Math.min(4200,speed*1.6+120);
          return b.score>125 && dx>Math.max(145,speed*.3)*dt && dx<limit*dt && Math.abs(b.y-end.y)<dx*1.35+6;
        });
        if(!next)continue;
        speed=Math.abs(next.x-end.x)/dt;
        last=f.time;
        end=next;
        count++;
      }
      const dx=(end.x-ball.x)*dir;
      if(count<4 || dx<95 || Math.abs(end.x-480)>Math.abs(ball.x-480)-70 || end.y>ball.y+45 || end.y>floor+18)continue;
      if(!flights.length || a.time-flights.at(-1).time>1.05)flights.push({time:a.time,...ball,end,count,shirts:a.shirts});
    }
  }
  return flights;
}

// Compare high-frequency energy over 5 ms to the preceding 55 ms.
// Normalise by the clip level to reduce sensitivity to microphone gain.
function peaks(hf){
  const base=hf.reduce((s,n)=>s+n,0)/hf.length;
  const values=hf.map((v,i)=>{
    if(i<14 || !base)return 0;
    let sum=0;
    for(let j=i-13;j<=i-3;j++)sum+=hf[j];
    return v**1.5/(sum/11+base*.2)**.8/base**.7;
  });
  const result=[];
  for(let i=0;i<values.length;i++){
    const power=values[i];
    if(power>1.8 && power===Math.max(...values.slice(Math.max(0,i-65),i+66)))result.push({time:i/200,power});
  }
  return result;
}

// Decode once per file. Retain only the 5 ms envelope and detected impacts.
const audioCache = new WeakMap();
function clipAudio(file) {
  if (!audioCache.has(file)) audioCache.set(file, decodeClipAudio(file));
  return audioCache.get(file);
}
async function impactSounds(file) {
  return (await clipAudio(file)).impacts;
}
async function decodeClipAudio(file) {
  const context=new OfflineAudioContext(1,1,24000);
  const audio=await context.decodeAudioData(await file.arrayBuffer());
  const a=audio.getChannelData(0),b=audio.getChannelData(audio.numberOfChannels-1);
  const hf=[];
  const levels=new Float32Array(Math.ceil(a.length/120));
  let max=0;
  for(let i=0;i+120<a.length;i+=120){
    let s=0,level=0;
    for(let j=i+1;j<i+120;j++){
      s+=((a[j]+b[j]-a[j-1]-b[j-1])/2)**2;
      level=Math.max(level,Math.abs(a[j]),Math.abs(b[j]));
    }
    levels[i/120]=level;
    max=Math.max(max,level);
    hf.push(Math.sqrt(s/119));
  }
  return {impacts:peaks(hf),levels,max};
}

// Estimate where the ball met a player using nearby colour samples and the
// horizontal distribution of movement behind the net. Coordinates use 960px width.
function returnShot(frames,time,flight,floor,leftHanded) {
  const movement=Array(40).fill(0);
  const samples=[];
  for(const frame of frames){
    if(Math.abs(time-frame.time)>.18)continue;
    frame.motion.forEach((v,i)=>movement[i]+=v);
    for(const ball of frame.balls){
      if(ball.x<310 || ball.x>650 || ball.y>floor-30 || ball.y<floor-158)continue;
      samples.push(ball);
    }
  }
  const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
  const x=median(samples.map(b=>b.x)) ?? flight.end.x+(flight.end.x-flight.x)*.45;
  const y=median(samples.map(b=>b.y));
  const id=x<480 ? 2 : 3;
  let weighted=0,total=0;
  movement.forEach((v,i)=>{
    const centre=324+8*i;
    if(Math.abs(centre-x)>46)return;
    weighted+=centre*v;
    total+=v;
  });
  const side=(weighted/total-x)*(leftHanded[id] ? -1 : 1);
  const type=y<floor-92 || samples.filter(b=>b.y<floor-104).length>=2 ? 'Überkopf' : !total || !samples.length || Math.abs(side)<5
    ? 'Unklar' : side>0 ? 'Vorhand' : 'Rückhand';
  return {time,id,type,contactX:x};
}

function ballEvents(frames,sounds,floor,leftHanded) {
  const events=[];
  const outgoing=flights(frames,floor);
  for(const [i,flight] of outgoing.entries()){
    const id=flight.x<480 ? 0 : 1;
    const time=flight.time;
    const near=sounds.find(s=>Math.abs(s.time-time-.1)<.27);
    const contact=near ? Math.max(0,near.time-.14) : time;
    const type=nearType(flight,floor,leftHanded[id]);
    events.push({time:contact,id,type,contactX:flight.x});
    const next=outgoing[i+1]?.time ?? Infinity;
    const sound=sounds.filter(s=>s.time>time+.65 && s.time<Math.min(time+1.98,next-.24))
      .sort((a,b)=>b.power-a.power)[0];
    if(!sound)continue;
    const reply=returnShot(frames,sound.time-.15,flight,floor,leftHanded);
    events.push(reply);
    const overhead=descendingLob(frames,sounds,reply.time,Math.min(next-.45,reply.time+2.3),floor);
    if(overhead)events.push(overhead);
  }
  return events;
}

function nearType(flight,floor,left) {
  if(flight.y<floor-90)return 'Überkopf';
  let centre, best=60;
  flight.shirts?.forEach((value,i)=>{
    const x=i*16+8;
    if(Math.abs(x-flight.x)>230 || value<=best)return;
    best=value;
    centre=x;
  });
  if(centre===undefined || Math.abs(centre-flight.x)<28)return 'Unklar';
  return (flight.x-centre)*(left ? -1 : 1)>0 ? 'Vorhand' : 'Rückhand';
}

// A steeply descending lob may have no horizontal outbound track.
function descendingLob(frames,sounds,start,end,floor){
  for(const sound of sounds){
    const time=sound.time-.14;
    if(time<start+.55 || time>end || sound.power<4)continue;
    const points=[];
    for(const frame of frames){
      if(frame.time<time-.32 || frame.time>time+.04)continue;
      for(const b of frame.balls){
        if(b.score<90 || b.y>floor-85)continue;
        if(points.some(p=>Math.abs(p.x-b.x)<32 && b.y-p.y>32 && frame.time-p.time>.1)){
          return {time,contactX:b.x,id:b.x<480 ? 0 : 1,type:'Überkopf'};
        }
        points.push({...b,time:frame.time});
      }
    }
  }
}

if(typeof module!=='undefined')module.exports={ballEvents,peaks,flights};

async function capture(video,net,stop,progress){
  const canvas=document.createElement('canvas');
  canvas.width=960;
  canvas.height=Math.round(960*video.videoHeight/video.videoWidth);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const frames=[];
  const muted=video.muted, rate=video.playbackRate;
  let prev,callback,watch;
  try {
    video.muted=true;
    video.playbackRate=1;
    await new Promise((resolve,reject)=>{
      function frame(_,meta) {
        try {
          const time=meta.mediaTime;
          if(stop() || video.ended)return resolve();
          if(!frames.length || time-frames.at(-1).time>.031){
            ctx.drawImage(video,0,0,canvas.width,canvas.height);
            const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
            frames.push({time,index:frames.length,...scanFrame(data,prev||data,canvas.width,canvas.height,net)});
            prev=data;
            progress(time);
          }
          callback=video.requestVideoFrameCallback(frame);
        } catch(error){reject(error)}
      }
      callback=video.requestVideoFrameCallback(frame);
      watch=setInterval(()=>{
        if(stop() || video.ended)resolve();
        else if(video.error || video.paused)reject(new Error('Wiedergabe unterbrochen'));
      },250);
      video.play().catch(reject);
    });
  } finally {
    clearInterval(watch);
    video.cancelVideoFrameCallback(callback);
    video.pause();
    video.muted=muted;
    video.playbackRate=rate;
  }
  return frames;
}
