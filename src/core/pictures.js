import { matches, view } from './bytes.js';
import { signatureOf } from '../formats/signatures.js';
import { dimensions } from '../viewers/media.js';

export const pictureTypes={
  mp4:['MP4','动图转视频，保留动作'],
  jpg:['JPG','照片通用，方便分享'],png:['PNG','截图、透明背景，画面清晰'],webp:['WebP','适合网页，通常更小'],
  ico:['ICO','Windows 桌面图标'],gif:['GIF','静态小图，最多 256 色'],bmp:['BMP','兼容旧软件，文件较大'],
  tiff:['TIFF','印刷、存档'],avif:['AVIF','高效压缩照片'],heic:['HEIC','苹果设备常用']
};
export const basicOutputs=['jpg','png','webp','ico','bmp'];
export function pictureKind(b){
  const known={JPEG:'jpg',GIF:'gif',PNG:'png',WebP:'webp'}[signatureOf(b)];
  if(known)return known;
  if(matches(b,[66,77]))return 'bmp';
  if(matches(b,[0,0,1,0])&&b.length>=22&&view(b).getUint16(4,true))return 'ico';
  if(matches(b,[73,73,42,0])||matches(b,[77,77,0,42]))return 'tiff';
  if(matches(b,[102,116,121,112],4)){
    const brand=String.fromCharCode(...b.subarray(8,12));
    if(['avif','avis'].includes(brand))return 'avif';
    if(['heic','heix','hevc','hevx','mif1','msf1'].includes(brand))return 'heic';
  }
  return '';
}
export function pictureName(name,ext){
  if(!Object.hasOwn(pictureTypes,ext))throw Error('请选择图片格式。');
  let stem=name.replace(/^(.+)\.[^.]+$/,'$1').replace(/[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,'_');
  stem=Array.from(stem).slice(0,100).join('').trim().replace(/[. ]+$/,'')||'图片';
  if(/^(con(in\$|out\$)?|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i.test(stem))stem='_'+stem;
  return stem+'.'+ext;
}
export function fitSize(w,h,max){
  const scale=max?Math.min(1,max/Math.max(w,h)):1;
  return [Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale))];
}
export function bitmapBlob(w,h,rgba){
  const row=(w*3+3)&~3;
  const out=new Uint8Array(54+row*h),v=view(out);
  out.set([66,77]);
  for(const [key,value] of [[2,out.length],[10,54],[14,40],[18,w],[22,h],[34,out.length-54]])v.setUint32(key,value,true);
  v.setUint16(26,1,true);v.setUint16(28,24,true);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const a=4*(y*w+x),b=54+(h-1-y)*row+3*x;
    out[b]=rgba[a+2];out[b+1]=rgba[a+1];out[b+2]=rgba[a];
  }
  return new Blob([out],{type:'image/bmp'});
}
export function iconBlob(side,png){
  const head=new Uint8Array(22),v=view(head);
  head.set([0,0,1,0,1,0,side%256,side%256,0,0,1,0,32,0]);
  v.setUint32(14,png.size,true);v.setUint32(18,22,true);
  return new Blob([head,png],{type:'image/x-icon'});
}
export function frameWarning(kind,b){
  const v=view(b);
  if(kind==='webp')return v.getUint32(12)===0x56503858&&!!(b[20]&2);
  if(kind==='avif')return String.fromCharCode(...b.subarray(8,12))==='avis';
  if(kind==='png'){
    for(let i=8;i+12<=b.length;i+=v.getUint32(i)+12){
      if(v.getUint32(i+4)===0x6163544c)return true;
      if(v.getUint32(i+4)===0x49444154)return false;
    }
  }
  if(kind!=='gif')return false;
  const palette=f=>f&128?6<<(f&7):0;
  let i=13+palette(b[10]),images=0;
  while(i<b.length){
    const tag=b[i++];
    if(tag===59)return false;
    if(tag===33)i++;
    else if(tag===44){
      if(++images>1)return true;
      i+=10+palette(b[i+8]);
    }else return true;
    while(i<b.length&&b[i])i+=b[i]+1;
    i++;
  }
  return true;
}
function checkSize(w,h){
  if(!w||!h||w*h>40000000||Math.max(w,h)>16384)throw Error('图片太大或尺寸无效，请使用 4000 万像素以内的图片。');
}
function canvas(w,h){
  const c=document.createElement('canvas');
  c.width=w;c.height=h;
  return c;
}
function thumbnail(image,side){
  const [w,h]=fitSize(image.width,image.height,side),c=canvas(w,h);
  c.getContext('2d').drawImage(image,0,0,w,h);
  return c.toDataURL('image/png');
}
function transparent(image){
  // Read small bands instead of allocating a second full-resolution pixel array.
  const band=canvas(image.width,Math.min(128,image.height));
  const ctx=band.getContext('2d',{willReadFrequently:true});
  try{
    for(let y=0;y<image.height;y+=band.height){
      const h=Math.min(band.height,image.height-y);
      ctx.clearRect(0,0,band.width,h);
      ctx.drawImage(image,0,y,band.width,h,0,0,band.width,h);
      const pixels=ctx.getImageData(0,0,band.width,h).data;
      for(let a=3;a<pixels.length;a+=4)if(pixels[a]!==255)return true;
    }
    return false;
  }finally{band.width=band.height=0;}
}
function encode(c,ext,quality){
  const mime='image/'+(ext==='jpg'?'jpeg':ext);
  return new Promise((resolve,reject)=>c.toBlob(
    blob=>blob&&blob.type===mime?resolve(blob):reject(Error('浏览器无法输出此格式，请换一种。')),mime,quality/100));
}
async function decode(file){
  try{return await createImageBitmap(file);}
  catch{throw Error('无法打开这张图片，文件可能损坏，或当前浏览器不支持此格式。');}
}

