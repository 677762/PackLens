import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { planNames, groupCopies, recyclePlan } from '../src/core/organize.js';
import { chunkBytes, suggestChunk, splitPlan, joinPlan, browserParts, partName } from '../src/core/parts.js';

const row=(name,dir='A',value='demo')=>({file:new File([value],name),dir});
const signal=new AbortController().signal;
const tick=()=>{};
const names=(rows,r)=>planNames(rows,r).list.map(x=>x.name);

test('number keeps the final extension and user ordering',()=>{
  const files=[row('z.v1.jpg'),row('a'),row('.env')];
  const rule={kind:'number',base:'截图_',start:9,width:3};
  assert.deepEqual(names(files,rule),['截图_009.jpg','截图_010','截图_011']);
  assert.match(planNames(files,{...rule,start:-1}).issue,/编号/);
  assert.match(planNames(files,{...rule,width:20}).issue,/位数/);
});
test('prefix, suffix, literal replacement and extension only',()=>{
  const files=[row('春.春.png')];
  assert.deepEqual(names(files,{kind:'wrap',prefix:'前',suffix:'后'}),['前春.春后.png']);
  assert.deepEqual(names(files,{kind:'replace',find:'春',to:'$&'}),['$&.$&.png']);
  assert.deepEqual(names(files,{kind:'ext',ext:'.tar.gz'}),['春.春.tar.gz']);
  assert.equal(planNames(files,{kind:'ext',ext:'png'}).count,0);
  assert.match(planNames(files,{kind:'ext',ext:'../bad'}).issue,/后缀/);
  assert.match(planNames(files,{kind:'replace',find:'',to:'x'}).issue,/替换/);
});
test('case-insensitive conflicts are local to a directory and all participants are marked',()=>{
  const rule={kind:'ext',ext:'jpg'};
  assert.ok(planNames([row('a.png'),row('A.jpg'),row('a.gif')],rule).list.every(r=>r.issue));
  assert.ok(!planNames([row('a.png'),row('A.jpg','B')],rule).issue);
  assert.match(planNames([row('x.txt')],{kind:'replace',find:'x',to:'CON'}).issue,/非法/);
  assert.match(planNames([row('x.txt')],{kind:'wrap',prefix:'../',suffix:''}).issue,/非法/);
});

test('group by content, skip unique lengths and retain at least one copy in each group',async()=>{
  const a=row('a'),b=row('b'),c=row('a','B','abcd'),d=row('d','B',''),e=row('e','A',''),f=row('a','C','xyz');
  let scans=0;
  const groups=await groupCopies([d,e,a,b,c,f],async file=>{scans++;return file.text();},signal);
  assert.equal(scans,5);
  assert.deepEqual(groups.map(g=>g.group),[[a,b],[d,e]]);
  const plan=recyclePlan(groups,new Set([a,e]));
  assert.deepEqual(plan.items,[b,a,d,e]);
  assert.deepEqual(plan.links,[-1,0,-1,2]);
  assert.equal(plan.size,4);
  assert.throws(()=>recyclePlan(groups,new Set([a,b])),/至少/);
  assert.deepEqual(recyclePlan(groups,new Set()).items,[]);
});
test('stop a duplicate scan between items',async()=>{
  const c=new AbortController();let n=0;
  await assert.rejects(groupCopies([row('a'),row('b')],async()=>{n++;c.abort();return 'digest';},c.signal),{name:'AbortError'});
  assert.equal(n,1);
});
test('chunk size uses decimal units, sensible defaults and bounded counts',()=>{
  assert.equal(chunkBytes(0.1,'MB'),100000);
  assert.equal(chunkBytes(2,'GB'),2000000000);
  assert.equal(chunkBytes(1,'KB'),1000);
  assert.deepEqual(suggestChunk(14237),{unit:'KB',value:5});
  assert.deepEqual(suggestChunk(1001),{unit:'KB',value:1});
  assert.throws(()=>chunkBytes(0.9,'KB'),/大小/);
  assert.throws(()=>splitPlan({name:'file',size:1000},1000),/太小/);
  assert.throws(()=>splitPlan({name:'../x',size:9000},2000),/名称/);
  assert.throws(()=>splitPlan({name:'file',size:1000000},1000),/999/);
  assert.equal(splitPlan({name:'file',size:999000},1000).count,999);
  assert.equal(partName('file',998),'file.999');
});

const original=Uint8Array.from({length:4289},(_,i)=>(i*37)%251);
const file=new File([original],'资源.v2.dat');
async function parts(){
  const archive=await browserParts(splitPlan(file,2000),file,signal,tick);
  return archive.volumes.map(v=>new File([v.blob],v.name));
}
test('unordered parts merge byte for byte including short final piece',async()=>{
  const files=await parts();
  assert.deepEqual(files.slice(0,3).map(f=>f.size),[2000,2000,289]);
  const plan=await joinPlan(files.reverse());
  const output=await browserParts(plan,null,signal,tick);
  assert.equal(output.name,file.name);
  assert.equal(output.sha256,createHash('sha256').update(original).digest('hex'));
  assert.deepEqual(new Uint8Array(await output.blob.arrayBuffer()),original);
});
test('reject missing, repeated, unrelated and truncated parts',async()=>{
  const [a,b,c,m]=await parts();
  await assert.rejects(joinPlan([a,b,c]),/清单/);
  await assert.rejects(joinPlan([m,c,a]),/\.002/);
  await assert.rejects(joinPlan([a,b,c,b,m]),/重复/);
  await assert.rejects(joinPlan([m,a,b,c,file]),/无关/);
  await assert.rejects(joinPlan([m,a,b,new File(['x'],c.name)]),/大小/);
});
test('reject unsafe, malformed and inconsistent manifests',async()=>{
  const files=await parts(),m=files.pop(),data=JSON.parse(await m.text());
  const withChanges=changes=>joinPlan([...files,new File([JSON.stringify({...data,...changes})],m.name)]);
  await assert.rejects(withChanges({name:'../secret'}),/名称/);
  await assert.rejects(withChanges({size:7.1}),/不完整/);
  await assert.rejects(withChanges({hashes:['invalid']}),/格式/);
  await assert.rejects(withChanges({hashes:data.hashes.slice(1)}),/数量/);
  await assert.rejects(joinPlan([...files,new File(['{'],m.name)]),/读取/);
});
test('reject altered bytes, wrong whole digest and cancelled merge',async()=>{
  const files=await parts(),plan=await joinPlan(files);
  const corrupt=new File([new Uint8Array(2000)],files[0].name);
  const badPlan=await joinPlan([corrupt,...files.slice(1)]);
  await assert.rejects(browserParts(badPlan,null,signal,tick),/校验失败.*001/);
  await assert.rejects(browserParts({...plan,sha256:'0'.repeat(64)},null,signal,tick),/整体/);
  await assert.rejects(browserParts(plan,null,AbortSignal.abort(),tick),{name:'AbortError'});
});
