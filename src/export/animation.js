import { fitSize } from '../core/pictures.js';

// One silent AVC track. Times are integer milliseconds, including the last frame.
const text=s=>new TextEncoder().encode(s);
const zero=n=>new Uint8Array(n);
const u16=n=>Uint8Array.of(n>>>8,n);
const u32=n=>Uint8Array.of(n>>>24,n>>>16,n>>>8,n);
function join(...parts){
  const out=zero(parts.reduce((n,p)=>n+p.length,0));
  let i=0;
  for(const p of parts){out.set(p,i);i+=p.length;}
  return out;
}
function box(type,...parts){
  const size=8+parts.reduce((n,p)=>n+p.length,0);
  return join(u32(size),text(type),...parts);
}
const full=(type,flags,...parts)=>box(type,u32(flags),...parts);
function table(values){
  const a=zero(values.length*4),v=new DataView(a.buffer);
  values.forEach((n,i)=>v.setUint32(i*4,n));
  return a;
}
export function movieBlob({width,height,avcc,samples,cycles}){
  if(![1,2,3,5,10].includes(cycles)||!samples[0]?.key||!avcc?.length||avcc[0]!==1)
    throw Error('视频缺少可播放的首帧或编码参数。');
  const sizes=[],sync=[],times=[];
  let duration=0,bytes=0;
  for(let i=0;i<cycles;i++){
    for(const s of samples){
      if(!Number.isInteger(s.ms)||s.ms<1||!s.data.length)throw Error('动图帧或显示时间无效。');
      if(s.key)sync.push(sizes.length+1);
      sizes.push(s.data.length);duration+=s.ms;bytes+=s.data.length;
      if(times.at(-1)===s.ms)times[times.length-2]++;
      else times.push(1,s.ms);
    }
  }
  if(bytes>240*1024*1024||duration>86400000)throw Error('视频过大或过长，请降低尺寸或减少播放次数。');
  const matrix=table([65536,0,0,0,65536,0,0,0,1<<30]);
  const clock=join(zero(8),u32(1000),u32(duration));
  const ftyp=box('ftyp',text('isom'),u32(512),text('isomiso2avc1mp41'));
  const mvhd=full('mvhd',0,clock,u32(65536),u16(256),zero(10),matrix,zero(24),u32(2));
  const tkhd=full('tkhd',7,zero(8),u32(1),zero(4),u32(duration),zero(16),matrix,u32(width*65536),u32(height*65536));
  const mdhd=full('mdhd',0,clock,u16(0x55c4),zero(2));
  const hdlr=full('hdlr',0,zero(4),text('vide'),zero(12),text('Video\0'));
  const dinf=box('dinf',full('dref',0,u32(1),full('url ',1)));
  const entry=box('avc1',zero(6),u16(1),zero(16),u16(width),u16(height),
    u32(72*65536),u32(72*65536),zero(4),u16(1),zero(32),u16(24),u16(65535),box('avcC',avcc));
  const stsd=full('stsd',0,u32(1),entry);
  const stts=full('stts',0,u32(times.length/2),table(times));
  const stss=full('stss',0,u32(sync.length),table(sync));
  const stsc=full('stsc',0,u32(1),u32(1),u32(sizes.length),u32(1));
  const stsz=full('stsz',0,u32(0),u32(sizes.length),table(sizes));
  // Place the index first so the file is seekable without downloading the entire movie.
  function index(offset){
    const stco=full('stco',0,u32(1),u32(offset));
    const stbl=box('stbl',stsd,stts,stss,stsc,stsz,stco);
    const minf=box('minf',full('vmhd',1,zero(8)),dinf,stbl);
    return box('moov',mvhd,box('trak',tkhd,box('mdia',mdhd,hdlr,minf)));
  }
  const moov=index(ftyp.length+index(0).length+8);
  const cycle=new Blob(samples.map(s=>s.data));
  const blob=new Blob([ftyp,moov,u32(bytes+8),text('mdat'),...Array(cycles).fill(cycle)],{type:'video/mp4'});
  return {blob,size:blob.size,w:width,h:height,duration,frames:sizes.length};
}

