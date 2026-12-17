import { $, icon, node } from './explorer.js';
import { makeModule } from './make.js';
import { renameModule } from './rename.js';

// The shell owns navigation, admission of new inputs, output selection and the task lock.
// A module keeps its own state and DOM, including when its panel is hidden.
export function mountModules(context,analysis){
  const tools=new Map(),nav=$('modules'),outputHome=$('output').parentElement;
  let selected;
  function switchTo(id){
    const next=tools.get(id);
    if(!next||selected===next)return;
    selected?.leave?.();
    selected=next;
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
    next.enter?.();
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
  function send(id,file){
    if(!file||context.busy())return;
    switchTo(id);
    const files=Array.isArray(file)?file:[file];
    return context.run(signal=>selected.importItems(files.map(f=>({file:f,path:f.name})),signal));
  }
  async function renamed(oldFile,newFile){
    for(const m of tools.values())await m.renamed?.(oldFile,newFile);
  }
  const api={...context,send,renamed,refresh};
  function register(m){
    if(tools.has(m.id)||!$(m.panel)||typeof m.importItems!=='function')throw Error('模块配置错误 '+m.id);
    const button=node('button',m.title);
    button.id='module-'+m.id;
    button.setAttribute('aria-controls',m.panel);
    button.prepend(icon(m.icon));
    button.onclick=()=>{if(!context.busy())switchTo(m.id);};
    m.button=button;$(m.panel).hidden=true;
    nav.append(button);tools.set(m.id,m);
    if(selected)refresh();
  }
  register(makeModule(api));
  register(analysis);
  register(renameModule(api));
  $('sendTo').onchange=()=>{
    const id=$('sendTo').value;
    $('sendTo').value='';
    send(id,selected.current?.());
  };
  switchTo(analysis.id);
  return {refresh,register,active:()=>selected,add:(files,signal)=>selected.importItems(files,signal)};
}
