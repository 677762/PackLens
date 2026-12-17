import './build.mjs';
import './icon.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync,readFileSync,existsSync,readdirSync,statSync } from 'node:fs';
import { resolve,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { inspect } from '../src/core/inspect.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const [mode,scratch,...args]=process.argv.slice(2);
const test=mode==='--test',qa=test||mode==='--qa';
if(process.platform!=='win32')throw Error('需要 Windows x64 和 .NET Framework 4.8');
if(qa&&!scratch)throw Error('请指定已有的临时目录');
const dst=test?mkdtempSync(join(resolve(scratch),'PackLens-QA-')):resolve(scratch||join(root,'dist'));
const exe=join(dst,'PackLens.exe');
const opts=['/nologo','/optimize+','/target:winexe','/platform:x64','/codepage:65001','/out:'+exe,
  '/win32icon:windows/PackLens.ico','/r:System.Windows.Forms.dll','/r:System.Drawing.dll',
  '/r:System.Web.Extensions.dll','/resource:dist/index.html,index.html',
  '/resource:vendor/webview2/WebView2Loader.dll,WebView2Loader.dll'];
for(const name of ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll']){
  opts.push('/r:vendor/webview2/'+name,'/resource:vendor/webview2/'+name+','+name);
}
if(qa)opts.push('/define:QA','/resource:windows/qa.js,qa.js');
execFileSync(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  [...opts,'windows/App.cs','windows/Output.cs'].map(s=>s[0]==='/'?'/'+s.slice(1).replaceAll('/','\\'):s.replaceAll('/','\\')),{cwd:root,stdio:'inherit',windowsHide:true});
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
  }
  console.log('PASS desktop');
}
