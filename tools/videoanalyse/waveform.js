const waveform = $('#waveform');
const waveContext = waveform.getContext('2d');
const waveSeconds = 6;
let waveAudio, waveAnimation;

function formatSeconds(seconds) {
  return seconds.toFixed(3).replace('.',',')+' s';
}

function drawWaveform() {
  const now = video.currentTime;
  const clock = $('#clock');
  clock.textContent = formatSeconds(now);
  clock.dateTime = 'PT'+now.toFixed(3)+'S';
  const w = waveform.width, h = waveform.height;
  const ctx = waveContext;
  const scale = w/waveSeconds;
  const start = now-waveSeconds/2;
  const pixel = time => Math.round((time-start)*scale);
  const ratio = window.devicePixelRatio || 1;
  ctx.clearRect(0,0,w,h);
  ctx.fillStyle = '#283b49';
  for (let t=Math.max(0,Math.ceil(start)); t<=Math.min(video.duration,start+waveSeconds); t++) {
    ctx.fillRect(pixel(t),0,ratio,h);
  }
  if (waveAudio?.max) {
    const {levels,max} = waveAudio;
    const step = Math.max(1,Math.round(ratio*2));
    const first = Math.max(0,Math.floor(start*200));
    const last = Math.min(levels.length,Math.ceil((start+waveSeconds)*200));
    // Group peaks by audio time so they move smoothly with playback.
    const bins = Math.max(1,Math.round(step*200/scale));
    for (let i=first-first%bins; i<last; i+=bins) {
      let level=0;
      for (let j=i;j<Math.min(levels.length,i+bins);j++) level=Math.max(level,levels[j]);
      const amplitude = Math.max(ratio/2,Math.sqrt(level/max)*h*.44);
      const x = pixel(i/200);
      ctx.fillStyle = x<w/2 ? '#6d99af' : '#9bdcf6';
      ctx.fillRect(x,h/2-amplitude,Math.max(1,bins*scale/200),2*amplitude);
    }
  }
  // Existing shots share the same scale as the audio and centre line.
  ctx.fillStyle = '#dcfc70';
  for (const event of events) {
    if (event.time<start || event.time>start+waveSeconds) continue;
    const x = pixel(event.time);
    ctx.beginPath();
    ctx.moveTo(x-4*ratio,0);
    ctx.lineTo(x+4*ratio,0);
    ctx.lineTo(x,7*ratio);
    ctx.fill();
  }
}

function syncWaveform() {
  cancelAnimationFrame(waveAnimation);
  drawWaveform();
  showPlayers();
  if (!video.paused && !video.ended) waveAnimation=requestAnimationFrame(syncWaveform);
}
for (const name of ['playing','pause','ended','seeking','seeked','loadedmetadata']) {
  video.addEventListener(name,syncWaveform);
}
new ResizeObserver(()=>{
  const ratio=window.devicePixelRatio || 1;
  waveform.width=Math.max(1,Math.round(waveform.clientWidth*ratio));
  waveform.height=Math.max(1,Math.round(waveform.clientHeight*ratio));
  drawWaveform();
}).observe(waveform);

file.addEventListener('change',async()=>{
  const selected=file.files[0];
  if (!selected) return;
  waveAudio=null;
  $('#audioNote').textContent='Tonspur wird geladen …';
  const audio=await clipAudio(selected).catch(()=>null);
  if (file.files[0]!==selected) return;
  waveAudio=audio;
  $('#audioNote').textContent=audio?.max ? '' : 'Keine lesbare Tonspur. Die Zeitanzeige bleibt verfügbar.';
  drawWaveform();
});

waveform.onclick = event=>{
  if ($('#start').disabled || !Number.isFinite(video.duration)) return;
  const rect=waveform.getBoundingClientRect();
  const offset=((event.clientX-rect.left)/rect.width-.5)*waveSeconds;
  video.pause();
  video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+offset));
};
