import { $, node, icon, bytes, category } from './explorer.js';
import { check } from '../core/bytes.js';
import { planFiles, stem, packName, packStem, inputProfile, fitsBrowser, browserPackage } from '../export/create.js';
import { coverTypes, coverType, coverBytes, withCover } from '../export/covers.js';
import { verifyOutputs, webReference } from '../core/verify.js';
import { writeTool, desktop, canWrite, choose, nativeUnpack } from './platform.js';
import { saveToDirectory } from '../restore/queue.js';
import { downloadFile } from '../export/download.js';

function encode(data){
  if(data.toBase64)return data.toBase64();
  let text='';
  for(let i=0;i<data.length;i+=8192)text+=String.fromCharCode(...data.subarray(i,i+8192));
  return btoa(text);
}
function decode(value){return Uint8Array.from(atob(value),c=>c.charCodeAt(0));}

async function previewVideo(data,signal){
  const clip=document.createElement('video'),url=URL.createObjectURL(new Blob([data],{type:'video/mp4'}));
  try{
    await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('无法读取短片。')),8000);
      const stop=()=>{clearTimeout(timeout);reject(signal.reason);};
      signal.addEventListener('abort',stop,{once:true});
      clip.onloadeddata=clip.onerror=()=>{
        clearTimeout(timeout);signal.removeEventListener('abort',stop);
        if(clip.videoWidth&&clip.videoHeight&&clip.videoWidth*clip.videoHeight<=8000000)resolve();
        else reject(Error('请选择可播放的 MP4 短片，画面不超过 800 万像素。'));
      };
      clip.muted=true;clip.src=url;
    });
    return url;
  }catch(e){URL.revokeObjectURL(url);throw e;}
  finally{clip.removeAttribute('src');clip.load();}
}

