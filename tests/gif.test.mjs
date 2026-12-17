import test from 'node:test';
import assert from 'node:assert/strict';
import { gifWriter } from '../src/export/gif.js';
import { clipPlan } from '../src/export/clip.js';
import { gifDelays } from '../src/export/animation.js';
import { pictureName } from '../src/core/pictures.js';

const plan=(options={},width=1920,height=1080)=>clipPlan({
  width,height,duration:65,clip:{start:1.25,end:3.65,edge:480,fps:12,...options}
});
test('截取视频使用原时间，逐帧取整后总时长不漂移',()=>{
  const {frames,duration,w,h}=plan();
  assert.deepEqual([w,h,frames.length,duration],[480,270,29,2400]);
  assert.equal(frames[0].time,1.25);
  assert.ok(frames.at(-1).time<3.65);
  assert.equal(frames.reduce((a,b)=>a+b.delay,0),240);
  assert.ok(frames.every(f=>[8,9].includes(f.delay)));
  assert.equal(pictureName('片段.1.MP4','gif'),'片段.1.gif');
});
test('纵向视频、原尺寸上限、极短片段和最大帧数',()=>{
  const tall=plan({edge:720},1080,1920);
  assert.deepEqual([tall.w,tall.h],[405,720]);
  const small=plan({end:1.29},80,60);
  assert.deepEqual([small.w,small.h,small.frames.length],[80,60,2]);
  assert.deepEqual(small.frames.map(f=>f.delay),[2,2]);
  const max=plan({start:35,end:65,fps:20});
  assert.equal(max.frames.length,600);
  assert.ok(max.frames.every(f=>f.delay===5));
});
test('无效时间、超长片段和不支持的质量设置在编码前被拒绝',()=>{
  for(const options of [{start:NaN},{start:-0.1},{end:1.25},{end:1.27},{end:66},{end:32},{edge:960},{fps:500}]){
    assert.throws(()=>plan(options));
  }
});
test('GIF 头、循环、帧延迟与结束符可被反向转换器读取',async()=>{
  const writer=gifWriter(320,180),rgba=new Uint8ClampedArray(320*180*4);
  let n=37;
  for(let i=0;i<rgba.length;i++){n=(Math.imul(n,1664525)+1013904223)>>>0;rgba[i]=n>>>24;}
  writer.push(rgba,8);
  assert.throws(()=>writer.finish());
  rgba.fill(255);writer.push(rgba,9);
  const blob=writer.finish(),data=Buffer.from(await blob.arrayBuffer());
  assert.equal(blob.type,'image/gif');
  assert.equal(data.subarray(0,6).toString(),'GIF89a');
  assert.equal(data.readUInt16LE(6),320);assert.equal(data.readUInt16LE(8),180);
  assert.equal(data.subarray(16,27).toString(),'NETSCAPE2.0');
  assert.equal(data.readUInt16LE(29),0);
  assert.equal(data.at(-1),59);
  assert.deepEqual(gifDelays(data),[80,90]);
});
test('动图输出拒绝越界尺寸、残缺像素和无效帧时长',()=>{
  assert.throws(()=>gifWriter(721,1));
  assert.throws(()=>gifWriter(0,2));
  assert.throws(()=>gifWriter(2,2).push(new Uint8Array(15),2));
  assert.throws(()=>gifWriter(2,2).push(new Uint8Array(16),0));
});
