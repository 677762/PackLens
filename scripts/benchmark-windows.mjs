// Launch an instrumented desktop build with one local MP4-prefixed ZIP64 at a time.
// Process one pair at a time. Clean only known artifacts in the freshly created scratch directories.
import { execFileSync } from 'node:child_process';
import { mkdtempSync,readFileSync,readdirSync,unlinkSync,statSync,rmdirSync } from 'node:fs';
import { resolve,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const [base,...requested]=process.argv.slice(2);
if(!base || process.platform!=='win32')throw Error('请传入 Windows 临时目录路径。');
if(resolve(base).slice(0,2).toLowerCase()===(process.env.SystemDrive||'C:').toLowerCase()
   && process.env.PACKLENS_ALLOW_SYSTEM_DISK!=='1')throw Error('请指定非系统盘临时目录，建议使用 F 盘。');
const project=fileURLToPath(new URL('../',import.meta.url));
const bench=mkdtempSync(join(resolve(base),'PackLens-Benchmark-'));
const read=f=>JSON.parse(readFileSync(f,'utf8'));
const reference=readFileSync(join(project,'docs/performance.ndjson'),'utf8').trim().split(/\r?\n/).map(s=>JSON.parse(s));
const exec=(exe,args,cwd=project)=>execFileSync(exe,args,{windowsHide:true,encoding:'utf8',cwd,timeout:600000});
function removeKnown(file,folder=false){
  try{if(folder)rmdirSync(file);else unlinkSync(file);}
  catch(e){if(!['ENOENT','ENOTEMPTY'].includes(e.code))throw e;}
}
try{
exec(process.execPath,['scripts/windows.mjs','--qa',bench]);
for(const bytes of (requested.length?requested:[1,5,10,20,21])){
  const GiB=Number(bytes),ref=reference.find(r=>r.GiB===GiB);
  assert.ok(ref,'请先通过 benchmark.mjs 生成对应体积的 SHA-256 基准');
  const work=mkdtempSync(join(bench,'case-'+GiB+'-')),input=join(work,'input.mp4'),out=join(work,'qa-output','input.zip');
  try {
    exec(process.execPath,['scripts/benchmark.mjs',work,'--fixture',String(GiB)]);
    const size=statSync(input).size;
    exec(join(bench,'PackLens.exe'),[input],work);
    const result=read(join(work,'qa-result.json')),mem=read(join(work,'qa-memory.json'));
    assert.ok(result.ok,JSON.stringify(result));assert.equal(statSync(input).size,size);
    assert.deepEqual(readdirSync(join(work,'qa-output')),['input.zip']);
    assert.equal(statSync(out).size,ref.bytes);
    const script="import hashlib, sys, zipfile; p=sys.argv[1]; print(hashlib.file_digest(open(p,'rb'),'sha256').hexdigest()); z=zipfile.ZipFile(p); assert len(z.infolist())==1 and z.testzip() is None";
    const sha256=exec('python',['-c',script,out]).trim();
    assert.equal(sha256,ref.sha256);
    const ms=result.log.at(-1).copyMs;
    assert.ok(ms>0 && mem.hostPeak>0 && mem.peakSum>0);
    console.log(JSON.stringify({GiB,bytes:ref.bytes,copyMs:ms,hostPeak:mem.hostPeak,workingSetSumSample:mem.peakSum,
      cancellation:true,retry:true,sha256,zipfileCRC:true}));
  }finally{
    for(const p of [input,out])removeKnown(p);
    for(const n of ['qa-log.txt','qa-memory.json','qa-result.json','qa-error.txt'])removeKnown(join(work,n));
    removeKnown(join(work,'qa-output'),true);
    removeKnown(work,true);
  }
}
}finally{
  removeKnown(join(bench,'PackLens.exe'));
  removeKnown(bench,true);
}
