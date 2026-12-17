import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recover } from '../src/restore/detect.js';
import { example, makeZip } from '../scripts/fixtures.mjs';
import { inspect } from '../src/core/inspect.js';
const fixture = name=>readFileSync(new URL('./fixtures/'+name,import.meta.url));
const movie=fixture('preview.mp4');
const {zip,records}=example();
const samples=[
  ['ZIP',zip,'zip'],['ZIP64',fixture('large-format.zip'),'zip'],
  ['7z',fixture('sample.7z'),'7z'],['RAR 4',fixture('sample4.rar'),'rar'],
  ['RAR 5',fixture('sample5.rar'),'rar']
];
function input(buffers,name='海风港.mp4') {return new File(buffers,name,{type:'video/mp4'});}
async function sameBlob(out,bytes) {
  assert.ok(out.found); assert.equal(out.blob.size,bytes.length);
  assert.deepEqual(Buffer.from(await out.blob.arrayBuffer()),bytes);
}
for (const [format,raw,ext] of samples) {
  test(format+' 改名和视频拼接两种情况均与原包逐字节相等',async()=>{
    for(const prefix of [Buffer.alloc(0),movie]){
      const out=await recover(input([prefix,raw]));
      assert.equal(out.format,format);assert.equal(out.start,prefix.length);
      assert.equal(out.name,'海风港.'+ext);await sameBlob(out,raw);
    }
  });
  test(format+' 被截断时不提供整包下载',async()=>{
    const rawCut=raw.subarray(0,raw.length-2);
    for(const prefix of [Buffer.alloc(0),movie]) {
      try {const result=await recover(input([prefix,rawCut])); assert.ok(!result.found);}
      catch(e){assert.equal(e.name,'PackError');}
    }
  });
}
test('正常视频、未知文件和纯图片不伪造下载',async()=>{
  for (const v of [movie,example().cover,Buffer.from('a regular file')])
    assert.equal((await recover(input([v]))).found,false);
});
test('带注释和绝对目录偏移的 ZIP 会修正位置，保留全部原始字节',async()=>{
  const out=await recover(input([movie,makeZip(records,{offset:movie.length,comment:'CN'})]));
  assert.equal(out.adjusted,true);
  await sameBlob(out,makeZip(records,{comment:'CN'}));
});
test('单项超过预览上限仍可直接还原整个压缩包',async()=>{
  const content=Buffer.alloc(33*1024*1024,17);
  const raw=makeZip([{path:'assets/world.bin',data:content,method:8}]);
  const out=await recover(input([movie,raw]));
  assert.ok((await inspect(out.blob)).entries[0].reason.includes('32 MiB'));
  await sameBlob(out,raw);
});
test('目录超过 3000 项、单项加密标记，不阻止保留原包',async()=>{
  const raw=makeZip(Array.from({length:3010},(_,i)=>({path:i+'.txt',flags:i===3?1:0,data:'x'})));
  const out=await recover(input([movie,raw]));
  assert.equal(out.count,3010);assert.equal(out.encrypted,true);
  await sameBlob(out,raw);
});
test('文件名去掉重复后缀、路径和双向控制字符',async()=>{
  const out=await recover(input([zip],'../岛屿.zip.MP4'));
  assert.equal(out.name,'岛屿.zip');
  const weird=await recover(input([zip],'dir/abc\u202e.mp4'));
  assert.ok(!weird.name.includes('\u202e'));
  assert.equal((await recover(input([zip],'NUL.mp4'))).name,'游戏资源.zip');
});
test('错误目录、分卷、7z 头部损坏时停止',async()=>{
  const corrupted=Buffer.from(zip); corrupted.writeUInt16LE(2,corrupted.length-18);
  await assert.rejects(recover(input([corrupted])), {code:'SPLIT'});
  const bad=fixture('sample.7z');bad[17]^=1;
  await assert.rejects(recover(input([bad])),{code:'7Z'});
  const rar=fixture('sample5.rar');rar[9]^=1;
  await assert.rejects(recover(input([rar])),{code:'RAR'});
});
test('分块查找可处理跨块的包头，并可取消',async()=>{
  const prefix=Buffer.alloc(10*1024*1024-4);
  const data=fixture('sample.7z');
  const file=input([prefix,data]);
  assert.equal((await recover(file)).canScan,true);
  const controller=new AbortController();
  await assert.rejects(recover(file,{deep:true,signal:controller.signal,onProgress:()=>controller.abort()}),{name:'AbortError'});
  await sameBlob(await recover(file,{deep:true}),data);
});
test('识别大 MP4 后的压缩包时跳过视频主体',async()=>{
  const ftyp=movie.subarray(0,movie.readUInt32BE(0));
  const mdat=Buffer.alloc(16*1024*1024);
  mdat.writeUInt32BE(1);mdat.write('mdat',4);mdat.writeBigUInt64BE(BigInt(mdat.length),8);
  const data=fixture('sample5.rar');
  const file=input([ftyp,mdat,data]);
  let read=0;
  const watched={size:file.size,name:file.name,slice(from,to,...extra){read+=to-from;return file.slice(from,to,...extra);}};
  await sameBlob(await recover(watched),data);
  assert.ok(read < 80000);
});
test('空文件与空压缩包分别处理',async()=>{
  await assert.rejects(recover(input([])),{code:'EMPTY'});
  const empty=makeZip([]);
  await sameBlob(await recover(input([movie,empty])),empty);
});
