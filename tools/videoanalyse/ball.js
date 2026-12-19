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

// A possible far serve needs a sound, a low departure behind the net
// and a diagonal flight into the receiving half before the first near hit.
function incomingServe(frames,sounds,contact,floor) {
  for (const sound of sounds) {
    if (contact-sound.time<.75 || contact-sound.time>1.85) continue;
    const window=frames.filter(f=>f.time>=sound.time-.12 && f.time<contact);
    for (const frame of window) {
      if (frame.time>sound.time+.1) break;
      for (const b of frame.balls) {
        if (b.score<125 || Math.abs(b.x-480)>120 || b.y<floor-85 || b.y>floor-30) continue;
        const dir=Math.sign(480-b.x);
        let last=b,count=1;
        for (const next of window) {
          if (next.time<=frame.time) continue;
          const ball=next.balls.find(p=>p.score>125 && (p.x-last.x)*dir>3 &&
            Math.abs(p.x-last.x)<85 && p.y>last.y-28 && p.y<last.y+70);
          if (!ball) continue;
          last=ball;
          if (++count>=5 && last.y>floor+35 && (last.x-480)*dir>48)
            return {time:frame.time,contactX:b.x,id:b.x<480 ? 2 : 3,type:'Aufschlag'};
        }
      }
    }
  }
}

// Look for a short rising or inward arc, including straight lobs and volleys
// that do not travel far enough sideways for flights(). Predict the next
// position instead of joining independent yellow patches across the court.
function shortArcs(frames,floor) {
  const arcs=[];
  for(const frame of frames){
    for(const a of frame.balls){
      if(a.score<125 || a.y<floor-140)continue;
      let best;
      for(let j=frame.index+1;j<=frame.index+2 && frames[j];j++){
        const start=frames[j], dt=start.time-frame.time;
        if(dt<=0 || dt>.09)continue;
        for(const b of start.balls){
          let vx=(b.x-a.x)/dt,vy=(b.y-a.y)/dt;
          if(b.score<110 || vy>350 || Math.hypot(vx,vy)>4500)continue;
          if(vy> -160 && vx*Math.sign(480-a.x)<145)continue;
          let last=start.time,end=b,count=2,total=a.score+b.score;
          for(let k=j+1;k<frames.length;k++){
            const f=frames[k],gap=f.time-last;
            if(gap>.085 || f.time-frame.time>.29)break;
            let next,limit=3.5+Math.hypot(vx,vy)*gap*.32;
            for(const p of f.balls){
              const error=Math.hypot(end.x+vx*gap-p.x,end.y+vy*gap-p.y);
              if(p.score>94 && error<limit){limit=error;next=p;}
            }
            if(!next)continue;
            vx=.3*vx+.7*(next.x-end.x)/gap;
            vy=.3*vy+.7*(next.y-end.y)/gap;
            last=f.time;
            end=next;
            count++;
            total+=next.score;
          }
          const rise=a.y-end.y,inward=Math.abs(a.x-480)-Math.abs(end.x-480);
          if(count<5 || total/count<135 || end.y>floor+12 || Math.abs(end.x-480)>(rise>150 ? 290 : 210))continue;
          const central=Math.abs(a.x-480)<115 && Math.abs(end.x-480)<130;
          if(!(rise>72 && inward> -75 || inward>52 && rise> -35 ||
            central && count>=7 && (rise>40 || inward>=0 && Math.abs(end.x-a.x)>72 && rise> -55)))continue;
          const strength=Math.hypot(rise,inward)*count;
          if(!best || strength>best.strength){
            best={index:frame.index,time:frame.time,...a,end,count,strength,shirts:frame.shirts};
          }
        }
      }
      if(best)arcs.push(best);
    }
  }
  return arcs;
}

// A steep lob is still on its way when the first impact sound comes in.
// Do not force a return at the first floor bounce of a serve.
function replySound(sounds,flight,next,serve,floor) {
  const high=flight.y-flight.end.y>130 && flight.end.y<floor-125;
  const earliest=serve ? .92 : high ? 1.65 : .48;
  const latest=high ? 3.45 : 2.15;
  const target=serve ? 1.35 : high ? 2.8 : 1;
  let best,score=-Infinity;
  for(const sound of sounds){
    const time=sound.time-.15,delay=time-flight.time;
    if(delay<earliest || delay>latest || time>next-.42)continue;
    const value=Math.log(Math.min(sound.power,6))-Math.abs(delay-target)*1.25;
    if(value>score){best=sound;score=value;}
  }
  return best;
}

// Recover diagonal serves that are partly hidden at the far baseline.
// A continuous moving track into the near court must precede the
// receiver's shot. Backtrack towards the server rather than the receiver.
function serveTrack(frames,contact,floor) {
  for(const frame of frames){
    if(contact-frame.time>1.55 || contact-frame.time<.68)continue;
    for(const a of frame.balls){
      if(a.score<105 || Math.abs(a.x-480)>63 || a.y<floor-85 || a.y>floor-38)continue;
      for(const dir of [-1,1]){
        let end=a,last=frame.time,count=1;
        for(let j=frame.index+1;j<frames.length;j++){
          const f=frames[j],dt=f.time-last;
          if(dt>.115 || f.time>contact-.06)break;
          const next=f.balls.find(p=>p.score>110 && (p.x-end.x)*dir>=1 &&
            Math.abs(p.x-end.x)<dt*2050 && p.y>end.y-7 && p.y<end.y+dt*1300);
          if(!next)continue;
          end=next;
          last=f.time;
          count++;
          if(count>=8 && end.y>floor+30 && (end.x-a.x)*dir>64){
            const time=Math.max(0,frame.time-.1);
            return {time,contactX:a.x-dir*15,id:a.x-dir*15<480 ? 2 : 3,type:'Aufschlag'};
          }
        }
      }
    }
  }
}

