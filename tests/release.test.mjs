import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scanFile } from '../src/restore/scan.js';
import { recover } from '../src/restore/detect.js';
import { runQueue, report, saveSet, numbered } from '../src/restore/queue.js';
import { groupInputs } from '../src/volumes/groups.js';
import { makeZip } from '../scripts/fixtures.mjs';

const sample=()=>readFileSync(new URL('./fixtures/large-format.zip',import.meta.url));
const task=()=>({file:new File(['12345'],'game.mp4'),archive:{name:'game.zip',blob:new Blob(['12345'])}});
test('ZIP64 本地扩展字段中的原始大小与目录必须一致',async()=>{
  const b=sample(),extra=30+b.readUInt16LE(26);
  b.writeBigUInt64LE(12345n,extra+4);
  assert.equal((await scanFile(new Blob([b]),{deep:true})).archives.length,0);
});
test('仅原始长度使用 ZIP64 标志时也必须提供有效扩展值',async()=>{
  const b=makeZip([{path:'x',data:'123'}]);
  b.writeUInt32LE(0xffffffff,b.indexOf('PK\x01\x02')+24);
  await assert.rejects(recover(new Blob([b])),{code:'ZIP64'});
});
test('ZIP64 局部压缩长度损坏不得进入整包队列',async()=>{
  const b=sample(),extra=30+b.readUInt16LE(26);
  b.writeBigUInt64LE(1n,extra+12);
  await assert.rejects(recover(new Blob([b])),{code:'HEADER'});
});
test('取消当前文件后进度与报告只计已提交字节',async()=>{
  const ac=new AbortController(),items=[task(),task(),task()],values=[];
  await runQueue(items,async(t,s,p)=>{
    if(t===items[0])return 'ok.zip';
    p(3);ac.abort();s.throwIfAborted();
  },{signal:ac.signal,notify:(_,n)=>values.push(n)});
  assert.deepEqual(report(items).map(x=>x.written),[5,0,0]);
  assert.equal(values.at(-1),5);
  assert.deepEqual(items.map(x=>x.state),['saved','cancelled','cancelled']);
});
test('目录中断时只计入之前已提交的 RAR 卷',async()=>{
  const t=task();t.archive.size=8;t.archive.volumes=[{name:'g.rar',blob:new Blob(['abc'])},{name:'g.r00',blob:new Blob(['12345'])}];
  const root={async getDirectoryHandle(){return this;},async getFileHandle(n,options){
    if(!options?.create)throw new DOMException('','NotFoundError');
    return {getFile:async()=>({size:0}),createWritable:async()=>({
      write(){},close(){if(n==='g.r00')throw Error('full');},abort(){}
    })};
  }};
  await runQueue([t],(t,s,p)=>saveSet(root,t,s,p));
  assert.equal(t.state,'failed');assert.equal(t.written,3);
  assert.equal(t.output,'game.zip.volumes');
});
test('已取消的分卷任务不创建空目录',async()=>{
  const ac=new AbortController();ac.abort();let made=false;
  const dir={getFileHandle(){throw new DOMException('','NotFoundError');},getDirectoryHandle(){made=true;}};
  await assert.rejects(saveSet(dir,{archive:{name:'x.rar',volumes:[]}},ac.signal),{name:'AbortError'});
  assert.equal(made,false);
});
test('无扩展名的目录重名时保留完整名称',()=>{
  assert.equal(numbered('素材',2),'素材 (2)');
  assert.equal(numbered('v.1.zip',3),'v.1 (3).zip');
});
test('Windows 目录分隔符在分卷分组前统一，避免同名串卷',()=>{
  const data=['A','B'].flatMap(dir=>['001','002'].map(num=>{
    const file=new File(['00'],'pack.7z.'+num);return {file,path:dir+'\\'+file.name};
  }));
  const groups=groupInputs(data);assert.equal(groups.length,2);
  assert.deepEqual(groups.map(g=>g.path),['A/pack.7z.001','B/pack.7z.001']);
});
