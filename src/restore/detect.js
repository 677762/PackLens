import { check, matches, readRange, view } from '../core/bytes.js';
import { readableName, unsafePath } from '../core/policy.js';
import { signatureOf } from '../formats/signatures.js';
import { restoreZip } from './zip.js';
import { sevenZip, rar } from './containers.js';

export function outputName(filename,ext) {
  let stem=readableName(filename || '游戏资源').split(/[\\/]/).at(-1)
    .replace(/\.[^.]+$/u,'').replace(/\.(zip|7z|rar|mp4)$/i,'')
    .replace(/[<>:"|?*]/g,'_').replace(/^[. ]+|[. ]+$/g,'');
  stem=[...stem].slice(0,60).join('');
  if (unsafePath(stem)) stem='游戏资源';
  return stem+'.'+ext;
}
function isMovie(bytes) {
  return matches(bytes,[102,116,121,112],4);
}
function other(file,head,start,signal) {
  const format=signatureOf(head);
  if(format==='7z') return sevenZip(file,start);
  if(format==='RAR 4' || format==='RAR 5') return rar(file,start,format,signal);
  return null;
}
// 按 MP4 顶层 box 的长度跳过视频和音频。遇到压缩包时由对应格式单独校验。
async function afterMovie(file,signal) {
  let p=0;
  for(let n=0;n<8192 && p+8<=file.size;n++){
    signal?.throwIfAborted();
    const data=await readRange(file,p,Math.min(file.size-p,16)), v=view(data);
    const result=other(file,data,p,signal);
    if(result) return result;
    let size=v.getUint32(0);
    if(size===1 && data.length>=16) {
      size=Number(v.getBigUint64(8));
      if(size<16) break;
    }
    if(size<8 || size>file.size-p) break;
    p+=size;
  }
  return null;
}
// 非标准前置数据和零长度 mdat 可走分片扫描。只接受通过格式检查且延伸到文件末端的候选。
async function scan(file,limit,signal,onProgress) {
  let attempts=0;
  const chunk=2*1024*1024;
  for (let at=0;at<limit;at+=chunk) {
    signal?.throwIfAborted();
    const buf=await readRange(file,at,Math.min(file.size-at,chunk+7));
    for (const key of [55,82]) {
      for(let p=buf.indexOf(key);p>=0 && p<chunk && at+p<limit;p=buf.indexOf(key,p+1)) {
        if(!at && !p) continue;
        if(key===55 ? buf[p+1]!==122 : buf[p+1]!==97) continue;
        const candidate=signatureOf(buf.subarray(p,p+8));
        if(!['7z','RAR 4','RAR 5'].includes(candidate)) continue;
        check(++attempts<=64,'LIMIT','文件里有过多候选位置，无法自动确定原包。');
        try {
          const match=await other(file,buf.subarray(p,p+8),at+p,signal);
          if(match && !match.encrypted) return match;
        } catch(err) { if (err.name!=='PackError') throw err; }
      }
    }
    onProgress?.(Math.min(at+chunk,limit)/limit);
  }
  return null;
}
export async function recover(file,{deep=false,signal,onProgress}={}) {
  check(file && file.size>0,'EMPTY','文件为空，请重新选择。');
  signal?.throwIfAborted();
  const head=await readRange(file,0,Math.min(32,file.size));
  const video=isMovie(head);
  let result=await other(file,head,0,signal);
  if(!result) result=await restoreZip(file,head,signal);
  if(!result && video) result=await afterMovie(file,signal);
  const limit=deep?file.size:Math.min(file.size,8*1024*1024);
  if(!result) result=await scan(file,limit,signal,onProgress);
  signal?.throwIfAborted();
  if (!result) {
    const kind=signatureOf(head);
    return {found:false,canScan:limit<file.size, message:
      (video?'检测到 MP4 容器。':kind?'检测到 '+kind+' 文件头。':'')+
      '未找到可还原的 ZIP、7z 或 RAR。请确认下载完整，且文件没有被视频平台转码。'};
  }
  return { ...result,end:file.size,found:true,name:outputName(file.name,result.ext),
    carrier:result.start ? (video?'MP4':signatureOf(head)||'前置数据') : '' };
}
