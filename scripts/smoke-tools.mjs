import { readFileSync,mkdtempSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { scanFile } from '../src/restore/scan.js';
import { inspect } from '../src/core/inspect.js';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const out=mkdtempSync(join(resolve(process.argv[2]),'packlens-tools-'));
console.log(out);
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const p=await browser.newPage({viewport:{width:1240,height:760},acceptDownloads:true,offline:true});
p.setDefaultTimeout(6000);
const errors=[];
p.on('pageerror',e=>errors.push(e.message));
const idle=()=>p.waitForFunction(()=>!document.body.classList.contains('busy'));
const shot=name=>p.screenshot({path:join(out,name+'.png'),fullPage:true});
const press=async id=>{await p.click('#'+id);await idle();};
const download=async id=>{
  const [d]=await Promise.all([p.waitForEvent('download'),press(id)]);
  return {name:d.suggestedFilename(),data:readFileSync(await d.path())};
};
const drop=async names=>{
  await p.evaluate(names=>{
    const t=new DataTransfer();
    for(const name of names)t.items.add(new File(['data for '+name],name));
    window.dispatchEvent(new DragEvent('drop',{dataTransfer:t,bubbles:true,cancelable:true}));
  },names);
  await idle();
};
const input=async(id,files)=>{await p.setInputFiles('#'+id,files);await idle();};
try{
  await p.goto(pathToFileURL(resolve('dist/index.html')).href);
  assert.equal(await p.locator('#modules button').count(),10);
  assert.ok(await p.isVisible('#assistPane'));await shot('assist');
  await press('collapse');assert.ok(await p.isHidden('#module-make span'));await press('collapse');
  await input('picker','examples/改后缀.dat');
  assert.match(await p.innerText('#assistPane'),/建议 .zip/);
  assert.equal(await p.getAttribute('#assistPane [data-key=state]','data-state'),'pass');
  await shot('assist-result');await p.click('#assistPane [data-action=rename]');await idle();
  assert.equal(await p.inputValue('#suffix'),'zip');
  await press('module-verify');await input('picker','examples/海风港.mp4');
  assert.equal(await p.getAttribute('#verifyPane [data-key=state]','data-state'),'pass');
  const digest=await p.innerText('#verifyPane output');
  assert.equal(digest.length,64);
  await p.fill('#verifyPane .digest input',digest.toUpperCase());
  assert.equal(await p.getAttribute('#verifyPane [data-key=match]','data-state'),'pass');
  await shot('verified');await p.click('#verifyPane [data-key=whole]');await idle();
  assert.notEqual(digest,await p.innerText('#verifyPane output'));
  await input('picker','tests/fixtures/signal.png');
  await p.fill('#verifyPane .digest input',digest);
  assert.equal(await p.getAttribute('#verifyPane [data-key=match]','data-state'),'fail');
  await input('picker','examples/海风港.7z');
  assert.match(await p.innerText('#verifyPane'),/校验通过/);
  const broken=Buffer.from(readFileSync('examples/改后缀.dat'));
  broken[80]^=1;
  await input('picker',{name:'内容损坏.zip',mimeType:'application/zip',buffer:broken});
  assert.equal(await p.getAttribute('#verifyPane [data-key=state]','data-state'),'fail');
  await input('picker','tests/fixtures/locked.7z');
  assert.ok(await p.isVisible('#verifyPane [data-key=unlock]'));
  await p.fill('#verifyPane input[type=password]','test-code');
  await p.click('#verifyPane [data-key=unlock] button');await idle();
  assert.equal(await p.getAttribute('#verifyPane [data-key=state]','data-state'),'pass');
  await p.reload();
  await press('module-make');await shot('make');
  await drop(['小船.01.dat','港口.txt']);
  assert.equal(await p.locator('#makeList .line').count(),2);
  await drop(['港口.txt']);
  assert.match(await p.innerText('#makeNote'),/冲突/);
  await input('coverPicker','tests/fixtures/signal.mp3');
  assert.match(await p.innerText('#makeNote'),/未更换/);
  await input('coverPicker','tests/fixtures/signal.png');
  await p.fill('#makeName','海风港');
  const png=await download('makeSubmit');
  assert.equal(png.name,'海风港.png');
  assert.match(await p.innerText('#checkSummary'),/校验通过 1 \/ 1/);
  const {archives:[pack]}=await scanFile(new Blob([png.data]));
  assert.equal(pack.carrier,'PNG');assert.equal(pack.count,2);
  assert.deepEqual(png.data.subarray(0,pack.start),readFileSync('tests/fixtures/signal.png'));
  const session=await inspect(pack.blob);
  for(const e of session.entries)assert.equal(Buffer.from(await session.read(e.id)).toString(),'data for '+e.path);
  await shot('made');
  await press('makeGo');assert.match(await p.innerText('#facts'),/PNG/);
  assert.equal(await p.innerText('#jobCount'),'1');
  await p.selectOption('#sendTo','rename');await idle();
  assert.equal(await p.innerText('#beforeName'),'海风港.png');
  await drop(['切片.01.dat']);await p.fill('#suffix','.zip');
  assert.equal(await p.innerText('#afterName'),'切片.01.zip');
  await drop(['a','b']);assert.match(await p.innerText('#renameNote'),/一次/);
  await p.fill('#suffix','../xx');assert.ok(await p.isDisabled('#renameSubmit'));
  await p.fill('#suffix','zip');await shot('rename');
  const copy=await download('renameSubmit');
  assert.equal(copy.name,'切片.01.zip');assert.equal(copy.data.toString(),'data for 切片.01.dat');
  await press('module-make');
  assert.equal(await p.locator('#makeList .line').count(),2);
  await press('makeClear');await press('defaultCover');
  await input('picker',{name:'整包.zip',mimeType:'application/zip',buffer:readFileSync('examples/改后缀.dat')});
  assert.ok(await p.isChecked('#reuse'));
  await press('autoVerify');
  const restored=await download('makeSubmit');
  assert.match(await p.innerText('#checkSummary'),/未启用/);
  await press('autoVerify');
  const bundle=await scanFile(new Blob([restored.data]));
  assert.deepEqual(Buffer.from(await bundle.archives[0].blob.arrayBuffer()),readFileSync('examples/改后缀.dat'));
  await press('makeClear');await press('format-png');assert.ok(await p.isDisabled('#makeSubmit'));
  await press('format-zip');await input('folderPick',resolve('examples'));
  const zip=await download('makeSubmit');
  const paths=(await inspect(new Blob([zip.data]))).entries.map(e=>e.path);
  assert.ok(paths.includes('examples/海风港.7z')&&paths.includes('examples/改后缀.dat'));
  await press('makeClear');await press('format-zip');
  await input('picker','tests/fixtures/sample.7z');
  assert.ok(await p.isChecked('#reuse'));
  assert.match(await p.innerText('#makeProfile'),/7z/);
  assert.ok(await p.isDisabled('#makeSubmit'));
  for(const [ext,src] of [['jpg','tests/fixtures/signal.jpg'],['webp','tests/fixtures/signal.webp'],['gif','tests/fixtures/signal.gif'],['mp4','src/ui/covers/chest.mp4']]){
    await input('coverPicker',src);
    assert.ok(await p.isChecked('#format-'+ext),await p.innerText('#makeNote'));
    const made=await download('makeSubmit');
    assert.equal(made.name,'sample.'+ext);
    assert.deepEqual(made.data,Buffer.concat([readFileSync(src),readFileSync('tests/fixtures/sample.7z')]));
    await press('defaultCover');await press('format-'+ext);
  }
  await press('makeClear');
  await input('picker',{name:'海风港.zip',mimeType:'application/zip',buffer:readFileSync('examples/改后缀.dat')});
  await press('toggleFormats');assert.equal(await p.locator('#planFiles>div').count(),6);
  await press('toggleFormats');assert.ok(await p.isDisabled('#makeSubmit'));
  for(const ext of ['png','jpg','mp4'])await press('format-'+ext);
  await shot('multi');
  await press('makeSubmit');assert.equal(await p.locator('#planFiles button').count(),3);
  await press('makeGo');assert.equal(await p.innerText('#jobCount'),'4');
  await press('module-make');
  // Use a locally intercepted secure origin for the isolated test directory (OPFS).
  await p.route('https://packlens-tools.invalid/**',route=>route.fulfill({path:resolve('dist/index.html'),contentType:'text/html; charset=utf-8'}));
  await p.goto('https://packlens-tools.invalid/index.html');await press('module-make');
  await input('picker',{name:'海风港-试用.png',mimeType:'image/png',buffer:restored.data});
  assert.ok(await p.isChecked('#reuse'));assert.match(await p.innerText('#makeProfile'),/换封面/);
  await press('toggleFormats');await press('makeSubmit');
  assert.equal(await p.locator('#planFiles button').count(),6);
  assert.equal(await p.locator('#planFiles [data-state=pass]').count(),6);
  await shot('six');
  await p.evaluate(()=>{window.showDirectoryPicker=async()=>navigator.storage.getDirectory();});
  await press('makeSaveAll');
  assert.match(await p.innerText('#makeNote'),/已保存 6/);
  for(const [i,ext] of ['png','jpg','webp','gif','mp4','zip'].entries()){
    const name='海风港-试用.'+ext;
    const data=Buffer.from(await p.evaluate(async name=>{
      const dir=await window.showDirectoryPicker(),f=await (await dir.getFileHandle(name)).getFile();
      return [...new Uint8Array(await f.arrayBuffer())];
    },name));
    if(i===0){
      const [d]=await Promise.all([p.waitForEvent('download'),p.locator('#planFiles button').nth(i).click()]);
      assert.equal(d.suggestedFilename(),name);
      assert.deepEqual(readFileSync(await d.path()),data);
    }
    const {archives:[a]}=await scanFile(new Blob([data]));
    assert.deepEqual(Buffer.from(await a.blob.arrayBuffer()),readFileSync('examples/改后缀.dat'));
    if(ext==='zip')continue;
    const ok=await p.evaluate(async({ext,b64})=>{
      const media=document.createElement(ext==='mp4'?'video':'img');
      const bytes=Uint8Array.from(atob(b64),x=>x.charCodeAt(0));
      const type=ext==='mp4'?'video/mp4':ext==='jpg'?'image/jpeg':'image/'+ext;
      const url=URL.createObjectURL(new Blob([bytes],{type}));
      try{
        return await new Promise(resolve=>{
          const timer=setTimeout(()=>resolve(false),5000);
          media.onload=media.onloadeddata=()=>{clearTimeout(timer);resolve(!!(media.naturalWidth||media.videoWidth));};
          media.onerror=()=>{clearTimeout(timer);resolve(false);};
          media.src=url;
        });
      }finally{URL.revokeObjectURL(url);}
    },{ext,b64:data.toString('base64')});
    assert.ok(ok,ext+' preview failed');
  }
  console.log('PASS old cover replacement, five media decoders and six byte checks');
  await press('theme');
  await press('module-assist');await input('picker','examples/海风港.mp4');
  await press('module-verify');await input('picker','examples/改后缀.dat');
  for(const width of [1024,830,390,330]){
    await p.setViewportSize({width,height:width>680?590:780});
    if(width>680){
      await press('collapse');assert.ok(await p.isVisible('#module-verify span'));
    }
    for(const id of ['assist','verify','make','rename','analyze','convert','batch','duplicates','parts']){
      await press('module-'+id);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),id+' overflow '+width);
      if(width===390||width===830)await shot(id+width);
    }
  }
  assert.deepEqual(errors,[]);
  console.log('PASS offline module navigation, drag, naming, folder paths, cover validation, re-import, byte identity and 4 widths');
}catch(e){await shot('failure');console.error(errors,await p.innerText('#status'));throw e;}
finally{await browser.close();}
