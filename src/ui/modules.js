import { $, icon, node } from './explorer.js';
import { reviewModule } from './checks.js';
import { makeModule } from './make.js';
import { compressModule } from './compress.js';
import { convertModule } from './convert.js';
import { batchModule, duplicatesModule } from './organize.js';
import { partsModule } from './parts.js';
import { renameModule } from './rename.js';

// The shell owns navigation, admission of new inputs, output selection and the task lock.
// A module keeps its own state and DOM, including when its panel is hidden.
export function mountModules(context,analysis){
  const tools=new Map(),nav=$('modules'),outputHome=$('output').parentElement;
  const groups=new Map(),narrow=matchMedia('(min-width:681px) and (max-width:1130px)');
  let selected,compact=false,expanded=false;
  try{compact=localStorage.getItem('packlens-compact')==='1';}catch{}
  function layout(){
    const small=narrow.matches?!expanded:compact;
    $('rail').classList.toggle('compact',small);
    $('rail').classList.toggle('overlay',expanded&&narrow.matches);
    $('collapse').setAttribute('aria-expanded',!small);
    $('collapse').title=small?'展开侧边栏':'收起侧边栏';
    $('collapse').querySelector('span').textContent=$('collapse').title;
  }
  $('collapse').onclick=()=>{
    if(narrow.matches){expanded=!expanded;layout();return;}
    compact=!compact;layout();
    try{localStorage.setItem('packlens-compact',compact?'1':'0');}catch{}
  };
  function closeOverlay(){
    if(expanded){expanded=false;layout();}
  }
  narrow.addEventListener('change',()=>{expanded=false;layout();});layout();
  document.addEventListener('pointerdown',e=>{if(!$('rail').contains(e.target))closeOverlay();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeOverlay();});
  nav.addEventListener('click',closeOverlay);
  function switchTo(id){
    const next=tools.get(id);
    if(!next||selected===next)return;
    selected?.leave?.();
    selected=next;
    $('pageTitle').replaceChildren(icon(next.icon),next.title);
    for(const m of tools.values()){
      $(m.panel).hidden=m!==next;
      m.button.setAttribute('aria-pressed',m===next);
    }
    $('scanMode').hidden=!next.scan;
    $('folder').hidden=next.single===true;
    $('picker').multiple=!next.single;
    $('inputHint').textContent=next.hint||'';
    $('inputHint').hidden=!next.hint;
    $('drop').textContent='松开以导入「'+next.title+'」';
    (next.output?$(next.output):outputHome).append($('output'));
    next.enter?.();context.targetInfo();
    refresh();
    context.status(next.title+' · 就绪');
    next.button.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function refresh(){
    $('sendTo').hidden=!selected?.current?.();
    if(!$('sendTo').hidden){
      const select=$('sendTo');
      const first=node('option','发送当前文件到…');first.disabled=true;first.value='';
      select.replaceChildren(first);
      for(const m of tools.values())if(m!==selected){
        const option=node('option',m.title);option.value=m.id;select.append(option);
      }
      select.value='';
    }
  }
  function send(id,file,options={}){
    if(!file||context.busy())return;
    switchTo(id);
    const files=Array.isArray(file)?file:[file];
    return context.run(signal=>selected.importItems(files.map(f=>({file:f,path:f.name})),signal,options));
  }
  async function renamed(oldFile,newFile){
    for(const m of tools.values())await m.renamed?.(oldFile,newFile);
  }
  const api={...context,send,renamed,refresh};
  function register(m,group='其他工具'){
    if(tools.has(m.id)||!$(m.panel)||typeof m.importItems!=='function')throw Error('模块配置错误 '+m.id);
    if(!groups.has(group)){
      const section=node('div',undefined,'toolGroup');
      section.append(node('h2',group));nav.append(section);groups.set(group,section);
    }
    const button=node('button');
    button.title=m.title;button.setAttribute('aria-label',m.title);
    button.append(node('span',m.title));
    button.id='module-'+m.id;
    button.setAttribute('aria-controls',m.panel);
    button.prepend(icon(m.icon));
    button.onclick=()=>{if(!context.busy())switchTo(m.id);};
    m.button=button;$(m.panel).hidden=true;
    groups.get(group).append(button);tools.set(m.id,m);
    if(selected)refresh();
  }
  for(const b of document.querySelectorAll('[data-pick]'))b.onclick=()=>$(b.dataset.pick==='files'?'choose':'folder').click();
  register(reviewModule(api,'assist'),'常用');
  register(compressModule(api),'常用');
  register(convertModule(api),'格式转换');
  register(makeModule(api),'压缩包');
  register(analysis,'压缩包');
  register(batchModule(api),'文件工具');
  register(duplicatesModule(api),'文件工具');
  register(partsModule(api),'文件工具');
  register(reviewModule(api,'verify'),'文件工具');
  register(renameModule(api),'文件工具');
  $('sendTo').onchange=()=>{
    const id=$('sendTo').value;
    $('sendTo').value='';
    send(id,selected.current?.());
  };
  switchTo('assist');
  return {refresh,register,switchTo,active:()=>selected,add:(files,signal)=>selected.importItems(files,signal)};
}
