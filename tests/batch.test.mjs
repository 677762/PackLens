import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sevenJob,parseListing,quota} from '../src/engine/seven.js';
import engine from '../vendor/7z/7zz.umd.js';
import {openSession} from '../src/engine/client.js';
import {recover} from '../src/restore/detect.js';
import {inspect} from '../src/core/inspect.js';
import {crc32} from '../src/core/bytes.js';
import {planSelection,extractSelection,zipSink,folderSink} from '../src/export/batch.js';
import {example} from '../scripts/fixtures.mjs';
const load=name=>readFileSync(new URL('./fixtures/'+name,import.meta.url));
const rawDemo=example();
const expected=new Map(rawDemo.records.map(e=>[e.path,Buffer.from(e.data)]));
async function prepare(name,password='',prefix=Buffer.alloc(0)) {
  const raw=load(name);
  const file=new File([prefix,raw],name+'.mp4');
  const archive=await recover(file);
  assert.equal(archive.found,true);
  const input={source:Buffer.from(await archive.blob.arrayBuffer()),format:archive.format,password};
  const entries=await sevenJob(engine,input);
  return {archive,chosen:new Set(entries.filter(e=>!e.reason).map(e=>e.id)),session:{entries,
    extract:items=>sevenJob(engine,{...input,entries:items})}};
}
async function verify(blob,records){
  const a=await inspect(blob);
  assert.equal(a.entries.length,records.size);
  for(const e of a.entries){
    assert.ok(records.has(e.path),e.path);
    assert.deepEqual(Buffer.from(await a.read(e.id)),records.get(e.path));
  }
}
for(const name of ['sample.7z','sample4.rar','sample5.rar','large-format.zip']){
  test(name+' 追加在 MP4 后，整包定位、解压、再导出',async()=>{
    const pack=await prepare(name,'',load('preview.mp4'));
    const result=await extractSelection(planSelection([pack]),zipSink());
    await verify(result,new Map([['maps/demo.txt',Buffer.from('PackLens / demo map / 01\n')]]));
  });
}
for(const name of ['rar3-solid.rar','rar5-solid.rar']){
  test(name+' 可单独提取固实包中的第二项',async()=>{
    const p=await prepare(name);
    p.chosen.delete(0);
    const out=await extractSelection(planSelection([p]),zipSink());
    const a=await inspect(out);
    assert.deepEqual(a.entries.map(e=>e.path),['stest2.txt']);
    const data=await a.read(0);
    assert.equal(data.length,2048);assert.equal(crc32(data),0xc5b7e6a2);
  });
}
test('RAR5 的多层目录、空格和 Unicode 文件名不丢失',async()=>{
  const p=await prepare('rar5-subdirs.rar');
  const out=await extractSelection(planSelection([p]),zipSink());
  const a=await inspect(out);
  assert.equal(a.entries.length,4);
  assert.ok(a.entries.some(e=>e.path==='sub/with space/long fn.txt'));
  assert.ok(a.entries.some(e=>e.path==='sub/üȵĩöḋè/file.txt'));
  for(const e of a.entries)assert.equal(crc32(await a.read(e.id)),p.session.entries[e.id].crc);
});
test('中文 7z 解包后内容与原始四项相同',async()=>{
  const p=await prepare('island.7z');
  await verify(await extractSelection(planSelection([p]),zipSink()),expected);
});
test('加密 7z 分别处理无密码、错误密码和正确密码',async()=>{
  await assert.rejects(prepare('locked.7z'),{code:'PASSWORD'});
  await assert.rejects(prepare('locked.7z','wrong'),{code:'PASSWORD'});
  const p=await prepare('locked.7z','test-code');
  await verify(await extractSelection(planSelection([p]),zipSink()),expected);
});
test('跨包可能同名的 ZIP 和 7z 分别输出到独立目录',async()=>{
  const p=await prepare('island.7z');
  p.archive.name='海风港.7z';
  const archive=await recover(new File([rawDemo.zip],'海风港.mp4'));
  const q={archive,session:await openSession(archive,''),chosen:new Set([0])};
  const map=new Map([...expected].map(([k,v])=>['海风港/'+k,v]));
  map.set('海风港 (2)/sprites/宝箱.png',expected.get('sprites/宝箱.png'));
  await verify(await extractSelection(planSelection([p,q]),zipSink()),map);
});
test('不把可疑路径、重名、链接或超额条目交给解压器',()=>{
  const names=['../raw','/abs','C:/absolute','ok','ok','symlink','large.bin','safe'];
  const items=parseListing(names.flatMap(path=>['Path = '+path,'Size = '+(path==='large.bin'?quota.one+1:1),path==='symlink'?'Symbolic Link = dest':'']));
  assert.deepEqual(items.filter(e=>!e.reason).map(e=>e.path),['safe']);
});
test('重名文件、大小写与文件夹冲突自动编号',()=>{
  const entries=['a.txt','a.txt','A.TXT','a.txt/b','a.txt/c'].map((path,id)=>({path,id,size:1}));
  const p={archive:{name:'game.zip'},session:{entries},chosen:new Set(entries.map(e=>e.id))};
  const result=planSelection([p]);
  assert.deepEqual(result.plan[0].files.map(e=>e.path),
    ['a.txt','a (2).txt','A (3).TXT','a.txt (2)/b','a.txt (2)/c']);
});
test('未选择、超过限制和主动取消时不返回错误的成品',async()=>{
  assert.throws(()=>planSelection([]),{code:'SELECTION'});
  const p=await prepare('island.7z');
  const c=new AbortController();c.abort();
  await assert.rejects(extractSelection(planSelection([p]),zipSink(),c.signal),{name:'AbortError'});
  for(const e of p.session.entries)e.size=quota.one;
  assert.throws(()=>planSelection([p]),{code:'LIMIT'});
});
test('文件夹模式新建不冲突的目录，拒绝覆盖和越界',async()=>{
  const fileMap=new Map();
  const dirs=new Set(['游戏-已提取']);
  function fake(base=''){
    const nameOf=name=>base?base+'/'+name:name;
    return {
      async getDirectoryHandle(n,{create}={}){
        const path=nameOf(n);
        if(!create && !dirs.has(path)) throw new DOMException('missing','NotFoundError');
        dirs.add(path);return fake(path);
      },
      async getFileHandle(n,{create}={}){
        const path=nameOf(n);
        if(!create && !fileMap.has(path)) throw new DOMException('missing','NotFoundError');
        return {createWritable:async()=>({write:async b=>fileMap.set(path,b),close:async()=>{}})};
      }
    };
  }
  const sink=await folderSink(fake(),'游戏-已提取');
  const p=await prepare('island.7z');
  const root=await extractSelection(planSelection([p]),sink);
  assert.equal(root,'游戏-已提取 (2)');
  for(const [name,data] of expected)assert.deepEqual(Buffer.from(fileMap.get(root+'/'+name)),data);
  await assert.rejects(sink.add('sprites/宝箱.png',new Uint8Array()),{code:'EXISTS'});
  await assert.rejects(sink.add('../unsafe',new Uint8Array()),{code:'PATH'});
});
