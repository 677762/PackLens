import { check, PackError } from '../core/bytes.js';
import { freeName, saveSet, streamCopy, saveToDirectory } from '../restore/queue.js';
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
      if(['copy','asset','begin','packageFiles','changeSuffix','picture','compressVideo','compressZip','splitFile','joinFile'].includes(op)&&!fields.inPlace){
        const floor=id=>{
          const field=document.getElementById(id);
          check(field.checkValidity()&&Number.isInteger(field.valueAsNumber),'LIMIT','请先在磁盘管理中修正空间保护线。');
          return field.valueAsNumber;
        };
        message.systemReserve=floor('sysFloor');
        message.otherReserve=floor('otherFloor');
      }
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
    else if(m.made){
      const results=await Promise.all(m.made.map(async(name,i)=>{
        if(m.firstId==null)return {name};
        try{
          const file=await e.additionalObjects[i].getFile();
          inputIds.set(file,m.firstId+i);
          return {name,file,hashes:m.hashes};
        }catch{return {name};}
      }));
      req.resolve(results);
    }else if(m.fileId!=null){
      let file;
      try{
        file=await e.additionalObjects[0].getFile();
        inputIds.set(file,m.fileId);
      }catch{}
      req.resolve({name:m.result,file});
    }else req.resolve(m.result);
  });
  rpc('ready').catch(e=>notify(e.message,true));
}
export async function choose(force=false){
  if(target && !force)return target;
  const chosen=desktop?await rpc('choose'):await window.showDirectoryPicker({mode:'readwrite'});
  if(!chosen)throw new DOMException('已取消选择','AbortError');
  target=chosen;
  if(desktop)window.dispatchEvent(new Event('outputchange'));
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

export function diskList(){return rpc('disks');}
export function cleanStages(){return rpc('clean');}
export function pauseNative(pause){web.postMessage({op:pause?'pause':'resume'});}
export async function defaultFolder(root,format){
  target=await rpc('defaultFolder',{name:root,format});
  window.dispatchEvent(new Event('outputchange'));
  return target;
}
export async function nativeUnpack(spec,options,signal,progress){
  signal.throwIfAborted();
  const {fields,patch,files}=spec;
  const ids=files.every(f=>inputIds.has(f))?files.map(f=>inputIds.get(f)):null;
  const stop=()=>web.postMessage({op:'cancel'});
  signal.addEventListener('abort',stop,{once:true});
  try{
    if(patch){
      await rpc('clearPatch');
      const chunk=384*1024;
      for(let pos=0;pos<patch.size;pos+=chunk){
        signal.throwIfAborted();
        const part=new Uint8Array(await patch.slice(pos,pos+chunk).arrayBuffer());
        let text='';
        if(!part.toBase64)for(let i=0;i<part.length;i+=8192)text+=String.fromCharCode(...part.subarray(i,i+8192));
        await rpc('patch',{data:part.toBase64?part.toBase64():btoa(text)});
      }
    }
    signal.throwIfAborted();
    const op=options.fingerprint?'fingerprint':options.verify?'verify':options.inspect?'inspect':'unpack';
    return await rpc(op,{...fields,inputIds:ids,compare:!!options.compare,quick:!!options.quick,
      times:files.map(f=>f.lastModified),sizes:files.map(f=>f.size),password:options.password,
      reserve:options.reserve,nested:options.nested},ids?null:files,progress);
  }finally{
    signal.removeEventListener('abort',stop);
    if(patch)await rpc('clearPatch').catch(()=>{});
  }
}

// Only actual user-supplied files (or prior host-produced read handles) cross the native boundary.
export async function writeTool(op,items,fields,signal,progress){
  if(!fields.inPlace)await choose();
  signal.throwIfAborted();
  const files=items.map(i=>i.file);
  const ids=files.map(f=>inputIds.get(f)??-1);
  const physical=files.filter((f,i)=>ids[i]<0);
  const stop=()=>web.postMessage({op:'cancel'});
  signal.addEventListener('abort',stop,{once:true});
  try{
    const result=await rpc(op,{...fields,inputIds:ids,sizes:files.map(f=>f.size),
      times:files.map(f=>f.lastModified)},physical.length?physical:null,progress);
    return typeof result==='string'?{name:result}:result;
  }catch(e){
    if(isVirtual(e))throw Error('无法取得本机文件路径，请先保存到磁盘，再通过「添加文件」选择。');
    throw e;
  }finally{signal.removeEventListener('abort',stop);}
}

export async function saveImage(name,blob,signal){
  if(!canWrite){downloadFile({name,blob});return name;}
  const dir=await choose();
  signal.throwIfAborted();
  if(!desktop)return saveToDirectory(dir,{name,blob},signal);
  return nativeStream(name,blob,signal,null,false,null,true);
}

// Serialize the optional image worker. A cancelled preview must finish before the next upload.
let pictureQueue=Promise.resolve(),formats;
export function pictureFormats(){
  return formats??=desktop?rpc('pictureProbe').then(m=>m.formats).catch(()=>null):Promise.resolve(null);
}
export function nativePicture(file,options,signal,name){
  const task=pictureQueue.then(async()=>{
    signal.throwIfAborted();
    const cancel=()=>web.postMessage({op:'pictureStop'});
    let staged=false;
    try{
      const chunk=384*1024;
      for(let start=0;start<file.size;start+=chunk){
        signal.throwIfAborted();
        const bytes=new Uint8Array(await file.slice(start,start+chunk).arrayBuffer());
        let text='';
        if(!bytes.toBase64)for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));
        staged=true;
        await rpc('pictureChunk',{start,size:file.size,data:bytes.toBase64?bytes.toBase64():btoa(text)});
      }
      signal.throwIfAborted();
      signal.addEventListener('abort',cancel,{once:true});
      const result=await rpc('picture',{size:file.size,format:options.ext,name,inPlace:!name,data:JSON.stringify(options)});
      staged=false;
      return result;
    }finally{
      signal.removeEventListener('abort',cancel);
      if(staged)await rpc('pictureReset').catch(()=>{});
    }
  });
  pictureQueue=task.catch(()=>{});
  return task;
}
