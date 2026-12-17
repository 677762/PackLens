import { mountModules } from './modules.js';
import { directControls, phaseNames } from './direct.js';
import { openSession } from '../engine/client.js';
import { planSelection, extractSelection, zipSink } from '../export/batch.js';
import { readableName, limits } from '../core/policy.js';
import { check } from '../core/bytes.js';
import { preview } from '../viewers/preview.js';
import { gameHeader, nestedFile } from '../restore/scan.js';
import { runQueue, archiveBytes, report } from '../restore/queue.js';
import { groupInputs } from '../volumes/groups.js';
import { $, node, icon, bytes, category, eligible, Explorer } from './explorer.js';
import { desktop, saveAsset, canWrite, choose, outputLabel, reveal, connect, scan, dropped, restoreWriter, extractionFolder } from './platform.js';

let visit=0,modules;
let jobs=[],active=null,control,previewControl,url,saved,deep=false,focusError=null;
const states={ready:'已识别',writing:'写入中',queued:'排队中',saved:'已保存',requested:'已请求下载',
  failed:'写入失败',cancelled:'已取消',unavailable:'待检查'};
const explorer=new Explorer(selection,select,activate);
for(const e of document.querySelectorAll('[data-icon]'))e.prepend(icon(e.dataset.icon));
function status(text='就绪',bad=false){
  $('status').textContent=text;$('status').title=text;
  $('status').classList.toggle('problem',bad);
}
function progress(text,fraction){
  status(text);
  $('meter').hidden=false;
  if(fraction==null)$('meter').removeAttribute('value');
  else $('meter').value=Math.min(1,Math.max(0,fraction));
}
function errorText(e){
  return e.name==='AbortError'?'任务已取消。已完成的文件仍保留。':
    e.name==='NotAllowedError'?'未获得目录写入权限，请重新选择输出目录。':
    e.message||'操作未完成，请检查文件与磁盘空间。';
}
async function run(action){
  if(control)return;
  control=new AbortController();
  previewControl?.abort();explorer.cancel();
  document.body.classList.add('busy');
  for(const id of ['choose','folder','quick','deep','browse','example','target','all','retry','report','unpack','disks'])$(id).disabled=true;
  for(const id of ['workspace','importBar','modules'])$(id).inert=true;
  $('cancel').hidden=false;$('cancel').disabled=false;
  focusError=null;
  try {await action(control.signal);}
  catch(e){
    status(errorText(e),e.name!=='AbortError');
    if(e.code==='PASSWORD' && focusError){ask(focusError,e.message);active=focusError;}
  }finally{
    control=null;
    document.body.classList.remove('busy');
    $('meter').hidden=$('cancel').hidden=true;
    for(const id of ['choose','folder','quick','deep','browse','example','target','all','retry','report','unpack','disks'])$(id).disabled=false;
    for(const id of ['workspace','importBar','modules'])$(id).inert=false;
    if(focusError?.ask)display(focusError);
    selection();renderJobs();targetInfo();modules?.refresh();
  }
}
function blank(text='选择资源以预览'){
  if(url)URL.revokeObjectURL(url);
  saved=url=null;
  const panel=$('display');
  panel.className='';
  panel.replaceChildren(icon('image'),node('span',text));
  $('detail').hidden=true;$('verified').textContent='';
}
function targetInfo(){
  $('output').hidden=$('folderSave').hidden=!canWrite;
  const label=outputLabel()||modules?.active()?.suggestedFolder?.()||'选择输出目录';
  $('destination').textContent=label;
  $('target').title=label;
  $('reveal').hidden=!desktop||!outputLabel();
}
function reset(){
  previewControl?.abort();explorer.cancel();
  jobs=[];active=null;$('pass').value='';
  $('welcome').hidden=$('formats').hidden=false;
  $('commands').hidden=$('metadata').hidden=$('notice').hidden=$('rescan').hidden=true;
  $('title').textContent='资源管理';$('title').title='';
  $('facts').replaceChildren();$('logs').replaceChildren();
  for(const id of ['issue','itemName','itemMeta','proof'])$(id).textContent='';
  blank();explorer.attach(null);renderJobs();status();targetInfo();modules?.refresh();
}
function taskLabel(t){
  if(t.direct)return [phaseNames[t.direct.state],t.state?states[t.state]:''].filter(Boolean).join(' · ');
  if(t.ask)return (t.state?states[t.state]+' · ':'')+'待解锁';
  if(t.state)return states[t.state];
  if(!t.archive)return t.hint?'仅识别':'未识别';
  return t.archive.uncertain?'边界未确认':t.session?t.session.entries.length+' 项':'结构已检查';
}
function jobDescription(t){
  return [(t.archive?.format||t.hint),taskLabel(t),t.chosen.size?'已选 '+t.chosen.size:''].filter(Boolean).join(' · ');
}
function renderJobs(){
  const list=$('jobs'),top=list.scrollTop;
  list.replaceChildren();$('jobCount').textContent=jobs.length;
  $('commands').hidden=$('reset').hidden=!jobs.length;
  if(!jobs.length){
    const empty=node('div',undefined,'noJobs');
    empty.append(icon('inbox'),node('p','尚未导入文件'));list.append(empty);return;
  }
  const frag=document.createDocumentFragment();
  for(const t of jobs){
    const b=node('button',undefined,'task'+(!t.archive||t.error||t.direct?.error?' warn':''));
    b.title=t.path;b.setAttribute('aria-pressed',t===active);
    const label=node('span',t.label);
    label.append(node('small',jobDescription(t)));
    b.append(icon(t.group.kind==='single'?'box':'list'),label);b.onclick=()=>activate(t);frag.append(b);
  }
  list.append(frag);list.scrollTop=top;
}
function selection(){
  let count=0,size=0;
  for(const p of jobs)for(const id of p.chosen){count++;size+=p.session.entries[id].size;}
  if(!control&&active){
    const caption=$('jobs').children[jobs.indexOf(active)]?.querySelector('small');
    if(caption)caption.textContent=jobDescription(active);
  }
  $('bulk').hidden=!active?.session&&!count;
  $('every').hidden=jobs.filter(t=>t.archive).length<2;
  $('chosen').textContent='已选 '+count+' 项 · '+bytes(size);
  $('folderSave').disabled=$('extract').disabled=$('clear').disabled=!count;
  const ready=jobs.filter(t=>t.archive && !t.archive.uncertain && !t.archive.nested);
  $('unpack').disabled=$('all').disabled=!ready.length||!!control;
  $('restorable').textContent=ready.length+' 个可批量还原';
  $('retry').hidden=!jobs.some(t=>t.state==='failed'||t.state==='cancelled');
  explorer.sync();
}
function facts(t){
  const a=t.archive;
  const values=[
    ['真实格式',a?.format||t.hint||'未知'],
    ['输入大小',bytes(t.group.files.reduce((n,f)=>n+f.size,0))],
    ['处理能力',!a?t.hint?'仅识别':'无法确认':t.ask?'需要密码':t.session?.entries.some(e=>eligible(t,e))?'可提取':t.session?'可解析':'已识别']
  ];
  if(t.group.kind!=='single')values.push(['分卷',t.group.files.length+' 卷']);
  if(a){
    if(desktop&&!a.uncertain&&!a.nested)values.push(['直接解包','可预检']);
    if(a.nested)values.push(['嵌套关系','已包含在外层包，单独还原']);
    if(a.carrier)values.push(['前置数据',a.carrier]);
    values.push(['起始偏移',a.start.toLocaleString()+' B'],['结束位置（不含）',a.uncertain?'未验证':a.end.toLocaleString()+' B'],
      ['还原大小',bytes(archiveBytes(a))],['完整性',a.uncertain?'仅确认起始头':'结构通过'],['输出',t.output||a.name]);
  }
  if(t.direct?.output)values.push(['解包目录',t.direct.output],['已解包',bytes(t.direct.bytes)]);
  $('facts').replaceChildren(...values.flatMap(([k,v])=>[node('dt',k),node('dd',v)]));
  $('proof').textContent=a?.proof||'未找到可验证的完整压缩包。';
  $('restore').hidden=!a;
  $('restore').lastChild.textContent=a?.volumes?'保存全套分卷':a?.uncertain?'另存未验证副本':'还原整个压缩包';
}
function notice(t){
  $('issue').textContent=[t.issue,t.error,t.direct?.error].filter(Boolean).join(' ');
  $('notice').hidden=!$('issue').textContent&&!t.ask;
  $('password').hidden=!t.ask;
}
function display(t){
  previewControl?.abort();active=t;t.selected=null;t.lastVisit=++visit;
  document.querySelector('.inspector').scrollTop=0;
  $('pass').value='';$('welcome').hidden=$('formats').hidden=true;
  $('metadata').hidden=false;$('rescan').hidden=t.group.kind!=='single';
  $('title').textContent=t.label;$('title').title=t.path;
  notice(t);facts(t);blank();explorer.attach(t);renderJobs();modules?.refresh();
}
function ask(t,issue){t.ask=true;t.issue=issue;t.password='';t.chosen.clear();if(t===active){notice(t);facts(t);}}
function autoIndex(t,signal){
  if(t.archive && archiveBytes(t.archive)>=512*1024*1024){
    t.deferred=true;
    return;
  }
  return index(t,signal);
}
async function index(t,signal,password=''){
  if(!t.archive || t.session&&!password)return;
  t.deferred=false;
  t.issue=t.scanIssue||'';t.ask=false;
  try{
    // Keep only a bounded number of open directories. Never drop a selection.
    const open=jobs.filter(p=>p!==t && p.session);
    if(open.length>=20){
      const old=open.filter(p=>p!==active&&!p.chosen.size).sort((a,b)=>(a.lastVisit||0)-(b.lastVisit||0))[0];
      check(old,'LIMIT','已保留 20 个目录，请先导出并清空选择。');
      old.session=null;old.password='';old.selected=null;
    }
    const session=await openSession(t.archive,password,signal);
    signal.throwIfAborted();
    t.password=password;t.session=session;t.deferred=false;t.lastVisit=++visit;
    if(!password && session.entries.some(e=>e.encrypted&&!e.reason))ask(t,'部分条目已加密，请输入已有的解压密码。');
  }catch(e){
    if(signal.aborted){
      if(password)ask(t,'验证已取消，请重新输入已有的解压密码。');
      throw e;
    }
    if(e.code==='PASSWORD')ask(t,e.message);
    else t.issue=e.message+' 仍可保留原始压缩数据。';
  }
}
function activate(t){
  if(control)return;
  if(t.session||!t.archive){display(t);return;}
  return run(async signal=>{
    progress('正在读取 '+t.label);
    await index(t,signal);display(t);status(t.issue||'目录已读取',!!t.issue);
  });
}
async function scanGroup(group,mode,signal,index,total,depth,memory){
  const file=group.files[0],path=readableName(group.path);
  const note='识别 '+(index+1)+' / '+total+' · '+readableName(file.name);
  progress(note,index/total);
  let data;
  try{data=await scan(group,mode,signal,p=>progress(note+' · '+Math.floor(p*100)+'%',(index+p)/total));}
  catch(e){if(signal.aborted)throw e;data={issue:errorText(e)};}
  const hits=data.archives?.length?data.archives:[null];
  return hits.map((archive,i)=>({
    group,file,path,archive,memory,depth,hint:data.hint,chosen:new Set(),password:'',
    label:(depth?'↳ ':'')+readableName(file.name)+(hits.length>1?'  #'+(i+1):''),
    issue:data.issue||'',scanIssue:data.issue||''
  }));
}
async function importItems(files,signal,{memory=false,depth=0,mode=deep}={}){
  check(files.length && files.length<=1000,'LIMIT','请选择 1 到 1,000 个文件。');
  const groups=groupInputs(files),added=[];
  for(const [i,g] of groups.entries()){
    signal.throwIfAborted();
    const found=await scanGroup(g,mode,signal,i,groups.length,depth,memory);
    check(jobs.length+added.length+found.length<=1000,'LIMIT','任务超过 1,000 项，请分批导入。');
    added.push(...found);
  }
  signal.throwIfAborted();jobs.push(...added);
  const first=added.find(t=>t.archive)||added[0];
  display(first);
  await autoIndex(first,signal);display(first);
  const ok=added.filter(t=>t.archive).length;
  status('新增 '+added.length+' 个任务，识别到 '+ok+' 个压缩包'+(ok<added.length?'，其余请查看处理报告。':''),!ok);
}
function add(files,options){if(files.length)return run(s=>importItems(files,s,options));}
async function rescan(targets,signal){
  for(const [i,g] of targets.entries()){
    const old=jobs.find(t=>t.group===g);
    const found=await scanGroup(g,true,signal,i,targets.length,old.depth,old.memory);
    const at=jobs.indexOf(old);
    const keep=jobs.filter(t=>t.group!==g);
    check(keep.length+found.length<=1000,'LIMIT','结果过多，请分批处理。');
    keep.splice(at,0,...found);jobs=keep;
    display(found[0]);await autoIndex(found[0],signal);display(found[0]);
  }
  status('深度扫描完成，请查看各任务的边界与校验说明。');
}

