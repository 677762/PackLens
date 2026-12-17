import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { makeZip,example } from '../scripts/fixtures.mjs';
import { scanFile,nestedFile,gameHeader } from '../src/restore/scan.js';
import { groupInputs,inspectGroup } from '../src/volumes/groups.js';
import { chunkSize,streamCopy,runQueue,report,saveSet,freeName } from '../src/restore/queue.js';
import { sevenJob } from '../src/engine/seven.js';
import engine from '../vendor/7z/7zz.umd.js';
import { openSession } from '../src/engine/client.js';
import { inspect } from '../src/core/inspect.js';
import { unsafePath } from '../src/core/policy.js';
import { preview } from '../src/viewers/preview.js';
import { filterEntries,folders } from '../src/ui/explorer.js';

const fixture=n=>readFileSync(new URL('./fixtures/'+n,import.meta.url));
const file=(data,name='关卡 #1(+).mp4')=>new File(Array.isArray(data)?data:[data],name);
const sha=b=>createHash('sha256').update(b).digest('hex');
const bytes=async b=>Buffer.from(await b.arrayBuffer());
const {zip}=example(),movie=fixture('preview.mp4'),seven=fixture('sample.7z');
const deep=blob=>scanFile(blob,{deep:true});

for(const [name,type] of [['signal.jpg','JPEG'],['signal.png','PNG'],['preview.mp4','MP4']]){
  test(type+' 尾部追加 ZIP，核对边界及 SHA-256',async()=>{
    const prefix=fixture(name),f=file([prefix,zip]);
    const {archives:[a]}=await scanFile(f);
    assert.equal(a.carrier,type);assert.equal(a.start,prefix.length);assert.equal(a.end,f.size);
    assert.equal(sha(await bytes(a.blob)),sha(zip));
    const s=await inspect(a.blob);
    for(const e of s.entries)assert.equal((await s.read(e.id)).length,e.size);
  });
}
test('深度定位五种完整包与尾随垃圾，逐包校验',async()=>{
  const parts=[zip,seven,fixture('sample4.rar'),fixture('sample5.rar'),fixture('large-format.zip')];
  const data=[Buffer.alloc(17)];
  for(const buf of parts)data.push(buf,Buffer.from('---'));
  const {archives}=await deep(file(data));
  assert.equal(archives.length,5);
  let start=17;
  for(const [i,a] of archives.entries()){
    assert.equal(a.start,start);assert.equal(a.end,start+parts[i].length);
    assert.equal(sha(await bytes(a.blob)),sha(parts[i]));start=a.end+3;
  }
});
test('7z 签名跨 2 MiB 窗口，快速模式只看前 8 MiB 候选',async()=>{
  const prefix=10*1024*1024-2,f=file([Buffer.alloc(prefix),seven]);
  assert.equal((await scanFile(f)).archives.length,0);
  assert.equal((await deep(f)).archives[0].start,prefix);
});
test('ZIP 结束记录跨扫描窗口，仍可定位',async()=>{
  const prefix=chunkSize-zip.length+21;
  const a=(await deep(file([Buffer.alloc(prefix),zip,'tail']))).archives[0];
  assert.equal(a.start,prefix);assert.equal(a.end,chunkSize+21);
});
test('普通视频、图片、伪签名、坏头与未完成的包无可还原项',async()=>{
  const bad=Buffer.from(zip);bad[30]^=1;
  for(const raw of [movie,fixture('signal.jpg'),seven.subarray(0,20),Buffer.from('PK\x03\x04junk'),
    zip.subarray(0,-3),fixture('sample5.rar').subarray(0,-3),bad]){
    const r=await deep(file(raw));assert.equal(r.archives.length,0);assert.ok(r.issue);
  }
});
test('目录抽样与内容校验独立，损坏的数据不能提取',async()=>{
  const raw=makeZip([{path:'a',data:'hello'}]);raw[31]^=1;
  const a=(await deep(file(raw))).archives[0];
  const s=await inspect(a.blob);
  await assert.rejects(s.read(0));
});
test('存储的内层包标记为嵌套，压缩内层逐层手动打开',async()=>{
  const raw=makeZip([{path:'inside.zip',data:zip}]);
  assert.deepEqual((await deep(file(raw))).archives.map(a=>a.nested),[false,true]);
  let f=file(makeZip([{path:'a.zip',data:raw,method:8}]));
  for(const [depth,target] of [raw,zip].entries()){
    const a=(await scanFile(f)).archives[0], session=await openSession(a);
    f=await nestedFile({depth,session},session.entries[0]);
    assert.equal(sha(await bytes(f)),sha(target));
  }
  await assert.rejects(nestedFile({depth:4},{}),{code:'LIMIT'});
  await assert.rejects(nestedFile({depth:1},{size:33554433}),{code:'LIMIT'});
});
test('扫描响应取消，报告扫描进度',async()=>{
  const c=new AbortController();let called=0;
  await assert.rejects(scanFile(file([zip,Buffer.alloc(3*chunkSize)]),
    {deep:true,signal:c.signal,onProgress:p=>{assert.ok(p>0&&p<1);called++;c.abort();}}),{name:'AbortError'});
  assert.equal(called,1);
});
test('UnityFS 头与 GDPC 版本只有识别提示',async()=>{
  const fs=Buffer.alloc(48);fs.write('UnityFS');fs.writeUInt32BE(7,8);fs.writeBigUInt64BE(48n,14);fs.writeUInt32BE(4,22);
  const pck=Buffer.alloc(24);pck.write('GDPC');pck.writeUInt32LE(2,4);
  assert.match(gameHeader(fs,48).message,/已核对/);
  assert.match(gameHeader(fs,49).message,/不完整/);
  for(const data of [fs,pck]){
    const s=await deep(file(data));assert.ok(s.hint);assert.equal(s.archives.length,0);
  }
});

