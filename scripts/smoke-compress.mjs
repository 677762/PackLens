import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { pictureKind } from '../src/core/pictures.js';
import { gifWriter } from '../src/export/gif.js';
import { gifDelays } from '../src/export/animation.js';
import { inspect } from '../src/core/inspect.js';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const dir=mkdtempSync(join(resolve(process.argv[2]),'compression-'));
console.log(dir);
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const p=await browser.newPage({viewport:{width:1250,height:740},acceptDownloads:true,offline:true});
const errors=[];
p.on('pageerror',e=>errors.push(e.message));
p.setDefaultTimeout(10000);
const idle=()=>p.waitForFunction(()=>!document.body.classList.contains('busy'));
const click=async s=>{await p.click(s);await idle();};
const pick=async files=>{await p.setInputFiles('#picker',files);await idle();};
const preview=async()=>p.waitForFunction(()=>document.querySelector('#shAfter img')?.naturalWidth>0);
const mode=value=>click('[name=shMode][value='+value+']');
async function save(name,max){
  const [d]=await Promise.all([p.waitForEvent('download'),click('#shStart')]);
  assert.equal(d.suggestedFilename(),name);
  await d.saveAs(join(dir,name));
  const data=readFileSync(join(dir,name));
  assert.ok(data.length>0&&data.length<=max);
  console.log(name,data.length);
  return data;
}
try{
  await p.addInitScript(()=>Object.defineProperty(window,'showDirectoryPicker',{value:undefined}));
  await p.goto(pathToFileURL(resolve('dist/index.html')).href);
  const png=Buffer.from(await p.evaluate(()=>{
    const c=document.createElement('canvas');c.width=540;c.height=330;
    const ctx=c.getContext('2d'),im=ctx.createImageData(540,330);
    for(let i=0;i<im.data.length;i+=4){
      const x=(i/4)%540,y=Math.floor(i/2160);
      im.data.set([x*y%254,x%230,y%184,x<75?0:255],i);
    }
    ctx.putImageData(im,0,0);
    return c.toDataURL().split(',')[1];
  }),'base64');
  writeFileSync(join(dir,'示例.png'),png);
  await pick(join(dir,'示例.png'));await click('#assistPane [data-action=compress]');await preview();
  assert.ok(await p.isChecked('[name=shMode][value=normal]'));
  assert.equal(pictureKind(await save('示例-压缩.webp',png.length-1)),'webp');
  await mode('light');await mode('strong');await preview();
  await mode('target');assert.ok(await p.isDisabled('#shStart'));
  await p.fill('#shNumber','0');assert.ok(await p.isDisabled('#shStart'));
  await p.selectOption('#shUnit','KB');await p.fill('#shNumber','18');await click('#shPng');await preview();
  assert.equal(pictureKind(await save('示例-压缩.png',18000)),'png');
  await click('#shClear');
  const writer=gifWriter(300,160,{alpha:true,repeat:3});
  for(let i=0;i<10;i++){
    const rgba=new Uint8ClampedArray(300*160*4);
    for(let x=10+i*13;x<145+i*13;x++)for(let y=20;y<140;y++)
      rgba.set([x*y%254,(x*2)%255,(y*3)%255,255],4*(x+300*y));
    writer.push(rgba,i+4);
  }
  const gif=Buffer.from(await writer.finish().arrayBuffer());
  writeFileSync(join(dir,'动画.gif'),gif);
  await pick(join(dir,'动画.gif'));await preview();
  await mode('target');await p.selectOption('#shUnit','KB');await p.fill('#shNumber','36');await preview();
  const small=await save('动画-压缩.gif',36000);
  assert.deepEqual(gifDelays(small),gifDelays(gif));
  assert.equal(small.readUInt16LE(29),3);
  for(const width of [1250,830,390]){
    await p.setViewportSize({width,height:width===830?615:800});
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.screenshot({path:join(dir,'screen-'+width+'.png'),fullPage:true});
  }
  await p.setViewportSize({width:1250,height:740});
  await click('#shClear');
  const folder=join(dir,'资料');
  mkdirSync(join(folder,'素材'),{recursive:true});
  writeFileSync(join(folder,'素材','原图.png'),png);
  writeFileSync(join(folder,'内容.txt'),'A'.repeat(80000));
  await p.setInputFiles('#folderPick',folder);await idle();
  await p.waitForFunction(()=>!document.querySelector('#shTrack').hidden);
  assert.equal(await p.isVisible('[name=shMode][value=light]'),false);
  const zip=await inspect(new Blob([await save('资料-压缩.zip',png.length+79999)]));
  assert.equal(zip.entries.length,2);
  const image=zip.entries.find(e=>e.path==='资料/素材/原图.png');
  assert.deepEqual(Buffer.from(await zip.read(image.id)),png);
  await click('#shClear');
  await pick({name:'tiny.txt',mimeType:'text/plain',buffer:Buffer.from('a')});
  await p.waitForFunction(()=>document.querySelector('#shStats').classList.contains('problem'));
  assert.ok(await p.isDisabled('#shStart'));
  await click('#shClear');await pick('examples/海风港.mp4');
  assert.match(await p.innerText('#shResult'),/解压分析/);
  assert.deepEqual(errors,[]);
  console.log('PASS offline compression, targets, PNG/WebP, translucent GIF, folder ZIP, small files, protected media and layout');
}catch(e){
  console.log((await p.innerText('body')).slice(-900));
  throw e;
}finally{await browser.close();}
