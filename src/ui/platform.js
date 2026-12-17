import { check, PackError } from '../core/bytes.js';
import { freeName, saveSet, streamCopy } from '../restore/queue.js';
import { folderSink } from '../export/batch.js';
import { downloadFile } from '../export/download.js';

const web=location.origin==='https://packlens.invalid'?window.chrome?.webview:null;
export const desktop=!!web;
export const canWrite=desktop || typeof window.showDirectoryPicker==='function';
const pending=new Map(), inputIds=new WeakMap();
let next=0,workerURL;
let target=null;
export function outputLabel(){return desktop?target:target?.name;}
function rpc(op,fields={},objects,progress){
  const id=++next;
  return new Promise((resolve,reject)=>{
    pending.set(id,{resolve,reject,progress});
    try{
      const message={op,id,...fields};
      if(objects)web.postMessageWithAdditionalObjects(message,objects);
      else web.postMessage(message);
    }catch(e){pending.delete(id);reject(e);}
  });
}
export function connect(importFiles,notify){
  if(!web)return;
  web.addEventListener('message',async e=>{
    const m=e.data;
    if(m.op==='import'){
      try{
        const files=await Promise.all(Array.from(e.additionalObjects,h=>h.getFile()));
        files.forEach((file,i)=>inputIds.set(file,i));
        await importFiles(files.map((file,i)=>({file,path:m.names[i]})));
      }catch(err){notify(err.message,true);}
      return;
    }
    const req=pending.get(m.id);
    if(!req)return;
    if(m.progress!=null){req.progress?.(m.progress);return;}
    pending.delete(m.id);
    if(m.error) req.reject(m.aborted?new DOMException('操作已取消','AbortError'):new Error(m.error));
    else req.resolve(m.result);
  });
  rpc('ready').catch(e=>notify(e.message,true));
}
export async function choose(force=false){
  if(target && !force)return target;
  const chosen=desktop?await rpc('choose'):await window.showDirectoryPicker({mode:'readwrite'});
  if(!chosen)throw new DOMException('已取消选择','AbortError');
  target=chosen;
  return target;
}
export function reveal(){return rpc('open');}

