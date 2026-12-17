import './build.mjs';
import './icon.mjs';
import { execFileSync } from 'node:child_process';
import { copyFileSync,writeFileSync,mkdtempSync,readFileSync,existsSync,readdirSync,statSync } from 'node:fs';
import { resolve,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { inspect } from '../src/core/inspect.js';
import { scanFile } from '../src/restore/scan.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const [mode,scratch,...args]=process.argv.slice(2);
const tools=mode==='--tools',test=mode==='--test',qa=tools||test||mode==='--qa';
if(process.platform!=='win32')throw Error('需要 Windows x64 和 .NET Framework 4.8');
if(qa&&!scratch)throw Error('请指定已有的临时目录');
const dst=tools||test?mkdtempSync(join(resolve(scratch),'PackLens-QA-')):resolve(scratch||join(root,'dist'));
const exe=join(dst,'PackLens.exe');
const opts=['/nologo','/optimize+','/target:winexe','/platform:x64','/codepage:65001','/out:'+exe,
  '/win32icon:windows/PackLens.ico','/r:System.Windows.Forms.dll','/r:System.Drawing.dll',
  '/r:System.Web.Extensions.dll','/r:System.IO.Compression.dll','/resource:windows/pictures.py,pictures.py','/resource:dist/index.html,index.html','/resource:vendor/native7z/7z.dll,7z.dll',
  '/resource:vendor/webview2/WebView2Loader.dll,WebView2Loader.dll'];
for(const name of ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll']){
  opts.push('/r:vendor/webview2/'+name,'/resource:vendor/webview2/'+name+','+name);
}
if(qa)opts.push('/define:QA',tools?'/resource:windows/tools-qa.js,qa.js':'/resource:windows/qa.js,qa.js');
execFileSync(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  [...opts,'windows/App.cs','windows/VideoCompression.cs','windows/Pictures.cs','windows/FileTools.cs','windows/Output.cs','windows/Storage.cs','windows/Seven.cs','windows/Unpack.cs'].map(s=>s[0]==='/'?'/'+s.slice(1).replaceAll('/','\\'):s.replaceAll('/','\\')),{cwd:root,stdio:'inherit',windowsHide:true});
console.log(exe,statSync(exe).size,'bytes');
if(test){
  const outputTest=join(dst,'OutputTests.exe');
  execFileSync(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo','/platform:x64','/codepage:65001','/out:'+outputTest,join(root,'windows/Output.cs'),join(root,'tests/OutputTests.cs')],
    {cwd:dst,stdio:'inherit',windowsHide:true});
  execFileSync(outputTest,[],{cwd:dst,stdio:'inherit',windowsHide:true,timeout:30000});
  const inputs=args.length?args.map(f=>resolve(f)):[join(root,'examples')];
  execFileSync(exe,inputs,{cwd:dst,windowsHide:true,timeout:320000});
  const read=f=>readFileSync(join(dst,f));
  if(existsSync(join(dst,'qa-error.txt'))) throw Error(read('qa-error.txt').toString());
  const r=JSON.parse(read('qa-result.json'));
  console.log(r,JSON.parse(read('qa-memory.json')));
  assert.equal(r.ok,true);
  const dir=join(dst,'qa-output'),list=readdirSync(dir,{recursive:true});
  assert.ok(list.every(f=>!f.endsWith('.partial')));
  if(!args.length){
    const saved=f=>readFileSync(join(dir,f));
    const source=f=>readFileSync(join(root,'examples',f));
    for(const name of ['海风港','改后缀']){
      for(const n of ['',' (2)'])assert.deepEqual(saved(name+n+'.zip'),source('改后缀.dat'));
    }
    for(const n of ['',' (2)',' (3)'])assert.deepEqual(saved('海风港'+n+'.7z'),source('海风港.7z'));
    const archive=await inspect(new Blob([source('改后缀.dat')]));
    const dirName=list.find(n=>n.endsWith('-已提取'));
    const batch=await inspect(new Blob([saved(dirName+'.zip')]));
    assert.equal(batch.entries.length,4);
    for(const e of archive.entries){
      const data=Buffer.from(await archive.read(e.id));
      assert.deepEqual(saved(join(dirName,e.path)),data);
      assert.deepEqual(Buffer.from(await batch.read(batch.entries.find(t=>t.path===e.path).id)),data);
      if(e.path.endsWith('.png'))assert.deepEqual(saved('宝箱.png'),data);
    }
    assert.equal(JSON.parse(saved('PackLens-报告.json')).length,4);
    const direct=JSON.parse(saved('PackLens-报告 (2).json'));
    assert.equal(direct.length,4);
    assert.ok(direct.every(item=>item.unpack?.status==='done'&&item.unpack.written===16634));
    assert.equal(new Set(direct.map(item=>item.unpack.output)).size,4);
    for(const item of direct){
      for(const e of archive.entries){
        assert.deepEqual(saved(join(item.unpack.output,e.path)),Buffer.from(await archive.read(e.id)));
      }
    }
    console.log('PASS desktop disk reservation, four direct extractions and JSON report');
  }else if(args.length===1 && args[0].replaceAll('\\','/').endsWith('/locked.7z')){
    const json=readFileSync(join(dir,'PackLens-报告.json'),'utf8');
    assert.doesNotMatch(json,/bad-password|test-code/);
    const [item]=JSON.parse(json);
    assert.equal(item.unpack.status,'done');
    const orig=await inspect(new Blob([readFileSync(join(root,'examples/改后缀.dat'))]));
    for(const e of orig.entries){
      assert.deepEqual(readFileSync(join(dir,item.unpack.output,e.path)),Buffer.from(await orig.read(e.id)));
    }
    console.log('PASS desktop encrypted archive password retry, contents and report privacy');
  }
  console.log('PASS desktop');
}

if(tools){
  const toolsTest=join(dst,'FileToolsTests.exe');
  execFileSync(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo','/platform:x64','/codepage:65001','/r:System.IO.Compression.dll','/nowarn:0649','/out:'+toolsTest,
      ...['windows/Output.cs','windows/Storage.cs','windows/FileTools.cs','tests/FileToolsTests.cs'].map(f=>join(root,f))],
    {cwd:dst,stdio:'inherit',windowsHide:true});
  execFileSync(toolsTest,['signal.png','sample.7z','sample5.rar'].map(n=>join(root,'tests/fixtures',n)),{cwd:dst,stdio:'inherit',windowsHide:true,timeout:30000});
  const sample=join(dst,'trial.v1.dat'),orig=join(root,'examples','改后缀.dat');
  copyFileSync(orig,sample);writeFileSync(join(dst,'trial.v1.bak'),'untouched',{flag:'wx'});
  if(process.env.PACKLENS_QA_VIDEO)copyFileSync(resolve(process.env.PACKLENS_QA_VIDEO),join(dst,'compression.mp4'));
  writeFileSync(join(dst,'bulk.txt'),Buffer.alloc(33*1024*1024,65),{flag:'wx'});
  execFileSync(exe,[sample],{cwd:dst,windowsHide:true,timeout:110000});
  const read=f=>readFileSync(join(dst,f)),out=f=>read('qa-output/'+f);
  if(existsSync(join(dst,'qa-error.txt')))throw Error(read('qa-error.txt').toString());
  const r=JSON.parse(read('qa-result.json'));console.log(r);
  assert.ok(r.ok);
  assert.ok(out('配图-压缩.webp').length<=18000);
  assert.equal(out('配图-压缩.webp').subarray(8,12).toString(),'WEBP');
  const notes=await inspect(new Blob([out('文字.txt-压缩.zip')]));
  assert.equal(Buffer.from(await notes.read(notes.entries[0].id)).toString(),'xyz'.repeat(12000));
  assert.ok(out('bulk.txt-压缩.zip').length<read('bulk.txt').length);
  if(process.env.PACKLENS_QA_VIDEO){
    for(const name of ['compression-压缩.mp4','compression-压缩 (2).mp4']){
      assert.ok(out(name).length<=1000000);
      assert.equal(out(name).subarray(4,8).toString(),'ftyp');
    }
    assert.deepEqual(read('compression.mp4'),readFileSync(resolve(process.env.PACKLENS_QA_VIDEO)));
    console.log('PASS desktop MP4 compression, preview, target size and conflict numbering');
  }
  const input=readFileSync(orig);
  assert.ok(!existsSync(sample));
  assert.equal(read('trial.v1.bak').toString(),'untouched');
  for(const bytes of [read('trial.v1.zip'),out('trial.v1.txt'),out('新建/trial.v1.dat'),out('原包.zip')])assert.deepEqual(bytes,input);
  assert.deepEqual(out('原包.png').subarray(-input.length),input);
  for(const name of ['新建.zip','新建 (2).zip']){
    const zip=await inspect(new Blob([out(name)]));
    assert.equal(zip.entries.length,1);
    assert.equal(zip.entries[0].path,'trial.v1.dat');
    assert.deepEqual(Buffer.from(await zip.read(0)),input);
  }
  assert.ok(!readdirSync(join(dst,'qa-output'),{recursive:true}).some(f=>f.endsWith('.partial')));
  assert.equal(out('动图.gif').subarray(0,6).toString(),'GIF89a');
  assert.deepEqual(out('动图.gif'),out('动图 (2).gif'));
  assert.deepEqual(out('trial.v1.bin'),input);
  assert.deepEqual(out('拖放.png').subarray(-input.length),input);
  const mixed=await inspect(new Blob([out('合并.png')]));
  assert.equal(mixed.entries.length,2);
  for(const e of mixed.entries)assert.deepEqual(Buffer.from(await mixed.read(e.id)),e.path==='trial.v1.zip'?input:out('原包.png'));
  for(const base of ['全部格式','复用','换封面']){
    const zip=out(base+'.zip');
    if(base!=='全部格式')assert.deepEqual(zip,input);
    else assert.equal((await inspect(new Blob([zip]))).entries.length,2);
    for(const [ext,type] of [['png','PNG'],['jpg','JPEG'],['webp','WebP'],['gif','GIF'],['mp4','MP4']]){
      const {archives:[a]}=await scanFile(new Blob([out(base+'.'+ext)]));
      assert.equal(a.carrier,type);assert.deepEqual(Buffer.from(await a.blob.arrayBuffer()),zip);
    }
  }
  for(const file of ['相册 A.png','相册 A.jpg','相册 B.png','相册 B.jpg','动图.png','动图 (2).png']){
    const data=out(file);
    assert.deepEqual([...data.subarray(0,2)],file.endsWith('.png')?[137,80]:[255,216]);
  }
  assert.deepEqual(out('动图.png'),out('动图 (2).png'));
  assert.equal(out('动图.mp4').subarray(4,8).toString(),'ftyp');
  assert.deepEqual(out('动图.mp4'),out('动图 (2).mp4'));
  console.log('PASS desktop MP4 to GIF, clip validation, preview and conflict numbering');
  console.log('PASS desktop GIF to MP4, 3 cycles, playable preview and conflict numbering');
  console.log('PASS original and second image, batch 2 x 2 and collision copies');
  console.log('PASS six outputs per batch, fresh ZIP, reuse, replacement, five byte-identical restores each');
  console.log('PASS tools: make, restore, direct extraction, copies, conflicts, rename, rewrap, byte identity');
}
