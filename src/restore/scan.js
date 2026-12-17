import { PackError, readRange, matches, view, check } from '../core/bytes.js';
import { signatureOf } from '../formats/signatures.js';
import { recover, outputName } from './detect.js';
import { restoreZip } from './zip.js';
import { sevenZip, rar } from './containers.js';

export function gameHeader(data,size) {
  const v=view(data);
  if(matches(data,[71,68,80,67]) && data.length>=20 && [1,2,3].includes(v.getUint32(4,true)))
    return {format:'Godot PCK',message:'识别到 Godot PCK 文件头，暂不能解析资源目录。'};
  if(signatureOf(data)!=='UnityFS') return null;
  const hint={format:'UnityFS',message:'识别到 UnityFS 标记，头部不完整或版本不支持。'};
  if(data.length<12 || ![6,7,8].includes(v.getUint32(8)))return hint;
  let p=12;
  for(let i=0;i<2;i++){
    const z=data.indexOf(0,p);
    if(z<p || z-p>128)return hint;
    p=z+1;
  }
  if(p+20>data.length)return hint;
  const total=Number(v.getBigUint64(p)),info=v.getUint32(p+8);
  if(total!==size || !info || info+p+20>total)return hint;
  return {format:'UnityFS',message:'已核对 UnityFS v'+v.getUint32(8)+' 容器头与长度，暂不能解析内部资源目录或提取资源。'};
}
function media(head){
  return matches(head,[102,116,121,112],4)?'MP4':signatureOf(head)||'前置数据';
}
function errText(e){
  if(e.name==='AbortError'||!(e instanceof PackError))throw e;
  return e.message;
}
export async function scanFile(file,{deep=false,signal,onProgress}={}){
  signal?.throwIfAborted();
  check(file?.size>0,'EMPTY','文件为空，请重新选择。');
  const head=await readRange(file,0,Math.min(file.size,320));
  const hint=gameHeader(head,file.size);
  const hits=new Map();
  let issue='',bad='',partial=false;
  function add(a,end){
    const key=a.start+'/'+end;
    if(hits.has(key))return;
    hits.set(key,{...a,found:true,end,name:outputName(file.name,a.ext),
      carrier:a.start?media(head):'',uncertain:a.ext==='rar'&&!!a.encrypted});
  }
  try {
    const a=await recover(file,{signal});
    if(a.found)add(a,file.size);
    else issue=a.message;
  } catch(e){bad=errText(e);}
  // EOCD gives an exact logical end, even for a ZIP followed by another archive.
  // Search with overlap, then validate the central directory and local headers.
  if(deep){
    const step=2*1024*1024;
    let attempts=0;
    search: for(let at=0;at<file.size;at+=step){
      signal?.throwIfAborted();
      const b=await readRange(file,at,Math.min(step+21,file.size-at)),v=view(b);
      for(const key of [80,55,82]){
        for(let p=b.indexOf(key);p>=0 && p<step;p=b.indexOf(key,p+1)){
          if(key===80?b[p+1]!==75:key===55?b[p+1]!==122:b[p+1]!==97)continue;
          const pos=at+p;
          if(key===80 && b[p+2]===3 && b[p+3]===4) {
            if(!bad)bad='发现 ZIP 本地文件头，但未找到与其匹配的完整目录，可能已截断。';
            continue;
          }
          const format=key===80?(b[p+2]===5&&b[p+3]===6?'ZIP':''):signatureOf(b.subarray(p,p+8));
          if(!format)continue;
          if(++attempts>512 || hits.size>=64){partial=true;break search;}
          signal?.throwIfAborted();
          try{
            if(format==='ZIP'){
              check(p+22<=b.length,'INCOMPLETE','ZIP 结束记录被截断。');
              const u16=i=>v.getUint16(p+i,true),u32=i=>v.getUint32(p+i,true);
              const end=pos+22+u16(20);
              check(end<=file.size,'INCOMPLETE','ZIP 注释被截断。');
              if(!u16(10) && end!==file.size) continue;
              const record={at:pos,disk:u16(4),directoryDisk:u16(6),here:u16(8),
                count:u16(10),length:u32(12),offset:u32(16)};
              add(await restoreZip(file.slice(0,end),head,signal,record),end);
            }else{
              const a=format==='7z'?await sevenZip(file,pos,true):await rar(file,pos,format,signal,{embedded:true});
              // RAR encrypted headers have no verifiable end. Never infer an embedded range from them.
              if(!a.encrypted)add(a,a.end);
            }
          }catch(e){bad=errText(e);}
        }
      }
      onProgress?.(Math.min(1,(at+step)/file.size));
    }
  }
  signal?.throwIfAborted();
  const archives=[...hits.values()].sort((a,b)=>a.start-b.start||b.end-a.end);
  let outerEnd=0;
  for(const a of archives){
    a.nested=a.end<=outerEnd;
    outerEnd=Math.max(outerEnd,a.end);
  }
  return {archives,hint:hint?.format||signatureOf(head)||(media(head)==='MP4'?'MP4':''),
    issue:partial?'候选位置过多，已停止扫描，仅显示已验证部分。':
      archives.length?'':hint?.message||bad||issue||'未发现完整容器。'};
}

export async function nestedFile(pack,entry,signal){
  check((pack.depth||0)<4,'LIMIT','嵌套打开最多 4 层。');
  check(!entry.reason && entry.size<=32*1024*1024,'LIMIT','此条目无法在 32 MiB 预览额度内打开。');
  const [data]=await pack.session.extract([entry],signal);
  signal?.throwIfAborted();
  check(data?.length===entry.size,'SIZE','嵌套文件长度不符。');
  return new File([data],entry.path.split('/').at(-1));
}
