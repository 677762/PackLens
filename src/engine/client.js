import { check, PackError } from '../core/bytes.js';
import { inspect } from '../core/inspect.js';

let engineBlob, wasmBinary;
function workerJob(job,signal,onProgress){
  signal?.throwIfAborted();
  check(typeof Worker!=='undefined' && typeof WebAssembly!=='undefined','BROWSER',
    '当前环境缺少离线解压支持。请下载网页并用新版浏览器打开。');
  engineBlob??=new Blob([document.getElementById('worker-code').textContent],{type:'text/javascript'});
  if(!wasmBinary){
    const text=atob(document.getElementById('wasm').textContent.trim());
    wasmBinary=new Uint8Array(text.length);
    for(let i=0;i<text.length;i++) wasmBinary[i]=text.charCodeAt(i);
  }
  return new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(engineBlob);
    let worker;
    const stop=()=>{
      worker?.terminate();
      URL.revokeObjectURL(url);
      signal?.removeEventListener('abort',cancel);
    };
    const cancel=()=>{stop();reject(new DOMException('操作已取消','AbortError'));};
    try{
      worker=new Worker(url);
      signal?.addEventListener('abort',cancel,{once:true});
      worker.onerror=()=>{stop();reject(new PackError('ENGINE','后台解压中断，可能是浏览器限制或可用内存不足。'));};
      worker.onmessage=({data})=>{
        if(data.kind==='progress'){onProgress?.(data.n,data.total);return;}
        stop();
        if(data.kind==='done') resolve(data.result);
        else reject(new PackError(data.code,data.message));
      };
      worker.postMessage({...job,wasmBinary});
    }catch(err){stop();reject(err);}
  });
}
// 轻量 ZIP 优先使用原解析器。其它容器在单独的 Worker 解压，用户可以随时终止。
export async function openSession(archive,password,signal){
  if(archive.format==='ZIP' && !password){
    try{
      const s=await inspect(archive.blob);
      if(s.kind==='archive' && s.entries.every(e=>!e.reason || ['路径异常','链接或特殊文件'].includes(e.reason))){
        return {
          entries:s.entries,checksum:'CRC32',
          async extract(entries,aborted,progress){
            const data=[];
            for(const e of entries){
              aborted?.throwIfAborted();
              data.push(await s.read(e.id));
              progress?.(data.length,entries.length);
            }
            return data;
          }
        };
      }
    }catch(e){if(e.name==='AbortError') throw e;}
  }
  const job={source:archive.blob,volumes:archive.volumes,format:archive.format,password};
  const entries=await workerJob(job,signal);
  return {
    entries,checksum:'',
    extract(items,aborted,progress){
      return workerJob({...job,entries:items},aborted,progress);
    }
  };
}
