// 整包还原与单项预览分离。遍历 ZIP 目录并校验本地记录，不解压数据。
// 规范索引 https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT §4.3
import { readRange, check, view, matches } from '../core/bytes.js';
import { zip } from '../formats/zip.js';

const U32 = 0xffffffff;
const bad = 'ZIP 目录不完整，无法确定整个包的位置。';
const split = '这是分卷或跨磁盘 ZIP，单个文件无法还原整个压缩包。';
const local = [80,75,3,4];
function u64(dv, offset) {
  const n = Number(dv.getBigUint64(offset,true));
  check(Number.isSafeInteger(n), 'RANGE', 'ZIP64 数值超出浏览器支持的范围。');
  return n;
}
async function directoryInfo(file, e) {
  const hasMarker = e.count === 65535 || e.offset === U32 || e.length === U32;
  const locAt = e.at - 20;
  const locator = locAt >= 0 ? view(await readRange(file,locAt,20)) : null;
  if (!locator || locator.getUint32(0,true) !== 0x07064b50) {
    check(!hasMarker, 'ZIP64', 'ZIP64 定位记录缺失，无法确认文件是否完整。');
    check(!e.disk && !e.directoryDisk && e.count === e.here, 'SPLIT', split);
    return { ...e, endAt:e.at, is64:false };
  }
  check(locator.getUint32(4,true) === 0 && locator.getUint32(16,true) === 1,'SPLIT',split);
  const start = Math.max(0,locAt - 65536);
  const tail = view(await readRange(file,start,locAt - start));
  for (let p = tail.byteLength - 56; p >= 0; p--) {
    if (tail.getUint32(p,true) !== 0x06064b50) continue;
    if (tail.getBigUint64(p+4,true) !== BigInt(tail.byteLength - p - 12)) continue;
    const count = u64(tail,p+32);
    check(!tail.getUint32(p+16,true) && !tail.getUint32(p+20,true) &&
      count === u64(tail,p+24), 'SPLIT', split);
    const endAt = start+p, length = u64(tail,p+40), offset = u64(tail,p+48);
    check(u64(locator,8) === length + offset, 'ZIP64', 'ZIP64 的目录与定位记录不一致。');
    return {at:e.at,endAt,length,offset,count,is64:true,locAt};
  }
  check(false, 'ZIP64', '未找到支持的 ZIP64 目录结束记录。');
}
// 提取 64 位扩展字段，记录偏移所在的位置，重新计算基址时无需重压文件。
function extended(dv,start,stop) {
  let p=start;
  while(p+4<=stop && dv.getUint16(p,true)!==1)p+=4+dv.getUint16(p+2,true);
  check(p+4<=stop,'ZIP64',bad);
  const end=p+4+dv.getUint16(p+2,true);
  check(end<=stop,'ZIP64',bad);
  return {start:p+4,end};
}
async function checkLocalSizes(file,extra,length,v,r){
  let size=v.getUint32(22,true),packed=v.getUint32(18,true);
  if(size===U32||packed===U32){
    const fields=view(await readRange(file,extra,length));
    const tag=extended(fields,0,length);
    let p=tag.start;
    if(size===U32){check(p+8<=tag.end,'ZIP64',bad);size=u64(fields,p);p+=8;}
    if(packed===U32){check(p+8<=tag.end,'ZIP64',bad);packed=u64(fields,p);}
  }
  check(v.getUint32(14,true)===r.crc && packed===r.packed && size===r.size,
    'HEADER','ZIP 本地大小或校验字段损坏。');
}
function entry(dv, p, size) {
  const u16 = o => dv.getUint16(o,true);
  const u32 = o => dv.getUint32(o,true);
  check(p+46 <= size && u32(p) === 0x02014b50, 'DIRECTORY', bad);
  const name = u16(p+28), extra = p+46+name, stop = extra+u16(p+30), next = stop+u16(p+32);
  check(next <= size && name > 0, 'DIRECTORY', bad);
  let position = p+42, offset = u32(position), packed = u32(p+20), disk = u16(p+34);
  const uses64 = offset === U32;
  let unpacked=u32(p+24);
  if (uses64 || unpacked===U32 || packed===U32 || disk===65535) {
    const tag=extended(dv,extra,stop),end=tag.end;
    let a=tag.start;
    if (unpacked===U32) { check(a+8<=end,'ZIP64',bad); unpacked=u64(dv,a); a+=8; }
    if (packed === U32) { check(a+8 <= end,'ZIP64',bad); packed=u64(dv,a); a+=8; }
    if (uses64) { check(a+8 <= end,'ZIP64',bad); position=a; offset=u64(dv,a); a+=8; }
    if (disk === 65535) { check(a+4 <= end,'ZIP64',bad); disk=u32(a); }
  }
  check(disk === 0, 'SPLIT', split);
  return {next, position, offset, packed, uses64, name, flags:u16(p+8),method:u16(p+10),
    crc:u32(p+16),size:unpacked,encrypted:Boolean(u16(p+8)&0x41)};
}
async function walk(file, d, base, signal) {
  // 每块至少容得下完整的最长目录记录。跨块的条目从条目起点重新取片。
  let pos=0, earliest=d.offset, encrypted=false, dv, origin=0;
  for (let i=0;i<d.count;i++) {
    if (!dv || (pos-origin+196651 > dv.byteLength && origin+dv.byteLength < d.length)) {
      signal?.throwIfAborted();
      origin=pos;
      dv=view(await readRange(file,base+d.offset+pos, Math.min(d.length-pos,1048576)));
    }
    const r=entry(dv,pos-origin,dv.byteLength);
    check(r.offset+30+r.name+r.packed <= d.offset, 'RANGE', bad);
    // Bound random IO for huge directories. Also sample the final local record.
    if(d.count<=32 || i===0 || i===d.count-1){
      signal?.throwIfAborted();
      const h=await readRange(file,base+r.offset,30+r.name),v=view(h);
      const name=new Uint8Array(dv.buffer,dv.byteOffset+pos-origin+46,r.name);
      check(matches(h,local) && v.getUint16(6,true)===r.flags && v.getUint16(8,true)===r.method &&
        v.getUint16(26,true)===r.name && matches(h,name,30) &&
        r.offset+30+r.name+v.getUint16(28,true)+r.packed<=d.offset,'HEADER','ZIP 本地记录和目录不符。');
      if(!(r.flags&8))await checkLocalSizes(file,base+r.offset+30+r.name,v.getUint16(28,true),v,r);
    }
    earliest=Math.min(earliest,r.offset);
    encrypted ||= r.encrypted;
    pos=origin+r.next;
  }
  check(pos === d.length, 'DIRECTORY', 'ZIP 目录包含未支持的附加结构或已损坏。');
  return {earliest,encrypted};
}
async function rebase(file, d, base, shift) {
  check(d.length <= 32*1024*1024, 'LIMIT', '需要修正偏移的特殊 ZIP 目录超过 32 MiB，未导出。');
  const start = base+d.offset;
  const data = await readRange(file,start,file.size-start);
  const dv = view(data);
  let p=0;
  for(let i=0;i<d.count;i++){
    const r=entry(dv,p,d.length);
    if(r.uses64) dv.setBigUint64(r.position,BigInt(r.offset-shift),true);
    else dv.setUint32(r.position,r.offset-shift,true);
    p=r.next;
  }
  if(d.is64) {
    dv.setBigUint64(d.endAt-start+48,BigInt(d.offset-shift),true);
    dv.setBigUint64(d.locAt-start+8,BigInt(d.offset+d.length-shift),true);
  }
  if (dv.getUint32(d.at-start+16,true)!==U32) dv.setUint32(d.at-start+16,d.offset-shift,true);
  return new Blob([file.slice(base+shift,start),data],{type:'application/zip'});
}
export async function restoreZip(file, head, signal, record=null) {
  const e = record || await zip.probe({file,head});
  if (!e) return null;
  const d = await directoryInfo(file,e);
  const base = d.endAt-d.length-d.offset;
  check(base>=0 && d.count*46<=d.length, 'DIRECTORY', bad);
  check(d.count<=2000000 && d.length<=256*1024*1024,'LIMIT','目录超过 200 万项或 256 MiB，已停止读取。');
  check(d.count || (!d.length && !d.offset), 'DIRECTORY', bad);
  const {earliest, encrypted} = await walk(file,d,base,signal);
  let shift=0;
  if(d.count) {
    const first = await readRange(file,base+earliest,30);
    check(matches(first,local), 'HEADER', 'ZIP 首个文件头不完整，已停止还原。');
    if (earliest && !matches(await readRange(file,base,4),local)) shift=earliest;
  }
  const blob = shift ? await rebase(file,d,base,shift) : file.slice(base,file.size,'application/zip');
  return {format:d.is64?'ZIP64':'ZIP', ext:'zip', blob,
    start:base+shift, count:d.count, adjusted:!!shift, encrypted,
    prefix:shift?{start:base+shift,size:d.offset-shift}:undefined,
    proof:shift?'已修正 ZIP 目录偏移，压缩内容保持不变。':'已核对 ZIP 目录与本地头'+(d.count>32?'抽样':'')+'，解压时校验内容。'};
}
