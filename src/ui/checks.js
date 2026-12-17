import { $, node, icon, bytes } from './explorer.js';
import { desktop, nativeUnpack } from './platform.js';
import { canAnimate, gifDelays } from '../export/animation.js';
import { frameWarning } from '../core/pictures.js';
import { diagnose } from '../core/diagnose.js';
import { verifyArchive, fingerprint, matchDigest } from '../core/verify.js';

// Both tools keep an independent selection. Only an explicit action transfers a file.
export function reviewModule({run,status,progress,send,refresh},id){
  const assistant=id==='assist',panel=id+'Pane',root=$(panel);
  const title=assistant?'智能文件助手':'完整性校验',native=desktop?nativeUnpack:null;
  root.append($('reviewTemplate').content.cloneNode(true));
  const el=Object.fromEntries(Array.from(root.querySelectorAll('[data-key]'),e=>[e.dataset.key,e]));
  const empty=root.querySelector('.reviewEmpty'),body=root.querySelector('.reviewBody');
  const actions=root.querySelector('.reviewActions'),password=el.unlock.querySelector('input'),reference=el.digest.querySelector('input');
  let file,info;
  el.headline.textContent=assistant?'拖入一个文件，看看里面是什么':'拖入一个文件，检查完整性';
  el.intro.textContent=assistant?'识别真实格式、检查后缀，推荐下一步操作。':'试读压缩包中的每个文件，或比对文件的 SHA-256。';
  el.pick.prepend(icon('add'));el.pick.onclick=()=>$('choose').click();
  el.name.before(icon('file'));
  function clear(){
    file=info=null;
    password.value=reference.value=el.hash.textContent=el.match.textContent='';
    el.digest.hidden=el.unlock.hidden=body.hidden=true;empty.hidden=false;
    actions.replaceChildren();refresh();
  }
  el.clear.onclick=()=>{clear();status('已移除文件。');};
  function state(text,level=''){
    el.state.textContent=text;el.state.dataset.state=level;
    status(text,level==='fail');
  }
  function button(label,glyph,action,key){
    const b=node('button',label,actions.children.length?'':'primary');
    b.dataset.action=key;b.prepend(icon(glyph));b.onclick=action;actions.append(b);
  }
  function suggest(){
    actions.replaceChildren();
    const link=(key,text,glyph)=>button(text,glyph,()=>send(key,file,key==='rename'?{suffix:info.suggest}:{}),key);
    if(assistant&&info.action==='verify'&&el.state.dataset.state!=='pass'&&!info.problem&&!info.archive?.adjusted)
      link('verify','完整性校验','shield');
    if(info.video)
      link('convert','MP4 转 GIF','image');
    else if(assistant&&info.motion)
      button('动图转 MP4','image',()=>send('convert',file,{movie:true}),'convert');
    else if(assistant&&!info.archive&&!info.problem&&['PNG','JPEG','WebP','BMP','GIF','TIFF','ICO','HEIF / AVIF'].includes(info.kind))
      link('convert','转换图片格式','image');
    if(assistant&&file.size&&!info.archive&&!info.problem&&(!info.video||desktop))
      link('compress','智能压缩','shrink');
    if(info.suggest)link('rename','预览改为 .'+info.suggest,'rename');
    if(info.archive||info.problem||info.action==='analyze'||!info.kind)link('analyze','解压分析','scan');
    if(!assistant)button('重新校验','shield',()=>run(signal=>add([file],signal)),'retry');
    if(assistant&&(info.action!=='verify'||info.problem))link('verify','比对 SHA-256','shield');
    if(assistant&&file.size)link('make','制作伪装包','box');
    if(assistant&&!info.suggest)link('rename','更改后缀名','rename');
    if(info.archive&&el.digest.hidden&&!assistant)
      button(info.cover?'计算外层 SHA-256':'计算文件 SHA-256','file',()=>run(whole),'whole');
  }
  reference.oninput=()=>{
    if(!info.archive&&!info.problem)state('已计算摘要，输入可信的 SHA-256 即可比对。');
    if(!reference.value.trim()){el.match.textContent='';return;}
    try{
      const ok=matchDigest(reference.value,el.hash.textContent);
      el.match.dataset.state=ok?'pass':'fail';
      el.match.textContent=ok?'SHA-256 一致。':'SHA-256 不一致，请检查文件和参考值。';
      if(!info.archive&&!info.problem)state(ok?'文件与参考值一致。':'文件与参考值不符。',ok?'pass':'fail');
    }catch(e){el.match.textContent=e.message;el.match.dataset.state='skip';}
  };
  function digest(value,inner){
    el.digest.hidden=false;el.whole.hidden=!info.cover;
    el.whole.textContent=inner?'计算外层文件 SHA-256':'查看内层 SHA-256';
    el.scope.textContent=(inner?'内层压缩包':info.cover?'外层文件':'文件')+' SHA-256';
    el.hash.textContent=value;reference.value=el.match.textContent='';
    if(inner)el.whole.onclick=()=>run(signal=>whole(signal,value));
  }
  function tick(p){
    const fraction=p.fraction??(p.total?p.bytes/p.total:p.count?p.files/p.count:undefined);
    progress(p.count?'校验包内文件 · '+p.files+' / '+p.count:'正在计算 SHA-256…',fraction);
  }
  async function whole(signal,inner){
    tick({});
    const hash=await fingerprint(file,{native,signal,progress:tick});
    signal.throwIfAborted();
    digest(hash,false);
    if(inner)el.whole.onclick=()=>digest(inner,true);
    else el.whole.hidden=true;
    status('已计算文件 SHA-256，可粘贴参考值比对。');
  }
  async function checkContent(signal){
    const key=password.value;password.value='';el.digest.hidden=true;
    state('正在校验压缩内容…');el.unlock.hidden=true;
    try{
      const r=await verifyArchive(file,{archive:info.archive,native,signal,progress:tick,password:key,quick:assistant});
      signal.throwIfAborted();
      state('校验通过 · '+r.count+' 个文件 · 解压后 '+bytes(r.bytes),'pass');
      digest(r.sha256,info.cover);
    }catch(e){
      if(signal.aborted){state('已取消，未完成校验。','skip');throw e;}
      const locked=e.code==='PASSWORD'||/密码|加密/.test(e.message);
      el.unlock.hidden=!locked;
      const skip=locked||['LIMIT','UNSUPPORTED','BROWSER','ZIP64'].includes(e.code)||/不支持|超出|超过/.test(e.message);
      state((skip?'未完整校验 · ':'校验失败 · ')+e.message.replace(/^PASSWORD:/,''),skip?'skip':'fail');
    }finally{suggest();}
  }
  el.unlock.querySelector('button').onclick=()=>run(checkContent);
  password.onkeydown=e=>{if(e.key==='Enter')run(checkContent);};
  async function add(inputs,signal){
    if(inputs.length!==1||inputs[0].path?.includes('/')||inputs[0].webkitRelativePath?.includes('/'))
      throw Error('请一次拖入一个文件，批量导入请使用解压分析或制作伪装包。');
    const next=inputs[0].file||inputs[0];
    progress('正在识别文件结构…');
    const report=await diagnose(next,signal);
    if(assistant&&canAnimate()&&!report.archive&&!report.problem&&next.size<=64*1024*1024&&['GIF','PNG','WebP'].includes(report.kind)){
      try{
        const data=new Uint8Array(await next.arrayBuffer());
        report.motion=report.kind==='GIF'?gifDelays(data).length>1:frameWarning(report.kind.toLowerCase(),data);
      }catch{ /* Keep the normal image action if the frame structure is uncertain. */ }
      signal.throwIfAborted();
    }
    report.video=assistant&&!report.archive&&!report.problem&&report.kind==='MP4'&&report.ext!=='m4a';
    clear();file=next;info=report;
    empty.hidden=true;body.hidden=false;root.scrollTop=0;
    el.name.textContent=file.name;el.name.title=file.name;el.size.textContent=bytes(file.size);
    el.format.textContent=info.format;el.suffix.textContent=info.suffixText;
    el.suffix.dataset.state=info.suggest?'skip':'';
    state(info.video?'识别到 MP4。可选取一段视频，转成循环播放的无声 GIF。':info.motion?'识别到动图。转成 MP4 可以保留动作和播放节奏。':info.integrity,info.problem?'skip':'');
    const a=info.archive;
    if(a&&!a.uncertain&&!a.adjusted&&(!assistant||file.size<=32*1024**2))return checkContent(signal);
    if(a?.adjusted||a?.uncertain)state('需先在解压分析中还原压缩包，再检查内容。','skip');
    else if(a)state('已识别压缩包，超过 32 MiB。点击「完整性校验」试读全部内容。');
    suggest();
    if(!assistant&&!a){
      await whole(signal);
      if(!info.problem)state('已计算摘要，输入可信的 SHA-256 即可比对。');
    }
  }
  return {id,panel,title,icon:assistant?'search':'shield',single:true,importItems:add,
    hint:assistant?'单文件识别 · 原文件保持不变':'只读校验 · 不写出解压副本',
    current:()=>file,leave:()=>{password.value='';},renamed(old){if(file===old)clear();}};
}
