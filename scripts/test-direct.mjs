import { createHash } from 'node:crypto';
import { makeZip,example } from './fixtures.mjs';
import { readFileSync,writeFileSync,mkdtempSync,readdirSync } from 'node:fs';
import { resolve,join } from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { groupInputs,inspectGroup } from '../src/volumes/groups.js';
import { directSpec } from '../src/restore/direct.js';
if(!process.argv[2]||process.platform!=='win32')throw Error('请指定 Windows 临时目录。');
const dir=mkdtempSync(join(resolve(process.argv[2]),'PackLens-Native-'));
const exe=join(dir,'NativeCases.exe');
execFileSync(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  ['/nologo','/platform:x64','/optimize+','/codepage:65001','/r:System.Web.Extensions.dll','/out:'+exe,
    ...['windows/Output.cs','windows/Storage.cs','windows/Seven.cs','windows/Unpack.cs','tests/NativeCases.cs'].map(f=>resolve(f))],
  {stdio:'inherit',windowsHide:true});
const tests=[],data=(path,bytes)=>{const dest=join(dir,path);writeFileSync(dest,bytes,{flag:'wx'});return dest;};
async function add(name,paths,options={}){
  const files=paths.map(f=>new File([readFileSync(f)],f.split(/[\\/]/).at(-1)));
  const [group]=groupInputs(files);
  const {archives:[archive]}=await inspectGroup(group);
  const spec=directSpec({group,archive});
  tests.push({...spec.fields,files:spec.files.map(f=>resolve(paths[files.indexOf(f)])),name,reserve:20,
    patch:spec.patch?Buffer.from(await spec.patch.arrayBuffer()).toString('base64'):null,...options});
}
const fx=n=>'tests/fixtures/'+n;
await add('海风港.zip',['examples/海风港.mp4']);
await add('海风港.zip',['examples/海风港.mp4']);
await add('空间.zip',['examples/海风港.mp4'],{reserve:100000,expect:'可用空间不足'});
await add('island.7z',[fx('island.7z')]);
await add('missing.7z',[fx('locked.7z')],{expect:'PASSWORD:'});
await add('wrong.7z',[fx('locked.7z')],{password:'no',expect:'PASSWORD:'});
await add('correct.7z',[fx('locked.7z')],{password:'test-code'});
await add('spanned.zip',[fx('game.z02'),fx('game.zip'),fx('game.z01')]);
await add('rar5.rar',[fx('rar5-subdirs.rar')]);
await add('rar4.rar',[fx('rar3-solid.rar')]);
await add('modern.rar',[3,1,2].map(i=>fx('rar5-vols.part'+i+'.rar')));
await add('legacy.rar',['.r01','.rar','.r00'].map(ext=>fx('rar3-old'+ext)));
await add('zip64.zip',[fx('large-format.zip')]);
const orig=example().zip;
for(const [kind,raw]of [['zip',orig],['7z',readFileSync(fx('island.7z'))]]){
  const step=Math.ceil(raw.length/3);
  await add('split-'+kind+'.'+kind,[2,1,0].map(i=>data('game.'+kind+'.00'+(i+1),raw.subarray(i*step,(i+1)*step))));
}
const local=(name,buffer,options={})=>{
  const path=data('case-'+tests.length+'.zip',buffer);
  tests.push({files:[path],name:name+'.zip',size:buffer.length,format:'ZIP',reserve:20,...options});
};
local('nested',makeZip([{path:'内层.zip',data:orig,method:8}]),{nested:true});
local('cancel',makeZip([{path:'first',data:'a'},{path:'next',data:'b'}]),{cancel:true,expect:'cancelled'});
local('mid-write-cancel',makeZip([{path:'data.bin',data:Buffer.alloc(3*1024*1024),method:8}]),{cancel:true,expect:'cancelled'});
const bad=Buffer.from(orig);bad[80]^=1;
local('corrupt',bad,{expect:'校验失败'});
local('escape',makeZip([{path:'../escape',data:'b'}]),{expect:'文件名'});
local('link',makeZip([{path:'link',mode:0o120777,data:'../x'}]),{expect:'特殊文件'});
local('duplicate',makeZip([{path:'A',data:'x'},{path:'a',data:'y'}]),{expect:'重名'});
local('bomb',makeZip([{path:'bomb',data:'x',fakeSize:1024**3}]),{expect:'倍率'});
// Reopen a covered ZIP, password-protected 7z, RARs and ZIP64 without a destination.
for(const t of tests.filter(t=>['海风港.zip','island.7z','correct.7z','rar5.rar','rar4.rar','zip64.zip',
    'corrupt.zip','cancel.zip','mid-write-cancel.zip'].includes(t.name))){
  const payload=readFileSync(t.files[0]).subarray(t.start||0,(t.start||0)+t.size);
  tests.push({...t,verify:true,hash:createHash('sha256').update(payload).digest('hex')});
}
const withEmpty=makeZip([{path:'目录/a',data:'a'},{path:'目录/空',data:''}]);
local('verify-zero',withEmpty,{verify:true,compare:true,hash:createHash('sha256').update(withEmpty).digest('hex')});
const set=data('test.json',JSON.stringify(tests));
execFileSync(exe,[resolve('vendor/native7z/7z.dll'),set],{cwd:dir,stdio:'inherit',windowsHide:true,timeout:60000});
const verify=p=>readFileSync(join(dir,p));
for(const name of ['海风港','海风港 (2)','nested/内层.zip.contents','correct','split-zip','split-7z']){
  assert.deepEqual(verify(name+'/sprites/宝箱.png'),example().cover);
}
for(let i=1;i<=3;i++){
  const bytes=verify('spanned/level-'+i+'.bin');
  assert.equal(bytes.length,50000);assert.ok(bytes.every((b,j)=>b===((j*7+i)&255)));
}
assert.deepEqual(verify('nested/内层.zip'),orig);
const members=p=>readdirSync(join(dir,p),{recursive:true,withFileTypes:true})
  .filter(f=>f.isFile()).map(f=>readFileSync(join(f.parentPath,f.name))).sort((a,b)=>a.length-b.length);
const legacy=members('legacy'),modern=members('modern');
assert.deepEqual(legacy.map(b=>b.length),[2050,205000]);
assert.deepEqual(modern,legacy);
console.log('PASS '+tests.length+' real engine cases + independent byte checks');