const numeric=(data,ext)=>{
  const size=Math.ceil(data.length/3);
  return [0,1,2].map(i=>file(data.subarray(i*size,(i+1)*size),'中文.'+ext+'.00'+(i+1)));
};
for(const [fmt,raw] of [['7z',seven],['zip',zip],['zip',fixture('large-format.zip')]]){
  test(fmt+' 数字卷 '+raw.length+' B 乱序重组与缺卷',async()=>{
    const files=numeric(raw,fmt);
    const {archives:[a]}=await inspectGroup(groupInputs(files.toReversed())[0]);
    assert.equal(a.name,'中文.'+fmt);assert.equal(sha(await bytes(a.blob)),sha(raw));
    await assert.rejects(inspectGroup(groupInputs([files[0],files[2]])[0]),/002/);
    await assert.rejects(inspectGroup(groupInputs(files.slice(0,2))[0]));
  });
}
test('同名不同目录分组隔离，缺主卷、重复卷显示诊断',async()=>{
  const set=numeric(zip,'zip');
  const all=['folder1','folder2'].flatMap(root=>set.map(file=>({file,path:root+'/'+file.name})));
  assert.equal(groupInputs(all).length,2);
  for(const list of [[set[0],set[0]],[file(zip,'X.z01')],[file(zip,'X.r00')],[file(zip,'X.part2.rar')]])
    await assert.rejects(inspectGroup(groupInputs(list)[0]),{code:'SPLIT'});
});
test('z01 z02 zip 按磁盘修复两处偏移，并拒绝无效磁盘号',async()=>{
  const orig=makeZip([{path:'a',data:'123'},{path:'b',data:'456'}]);
  const end=orig.length-22,start=orig.readUInt32LE(end+16);
  const cd=Buffer.from(orig.subarray(start)),e=end-start;
  const split=cd.readUInt32LE(47+42);
  cd.writeUInt32LE(4,42);cd.writeUInt16LE(1,47+34);cd.writeUInt32LE(0,47+42);
  cd.writeUInt16LE(2,e+4);cd.writeUInt16LE(2,e+6);cd.writeUInt32LE(0,e+16);
  const build=()=>groupInputs([file(cd,'map.zip'),file(orig.subarray(split,start),'map.z02'),
    file([Buffer.from('PK\x07\x08'),orig.subarray(0,split)],'map.z01')])[0];
  const {archives:[a]}=await inspectGroup(build());
  assert.ok(a.adjusted);assert.deepEqual(await bytes(a.blob),orig);
  const s=await inspect(a.blob);assert.equal(Buffer.from(await s.read(1)).toString(),'456');
  cd.writeUInt16LE(9,34);await assert.rejects(inspectGroup(build()),{code:'SPLIT'});
});
for(const name of ['rar3-old','rar3-vols','rar5-vols']){
  const files=(name.endsWith('old')?['rar','r00','r01']:['part1.rar','part2.rar','part3.rar']).map(s=>{
    const n=name+'.'+s;return file(fixture(n),n);
  });
  test(name+' 三卷按内部标记核对、独立挂载并校验全部内容',async()=>{
    const {archives:[a]}=await inspectGroup(groupInputs(files.toReversed())[0]);
    assert.equal(a.volumes.length,3);
    const volumes=await Promise.all(a.volumes.map(async(v,i)=>{
      const raw=await bytes(v.blob);assert.equal(sha(raw),sha(fixture(files[i].name)));
      return {...v,blob:raw};
    }));
    const job={format:a.format,volumes},entries=await sevenJob(engine,job);
    assert.deepEqual((await sevenJob(engine,{...job,entries})).map(b=>b.length),[205000,2050]);
  });
  test(name+' 缺末卷或交换中间卷内容不能通过',async()=>{
    await assert.rejects(inspectGroup(groupInputs(files.slice(0,-1))[0]));
    const other=[files[0],file(files[2],files[1].name),file(files[1],files[2].name)];
    await assert.rejects(inspectGroup(groupInputs(other)[0]));
  });
}

