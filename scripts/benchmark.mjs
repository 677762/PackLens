// node scripts/benchmark.mjs <scratch directory> [1 5 10 20]
// Temporary files are created with wx in a new scratch subdirectory and only those files are removed.
import { openSync, closeSync, writeSync, ftruncateSync, unlinkSync, mkdtempSync, rmdirSync, readFileSync, statfsSync, createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve,join } from 'node:path';
import { recover } from '../src/restore/detect.js';
import { streamCopy } from '../src/restore/queue.js';
// Node on Windows can truncate fs.openAsBlob().size to uint32. Use explicit 64-bit ranges.
async function diskFile(path) {
  const fd=await open(path,'r');
  function part(start,size){
    return {size,close:()=>fd.close(),slice:(from,to=size)=>part(start+from,to-from),
      async arrayBuffer(){
        assert(size<=2*2**20);
        const buf=new Uint8Array(size);
        const {bytesRead}=await fd.read(buf,0,size,start);
        assert.equal(bytesRead,size);
        return buf.buffer;
      }};
  }
  return part(0,(await fd.stat()).size);
}
import assert from 'node:assert/strict';

const GiB=2**30,MiB=2**20;
const [,script,dir,...sizes]=process.argv;
const prefix=readFileSync(new URL('../tests/fixtures/preview.mp4',import.meta.url));
const time=()=>performance.now();
const elapsed=t=>+((time()-t)/1000).toFixed(3);
if(!dir) throw Error('请传入已有的临时目录路径');
if(process.platform==='win32' && resolve(dir).slice(0,2).toLowerCase()===(process.env.SystemDrive||'C:').toLowerCase()
   && process.env.PACKLENS_ALLOW_SYSTEM_DISK!=='1')
  throw Error('请把大文件测试放在非系统盘，例如 F 盘。');
const digest=async (file,start=0)=>{
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file,{start,highWaterMark:2*MiB})) hash.update(chunk);
  return hash.digest('hex');
};

// Standards-compliant ZIP64, one stored entry of zero bytes. The payload is a file extent,
// never a zero-length mock or an in-memory file. The copy step actually writes every byte.
function make(path,size){
  const name=Buffer.from('游戏/data.bin'), zero=Buffer.alloc(4*MiB);
  let crc=0;
  for(let i=0;i<size;i+=zero.length) crc=crc32(zero.subarray(0,Math.min(size-i,zero.length)),crc);
  const local=Buffer.alloc(30), extra=Buffer.alloc(20), entry=Buffer.alloc(46);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(45,4); local.writeUInt16LE(0x800,6);
  local.writeUInt16LE(0x5821,12);local.writeUInt32LE(crc,14);
  local.fill(255,18,26);local.writeUInt16LE(name.length,26);local.writeUInt16LE(extra.length,28);
  extra.writeUInt16LE(1);extra.writeUInt16LE(16,2);
  for(const p of [4,12]) extra.writeBigUInt64LE(BigInt(size),p);
  entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(45,4);local.copy(entry,6,4);
  const head=Buffer.concat([local,name,extra]), cd=Buffer.concat([entry,name,extra]), off=head.length+size;
  const end=Buffer.alloc(56),loc=Buffer.alloc(20),term=Buffer.alloc(22);
  end.writeUInt32LE(0x06064b50);end.writeBigUInt64LE(44n,4);end.writeUInt16LE(45,12);end.writeUInt16LE(45,14);
  for(const p of [24,32]) end.writeBigUInt64LE(1n,p);
  end.writeBigUInt64LE(BigInt(cd.length),40);end.writeBigUInt64LE(BigInt(off),48);
  loc.writeUInt32LE(0x07064b50);loc.writeBigUInt64LE(BigInt(off+cd.length),8);loc.writeUInt32LE(1,16);
  term.writeUInt32LE(0x06054b50);term.fill(255,8,20);
  const fd=openSync(path,'wx');
  try{
    writeSync(fd,Buffer.concat([prefix,head]));
    ftruncateSync(fd,prefix.length+off);
    const tail=Buffer.concat([cd,end,loc,term]);
    assert.equal(writeSync(fd,tail,0,tail.length,prefix.length+off),tail.length);
  }finally{closeSync(fd);}
}

if(sizes[0]==='--fixture'){
  const n=Number(sizes[1]);
  if(!Number.isSafeInteger(n)||n<1||n>100)throw Error('GiB must be 1..100');
  const fs=statfsSync(dir);
  if(fs.bavail*fs.bsize<(2*n+5)*GiB)throw Error('预留空间不足');
  make(join(dir,'input.mp4'),n*GiB);
} else if(sizes[0]==='--copy'){
  const source=join(dir,'input.mp4'),out=join(dir,'copy.zip');
  const blob=await diskFile(source);
  const base=process.memoryUsage.rss();
  const t=time(),a=await recover(blob),scan=elapsed(t);
  assert.equal(a.start,prefix.length);assert.equal(a.format,'ZIP64');
  const fd=await open(out,'wx');
  const stamp=time();
  await streamCopy(a.blob,{
    async write(data){
      const r=await fd.write(data);
      assert.equal(r.bytesWritten,data.length);
    },
    async close(){await fd.sync();await fd.close();},
    async abort(){await fd.close();}
  });
  const seconds=elapsed(stamp);
  const result={bytes:a.blob.size,scan,seconds,MiBs:+(a.blob.size/MiB/seconds).toFixed(1),
    baseMiB:+(base/MiB).toFixed(1),peakMiB:+(process.resourceUsage().maxRSS/1024).toFixed(1)};
  const hash=await digest(out);
  assert.equal(hash,await digest(source,prefix.length));
  const copy=await diskFile(out);
  assert.equal((await recover(copy)).count,1);
  await copy.close();await blob.close();
  const py=spawnSync('python',['-c','import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(len(z.namelist()))',out],{encoding:'utf8'});
  assert.equal(py.status,0,py.stderr);
  console.log(JSON.stringify({...result,sha256:hash,zipfileCRC:true}));
} else {
  if(!sizes.length)throw Error('请明确指定测试大小（GiB）。');
  for(const s of sizes){
    const n=Number(s);
    if(!Number.isSafeInteger(n)||n<1)throw Error('GiB must be an integer');
    const fs=statfsSync(dir);
    if(fs.bavail*fs.bsize<(2*n+5)*GiB)throw Error('预留空间不足');
    const tmp=mkdtempSync(join(resolve(dir),'packlens-bench-'));
    const path=join(tmp,'input.mp4'),out=join(tmp,'copy.zip');
    try{
      make(path,n*GiB);
      const proc=spawnSync(process.execPath,[fileURLToPath(import.meta.url),tmp,'--copy'],{encoding:'utf8'});
      assert.equal(proc.status,0,proc.stderr);
      console.log(JSON.stringify({GiB:n,node:process.version,platform:process.platform,...JSON.parse(proc.stdout)}));
    }finally{
      for(const p of [path,out])try{unlinkSync(p);}catch(e){if(e.code!=='ENOENT')throw e;}
      rmdirSync(tmp);
    }
  }
}
