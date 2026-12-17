import { makeZip,example } from './fixtures.mjs';
import { inspect } from '../src/core/inspect.js';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve,join } from 'node:path';
import { existsSync,mkdtempSync,readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const executablePath=process.env.CHROME_PATH||['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const out=mkdtempSync(join(resolve(process.argv[2]||tmpdir()),'packlens-browser-'));
console.log(out);
const browser=await chromium.launch({executablePath,headless:true});
const p=await browser.newPage({viewport:{width:1340,height:824},acceptDownloads:true,offline:true});
const errors=[],steps=[];
const pass=desc=>{steps.push(desc);console.log('PASS',desc);};
const fx=name=>'tests/fixtures/'+name;
const files=(name,buffer)=>p.setInputFiles('#picker',{name,mimeType:'application/octet-stream',buffer}).then(idle);
const download=async id=>{
  const [d]=await Promise.all([p.waitForEvent('download'),press(id)]);
  return readFileSync(await d.path());
};
const visible=async()=>p.locator('#visible .entry').count();
const clicked=async text=>p.locator('.entry').filter({hasText:text}).first().click();
p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
p.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,300));});
p.setDefaultTimeout(8000);
const shot=name=>p.screenshot({path:join(out,name+'.png')});
const idle=()=>p.waitForFunction(()=>!document.body.classList.contains('busy'));
const press=async id=>{await p.click('#'+id);await idle();};
const status=()=>p.innerText('#status');
const upload=async(...files)=>{await p.setInputFiles('#picker',files.map(s=>resolve(s)));await idle();};
try{
  await p.goto(pathToFileURL(resolve('dist/index.html')).href);await press('module-analyze');
  assert.equal(await p.innerText('.brand small'),JSON.parse(readFileSync('package.json')).version);
  await shot('home');
  await press('example');
  await p.waitForFunction(()=>document.querySelector('#display img')?.naturalWidth);
  await shot('demo');
  assert.equal(await visible(),4);
  pass('offline 7z worker, PNG and CRC');
  await p.click('#tree button[title="sprites/"]');
  assert.equal(await visible(),1);
  await press('grid');await p.waitForSelector('#visible canvas');
  await p.click('#tree button:first-child');await press('theme');
  await p.fill('#query','向导');assert.equal(await visible(),1);
  await p.fill('#query','');await p.selectOption('#filter','audio');
  await clicked('拾取');await p.waitForFunction(()=>document.querySelector('#display audio')?.readyState>0);
  await p.selectOption('#filter','');await p.selectOption('#sort','big');
  assert.match(await p.locator('.entry').first().innerText(),/拾取/);
  await press('toggle');assert.match(await p.innerText('#chosen'),/4 项/);
  await shot('grid');await press('clear');await press('rows');
  pass('tree, search, filter, sort, select, grid, light mode and WAV');
  await press('reset');await press('theme');
  await p.setInputFiles('#folderPick',resolve('examples'));await idle();
  assert.equal(await p.locator('.task').count(),3);
  await press('every');assert.match(await p.innerText('#chosen'),/12 项/);
  const exported=await inspect(new Blob([await download('extract')]));
  assert.equal(exported.entries.length,12);
  for(const item of exported.entries)await exported.read(item.id);
  await press('report');const data=JSON.parse(await download('exportReport'));
  assert.equal(data.length,3);assert.ok(data.every(t=>t.endExclusive>t.start));
  await p.click('#results .dismiss');pass('folder input, cross-package export 12/12 CRC, JSON report');
  await press('reset');await upload(fx('locked.7z'));
  for(const pw of ['wrong','test-code']){
    await p.fill('#pass',pw);await p.click('#password button');await idle();
    assert.equal(await p.isVisible('#pass'),pw==='wrong');
  }
  await p.locator('.entry').first().click();await p.waitForSelector('#display pre');
  pass('locked 7z, wrong password then correct password');
  await press('reset');
  await upload(...[3,1,2].map(n=>fx('rar5-vols.part'+n+'.rar')));
  assert.equal(await visible(),2);await press('toggle');
  const rar=await inspect(new Blob([await download('extract')]));
  assert.equal(rar.entries.length,2);
  for(const e of rar.entries)await rar.read(e.id);
  pass('RAR5 volumes via WORKERFS, extracted and re-read');
  await press('reset');
  const list=['jpg','webp','gif','ogg','mp3'];
  await files('图片 & 声音.dat',makeZip(list.map(ext=>({path:'素材/file.'+ext,data:readFileSync(fx('signal.'+ext))}))));
  for(const ext of list){
    await clicked('file.'+ext);
    await p.waitForFunction(ext=>{
      if(!document.querySelector('#itemName').textContent.endsWith('.'+ext))return false;
      const d=document.querySelector('#display');
      return d.querySelector('img')?.naturalWidth===64||d.querySelector('audio')?.readyState>0;
    },ext);
  }
  pass('actual JPEG, WebP, GIF, OGG and MP3 decoding');
  await press('reset');
  await files('内层.zip',makeZip([{path:'embedded.zip',data:example().zip,method:8}]));
  await clicked('embedded.zip');await press('nested');
  assert.equal(await visible(),4);assert.equal(await p.locator('.task').count(),2);
  pass('manually open compressed nested ZIP');
  await press('reset');await press('deep');
  await files('多包.mp4',Buffer.concat([readFileSync(fx('preview.mp4')),example().zip,readFileSync(fx('sample.7z'))]));
  assert.equal(await p.locator('.task').count(),2);
  await press('reset');await upload(fx('preview.mp4'));assert.equal(await p.isVisible('#restore'),false);
  pass('multiple ranges, ordinary MP4 rejection');
  assert.equal(await p.isVisible('#retry'),false);
  await press('report');assert.ok((await p.innerText('#logs')).includes('preview.mp4'));
  await p.click('#results .dismiss');
  await press('reset');
  for(const id of ['#logs','#facts'])assert.equal(await p.textContent(id),'');
  pass('version, no retry for ordinary files, clearing task details and report');
  await press('quick');
  await p.evaluate(raw=>{
    const dt=new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(raw),c=>c.charCodeAt(0))],'拖放.mp4'));
    window.dispatchEvent(new DragEvent('drop',{dataTransfer:dt}));
  },readFileSync('examples/海风港.mp4').toString('base64'));
  await idle();assert.equal(await visible(),4);
  pass('file drop event');
  await press('reset');
  await files('大量文件.zip',makeZip(Array.from({length:5100},(_,i)=>({path:'data/asset-'+i+'.txt',data:'ok'}))));
  assert.ok(await visible()<50);
  await p.locator('#entries').evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await p.locator('.entry').filter({hasText:'asset-5099'}).waitFor();
  await shot('long');
  pass('5100 rows, virtual scroll to final entry');
  for(const width of [1024,850,390]){
    await p.setViewportSize({width,height:768});await shot('width'+width);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow '+width);
  }
  pass('three viewport widths');
  await p.setViewportSize({width:1340,height:824});
  await press('reset');
  // OPFS is unavailable under file://. Use a browser-internal offline response
  // with an isolated secure origin only for the two directory-writing scenarios.
  await p.route('https://packlens-test.invalid/**',route=>route.fulfill({path:resolve('dist/index.html'),contentType:'text/html; charset=utf-8'}));
  await p.goto('https://packlens-test.invalid/index.html');await press('module-analyze');
  await p.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    const dir=await root.getDirectoryHandle('Export',{create:true});
    Object.defineProperty(window,'showDirectoryPicker',{value:async()=>dir,configurable:true});
  });
  await upload('examples/海风港.mp4','examples/改后缀.dat');
  await press('all');assert.match(await status(),/已保存 2/);
  await press('restore');assert.match(await status(),/已保存 1/);
  const output=await p.evaluate(async()=>{
    const dir=await window.showDirectoryPicker(),result={};
    for await(const [name,h] of dir.entries())result[name]=Array.from(new Uint8Array(await (await h.getFile()).arrayBuffer()));
    return result;
  });
  assert.deepEqual(Object.keys(output).sort(),['改后缀.zip','海风港 (2).zip','海风港.zip'].sort());
  for(const data of Object.values(output))assert.deepEqual(Buffer.from(data),example().zip);
  pass('browser directory streaming to isolated OPFS and automatic numbering');
  await p.click('#unpack');
  await p.waitForFunction(()=>document.querySelector('#directDlg').open&&!document.querySelector('#directStart').disabled);
  assert.equal(await p.locator('#directList input:checked').count(),2);
  await shot('direct');
  await p.click('#directStart');
  await p.waitForFunction(()=>document.querySelector('#directStop').textContent==='完成');
  assert.match(await status(),/已解包 2 份/);
  await press('directStop');
  const treasure=await p.evaluate(async()=>{
    const root=await window.showDirectoryPicker();
    const folder=await (await root.getDirectoryHandle('海风港')).getDirectoryHandle('sprites');
    return Array.from(new Uint8Array(await (await (await folder.getFileHandle('宝箱.png')).getFile()).arrayBuffer()));
  });
  assert.deepEqual(Buffer.from(treasure),example().cover);
  pass('offline browser direct extraction within the existing limits');
  await press('reset');await upload(fx('game.z01'),fx('game.zip'),fx('game.z02'));
  await press('restore');assert.match(await status(),/已保存 1/);
  const merged=await p.evaluate(async()=>{
    const h=await (await window.showDirectoryPicker()).getFileHandle('game.zip');
    return Array.from(new Uint8Array(await (await h.getFile()).arrayBuffer()));
  });
  const spanned=await inspect(new Blob([Buffer.from(merged)]));
  for(const e of spanned.entries)await spanned.read(e.id);
  assert.equal(spanned.entries.length,3);pass('Zip4j split output with three valid members');
  await p.addInitScript(()=>{Object.defineProperty(window,'showDirectoryPicker',{value:undefined});});
  await p.goto(pathToFileURL(resolve('dist/index.html')).href);await press('module-analyze');await upload('examples/海风港.mp4');
  assert.deepEqual(await download('restore'),example().zip);
  pass('non-FSA browser fallback download byte-for-byte');
  assert.deepEqual(errors,[]);
  console.log('PASS '+steps.length+' browser scenarios, '+browser.version());
}catch(e){console.error((await p.innerText('body')).slice(0,1200));await shot('failure');throw e;}
finally{await browser.close();}