export function makeModule({run,progress,status,send,refresh}){
  let items=[],profile={},customName=false,created=[],active='png',preferred=false;
  const builtin=JSON.parse($('builtinCovers').textContent);
  builtin.png=document.querySelector('.art image').getAttribute('href').split(',')[1];
  const custom=new Map(),formats=[...coverTypes,{ext:'zip',label:'ZIP'}].map(type=>{
    const label=node('label'),box=node('input'),text=node('span',type.label);
    box.type='checkbox';box.id='format-'+type.ext;box.value=type.ext;
    box.checked=type.ext==='png';
    box.onchange=()=>{
      preferred=true;
      if(box.checked&&type.mime)active=type.ext;
      update();
    };
    label.append(box,text);$('makeFormats').append(label);
    return {...type,labelEl:label,box,text};
  });
  const size=()=>items.reduce((n,e)=>n+e.file.size,0);
  const reuse=()=>!!profile.ext&&$('reuse').checked;
  const selected=()=>formats.filter(t=>t.box.checked);
  const dataFor=t=>t.mime?(custom.get(t.ext)?.data||builtin[t.ext]):null;
  const extension=t=>t.mime?t.ext:reuse()?profile.ext:'zip';
  const nameFor=t=>packName($('makeName').value,extension(t));
  const plain=formats.at(-1);
  let movieUrl;
  function preview(picked){
    const t=picked.find(t=>t.ext===active&&t.mime)||picked.find(t=>t.mime);
    $('coverSettings').hidden=!t;
    if(!t)return;
    active=t.ext;
    const own=custom.get(active),video=active==='mp4'&&own;
    $('coverMovie').hidden=!video;$('coverImage').hidden=!!video;
    const src=active==='mp4'?'data:image/png;base64,'+builtin.png:'data:'+t.mime+';base64,'+dataFor(t);
    if($('miniCover').src!==src)$('miniCover').src=$('coverImage').src=src;
    if(video&&$('coverMovie').src!==movieUrl)$('coverMovie').src=movieUrl;
    $('coverImage').classList.toggle('pixel',!own);
    $('coverLabel').textContent=t.label+' · '+(own?.name||'内置宝箱封面');
    $('coverLabel').title=$('coverLabel').textContent;
    $('defaultCover').hidden=!own;
  }
  function note(text,bad=false){
    $('makeNote').textContent=text;$('makeNote').classList.toggle('problem',bad);
  }
  function plan(results,finished=false){
    $('makePlan').hidden=!results.length;
    $('planTitle').textContent=(finished?(desktop?'已保存':'已生成'):'输出预览')+' · '+results.length+' 个文件';
    $('makeGo').hidden=!finished||!results.some(r=>r.file);
    $('makeSaveAll').hidden=!finished||desktop||!canWrite||results.length<2;
    $('planFiles').replaceChildren();
    for(const {name,file,description,check} of results){
      const row=node('div'),filename=node('span',name),info=node('small',description||'');
      filename.title=name;info.title=description||'';
      if(check){
        info.textContent=check.text;info.title=check.detail;info.dataset.state=check.state;
        if(check.state!=='pass')info.textContent+=' · '+check.detail;
      }
      row.append(icon('file'),filename,info);
      if(finished&&!desktop){
        const save=node('button','下载','plain');save.title='下载 '+name;
        save.onclick=()=>downloadFile({name,blob:file});row.append(save);
      }
      $('planFiles').append(row);
    }
  }
  function update(){
    created=[];plan([]);$('checkSummary').hidden=true;
    const picked=selected(),count=picked.length,raw=reuse(),ready=items.length>0;
    const possible=desktop||raw||fitsBrowser(items);
    $('reuseRow').hidden=!profile.ext;
    $('reuseLabel').textContent=profile.start?'取出内层 '+profile.format+'，移除旧封面':'直接使用原 '+(profile.format||'压缩包')+'，不重新压缩';
    plain.text.textContent=raw?(profile.ext==='7z'?'7z':profile.ext.toUpperCase()):'ZIP';
    plain.labelEl.title=raw?'另存原包副本':'普通 ZIP，不带封面';
    for(const t of formats){
      t.box.disabled=!possible;
      if(t.mime){
        const own=custom.get(t.ext);
        t.labelEl.classList.toggle('custom',!!own);
        t.labelEl.title=t.label+' 封面包 · '+(own?.name||'内置宝箱封面');
      }
    }
    $('makeProfile').textContent=!ready?'添加资源后自动匹配可用格式':
      !possible?'超出网页版新建 ZIP 上限':profile.text+'。可制作 '+coverTypes.length+' 种封面包。';
    $('makeProfile').classList.toggle('ready',ready&&possible);
    $('toggleFormats').disabled=!possible;
    $('toggleFormats').textContent=count===formats.length?'取消全选':'全选';
    preview(picked);
    $('makeExt').textContent=count===1?'.'+extension(picked[0]):count+' 种';
    $('makeExt').hidden=!count||count===1&&$('makeName').value.toLowerCase().endsWith($('makeExt').textContent);
    $('makeSubmit').lastChild.textContent=count?'制作 '+count+' 个文件':'请选择输出格式';
    $('makeSubmit').disabled=!ready||!count||!possible;
    if(!possible)return note('单项最多 128 MiB，合计 256 MiB。请使用 Windows 版或直接复用完整原包。',true);
    if(!count)return note('请至少勾选一种输出格式。');
    if(!ready)return note('每勾选一种格式，生成一个文件。');
    try{
      const payload=raw?profile.format:'ZIP';
      plan(picked.map(t=>({name:nameFor(t),description:t.mime?t.label+' + '+payload:raw?'原包副本':'普通 ZIP'})));
      const total=(size()-(raw&&profile.start||0))*count+picked.reduce((n,t)=>n+(dataFor(t)?.length||0)*0.75,0);
      note((count>1?'按原大小合计约 '+bytes(total)+'。':'')+(desktop?'同名自动编号。':'浏览器下载，可在结果中逐个保存。'));
    }catch(e){note(e.message,true);$('makeSubmit').disabled=true;}
  }
  async function replace(next,signal){
    const result=next.length?await inputProfile(next,signal):{};
    signal?.throwIfAborted();
    items=next;profile=result;
    $('reuse').checked=!!result.reuse;
    render();refresh();
    status(items.length?profile.text+'，共 '+items.length+' 个文件。':'已清空打包清单。');
  }
  function render(){
    const len=items.length,list=$('makeList');
    $('makeEmpty').hidden=!!len;
    list.hidden=$('makeClear').hidden=!len;
    $('makeCount').textContent=len+' 个文件'+(len?' · '+bytes(size()):'');
    list.replaceChildren();
    const batch=document.createDocumentFragment();
    for(const [i,item] of items.entries()){
      const row=node('div',undefined,'line'),path=node('span',item.path,'member'),remove=node('button',undefined,'icon');
      const glyph=node('span',undefined,'fileIcon '+category(item.path));glyph.append(icon('file'));
      path.title=item.path;remove.title='移除 '+item.path;remove.setAttribute('aria-label',remove.title);remove.append(icon('close'));
      remove.onclick=()=>{run(s=>replace(items.filter((_,j)=>i!==j),s));};
      row.append(glyph,path,node('small',bytes(item.file.size)),remove);
      batch.append(row);
    }
    list.append(batch);
    if(!len)customName=false;
    if(!customName){
      const first=items[0]?.path.split('/')[0];
      const shared=first&&items.every(item=>item.path.startsWith(first+'/'));
      $('makeName').value=!len?'':shared?first:len===1?stem(first):'PackLens';
    }
    update();
  }
  async function add(files,signal){
    try{await replace(planFiles([...items,...files]),signal);}
    catch(e){note(e.message,true);throw e;}
  }
  async function build(signal){
    const summary=$('checkSummary'),compare=$('autoVerify').checked;
    let saved=false;
    function report(text,level=''){
      summary.hidden=false;summary.textContent=text;summary.dataset.state=level;
      plan(created,true);
    }
    try{
      const picked=selected(),names=picked.map(nameFor),raw=reuse(),start=raw&&profile.start||0,total=size()-start;
      check(items.length&&names.length,'LIMIT','请添加文件并勾选输出格式。');
      const tick=n=>progress('制作 '+names.length+' 个文件 · '+bytes(n)+' / '+bytes(total),n/Math.max(total,1));
      update();note('正在处理，请稍候…');tick(0);
      if(raw){
        const current=await inputProfile(items,signal);
        check(current.ext===profile.ext&&current.start===profile.start,'FORMAT','原包已变化，请重新添加。');
      }
      signal.throwIfAborted();
      if(desktop){
        created=await writeTool('packageFiles',items,{names,members:items.map(i=>i.path),
          covers:picked.map(dataFor),format:raw?profile.ext:null,start,compare},signal,tick);
      }else{
        const archive=start?items[0].file.slice(start):await browserPackage(items,null,raw,signal,tick);
        signal.throwIfAborted();
        created=picked.map((t,i)=>{
          const data=dataFor(t),blob=withCover(data?decode(data):null,archive);
          return {name:names[i],file:new File([blob],names[i],{type:blob.type})};
        });
      }
      saved=true;
      for(const r of created)r.description=r.file?bytes(r.file.size):'已保存';
      if(compare){
        for(const [i,r] of created.entries()){
          const cover=dataFor(picked[i]);r.cover=cover?decode(cover):null;
        }
        note('正在逐份校验，可随时取消。');
        report('正在核对源文件与成品…');
        const hashes=desktop?created.find(r=>r.hashes)?.hashes:
          await webReference(items,raw?items[0].file.slice(start):null,signal);
        let done=0;
        const passed=await verifyOutputs(created,{items,raw:raw&&profile.ext,hashes,signal,native:desktop?nativeUnpack:null,
          progress:(i,p)=>{
            const fraction=p.fraction??(p.total?p.bytes/p.total:p.count?p.files/p.count:0);
            progress('校验 '+(i+1)+' / '+names.length+' · '+created[i].name,(i+fraction)/names.length);
          },
          update:()=>report('已校验 '+(++done)+' / '+names.length)
        });
        const failed=created.filter(r=>r.check?.state==='fail').length;
        const skipped=names.length-passed-failed;
        report('校验通过 '+passed+' / '+names.length+(failed?' · 失败 '+failed:'')+(skipped?' · 未完整校验 '+skipped:''),
          failed?'fail':skipped?'skip':'pass');
      }else report('本次未启用自动校验。','skip');
      if(!desktop&&created.length===1&&created[0].check?.state!=='fail')
        downloadFile({name:created[0].name,blob:created[0].file});
      note(!desktop?(created.length>1&&canWrite?'点击「保存全部」选择目录，或逐个下载。':'可在结果中逐个下载。'):created.every(r=>r.file)?
        '可转到解压分析，核对全部输出。':'请重新拖入未能自动读取的文件。');
      const failed=summary.dataset.state==='fail';
      if(failed)note('有成品未通过校验，请查看各项结果并重新制作。',true);
      status(summary.textContent+' · '+(desktop?'已保存 ':'已生成 ')+created.map(r=>r.name).join('、'),failed);
    }catch(e){
      if(saved){
        report((e.name==='AbortError'?'校验已取消':'校验未完成')+' · 已通过 '+created.filter(r=>r.check?.state==='pass').length+' / '+created.length,'skip');
        note('成品已保留，可在完整性校验中重新检查。');
      }else note(e.name==='AbortError'?'已取消制作。':e.message,e.name!=='AbortError');
      throw e;
    }finally{
      for(const r of created){delete r.cover;delete r.hashes;}
    }
  }
  $('makeBrowse').onclick=()=>$('choose').click();
  $('makeFolder').onclick=()=>$('folder').click();
  $('makeClear').onclick=()=>run(s=>replace([],s));
  $('makeName').oninput=()=>{customName=true;update();};
  $('makeName').onblur=()=>{
    const value=$('makeName').value,base=packStem(value);
    if(base&&base!==value&&packStem(base)===base){$('makeName').value=base;update();}
  };
  $('toggleFormats').onclick=()=>{
    const all=selected().length===formats.length;
    for(const t of formats)t.box.checked=!all;
    preferred=true;update();
  };
  $('reuse').onchange=()=>{update();status(reuse()?'将原样保留压缩包。':'将清单中的文件打入新 ZIP。');};
  $('chooseCover').onclick=()=>$('coverPicker').click();
  $('defaultCover').onclick=()=>{
    if(active==='mp4'&&movieUrl){URL.revokeObjectURL(movieUrl);movieUrl=null;$('coverMovie').removeAttribute('src');}
    custom.delete(active);update();status('已恢复该格式的内置封面。');
  };
  $('coverPicker').onchange=e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file)return;
    run(async signal=>{
      try{
        const data=await coverBytes(file),type=coverType(data),base64=encode(data);
        signal.throwIfAborted();
        if(type.ext==='mp4'){
          const url=await previewVideo(data,signal);
          if(movieUrl)URL.revokeObjectURL(movieUrl);
          movieUrl=url;
        }else{
          const pic=new Image();pic.src='data:'+type.mime+';base64,'+base64;
          await pic.decode();
          check(pic.naturalWidth*pic.naturalHeight<=8000000,'COVER','封面尺寸过大。');
        }
        signal.throwIfAborted();
        if(!preferred)$('format-png').checked=false;
        preferred=true;active=type.ext;$('format-'+active).checked=true;
        custom.set(active,{data:base64,name:file.name});
        update();status('已更换 '+type.label+' 封面，其他格式不变。');
      }catch(e){note('封面未更换。'+e.message,true);throw e;}
    });
  };
  $('makeSubmit').onclick=()=>run(build);
  $('makeSaveAll').onclick=()=>run(async signal=>{
    const dir=await choose(true),total=created.reduce((s,r)=>s+r.file.size,0);
    let done=0,saved=0;
    try{
      for(const {name,file} of created){
        const output=await saveToDirectory(dir,{name,blob:file},signal,n=>progress('保存 '+name,(done+n)/total));
        $('planFiles').children[saved].querySelector('span').textContent='已保存 · '+output;
        saved++;done+=file.size;
      }
      note('已保存 '+saved+' 个文件'+(dir.name?'到 '+dir.name:'')+'。');status($('makeNote').textContent);
    }catch(e){note('已保存 '+saved+' 个文件，其余文件可单独下载。',true);throw e;}
  });
  $('makeGo').onclick=()=>send('analyze',created.map(r=>r.file).filter(Boolean));
  render();$('makeOutput').hidden=!desktop;
  return {id:'make',title:'制作伪装包',icon:'box',panel:'makePane',output:'makeOutput',
    hint:'多选格式，一次制作。保留相对路径，跳过空目录',importItems:add,
    async renamed(old,file){
      if(!items.some(e=>e.file===old))return;
      const remaining=items.filter(e=>e.file!==old);
      try{
        await replace(planFiles(items.map(e=>e.file===old?{file,path:e.path.slice(0,e.path.lastIndexOf('/')+1)+file.name}:e)));
      }catch{
        try{await replace(remaining);}catch{await replace([]);}
        note('已移除改名后无法重新关联的文件，请重新添加。',true);
      }
    }};
}
