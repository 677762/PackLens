import { $, node, bytes, icon } from './explorer.js';
import { desktop, canWrite, outputLabel, choose, defaultFolder, diskList, cleanStages, nativeUnpack, pauseNative, extractionFolder, reveal } from './platform.js';
import { candidate, directSpec, capacity, estimate, recommend, executeDirect } from '../restore/direct.js';
import { openSession } from '../engine/client.js';
import { planSelection, extractSelection } from '../export/batch.js';

export const phaseNames={checking:'检查中',ready:'待解包',queued:'排队中',running:'解包中',
  done:'已解包',failed:'解包失败',locked:'等待密码',cancelled:'已取消'};

function floors(){
  return {system:$('sysFloor').valueAsNumber,other:$('otherFloor').valueAsNumber};
}
function rootOf(path){return path?.slice(0,3).toUpperCase();}
function message(text,err=false){
  $('directMessage').textContent=text;
  $('directMessage').classList.toggle('error',err);
}
function showPath(text){
  const p=$('directPath');
  p.replaceChildren(icon('folder'),document.createTextNode(text));p.title=text;
}
function passwordIssue(e){return e.code==='PASSWORD'||e.message?.startsWith('PASSWORD:');}
function describe(p){
  return p.count.toLocaleString()+' 项 · '+bytes(p.bytes);
}
function line(task){
  const row=node('div',undefined,'directRow'),label=node('label'),box=node('input'),title=node('strong',task.label);
  const phase=node('span','检查中','phase'),detail=node('small');
  box.type='checkbox';box.checked=false;box.disabled=true;
  title.title=task.path;label.append(box,title);row.append(label,phase,detail);
  $('directList').append(row);
  return {task,row,phase,detail,box,disabled:true,password:task.password||''};
}
function state(r,key,text){
  r.row.dataset.state=key;r.phase.textContent=phaseNames[key];
  r.detail.textContent=text||'';r.detail.hidden=!text;
}
async function browserPlan(r,signal){
  const session=await openSession(r.task.archive,r.password,signal);
  if(session.entries.some(e=>e.encrypted)&&!r.password)throw Error('PASSWORD:请输入此包密码。');
  const chosen=new Set(session.entries.map(e=>e.id));
  const info=planSelection([{archive:r.task.archive,chosen,session}]);
  return {info,count:info.count,bytes:info.size,largest:0};
}
export function directControls(getJobs,run,status,render){
  const dlg=$('directDlg');
  if(!canWrite)return;
  $('unpack').hidden=false;$('all').classList.remove('primary');
  $('disks').hidden=$('nativeDisks').hidden=$('advanced').hidden=!desktop;
  let disks=[],preferred='',custom=false,rows=[],busy=false,paused=false,active=false;
  let currentSignal=null,finished=false,closeAfter=false,endDialog,plan,chosen,best;
  let storageOnly=false;
  function updateStorage(){
    const d=outputLabel()?disks.find(d=>d.root===rootOf(outputLabel())):best;
    $('storageLabel').textContent=d?d.root.slice(0,2)+' 可用 '+bytes(d.free)+' · 管理':'磁盘管理';
    $('disks').title='查看本机可用容量、输出位置与空间保护线';
  }
  async function refresh(){
    if(!desktop)return;
    const info=await diskList();disks=info.drives;
    $('cleanupHint').textContent='本次会话待清理 '+info.pending+' 个临时目录';
    $('cleanNow').disabled=!info.pending;
    best=recommend(disks,estimate(rows),floors());
    updateStorage();
  }
  function calculate(){
    plan=estimate(rows);
    const safe=$('sysFloor').checkValidity()&&$('otherFloor').checkValidity()&&
      Number.isInteger(floors().system)&&Number.isInteger(floors().other);
    let problem='';
    if(desktop){
      best=recommend(disks,plan,floors());
      chosen=disks.find(d=>d.root===(custom?rootOf(outputLabel()):preferred))||(!custom?best:null);
      const panel=$('driveList');panel.replaceChildren();
      for(const d of disks){
        const checked=d===chosen;
        const room=capacity(d,plan,floors());
        const b=node('button'),head=node('span',undefined,'row'),meter=node('progress');
        b.type='button';b.setAttribute('aria-pressed',String(checked));
        b.title=d.root+' · '+d.format+' · 总量 '+bytes(d.total)+' · 保留 '+room.reserve+' GiB';
        const label=d.system?'系统盘':d===best&&!room.reason?'推荐':d.format;
        head.append(node('strong',d.root.slice(0,2)),node('small',label,d===best&&!room.reason?'good':''));
        meter.max=Math.max(d.total,1);meter.value=d.total-d.free;
        b.append(head,meter,node('small','可用 '+bytes(d.free),room.reason?'low':''));
        b.onclick=()=>{custom=false;preferred=d.root;calculate();};
        panel.append(b);
      }
      if(!safe)problem='请填写 0 至 100,000 之间的整数作为保护线。';
      else if(!chosen)problem='请选择可用的本机磁盘。';
      else problem=capacity(chosen,plan,floors()).reason;
      showPath(custom?outputLabel():chosen?chosen.root+'PackLens\\Extracted':'未选择目录');
    }else showPath(outputLabel()||'请选择输出目录');
    $('estimate').textContent=plan.count?describe(plan):'';
    $('directStart').disabled=busy||(!plan.count&&!storageOnly)||!!problem;
    $('directStart').hidden=false;
    $('directStart').lastChild.textContent=storageOnly?'设为输出目录':'开始解包';
    $('queueTitle').textContent='解包队列 · '+rows.filter(r=>r.plan&&!r.disabled).length+' / '+rows.length;
    if(busy)return;
    const missing=rows.filter(r=>!r.plan).length;
    const omitted=getJobs().length-rows.length;
    let info=desktop&&chosen?'预留 '+capacity(chosen,plan,floors()).reserve+' GiB，当前预计需 '+bytes(plan.need)+'。':
      '浏览器每包最多 3,000 项、256 MiB，单项 128 MiB。中断时可能保留部分文件。';
    if(storageOnly)info='可选择磁盘使用默认目录，或点击「更改目录」指定本机文件夹。';
    if(desktop&&$('expandInner').checked)info+='内层包另行预检，保留原包。';
    if(missing)info+=missing+' 个任务待检查。';
    if(omitted)info+=omitted+' 项未纳入，请查看处理报告。';
    message(problem||info,!!problem);
  }
  function stop(){
    if(active||busy){closeAfter=true;$('cancel').click();return;}
    endDialog?.();
  }
  function lock(r,why){
    r.password='';r.plan=null;r.box.checked=false;r.box.disabled=r.disabled=true;
    state(r,'locked',why.replace(/^PASSWORD:/,''));
    const form=node('form',undefined,'row directLock'),input=node('input'),button=node('button','验证','plain');
    input.type='password';input.placeholder='输入已有密码';input.autocomplete='off';input.maxLength=512;input.required=true;
    input.setAttribute('aria-label',r.task.label+' 的解压密码');
    form.append(input,button);r.row.append(form);
    form.onsubmit=async e=>{
      e.preventDefault();if(active||busy)return;
      r.password=input.value;input.value='';form.remove();busy=true;calculate();
      try{await inspect(r);}finally{busy=false;calculate();if(closeAfter)endDialog?.();}
    };
  }
  async function inspect(r){
    state(r,'checking');
    try{
      r.plan=desktop?await nativeUnpack(directSpec(r.task),{inspect:true,password:r.password},currentSignal):await browserPlan(r,currentSignal);
      r.box.disabled=false;
      r.box.checked=r.task.direct?.state!=='done';
      r.disabled=!r.box.checked;
      r.box.onchange=()=>{r.disabled=!r.box.checked;calculate();};
      state(r,'ready',describe(r.plan)+(r.disabled?' · 已解包，勾选可再次处理':''));
    }catch(e){
      if(currentSignal.aborted)return;
      if(passwordIssue(e))lock(r,e.message);
      else{
        r.task.direct={state:'failed',error:e.message};
        state(r,'failed',e.message);
      }
    }
  }
  function live(r,p){
    if(!active)return;
    if(p.space){paused=true;$('directPause').textContent='继续';message('可用空间已低于保护线，已暂停。释放空间后点击继续，或取消任务。',true);}
    const fraction=p.total?p.bytes/p.total:0;
    $('directMeter').value=fraction;
    $('nowPath').textContent=p.path||r.task.label;
    const speed=p.ms>0?p.bytes/(p.ms/1000):0;
    $('speed').textContent=bytes(p.bytes)+' / '+bytes(p.total)+' · '+Math.floor(fraction*100)+'%'+
      (speed?' · '+bytes(speed)+'/秒 · 约 '+Math.ceil((p.total-p.bytes)/speed)+' 秒':'');
    r.phase.textContent=paused?'已暂停':Math.floor(fraction*100)+'%';
    status('解包 '+r.task.label+' · '+Math.floor(fraction*100)+'%');
  }
  async function decode(r){
    const signal=currentSignal;
    paused=false;$('directPause').textContent='暂停';
    $('directPause').disabled=true;
    message('正在解包 '+r.task.label);
    if(desktop){
      const result=await nativeUnpack(directSpec(r.task),{password:r.password,nested:$('expandInner').checked,
        reserve:capacity(chosen,plan,floors()).reserve},signal,p=>{$('directPause').disabled=false;live(r,p);});
      return result;
    }
    const info=r.plan.info;
    const sink=await extractionFolder(r.task.archive.name.replace(/\.[^.]+$/,''),signal);
    const output=await extractSelection(info,sink,signal,(n,total,step,path)=>{
      $('directMeter').value=n/total;$('nowPath').textContent=path;$('speed').textContent=step+' '+n+' / '+total;
    });
    return {output,count:info.count,bytes:info.size,archives:1};
  }
  function changed(r){
    const d=r.task.direct;
    state(r,d.state,d.state==='done'?describe(d)+' · '+d.output+(d.archives>1?' · 共 '+d.archives+' 个包':''):d.error||describe(r.plan));
    if(d.state==='running'){
      $('directMeter').value=0;$('nowPath').textContent=r.task.label;$('speed').textContent='';
      r.row.scrollIntoView({block:'nearest'});
    }
    if(d.state==='failed'&&passwordIssue({message:d.error})){
      r.task.password='';d.error=d.error.replace(/^PASSWORD:/,'');r.detail.textContent=d.error+' 请关闭后重试。';
    }
  }
  async function start(){
    if(active || busy || finished || $('directStart').disabled)return;
    busy=true;$('directStart').disabled=true;
    try{
      if(desktop){
        const confirmedRoot=chosen?.root;
        await refresh();calculate();currentSignal.throwIfAborted();
        if(confirmedRoot!==chosen?.root)throw Error('可用磁盘已经变化，请确认输出位置后再开始。');
        if(!Number.isInteger(floors().system)||!Number.isInteger(floors().other)||!chosen || capacity(chosen,plan,floors()).reason)throw Error('目标磁盘容量发生变化，请刷新后重试。');
        if(!custom)await defaultFolder(chosen.root);
      }else await choose();
      currentSignal.throwIfAborted();
      if(storageOnly){busy=false;status('已选择 '+outputLabel());endDialog?.();return;}
      active=true;busy=false;
      $('setup').hidden=$('directStart').hidden=true;
      $('directPause').hidden=!desktop;$('live').hidden=false;
      $('directStop').textContent='取消任务';
      for(const r of rows){
        r.box.disabled=true;
        if(r.plan&&!r.disabled)state(r,'queued',describe(r.plan));
        if(r.disabled && r.plan)r.row.hidden=true;
        r.row.querySelector('form')?.remove();
      }
      const result=await executeDirect(rows,decode,currentSignal,changed);
      active=false;finished=true;
      const n=key=>result.filter(d=>d.status===key).length;
      const ok=n('done'),bad=n('failed'),cancelled=n('cancelled');
      const rejected=rows.filter(r=>!r.plan).length;
      const skipped=rows.length-result.length-rejected;
      const text='已解包 '+ok+' 份，失败 '+bad+'，取消 '+cancelled+(skipped?'，未选择 '+skipped:'')+
        (rejected?'，预检未通过 '+rejected:'')+'。';
      $('directHead').querySelector('h3').textContent='解包结果';
      $('live').hidden=$('directPause').hidden=true;
      $('directStop').textContent='完成';$('directShow').hidden=!desktop||!ok;
      status(text,!!bad);message(text+(bad?' 重新进入一键解包可重试未完成项。':''),!!bad);
      render();
      if(desktop){
        await refresh();
        if(ok && $('openDone').checked && !currentSignal.aborted)await reveal();
      }
    }catch(e){
      busy=active=false;if(!finished)calculate();message(e.message,true);
    }finally{if(closeAfter)endDialog?.();}
  }
  function open(manage){
    if(dlg.open)return;
    return run(async signal=>{
      currentSignal=signal;active=false;busy=true;finished=paused=closeAfter=false;
      custom=!!outputLabel();preferred='';
      const closing=new Promise(resolve=>{endDialog=resolve;});
      $('directList').replaceChildren();$('directStart').disabled=true;
      $('directTitle').replaceChildren(icon(manage?'disk':'unpack'),document.createTextNode(manage?'磁盘管理与解包设置':'一键解包'));
      $('setup').hidden=false;$('directStop').textContent=manage?'关闭':'取消';
      $('directShow').hidden=$('live').hidden=$('directPause').hidden=true;
      $('budget').hidden=!manage;$('budgetToggle').setAttribute('aria-expanded',String(manage));
      const input=getJobs().filter(candidate);
      if(!input.length && !manage){status('请先导入结构已验证的压缩包，或改用深度扫描。',true);busy=false;endDialog=null;return;}
      if(!desktop && input.length>20){busy=false;endDialog=null;throw Error('浏览器一次最多解包 20 个目录，请分批导入。');}
      rows=input.map(line);storageOnly=desktop&&!rows.length;
      if(storageOnly)$('directTitle').replaceChildren(icon('disk'),document.createTextNode('磁盘管理与空间保护'));
      $('directHead').hidden=!rows.length;
      dlg.showModal();message('正在检查目录和可用容量…');
      try{
        await refresh();calculate();
        for(const r of rows){
          signal.throwIfAborted();
          await inspect(r);
        }
        signal.throwIfAborted();busy=false;calculate();
        if(!rows.length)$('directStop').textContent='关闭';
        if(!manage && custom && desktop && !rows.some(r=>!r.plan) && !$('directStart').disabled)await start();
        if(!closeAfter)await closing;
      }finally{
        for(const r of rows)r.password='';
        rows=[];$('directList').replaceChildren();dlg.close();busy=false;endDialog=null;
      }
    });
  }
  dlg.oncancel=e=>{e.preventDefault();stop();};
  $('directClose').onclick=stop;
  $('directStop').onclick=()=>{if(active){$('cancel').click();return;}stop();};
  $('directStart').onclick=start;
  $('directPause').onclick=()=>{
    if(!active)return;
    paused=!paused;pauseNative(paused);
    $('directPause').textContent=paused?'继续':'暂停';message(paused?'已暂停，保留当前写入进度。':'正在继续解包…');
  };
  $('directShow').onclick=()=>reveal().catch(e=>message(e.message,true));
  $('budgetToggle').onclick=()=>{
    $('budget').hidden=!$('budget').hidden;
    $('budgetToggle').setAttribute('aria-expanded',String(!$('budget').hidden));
  };
  $('customPath').onclick=async()=>{
    if(busy||active)return;
    try{await choose(true);custom=true;await refresh();calculate();}
    catch(e){if(e.name!=='AbortError')message(e.message,true);}
  };
  $('refreshDisks').onclick=()=>refresh().then(calculate).catch(e=>message(e.message,true));
  $('cleanNow').onclick=async()=>{
    if(active||busy)return;
    try{const n=await cleanStages();await refresh();message(n?'部分临时目录仍被占用。':'已清理本次未提交的临时文件。',!!n);}
    catch(e){message(e.message,true);}
  };
  for(const id of ['sysFloor','otherFloor','expandInner'])$(id).oninput=calculate;
  $('unpack').onclick=()=>open(false);$('disks').onclick=()=>open(true);
  if(desktop){
    window.addEventListener('outputchange',updateStorage);
    refresh().catch(()=>{});
  }
}
