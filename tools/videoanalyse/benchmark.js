// Match only on time. Prefer more pairs, then the smaller total time error.
// The two sorted lists admit an optimal matching without crossing pairs.
function matchContacts(reference, predictions, tolerance) {
  const rows=reference.length+1, cols=predictions.length+1;
  const path=new Uint8Array(rows*cols);
  let prev=new Float64Array(cols);
  const reward=1+Math.min(rows,cols)*tolerance;
  for(let i=1;i<rows;i++){
    const current=new Float64Array(cols);
    for(let j=1;j<cols;j++){
      const delta=Math.abs(reference[i-1].time-predictions[j-1].time);
      const pair=delta<=tolerance+1e-9 ? prev[j-1]+reward-delta : -1;
      const best=current[j]=Math.max(pair,prev[j],current[j-1]);
      path[i*cols+j]=best===pair ? 3 : best===prev[j] ? 1 : 2;
    }
    prev=current;
  }
  const matches=[];
  let i=rows-1,j=cols-1;
  while(i||j){
    const step=!j ? 1 : !i ? 2 : path[i*cols+j];
    matches.push({expected:step&1 ? reference[--i] : null, found:step&2 ? predictions[--j] : null});
  }
  return matches.reverse().sort((a,b)=>(a.expected||a.found).time-(b.expected||b.found).time);
}

// Only evaluate runs of reviewed contacts. Never include a neighbouring
// unreviewed shot, even when it is very close to a run boundary.
function reviewedRuns(events, duration) {
  const ordered=[...events].sort((a,b)=>a.time-b.time);
  const runs=[];
  for(let i=0;i<ordered.length;i++){
    if(!ordered[i].verified)continue;
    const start=i;
    while(ordered[i+1]?.verified)i++;
    const first=ordered[start].time,last=ordered[i].time;
    const from=Math.max(0,first-.6,start ? (ordered[start-1].time+first)/2 : 0);
    const to=Math.min(duration,last+.6,ordered[i+1] ? (last+ordered[i+1].time)/2 : duration);
    runs.push({from,to,events:ordered.slice(start,i+1)});
  }
  return runs;
}

function evaluateContacts(runs,predictions,tolerance=.2) {
  const data=typeof module==='undefined' ? analysisData : require('./data.js');
  const hits=[...predictions].sort((a,b)=>a.time-b.time);
  const matches=runs.flatMap(({from,to,events},index)=>{
    const selected=hits.filter(p=>p.time>=from && (p.time<to || (p.time===to && runs[index+1]?.from!==to)));
    return matchContacts(events,selected,tolerance);
  });
  const pairs=matches.filter(m=>m.expected&&m.found);
  const count=matches.filter(m=>m.expected).length;
  const proposed=matches.filter(m=>m.found).length;
  const matched=pairs.length;
  const correctPlayer=pairs.filter(m=>m.expected.id===m.found.id).length;
  const known=pairs.filter(m=>data.category(m.expected.type)!=='Unklar');
  const same=m=>data.category(m.expected.type)===data.category(m.found.type);
  const correctType=known.filter(same).length;
  const complete=known.filter(m=>same(m)&&m.expected.id===m.found.id).length;
  const serves=matches.filter(m=>m.expected?.type==='Aufschlag');
  const serveHits=serves.filter(m=>m.found?.type==='Aufschlag').length;
  const times=pairs.map(m=>Math.abs(m.expected.time-m.found.time)).sort((a,b)=>a-b);
  const median=matched ? (times[Math.floor(matched/2)]+times[Math.floor((matched-1)/2)])/2 : null;
  return {count,proposed,matched,missed:count-matched,extra:proposed-matched,correctPlayer,
    known:known.length,correctType,complete,serves:serves.length,serveHits,median,
    precision:proposed ? matched/proposed : 0,recall:count ? matched/count : 0,
    f1:count+proposed ? 2*matched/(count+proposed) : 0,matches};
}
if(typeof module!=='undefined')module.exports={evaluateContacts,reviewedRuns};