// Browsers can clamp a 10 ms GIF delay to 100 ms. Respect explicit non-zero delays.
export function gifDelays(data){
  const palette=b=>b&128?6<<(b&7):0;
  const delays=[];
  let i=13+palette(data[10]),ms=0;
  while(i<data.length){
    const tag=data[i++];
    if(tag===59)return delays;
    if(tag===33){
      const label=data[i++];
      if(label===249&&data[i]===4)ms=10*(data[i+2]+256*data[i+3]);
    }else if(tag===44){
      i+=10+palette(data[i+8]);
      delays.push(ms);ms=0;
      if(delays.length>6000)throw Error('动图超过 6000 帧，请缩短后重试。');
    }else throw Error('GIF 数据不完整，无法转换视频。');
    while(i<data.length&&data[i])i+=1+data[i];
    i++;
  }
  throw Error('GIF 缺少结束标记，请重新选择完整的动图。');
}
export function moving(row){
  return !!row?.multi&&['gif','webp','png'].includes(row.kind);
}
export function animationSize(w,h,edge){
  const cap=Math.min(3840,edge||3840,Math.floor(Math.max(w,h)*Math.sqrt(8294400/(w*h))));
  let [x,y]=fitSize(w,h,cap);
  // AVC encoders commonly need both sides to be at least one macroblock.
  const scale=Math.max(1,16/Math.max(x,y));
  x=Math.round(x*scale);y=Math.round(y*scale);
  return {width:Math.max(16,x+(x%2)),height:Math.max(16,y+(y%2)),x,y};
}
async function settings(width,height,quality){
  const pixels=width*height;
  const level=pixels<=360000?'1f':pixels<=2073600?'2a':'33';
  const config={codec:'avc1.4200'+level,width,height,framerate:30,latencyMode:'quality',
    bitrate:Math.round(Math.min(48000000,Math.max(256000,pixels*(1+quality*quality/1500)))),avc:{format:'avc'}};
  for(const hardwareAcceleration of ['prefer-software','no-preference']){
    const option={...config,hardwareAcceleration};
    if((await VideoEncoder.isConfigSupported(option)).supported)return option;
  }
  throw Error('本机不支持这个视频尺寸，请缩小长边后再试。');
}
export function canAnimate(){
  return typeof ImageDecoder==='function'&&typeof VideoEncoder==='function'&&typeof VideoFrame==='function';
}

// Reopen through the playback engine and decode both ends before allowing export.
async function verify(movie,signal){
  const url=URL.createObjectURL(movie.blob),v=document.createElement('video');
  v.muted=true;v.preload='auto';v.playsInline=true;
  try{
    await new Promise((resolve,reject)=>{
      const fail=()=>finish(Error('视频回读失败，请尝试缩小尺寸。'));
      const abort=()=>finish(signal.reason);
      const timer=setTimeout(fail,15000);
      function finish(error){
        clearTimeout(timer);signal.removeEventListener('abort',abort);
        v.onloadeddata=v.onseeked=v.onerror=null;
        if(error)reject(error);else resolve();
      }
      v.onerror=()=>finish(Error('转换的视频无法播放，未保存。'));
      v.onloadeddata=()=>{
        if(v.videoWidth!==movie.w||v.videoHeight!==movie.h||!Number.isFinite(v.duration)||
           Math.abs(v.duration*1000-movie.duration)>3)return finish(Error('视频时长或尺寸与动图不符，未保存。'));
        v.onseeked=()=>finish();
        v.currentTime=(movie.duration-1)/1000;
      };
      signal.addEventListener('abort',abort,{once:true});
      v.src=url;
    });
  }finally{
    v.pause();v.removeAttribute('src');v.load();URL.revokeObjectURL(url);
  }
}

