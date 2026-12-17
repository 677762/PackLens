import { check, crc32, matches, readRange, view } from '../core/bytes.js';
import { limits } from '../core/policy.js';
import { signatureOf } from '../formats/signatures.js';
import { dimensions, mimeType } from '../viewers/media.js';

export const coverTypes=[
  {ext:'png',kind:'png',label:'PNG',signature:'PNG'},
  {ext:'jpg',kind:'jpeg',label:'JPG',signature:'JPEG'},
  {ext:'webp',kind:'webp',label:'WebP',signature:'WebP'},
  {ext:'gif',kind:'gif',label:'GIF',signature:'GIF'},
  {ext:'mp4',kind:'mp4',label:'MP4',signature:'MP4'}
].map(t=>({...t,mime:t.ext==='mp4'?'video/mp4':mimeType(t.kind)}));

export function coverType(data){
  const signature=matches(data,[102,116,121,112],4)?'MP4':signatureOf(data);
  const type=coverTypes.find(t=>t.signature===signature);
  check(type,'COVER','请使用 PNG、JPG、WebP、GIF 或 MP4 封面。');
  return type;
}
function pngEnd(b,v){
  let image=false;
  for(let i=8;i+12<=b.length;){
    const end=i+12+v.getUint32(i),tag=v.getUint32(i+4);
    if(end>b.length||crc32(b.subarray(i+4,end-4))!==v.getUint32(end-4))return false;
    if(tag===0x49444154)image=true;
    if(tag===0x49454e44)return image&&end===i+12&&end===b.length;
    i=end;
  }
}
// Walk marker lengths to skip embedded EXIF thumbnails. Only the outer EOI may end a cover.
function jpegEnd(b,v){
  let i=2,scan=false,hasScan=false;
  while(i<b.length){
    if(scan)i=b.indexOf(255,i);
    if(i<0||b[i]!==255)return false;
    while(b[i]===255)i++;
    const tag=b[i++];
    if(scan&&(tag===0||(tag>=208&&tag<=215)))continue;
    if(tag===217)return hasScan&&i===b.length;
    if(tag===216||!tag||i+2>b.length)return false;
    const size=v.getUint16(i);
    if(size<2)return false;
    i+=size;scan=tag===218;hasScan||=scan;
  }
}
function gifEnd(b,v){
  const palette=flag=>flag&128?6<<(flag&7):0;
  let i=13+palette(b[10]),frames=0;
  while(i<b.length){
    const tag=b[i++];
    if(tag===59)return frames>0&&i===b.length;
    if(tag===33)i++;
    else if(tag===44&&i+10<=b.length){
      if(v.getUint16(i+4,true)*v.getUint16(i+6,true)>limits.pixels)return false;
      frames++;i+=10+palette(b[i+8]);
    }else return false;
    while(i<b.length&&b[i])i+=b[i]+1;
    i++;
  }
}
function webpEnd(b,v){
  if(v.getUint32(4,true)+8!==b.length)return false;
  let i=12,image=false;
  while(i+8<=b.length){
    const length=v.getUint32(i+4,true);
    if([0x56503820,0x5650384c,0x414e4d46].includes(v.getUint32(i)))image=true;
    i+=8+length+(length&1);
  }
  return image&&i===b.length;
}
// Require a bounded, self-contained movie. Size-zero boxes would swallow the appended archive.
function movieEnd(b,v){
  if(v.getUint32(0)<16)return false;
  let i=0,moov=false,mdat=false;
  while(i+8<=b.length){
    const tag=v.getUint32(i+4);
    let n=v.getUint32(i);
    if(n===1&&i+16<=b.length){
      n=Number(v.getBigUint64(i+8));
      if(n<16)return false;
    }
    if(n<8||n>b.length-i)return false;
    moov||=tag===0x6d6f6f76;mdat||=tag===0x6d646174;
    i+=n;
  }
  return moov&&mdat&&i===b.length;
}
export async function coverBytes(file){
  check(file.size>=14&&file.size<=1536*1024,'COVER','请使用不超过 1.5 MiB 的完整封面文件。');
  const data=await readRange(file,0,file.size),{kind}=coverType(data);
  if(kind!=='mp4'){
    const [w,h]=dimensions(kind,data)||[];
    check(w&&h&&w*h<=limits.pixels,'COVER','封面不完整或超过 800 万像素。');
  }
  const valid={png:pngEnd,jpeg:jpegEnd,webp:webpEnd,gif:gifEnd,mp4:movieEnd};
  check(valid[kind](data,view(data)),'COVER','封面损坏或已附带数据，请选择完整的原文件。');
  return data;
}
export function withCover(cover,archive){
  return cover?new Blob([cover,archive],{type:coverType(cover).mime}):archive;
}
