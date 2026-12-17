import { check } from '../core/bytes.js';

export const GiB=1024**3;
export function candidate(t){
  return !!t.archive && !t.archive.uncertain && !t.archive.nested && !t.group?.issue;
}
export function directSpec(task){
  check(candidate(task),'INPUT','请选择已验证的独立压缩包。');
  const a=task.archive;
  const files=task.memory?[]:task.group.files;
  const size=task.memory?0:a.prefix?.size??a.size??a.blob.size;
  const start=task.memory?0:a.prefix?.start??a.start;
  const patch=task.memory?a.blob:a.prefix?a.blob.slice(size):null;
  check(!a.adjusted || task.memory || a.prefix,'INPUT','缺少已修正的目录。');
  check(start>=0 && size>=0 && start+size<=files.reduce((s,f)=>s+f.size,0),'INPUT','压缩包边界已改变。');
  check(!patch || patch.size<=34*1024*1024,'LIMIT','内存补丁超出额度。');
  return {files,patch,fields:{format:a.format,size,start,name:a.name,volumes:a.volumes?.map(v=>v.engineName)}};
}
export function estimate(rows){
  let bytes=0,need=0,largest=0,count=0;
  for(const r of rows){
    if(!r.plan || r.disabled)continue;
    const p=r.plan;
    bytes+=p.bytes;count+=p.count;
    need+=p.bytes+p.count*4096+1048576;
    largest=Math.max(largest,p.largest);
    check(Number.isSafeInteger(need),'LIMIT','本批预计容量过大，请分批解压。');
  }
  return {bytes,need,largest,count};
}
export function capacity(disk,plan,reserves){
  const reserve=disk.system?reserves.system:reserves.other;
  const usable=Math.max(0,disk.free-reserve*GiB);
  const reason=disk.format==='FAT32' && plan.largest>=4*GiB?'FAT32 单文件上限为 4 GiB 以下':
    disk.free-reserve*GiB<plan.need?'剩余空间不足或低于保护线':'';
  return {usable,reserve,reason};
}
export function recommend(disks,plan,reserves){
  const score=d=>Number(!!capacity(d,plan,reserves).reason)*10+Number(!!d.system)*4+Number(!!d.removable)*2;
  return [...disks].sort((a,b)=>score(a)-score(b)||b.free-a.free)[0];
}
export function publicResult(t){
  const d=t.direct;
  if(!d)return undefined;
  return {status:d.state,output:d.output||'',written:d.bytes||0,count:d.count||0,
    archives:d.archives||0,message:d.error||''};
}
export async function executeDirect(rows,decode,signal,update=()=>{}){
  const selected=rows.filter(r=>r.plan && !r.disabled);
  for(const r of selected)r.task.direct={state:'queued'};
  for(const r of selected){
    const t=r.task;
    if(signal.aborted){t.direct={state:'cancelled'};update(r);continue;}
    t.direct={state:'running'};update(r);
    try{
      const result=await decode(r);
      // A completed atomic rename wins a late cancellation.
      t.direct={...result,state:'done'};
    }catch(e){
      const cancelled=signal.aborted||e.name==='AbortError';
      t.direct={state:cancelled?'cancelled':'failed',error:cancelled?'':e.message};
    }
    update(r);
  }
  return selected.map(r=>publicResult(r.task));
}