export async function makeMovie(row,options,signal,tick){
  if(!moving(row))throw Error('请选择会动的 GIF、WebP 或 PNG。');
  if(!canAnimate())throw Error('当前环境不支持视频转换，请更新 Edge WebView2 或使用新版 Chrome。');
  const {width,height,x,y}=animationSize(row.width,row.height,options.edge);
  const config=await settings(width,height,options.quality);
  const data=new Uint8Array(await row.file.arrayBuffer());
  signal.throwIfAborted();
  const delays=row.kind==='gif'?gifDelays(data):null;
  const decoder=new ImageDecoder({type:'image/'+row.kind,data,preferAnimation:true});
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{alpha:false});
  ctx.imageSmoothingQuality='high';
  const samples=[],times=[];
  let encoder,avcc,problem,bytes=0,elapsed=0,lastKey=-3000;
  const close=()=>{
    if(encoder&&encoder.state!=='closed')encoder.close();
    decoder.close();
  };
  signal.addEventListener('abort',close,{once:true});
  try{
    await decoder.tracks.ready;
    const count=decoder.tracks.selectedTrack?.frameCount;
    if(!(count>=2)||delays&&delays.length!==count)throw Error('没有读到完整的动图帧，无法保存视频。');
    if(count>6000||row.width*row.height*count>4000000000)throw Error('这张动图帧数或总像素过多，请先缩短动图。');
    encoder=new VideoEncoder({
      output(chunk,meta){
        if(problem)return;
        if(meta.decoderConfig?.description){
          const next=new Uint8Array(meta.decoderConfig.description);
          if(avcc&&(next.length!==avcc.length||next.some((v,i)=>v!==avcc[i]))){
            problem=Error('视频参数在转换过程中发生变化，请降低画质后重试。');return;
          }
          avcc=next.slice();
        }
        const slot=times[samples.length];
        if(!slot||slot.timestamp!==chunk.timestamp){problem=Error('视频帧顺序异常，未保存。');return;}
        bytes+=chunk.byteLength;
        if(bytes*options.cycles>240*1024*1024){problem=Error('视频超过 240 MiB，请缩小尺寸或减少播放次数。');return;}
        const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);
        samples.push({data,ms:slot.ms,key:chunk.type==='key'});
      },
      error(){problem=Error('本机视频编码失败，请缩小长边或降低画质后重试。');}
    });
    encoder.configure(config);
    for(let i=0;i<count;i++){
      signal.throwIfAborted();
      if(problem)throw problem;
      const {image}=await decoder.decode({frameIndex:i,completeFramesOnly:true});
      try{
        const ms=delays?.[i]||Math.max(1,Math.round((image.duration||100000)/1000));
        const timestamp=elapsed*1000;
        times.push({timestamp,ms});
        ctx.fillStyle=options.color;ctx.fillRect(0,0,width,height);
        ctx.drawImage(image,Math.floor((width-x)/2),Math.floor((height-y)/2),x,y);
        const frame=new VideoFrame(canvas,{timestamp,duration:ms*1000});
        const keyFrame=elapsed-lastKey>=2000;
        if(keyFrame)lastKey=elapsed;
        try{encoder.encode(frame,{keyFrame});}finally{frame.close();}
        elapsed+=ms;
      }finally{image.close();}
      // Bound the native encoder queue and allow cancellation on long animations.
      if(encoder.encodeQueueSize>=5)await encoder.flush();
      if(i%8===0||i+1===count)tick?.(i+1,count);
    }
    await encoder.flush();
    signal.throwIfAborted();
    if(problem)throw problem;
    if(samples.length!==count)throw Error('视频编码丢帧，未保存。');
    const movie=movieBlob({width,height,avcc,samples,cycles:options.cycles});
    await verify(movie,signal);
    return movie;
  }catch(e){
    signal.throwIfAborted();
    throw problem||(e instanceof DOMException?Error('动图解码失败，请检查文件或更新浏览器。'):e);
  }finally{
    signal.removeEventListener('abort',close);close();canvas.width=canvas.height=0;
  }
}