async function nativeStream(name,blob,signal,progress,sub=false,task=null,asset=false){
  let result;
  await rpc(asset?'asset':'begin',{name,size:blob.size,sub});
  const prefix=task?.archive.prefix;
  const offset=prefix?.size||0;
  if(offset){
    try{
      await copyFiles(task.group.files,name,prefix.start,offset,signal,progress,false,'prefix');
    }catch(e){await rpc('abort');throw e;}
  }
  await streamCopy(blob.slice(offset),{
    async write(bytes){
      // Bound both the binary frame and serialized message size.
      for(let i=0;i<bytes.length;i+=384*1024){
        signal?.throwIfAborted();
        const part=bytes.subarray(i,i+384*1024);
        let text='';
        if(!part.toBase64) for(let j=0;j<part.length;j+=8192)text+=String.fromCharCode(...part.subarray(j,j+8192));
        await rpc('write',{data:part.toBase64?part.toBase64():btoa(text)});
      }
    },
    async close(){result=await rpc('end');},
    abort:()=>rpc('abort')
  },signal,n=>progress?.(offset+n));
  return result;
}
export async function saveAsset(item,signal){
  if(!desktop){downloadFile(item);return '已请求下载 '+item.name;}
  await choose();signal.throwIfAborted();
  const name=await nativeStream(item.name,item.blob,signal,undefined,false,null,true);
  return '已保存 '+name;
}
async function copyFiles(files,name,start,size,signal,progress,sub=false,op='copy'){
  signal.throwIfAborted();
  const cancel=()=>web.postMessage({op:'cancel'});
  signal.addEventListener('abort',cancel,{once:true});
  try{
    const ids=files.every(f=>inputIds.has(f))?files.map(f=>inputIds.get(f)):null;
    return await rpc(op,{name,sub,start,size,inputIds:ids,sizes:files.map(f=>f.size),times:files.map(f=>f.lastModified)},ids?null:files,progress);
  }finally{signal.removeEventListener('abort',cancel);}
}
// A browser-supplied virtual File has no OS path. Only fall back for a failed
// WebView marshalling call, never on file access errors or a changed source.
function isVirtual(e){
  return e.name==='DataCloneError'||/additional File object|postMessageWithAdditionalObjects/.test(e.message);
}
export function restoreWriter(){
  const names=new Set();
  return async(task,signal,progress)=>{
    const a=task.archive;
    if(!canWrite){
      check(!a.volumes,'BROWSER','保存 RAR 分卷需要支持目录写入的浏览器。');
      const name=await freeName(a.name,n=>names.has(n.toLowerCase()));
      names.add(name.toLowerCase());downloadFile({name,blob:a.blob});
      return {name,requested:true};
    }
    if(!desktop)return saveSet(target,task,signal,progress);
    if(a.volumes){
      signal.throwIfAborted();
      const dir=await rpc('dir',{name:a.name+'.volumes'});
      let written=0;
      for(const [i,v] of a.volumes.entries()){
        const step=n=>progress(written+n);
        try{await copyFiles([task.group.files[i]],v.name,0,v.blob.size,signal,step,true);}
        catch(e){
          if(!isVirtual(e))throw e;
          await nativeStream(v.name,v.blob,signal,step,true);
        }
        written+=v.blob.size;
        task.output=dir;task.written=written;
      }
      return dir;
    }
    try{
      if(task.memory)return await nativeStream(a.name,a.blob,signal,progress);
      if(a.adjusted)return await nativeStream(a.name,a.blob,signal,progress,false,task);
      return await copyFiles(task.group.files,a.name,a.start,a.blob.size,signal,progress);
    }catch(e){
      if(!isVirtual(e))throw e;
      return nativeStream(a.name,a.blob,signal,progress);
    }
  };
}
export async function extractionFolder(base,signal){
  await choose();
  if(!desktop)return folderSink(target,base);
  const name=await rpc('dir',{name:base});
  return {add:(path,data)=>nativeStream(path,new Blob([data]),signal,undefined,true),finish:()=>name};
}

export function scan(group,deep,signal,progress){
  signal.throwIfAborted();
  workerURL??=URL.createObjectURL(new Blob([document.getElementById('scan-code').textContent],{type:'text/javascript'}));
  return new Promise((resolve,reject)=>{
    const w=new Worker(workerURL);
    const stop=()=>{w.terminate();signal.removeEventListener('abort',cancel);};
    const cancel=()=>{stop();reject(new DOMException('已取消扫描','AbortError'));};
    signal.addEventListener('abort',cancel,{once:true});
    w.onerror=()=>{stop();reject(new Error('扫描线程中断，请减少文件数量后重试。'));};
    w.onmessage=({data})=>{
      if(data.value!=null){progress(data.value);return;}
      stop();
      if(data.error)reject(new PackError(data.code,data.error));
      else resolve(data.result);
    };
    try{w.postMessage({group,deep});}catch(e){stop();reject(e);}
  });
}

// DataTransferItem references expire at the end of the drop event. Capture them before awaiting.
export async function dropped(transfer,signal){
  const entries=Array.from(transfer.items||[],i=>i.webkitGetAsEntry?.()).filter(Boolean);
  if(!entries.length || entries.every(e=>e.isFile))return Array.from(transfer.files);
  const files=[];
  async function visit(entry,level){
    signal.throwIfAborted();
    check(level<48 && files.length<1000,'LIMIT','单次导入最多 1,000 个文件、48 层目录。');
    if(entry.isFile){
      const file=await new Promise((resolve,reject)=>entry.file(resolve,reject));
      files.push({file,path:entry.fullPath.slice(1)});
    }else if(entry.isDirectory){
      const reader=entry.createReader();
      while(true){
        const list=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));
        if(!list.length)break;
        for(const child of list)await visit(child,level+1);
      }
    }
  }
  for(const e of entries)await visit(e,0);
  return files;
}
