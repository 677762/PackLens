import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

function chunk(key,data){
  const out=Buffer.alloc(data.length+12);
  out.writeUInt32BE(data.length);out.write(key,4);data.copy(out,8);
  out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);return out;
}
function pixel(x,y){
  const d=Math.hypot(x-66,y-66);
  if(x>=77 && y>=77 && Math.abs(x-y)<10 && x+y<184 || Math.hypot(x-91,y-91)<7)return [112,235,203];
  if(d<21)return d>=14?[112,235,203]:[25,33,51];
  if(d<24)return [25,33,51];
  const a=Math.abs(x-45);
  if(a<40 && Math.abs(y-26)<21-a*.525)return x>y+16&&x<y+24?[244,246,255]:[173,157,255];
  if(a<40&&a>2&&y>51-a*.525&&y<92-a*.525)return x<45?[112,98,219]:[75,64,168];
}
function png(n){
  const hdr=Buffer.alloc(13);
  hdr.writeUInt32BE(n);hdr.writeUInt32BE(n,4);hdr[8]=8;hdr[9]=6;
  const data=Buffer.alloc(n*(4*n+1));
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    let r=0,g=0,b=0,c=0;
    for(let y=0;y<4;y++)for(let x=0;x<4;x++){
      const p=pixel((i+(x+.5)/4)*100/n,(j+(y+.5)/4)*100/n);
      if(p){r+=p[0];g+=p[1];b+=p[2];c++;}
    }
    if(c)data.set([r/c,g/c,b/c,Math.round(c*255/16)],j*(4*n+1)+1+i*4);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',hdr),chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))]);
}
const sizes=[16,24,32,48,64,128,256],imgs=sizes.map(png);
const header=Buffer.alloc(6+16*sizes.length);header[2]=1;header[4]=sizes.length;
let offset=header.length;
for(const [i,img] of imgs.entries()){
  const p=6+i*16;header[p]=header[p+1]=sizes[i]%256;header[p+4]=1;header[p+6]=32;
  header.writeUInt32LE(img.length,p+8);header.writeUInt32LE(offset,p+12);offset+=img.length;
}
writeFileSync(new URL('../windows/PackLens.ico',import.meta.url),Buffer.concat([header,...imgs]));
