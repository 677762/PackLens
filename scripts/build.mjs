// 源码是普通 ESM。此小型离线打包脚本只处理项目使用的相对路径具名导入和具名声明。
// 如需动态导入、别名或第三方依赖，可替换此脚本，核心模块不依赖打包器。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { Script } from 'node:vm';
import { example } from './fixtures.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const read = path => readFileSync(resolve(root,path),'utf8');
const {version}=JSON.parse(read('package.json'));
const files = new Map(), chunks = [];
function bundle(path) {
  if (files.has(path)) return files.get(path);
  const name = 'module' + files.size;
  files.set(path,name);
  const keys = [];
  const source = read(path)
    .replace(/^import \{([^}]+)\} from '(\.[^']+)';$/gm, (_,items,specifier) => {
      return 'const {'+items+'} = '+bundle(resolve(dirname(path),specifier))+';';
    })
    .replace(/^export ((?:async )?(?:class|const|function) ([\w$]+))/gm, (_,declaration,key) => {
      keys.push(key); return declaration;
    });
  if (/^(import|export)\b/m.test(source)) throw new Error('Unsupported syntax in '+path);
  chunks.push('const '+name+' = (()=>{\n'+source+'\nreturn {'+keys.join(',')+'};\n})();');
  return name;
}
bundle(resolve(root,'src/engine/worker.js'));
const worker=read('vendor/7z/7zz.umd.js')+'\n'+chunks.join('\n');
new Script(worker);
files.clear();
chunks.length=0;
bundle(resolve(root,'src/engine/scan-worker.js'));
const scanner=chunks.join('\n');
new Script(scanner);
files.clear();
chunks.length=0;
bundle(resolve(root,'src/ui/app.js'));
const script = '"use strict";\n'+chunks.join('\n');
new Script(script);
const demo = example();
const covers=Object.fromEntries(['jpg','webp','gif','mp4'].map(ext=>
  [ext,readFileSync(resolve(root,'src/ui/covers/chest.'+ext)).toString('base64')]));
const mp4Sample = Buffer.concat([readFileSync(resolve(root,'tests/fixtures/preview.mp4')),demo.zip]);
const archive=readFileSync(resolve(root,'tests/fixtures/island.7z'));
const license=['7z-wasm 1.2.0 / 7-Zip 24.09 © Igor Pavlov\nhttps://github.com/use-strict/7z-wasm\nhttps://github.com/ip7z/7zip\nGNU LGPL 2.1+ with unRAR restriction. Source and build scripts are included in PackLens-v'+version+'-source.zip under vendor/source/.',
  'Windows desktop / 7-Zip 26.06 x64 / https://github.com/ip7z/7zip/releases/tag/26.06',read('vendor/native7z/License.txt'),
  'Windows desktop / Microsoft.Web.WebView2 1.0.3405.78',read('vendor/webview2/LICENSE.txt'),read('vendor/webview2/NOTICE.txt'),
  ...['License.txt','unRarLicense.txt','LGPL-2.1.txt'].map(n=>read('vendor/7z/'+n))].join('\n\n');
const html = read('src/ui/index.html')
  .replace('APP_VERSION',version)
  .replace('NOTICES_TEXT',()=>license.replaceAll('&','&amp;').replaceAll('<','&lt;'))
  .replace('SCAN_JS',()=>scanner.replaceAll('</script','<\\/script'))
  .replace('WORKER_JS',()=>worker.replaceAll('</script','<\\/script'))
  .replace('ENGINE_BIN',()=>readFileSync(resolve(root,'vendor/7z/7zz.wasm')).toString('base64'))
  .replace('/*STYLE*/',()=>read('src/ui/style.css'))
  .replace('SPRITE',demo.cover.toString('base64'))
  .replace('BUILTIN_COVERS',JSON.stringify(covers))
  .replace('EXAMPLE_DATA',archive.toString('base64'))
  .replace('/*SCRIPT*/',()=>script.replaceAll('</script','<\\/script'));
for (const dir of ['dist','examples']) mkdirSync(resolve(root,dir),{recursive:true});
writeFileSync(resolve(root,'dist/index.html'),html);
writeFileSync(resolve(root,'examples/海风港.mp4'),mp4Sample);
writeFileSync(resolve(root,'examples/海风港.7z'),archive);
writeFileSync(resolve(root,'examples/改后缀.dat'),demo.zip);
console.log('Built dist/index.html and examples');
