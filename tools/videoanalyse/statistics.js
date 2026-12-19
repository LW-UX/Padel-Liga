// Distances are relative to one court half. Depth 0 = net, 1 = back wall.
const videoStats = (() => {
  // Compare adjacent contacts in the complete list. Filtering out an
  // unverified return must never turn two separate points into a retry.
  function rallies(events,gap=5,verifiedOnly=false) {
    const groups=[];
    let current,previous;
    for (const hit of [...events].sort((a,b)=>a.time-b.time)) {
      const serve=hit.type==='Aufschlag';
      if (verifiedOnly && !hit.verified) {
        previous=null;
        if (serve) current=null;
        continue;
      }
      const second=hit.serveStatus==='second' || hit.serveStatus==='doubleFault';
      const fault=hit.serveStatus==='fault' || hit.serveStatus==='doubleFault';
      const sameServer=serve && previous?.type==='Aufschlag' && previous.id===hit.id && !current.second;
      const retry=sameServer && (second || (!hit.serveStatus && previous.serveStatus==='fault'));
      if (!current || serve || !current.hits.length || hit.time-current.end>=gap) {
        const possibleRetry=!!(sameServer && !retry && !hit.serveStatus && !previous.serveStatus);
        if (retry) groups.pop();
        current={start:hit.time,end:hit.time,serve,second:second || !!retry,possibleRetry,
          faults:retry ? [previous] : [],hits:[],duration:0};
        groups.push(current);
      }
      if (fault) current.faults.push(hit);
      else current.hits.push(hit);
      current.end=hit.time;
      current.duration=current.end-current.start;
      previous=hit;
    }
    return groups;
  }

  // Perspective along the centre line from net, far wall and near service line.
  // The camera is assumed to be centred. Tilt is the slope in percent.
  function project(p,calibration) {
    const {net,back,service,width}=calibration;
    const ankles=[p.observation?.joints?.leftAnkle,p.observation?.joints?.rightAnkle]
      .filter(j=>Number.isFinite(j?.x) && Number.isFinite(j?.y));
    if (!ankles.length || (p.uncertain && !p.manual && !p.inherited)) return null;
    const x=ankles.reduce((v,j)=>v+j.x,0)/ankles.length;
    // At low resolution the pose detector often puts the far ankle on the
    // shin. Prefer the visible sole. Use a scale-relative estimate otherwise.
    const soles=ankles.map(j=>{
      if (Number.isFinite(j.soleY) && j.soleY>=j.y && j.soleY-j.y<=p.size*.5+2)
        return j.soleY;
      return j.y+(p.id<2 ? .105 : .35)*p.size;
    });
    const y=soles.reduce((v,y)=>v+y,0)/soles.length-(x-480)*(calibration.tilt??0)/100;
    const a=service-net,b=net-back;
    if (a<=0 || b<=0 || width<=0) return null;
    const k=(a-.7*b)/(.7*(a+b));
    const offset=y-net;
    const depth=offset/(b*(1+k)+k*offset);
    // Both teams face the net at the top. Camera-left is the far team's right.
    const across=.5+(p.id<2 ? x-480 : 480-x)*(1-k*depth)/width;
    if (!Number.isFinite(depth) || !Number.isFinite(across) || Math.abs(depth)>1.12 ||
        across<-.08 || across>1.08 || (p.id<2 ? depth<-.025 : depth>.025)) return null;
    // Signed image distance from the boundary between the front and middle
    // thirds. Positive means closer to the net, for either team.
    const side=p.id<2 ? 1 : -1;
    const frontMargin=b*(1+k)/(3-side*k)-side*offset;
    return {x:Math.max(0,Math.min(1,across)),depth:Math.min(1,Math.abs(depth)),frontMargin};
  }

  function summarize(events,timeline,calibration,gap=5,verifiedOnly=false) {
    const groups=rallies(events,gap,verifiedOnly);
    const players=Array.from({length:4},()=>({hits:0,serves:0,open:0,review:0,
      firstFaults:0,secondServes:0,doubleFaults:0,
      zones:[0,0,0],frontMin:0,frontMax:0,seen:0,points:[]}));
    const teams=[0,1].map(()=>({joint:0,split:0,front:0,back:0}));
    let active=0,returns=0;
    for (const group of groups) {
      active+=group.duration;
      if (group.serve) {
        const server=players[(group.hits[0] || group.faults[0]).id];
        if (group.second) server.secondServes++;
        for (const fault of group.faults) {
          if (fault.serveStatus==='doubleFault') server.doubleFaults++;
          else server.firstFaults++;
        }
      }
      for (const e of [...group.faults,...group.hits]) {
        const row=players[e.id];
        row.hits++;
        if (e.type==='Aufschlag') row.serves++;
        else row.open++;
        if (!e.verified) row.review++;
      }
      if (group.serve && group.hits.length>1 && (group.hits[0].id<2)!==(group.hits[1].id<2)) returns++;
    }
    // Clip each observation to a half-interval on either side. Each second
    // counts only once, regardless of the higher sample rate at a contact.
    let first=0;
    for (const [i,f] of timeline.entries()) {
      const start=Math.max(f.time-.28,i ? (timeline[i-1].time+f.time)/2 : 0);
      const end=Math.min(f.time+.28,i+1<timeline.length ? (timeline[i+1].time+f.time)/2 : Infinity);
      while (first<groups.length && groups[first].end<=start) first++;
      let seconds=0;
      for (let j=first;j<groups.length && groups[j].start<end;j++)
        seconds+=Math.max(0,Math.min(end,groups[j].end)-Math.max(start,groups[j].start));
      if (!seconds) continue;
      const zones=[];
      for (const p of f.players) {
        // A near player jumping in front of the net can also be detected
        // in the smaller crop of the opposite half.
        if (p.id>=2 && !p.manual && f.players.some(other=>other.id<2 &&
            Math.hypot(p.x-other.x,p.y-other.y)<.7*Math.min(p.size,other.size))) continue;
        const point=project(p,calibration);
        if (!point) continue;
        const row=players[p.id],zone=Math.min(2,Math.floor(point.depth*3));
        zones[p.id]=zone;
        row.seen+=seconds;
        row.zones[zone]+=seconds;
        if (point.frontMargin>1) row.frontMin+=seconds;
        if (point.frontMargin>-1) row.frontMax+=seconds;
        row.points.push({x:point.x,depth:point.depth,seconds});
      }
      teams.forEach((team,j)=>{
        const a=zones[2*j],b=zones[2*j+1];
        if (a===undefined || b===undefined) return;
        team.joint+=seconds;
        if (Math.abs(a-b)===2) team.split+=seconds;
        if (a===0 && b===0) team.front+=seconds;
        if (a===2 && b===2) team.back+=seconds;
      });
    }
    return {groups,players,teams,active,returns};
  }
  function checkSequence(groups) {
    const hints=[];
    let firstFault;
    for (const [i,group] of groups.entries()) {
      const hit=group.hits[0] || group.faults.at(-1);
      if (group.serve) {
        if (firstFault && group.second && hit.id===firstFault.id && !group.faults.includes(firstFault))
          hints.push({hit:firstFault,reason:'Kontakte zwischen Aufschlagfehler und zweitem Versuch prüfen.'});
        firstFault=hit.serveStatus==='fault' ? hit : null;
      }
      if (group.possibleRetry)
        hints.push({hit,reason:'Möglicher zweiter Aufschlag. Bitte den Versuch markieren.'});
      else if (i && group.serve && !group.second && group.start-groups[i-1].end<2.5)
        hints.push({hit,reason:'Aufschlag direkt nach einem anderen Schlag'});
      for (let j=1;j<group.hits.length;j++) {
        const hit=group.hits[j],prior=group.hits[j-1];
        if ((hit.id<2)===(prior.id<2))
          hints.push({hit,reason:'Zwei Schläge desselben Teams in Folge'});
      }
    }
    return hints;
  }
  return {rallies,project,summarize,checkSequence};
})();
if (typeof module!=='undefined') module.exports=videoStats;
