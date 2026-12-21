// Distances use the same 960-pixel image width as the ball tracker.
const playerTracking = (() => {
  const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
  const mid = (a,b,t=.5) => ({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
  const visible = p => p && p.visibility>=.45;

  // Keep the relative layout of colour blocks, including the contrast within
  // each block. Missing regions (e.g. shoes beyond the frame) have no vote.
  function patch(image,point,radius) {
    const {width,height,data} = image;
    const r = Math.max(1,Math.round(radius));
    if (point.x<0 || point.x>=width || point.y<0 || point.y>=height) return null;
    const rgb = [0,0,0];
    let count=0,square=0;
    for (let y=Math.max(0,Math.round(point.y)-r); y<=Math.min(height-1,Math.round(point.y)+r); y++) {
      for (let x=Math.max(0,Math.round(point.x)-r); x<=Math.min(width-1,Math.round(point.x)+r); x++) {
        const i=(y*width+x)*4;
        for(let c=0;c<3;c++) rgb[c]+=data[i+c];
        square+=data[i+1]**2;
        count++;
      }
    }
    const mean=rgb.map(v=>v/count);
    return [...mean, Math.sqrt(Math.max(0,square/count-mean[1]**2))];
  }

  // On a blue court, locate the transition from shoe to floor below the
  // detected ankle. Require several shoe rows and clear court immediately
  // underneath, so an isolated net thread or a painted line is insufficient.
  function soleY(image,ankle,size) {
    const {width,height,data}=image;
    const cx=Math.round(ankle.x),radius=Math.max(4,Math.round(size*.36));
    const start=Math.round(ankle.y),end=Math.ceil(ankle.y+size*.5);
    if (cx-radius<0 || cx+radius>=width || start<0 || end+2>=height) return null;
    let rows=0,last=null;
    for (let y=start;y<=end+2;y++) {
      let shoe=0,blue=0;
      for (let x=cx-radius;x<=cx+radius;x++) {
        const i=(y*width+x)*4;
        const b=data[i+2],contrast=b-data[i];
        if (b<145 || contrast<100) shoe++;
        if (b>165 && contrast>110) blue++;
      }
      if (shoe>=2 && shoe<=radius*1.6) {
        last=y;
        rows++;
      } else if (last!==null && y-last===2) {
        if (rows>=2 && blue>=radius*1.6 && last<=end) return last+1;
        rows=0;
        last=null;
      }
    }
    return null;
  }

  function describe(p,image,floor) {
    if (![11,12,23,24].every(i=>visible(p[i]))) return null;
    const shoulder=mid(p[11],p[12]), hip=mid(p[23],p[24]);
    const size=dist(shoulder,hip);
    if (size<9 || hip.y-shoulder.y<size*.55 || hip.x<0 || hip.x>960) return null;
    const feet=[p[27],p[28]].filter(visible);
    const bottom=feet.length ? Math.max(...feet.map(f=>f.y)) : hip.y+1.6*size;
    const near=bottom>floor;
    if (!near && (Math.abs(hip.x-480)>155 || bottom<floor-75 || size>32)) return null;
    if (near && (size<20 || hip.y<floor-55)) return null;

    const shirt=[],shorts=[],shoes=[];
    for (const [s,h,k,a,toe] of [[11,23,25,27,31],[12,24,26,28,32]]) {
      for (const t of [.18,.47,.76]) {
        const point=mid(mid(shoulder,hip,t),mid(p[s],p[h],t),.43);
        shirt.push(patch(image,point,size*.093));
      }
      for (const t of [.12,.36]) {
        shorts.push(visible(p[k]) ? patch(image,mid(p[h],p[k],t),size*.105) : null);
      }
      shoes.push(visible(p[a]) && visible(p[toe]) ? patch(image,mid(p[a],p[toe],.7),size*.09) : null);
    }
    // Perspective proxy, not a physical height measurement.
    const height=bottom-shoulder.y+size*.55;
    const build=[height/Math.max(28,bottom-(floor-83)), dist(p[11],p[12])/size,
      feet.length ? (bottom-hip.y)/size : null,dist(p[23],p[24])/size];
    const wrists=[15,16].map(i=>visible(p[i]) ? {x:(p[i].x-hip.x)/size,y:(p[i].y-hip.y)/size} : null);
    const joints={};
    for (const [i,name] of [[11,'leftShoulder'],[12,'rightShoulder'],[13,'leftElbow'],[14,'rightElbow'],
        [15,'leftWrist'],[16,'rightWrist'],[23,'leftHip'],[24,'rightHip'],[25,'leftKnee'],
        [26,'rightKnee'],[27,'leftAnkle'],[28,'rightAnkle']]) {
      joints[name]=visible(p[i]) ? {x:p[i].x,y:p[i].y} : null;
    }
    if (!near) for (const ankle of [joints.leftAnkle,joints.rightAnkle]) {
      if (ankle) ankle.soleY=soleY(image,ankle,size);
    }
    return {joints,near,x:hip.x,y:hip.y,top:shoulder.y-size*.64,size,shirt,shorts,shoes,build,wrists,
      quality:p[23].visibility+p[24].visibility+feet.length*.4};
  }

  // A foreground player can dominate the full frame. Recheck missing
  // players in overlapping crops at source resolution. Keep coordinates
  // in the same 960-wide system as the original detections.
  function recoverFar(model,video,canvas,net,people,pixels) {
    const far=people.filter(p=>!p.near);
    if (far.length>=2) return people;
    const floor=canvas.height*net;
    const w=86,h=80,y=Math.round(floor)-95;
    if (y<0) return people;
    const crop=canvas.ownerDocument.createElement('canvas'),scale=video.videoWidth/960;
    crop.width=Math.round(w*Math.min(2,scale));
    crop.height=Math.round(h*Math.min(2,scale));
    const view=crop.getContext('2d');
    pixels??=canvas.getContext('2d').getImageData(0,0,960,canvas.height);
    const extra=[];
    for (const x of [405,460,350,515,570]) {
      if (far.some(p=>Math.abs(p.x-(x+w/2))<w*.35)) continue;
      view.drawImage(video,x*scale,y*scale,w*scale,h*scale,0,0,crop.width,crop.height);
      for (const pose of model.detect(crop).landmarks) {
        const p=describe(pose.map(k=>({x:x+k.x*w,y:y+k.y*h,visibility:k.visibility})),pixels,floor);
        if (!p || p.near || p.size>h/4 || ![p.joints.leftAnkle,p.joints.rightAnkle]
            .some(j=>j && j.y>p.y+.65*p.size)) continue;
        extra.push(p);
      }
    }
    const result=people.slice();
    for (const p of extra.sort((a,b)=>b.quality-a.quality)) {
      if (far.some(q=>dist(p,q)<1.25*Math.max(p.size,q.size))) continue;
      far.push(p);
      result.push(p);
      if (far.length===2) break;
    }
    return result;
  }

  function detect(model,video,canvas,net,refine=false) {
    const h=Math.round(960*video.videoHeight/video.videoWidth);
    const floor=h*net;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    if (canvas.width!==960 || canvas.height!==h) {canvas.width=960;canvas.height=h;}
    ctx.drawImage(video,0,0,960,h);
    const pixels=ctx.getImageData(0,0,960,h);
    const candidates=[];
    const crop=document.createElement('canvas');
    const view=crop.getContext('2d');
    for (const [x,y,w,height,near] of [
      [0,floor-166,565,h-floor+166,true],[395,floor-166,565,h-floor+166,true],
      [305,floor-116,190,108,false],[465,floor-116,190,108,false],
      // A near player can dominate a larger crop. Retry the missing side
      // with a tighter view of the back court.
      [358,floor-112,122,102,false],[480,floor-112,122,102,false]
    ]) {
      if (!near && w===122 && candidates.some(p=>!p.near && (p.x<480)===(x<480))) continue;
      crop.width=w;
      crop.height=Math.round(height);
      view.drawImage(canvas,-x,-Math.round(y));
      for (const pose of model.detect(crop).landmarks) {
        const p=pose.map(k=>({x:x+k.x*w,y:Math.round(y)+k.y*crop.height,visibility:k.visibility}));
        const person=describe(p,pixels,floor);
        if (person && person.near===near) candidates.push(person);
      }
    }
    const people=[];
    for (const person of candidates.sort((a,b)=>b.quality-a.quality)) {
      if (!people.some(other=>other.near===person.near && dist(other,person)<Math.max(person.size,other.size)*.85))
        people.push(person);
    }
    return refine ? recoverFar(model,video,canvas,net,people,pixels) : people;
  }

  function average(numbers) {
    return numbers.reduce((sum,n)=>sum+n,0)/numbers.length;
  }

  function garment(a,b) {
    const differences=[];
    for (let i=0;i<a.length;i++) {
      if (!a[i] || !b[i]) continue;
      differences.push(average(a[i].map((v,j)=>Math.abs(v-b[i][j]))));
    }
    return differences.length ? Math.min(1,average(differences)/95) : null;
  }

  function appearance(a,b) {
    const measurements=a.build.map((v,i)=>v===null || b.build[i]===null ? null :
      Math.min(1,Math.abs(v-b.build[i])/[1,.6,1,.4][i])).filter(v=>v!==null);
    const features=[
      [garment(a.shirt,b.shirt),.4],[garment(a.shorts,b.shorts),.28],
      [garment(a.shoes,b.shoes),.14],[average(measurements),.18]
    ];
    let weight=0,cost=0;
    for (const [value,w] of features) {
      if (!Number.isFinite(value)) continue;
      weight+=w;
      cost+=value*w;
    }
    return weight ? cost/weight : .5;
  }

  function matchCost(track,p,time,left,contact) {
    const {last,previous,anchor}=track;
    const dt=time-last.time;
    const prior=previous && last.time-previous.time;
    const extrapolate=prior>0 && prior<.55 ? Math.min(1,dt/prior) : 0;
    const predicted=extrapolate ? mid(previous,last,1+extrapolate) : last;
    const travel=dist(p,predicted)/Math.max(p.size,last.size);
    // Distant silhouettes have few pixels. Don't let a single missed
    // teammate or an outlier in a wrist/ankle detection reverse their IDs.
    const motion=Math.min(.32,.11*travel)*Math.max(0,1-dt/1.35);
    const priorSide=!p.near && (p.x-480)*(anchor.x-480)<0
      ? .17*Math.min(1,Math.abs(p.x-480)/40) : 0;
    // Only use wrist motion close to a candidate contact, with both hands visible.
    let hand=0;
    if (contact && dt>0 && dt<=.35 && p.wrists.every(Boolean) && last.wrists.every(Boolean)) {
      const [l,r]=p.wrists.map((w,i)=>dist(w,last.wrists[i])/dt);
      if (Math.max(l,r)>3 && Math.abs(l-r)>2) hand=(left ? l<r : r<l) ? .075 : 0;
    }
    return .7*appearance(anchor,p)+.3*appearance(last,p)+motion+hand+priorSide;
  }

  // Seed the two identities on each half from a common frame. Compare both
  // permutations jointly, so a player can't get two identities in one frame.
  function identify(frames,events,hands) {
    const timeline=frames.map(f=>({time:f.time,players:[]}));
    for (const first of [0,2]) {
      const team=frames.map(f=>f.people.filter(p=>p.near===(first===0)).slice(0,2).sort((a,b)=>a.x-b.x));
      const seed=team.findIndex(pair=>pair.length===2 && pair[0].x<480 && pair[1].x>480);
      if (seed<0) continue;
      // Favour unobstructed examples from the opening few frames.
      let anchors=team[seed], best=-Infinity;
      for(let j=seed;j<frames.length && frames[j].time-frames[seed].time<(first===2 ? 8 : 1.5);j++){
        const pair=team[j];
        if(pair.length!==2 || pair[0].x>=480 || pair[1].x<=480) continue;
        const quality=pair.reduce((sum,p)=>sum+p.quality+p.shorts.filter(Boolean).length*.2
          +p.shoes.filter(Boolean).length*.15,0)+2*appearance(...pair);
        if(quality>best){best=quality;anchors=pair;}
      }
      for (const step of [1,-1]) {
        const tracks=anchors.map((p,j)=>({anchor:p,last:{...team[seed][j],time:frames[seed].time*step}}));
        for (let i=seed;i>=0 && i<frames.length;i+=step) {
          if (step<0 && i===seed) continue;
          const pair=team[i];
          if (!pair.length) continue;
          const time=frames[i].time;
          const hit=events.find(e=>e.id>=first && e.id<first+2 && Math.abs(e.time-time)<.23);
          const costs=[0,1].map(swap=>pair.reduce((sum,p,j)=>{
            const k=j^swap;
            const close=hit && Math.abs(hit.contactX-p.x)<3*p.size;
            return sum+matchCost(tracks[k],p,time*step,hands[first+k],close);
          },0));
          const swap=i!==seed && costs[1]<costs[0] ? 1 : 0;
          pair.forEach((p,j)=>{
            const k=j^swap,track=tracks[k];
            track.previous=track.last;
            track.last={...p,time:time*step};
            timeline[i].players.push({observation:p,id:first+k,x:p.x,y:p.y,top:p.top,size:p.size,
              uncertain:Math.abs(costs[0]-costs[1])<.055});
          });
        }
      }
    }
    // When only one teammate is detected, check the same spot in nearby
    // frames on both sides of the gap. Never change a jointly observed pair.
    const fixes=[];
    let start=0;
    for (const frame of timeline) {
      while (frame.time-timeline[start].time>1.4) start++;
      for (const player of frame.players) {
        const partner=player.id^1;
        if (frame.players.some(p=>p.id===partner)) continue;
        const support=[];
        for (let i=start;i<timeline.length && timeline[i].time-frame.time<=1.4;i++) {
          const other=timeline[i];
          if (other===frame) continue;
          const nearby=other.players.filter(p=>(p.id===partner || p.id===player.id) &&
            dist(p,player)<1.5*player.size);
          if (nearby.length===1 && !nearby[0].uncertain) support.push(nearby[0].id);
        }
        if (support.length>=2 && support.every(id=>id===partner)) fixes.push(player);
      }
    }
    for (const player of fixes) {
      player.id^=1;
      player.uncertain=true;
    }
    return timeline;
  }

  // Draw between two nearby observations of the same player. Keep edits
  // attached to the closest real observation, never to a synthetic frame.
  function visibleAt(timeline,time) {
    let lo=0,hi=timeline.length;
    while (lo<hi) {
      const m=(lo+hi)>>1;
      if (timeline[m].time<time) lo=m+1;
      else hi=m;
    }
    const before=[],after=[];
    for (let i=lo-1;i>=0 && time-timeline[i].time<=.85;i--) {
      for (const p of timeline[i].players) before[p.id] ??= {player:p,frame:timeline[i]};
    }
    for (let i=lo;i<timeline.length && timeline[i].time-time<=.85;i++) {
      for (const p of timeline[i].players) after[p.id] ??= {player:p,frame:timeline[i]};
    }
    const markers=[0,1,2,3].map(id=>{
      const a=before[id], b=after[id];
      if (!a && !b) return null;
      const nearest=!a || (b && b.frame.time-time<time-a.frame.time) ? b : a;
      if (a && b && b.frame.time-a.frame.time<=1.2 &&
          dist(a.player,b.player)<3*Math.max(a.player.size,b.player.size)) {
        const t=(time-a.frame.time)/(b.frame.time-a.frame.time);
        return {...nearest,x:a.player.x+(b.player.x-a.player.x)*t,
          top:a.player.top+(b.player.top-a.player.top)*t};
      }
      if (Math.abs(nearest.frame.time-time)>.32) return null;
      return {...nearest,x:nearest.player.x,top:nearest.player.top};
    });
    // Do not display two labels for the same detection on an identity change.
    for (const first of [0,2]) {
      const a=markers[first],b=markers[first+1];
      if (!a || !b || a.frame===b.frame) continue;
      if (dist(a.player,b.player)<Math.max(a.player.size,b.player.size)*.85) {
        const older=Math.abs(a.frame.time-time)>Math.abs(b.frame.time-time) ? first : first+1;
        markers[older]=null;
      }
    }
    return markers;
  }

  // Rebuild each team from its original detections. Manual decisions refer
  // to observations, not the current label, so later corrections stay fixed.
  function correct(timeline,frame,player,forward=true) {
    const first=player.id & ~1;
    const team=f=>f.players.filter(p=>(p.id & ~1)===first);
    const undo=player.manual;
    for (const p of team(frame)) {
      if (undo) delete p.correction;
      else p.correction={id:p.id^1,forward};
    }

    applyCorrections(timeline,first);
  }

  function applyCorrections(timeline,first) {
    const team=f=>f.players.filter(p=>(p.id & ~1)===first);
    let tracks=[];
    for (const f of timeline) {
      const pair=team(f);
      if (!pair.length) continue;
      for (const p of pair) {
        p.originalId ??= p.id;
        p.id=p.originalId;
        p.manual=Boolean(p.correction);
        p.inherited=false;
      }
      if (pair[0].manual) {
        for (const p of pair) p.id=p.correction.id;
        if (!pair[0].correction.forward) continue;
        tracks=[];
      } else if (tracks.length) {
        // Score both possible assignments against the corrected appearance
        // and recent movement. Don't invert an already correct detection.
        function cost(swap) {
          let sum=0;
          for (const p of pair) {
            const track=tracks[p.id^swap];
            if (!track) continue;
            const elapsed=f.time-track.last.time;
            const distance=dist(p,track.last)/Math.max(p.size,track.last.size);
            const motion=Math.min(1,distance/3)*Math.max(0,1-elapsed/1.6);
            const visual=appearance(track.anchor,p.observation);
            sum+=visual+.5*motion;
          }
          return sum;
        }
        let swap=false;
        if (pair.length===1 && (!tracks[first] || !tracks[first+1])) {
          // A single corrected marker does not identify a missing teammate.
          const p=pair[0], known=tracks[first] ? first : first+1;
          const track=tracks[known];
          const distance=dist(p,track.last)/Math.max(p.size,track.last.size);
          const visual=appearance(track.anchor,p.observation);
          const close=f.time-track.last.time<=1.5 && distance<1.6;
          if (visual<.13 || (close && visual<.32)) swap=p.id!==known;
          else if (visual>.36 && !close) swap=p.id===known;
          else continue;
        } else {
          swap=cost(1)+.025<cost(0);
        }
        for (const p of pair) {
          if (swap) p.id^=1;
          p.inherited=swap;
        }
      } else continue;

      for (const p of pair) {
        const previous=tracks[p.id];
        tracks[p.id]={anchor:previous?.anchor ?? p.observation,last:{x:p.x,y:p.y,size:p.size,time:f.time}};
      }
    }
  }

  // Look at the preparation and contact, not just the follow-through.
  // An extended hitting arm is more informative than a shirt centre.
  function strokeSide(event,id,left,timeline) {
    if(event.type==='Aufschlag')return;
    const sign=(id<2 ? 1 : -1)*(left ? -1 : 1);
    let sum=0,weight=0,body;
    for(const frame of timeline){
      const dt=frame.time-event.time;
      if(dt<-.32 || dt>.24)continue;
      const p=frame.players.find(p=>p.id===id);
      if(!p || p.uncertain || !p.size)continue;
      const joints=p.observation?.joints;
      const shoulder=joints?.[left?'leftShoulder':'rightShoulder'];
      const wrist=joints?.[left?'leftWrist':'rightWrist'];
      if(!body || Math.abs(dt)<body.dt)body={dt:Math.abs(dt),p};
      if(!wrist || !shoulder)continue;
      const reach=(wrist.x-p.x)/p.size;
      if(Math.abs(reach)>2 || Math.abs(reach)<.25 || wrist.y<shoulder.y-p.size)continue;
      const w=(1-Math.abs(dt)/.4)*(dt>.08 ? .35 : 1);
      sum+=w*reach;
      weight+=w;
    }
    let side;
    if(weight && Math.abs(sum/weight)>.55)side=sign*sum;
    else if(body && ['Unklar','Überkopf'].includes(event.type) && body.dt<.24){
      const dx=(event.contactX-body.p.x)/body.p.size;
      if(Math.abs(dx)>.55 && Math.abs(dx)<2.8)side=sign*dx;
    }
    if(side)return side>0 ? 'Vorhand' : 'Rückhand';
  }

  function assign(events,timeline,hands) {
    return events.map(event=>{
      const first=event.id<2 ? 0 : 2;
      const votes=[0,0];
      let direct=0;
      for (const frame of timeline) {
        const dt=Math.abs(frame.time-event.time);
        if (dt>.65) continue;
        const people=frame.players.filter(p=>p.id>=first && p.id<first+2);
        if (!people.length) continue;
        const x=event.contactX;
        const nearest=people.sort((a,b)=>Math.abs(a.x-x)-Math.abs(b.x-x))[0];
        let id=nearest.id;
        let weight=(1-dt/.7)*(nearest.uncertain ? .4 : 1);
        if (people.length===1 && Math.abs(nearest.x-x)>nearest.size*2.7) {
          if ((nearest.x<480)===(x<480)) continue;
          id=id^1;
          weight*=.55;
        } else direct++;
        votes[id-first]+=weight;
      }
      let id=Math.abs(votes[0]-votes[1])<.35 ? event.id : first+Number(votes[1]>votes[0]);
      // Both receivers may be outside the frame. Use a short consensus of
      // complete pairs on re-entry, retaining the review flag for this guess.
      if (first===0 && votes[0]+votes[1]===0 && Math.abs(event.contactX-480)>160) {
        const support=[];
        for (const frame of timeline) {
          if (Math.abs(frame.time-event.time)>2) continue;
          const pair=frame.players.filter(p=>p.id<2 && !p.uncertain);
          if (pair.length!==2 || Math.abs(pair[0].x-pair[1].x)<280) continue;
          const side=pair.filter(p=>(p.x-480)*(event.contactX-480)>0);
          if (side.length===1) support.push(side[0].id);
        }
        if (support.length>=2 && support.every(v=>v===support[0])) id=support[0];
      }
      let type=event.type;
      if (hands[id]!==hands[event.id] && ['Vorhand','Rückhand'].includes(type)) {
        type=type==='Vorhand' ? 'Rückhand' : 'Vorhand';
      }
      type=strokeSide(event,id,hands[id],timeline) || type;
      return {...event,id,type,review:!direct || Math.abs(votes[0]-votes[1])<.55};
    });
  }
  return {detect,recoverFar,describe,identify,assign,correct,applyCorrections,visibleAt,soleY};
})();
if (typeof module!=='undefined') module.exports=playerTracking;