for(const [ext,type] of [['jpg','jpeg'],['webp','webp'],['gif','gif'],['png','png'],['mp3','mp3'],['ogg','ogg']]){
  test('真实 '+ext+' 解码前校验，拒绝伪扩展名',()=>{
    const n='signal.'+ext,raw=fixture(n);
    const info=preview(n,raw);
    assert.equal(info.kind,type);assert.match(info.mime,/^(image|audio)\//);
    if(info.mime.startsWith('image'))assert.match(info.info,/64 × 48/);
    assert.equal(preview(n,zip).kind,'binary');assert.equal(preview(n,raw.subarray(0,5)).kind,'binary');
  });
}
test('超大 GIF 逻辑画布降级为二进制，HTML 和 EXE 只能另存 bin',()=>{
  const raw=Buffer.from(fixture('signal.gif'));raw.fill(255,6,10);
  for(const n of ['a.gif','d.htm','x.exe'])assert.equal(preview(n,raw).name.split('.').at(-1),'bin');
});
test('文件树、分类、搜索和大小排序联合使用，不改变索引',()=>{
  const items=['图/sub/a.WEBP','图/sub/B.png','音/track.mp3','图/file.md'].map((path,id)=>({path,id,size:id*100}));
  assert.deepEqual(folders(items,''),['图/','音/']);assert.deepEqual(folders(items,'图/'),['图/sub/']);
  assert.deepEqual(filterEntries(items,'图/','SUB','image','big').map(e=>e.id),[1,0]);
  assert.equal(filterEntries(items,'','','audio')[0].id,2);assert.equal(items[0].id,0);
});
test('并行独立复制均保持 2 MiB 背压且内容正确',async()=>{
  const input=Buffer.alloc(3*chunkSize+109,42),source=new Blob([input]);
  const copy=async()=>{
    let inflight=0,n=0,closed=0;
    const state=createHash('sha256');
    await streamCopy(source,{
      async write(b){
        assert.ok(b.length<=chunkSize);assert.equal(++inflight,1);
        await new Promise(r=>setImmediate(r));n++;state.update(b);inflight--;
      },
      async close(){closed++;},abort(){throw Error('abort');}
    });
    assert.equal(closed,1);assert.equal(n,4);assert.equal(state.digest('hex'),sha(input));
  };
  await Promise.all([copy(),copy(),copy()]);
});
test('取消正在进行的复制只调用一次 abort，不再读取或提交',async()=>{
  const ac=new AbortController(),calls=[];
  await assert.rejects(streamCopy(new Blob([Buffer.alloc(chunkSize*2)]),{
    async write(){calls.push('write');ac.abort();},async close(){calls.push('close');},async abort(){calls.push('abort');}
  },ac.signal),{name:'AbortError'});
  assert.deepEqual(calls,['write','abort']);
});
test('磁盘写入报错回滚，短读停止',async()=>{
  for(const src of [new Blob([zip]),{size:4,slice:()=>new Blob(['x'])}]){
    let abort=0;
    await assert.rejects(streamCopy(src,{write(){throw Error('full');},abort(){abort++;}}));
    assert.equal(abort,1);
  }
});
const task=i=>({archive:{blob:new Blob([zip]),name:'样本 #'+i+'.zip',format:'ZIP',start:0,end:zip.length},
  password:'pass-must-never-leak',file:file(zip),path:'关卡/'+i+'.dat'});
test('队列失败继续，重试跳过成功项，报告隐藏密码',async()=>{
  const items=[1,2,3].map(task);let runs=0;
  await runQueue(items,async t=>{if(t===items[1])throw Error('disk full');return 'x.zip';});
  assert.deepEqual(items.map(t=>t.state),['saved','failed','saved']);
  assert.match(JSON.stringify(report(items)),/disk full/);assert.doesNotMatch(JSON.stringify(report(items)),/pass-must/);
  await runQueue(items,async()=>{runs++;return 'b.zip';},{retry:true});
  assert.equal(runs,1);assert.ok(items.every(t=>t.state==='saved'));
});
test('取消队列保留已提交结果，未开始项标为取消',async()=>{
  const items=[1,2,3].map(task),ac=new AbortController();
  await runQueue(items,async()=>{ac.abort();return 'first.zip';},{signal:ac.signal});
  assert.deepEqual(items.map(t=>t.state),['saved','cancelled','cancelled']);
});
test('目录已有文件和同名文件夹均跳过，支持中文路径与特殊字符',async()=>{
  const t=task(1),created=[];
  const dir={async getFileHandle(name,options){
    if(!options?.create){
      if(name==='样本 #1.zip')return {};
      if(name==='样本 #1 (2).zip')throw new DOMException('dir','TypeMismatchError');
      throw new DOMException('missing','NotFoundError');
    }
    return {getFile:async()=>({size:0}),createWritable:async()=>({
      write:b=>created.push(Buffer.from(b)),close:()=>{}
    })};
  }};
  assert.equal(await saveSet(dir,t),'样本 #1 (3).zip');assert.deepEqual(created[0],zip);
});
test('路径穿越、NTFS 数据流、设备名和双向文本均拦截',async()=>{
  for(const path of ['../z','C:/x','folder//x','foo:bar','CON.txt','a\\b','x./a','LPT¹.txt','a\u202Eexe.zip','conout$.log']){
    assert.ok(unsafePath(path),path);await assert.rejects(freeName(path,()=>false),{code:'PATH'});
  }
});


test('Zip4j 写出的三卷 ZIP 修复后重新打开，核对跨卷数据的 150000 字节',async()=>{
  const files=['zip','z02','z01'].map(ext=>file(fixture('game.'+ext),'game.'+ext));
  const {archives:[a]}=await inspectGroup(groupInputs(files)[0]);
  assert.ok(a.adjusted);
  const s=await inspect(a.blob);
  assert.equal(s.entries.length,3);
  for(const e of s.entries){
    const data=await s.read(e.id);assert.equal(data.length,50000);
    assert.ok(data.every((b,i)=>b===((i*7+e.id+1)&255)));
  }
});

test('ZIP64 多盘定位器与盘内偏移还原，卷数异常被拒绝',async()=>{
  const raw=fixture('large-format.zip');
  const start=raw.indexOf('PK\x01\x02'),cd=Buffer.from(raw.subarray(start));
  const z=cd.indexOf('PK\x06\x06'),loc=cd.indexOf('PK\x06\x07'),end=cd.indexOf('PK\x05\x06');
  cd.writeUInt32LE(4,42);
  cd.writeUInt32LE(1,z+16);cd.writeUInt32LE(1,z+20);cd.writeBigUInt64LE(0n,z+48);
  cd.writeUInt32LE(1,loc+4);cd.writeBigUInt64LE(BigInt(z),loc+8);cd.writeUInt32LE(2,loc+16);
  cd.writeUInt16LE(1,end+4);cd.writeUInt16LE(1,end+6);cd.writeUInt32LE(0,end+16);
  const group=()=>groupInputs([file([Buffer.from('PK\x07\x08'),raw.subarray(0,start)],'a.z01'),file(cd,'a.zip')])[0];
  const {archives:[a]}=await inspectGroup(group());
  assert.equal(a.format,'ZIP64');assert.deepEqual(await bytes(a.blob),raw);
  assert.deepEqual(a.prefix,{start:4,size:start});
  cd.writeUInt32LE(3,loc+16);
  await assert.rejects(inspectGroup(group()),{code:'SPLIT'});
});
test('无法确认的范围不会在报告中伪造结束位置，下载不当作写盘成功',async()=>{
  const item=task(4);item.archive.uncertain=true;
  await runQueue([item],async()=>({name:'test.rar',requested:true}));
  const [r]=report([item]);
  assert.equal(r.endExclusive,null);assert.equal(r.status,'requested');assert.equal(r.written,0);
});
