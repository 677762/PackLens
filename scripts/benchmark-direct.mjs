// Direct extraction only. Do not run beside other large benchmarks.
import { execFileSync } from 'node:child_process';
import { statfsSync, statSync, mkdtempSync, realpathSync, lstatSync, readdirSync, unlinkSync, rmdirSync, createReadStream } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const [base,...sizes]=process.argv.slice(2);
if(!base || !sizes.length || process.platform!=='win32')throw Error('请明确指定 Windows 非系统盘测试目录和样本大小（GiB）。');
const root=realpathSync.native(resolve(base)),gib=2**30;
assert.ok(/^[a-z]:\\/i.test(root) && root.slice(0,2).toLowerCase()!==process.env.SystemDrive.toLowerCase());
const sdk=resolve('vendor/native7z/7z.dll');
const offset=statSync('tests/fixtures/preview.mp4').size;
// The generator writes a single stored ZIP64 member consisting of N GiB of zeros.
for(const value of sizes){
  const GiB=Number(value);
  assert.ok(Number.isInteger(GiB)&&GiB>0&&GiB<=100);
  const space=statfsSync(root);
  if(space.bavail*space.bsize < (2*GiB+24)*gib)throw Error('可用容量须大于样本两倍加 24 GiB。');
  const dir=mkdtempSync(join(root,'PackLens-Direct-')),exe=join(dir,'bench.exe');
  const output=join(dir,'game','游戏','data.bin');
  const run=(cmd,args,cwd=process.cwd())=>execFileSync(cmd,args,{cwd,windowsHide:true,encoding:'utf8',
    env:{...process.env,TMP:dir,TEMP:dir},timeout:1500000});
  try{
    run(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
      ['/nologo','/platform:x64','/optimize+','/codepage:65001','/r:System.Web.Extensions.dll','/out:'+exe,
        ...['windows/Output.cs','windows/Storage.cs','windows/Seven.cs','windows/Unpack.cs','tests/DirectBench.cs'].map(f=>resolve(f))]);
    run(process.execPath,['scripts/benchmark.mjs',dir,'--fixture',value]);
    const inputBytes=statSync(join(dir,'input.mp4')).size;
    const result=JSON.parse(run(exe,[sdk,String(offset),String(GiB*gib)],dir));
    assert.equal(statSync(output).size,GiB*gib);
    assert.equal(statSync(join(dir,'input.mp4')).size,inputBytes);
    assert.deepEqual(readdirSync(dir).sort(),['7zip-26.06-x64','bench.exe','game','input.mp4']);
    // No more reads of the synthetic source. Free its space before hashing the output.
    const generated=join(dir,'input.mp4');
    assert.equal(realpathSync.native(generated),generated);
    assert.equal(dirname(dir),root);
    unlinkSync(generated);
    const actual=createHash('sha256'),expected=createHash('sha256'),zero=Buffer.alloc(4*1024*1024);
    for await(const part of createReadStream(output,{highWaterMark:zero.length})){
      actual.update(part);expected.update(zero.subarray(0,part.length));
    }
    const sha256=actual.digest('hex');assert.equal(sha256,expected.digest('hex'));
    console.log(JSON.stringify({GiB,inputBytes,...result,sha256}));
  }finally{
    assert.equal(dirname(dir),root);
    assert.ok(basename(dir).startsWith('PackLens-Direct-') && !lstatSync(dir).isSymbolicLink());
    const remove=(file,folder=false)=>{
      try{
        assert.equal(realpathSync.native(file),file);
        if(folder)rmdirSync(file);else unlinkSync(file);
      }catch(e){if(e.code!=='ENOENT')throw e;}
    };
    remove(join(dir,'input.mp4'));remove(output);remove(dirname(output),true);remove(join(dir,'game'),true);
    remove(join(dir,'7zip-26.06-x64','7z.dll'));remove(join(dir,'7zip-26.06-x64'),true);remove(exe);remove(dir,true);
  }
}
