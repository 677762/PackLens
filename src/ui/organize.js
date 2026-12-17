import { $, node, icon, bytes } from './explorer.js';
import { writeTool, desktop, nativeUnpack } from './platform.js';
import { groupCopies, recyclePlan, planNames } from '../core/organize.js';
import { fingerprint } from '../core/verify.js';

export function reportOp(id,text,problem=false){
  const box=$(id);
  box.hidden=!text;box.classList.toggle('problem',problem);
  box.querySelector('strong').textContent=text;
}
function confirmOp(title,warning,lines,action,fn){
  const dlg=$('opConfirm');
  $('opTitle').textContent=title;$('opWarning').textContent=warning;
  $('opItems').replaceChildren(...lines.map(line=>node('li',line)));
  $('opOK').textContent=action;
  $('opOK').onclick=()=>{dlg.close();fn();};
  $('opCancel').onclick=()=>dlg.close();
  dlg.onclose=()=>{if(dlg.open)return;$('opItems').replaceChildren();$('opOK').onclick=null;};
  dlg.showModal();
}
async function catalog(rows,inputs,signal){
  if(rows.length+inputs.length>1000)throw Error('一次最多添加 1,000 个文件，请分批操作。');
  const next=inputs.map(i=>({file:i.file||i,path:i.path||i.webkitRelativePath||i.name}));
  const info=desktop?await writeTool('organizeInfo',next,{inPlace:true},signal):null;
  signal.throwIfAborted();
  const seen=new Set(rows.map(r=>r.key));
  for(const [i,r] of next.entries()){
    r.path=info?.paths[i]||r.path;
    r.key=info?.keys[i]||r.file;
    r.dir=r.path.replace(/[^\\/]*$/,'');
  }
  return next.filter(r=>{
    if(seen.has(r.key))return false;
    seen.add(r.key);return true;
  });
}
function message(id,status,text,bad=false){
  reportOp(id,text,bad);status(text,bad);
}
function feedback(id,status,e){
  if(e.name==='AbortError')message(id,status,'已取消。');
  else message(id,status,e.message,true);
}
export function batchModule({run,progress,status,renamed,refresh}){
  let rows=[],plan,kind='number',undo=[],last=null;
  const rule=()=>({kind,base:$('bnBase').value,start:$('bnStart').valueAsNumber,width:Number($('bnWidth').value),
    prefix:$('bnPrefix').value,suffix:$('bnSuffix').value,find:$('bnFind').value,to:$('bnTo').value,ext:$('bnExt').value});
  function render(){
    reportOp('bnResult','');
    const settings=rule(),locked=!!last;
    plan=last||planNames(rows,settings);
    const {count,list,issue}=plan;
    $('bnEmpty').hidden=!!rows.length;
    $('bnWork').hidden=$('bnClear').hidden=!rows.length;
    $('bnClear').textContent=locked?'完成':'清空';
    $('bnCount').textContent=rows.length?rows.length+' 个文件':'';
    $('bnSort').hidden=locked;
    $('bnUndo').hidden=!undo.length;
    $('bnRules').inert=$('bnModes').inert=locked;
    $('bnApply').disabled=locked||!desktop||!!issue||!count;
    $('bnApply').textContent=locked?'已完成改名':count?'改名 '+count+' 个文件':'批量改名';
    const sample=planNames([{file:{name:'照片.jpg'},dir:''}],settings).list[0];
    $('bnExample').textContent=locked?'点「完成」或直接添加下一批文件。':
      kind==='ext'?'只更改最后一段后缀，文件格式不变。':kind==='replace'?'只替换文件名里的文字，保留后缀。':
      '示例　照片.jpg  →  '+(sample.issue?'…':sample.name);
    $('bnHint').textContent=!desktop?'网页版可预览，原地改名和撤销请使用 Windows 版。':issue||
      (rows.length&&!count?'没有需要更改的名称。':'在原目录改名，遇到重名会停止。本次打开期间可撤销最近一批改名。');
    $('bnHint').classList.toggle('problem',!!issue);
    const box=$('bnList'),scroll=box.scrollTop;
    box.replaceChildren(...rows.map((r,i)=>{
      const line=node('div',undefined,'bnLine'),item=list[i],before=node('div'),next=node('b',item.issue||item.name);
      before.append(node('b',r.file.name),node('small',r.dir||bytes(r.file.size)));
      before.title=r.path;
      if(item.issue)next.className='failure';
      else if(item.changed)next.className='changed';
      const remove=node('button',undefined,'icon');
      remove.title='从清单移除 '+r.file.name;remove.setAttribute('aria-label',remove.title);
      remove.append(icon('close'));remove.disabled=locked;
      remove.onclick=()=>{rows.splice(i,1);render();refresh();};
      line.append(before,icon('next'),next,remove);
      return line;
    }));
    box.scrollTop=scroll;
  }
  for(const button of $('bnModes').children)button.onclick=()=>{
    kind=button.value;
    for(const b of $('bnModes').children)b.setAttribute('aria-pressed',b===button);
    for(const panel of $('bnRules').children)panel.hidden=panel.dataset.kind!==kind;
    render();
  };
  $('bnRules').oninput=render;
  $('bnSort').onclick=()=>{rows.sort((a,b)=>a.file.name.localeCompare(b.file.name,'zh-Hans',{numeric:true}));render();};
  $('bnClear').onclick=()=>{rows=[];last=null;render();refresh();};
  async function add(inputs,signal){
    try{
      const extra=await catalog(last?[]:rows,inputs,signal);
      if(last){last=null;rows=[];}
      rows.push(...extra);render();
      status('已加入 '+extra.length+' 个文件，重复导入的文件会跳过。');
    }catch(e){feedback('bnResult',status,e);}
  }
  $('bnApply').onclick=()=>{
    const lines=rows.flatMap((r,i)=>plan.list[i].changed?[r.path+' → '+plan.list[i].name]:[]);
    confirmOp('确认改名 '+plan.count+' 个文件','在原位置改名。'+(undo.length?'本次成功后将替换上次撤销记录。':'可在本窗口撤销最近一批改名。'),
      lines,'确认改名',()=>run(async signal=>{
        try{
          const result=await writeTool('batchNames',rows,{inPlace:true,members:rows.map(r=>r.key),names:plan.list.map(p=>p.name)},signal,
            n=>progress('正在批量改名…',n/1000));
          last=plan;
          undo=rows.flatMap((r,i)=>plan.list[i].changed?[r.dir+plan.list[i].name+' → '+r.file.name]:[]);
          for(const [i,r] of rows.entries())if(plan.list[i].changed)await renamed(r.file);
          render();message('bnResult',status,'已改名 '+result.count+' 个文件。');
        }catch(e){feedback('bnResult',status,e);}
      }));
  };
  $('bnUndo').onclick=()=>confirmOp('撤销上次改名','恢复原来的文件名。若原位置已被占用，操作将停止。',undo,'恢复原名',()=>run(async signal=>{
    try{
      const result=await writeTool('undoBatch',[],{inPlace:true},signal,n=>progress('正在恢复原名…',n/1000));
      undo=[];rows=[];last=null;render();message('bnResult',status,'已恢复 '+result.count+' 个原文件名。');
    }catch(e){feedback('bnResult',status,e);}
  }));
  render();
  return {id:'batch',panel:'batchPane',title:'批量重命名',icon:'batch',importItems:add,hint:'预览后确认，支持撤销最近一批',
    renamed(old){if(!last&&rows.some(r=>r.file===old)){rows=rows.filter(r=>r.file!==old);render();}}};
}

