import { fitSize } from '../core/pictures.js';
import { gifWriter } from './gif.js';

export function clipPlan(row){
  const {start,end,edge,fps}=row.clip;
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>row.duration||start>=end)
    throw Error('请在 0 到 '+row.duration+' 秒之间选择片段，结束时间要晚于开始时间。');
  const span=end-start,ticks=Math.round(span*100);
  if(ticks<4)throw Error('片段太短，请至少选 0.04 秒。');
  if(span>30.000001)throw Error('一次最多转 30 秒，请缩短片段。');
  if(![320,480,720].includes(edge)||![8,12,20].includes(fps))throw Error('请选择尺寸和流畅度。');
  const [w,h]=fitSize(row.width,row.height,edge);
  const count=Math.max(2,Math.round(span*fps));
  // Round cumulative time instead of individual frames so playback does not drift.
  const frames=Array.from({length:count},(_,i)=>({
    time:start+i*span/count,
    delay:Math.round((i+1)*ticks/count)-Math.round(i*ticks/count)
  }));
  return {w,h,frames,duration:ticks*10};
}

const unreadable='无法读取视频画面，请换用本机可播放的 MP4（推荐 H.264）。';
function waitFor(video,event,signal,set){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const done=error=>{
      clearTimeout(timer);
      signal.removeEventListener('abort',abort);
      video.removeEventListener(event,ready);
      video.removeEventListener('error',fail);
      if(error)reject(error);else resolve();
    };
    const ready=()=>done(),fail=()=>done(Error(unreadable)),abort=()=>done(signal.reason);
    const timer=setTimeout(fail,15000);
    signal.addEventListener('abort',abort);
    video.addEventListener(event,ready);
    video.addEventListener('error',fail);
    try{set();}catch(e){done(e);}
  });
}

export function clipUrl(file){
  return URL.createObjectURL(file.slice(0,file.size,'video/mp4'));
}
async function withVideo(file,signal,action){
  signal.throwIfAborted();
  const video=document.createElement('video'),url=clipUrl(file);
  video.muted=true;video.playsInline=true;video.preload='auto';
  try{
    await waitFor(video,'loadeddata',signal,()=>{video.src=url;});
    const {videoWidth:w,videoHeight:h,duration}=video;
    if(!w||!h||!Number.isFinite(duration)||duration<=0)throw Error(unreadable);
    if(w*h>33554432)throw Error('视频分辨率太高，请先缩小。');
    return await action(video,w,h);
  }finally{
    video.removeAttribute('src');video.load();URL.revokeObjectURL(url);
  }
}
export function readClip(file,signal){
  return withVideo(file,signal,(video,width,height)=>{
    const canvas=document.createElement('canvas');
    [canvas.width,canvas.height]=fitSize(width,height,96);
    canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
    const duration=Math.round(video.duration*1000)/1000;
    const clip={start:0,end:Math.min(10,duration),edge:480,fps:12};
    const row={kind:'mp4',width,height,duration,clip,thumb:canvas.toDataURL('image/jpeg',0.8)};
    clipPlan(row);
    return row;
  });
}

export async function verifyGif(blob,plan,signal){
  const error='动图校验失败，请缩短片段后重试。';
  if(typeof ImageDecoder!=='function'){
    const image=await createImageBitmap(blob);
    try{if(image.width!==plan.w||image.height!==plan.h)throw Error(error);}
    finally{image.close();}
    return;
  }
  const decoder=new ImageDecoder({type:'image/gif',data:blob.stream()});
  const close=()=>decoder.close();
  signal.addEventListener('abort',close);
  try{
    await decoder.tracks.ready;
    await decoder.completed;
    if(decoder.tracks.selectedTrack.frameCount!==plan.frames.length)throw Error(error);
    for(const frameIndex of [0,plan.frames.length-1]){
      signal.throwIfAborted();
      const {image}=await decoder.decode({frameIndex});
      try{if(image.displayWidth!==plan.w||image.displayHeight!==plan.h)throw Error(error);}
      finally{image.close();}
    }
  }finally{
    signal.removeEventListener('abort',close);
    if(!signal.aborted)close();
  }
}
export async function makeGif(row,signal,tick){
  const plan=clipPlan(row),{w,h,frames,duration}=plan;
  const blob=await withVideo(row.file,signal,async video=>{
    const canvas=document.createElement('canvas');
    canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d',{willReadFrequently:true,alpha:false});
    ctx.imageSmoothingQuality='high';
    const gif=gifWriter(w,h);
    for(const [i,{time,delay}] of frames.entries()){
      signal.throwIfAborted();
      if(time!==0)await waitFor(video,'seeked',signal,()=>{video.currentTime=time;});
      signal.throwIfAborted();
      ctx.drawImage(video,0,0,w,h);
      gif.push(ctx.getImageData(0,0,w,h).data,delay);
      tick(i+1,frames.length);
    }
    return gif.finish();
  });
  signal.throwIfAborted();
  await verifyGif(blob,plan,signal);
  signal.throwIfAborted();
  return {blob,w,h,size:blob.size,duration};
}
