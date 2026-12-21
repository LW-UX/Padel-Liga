// Inputs for the visual review. Only local files and local ffmpeg processes.
const {execFileSync,spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const {ballEvents,scanFrame,peaks}=require('./ball.js');
const {fingerprint}=require('./data.js');
const {once}=require('node:events');
const archive=path.resolve(__dirname,'../../.videoarchiv');
const write=(file,data)=>fs.writeFileSync(file,JSON.stringify(data),{flag:'wx'});
function ffmpeg(args,options={}){
  return execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{maxBuffer:512*1024*1024,...options});
}
async function prepare(input){
  const source=fs.realpathSync(input);
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',source]));
  const v=probe.streams.find(s=>s.codec_type==='video'&&!s.disposition.attached_pic);
  if(!v || !(Number(probe.format.duration)>0))throw Error('Kein lesbares Video');
  fs.mkdirSync(archive,{recursive:true,mode:0o700});
  const dir=fs.mkdtempSync(path.join(archive,'Analyse-'));
  const video=path.join(dir,'Video.mp4');
  console.log(dir);
  const audio=probe.streams.find(s=>s.codec_type==='audio');
  if(v.codec_name==='h264' && (!audio||audio.codec_name==='aac') && /\.mp4$/i.test(source))fs.copyFileSync(source,video,fs.constants.COPYFILE_EXCL);
  else{
    fs.copyFileSync(source,path.join(dir,'Original'+path.extname(source)),fs.constants.COPYFILE_EXCL);
    ffmpeg(['-i',source,'-map','0:v:0','-map','0:a:0?','-c:v','libx264','-preset','fast','-crf','17','-pix_fmt','yuv420p','-c:a','aac',video]);
  }
  const info=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',video]));
  const stream=info.streams.find(s=>s.codec_type==='video');
  const rotated=stream.side_data_list?.some(s=>Math.abs(s.rotation)%180===90);
  const height=Math.round(960*(rotated?stream.width/stream.height:stream.height/stream.width));
  const duration=Number(info.format.duration);
  const key=await fingerprint(await fs.openAsBlob(video));
  write(path.join(dir,'Aufnahme.json'),{key,duration,height,original:path.basename(source),audio:!!audio});
  const sheets=path.join(dir,'Bilder');
  fs.mkdirSync(sheets);
  // One sheet per 12 s, left-to-right, 4 images per second.
  ffmpeg(['-i',video,'-vf','fps=4:start_time=0,scale=320:-2,tile=6x8:padding=1','-q:v','3',path.join(sheets,'%05d.jpg')]);
  console.log({duration,height,key});
}
function detail(dir,start,seconds=2){
  if(!(start>=0&&seconds>0&&seconds<=4))throw Error('Ungültiger Ausschnitt');
  const file=path.join(dir,'Bilder','Detail-'+start+'-'+seconds+'.jpg');
  if(!fs.existsSync(file))ffmpeg(['-ss',String(start),'-i',path.join(dir,'Video.mp4'),'-t',String(seconds),'-vf',
    'fps=12:start_time=0,scale=480:-2,tile=4x'+Math.ceil(seconds*3)+':padding=1','-frames:v','1','-q:v','2',file]);
  console.log(file);
}
async function scan(dir,net=64){
  if(!(net>=10&&net<=90))throw Error('Netzhöhe in Prozent prüfen');
  const video=path.join(dir,'Video.mp4');
  const {height,audio,duration,key}=JSON.parse(fs.readFileSync(path.join(dir,'Aufnahme.json')));
  const frames=[],size=960*height*4;
  const proc=spawn('ffmpeg',['-nostdin','-v','error','-i',video,'-vf','fps=30:start_time=0,scale=960:'+height,'-pix_fmt','rgba','-f','rawvideo','-'],{stdio:['ignore','pipe','inherit']});
  const exit=once(proc,'close');
  let prev=Buffer.alloc(size),curr=Buffer.alloc(size),n=0;
  for await (const chunk of proc.stdout){
    for(let i=0;i<chunk.length;){
      const len=Math.min(size-n,chunk.length-i);
      chunk.copy(curr,n,i,i+len);
      n+=len;i+=len;
      if(n===size){
        frames.push({time:frames.length/30,index:frames.length,...scanFrame(curr,frames.length?prev:curr,960,height,net/100)});
        [prev,curr]=[curr,prev];n=0;
      }
    }
  }
  if((await exit)[0]!==0||!frames.length||n)throw Error('Bilder unvollständig');
  const levels=[],hf=[];
  if(audio){
    const raw=ffmpeg(['-i',video,'-vn','-ac','1','-ar','24000','-af','aresample=async=1:first_pts=0','-f','f32le','-']);
    const samples=new Float32Array(raw.buffer,raw.byteOffset,raw.length/4);
    for(let i=0;i+120<=samples.length;i+=120){
      let sum=0,level=0;
      for(let j=i+1;j<i+120;j++){
        sum+=(samples[j]-samples[j-1])**2;
        level=Math.max(level,Math.abs(samples[j]));
      }
      hf.push(Math.sqrt(sum/119));levels.push(Math.round(level*1000));
    }
  }
  const impacts=peaks(hf);
  const events=ballEvents(frames,impacts,net*height/100,[]).filter(e=>e.time>=0&&e.time<=duration);
  write(path.join(dir,'Signale.json'),{key,net,events,impacts,levels});
  console.log(events.length+' Programmvorschläge · '+impacts.length+' Tonimpulse');
}
module.exports={prepare,scan,detail,archive,write};
