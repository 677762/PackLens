import test from 'node:test';
import assert from 'node:assert/strict';
import { animationSize, gifDelays, movieBlob, moving } from '../src/export/animation.js';
import { pictureName } from '../src/core/pictures.js';

const gif=Buffer.from('R0lGODlhAgACAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBCgABACwAAAAAAgACAIEAAP8AAAAAAAAAAAAIBgABCAQQEAA7','base64');

test('GIF 播放时间按每帧的控制块计算，包括很短的帧和最后一帧',()=>{
  assert.deepEqual(gifDelays(gif),[100,100]);
  const copy=Buffer.from(gif),marker=Buffer.from([33,249,4]);
  copy.writeUInt16LE(1,copy.indexOf(marker)+4);
  copy.writeUInt16LE(37,copy.lastIndexOf(marker)+4);
  assert.deepEqual(gifDelays(copy),[10,370]);
  assert.throws(()=>gifDelays(copy.subarray(0,-1)),/完整/);
});
test('生成视频要求动画输入，排除单张图片和多页 TIFF',()=>{
  for(const kind of ['gif','webp','png'])assert.ok(moving({kind,multi:true}));
  for(const row of [{kind:'gif',multi:false},{kind:'tiff',multi:true},{kind:'png'}])assert.equal(moving(row),false);
  assert.equal(pictureName('抛球.01.gif','mp4'),'抛球.01.mp4');
});
test('奇数边长留出一个像素，缩放等比并适配超小图',()=>{
  assert.deepEqual(animationSize(321,179,0),{width:322,height:180,x:321,y:179});
  assert.deepEqual(animationSize(1920,1080,640),{width:640,height:360,x:640,y:360});
  assert.deepEqual(animationSize(2,2,0),{width:16,height:16,x:16,y:16});
});
test('MP4 变帧率时间表、循环起点、数据偏移与总时长相符',async()=>{
  const args={width:320,height:180,avcc:new Uint8Array([1,66,0,31]),cycles:3,
    samples:[40,130,220,70].map((ms,i)=>({ms,key:i===0,data:new Uint8Array([11,i,99])}))};
  const result=movieBlob(args),bytes=Buffer.from(await result.blob.arrayBuffer());
  assert.equal(result.duration,1380);assert.equal(result.frames,12);
  const field=(type,pos)=>bytes.readUInt32BE(bytes.indexOf(type)+4+pos);
  assert.equal(field('mvhd',16),1380);
  assert.equal(field('stts',4),12);
  assert.deepEqual(Array.from({length:12},(_,i)=>field('stts',12+i*8)),[40,130,220,70,40,130,220,70,40,130,220,70]);
  assert.deepEqual([8,12,16].map(i=>field('stss',i)),[1,5,9]);
  assert.equal(field('stco',8),bytes.indexOf('mdat')+4);
  assert.equal(field('stsz',8),12);
  assert.ok(bytes.indexOf('moov')<bytes.indexOf('mdat'));
  assert.throws(()=>movieBlob({...args,cycles:0}));
  assert.throws(()=>movieBlob({...args,samples:args.samples.slice(1)}));
});