export function duplicatesModule({run,progress,renamed,status}){
  let rows=[],groups=[],selected=new Set();
  const hint=desktop?'勾选要清理的副本。确认后移到 Windows 回收站，清空回收站后才会释放空间。':'网页版可以查重。移入回收站请用 Windows 版。';
  $('duHint').textContent=hint;
  function choices(){
    $('duPick').disabled=!groups.length;
    $('duReset').disabled=!selected.size;
    $('duApply').disabled=!desktop||!selected.size;
    const total=[...selected].reduce((n,r)=>n+r.file.size,0);
    $('duSize').textContent=bytes(total);
    $('duSelected').textContent=selected.size?'已勾选 '+selected.size+' 份副本':'未选择文件';
    for(const {group} of groups){
      const remaining=group.filter(r=>!selected.has(r)).length;
      for(const r of group){
        const checked=selected.has(r);
        r.box.checked=checked;r.box.disabled=!checked&&remaining===1;
        r.badge.textContent=checked?'待清理':'保留';
        r.line.classList.toggle('picked',checked);
      }
    }
  }
  function render(){
    const box=$('duList');
    $('duEmpty').hidden=!!rows.length;
    box.hidden=$('duClear').hidden=!rows.length;
    $('duCount').textContent=rows.length?'已扫描 '+rows.length+' 个 · '+groups.length+' 组重复':'';
    box.replaceChildren();
    if(rows.length&&!groups.length){
      const empty=node('div',undefined,'noCopies');
      empty.append(icon('shield'),node('h2',rows.length===1?'再添加文件进行比较':'未发现重复文件'),node('p','可以继续拖入其他文件夹，一起比对。'));
      box.append(empty);
    }
    groups.forEach(({group},i)=>{
      const block=node('section',undefined,'duGroup');
      const head=node('div',undefined,'row');
      head.append(node('b','第 '+(i+1)+' 组 · '+group.length+' 份相同内容'),node('small','每份 '+bytes(group[0].file.size)));
      block.append(head);
      for(const r of group){
        r.line=node('label');r.box=node('input');r.box.type='checkbox';
        r.box.onchange=()=>{if(r.box.checked)selected.add(r);else selected.delete(r);choices();};
        r.badge=node('span');
        const title=node('div');title.append(node('b',r.file.name),node('small',r.dir||'单独添加的文件'));
        r.line.append(r.box,title,r.badge);block.append(r.line);
      }
      box.append(block);
    });
    choices();
  }
  function clear(){rows=[];selected.clear();groups=[];reportOp('duResult','');render();}
  async function add(inputs,signal){
    try{
      progress('正在核对文件…');
      const extra=await catalog(rows,inputs,signal);
      const all=[...rows,...extra];
      const found=await groupCopies(all,async(file,i,n)=>{
        progress('正在比对内容 · '+(i+1)+' / '+n,i/n);
        return fingerprint(file,{signal,native:desktop?nativeUnpack:null,progress:p=>progress('正在比对内容 · '+(i+1)+' / '+n,(i+(p.bytes||0)/Math.max(file.size,1))/n)});
      },signal);
      signal.throwIfAborted();
      rows=all;groups=found;selected.clear();reportOp('duResult','');render();
      status('扫描完成，找到 '+groups.length+' 组重复文件。'+(extra.length<inputs.length?'已跳过重复导入。':''));
    }catch(e){feedback('duResult',status,e);}
  }
  $('duClear').onclick=clear;
  $('duReset').onclick=()=>{selected.clear();choices();};
  $('duPick').onclick=()=>{selected=new Set(groups.flatMap(g=>g.group.slice(1)));choices();};
  $('duApply').onclick=()=>{
    const {items,names,links,size}=recyclePlan(groups,selected);
    confirmOp('将 '+selected.size+' 个副本移入回收站？','合计 '+bytes(size)+'。请核对下列位置。每组会保留至少一份，之后可从系统回收站还原。',
      [...selected].map(r=>r.path),'移入回收站',()=>run(async signal=>{
        try{
          progress('正在复核文件内容…');
          const {done,problem}=await writeTool('recycleCopies',items,{inPlace:true,members:items.map(r=>r.key),names,links},signal,
            n=>progress('正在移入回收站…',n/1000));
          const removed=new Set(done.map(i=>items[i]));
          rows=rows.filter(r=>!removed.has(r));
          groups=groups.map(g=>({...g,group:g.group.filter(r=>!removed.has(r))})).filter(g=>g.group.length>1);
          selected.clear();render();
          for(const r of removed)await renamed(r.file);
          message('duResult',status,'已移入回收站 '+done.length+' 个文件。'+(problem||'可从 Windows 回收站还原。'),!!problem);
        }catch(e){feedback('duResult',status,e);}
      }));
  };
  render();
  return {id:'duplicates',panel:'duplicatesPane',title:'重复文件清理',icon:'duplicates',importItems:add,hint:'按文件内容比对，可添加多个文件夹',
    renamed(old){if(rows.some(r=>r.file===old))clear();}};
}
