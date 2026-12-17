import { $, node, icon, decimalBytes } from './explorer.js';
import { desktop, writeTool, canWrite, choose, reveal } from './platform.js';
import { suffix, partName, chunkBytes, suggestChunk, splitPlan, joinPlan, browserParts } from '../core/parts.js';
import { reportOp } from './organize.js';
import { saveSet } from '../restore/queue.js';

export function partsModule({run,status,progress,refresh}){
  let join=false,source,files=[],plan,customSize=false;
  function note(text,bad=false,saved=false){
    $('ptOpen').hidden=!saved||!desktop;
    reportOp('ptResult',text,bad);
    if(text)status(text,bad);
  }
  function render(){
    const has=join?!!files.length:!!source;
    $('ptSplit').setAttribute('aria-pressed',!join);
    $('ptJoin').setAttribute('aria-pressed',join);
    $('ptOptions').hidden=join;
    $('ptEmpty').hidden=has;
    $('ptWork').hidden=$('ptClear').hidden=!has;
    $('ptHeader').textContent=join?'合并分片':'文件分割';
    $('ptCount').textContent=join&&has?'已添加 '+files.length+' 项':'';
    $('ptTitle').textContent=join?'拖入整个分片文件夹':'拖入一个大文件';
    $('ptText').textContent=join?'也可以一起选择所有分片和 .packlens.json 清单。':'按指定大小分成多份，原文件保持不变。';
    $('ptFolder').classList.toggle('primary',join);$('ptBrowse').classList.toggle('primary',!join);
    $('ptApply').textContent=join?'校验并合并':'开始分割';
    $('ptApply').disabled=true;
    const hint=$('ptHint');
    hint.textContent=join?'按编号自动排序，逐片校验并核对完整文件。分卷压缩包请用「解压分析」。':
      '会生成一个新文件夹。请连同校验清单一起发送，合并时拖入整个文件夹即可。1 MB = 1000 KB。';
    if(!canWrite)hint.textContent='请使用 Windows 版，或允许选择输出目录的 Edge、Chrome 浏览器。';
    hint.classList.toggle('problem',!canWrite);
    const box=$('ptList'),bar=$('ptBar');
    box.replaceChildren();bar.replaceChildren();
    if(!has)return;
    let error='';
    if(!join){
      try{plan=splitPlan(source,chunkBytes($('ptValue').valueAsNumber,$('ptUnit').value));}
      catch(e){plan=null;error=e.message;}
    }
    $('ptFile').textContent=join?plan?.name||'等待完整分片':source.name;
    $('ptMeta').textContent=join?plan?'合并后 '+decimalBytes(plan.size):'支持本工具生成的分片':decimalBytes(source.size);
    bar.hidden=!plan;
    $('ptSummary').textContent=plan?(join?'已按编号排序，共 ':'将生成 ')+plan.count+' 个分片'+(join?'':'和 1 份校验清单'):error||'请检查清单和分片。';
    function item(name,detail,remove){
      const row=node('div',undefined,'ptLine');
      row.append(node('span',name),node('small',detail));
      if(remove){
        const b=node('button',undefined,'icon');b.append(icon('close'));b.title='从清单移除 '+name;
        b.setAttribute('aria-label',b.title);b.onclick=remove;row.append(b);
      }
      box.append(row);
    }
    if(!plan){
      if(join)for(const f of files)item(f.name,decimalBytes(f.size),()=>run(()=>setFiles(files.filter(x=>x!==f))));
      else{hint.textContent=error;hint.classList.add('problem');}
      return;
    }
    if(!desktop&&plan.size>256*1024*1024){
      hint.textContent='大小超过 256 MiB，请在 Windows 版中操作。';hint.classList.add('problem');return;
    }
    for(let i=0;i<plan.count;i++){
      const size=Math.min(plan.chunk,plan.size-plan.chunk*i);
      item(partName(plan.name,i),decimalBytes(size));
      if(i<40){const segment=node('span');segment.style.flexGrow=plan.count>40?1:size/plan.chunk;bar.append(segment);}
    }
    item(plan.name+suffix,'校验清单');
    $('ptApply').disabled=!canWrite;
  }
  async function setFiles(list){
    files=list;plan=null;note('');
    if(files.length){
      try{plan=await joinPlan(files);}
      catch(e){note(e.message,true);}
    }
    render();
  }
  async function switchMode(value){
    join=value;
    if(join)await setFiles(files);
    else{note('');render();}
    refresh();
  }
  async function add(inputs,signal){
    const loaded=inputs.map(r=>r.file||r);
    const looksLikeParts=loaded.some(f=>f.name.endsWith(suffix)||(loaded.length>1&&/\.\d{3}$/.test(f.name)));
    if(!join&&!looksLikeParts&&loaded.length!==1){
      note('每次分割一个文件。合并时请选择所有分片和校验清单。',true);return;
    }
    signal.throwIfAborted();
    if(join||looksLikeParts){
      const both=join&&!plan&&files.length?[...files,...loaded]:loaded;
      if(both.length>1000)throw Error('一次最多选择 999 个分片和一份清单。');
      join=true;await setFiles(both);
    }else{
      source=loaded[0];note('');
      if(!customSize&&source.size>1000){
        const current=$('ptValue').valueAsNumber*({KB:1000,MB:1000000,GB:1000000000})[$('ptUnit').value];
        if(current>=source.size||current<1000||Math.ceil(source.size/current)>999){
          const {unit,value}=suggestChunk(source.size);
          $('ptUnit').value=unit;$('ptValue').value=value;
        }
      }
      render();
    }
    if(plan)status(join?'分片已齐全，点击「校验并合并」。':'已计算分片大小，确认后点击「开始分割」。');
  }
  $('ptJoin').onclick=()=>run(()=>switchMode(true));
  $('ptSplit').onclick=()=>run(()=>switchMode(false));
  $('ptClear').onclick=()=>{if(join)files=[];else source=null;plan=null;note('');render();refresh();};
  $('ptOptions').oninput=()=>{customSize=true;note('');render();};
  for(const b of $('ptPresets').children)b.onclick=()=>{
    customSize=true;
    const [n,u]=b.textContent.split(' ');$('ptUnit').value=u;$('ptValue').value=n;note('');render();
  };
  $('ptOpen').onclick=()=>reveal().catch(e=>note(e.message,true));
  $('ptApply').onclick=()=>run(async signal=>{
    if(!plan)return;
    note('');
    try{
      const tick=t=>progress(join?'正在校验并合并…':'正在分割并计算校验值…',t);
      tick(0);
      let name;
      if(desktop){
        const chosen=join?plan.parts:[source];
        const result=await writeTool(join?'joinFile':'splitFile',chosen.map(file=>({file})),
          {name:plan.name,size:plan.chunk,names:plan.hashes,data:plan.sha256},signal,n=>tick(n/1000));
        name=result.name;
      }else{
        const dir=await choose();
        const archive=await browserParts(plan,join?null:source,signal,tick);
        signal.throwIfAborted();
        name=await saveSet(dir,{archive},signal);
      }
      note(join?'校验通过，已合并为 '+name:'已保存 '+plan.count+' 个分片和校验清单 · '+name,false,true);
    }catch(e){note(e.name==='AbortError'?'已取消。':e.message,true);}
  });
  render();
  return {id:'parts',title:'分割与合并',panel:'partsPane',icon:'parts',output:'ptOutput',
    hint:'可直接拖入分片文件夹合并',importItems:add,current:()=>join?null:source,
    renamed(old){
      if(source!==old&&!files.includes(old))return;
      if(source===old)source=null;
      if(files.includes(old)){files=[];plan=null;}
      note('');render();
    }};
}
