import test from 'node:test';
import assert from 'node:assert/strict';
import { example, makeZip } from '../scripts/fixtures.mjs';
import { inspect } from '../src/core/inspect.js';
import { scanFile } from '../src/restore/scan.js';
import { readFileSync } from 'node:fs';
import { changedName, packName, planFiles, inputProfile, fitsBrowser, browserPackage } from '../src/export/create.js';
import { coverTypes, coverBytes, coverType } from '../src/export/covers.js';

const sample=example(),stop=new AbortController().signal;
const input=(name,txt='data')=>new File([txt],name);
const cover=new Blob([sample.cover]);
test('后缀预览保留主文件名、隐藏名及中间的点',()=>{
  assert.equal(changedName('保存.2026.sav','.zip'),'保存.2026.zip');
  assert.equal(changedName('readme','txt'),'readme.txt');
  assert.equal(changedName('.env','tar.gz'),'.env.tar.gz');
  assert.equal(changedName('a.txt',' 音频 '),'a.音频');
});
test('拒绝无效后缀、路径、设备名及无变化的预览',()=>{
  for(const v of ['','..zip','.','/a','x\\a','a:b','a..b','.\u202egnp','TXT','a'.repeat(65)])assert.throws(()=>changedName('a.txt',v));
  assert.throws(()=>changedName('CON.bak','txt'));
  for(const v of ['','a/b','NUL.txt','C:','..',' .png '])assert.throws(()=>packName(v,'png'));
  assert.equal(packName('a.zip','png'),'a.png');
  assert.equal(packName('a.zip','zip'),'a.zip');
  assert.equal(packName('港口.v1.JPEG','mp4'),'港口.v1.mp4');
  assert.throws(()=>packName('a','exe'));
});
test('打包清单保留文件夹路径，拒绝大小写、文件目录、Unicode 冲突与越界',()=>{
  const items=(...names)=>planFiles(names.map(path=>({path,file:input('a')})));
  assert.equal(items('A\\b.dat')[0].path,'A/b.dat');
  for(const paths of [['A','a'],['file','file/a'],['file/a','FILE'],['a/../x'],['\u00e9','e\u0301'],['a','C:'],['a/COM1.txt']])assert.throws(()=>items(...paths));
  assert.throws(()=>items(...Array.from({length:1001},(_,i)=>''+i)));
});
test('普通 PNG 封面有效，伪装包、损坏封面、超大封面被拒绝',async()=>{
  assert.deepEqual(Buffer.from(await coverBytes(cover)),sample.cover);
  for(const file of [sample.file,sample.cover.subarray(0,-2),sample.zip,Buffer.alloc(2*1024*1024)])
    await assert.rejects(coverBytes(new Blob([file])),{code:'COVER'});
});
test('文件夹、中文、空文件及压缩数据经生成、扫描、解包后内容一致',async()=>{
  const paths=['目录/空文件','目录/金币.json','目录/宝箱.png'];
  const values=[Buffer.alloc(0),Buffer.from('abcd'.repeat(50000)),sample.cover];
  const items=planFiles(paths.map((path,i)=>({path,file:input(path.split('/').pop(),values[i])})));
  for(const png of [null,sample.cover]){
    const blob=await browserPackage(items,png,false,stop,()=>{});
    const {archives:[a]}=await scanFile(blob);
    assert.equal(a.start,png?.length||0);assert.equal(a.count,3);
    assert.ok(a.blob.size<values[1].length);
    const session=await inspect(a.blob);
    for(const [i,e] of session.entries.entries()){
      assert.equal(e.path,paths[i]);assert.deepEqual(Buffer.from(await session.read(e.id)),values[i]);
    }
  }
});
test('直接使用普通 ZIP 时逻辑起点和全包字节保持不变，不重复封装',async()=>{
  const file=input('既有.zip',sample.zip);
  assert.equal((await inputProfile(planFiles([file]),stop)).reuse,true);
  const made=await browserPackage([{file}],sample.cover,true,stop,()=>{});
  const {archives:[a]}=await scanFile(made);
  assert.deepEqual(Buffer.from(await a.blob.arrayBuffer()),sample.zip);
  for(const data of ['abc',sample.zip.subarray(0,-1)])assert.ok(!(await inputProfile(planFiles([input('假.zip',data)]),stop)).ext);
  const old=await inputProfile(planFiles([input('试用.png',sample.file)]),stop);
  assert.equal(old.start,sample.cover.length);assert.equal(old.reuse,true);
  assert.ok(!(await inputProfile(planFiles([input('非封面.bin',Buffer.concat([Buffer.from('xxxx'),sample.zip]))]),stop)).ext);
});
test('取消和超过浏览器配额都不会发布结果',async()=>{
  const c=new AbortController();
  await assert.rejects(browserPackage(planFiles([input('a')]),null,false,c.signal,()=>c.abort()),{name:'AbortError'});
  await assert.rejects(browserPackage([{file:{size:129*1024*1024}}],null,false,stop,()=>{}),{code:'LIMIT'});
});

