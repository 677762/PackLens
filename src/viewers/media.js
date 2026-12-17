import { view, matches } from '../core/bytes.js';
import { limits } from '../core/policy.js';

const codecs={png:'image/png',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',
  ogg:'audio/ogg',mp3:'audio/mpeg',wav:'audio/wav'};
export function mimeType(kind){return codecs[kind]||'application/octet-stream';}
export function dimensions(kind,data){
  const v=view(data),n=data.length;
  if(kind==='png' && n>=33 && matches(data,[137,80,78,71,13,10,26,10]) &&
    v.getUint32(8)===13 && v.getUint32(12)===0x49484452)return [v.getUint32(16),v.getUint32(20)];
  if(kind==='gif' && n>=14 && matches(data,[71,73,70,56]) && (data[4]===55||data[4]===57) &&
    data[5]===97 && data[n-1]===59)return [v.getUint16(6,true),v.getUint16(8,true)];
  if(kind==='jpeg' && matches(data,[255,216,255])){
    let p=2;
    while(p+4<=n && data[p++]===255){
      while(data[p]===255)p++;
      const tag=data[p++];
      if(tag===218||tag===217||p+2>n)break;
      const size=v.getUint16(p);
      if(size<2 || p+size>n)break;
      if(size>=8 && tag>=192 && tag<=207 && ![196,200,204].includes(tag))return [v.getUint16(p+5),v.getUint16(p+3)];
      p+=size;
    }
  }
  if(kind==='webp' && n>=26 && v.getUint32(0)===0x52494646 && v.getUint32(8)===0x57454250 &&
    v.getUint32(4,true)+8<=n && v.getUint32(16,true)<=n-20){
    const tag=v.getUint32(12);
    if(tag===0x56503858 && n>=30)return [1+(v.getUint32(24,true)&0xffffff),1+(v.getUint32(26,true)>>>8)];
    if(tag===0x5650384c && data[20]===47)return [1+(v.getUint32(21,true)&16383),1+((v.getUint32(21,true)>>>14)&16383)];
    if(tag===0x56503820 && n>=30 && matches(data,[157,1,42],23))return [v.getUint16(26,true)&16383,v.getUint16(28,true)&16383];
  }
}
export function mediaInfo(kind,data){
  const [w,h]=dimensions(kind,data)||[];
  if(w && h){
    if(w>8192||h>8192||w*h>limits.pixels)return {kind:'binary',info:'图片尺寸超出 800 万像素或 8192 边长限制。'};
    return {kind,info:w+' × '+h+' px',mime:codecs[kind]};
  }
  const v=view(data);
  if(kind==='wav' && data.length>=44 && v.getUint32(0)===0x52494646 && v.getUint32(8)===0x57415645)return {kind,info:'WAV 音频'};
  if(kind==='ogg' && data.length>=28 && v.getUint32(0)===0x4f676753 && !data[4]){
    const p=27+data[26];
    if(matches(data,[1,118,111,114,98,105,115],p)||matches(data,[79,112,117,115,72,101,97,100],p))return {kind,info:'OGG 音频'};
  }
  if(kind==='mp3'){
    let p=0;
    if(matches(data,[73,68,51]) && data.length>=10){
      if(data.subarray(6,10).some(n=>n>127))return;
      p=10+data.subarray(6,10).reduce((v,b)=>v*128+b,0);
    }
    const b=data[p+1],c=data[p+2];
    if(p+4<=data.length && data[p]===255 && (b&224)===224 && (b&24)!==8 && (b&6)===2 &&
       c>=16 && c<240 && (c&12)!==12)return {kind,info:'MP3 音频'};
  }
}
