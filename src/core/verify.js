import { check, readRange } from './bytes.js';
import { limits, unsafePath } from './policy.js';
import { zip } from '../formats/zip.js';
import { openSession } from '../engine/client.js';
import { directSpec } from '../restore/direct.js';
import { recover } from '../restore/detect.js';

const MiB=1024**2;
const webLimit=256*MiB;
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
async function webHash(data,signal){
  signal?.throwIfAborted();
  check(!!globalThis.crypto?.subtle,'BROWSER','当前环境无法计算 SHA-256，请在本地打开或使用 Windows 版。');
  const result=await crypto.subtle.digest('SHA-256',data);
  signal?.throwIfAborted();
  return hex(new Uint8Array(result));
}
export async function fingerprint(file,{native,signal,progress}={}){
  signal?.throwIfAborted();
  if(native&&file.size){
    const spec={files:[file],fields:{format:'ZIP',name:'check.zip',start:0,size:file.size}};
    const r=await native(spec,{fingerprint:true},signal,progress);
    return r.sha256;
  }
  check(file.size<=webLimit,'LIMIT','网页版单次哈希上限为 256 MiB，请用 Windows 版。');
  return webHash(await file.arrayBuffer(),signal);
}
export function matchDigest(value,hash){
  const text=value.trim().toLowerCase();
  check(/^[0-9a-f]{64}$/.test(text),'HASH','请输入 64 位十六进制 SHA-256。');
  return hash===text;
}
export function compareManifest(items,expected,result){
  check(result.count===items.length&&result.members?.length===items.length&&expected?.length===items.length,
    'COUNT','还原文件数量与源文件不一致。');
  const entries=new Map(items.map(({path,file},i)=>[path,{size:file.size,hash:expected[i]}]));
  for(const [i,path] of result.members.entries()){
    const source=entries.get(path);
    check(source&&source.size===result.lengths[i],'MEMBER','文件缺失、重复或大小不符 · '+path);
    check(source.hash&&source.hash===result.hashes[i],'HASH','文件 SHA-256 不符 · '+path);
    entries.delete(path);
  }
  check(!entries.size,'COUNT','还原清单不完整。');
}
async function verifyWeb(a,{signal,progress,password,compare}){
  const file=a.blob;
  check(file.size<=webLimit+8*MiB,'LIMIT','压缩包超过网页校验额度，请使用 Windows 版。');
  const sha256=await webHash(await file.arrayBuffer(),signal);
  let entries,read,bulk;
  if(a.format==='ZIP'&&!a.encrypted){
    const end=await zip.probe({file,head:[]});
    const z=await zip.open({file,limits:{...limits,item:128*MiB}},end);
    entries=z.records;
    read=e=>z.read(e);
    for(const e of entries)check(!e.encrypted&&!e.unsupported&&!e.link,'UNSUPPORTED','条目已加密、为链接或压缩方法不受支持。');
  }else{
    const session=await openSession(a,password,signal);
    entries=session.entries;bulk=session;
    for(const e of entries)check(!e.reason,'UNSUPPORTED',e.reason||'无法校验此条目。');
  }
  let total=0;
  const names=new Set();
  for(const e of entries){
    check(!unsafePath(e.path)&&!names.has(e.path),'PATH','条目路径不安全或重复。');
    names.add(e.path);
    total+=e.size;
    check(e.size<=128*MiB&&(bulk||e.packed<=128*MiB)&&total<=webLimit,'LIMIT','超出网页校验额度，请用 Windows 版。');
  }
  const result={count:entries.length,bytes:total,sha256,members:[],lengths:[],hashes:[]};
  const data=bulk&&entries.length?await bulk.extract(entries,signal):null;
  for(const [i,e] of entries.entries()){
    signal?.throwIfAborted();
    const buf=bulk?data[i]:await read(e);
    check(buf?.length===e.size,'SIZE','解压后长度不符 · '+e.path);
    if(compare){
      result.members.push(e.path);result.lengths.push(e.size);
      result.hashes.push(await webHash(buf,signal));
    }
    progress?.({files:i+1,count:entries.length});
  }
  signal?.throwIfAborted();
  return result;
}
export async function verifyArchive(file,options={}){
  const {native,signal,progress,password,compare=false}=options;
  const a=options.archive||await recover(file,{signal});
  check(a?.found&&!a.uncertain,'FORMAT','未找到可独立校验的压缩包。');
  check(!a.encrypted||password,'PASSWORD','需要解压密码才能验证包内文件。');
  check(!a.adjusted,'UNSUPPORTED','此包需要修正偏移，请先整包还原再校验。');
  signal?.throwIfAborted();
  if(native&&a.count!==0){
    const spec=directSpec({archive:a,group:{files:[file]}});
    // Hash the archive range, then decode members. Reserve half the progress bar per phase.
    return native(spec,{verify:true,compare,password,quick:options.quick},signal,p=>{
      const part=p.total?p.bytes/p.total:p.count?p.files/p.count:0;
      progress?.({...p,fraction:((p.count?1:0)+part)/2});
    });
  }
  return verifyWeb(a,options);
}
export async function webReference(items,raw,signal){
  if(raw)return [await fingerprint(raw,{signal})];
  const hashes=[null];
  for(const {file} of items)hashes.push(await fingerprint(file,{signal}));
  return hashes;
}
// Reopen the committed outputs via the normal recovery detector. Check every cover,
// the restored payload, and (for new ZIPs) every decompressed member independently.
export async function verifyOutputs(outputs,{items,raw,hashes,signal,native,progress,update}){
  let reference=hashes?.[0],passed=0;
  for(const [i,r] of outputs.entries()){
    signal?.throwIfAborted();
    const tick=p=>progress?.(i,p);
    try{
      tick({});
      check(r.file,'UNAVAILABLE','无法重新读取成品，请重新导入。');
      const a=await recover(r.file,{signal});
      const n=r.cover?.length||0;
      check(a.found&&a.start===n&&a.ext===(raw||'zip')&&!a.adjusted,'FORMAT','无法还原预期的压缩包。');
      if(n){
        const cover=await readRange(r.file,0,n);
        check(cover.every((b,j)=>b===r.cover[j]),'COVER','封面内容不符。');
      }
      const result=await verifyArchive(r.file,{archive:a,native,signal,progress:tick,compare:!raw});
      signal?.throwIfAborted();
      check(/^[0-9a-f]{64}$/.test(result.sha256),'HASH','缺少压缩包校验值。');
      if(!raw)compareManifest(items,hashes?.slice(1),result);
      if(native||raw)check(!!reference,'UNAVAILABLE','缺少源数据摘要，请重新制作。');
      reference??=result.sha256;
      check(result.sha256===reference,'HASH','还原包 SHA-256 与原始压缩数据不符。');
      r.check={state:'pass',text:'校验通过 · '+result.count+' 个文件',detail:'压缩数据 SHA-256 · '+result.sha256+
        (raw?'。已核对原包并解码检查内容。':'。数量、路径、大小、CRC 和逐文件 SHA-256 均已核对。')};
      passed++;
    }catch(e){
      if(e.name==='AbortError'||signal?.aborted)throw signal?.reason||e;
      const skip=['PASSWORD','UNAVAILABLE','UNSUPPORTED','LIMIT','BROWSER','ZIP64'].includes(e.code)||/密码|加密|不支持|超出|超过|无法取得/.test(e.message);
      r.check={state:skip?'skip':'fail',text:skip?'未完整校验':'校验失败',detail:e.message.replace(/^PASSWORD:/,'')};
    }
    update?.(r);
  }
  return passed;
}
