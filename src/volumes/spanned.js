// PKWARE APPNOTE 4.3.12–16 and 4.4.16. Convert disk-relative offsets into a single
// archive address space. The local records and compressed streams remain file slices.
import { check, readRange, view, matches } from '../core/bytes.js';

const MAX=0xffffffff,cap=32*1024*1024;
const invalid='分卷 ZIP 目录或偏移损坏。';
function valid(ok,msg=invalid){check(ok,'SPLIT',msg);}
function u64(v,p){
  const n=Number(v.getBigUint64(p,true));
  valid(Number.isSafeInteger(n),'ZIP64 偏移超出精确整数范围。');return n;
}
async function readEnd(joined,e,offsets){
  const last=offsets.length-1;
  valid(e.at>=offsets[last],'ZIP 结束记录不在末卷。');
  const loc=e.at>=20?view(await readRange(joined,e.at-20,20)):null;
  if(!loc||loc.getUint32(0,true)!==0x07064b50){
    valid(e.disk===last && e.directoryDisk<=last,'ZIP 卷号与所选文件数量不一致。');
    valid(e.offset!==MAX&&e.count!==65535&&e.length!==MAX,'缺少 ZIP64 定位记录。');
    return {...e,physicalEnd:e.at};
  }
  valid(loc.getUint32(4,true)===last && loc.getUint32(16,true)===last+1,'ZIP64 卷数与定位记录不符。');
  const at=offsets[last]+u64(loc,8);
  valid(at+56===e.at-20,'暂不处理含扩展结束记录或跨卷结束记录的 ZIP64。');
  const v=view(await readRange(joined,at,56));
  valid(v.getUint32(0,true)===0x06064b50 && u64(v,4)===44);
  const d={disk:v.getUint32(16,true),directoryDisk:v.getUint32(20,true),here:u64(v,24),count:u64(v,32),
    length:u64(v,40),offset:u64(v,48),physicalEnd:at,is64:true};
  valid(d.disk===last && d.directoryDisk<=last);
  for(const key of ['disk','directoryDisk','count','here','length','offset']){
    const marker=['length','offset'].includes(key)?MAX:65535;
    valid(e[key]===marker||d[key]===e[key],'ZIP 与 ZIP64 结束记录不一致。');
  }
  return d;
}
function locate(v,p,extra,stop){
  let disk=v.getUint16(p+34,true),rel=v.getUint32(p+42,true);
  let relAt=p+42,diskAt=p+34,tag=-1,insert=extra;
  const wide=rel===MAX,wideDisk=disk===65535;
  if(wide || wideDisk || v.getUint32(p+20,true)===MAX || v.getUint32(p+24,true)===MAX){
    let q=extra;
    while(q+4<=stop && v.getUint16(q,true)!==1)q+=4+v.getUint16(q+2,true);
    valid(q+4<=stop,'缺少条目 ZIP64 扩展字段。');
    tag=q;
    const end=q+4+v.getUint16(q+2,true);
    valid(end<=stop);q+=4;
    if(v.getUint32(p+24,true)===MAX)q+=8;
    if(v.getUint32(p+20,true)===MAX)q+=8;
    insert=q;
    if(wide){valid(q+8<=end);relAt=q;rel=u64(v,q);q+=8;}
    if(wideDisk){valid(q+4<=end);diskAt=q;disk=v.getUint32(q,true);q+=4;}
    valid(q<=end);
  }
  return {disk,rel,relAt,diskAt,wide,wideDisk,tag,insert};
}
export async function unsplit(files,joined,e,signal){
  const offsets=[];
  let at=0;
  for(const f of files){offsets.push(at);at+=f.size;}
  const d=await readEnd(joined,e,offsets);
  check(d.length<=cap && d.count*46<=d.length,'LIMIT','跨卷目录超出 32 MiB 或记录数量不符。');
  const start=offsets[d.directoryDisk]+d.offset;
  valid(start+d.length===d.physicalEnd && d.offset<files[d.directoryDisk].size);
  const marker=await readRange(joined,0,4);
  const skip=matches(marker,[80,75,7,8])||matches(marker,[80,75,48,48])?4:0;
  valid(start>=skip);
  const bytes=await readRange(joined,start,d.length),v=view(bytes);
  const dest=new Uint8Array(Math.min(cap,d.length+(start-skip>=MAX?d.count*12:0))),w=view(dest);
  let p=0,q=0,here=0,localHere=0,needs64=!!d.is64||start-skip>=MAX;
  for(let i=0;i<d.count;i++){
    if(!(i%128))signal?.throwIfAborted();
    valid(p+46<=d.length && v.getUint32(p,true)===0x02014b50);
    const extra=p+46+v.getUint16(p+28,true),len=v.getUint16(p+30,true);
    const stop=extra+len,next=stop+v.getUint16(p+32,true);
    valid(next<=d.length);
    const r=locate(v,p,extra,stop);
    valid(r.disk<=d.disk && r.rel<files[r.disk].size,'条目指向不存在的卷或位置。');
    const abs=offsets[r.disk]+r.rel-skip;
    valid(abs>=0&&abs<start-skip);
    if(start+p>=offsets[d.disk])here++;
    if(r.disk===d.disk)localHere++;
    // The disk-start field may itself live in a ZIP64 extra field.
    if(r.wideDisk)v.setUint32(r.diskAt,0,true);else v.setUint16(r.diskAt,0,true);
    const grow=!r.wide&&abs>=MAX?(r.tag===-1?12:8):0;
    valid(q+next-p+grow<=cap && len+grow<=65535,'修正后的 ZIP 目录或扩展字段过大。');
    if(!grow){
      if(r.wide)v.setBigUint64(r.relAt,BigInt(abs),true);
      else v.setUint32(r.relAt,abs,true);
      dest.set(bytes.subarray(p,next),q);
    }else{
      // A valid per-disk 32-bit offset can become a 64-bit one in the merged ZIP.
      needs64=true;
      v.setUint16(p+6,Math.max(45,v.getUint16(p+6,true)),true);
      v.setUint32(p+42,MAX,true);v.setUint16(p+30,len+grow,true);
      if(r.tag!==-1)v.setUint16(r.tag+2,v.getUint16(r.tag+2,true)+8,true);
      dest.set(bytes.subarray(p,r.insert),q);
      const write=q+r.insert-p;
      if(grow===12){w.setUint16(write,1,true);w.setUint16(write+2,8,true);}
      w.setBigUint64(write+grow-8,BigInt(abs),true);
      dest.set(bytes.subarray(r.insert,next),write+grow);
    }
    q+=next-p+grow;p=next;
  }
  // Zip4j 2.11.5 writes the number of local records starting on the final disk.
  // Match either convention only after verifying the full directory and all disk offsets.
  valid(p===d.length && (d.here===here || d.here===localHere),'分卷 ZIP 目录计数不匹配。');
  const end=await readRange(joined,e.at,joined.size-e.at),tail=view(end);
  tail.setUint32(4,0,true);tail.setUint16(8,Math.min(d.count,65535),true);
  tail.setUint16(10,Math.min(d.count,65535),true);
  tail.setUint32(12,q,true);tail.setUint32(16,Math.min(MAX,start-skip),true);
  const data=[joined.slice(skip,start),dest.subarray(0,q)];
  if(needs64 || d.count>=65535){
    const footer=new Uint8Array(76),b=view(footer);
    b.setUint32(0,0x06064b50,true);b.setBigUint64(4,44n,true);
    b.setUint16(12,45,true);b.setUint16(14,45,true);
    for(const pos of [24,32])b.setBigUint64(pos,BigInt(d.count),true);
    b.setBigUint64(40,BigInt(q),true);b.setBigUint64(48,BigInt(start-skip),true);
    b.setUint32(56,0x07064b50,true);b.setBigUint64(64,BigInt(start-skip+q),true);
    b.setUint32(72,1,true);data.push(footer);
  }
  data.push(end);
  return {blob:new Blob(data),prefix:{start:skip,size:start-skip}};
}