// Standalone HTML and Windows installations without optional codecs share this path.
export async function browserPicture(file,options,signal,save=false){
  const data=new Uint8Array(await file.arrayBuffer()),kind=pictureKind(data),ext=options.ext;
  if(!kind||['tiff','heic'].includes(kind))throw Error('当前环境不支持这种图片，请使用带扩展组件的桌面版。');
  const size=dimensions(kind==='jpg'?'jpeg':kind,data);
  if(size)checkSize(...size);
  if(kind==='bmp'&&data.length>=26)checkSize(view(data).getUint32(18,true),Math.abs(view(data).getInt32(22,true)));
  const multi=frameWarning(kind,data);
  if(save&&multi&&!options.first)throw Error('请先确认只保存第一帧。');
  signal.throwIfAborted();
  const image=await decode(new Blob([data]));
  try{
    const {width,height}=image;
    checkSize(width,height);
    const meta={kind,width,height,multi};
    if(!ext){
      meta.thumb=thumbnail(image,64);
      meta.alpha=kind!=='jpg'&&transparent(image);
      return meta;
    }
    const [x,y]=fitSize(width,height,options.edge),ico=ext==='ico';
    const w=ico?options.side:x,h=ico?options.side:y;
    const c=canvas(w,h),ctx=c.getContext('2d');
    try{
      if(options.flatten||ext==='jpg'||ext==='bmp'){
        ctx.fillStyle=options.color;ctx.fillRect(0,0,w,h);
      }
      const scale=Math.min(w/width,h/height);
      const dx=ico?Math.max(1,Math.round(width*scale)):w,dy=ico?Math.max(1,Math.round(height*scale)):h;
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(image,Math.floor((w-dx)/2),Math.floor((h-dy)/2),dx,dy);
      signal.throwIfAborted();
      const blob=ico?iconBlob(w,await encode(c,'png')):ext==='bmp'?bitmapBlob(w,h,ctx.getImageData(0,0,w,h).data):
        await encode(c,ext,options.quality);
      if(pictureKind(new Uint8Array(await blob.slice(0,64).arrayBuffer()))!==ext)throw Error('输出格式不匹配。');
      const check=await decode(blob);
      try{
        if(check.width!==w||check.height!==h)throw Error('输出尺寸校验失败。');
        if(!save){meta.before=thumbnail(image,640);meta.after=thumbnail(check,640);}
        return {...meta,w,h,size:blob.size,blob};
      }finally{check.close();}
    }finally{c.width=c.height=0;}
  }finally{image.close();}
}
