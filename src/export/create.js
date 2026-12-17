import { check, matches, readRange, PackError } from '../core/bytes.js';
import { unsafePath } from '../core/policy.js';
import { signatureOf } from '../formats/signatures.js';
import { restoreZip } from '../restore/zip.js';
import { recover } from '../restore/detect.js';
import { gameHeader } from '../restore/scan.js';
import { coverBytes, coverTypes, withCover } from './covers.js';
import { zipSink } from './batch.js';

export function stem(name){
  const pos=name.lastIndexOf('.');
  return pos>0?name.slice(0,pos):name;
}
export function changedName(name,value){
  const suffix=value.trim().replace(/^\./,'');
  check(/^[\p{L}\p{N}_+-]+(?:\.[\p{L}\p{N}_+-]+)*$/u.test(suffix)&&suffix.length<=64,
    'SUFFIX','请输入有效后缀，例如 zip、.txt 或 tar.gz。');
  const next=stem(name)+'.'+suffix;
  check(!unsafePath(next)&&!next.includes('/'),'PATH','新文件名不适用于 Windows，请检查长度与字符。');
  check(name.toLowerCase()!==next.toLowerCase(),'SAME','文件已经使用这个后缀。');
  return next;
}
const suffixes=new Set([...coverTypes.map(t=>t.ext),'zip','rar','7z']);
export function packStem(value){
  const raw=value.trim(),suffix=raw.split('.').at(-1).toLowerCase();
  return raw.includes('.')&&(suffixes.has(suffix)||suffix==='jpeg')?raw.slice(0,raw.lastIndexOf('.')):raw;
}
export function packName(value,ext){
  check(suffixes.has(ext),'FORMAT','请选择支持的输出格式。');
  const base=packStem(value),name=base+'.'+ext;
  check(base&&!unsafePath(base)&&!unsafePath(name)&&!name.includes('/'),'PATH','请填写有效文件名，不要包含路径。');
  return name;
}
export function planFiles(inputs){
  check(inputs.length>0&&inputs.length<=1000,'LIMIT','一次可打包 1 至 1,000 个文件。');
  const files=new Set(),dirs=new Set(),enc=new TextEncoder();
  return inputs.map(input=>{
    const file=input.file||input;
    const path=(input.path||file.webkitRelativePath||file.name).replaceAll('\\','/').normalize('NFC');
    const parts=path.split('/');
    check(parts.length<=48&&path.length<=240&&!unsafePath(path)&&enc.encode(path).length<=1024,'PATH','文件路径异常或过长，请检查后重试。');
    let key='';
    for(const [i,part] of parts.entries()){
      key+=(i?'/':'')+part.toLowerCase();
      const last=i===parts.length-1;
      check(!files.has(key)&&!(last&&dirs.has(key)),'CONFLICT','包内路径冲突，请移除重复项或调整原文件名。');
      (last?files:dirs).add(key);
    }
    return {file,path};
  });
}
// Only inspect single roots. A folder containing one archive must keep its relative path.
export async function inputProfile(items,signal){
  signal?.throwIfAborted();
  if(items.length!==1||items[0].path.includes('/'))return {text:'保留相对路径，合并为 ZIP'};
  const {file}=items[0];
  const head=await readRange(file,0,Math.min(320,file.size)),kind=signatureOf(head);
  const game=gameHeader(head,file.size);
  if(game)return {text:game.format+' 资源，保留原文件打入 ZIP'};
  const fallback={text:'无法确认整包，按文件打入 ZIP'};
  try{
    const media=coverTypes.some(t=>t.signature===kind)||matches(head,[102,116,121,112],4);
    const a=media||kind==='7z'||kind.startsWith('RAR ')?await recover(file,{signal}):await restoreZip(file,head,signal);
    signal?.throwIfAborted();
    if(a?.ext==='rar'&&a.encrypted)return {text:'RAR 目录已加密，按文件打入 ZIP'};
    if(a?.adjusted)return fallback;
    if(a?.start){
      // Only replace a verified standalone cover. Never silently strip a self-extractor or game header.
      if(!media||a.end!==file.size)return fallback;
      await coverBytes(file.slice(0,a.start));
      return {ext:a.ext,format:a.format,start:a.start,reuse:true,text:a.carrier+' 内含 '+a.format+'，可直接换封面'};
    }
    if(a?.ext){
      // Preserve ZIP-based document and game file names unless reuse is explicitly chosen.
      return {ext:a.ext,format:a.format,reuse:file.name.toLowerCase().endsWith('.'+a.ext),
        text:'识别到 '+a.format};
    }
    if(/\.(zip|7z|rar|z\d\d|r\d\d|00\d)$/i.test(file.name))return fallback;
    return {text:media?'普通媒体文件，先压缩为 ZIP':'单个文件，先压缩为 ZIP'};
  }catch(error){
    if(!(error instanceof PackError))throw error;
    return fallback;
  }
}
export function fitsBrowser(items){
  return items.every(e=>e.file.size<=128*1024*1024)&&items.reduce((n,e)=>n+e.file.size,0)<=256*1024*1024;
}
export async function browserPackage(items,cover,reuse,signal,progress){
  signal.throwIfAborted();
  if(reuse)return withCover(cover,items[0].file);
  check(fitsBrowser(items),
    'LIMIT','网页版新建 ZIP 上限为单项 128 MiB、总计 256 MiB。大文件请用 Windows 版。');
  const sink=zipSink(true);
  let done=0;
  for(const {path,file} of items){
    signal.throwIfAborted();
    await sink.add(path,await readRange(file,0,file.size));
    progress(done+=file.size);
  }
  signal.throwIfAborted();
  return withCover(cover,sink.finish());
}