// Incoming motion approaching the start of an arc can confirm a soft
// volley even when the audio detector picked an unrelated louder impact.
function approaching(frames,arc) {
  let n=0;
  for(let i=arc.index-1;i>=0;i--){
    const f=frames[i],dt=arc.time-f.time;
    if(dt>.23)break;
    if(f.balls.some(b=>b.score>135 && Math.abs(b.x-arc.x)<28+dt*620 &&
        b.y<arc.y+110 && b.y>arc.y-40-dt*870))n++;
  }
  return n>=3;
}

function ballEvents(frames,sounds,floor,leftHanded) {
  const events=[];
  const outgoing=flights(frames,floor);
  for(const arc of shortArcs(frames,floor).sort((a,b)=>b.strength-a.strength)){
    const near=outgoing.find(f=>Math.abs(f.time-arc.time)<1.02);
    const sound=sounds.some(s=>Math.abs(s.time-.14-arc.time)<.18);
    const strong=arc.y-arc.end.y>80 && arc.count>=6;
    if(!near && (sound || (strong && approaching(frames,arc))))outgoing.push(arc);
    else if(near && sound && arc.time>near.time+.2 && arc.time<near.time+.48 &&
      arc.y-arc.end.y>100 && near.end.y>floor)Object.assign(near,arc);
  }
  outgoing.sort((a,b)=>a.time-b.time);
  for(const [i,flight] of outgoing.entries()){
    const id=flight.x<480 ? 0 : 1;
    const time=flight.time;
    // Near the edge the contact can precede the first visible frame.
    const edge=Math.abs(flight.x-480)>425 && flight.y<floor;
    const near=sounds.filter(s=>Math.abs(s.time-time-.14)<.19)
      .sort((a,b)=>Math.abs(a.time-time-.14)-Math.abs(b.time-time-.14))[0];
    const earlier=edge && !near && sounds.find(s=>s.time-.14>time-.52 && s.time-.14<time-.19 && s.power>4);
    const contact=near || earlier ? Math.max(0,(near || earlier).time-.14) : time;
    const opening=!events.length || contact-events.at(-1).time>=4;
    const serve=opening && (incomingServe(frames,sounds,contact,floor) || serveTrack(frames,contact,floor));
    if(serve)events.push(serve);
    const serving=opening && !serve && flight.y>floor && Math.abs(flight.x-480)>170;
    if(opening && !serve && !serving && flight.y<floor && sounds.length && (!near || flight.strength))continue;
    // A weak arc isolated from the preceding exchange can also be a
    // player collecting a ball. Require an incoming track or a new serve.
    if(flight.strength && events.length && contact-events.at(-1).time>2 &&
      !serve && !serving && (!near || !approaching(frames,flight)))continue;
    const type=serving ? 'Aufschlag' : nearType(flight,floor,leftHanded[id]);
    events.push({time:contact,id,type,contactX:flight.x});
    const next=outgoing[i+1]?.time ?? Infinity;
    const sound=replySound(sounds,flight,next,serving,floor);
    if(!sound)continue;
    const reply=returnShot(frames,sound.time-.15,flight,floor,leftHanded);
    if(serving && (reply.contactX-480)*(flight.x-480)>0){
      reply.contactX=480-Math.sign(flight.x-480)*60;
      reply.id=flight.x>480 ? 2 : 3;
      reply.type='Unklar';
    }
    // A lone sound after the end of play is not enough for a terminal
    // reply. Look for moving ball samples on the far court around impact.
    if(next-reply.time>3 && frames.at(-1).time>reply.time+.2 &&
       !frames.some(f=>Math.abs(f.time-reply.time)<.2 && f.balls.some(b=>
         Math.abs(b.x-reply.contactX)<90 && b.y<floor-20 && b.y>floor-180 && b.score>105)))continue;
    events.push(reply);
    const overhead=descendingLob(frames,sounds,reply.time,Math.min(next-.45,reply.time+2.3),floor);
    if(overhead){
      events.push(overhead);
      const follow=sounds.find(s=>s.time-.15>overhead.time+.45 && s.time-.15<Math.min(next-.45,overhead.time+1.3) && s.power>=4);
      if(follow && frames.some(f=>Math.abs(f.time-follow.time+.15)<.13 &&
        f.balls.some(b=>Math.abs(b.x-480)<145 && b.y<floor-30 && b.y>floor-140 && b.score>110))){
        events.push(returnShot(frames,follow.time-.15,flight,floor,leftHanded));
      }
    }
  }
  return events.sort((a,b)=>a.time-b.time);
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

if(typeof module!=='undefined')module.exports={ballEvents,peaks,flights,scanFrame};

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
