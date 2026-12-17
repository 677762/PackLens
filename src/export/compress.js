import { pictureKind, browserPicture, fitSize } from '../core/pictures.js';
import { recover } from '../restore/detect.js';
import { readClip, verifyGif } from './clip.js';
import { gifWriter } from './gif.js';
import { gifDelays } from './animation.js';
import { browserPackage, fitsBrowser, planFiles, stem } from './create.js';
import { unsafePath } from '../core/policy.js';

export const levels={
  light:{quality:89,edge:3840,gif:720,colors:256,ratio:.82,video:2160},
  normal:{quality:76,edge:2048,gif:540,colors:128,ratio:.58,video:1280},
  strong:{quality:50,edge:1280,gif:360,colors:64,ratio:.32,video:854},
  target:{quality:91,edge:4096,gif:720,colors:256,ratio:.93,video:2160}
};

export function sizeLimit(value,unit){
  if(!Number.isFinite(value)||value<=0||!['KB','MB'].includes(unit))throw Error('请填写目标大小。');
  const bytes=Math.floor(value*(unit==='MB'?1000000:1000)+1e-7);
  if(bytes<1000||bytes>100000000000)throw Error('请填写 1 KB 到 100000 MB 之间的大小。');
  return bytes;
}
export function outputType(row,options){
  if(row.type!=='image')return row.type;
  if(row.kind==='jpg'||row.kind==='png'&&options.keepPng)return row.kind;
  return 'webp';
}
export function compressedName(row,options){
  let base=row.type==='zip'?row.label:stem(row.file.name);
  base=Array.from(base).slice(0,96).join('').replace(/[. ]+$/,'');
  const ext=outputType(row,options);
  const name=base+'-压缩.'+ext;
  return !base||unsafePath(name)||/[\\/]/.test(name)?'压缩结果.'+ext:name;
}
export function zipRow(files){
  const items=planFiles(files);
  const folders=new Set(items.map(i=>i.path.split('/')[0]));
  const label=items.length===1&&!items[0].path.includes('/')?items[0].file.name:folders.size===1?[...folders][0]:'文件合集';
  return {type:'zip',items,label,size:items.reduce((n,i)=>n+i.file.size,0),large:!fitsBrowser(items)};
}
export async function classify(item,signal){
  const file=item.file||item;
  if(/[\\/]/.test(item.path||file.webkitRelativePath||''))return null;
  const head=new Uint8Array(await file.slice(0,64).arrayBuffer());
  const kind=pictureKind(head),video=!kind&&head.length>=12&&String.fromCharCode(...head.slice(4,8))==='ftyp'&&
    !/^(qt  |M4A )$/.test(String.fromCharCode(...head.slice(8,12)));
  if(!video&&!['jpg','png','webp','gif','avif','bmp'].includes(kind))return null;
  const profile=await recover(file,{signal});
  if(profile.found)throw Error('包含附加压缩包，请用「解压分析」还原，避免转码丢失内容。');
  signal.throwIfAborted();
  if(video)return {file,kind:'mp4',size:file.size,type:'mp4',...await readClip(file,signal)};
  if(file.size>64*1024*1024)throw Error('单张图片或 GIF 请控制在 64 MiB 以内。');
  const meta=await browserPicture(file,{},signal);
  if(meta.multi&&kind!=='gif')throw Error('这种动图暂不支持直接压缩，请用「图片与视频转换」转成 MP4。');
  return {...meta,file,size:file.size,type:meta.multi?'gif':'image'};
}

export function checkGoal(row,options){
  if(options.limit&&row.size<=options.limit)throw Error('原文件已符合目标，无需压缩。');
}
export function checkResult(size,original,limit){
  if(limit&&size>limit)throw Error('无法压到指定大小，请放宽目标。');
  if(!size||size>=original)throw Error('压缩后没有变小，已保留原文件。');
}
export function videoPlan(row,options){
  const level=levels[options.mode],duration=row.duration;
  const budget=options.limit||Math.floor(row.size*level.ratio);
  const rate=Math.min(20000000,Math.floor((budget*.94-4096)*8/duration));
  if(!Number.isFinite(rate)||rate<48000)throw Error(options.limit?'目标太小，无法保留完整视频，请提高大小。':'视频已经很小，建议保留原文件。');
  const edge=Math.min(level.video,rate<150000?320:rate<350000?480:rate<800000?720:rate<1500000?960:rate<3500000?1280:2160);
  return {edge,rate,estimate:Math.ceil(rate*duration/8+4096)};
}

