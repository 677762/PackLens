import { publicResult } from './direct.js';
import { check } from '../core/bytes.js';
import { unsafePath } from '../core/policy.js';

export const chunkSize=2*1024*1024;

// Backpressure is intentional. No second read until the previous write has settled.
export async function streamCopy(blob, sink, signal, progress=()=>{}) {
  try {
    for(let offset=0;offset<blob.size;){
      signal?.throwIfAborted();
      const end=Math.min(offset+chunkSize,blob.size);
      const chunk=new Uint8Array(await blob.slice(offset,end).arrayBuffer());
      check(chunk.byteLength===end-offset,'SHORT','源文件已改变或读取不完整。');
      signal?.throwIfAborted();
      await sink.write(chunk);
      offset=end;
      progress(offset,blob.size);
    }
    signal?.throwIfAborted();
    await sink.close();
  } catch(error) {
    try { await sink.abort(); } catch {}
    throw error;
  }
}

export function numbered(name,n){
  const dot=name.lastIndexOf('.')>0?name.lastIndexOf('.'):name.length;
  return n<=1?name:name.slice(0,dot)+' ('+n+')'+name.slice(dot);
}
export async function freeName(name,exists){
  check(!unsafePath(name) && !name.includes('/'),'PATH','输出文件名不安全。');
  for(let n=1;n<=10000;n++) {
    const candidate=numbered(name,n);
    if(!await exists(candidate)) return candidate;
  }
  check(false,'EXISTS','同名文件过多，请更换输出目录。');
}

export async function availableName(dir,name) {
  return freeName(name, async leaf=>{
    try { await dir.getFileHandle(leaf); return true; }
    catch(e) {
      if(e.name==='NotFoundError') return false;
      if(e.name==='TypeMismatchError') return true;
      throw e;
    }
  });
}
export async function saveToDirectory(dir,item,signal,progress){
  const name=await availableName(dir,item.name);
  signal?.throwIfAborted();
  const handle=await dir.getFileHandle(name,{create:true});
  check((await handle.getFile()).size===0,'EXISTS','同名文件已存在，操作已停止。');
  const stream=await handle.createWritable({mode:'exclusive'});
  await streamCopy(item.blob,stream,signal,progress);
  return name;
}

// A volume set is one task. Keep the RAR volume names together in a fresh directory.
export async function saveSet(dir,task,signal,progress) {
  signal?.throwIfAborted();
  if(!task.archive.volumes) return saveToDirectory(dir,task.archive,signal,progress);
  const name=await availableName(dir,task.archive.name+'.volumes');
  signal?.throwIfAborted();
  const root=await dir.getDirectoryHandle(name,{create:true});
  let offset=0;
  for(const part of task.archive.volumes){
    await saveToDirectory(root,part,signal,n=>progress?.(offset+n,task.archive.size));
    offset+=part.blob.size;
    task.output=name;task.written=offset;
  }
  return name;
}
export function archiveBytes(a){return a.size??a.blob.size;}
export async function runQueue(tasks,save,{signal,notify=()=>{},retry=false}={}){
  const pending=tasks.filter(t=>t.archive && (!retry || ['failed','cancelled'].includes(t.state)));
  let finished=0;
  const total=pending.reduce((n,t)=>n+archiveBytes(t.archive),0);
  for(const t of pending) Object.assign(t,{state:'queued',written:0,output:'',error:''});
  for(const t of pending){
    if(signal?.aborted){ t.state='cancelled';continue; }
    t.state='writing';
    // A transient write to a staging file is not a committed output.
    const progress=n=>notify(t,finished+n,total);
    progress(0);
    try{
      const result=await save(t,signal,progress);
      t.state=result.requested?'requested':'saved';
      t.output=result.name||result;
      if(t.state==='saved') t.written=archiveBytes(t.archive);
    } catch(e){
      t.state=signal?.aborted || e.name==='AbortError'?'cancelled':'failed';
      t.error=t.state==='failed'?e.message||'文件写入失败':'用户取消';
    }
    finished+=t.written;
    notify(t,finished,total);
  }
  return pending;
}

export function report(tasks) {
  return tasks.map(t=>({
    ...(t.direct?{unpack:publicResult(t)}:{}),
    input:t.path||t.file.name,format:t.archive?.format||t.hint||'未知',start:t.archive?.start??null,
    endExclusive:t.archive?.uncertain?null:t.archive?.end??null,bytes:t.archive?archiveBytes(t.archive):t.file.size,
    volumes:t.archive?.volumes?.map(v=>v.name),status:t.state||(t.archive?'ready':'unavailable'),
    written:t.written||0,output:t.output||'',integrity:t.archive?.proof||'未确认',
    message:t.error||t.issue||''
  }));
}
