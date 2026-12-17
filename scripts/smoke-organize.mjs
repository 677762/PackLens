// Run against the offline build with synthetic files and the browser's temporary storage.
import { mkdtempSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const dir=mkdtempSync(join(resolve(process.argv[2]),'organize-'));
console.log(dir);
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const p=await browser.newPage({viewport:{width:1250,height:740},offline:true});
const errors=[];
p.on('pageerror',e=>errors.push(e.message));
p.setDefaultTimeout(8000);
const idle=()=>p.waitForFunction(()=>!document.body.classList.contains('busy'));
const click=async s=>{await p.click(s);await idle();};
const pick=async files=>{await p.setInputFiles('#picker',files);await idle();};
const sample=(name,value=65)=>({name,buffer:Buffer.alloc(14237,value),mimeType:'application/octet-stream'});
const files=[sample('旅行_10.jpg'),sample('旅行_2.png'),sample('风景.jpg',66)];
async function capture(name){
  for(const [width,height] of [[1250,740],[830,590],[390,800]]){
    await p.setViewportSize({width,height});
    if(width>680)assert.ok(await p.evaluate(()=>{
      const r=document.querySelector('.organize:not([hidden]) .submit .primary').getBoundingClientRect();
      return r.top>=0&&r.bottom<=innerHeight;
    }),name+' action '+width);
    await p.screenshot({path:join(dir,name+width+'.png')});
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' '+width);
  }
  await p.setViewportSize({width:1250,height:740});
}
try{
  await p.addInitScript(()=>{window.showDirectoryPicker=async()=>navigator.storage.getDirectory();});
  const url='https://packlens.invalid/';
  await p.route(url,route=>route.fulfill({path:resolve('dist/index.html'),contentType:'text/html; charset=utf-8'}));
  await p.goto(url);
  await click('#module-batch');await pick(files);
  await click('#bnSort');await p.fill('#bnBase','相册_');
  assert.ok((await p.textContent('#bnList')).includes('相册_003.jpg'));
  await capture('batch');
  await click('#bnModes [value=wrap]');await p.fill('#bnPrefix','新_');
  assert.ok((await p.textContent('#bnList')).includes('新_旅行_10.jpg'));
  await click('#bnModes [value=replace]');await p.fill('#bnFind','旅行');await p.fill('#bnTo','郊游');
  assert.ok((await p.textContent('#bnList')).includes('郊游_2.png'));
  await click('#bnModes [value=ext]');await p.fill('#bnExt','webp');
  assert.ok((await p.textContent('#bnList')).includes('风景.webp'));
  assert.ok(await p.isDisabled('#bnApply'));
  await click('#module-duplicates');await pick(files);
  assert.equal(await p.locator('#duList input').count(),2);
  await click('#duPick');assert.equal(await p.locator('#duList input:disabled').count(),1);
  assert.ok(await p.isDisabled('#duApply'));await capture('duplicates');
  await click('#duReset');assert.equal(await p.locator('#duList input:checked').count(),0);
  await click('#module-parts');await pick([sample('资料.bin')]);
  assert.equal(await p.inputValue('#ptValue'),'5');
  assert.match(await p.textContent('#ptList'),/5 KB/);
  await capture('parts');
  await click('#ptApply');
  assert.match(await p.textContent('#ptResult'),/已保存 3/);
  const parts=await p.evaluate(async()=>{
    const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('资料.bin.volumes');
    const list=[];
    for await(const handle of dir.values()){
      const f=await handle.getFile();
      list.push({name:f.name,data:Array.from(new Uint8Array(await f.arrayBuffer()))});
    }
    return list;
  });
  const drop=async list=>pick(list.map(f=>({name:f.name,buffer:Buffer.from(f.data),mimeType:'application/octet-stream'})));
  const missing=parts.find(f=>f.name.endsWith('.002'));
  await drop(parts.filter(f=>f!==missing));
  assert.match(await p.textContent('#ptResult'),/缺少分片.*002/);
  assert.ok(await p.isDisabled('#ptApply'));await drop([missing]);await click('#ptApply');
  assert.match(await p.textContent('#ptResult'),/校验通过/);
  assert.ok(await p.evaluate(async()=>{
    const f=await (await (await navigator.storage.getDirectory()).getFileHandle('资料.bin')).getFile();
    return f.size===14237&&new Uint8Array(await f.arrayBuffer()).every(x=>x===65);
  }));
  await capture('merged');
  assert.deepEqual(errors,[]);
  console.log('PASS four rename rules, selection guard, split, incomplete set, verified merge and three viewport sizes');
}finally{await browser.close();}
