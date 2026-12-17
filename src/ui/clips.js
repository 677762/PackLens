import { $ } from './explorer.js';
import { clipUrl, clipPlan, makeGif } from '../export/clip.js';

export function isClip(row){return row?.kind==='mp4';}

export function clipControls(update){
  const video=$('clipSource'),start=$('clipStart'),end=$('clipEnd'),edge=$('clipEdge'),fps=$('clipFps');
  let row,source,previewURL,cache;
  function clearPreview(){
    if(previewURL)URL.revokeObjectURL(previewURL);
    previewURL=null;
  }
  function clear(){
    clearPreview();
    if(source){
      video.pause();video.removeAttribute('src');video.load();
      URL.revokeObjectURL(source);
    }
    video.hidden=true;row=source=cache=null;
  }
  function load(){
    start.value=Number.isFinite(row.clip.start)?row.clip.start:'';
    end.value=Number.isFinite(row.clip.end)?row.clip.end:'';
    edge.value=row.clip.edge;fps.value=row.clip.fps;
    start.max=end.max=row.duration;
  }
  function display(current){
    const active=isClip(current);
    $('picOptions').hidden=active;$('clipOptions').hidden=!active;
    $('picBeforeLabel').textContent=active?'原视频':'原图';
    $('picBefore').hidden=active;
    if(!active){clear();return;}
    if(current!==row){
      clear();row=current;
      source=clipUrl(row.file);video.src=source;video.hidden=false;
      load();
    }
    const text=row.duration>10&&row.clip.start===0&&row.clip.end===10?'，已选前 10 秒':'';
    $('clipRange').textContent='全长 '+row.duration+' 秒'+text+'。拖动原视频的进度条选取片段，最长 30 秒。';
    const note=$('clipNotice');
    try{
      const plan=clipPlan(row);
      note.classList.remove('problem');
      note.textContent='已选 '+plan.duration/1000+' 秒 · '+plan.w+' × '+plan.h+' · '+plan.frames.length+' 帧';
    }catch(e){
      note.classList.add('problem');note.textContent=e.message;
    }
  }
  function change(){
    row.clip={start:start.valueAsNumber,end:end.valueAsNumber,edge:Number(edge.value),fps:Number(fps.value)};
    cache=null;
    update();
  }
  for(const element of [start,end,edge,fps])element.oninput=change;
  function mark(input){
    video.pause();
    input.value=Math.min(row.duration,Math.round(video.currentTime*1000)/1000);
    change();
  }
  $('clipFrom').onclick=()=>mark(start);
  $('clipTo').onclick=()=>mark(end);
  $('clipReset').onclick=()=>{
    start.value=0;end.value=Math.min(10,row.duration);edge.value='480';fps.value='12';
    video.pause();video.currentTime=0;change();
  };
  async function encode(target,signal,tick){
    const options=target.clip;
    if(cache?.row===target&&cache.options===options)return cache.result;
    const result=await makeGif(target,signal,tick);
    signal.throwIfAborted();
    if(row===target&&target.clip===options)cache={row,options,result};
    return result;
  }
  function show(blob){
    clearPreview();
    previewURL=URL.createObjectURL(blob);
    $('picAfter').src=previewURL;
  }
  return {clear,clearPreview,display,encode,show};
}
