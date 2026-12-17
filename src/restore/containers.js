import { check, crc32, readRange, view } from '../core/bytes.js';

// 7z 的 Start Header 给出下一个头的位置、长度和 CRC。压缩主体始终留在原文件里。
export async function sevenZip(file,start,embedded=false) {
  check(start+32<=file.size,'7Z','7z 起始头不完整。');
  const header=await readRange(file,start,32), v=view(header);
  check(header[6]===0 && crc32(header.subarray(12))===v.getUint32(8,true),
    '7Z','7z 起始头校验失败，文件可能损坏。');
  const pos=start+32+Number(v.getBigUint64(12,true)), size=Number(v.getBigUint64(20,true));
  check(Number.isSafeInteger(pos+size) && pos+size<=file.size && (embedded || pos+size===file.size),
    '7Z','7z 长度与文件不符，请检查是否缺少分卷或文件被截断。');
  check(size <= 32*1024*1024,'7Z','7z 目录头超过 32 MiB，未执行整包还原。');
  const next=await readRange(file,pos,size);
  check(crc32(next)===v.getUint32(28,true) &&
    (size>0 ? [1,23].includes(next[0]) : pos===start+32),
    '7Z','7z 目录头未通过校验。');
  return {format:'7z',ext:'7z',start,end:pos+size,blob:file.slice(start,pos+size,'application/x-7z-compressed'),
    proof:'已校验 7z 起始头、目录头和包长度。'};
}

const rarBad='RAR 头部或结束记录不完整，请检查文件是否损坏。';
const rarSplit='这是分卷 RAR。请先收集完整分卷，单个文件无法还原整包。';
function vint(data,cursor,limit=10) {
  let value=0;
  for (let n=0;n<limit;n++) {
    check(cursor.p<data.length,'RAR',rarBad);
    const next=data[cursor.p++];
    value+=(next&127)*2**(7*n);
    check(Number.isSafeInteger(value),'RAR',rarBad);
    if(!(next&128)) return value;
  }
  check(false,'RAR',rarBad);
}
// 每个 RAR 块的头部均为变长结构。跳过实际压缩数据，校验范围与结束标志。
async function rar5Block(at,read,first,vol) {
  const pre=await read(at,7), cur={p:4};
  const n=vint(pre,cur,3);
  check(n>=2 && n<2097152,'RAR',rarBad);
  const h=await read(at,cur.p+n);
  check(crc32(h.subarray(4))===view(h).getUint32(0,true),'RAR',rarBad);
  const type=vint(h,cur), flags=vint(h,cur);
  const extra=flags&1 ? vint(h,cur):0, length=flags&2 ? vint(h,cur):0;
  if(vol && type===2){
    if(!vol.files++)vol.before=!!(flags&8);
    vol.after=!!(flags&16);
  } else check((flags&24)===0 || type===3,'SPLIT',rarSplit);
  check(cur.p+extra<=h.length,'RAR',rarBad);
  if (first) {
    check(type===1 || type===4,'RAR',rarBad);
    if(type===1) {
      const archiveFlags=vint(h,cur);
      if(vol){
        check(archiveFlags&1,'SPLIT','该文件并非 RAR 分卷。');
        vol.index=archiveFlags&2?vint(h,cur):0;
      } else check(!(archiveFlags&1),'SPLIT',rarSplit);
    }
    else check(n>=21,'RAR',rarBad);
  } else {
    check([2,3,5].includes(type)||(flags&4),'RAR',rarBad);
    if(type===5){
      const more=!!(vint(h,cur)&1);
      if(vol)vol.more=more;else check(!more,'SPLIT',rarSplit);
    }
  }
  return {next:at+h.length+length,last:type===5,encrypted:first && type===4};
}
async function rar4Block(at,read,first,vol) {
  const head=view(await read(at,7));
  const type=head.getUint8(2),flags=head.getUint16(3,true),n=head.getUint16(5,true);
  check(first ? type===0x73 && n>=13 : type>=0x74 && type<=0x7b && n>=7,'RAR',rarBad);
  const h=await read(at,n), v=view(h);
  const headSize=first && flags&2 ? 13:n;
  if (first || type===0x7b || (type===0x74 && !(flags&8))) {
    check((crc32(h.subarray(2,headSize))&65535)===v.getUint16(0,true),'RAR',rarBad);
    if(first || type===0x7b) {
      if(!vol) check(!(flags&1),'SPLIT',rarSplit);
      else if(first) {
        check(flags&1,'SPLIT','该文件并非 RAR 分卷。');
        vol.first=!!(flags&256);
      } else {
        vol.more=!!(flags&1);
        if(flags&8){
          const p=flags&2?11:7;
          check(n>=p+2,'RAR',rarBad);
          vol.index=v.getUint16(p,true);
        }
      }
    }
  }
  let length=0;
  if(type===0x74 || type===0x7a || flags&0x8000) {
    check(n>=11,'RAR',rarBad);
    length=v.getUint32(7,true);
    if(type===0x74 || type===0x7a) {
      check(n>=32,'RAR',rarBad);
      if(type===0x74){
        if(vol){
          if(!vol.files++)vol.before=!!(flags&1);
          vol.after=!!(flags&2);
        } else check(!(flags&3),'SPLIT',rarSplit);
      }
      if(flags&0x100) {
        check(n>=40,'RAR',rarBad);
        length+=v.getUint32(32,true)*4294967296;
      }
    }
  }
  return {next:at+n+length,last:type===0x7b,encrypted:first && Boolean(flags&0x80)};
}
export async function rar(file,start,format,signal,{embedded=false,vol=null}={}) {
  let position=start+(format==='RAR 5'?8:7), origin=-1, cache, encrypted=false, finished=false;
  const block=format==='RAR 5'?rar5Block:rar4Block;
  async function read(at,length) {
    check(at+length<=file.size,'RAR',rarBad);
    if(!cache || at<origin || at+length>origin+cache.length) {
      signal?.throwIfAborted();
      cache=await readRange(file,at,Math.min(file.size-at,Math.max(8192,length)));
      origin=at;
    }
    return cache.subarray(at-origin,at-origin+length);
  }
  for(let i=0;position<file.size;i++) {
    check(i<1000000,'LIMIT','RAR 块数量超过限制。');
    const b=await block(position,read,i===0,vol);
    check(b.next>position && b.next<=file.size,'RAR',rarBad);
    position=b.next;
    if(b.encrypted) {
      check(file.size-position>=24,'RAR',rarBad);
      encrypted=true; break;
    }
    if(b.last) {
      const padding=file.size-position;
      finished=embedded || !padding || (vol && padding<=65536 && !(await read(position,padding)).some(Boolean));
      break;
    }
  }
  check(finished || encrypted,'RAR',rarBad);
  const end=encrypted?file.size:position;
  return {format,ext:'rar',start,end,encrypted,blob:file.slice(start,end,'application/vnd.rar'),
    proof:encrypted?'RAR 目录已加密，只能确认起始头，无法验证结束位置。':'已核对 RAR 头部、数据块范围和结束记录。'};
}