test('已有 ZIP 的中文注释与文件数据一并保留，错误长路径在制作前被拒绝',async()=>{
  const original=makeZip([{path:'测试.txt',data:'ok'}],{comment:'打包备注'});
  const file=input('中文.zip',original);
  assert.equal((await inputProfile(planFiles([file]),stop)).ext,'zip');
  const created=await browserPackage([{file}],sample.cover,true,stop,()=>{});
  const {archives:[a]}=await scanFile(created);
  assert.deepEqual(Buffer.from(await a.blob.arrayBuffer()),original);
  assert.throws(()=>planFiles([{file,path:'子目录/'.repeat(49)+'x'}]),{code:'PATH'});
  assert.throws(()=>planFiles([{file,path:'x/'.repeat(5)+'a'.repeat(238)}]),{code:'PATH'});
});

const read=path=>readFileSync(new URL(path,import.meta.url));
const fixture=name=>read('./fixtures/'+name);
for(const t of coverTypes){
  const data=t.ext==='png'?sample.cover:read('../src/ui/covers/chest.'+t.ext);
  test(t.label+' 内置与自选封面，拒绝截断、附加包和伪造尾标',async()=>{
    for(const b of [data,fixture(t.ext==='mp4'?'preview.mp4':'signal.'+t.ext)]){
      const clean=await coverBytes(input('test.bin',b));
      assert.equal(coverType(clean).ext,t.ext);
      for(const invalid of [b.subarray(0,-1),Buffer.concat([b,sample.zip]),Buffer.concat([b,sample.zip,b.subarray(-12)])])
        await assert.rejects(coverBytes(input('test.'+t.ext,invalid)),{code:'COVER'});
    }
  });
  test(t.label+' 复用 ZIP、7z、RAR4/5 并按原包格式还原',async()=>{
    for(const [ext,raw] of [['zip',sample.zip],['7z',fixture('sample.7z')],['rar',fixture('sample4.rar')],['rar',fixture('sample5.rar')]]){
      const list=planFiles([input('海风港.'+ext,raw)]);
      const profile=await inputProfile(list,stop);
      assert.equal(profile.ext,ext);assert.equal(profile.reuse,true);
      const made=await browserPackage(list,data,true,stop,()=>{});
      assert.equal(made.type,t.mime);
      const wrapped=await inputProfile(planFiles([input('资源.'+t.ext,made)]),stop);
      assert.equal(wrapped.start,data.length);assert.equal(wrapped.ext,ext);
      for(const deep of [false,true]){
        const result=await scanFile(input('海风港.'+t.ext,made),{deep});
        const a=result.archives[0];
        assert.equal(a.carrier,t.signature);assert.equal(a.start,data.length);
        assert.equal(a.name,'海风港.'+ext);
        assert.deepEqual(Buffer.from(await a.blob.arrayBuffer()),raw);
      }
    }
  });
}
test('更名 ZIP、游戏目录、分卷不默认复用，浏览器配额按输入计算',async()=>{
  const file=input('地图.dat',sample.zip);
  const profile=await inputProfile(planFiles([file]),stop);
  assert.equal(profile.ext,'zip');assert.equal(profile.reuse,false);
  assert.ok(!(await inputProfile([{path:'地图/地图.zip',file}],stop)).ext);
  for(const name of ['game.z01','game.zip','rar5-vols.part1.rar'])
    assert.ok(!(await inputProfile(planFiles([input(name,fixture(name))]),stop)).ext);
  const item={file:{size:128*1024*1024}};
  assert.ok(fitsBrowser([item,item]));assert.ok(!fitsBrowser([item,item,item]));
});