async function select(e){
  if(control)return;
  previewControl?.abort();
  previewControl=new AbortController();
  const p=active,signal=previewControl.signal;
  p.selected=e.id;explorer.sync();
  if(!eligible(p,e)){blank(e.reason||'需要解压密码。');return;}
  if(e.size>limits.item){blank('超过 32 MiB，无法预览。可勾选后批量提取。');return;}
  blank('正在读取并校验…');
  try{
    const [data]=await p.session.extract([e],signal);
    signal.throwIfAborted();
    const meta=preview(e.path,data),panel=$('display');
    panel.replaceChildren();
    const blob=new Blob([data],{type:meta.mime});
    saved={blob,name:meta.name};
    if(meta.mime.startsWith('image/')||meta.mime.startsWith('audio/')){
      const image=meta.mime.startsWith('image/');
      const media=node(image?'img':'audio');
      if(image){
        media.alt=e.path;media.onload=()=>media.classList.toggle('pixel',media.naturalWidth<=96);
        panel.className='media';
      }else{media.controls=true;media.preload='metadata';}
      media.onerror=()=>{
        if(panel.contains(media)){
          panel.textContent='当前浏览器无法解码，可保存为二进制文件。';
          saved.name=meta.name.replace(/\.\w+$/,'.bin');
        }
      };
      url=URL.createObjectURL(blob);media.src=url;panel.append(media);
    }else if(meta.kind==='text'||meta.kind==='json')panel.append(node('pre',meta.text||'空文本'));
    else panel.textContent=gameHeader(data,data.length)?.message||meta.info;
    $('detail').hidden=false;
    $('itemName').textContent=e.path;$('itemMeta').textContent=bytes(e.size)+(meta.kind==='binary'?'':' · '+meta.info);
    $('verified').textContent=p.session.checksum||e.crc!=null?'CRC32 已通过':'已解压';
    $('nested').hidden=meta.kind!=='binary'||!!gameHeader(data,data.length);
  }catch(err){
    if(signal.aborted)return;
    blank(err.message);
    if(err.code==='PASSWORD'){ask(p,err.message);selection();renderJobs();}
  }
}
async function restore(tasks,signal,retry=false){
  if(canWrite)await choose();
  signal.throwIfAborted();
  let last=0;
  const performed=await runQueue(tasks,restoreWriter(),{signal,retry,notify:(t,n,total)=>{
    const now=performance.now();
    if(now-last<70 && t.state==='writing'&&n)return;
    last=now;
    progress('还原 '+t.label+' · '+bytes(n)+' / '+bytes(total)+' · '+Math.floor(n/total*100)+'%',n/total);
    const el=$('jobs').children[jobs.indexOf(t)]?.querySelector('small');
    if(el)el.textContent=taskLabel(t);
  }});
  if(active){facts(active);notice(active);}
  const count=state=>performed.filter(t=>t.state===state).length;
  const failed=count('failed');
  status('已保存 '+count('saved')+' 份'+(count('requested')?'，已请求 '+count('requested')+' 次下载，请核对浏览器记录':'')+
    '，失败 '+failed+'，取消 '+count('cancelled')+'。'+(failed?'详见处理报告。':''),!!failed);
}
async function extract(folder,signal){
  const info=planSelection(jobs);
  const sink=folder?await extractionFolder(info.base,signal):zipSink();
  const out=await extractSelection(info,sink,signal,(n,total,step,path,t)=>{
    focusError=t;progress(step+' '+n+' / '+total+' · '+path,n/total);
  });
  const dest=folder?'保存到 '+out:await saveAsset({name:info.base+'.zip',blob:out},signal);
  status('已提取 '+info.count+' 项，'+dest+'。');
}
function showReport(){
  const logs=$('logs');
  logs.replaceChildren();
  for(const t of jobs){
    const line=node('div'),a=t.archive;
    const title=node('strong',t.path+' · '+taskLabel(t));
    if(t.error || !a)title.className='failure';
    line.append(title,node('small',a?a.format+' · '+bytes(archiveBytes(a))+' · ['+a.start+', '+(a.uncertain?'?':a.end)+') · '+a.proof:'未确认完整容器'));
    if(t.output||t.error||t.issue)line.append(node('small',[t.output,t.error,t.issue].filter(Boolean).join(' · ')));
    if(t.direct){
      const d=t.direct;
      line.append(node('small',[phaseNames[d.state],d.output,d.count?d.count+' 项 · '+bytes(d.bytes):'',d.error].filter(Boolean).join(' · '),d.error?'failure':''));
    }
    logs.append(line);
  }
  $('results').showModal();
}
$('password').onsubmit=e=>{
  e.preventDefault();const pw=$('pass').value;$('pass').value='';
  run(async signal=>{
    active.chosen.clear();active.session=null;progress('正在检查目录…');
    try{await index(active,signal,pw);}
    finally{display(active);}
    status(active.issue||'已读取目录，提取时核对加密内容。',!!active.issue);
  });
};
$('every').onclick=()=>run(async signal=>{
  const packs=jobs.filter(t=>t.archive);
  check(packs.length<=20,'LIMIT','跨包全选最多同时读取 20 个目录。可逐包勾选或批量整包还原。');
  for(const p of packs){
    progress('正在读取 '+p.label);
    await index(p,signal);
  }
  let count=0,size=0;
  for(const p of packs)for(const e of p.session?.entries||[])if(eligible(p,e)){count++;size+=e.size;}
  check(count<=3000&&size<=256*1024*1024,'LIMIT','可选项超出 3,000 个或 256 MiB，请分批选择。');
  for(const p of packs)for(const e of p.session?.entries||[])if(eligible(p,e))p.chosen.add(e.id);
  status('已勾选 '+count+' 个可提取的文件。');
});
$('clear').onclick=()=>{for(const t of jobs)t.chosen.clear();selection();renderJobs();};
$('download').onclick=()=>{if(saved)run(async s=>status(await saveAsset(saved,s)));};
$('nested').onclick=()=>run(async signal=>{
  const p=active,e=p.session.entries[p.selected];
  const held=jobs.reduce((n,t)=>n+(t.depth?t.file.size:0),0);
  check(held+e.size<=128*1024*1024,'LIMIT','嵌套包已达 128 MiB 请清空任务后再试。');
  const file=await nestedFile(p,e,signal);
  await importItems([{file,path:p.path+'!/'+e.path}],signal,{depth:p.depth+1,memory:true,mode:false});
});
$('restore').onclick=()=>run(signal=>restore([active],signal));
$('all').onclick=()=>run(signal=>restore(jobs.filter(t=>!t.archive?.uncertain&&!t.archive?.nested),signal));
$('retry').onclick=()=>run(async signal=>{
  const failed=jobs.filter(t=>['failed','cancelled'].includes(t.state));
  if(failed.length)await restore(failed,signal,true);
});
$('rescan').onclick=()=>run(signal=>rescan([active.group],signal));
$('extract').onclick=()=>run(signal=>extract(false,signal));
$('folderSave').onclick=()=>run(signal=>extract(true,signal));
$('report').onclick=showReport;
$('exportReport').onclick=()=>run(async s=>{
  if(desktop)$('results').close();
  status(await saveAsset({name:'PackLens-报告.json',blob:new Blob([JSON.stringify(report(jobs),null,2)],{type:'application/json'})},s));
});
$('cancel').onclick=()=>{control?.abort();$('cancel').disabled=true;status('正在取消…');};
$('target').onclick=()=>run(async()=>{await choose(true);status('已选择 '+outputLabel());});
$('reveal').onclick=()=>reveal().catch(e=>status(e.message,true));
$('help').onclick=()=>$('guide').showModal();
for(const b of document.querySelectorAll('.dismiss'))b.onclick=()=>b.closest('dialog').close();
$('reset').onclick=reset;
$('browse').onclick=$('choose').onclick=()=>$('picker').click();
$('folder').onclick=()=>$('folderPick').click();
for(const id of ['picker','folderPick'])$(id).onchange=e=>{
  const files=Array.from(e.target.files);e.target.value='';if(files.length)run(s=>modules.add(files,s));
};
$('example').onclick=async()=>{
  const data=Uint8Array.from(atob($('fixture').textContent.trim()),c=>c.charCodeAt(0));
  await add([new File([data],'海风港.7z')],{memory:true});
  const img=active?.session?.entries.find(e=>category(e.path)==='image');
  if(img)await select(img);
};
for(const id of ['quick','deep'])$(id).onclick=()=>{
  deep=id==='deep';
  $('quick').setAttribute('aria-pressed',!deep);$('deep').setAttribute('aria-pressed',deep);
  status(deep?'新文件将逐块扫描整个文件。大文件用时较长，可随时取消。':'新文件将优先检查头部、尾部和容器目录。');
};
function theme(light){
  document.documentElement.classList.toggle('light',light);
  $('theme').replaceChildren(icon(light?'moon':'sun'));
  try{localStorage.setItem('packlens-theme',light?'light':'dark');}catch{}
}
try{theme(localStorage.getItem('packlens-theme')==='light');}catch{}
$('theme').onclick=()=>theme(!document.documentElement.classList.contains('light'));
window.addEventListener('dragover',e=>{e.preventDefault();if(!control&&!document.querySelector('dialog[open]'))$('drop').hidden=false;});
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('drop').hidden=true;});
window.addEventListener('drop',e=>{
  e.preventDefault();$('drop').hidden=true;
  if(document.querySelector('dialog[open]'))return;
  run(async signal=>{
    progress('正在读取文件列表…');
    const input=await dropped(e.dataTransfer,signal);
    signal.throwIfAborted();
    if(!input.length)throw Error('没有可读取的文件，空文件夹不会导入。');
    await modules.add(input,signal);
  });
});
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&control&&!$('directDlg').open)control.abort();
  if(control||document.querySelector('dialog[open]'))return;
  if(e.ctrlKey&&e.key==='o'){e.preventDefault();$('choose').click();}
  if(e.ctrlKey&&e.key==='f'&&modules.active().scan&&active?.session){e.preventDefault();$('query').focus();}
});
reset();
modules=mountModules({run,status,progress,targetInfo,busy:()=>!!control},{
  id:'analyze',title:'解压分析',icon:'scan',panel:'analyzePane',scan:true,importItems,
  current:()=>active&&!active.memory&&active.group.kind==='single'?active.file:null,
  leave:()=>{previewControl?.abort();explorer.cancel();},
  renamed(old){
    if(!jobs.some(t=>t.file===old))return;
    jobs=jobs.filter(t=>t.file!==old);
    if(!jobs.length)reset();
    else if(active?.file===old)display(jobs[0]);
    else renderJobs();
  }
});
connect(files=>{modules.switchTo('analyze');return add(files);},status);
directControls(()=>modules.active().scan?jobs:[],run,status,()=>{
  if(active){facts(active);notice(active);}
  renderJobs();
});
