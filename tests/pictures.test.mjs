import test from 'node:test';
import assert from 'node:assert/strict';
import { bitmapBlob, iconBlob, pictureKind, pictureName, fitSize } from '../src/core/pictures.js';
import { diagnose } from '../src/core/diagnose.js';

test('图片按文件头识别，扩展名不参与判断',()=>{
  for(const [ext,head] of Object.entries({png:[137,80,78,71,13,10,26,10],jpg:[255,216,255],bmp:[66,77],tiff:[73,73,42,0],
    gif:[71,73,70,56,57,97],webp:[82,73,70,70,0,0,0,0,87,69,66,80]})){
    assert.equal(pictureKind(Uint8Array.from(head)),ext);
  }
  for(const brand of ['avif','heic'])assert.equal(pictureKind(new TextEncoder().encode('1234ftyp'+brand)),brand);
  assert.equal(pictureKind(new TextEncoder().encode('1234ftypmp42')),'');
  assert.equal(pictureKind(new TextEncoder().encode('<svg/>')),'');
});
test('转换副本使用独立文件名，防止路径、双向控制符和保留设备名',()=>{
  assert.equal(pictureName('图.2026.png','jpg'),'图.2026.jpg');
  assert.equal(pictureName('con.bmp','webp'),'_con.webp');
  assert.doesNotMatch(pictureName('a/b\u202efile.jpg','png'),/[/\u202e]/);
  assert.throws(()=>pictureName('a.png','exe'));
  assert.ok(pictureName('🟣'.repeat(240)+'.jpg','png').length<=240);
});
test('限制长边时不放大，极窄图片至少保留一个像素',()=>{
  assert.deepEqual(fitSize(100,40,80),[80,32]);
  assert.deepEqual(fitSize(2,16000,64),[1,64]);
  assert.deepEqual(fitSize(15,9,64),[15,9]);
});
test('24 位 BMP 逐行对齐，按 BGR 顺序自下而上保存',async()=>{
  const blob=bitmapBlob(1,2,[255,0,0,255,0,0,255,255]),b=new Uint8Array(await blob.arrayBuffer());
  assert.equal(b.length,62);assert.equal(pictureKind(b),'bmp');
  assert.deepEqual([...b.slice(54)],[255,0,0,0,0,0,255,0]);
});
test('ICO 使用 256 像素目录约定，助手可识别图标和 TIFF',async()=>{
  const blob=iconBlob(256,new Blob(['abcde'])),data=new Uint8Array(await blob.arrayBuffer());
  assert.equal(pictureKind(data),'ico');assert.equal(data[6],0);
  assert.equal(new DataView(data.buffer).getUint32(18,true),22);
  assert.equal((await diagnose(new File([blob],'icon.bin'))).suggest,'ico');
  assert.equal((await diagnose(new File([Uint8Array.from([77,77,0,42,0,0,0,8])],'photo.bin'))).suggest,'tiff');
});
