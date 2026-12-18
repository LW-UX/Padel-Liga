// Fixed camera behind the near team. Slots refer to screen positions at first sight.
function createTracker(net, aspect, leftHanded) {
  const tracks = Array.from({length: 4}, () => ({}));
  const events = [];
  const visible = p => p && p.visibility >= .5;
  function sample(pose) {
    if (![11,12,23,24].every(i => visible(pose[i]))) return null;
    const x = (pose[23].x + pose[24].x)/2;
    const y = (pose[23].y + pose[24].y)/2;
    const size = y - (pose[11].y + pose[12].y)/2;
    if (size < .018) return null;
    const ankles = [pose[27],pose[28]].filter(visible);
    const feet = ankles.length ? Math.max(...ankles.map(p => p.y)) : y + 1.65*size;
    return {x,y,size,pose,near: feet > net};
  }
  function frame(time, poses) {
    const people = poses.map(sample).filter(Boolean);
    const pairs = [];
    for (const person of people) {
      const start = person.near ? 0 : 2;
      for (const id of [start,start+1]) {
        const last = tracks[id].last;
        const recent = last && time-last.time < 1;
        const distance = recent
          ? Math.hypot((person.x-last.x)*aspect,person.y-last.y)/last.size
          : 2 + Math.abs(person.x - (id%2 ? .75 : .25));
        if (!recent || distance < 3) pairs.push({id,person,distance});
      }
    }
    const assigned = new Set(), used = new Set();
    for (const {id,person} of pairs.sort((a,b) => a.distance-b.distance)) {
      if (assigned.has(id) || used.has(person)) continue;
      assigned.add(id);
      used.add(person);
      const track = tracks[id];
      const {x,y,size,pose,near} = person;
      const wrist = pose[leftHanded[id] ? 15 : 16];
      const prev = track.last;
      track.last = {time,x,y,size};
      if (!visible(wrist)) continue;
      const dx = (wrist.x-x)*aspect/size;
      const dy = (wrist.y-y)/size;
      Object.assign(track.last,{dx,dy});
      if (prev?.dx == null || time-prev.time > .25 || time <= prev.time) continue;
      const speed = Math.hypot(dx-prev.dx,dy-prev.dy)/(time-prev.time);
      // Experimental thresholds in torso lengths per second. Reject large pose jumps.
      if (speed < 5 || speed > 26 || Math.hypot(dx,dy) > 3) continue;
      const side = (Math.abs(prev.dx)>Math.abs(dx) ? prev.dx : dx)
        * (near ? 1 : -1) * (leftHanded[id] ? -1 : 1);
      const type = Math.min(dy,prev.dy) < -1.55 ? 'Überkopf'
        : Math.abs(side)<.38 ? 'Unklar' : side>0 ? 'Vorhand' : 'Rückhand';
      const event = {time,id,type,speed};
      if (track.end == null || time-track.end > .45) {
        track.peak = event;
        events.push(event);
      } else if (speed > track.peak.speed) Object.assign(track.peak,event);
      track.end = time;
    }
    return assigned.size;
  }
  return {frame,events};
}
if (typeof module !== 'undefined') module.exports = createTracker;
