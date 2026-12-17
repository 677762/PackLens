import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspect } from '../src/core/inspect.js';
import { limits, unsafePath } from '../src/core/policy.js';
import { preview } from '../src/viewers/preview.js';
import { example, makeZip } from '../scripts/fixtures.mjs';

const {records, file, cover, zip} = example();
const input = (bytes,name='背景.jpg') => new File([bytes],name);
const opens = bytes => inspect(input(bytes));
const one = (options={}) => makeZip([{path:'a.txt',data:'abc',...options}]);
const fails = (p,code) => assert.rejects(p, e => e.code === code);

test('不依赖后缀，读取目录时不解压内容', async () => {
  const s=await inspect(input(zip,'音乐.mp3'));
  assert.equal(s.format,'ZIP');
  assert.equal(s.prefix,0);
  assert.deepEqual(s.entries.map(e=>e.path),records.map(e=>e.path));
});
test('真实 PNG 前缀，四种资源解压后逐字节相等', async () => {
  const s=await opens(file);
  assert.equal(s.prefix,cover.length);
  assert.equal(s.carrier,'PNG');
  for (const [i,r] of records.entries()) {
    const data=await s.read(i);
    assert.deepEqual(Buffer.from(data),Buffer.from(r.data));
    assert.equal(preview(r.path,data).kind,['png','json','wav','text'][i]);
  }
});
test('独立工具生成的 ZIP，包含空目录与中文文件名', async () => {
  const bytes=readFileSync(new URL('./python.zip',import.meta.url));
  const s=await opens(bytes);
  assert.equal(s.entries.length,1);
  assert.equal(s.entries[0].path,'data/语言.txt');
  assert.equal(new TextDecoder().decode(await s.read(0)),'你好，海风港。');
});
test('偏移已包含前缀的 ZIP，目录注释与数据描述符', async () => {
  const w=Buffer.alloc(100,12);
  const s=await opens(Buffer.concat([w,makeZip([{path:'a',data:'abc',flags:8,method:8}],
    {offset:w.length,comment:'comment'})]));
  assert.equal(s.prefix,100);
  assert.equal(Buffer.from(await s.read(0)).toString(),'abc');
});
test('空 ZIP 与空文件是两种结果', async () => {
  assert.equal((await opens(makeZip([]))).entries.length,0);
  await fails(opens(Buffer.alloc(0)), 'EMPTY');
});
test('纯图片、格式提示、未知数据', async () => {
  for(const [magic,name] of [['377abcaf271c','7z'],['526172211a0700','RAR 4'],
    ['526172211a070100','RAR 5'],['556e697479465300','UnityFS'],['ffd8ff','JPEG']]) {
    const r=await opens(Buffer.from(magic,'hex'));
    assert.equal(r.kind,'hint'); assert.equal(r.format,name);
  }
  assert.equal((await opens(cover)).kind,'hint');
  assert.equal((await opens(Buffer.from('not an archive: PK\x03\x04'))).kind,'unknown');
});
test('原型注册表可注入其他格式适配器',async()=>{
  const mock={probe:()=>true,open:()=>({kind:'archive',format:'test',
    records:[{path:'a.txt',size:1,packed:1}],read:async()=>Uint8Array.of(7)})};
  const s=await inspect(input('test'),[mock]);
  assert.equal((await s.read(0))[0],7);
  await fails(s.read(-1),'ENTRY');
});
test('目录截断、大小越界、签名损坏',async()=>{
  await fails(opens(zip.subarray(0,zip.length-3)),'INCOMPLETE');
  const z=one();
  z.writeUInt32LE(0x70000000,z.length-6);
  await fails(opens(z),'DIRECTORY');
  const y=one();
  y[y.indexOf(Buffer.from('504b0102','hex'))]=0;
  await fails(opens(y),'DIRECTORY');
});
test('拒绝分卷、ZIP64 与过多条目',async()=>{
  for (const [field,n,code] of [[4,1,'SPLIT'],[10,65535,'ZIP64'],[10,limits.entries+1,'LIMIT']]) {
    const z=one(); z.writeUInt16LE(n,z.length-22+field);
    if(field===10) z.writeUInt16LE(n,z.length-14);
    await fails(opens(z),code);
  }
});
test('危险路径与符号链接禁止读取',async()=>{
  for(const path of ['../ok','a/../file','/ab','a\\b','C:/x','AUX.txt','dir/a\u202eevil','x//y']) {
    assert.ok(unsafePath(path));
    const s=await opens(one({path})); await fails(s.read(0),'BLOCKED');
  }
  await fails((await opens(one({mode:0xa1ff}))).read(0),'BLOCKED');
});
test('加密、未知压缩方法、超限声明保留目录且禁止解压', async () => {
  for(const opts of [{flags:1},{method:12},{fakeSize:limits.item+1}]) {
    const s=await opens(one(opts)); assert.ok(s.entries[0].reason);
    await fails(s.read(0),'BLOCKED');
  }
});
test('伪造解压大小会在流读取时被截停',async()=>{
  const s=await opens(one({data:'a'.repeat(100000),method:8,fakeSize:5}));
  await fails(s.read(0),'SIZE');
});
test('内容损坏与本地头篡改分别报错',async()=>{
  const a=one(); a[35]^=1;
  await fails((await opens(a)).read(0),'CRC');
  const b=one(); b[30]^=1;
  await fails((await opens(b)).read(0),'HEADER');
});
test('不信任资源扩展名，未知内容改用 .bin',()=>{
  const bytes=Buffer.from('<script>void 0</script>');
  for (const path of ['asset.png','asset.wav','asset.html','asset.exe','asset.svg']) {
    assert.equal(preview(path,bytes).name,'asset.bin');
  }
  assert.equal(preview('abc.txt',bytes).text,bytes.toString());
  assert.equal(preview('a.txt',Buffer.alloc(limits.text+1)).kind,'binary');
});
test('读取大前缀只需头部、尾部与目录', async()=>{
  const s=Buffer.concat([Buffer.alloc(4*1024*1024),zip]);
  const b=new Blob([s]); let total=0;
  const file={size:b.size,slice(from,to){total+=to-from;return b.slice(from,to);}};
  const r=await inspect(file);
  assert.equal(r.prefix,4194304);
  assert.ok(total<70000);
});
test('适配器必须给出有效尺寸，不能错误展示校验状态', async () => {
  const mock = {probe:()=>true, open:()=>({kind:'archive',format:'fake',
    records:[{path:'bad',size:-1,packed:1}],read:()=>new Uint8Array()})};
  await fails(inspect(input('test'),[mock]),'ADAPTER');
  assert.equal((await opens(zip)).checksum, 'CRC32');
});
