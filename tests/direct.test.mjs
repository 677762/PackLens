import test from 'node:test';
import assert from 'node:assert/strict';
import { GiB, candidate, directSpec, capacity, estimate, recommend, executeDirect } from '../src/restore/direct.js';
import { report } from '../src/restore/queue.js';
import { readFileSync } from 'node:fs';
import { groupInputs, inspectGroup } from '../src/volumes/groups.js';

const reserve={system:120,other:20};
const disk=(name,free,opt={})=>({root:name+':\\',free:free*GiB,format:'NTFS',system:false,...opt});
const c=disk('C',220,{system:true}),d=disk('D',95),f=disk('F',130);
const row=(bytes=1,count=1,largest=bytes)=>({task:{file:{name:'a.zip',size:bytes}},plan:{bytes,count,largest}});
test('空间计算含每个条目和任务的目录预留量，忽略未选项目',()=>{
  assert.deepEqual(estimate([row(8,2,6),row(10,1),{...row(1000),disabled:true},{}]),
    {bytes:18,count:3,largest:10,need:18+3*4096+2*1048576});
});
test('优先推荐容得下输出的非系统固定盘',()=>{
  const ds=[c,d,f,disk('U',200,{removable:true})];
  assert.equal(recommend(ds,estimate([row(90*GiB)]),reserve),f);
  assert.equal(recommend([d,c],estimate([row(90*GiB)]),reserve),c);
  assert.equal(ds[0],c);
});
test('达到保护线前拒绝写入，系统盘与数据盘分别计算',()=>{
  const plan=estimate([row(100*GiB)]);
  assert.ok(capacity(c,plan,reserve).reason);
  assert.equal(capacity(f,plan,reserve).reason,'');
  assert.equal(capacity(f,plan,reserve).usable,110*GiB);
  assert.ok(capacity(disk('C',119,{system:true}),estimate([]),reserve).reason);
});
test('FAT32 以最大成员决定能否写入，精确处理 4 GiB 边界',()=>{
  const fat=disk('G',300,{format:'FAT32'});
  assert.match(capacity(fat,estimate([row(4*GiB)]),reserve).reason,/FAT32/);
  assert.equal(capacity(fat,estimate([row(6*GiB,3,4*GiB-1)]),reserve).reason,'');
});
test('不自动重复处理内嵌包、边界未验证的 RAR 或缺卷输入',()=>{
  for(const t of [{},{archive:{nested:true}},{archive:{uncertain:true}},{archive:{},group:{issue:'缺卷'}}]){
    assert.equal(candidate(t),false);assert.throws(()=>directSpec(t));
  }
});
async function getSpec(names,dir='tests/fixtures/'){
  const files=names.map(name=>new File([readFileSync(dir+name)],name));
  const [group]=groupInputs(files);
  const [archive]=(await inspectGroup(group)).archives;
  return directSpec({group,archive});
}
test('MP4 指定原文件的读区间，不生成中间包',async()=>{
  const s=await getSpec(['海风港.mp4'],'examples/');
  assert.equal(s.fields.start,1249);assert.equal(s.patch,null);
  const {start,size}=s.fields;
  assert.deepEqual(Buffer.from(await s.files[0].slice(start,start+size).arrayBuffer()),readFileSync('examples/改后缀.dat'));
});
test('跨盘 ZIP 只传输修正目录，逐字节与已验证还原结果相同',async()=>{
  const s=await getSpec(['game.z02','game.zip','game.z01']);
  const joined=new Blob(s.files),{start,size}=s.fields;
  assert.ok(s.patch.size<1024 && size>149000);
  const {archives:[a]}=await inspectGroup(groupInputs(s.files)[0]);
  const out=new Blob([joined.slice(start,start+size),s.patch]);
  assert.deepEqual(await out.arrayBuffer(),await a.blob.arrayBuffer());
});
test('RAR 分卷保留各原始文件，仅提供映射后的卷名',async()=>{
  const s=await getSpec([2,3,1].map(i=>'rar5-vols.part'+i+'.rar'));
  assert.deepEqual(s.fields.volumes,['pack.part1.rar','pack.part2.rar','pack.part3.rar']);
  assert.equal(s.fields.size,s.files.reduce((n,f)=>n+f.size,0));
  assert.equal(s.patch,null);
});
test('虚拟示例仅传递受限内存视图，拒绝超限和无修正目录的输入',()=>{
  const archive={blob:new Blob(['abc']),name:'a.7z',format:'7z'};
  const s=directSpec({memory:true,archive});
  assert.deepEqual(s.files,[]);assert.equal(s.patch,archive.blob);
  assert.throws(()=>directSpec({memory:true,archive:{blob:{size:35*1024**2}}}));
  assert.throws(()=>directSpec({group:{files:[]},archive:{...archive,adjusted:true}}));
  assert.throws(()=>directSpec({group:{files:[{size:2}]},archive:{...archive,start:0}}));
});
test('直接解包串行执行，单包出错后继续并从公开报告排除密码',async()=>{
  const items=[row(),row(),row()],ac=new AbortController();
  let busy=0;
  const log=await executeDirect(items,async r=>{
    assert.equal(++busy,1);await Promise.resolve();busy--;
    if(r===items[1])throw Error('文件损坏');
    return {bytes:1,count:1,output:'game',password:'never-share'};
  },ac.signal);
  assert.deepEqual(log.map(d=>d.status),['done','failed','done']);
  const doc=report(items.map(r=>r.task));
  assert.equal(doc[1].unpack.written,0);
  assert.equal(doc[2].unpack.written,1);
  assert.ok(!JSON.stringify(doc).includes('never-share'));
});
test('取消解包保留已提交结果，未开始项标为取消，跳过已取消勾选的任务',async()=>{
  const rows=[row(),row(),row(),{...row(),disabled:true}],ac=new AbortController();
  let calls=0;
  const result=await executeDirect(rows,async()=>{
    calls++;ac.abort();return {output:'ok',bytes:1,count:1};
  },ac.signal);
  assert.equal(calls,1);
  assert.deepEqual(result.map(e=>e.status),['done','cancelled','cancelled']);
  assert.equal(rows[3].task.direct,undefined);
});
