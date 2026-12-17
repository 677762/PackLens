import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { makeZip, example } from '../scripts/fixtures.mjs';
import { diagnose } from '../src/core/diagnose.js';
import { compareManifest, fingerprint, matchDigest, verifyOutputs, verifyArchive, webReference } from '../src/core/verify.js';
import { browserPackage } from '../src/export/create.js';

const file=(bytes,name='sample.dat')=>new File([bytes],name);
const hash=b=>createHash('sha256').update(b).digest('hex');
const fixture=n=>readFileSync(new URL('./fixtures/'+n,import.meta.url));
const sample=example();
test('助手按内容识别改名的 ZIP、7z、RAR 和图片，不改动文件',async()=>{
  for(const [bytes,format,ext] of [[sample.zip,'ZIP','zip'],[fixture('sample.7z'),'7z','7z'],
    [fixture('sample5.rar'),'RAR 5','rar'],[sample.cover,'PNG','png'],[fixture('signal.webp'),'WebP','webp']]){
    const f=file(bytes),info=await diagnose(f);
    assert.equal(info.format,format);assert.equal(info.suggest,ext);assert.equal(f.name,'sample.dat');
  }
  assert.equal((await diagnose(file(sample.cover,'宝箱.PNG'))).suggest,'');
  assert.equal((await diagnose(file(fixture('signal.jpg'),'宝箱.jpeg'))).suggest,'');
});
test('助手保留复合文档和封面的后缀，不建议将它们改为 ZIP',async()=>{
  const doc=makeZip([{path:'[Content_Types].xml',data:'xml'}]);
  assert.equal((await diagnose(file(doc))).suggest,'');
  assert.equal((await diagnose(file(sample.zip,'资源.jar'))).suggest,'');
  const info=await diagnose(file(Buffer.concat([sample.cover,sample.zip]),'封面.png'));
  assert.equal(info.format,'PNG + ZIP');assert.equal(info.suggest,'');
  assert.equal((await verifyArchive(info.archive.blob,{archive:info.archive})).sha256,hash(sample.zip));
});
test('空文件、截断、分卷、未知文件与游戏容器不冒充校验通过',async()=>{
  const blank=await diagnose(file(''));
  assert.match(blank.problem,/为空/);assert.equal(blank.suggest,'');
  assert.match((await diagnose(file(sample.zip.subarray(0,72)))).problem,/完整|分卷/);
  assert.match((await diagnose(file(sample.cover.subarray(0,16)))).problem,/截断/);
  assert.equal((await diagnose(file('foo','part.7z.001'))).action,'analyze');
  assert.equal((await diagnose(file('foo'))).format,'未能确定');
  assert.equal((await diagnose(file('UnityFS\0xxx'))).format,'UnityFS');
  const pck=Buffer.alloc(40);pck.write('GDPC');pck.writeUInt32LE(3,4);
  assert.equal((await diagnose(file(pck,'level.pck'))).action,'analyze');
});
test('文件 SHA-256 支持空文件、大小写、无效输入、值不符与中止',async()=>{
  assert.equal(await fingerprint(file('')),hash(''));
  const h=await fingerprint(file('abc'));assert.equal(h,hash('abc'));
  assert.ok(matchDigest(' '+h.toUpperCase()+'\n',h));assert.ok(!matchDigest(hash('123'),h));
  assert.throws(()=>matchDigest('abcd',h),{code:'HASH'});
  const signal=AbortSignal.abort();
  await assert.rejects(fingerprint(file('x'),{signal}),{name:'AbortError'});
  await assert.rejects(diagnose(file(sample.zip),signal),{name:'AbortError'});
});
test('新建 ZIP 逐文件比对路径、零字节、大小和内容，覆盖多个成品',async()=>{
  const signal=new AbortController().signal,items=[{path:'测试/甲',file:file('abc')},{path:'空',file:file('')}];
  const payload=await browserPackage(items,null,false,signal,()=>{});
  const outputs=[{file:file(payload)},{file:new File([sample.cover,payload],'封面.png'),cover:sample.cover}];
  const hashes=await webReference(items,null,signal);
  assert.equal(await verifyOutputs(outputs,{items,hashes,signal}),2);
  assert.ok(outputs.every(r=>r.check.state==='pass'));
  const result=await verifyArchive(file(payload),{compare:true});
  assert.equal(result.count,2);assert.equal(result.bytes,3);
  assert.throws(()=>compareManifest(items,[hash('xyz'),hash('')],result),{code:'HASH'});
  assert.throws(()=>compareManifest(items,hashes.slice(1),{...result,count:3}),{code:'COUNT'});
  assert.throws(()=>compareManifest(items,hashes.slice(1),{...result,members:['空','空']}),{code:'MEMBER'});
});
test('包体损坏、封面变化和源包摘要不符须失败，继续校验同批其他文件',async()=>{
  const body=makeZip([{path:'x',data:'abc'}]),bad=Buffer.from(body);
  bad[31]^=1;
  await assert.rejects(verifyArchive(file(bad)),{code:'CRC'});
  const cover=Buffer.from(sample.cover);cover[20]^=1;
  const results=[{file:file(bad)},{file:new File([cover,body],'a.png'),cover:sample.cover},
    {file:file(sample.zip)},{file:file(body)},{}];
  assert.equal(await verifyOutputs(results,{raw:'zip',hashes:[hash(body)]}),1);
  assert.deepEqual(results.map(r=>r.check.state),['fail','fail','fail','pass','skip']);
  assert.match(results[1].check.detail,/封面/);assert.match(results[2].check.detail,/SHA-256/);
});
test('未提供密码时显示未完整校验，绝不误报通过',async()=>{
  const payload=makeZip([{path:'locked',data:'x',flags:1}]);
  const outputs=[{file:file(payload)}];
  assert.equal(await verifyOutputs(outputs,{raw:'zip',hashes:[hash(payload)]}),0);
  assert.equal(outputs[0].check.state,'skip');assert.match(outputs[0].check.detail,/密码/);
});
test('中途取消时保留已完成结果，后续文件不会误报通过',async()=>{
  const control=new AbortController(),outputs=[{file:file(sample.zip)},{file:file(sample.zip)}];
  await assert.rejects(verifyOutputs(outputs,{raw:'zip',hashes:[hash(sample.zip)],signal:control.signal,
    update:()=>control.abort()}),{name:'AbortError'});
  assert.equal(outputs[0].check.state,'pass');assert.equal(outputs[1].check,undefined);
});
