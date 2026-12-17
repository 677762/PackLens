import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from '../src/core/inspect.js';
import { classify, zipRow, compressedName, outputType, sizeLimit, checkGoal, checkResult, videoPlan, compressBlob } from '../src/export/compress.js';
import { gifWriter } from '../src/export/gif.js';
import { gifDelays } from '../src/export/animation.js';

const signal=new AbortController().signal;
test('指定大小使用十进制单位，拒绝越界及无效输入',()=>{
  assert.equal(sizeLimit(1.001,'MB'),1001000);
  assert.equal(sizeLimit(0.001,'MB'),1000);
  assert.equal(sizeLimit(23.5,'KB'),23500);
  for(const val of [NaN,Infinity,0,-2,0.0009,100001])assert.throws(()=>sizeLimit(val,'MB'));
  assert.throws(()=>sizeLimit(5,'GB'));
});
test('不重复压缩已达到目标的原件，不保存反增或超限的结果',()=>{
  assert.throws(()=>checkGoal({size:800},{limit:800}),/符合目标/);
  for(const result of [0,1000,1200])assert.throws(()=>checkResult(result,1000,0),/没有变小/);
  assert.throws(()=>checkResult(901,1000,900),/指定大小/);
  checkResult(900,1000,900);
});
test('按内容选择格式，保留多点文件名，支持保持 PNG',()=>{
  const row={file:{name:'封面.v3.dat'},type:'image',kind:'png'};
  assert.equal(compressedName(row,{}),'封面.v3-压缩.webp');
  assert.equal(compressedName(row,{keepPng:true}),'封面.v3-压缩.png');
  assert.equal(outputType({...row,kind:'jpg'},{}),'jpg');
  assert.equal(outputType({...row,type:'gif'},{}),'gif');
  assert.equal(compressedName({...row,type:'mp4'},{}),'封面.v3-压缩.mp4');
  assert.equal(compressedName({...row,file:{name:'../x.png'}},{}),'压缩结果.webp');
});
test('文件夹中的图片作为原文件存入 ZIP，保留相对路径与内容，拒绝重名',async()=>{
  const file=new File([Uint8Array.of(137,80,78,71,13,10,26,10),new Uint8Array(12000)],'图.png');
  const input={file,path:'文件夹/相册/图.png'};
  assert.equal(await classify(input,signal),null);
  assert.equal(await classify({...input,path:'文件夹\\图.png'},signal),null);
  assert.throws(()=>zipRow([input,input]),/冲突/);
  const row=zipRow([input]);
  assert.equal(compressedName(row,{}),'文件夹-压缩.zip');
  const {blob}=await compressBlob(row,{mode:'normal'},signal);
  assert.ok(blob.size<file.size);
  const zip=await inspect(blob);
  assert.equal(zip.entries[0].path,input.path);
  assert.deepEqual(Buffer.from(await zip.read(zip.entries[0].id)),Buffer.from(await file.arrayBuffer()));
  await assert.rejects(compressBlob(row,{limit:10},signal),/无法压到/);
  await assert.rejects(compressBlob(row,{},AbortSignal.abort()),{name:'AbortError'});
});
test('视频按时长分配码率，限制预计大小并拒绝过小的预算',()=>{
  const row={duration:10,size:11000000};
  const plan=mode=>videoPlan(row,{mode});
  assert.ok(plan('light').rate>plan('normal').rate&&plan('normal').rate>plan('strong').rate);
  const goal=videoPlan(row,{mode:'target',limit:1000000});
  assert.ok(goal.estimate<1000000&&goal.rate>0);
  assert.throws(()=>videoPlan(row,{mode:'target',limit:20000}),/目标太小/);
  assert.ok(videoPlan({...row,duration:20},{mode:'target',limit:1000000}).rate<goal.rate);
});
test('透明 GIF 压缩支持有限循环和原始短帧延迟',async()=>{
  const writer=gifWriter(2,2,{alpha:true,colors:32,repeat:3,preserveTiming:true});
  for(const n of [0,1,9])writer.push(new Uint8Array(16),n);
  const data=Buffer.from(await writer.finish().arrayBuffer());
  assert.equal(data.readUInt16LE(29),3);
  assert.equal(data[35],9);
  assert.equal(data[38],31);
  assert.deepEqual(gifDelays(data),[0,10,90]);
  assert.throws(()=>gifWriter(2,2,{colors:100}));
});
