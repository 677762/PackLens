// GIF89a, full frames with optional binary transparency. Quantize one frame at a time, keeping no decoded video.
function indexed(rgba,colors,alpha){
  const bins=new Uint32Array(32768),sum=new Uint32Array(32768*3),used=[];
  const pixels=new Uint16Array(rgba.length/4);
  for(let i=0,j=0;i<rgba.length;i+=4,j++){
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2],k=(r>>3)<<10|(g>>3)<<5|b>>3;
    if(alpha&&rgba[i+3]<128){pixels[j]=65535;continue;}
    if(!bins[k]++)used.push(k);
    pixels[j]=k;
    sum[k*3]+=r;sum[k*3+1]+=g;sum[k*3+2]+=b;
  }
  // Split the most prominent color range at its weighted mean.
  function region(keys){
    let loR=31,loG=31,loB=31,hiR=0,hiG=0,hiB=0,n=0,r=0,g=0,b=0;
    for(const k of keys){
      const a=k>>10,c=(k>>5)&31,d=k&31;
      loR=Math.min(loR,a);hiR=Math.max(hiR,a);
      loG=Math.min(loG,c);hiG=Math.max(hiG,c);
      loB=Math.min(loB,d);hiB=Math.max(hiB,d);
      n+=bins[k];r+=sum[k*3];g+=sum[k*3+1];b+=sum[k*3+2];
    }
    const range=Math.max(hiR-loR,hiG-loG,hiB-loB);
    const shift=range===hiG-loG?5:range===hiR-loR?10:0;
    const mean=(shift===5?g:shift===10?r:b)/n;
    const hi=shift===5?hiG:shift===10?hiR:hiB;
    return {keys,shift,cut:Math.min(hi-1,Math.floor(mean/8)),score:range*Math.sqrt(n),rgb:[Math.round(r/n),Math.round(g/n),Math.round(b/n)]};
  }
  const groups=used.length?[region(used)]:[];
  while(groups.length&&groups.length<colors-Number(alpha)){
    let best=0;
    for(let j=1;j<groups.length;j++)if(groups[j].score>groups[best].score)best=j;
    const {keys,shift,cut,score}=groups[best];
    if(!score)break;
    const left=[],right=[];
    for(const k of keys)(((k>>shift)&31)<=cut?left:right).push(k);
    groups[best]=region(left);groups.push(region(right));
  }
  const palette=new Uint8Array(colors*3);
  groups.forEach(({keys,rgb},i)=>{
    palette.set(rgb,i*3);
    for(const k of keys)bins[k]=i;
  });
  for(let j=0;j<pixels.length;j++)pixels[j]=pixels[j]===65535?colors-1:bins[pixels[j]];
  return {palette,pixels};
}

// The decoder adds entries one code later. Grow the code width after emitting
// the code that brings its table to the current width limit.
function lzw(data){
  const table=new Int32Array(8192),out=new Uint8Array(data.length*2+32);
  let bits=9,next=258,n=0,buffer=0,count=0;
  function emit(code){
    buffer|=code<<count;count+=bits;
    while(count>=8){out[n++]=buffer&255;buffer>>>=8;count-=8;}
    if(next===(1<<bits)&&bits<12)bits++;
  }
  emit(256);
  let prefix=data[0];
  for(let i=1;i<data.length;i++){
    const symbol=data[i],key=(prefix<<8)|symbol;
    let slot=Math.imul(key,0x9e3779b1)>>>19;
    while(table[slot]&&(table[slot]>>>12)!==key)slot=(slot+1)&8191;
    if(table[slot]){prefix=table[slot]&4095;continue;}
    emit(prefix);
    if(next<4096)table[slot]=(key<<12)|next++;
    else{emit(256);bits=9;next=258;table.fill(0);}
    prefix=symbol;
  }
  emit(prefix);emit(257);
  if(count)out[n++]=buffer&255;
  const blocks=new Uint8Array(n+Math.ceil(n/255)+2);
  blocks[0]=8;
  for(let i=0,j=1;i<n;i+=255){
    const len=Math.min(n-i,255);
    blocks[j++]=len;blocks.set(out.subarray(i,i+len),j);j+=len;
  }
  return blocks;
}

export function gifWriter(w,h,{colors=256,alpha=false,repeat=Infinity,preserveTiming=false}={}){
  if(![32,64,128,256].includes(colors))throw Error('调色板大小无效。');
  if(![w,h].every(x=>Number.isInteger(x)&&x>0&&x<=720))throw Error('动图尺寸不正确。');
  const size=[w&255,w>>8,h&255,h>>8];
  const parts=['GIF89a',new Uint8Array([...size,0x70,0,0])];
  if(repeat>0){
    const n=Number.isFinite(repeat)?Math.min(65535,repeat):0;
    parts.push(new Uint8Array([0x21,0xff,11]),'NETSCAPE2.0',new Uint8Array([3,1,n&255,n>>8,0]));
  }
  let bytes=33,frames=0;
  return {
    push(rgba,delay){
      if(rgba.length!==4*w*h||!Number.isInteger(delay)||delay<(preserveTiming?0:2)||delay>65535)throw Error('视频帧或播放时间不正确。');
      const {palette,pixels}=indexed(rgba,colors,alpha);
      const head=new Uint8Array([0x21,0xf9,4,alpha?9:4,delay&255,delay>>8,alpha?colors-1:0,0,0x2c,0,0,0,0,...size,0x80|(Math.log2(colors)-1)]);
      const blocks=lzw(pixels);
      bytes+=head.length+palette.length+blocks.length;
      if(bytes>100*1024*1024)throw Error('动图超过 100 MiB，请缩短片段或选择小尺寸。');
      parts.push(head,palette,blocks);frames++;
    },
    finish(){
      if(frames<2)throw Error('请选取更长的片段。');
      return new Blob([...parts,new Uint8Array([0x3b])],{type:'image/gif'});
    }
  };
}