async function imageResult(row,options,signal){
  const preset=levels[options.mode],ext=outputType(row,options);
  const ceiling=options.limit||row.size-1;
  let edge=Math.min(preset.edge,Math.max(row.width,row.height)),out;
  const encode=quality=>browserPicture(row.file,{ext,quality,edge,color:'#ffffff'},signal,true);
  const attempts=options.limit?7:options.mode==='strong'?3:1;
  for(let i=0;i<attempts;i++){
    out=await encode(preset.quality);
    if(out.size<=ceiling)break;
    if(ext!=='png'&&options.limit){
      let lo=24,hi=preset.quality-1;
      out=await encode(lo);
      if(out.size<=ceiling){
        while(lo<hi){
          const q=Math.ceil((lo+hi)/2),test=await encode(q);
          if(test.size<=ceiling){out=test;lo=q;}else hi=q-1;
        }
        break;
      }
    }
    if(edge<=32)break;
    edge=Math.max(32,Math.floor(edge*Math.min(.82,.92*Math.sqrt(ceiling/out.size))));
    signal.throwIfAborted();
  }
  return out;
}

async function gifResult(row,options,signal,tick){
  if(typeof ImageDecoder!=='function')throw Error('请更新 Edge 或 Chrome 后再压缩动图。');
  const data=new Uint8Array(await row.file.arrayBuffer()),delays=gifDelays(data);
  if(delays.length<2||delays.length*row.width*row.height>1500000000)throw Error('动图帧数或尺寸异常，请先缩短动图。');
  const preset=levels[options.mode];
  let edge=Math.min(preset.gif,Math.max(row.width,row.height)),colors=preset.colors;
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
  for(let pass=0;pass<(options.limit?6:2);pass++){
    signal.throwIfAborted();
    const [w,h]=fitSize(row.width,row.height,edge);
    canvas.width=w;canvas.height=h;ctx.imageSmoothingQuality='high';
    const decoder=new ImageDecoder({data,type:'image/gif',preferAnimation:true});
    const close=()=>decoder.close();
    signal.addEventListener('abort',close,{once:true});
    let blob;
    try{
      await decoder.tracks.ready;
      const track=decoder.tracks.selectedTrack;
      if(track.frameCount!==delays.length)throw Error('动图帧数不完整。');
      const writer=gifWriter(w,h,{alpha:true,colors,repeat:track.repetitionCount,preserveTiming:true});
      for(let i=0;i<delays.length;i++){
        signal.throwIfAborted();
        const {image}=await decoder.decode({frameIndex:i});
        try{
          ctx.clearRect(0,0,w,h);ctx.drawImage(image,0,0,w,h);
          writer.push(ctx.getImageData(0,0,w,h).data,delays[i]/10);
        }finally{image.close();}
        tick(i+1,delays.length);
        if(i%8===7)await new Promise(r=>setTimeout(r,0));
      }
      blob=writer.finish();
    }finally{
      signal.removeEventListener('abort',close);
      if(!signal.aborted)close();
    }
    const limit=options.limit||row.size-1;
    if(blob.size<=limit){
      await verifyGif(blob,{w,h,frames:delays},signal);
      return {blob,w,h,size:blob.size};
    }
    if(!options.limit&&options.mode==='light')break;
    if(edge<=32&&colors===32)break;
    colors=Math.max(32,colors/2);
    edge=Math.min(edge,Math.max(32,Math.floor(edge*Math.min(.86,.93*Math.sqrt(limit/blob.size)))));
  }
  throw Error(options.limit?'动图无法压到指定大小，请放宽目标。':'动图没有变小，可试试极限压缩或转为 MP4。');
}

export async function compressBlob(row,options,signal,tick=()=>{}){
  checkGoal(row,options);
  signal.throwIfAborted();
  let result;
  if(row.type==='zip'){
    const blob=await browserPackage(row.items,null,false,signal,n=>tick(n,row.size));
    result={blob,size:blob.size};
  }else if(row.type==='gif')result=await gifResult(row,options,signal,tick);
  else if(row.type==='image')result=await imageResult(row,options,signal);
  else throw Error('请使用桌面版压缩 MP4。');
  signal.throwIfAborted();
  checkResult(result.size,row.size,options.limit);
  return result;
}
