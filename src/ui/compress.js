import { $, node, icon } from './explorer.js';
import { desktop, canWrite, choose, reveal, diskList, outputLabel, defaultFolder, saveImage, writeTool } from './platform.js';
import { classify, zipRow, outputType, compressedName, checkGoal, videoPlan, sizeLimit, compressBlob } from '../export/compress.js';
import { recommend, capacity } from '../restore/direct.js';

// Match the decimal units people enter for attachment size limits.
function bytes(value){
  if(value<1000)return value+' B';
  const unit=value>=1e9?'GB':value>=1e6?'MB':'KB';
  const n=value/({GB:1e9,MB:1e6,KB:1e3})[unit];
  return Number(n.toFixed(n<10?2:1))+' '+unit;
}

export function compressModule({run,status,progress,refresh,targetInfo}){
  const rows=[],urls=[];
  let current,task,timer,cache,suggestedRoot;
  const list=$('shList'),start=$('shStart'),after=$('shAfter'),before=$('shBefore');
  const mode=()=>$('shModes').querySelector(':checked').value;
  const options=()=>({mode:mode(),keepPng:$('shPng').checked,
    limit:mode()==='target'?sizeLimit($('shNumber').valueAsNumber,$('shUnit').value):0});
  const label=r=>r.type==='zip'?r.label:r.file.name;
  const source=r=>r.type==='zip'?r.items.length+' 个文件':r.kind.toUpperCase();
  const count=()=>rows.reduce((n,r)=>n+(r.items?.length||1),0);
  const summary=(r,size)=>{
    const pct=Math.round((1-size/r.size)*100);
    return '省下 '+bytes(r.size-size)+' · '+(pct===100?'>99':pct||'<1')+'%';
  };
  $('shSupport').textContent=desktop?'图片、GIF、MP4 可直接压缩，普通文件和文件夹会打成 ZIP。':
    '支持图片、GIF 和无损 ZIP。压缩 MP4 请使用桌面版。';
  async function suggest(){
    if(!desktop||outputLabel())return;
    try{
      const disks=(await diskList()).drives.filter(d=>!d.removable);
      const plan={need:Math.max(64*1024*1024,rows.reduce((n,r)=>n+r.size,0)),largest:Math.max(0,...rows.map(r=>r.size))};
      const floors={system:$('sysFloor').valueAsNumber,other:$('otherFloor').valueAsNumber};
      const best=recommend(disks,plan,floors);
      suggestedRoot=best&&!capacity(best,plan,floors).reason?best.root:null;
    }catch{suggestedRoot=null;}
    targetInfo();
  }
  function notice(text,issue=false,open=false){
    $('shResult').hidden=!text;
    $('shResult').classList.toggle('problem',issue);
    $('shResult').querySelector('strong').textContent=text;
    $('shOpen').hidden=!open||!desktop;
    if(text)status(text,issue);
  }
  function stop(){
    clearTimeout(timer);task?.abort();task=null;
  }
  function clearPreview(){
    stop();
    for(const box of [before,after]){
      for(const v of box.querySelectorAll('video')){v.pause();v.removeAttribute('src');v.load();}
      box.replaceChildren();
    }
    for(const url of urls)URL.revokeObjectURL(url);
    urls.length=0;
  }
  function leave(){clearPreview();cache=null;}
  function media(box,blob,video=false){
    const el=node(video?'video':'img'),url=URL.createObjectURL(blob);
    urls.push(url);
    const alt=box===before?'原文件预览':'压缩效果预览';
    if(video){el.muted=true;el.controls=true;el.playsInline=true;el.loop=true;el.setAttribute('aria-label',alt);}
    else el.alt=alt;
    el.src=url;
    box.replaceChildren(el);
    if(video&&box===after)el.play().catch(()=>{});
  }
  function stats(text,size=0,bad=false){
    $('shStats').classList.toggle('problem',bad);
    $('shSize').textContent=text;
    $('shSaving').textContent=size?summary(current,size):'';
    $('shTrack').hidden=!size;
    $('shBar').style.width=(size?Math.max(1,size*100/current.size):0)+'%';
  }
  function redraw(){
    const scroll=list.scrollTop;
    $('shEmpty').hidden=!!rows.length;
    $('shWork').hidden=$('shClear').hidden=!rows.length;
    $('shCount').textContent=rows.length?count()+' 个文件 · '+bytes(rows.reduce((n,r)=>n+r.size,0)):'';
    list.replaceChildren();
    for(const r of rows){
      const line=node('div',undefined,'picFile'),select=node('button'),name=node('span');
      select.setAttribute('aria-pressed',r===current);select.title=label(r);
      if(r.thumb){const img=node('img');img.src=r.thumb;img.alt='';select.append(img);}
      else select.append(icon('box'));
      r.note=node('small',r.message||'',r.bad?'failure':'saved');
      r.info=node('small');
      name.append(node('b',label(r)),r.info,r.note);select.append(name);
      select.onclick=()=>{
        current=r;
        for(const b of list.querySelectorAll('[aria-pressed]'))b.setAttribute('aria-pressed',b===select);
        update();refresh();
      };
      const remove=node('button',undefined,'icon');
      remove.title='移除';remove.setAttribute('aria-label','移除 '+label(r));remove.append(icon('close'));
      remove.onclick=()=>discard(r);line.append(select,remove);list.append(line);
    }
    list.scrollTop=scroll;refresh();
  }
  function discard(r){
    if(r)rows.splice(rows.indexOf(r),1);else rows.length=0;
    if(!r||r===current)current=rows[0];
    if(!rows.length){
      $('shModes').querySelector('[value=normal]').checked=true;
      $('shPng').checked=false;$('shNumber').value='10';$('shUnit').value='MB';
    }
    cache=null;notice('');redraw();update();suggest();status('已从清单移除，原文件保留。');
  }
  async function getBlob(row,opts,signal,tick){
    const key=JSON.stringify(opts);
    if(cache?.row===row&&cache.key===key)return cache.result;
    const result=await compressBlob(row,opts,signal,tick);
    signal.throwIfAborted();
    if(row===current)cache={row,key,result};
    return result;
  }
  function showVideo(row,opts){
    const plan=videoPlan(row,opts);
    stats(bytes(row.size)+' → 预计 '+bytes(plan.estimate),plan.estimate);
    const sample=node('button','试看前 2 秒');
    sample.prepend(icon('image'));
    sample.id='shSample';
    sample.onclick=()=>run(async signal=>{
      try{
        progress('正在生成视频预览…');
        const {data}=await writeTool('videoSample',[row],{inPlace:true,rate:plan.rate,edge:plan.edge},signal);
        signal.throwIfAborted();
        const blob=new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'});
        media(after,blob,true);
        $('shOut').textContent='MP4 · 片头试看';
        status('已生成视频片段，保存时会压缩完整视频。');
      }catch(e){if(!signal.aborted)notice(e.message,true);}
    });
    after.append(sample);
  }
  function preview(opts){
    clearPreview();
    const r=current;
    if(!r)return;
    const zip=r.type==='zip',video=r.type==='mp4';
    if(cache?.row!==r||cache.key!==JSON.stringify(opts))cache=null;
    $('shPair').hidden=zip;$('shZip').hidden=!zip;
    $('shMembers').replaceChildren();
    if(zip){
      $('shZipCount').textContent=r.items.length+' 个文件';
      for(const {path,file} of r.items.slice(0,100)){
        const li=node('li',path);li.append(node('small',bytes(file.size)));$('shMembers').append(li);
      }
      if(r.items.length>100)$('shMembers').append(node('li','仅列出前 100 项，所有文件都会压缩。'));
    }else{
      $('shIn').textContent=source(r)+' · '+r.width+' × '+r.height;
      $('shOut').textContent=opts?outputType(r,opts).toUpperCase():'';
      media(before,r.file.slice(0,r.size,video?'video/mp4':'image/'+(r.kind==='jpg'?'jpeg':r.kind)),video);
    }
    const fail=text=>{
      stats(text,0,true);
      if(rows.length===1)start.disabled=true;
      if(!zip)after.replaceChildren(node('span','未生成预览'));
    };
    if(!opts){fail('请填写有效的目标大小。');return;}
    if(opts.limit&&r.size<=opts.limit){
      stats('原文件 '+bytes(r.size)+'，已符合目标大小，自动跳过。');
      if(!zip)after.append(node('span','无需压缩'));
      return;
    }
    try{
      if(video){showVideo(r,opts);return;}
      if(zip&&r.size>32*1024*1024){stats('原文件 '+bytes(r.size)+' · 大文件将在压缩后显示实际大小');return;}
    }catch(e){fail(e.message);return;}
    const {signal}=task=new AbortController();
    if(!zip)after.append(node('span','正在生成预览…'));
    stats('正在计算压缩效果…');
    timer=setTimeout(async()=>{
      try{
        const result=await getBlob(r,opts,signal,(i,n)=>{
          if(!signal.aborted)stats('正在生成预览 · '+Math.round(i/Math.max(n,1)*100)+'%');
        });
        signal.throwIfAborted();
        if(!zip){
          media(after,result.blob);
          $('shOut').textContent=outputType(r,opts).toUpperCase()+' · '+result.w+' × '+result.h;
        }
        stats(bytes(r.size)+' → '+bytes(result.size),result.size);
      }catch(e){if(!signal.aborted)fail(e.message);}
    },180);
  }
  function update(){
    const onlyZip=!!rows.length&&rows.every(r=>r.type==='zip');
    for(const id of ['light','strong']){
      const choice=$('shModes').querySelector('[value='+id+']');
      choice.parentElement.hidden=onlyZip;
      if(onlyZip&&choice.checked)$('shModes').querySelector('[value=normal]').checked=true;
    }
    $('shNormal').replaceChildren(onlyZip?'无损 ZIP':'推荐压缩',node('small',onlyZip?'完整保留文件内容和目录':'兼顾清晰度和文件大小'));
    $('shLimit').hidden=mode()!=='target';
    $('shPngRow').hidden=!rows.some(r=>r.kind==='png');
    let opts,problem;
    try{opts=options();}catch(e){problem=e.message;}
    for(const r of rows)r.info.textContent=source(r)+' · '+bytes(r.size)+' → '+outputType(r,{keepPng:$('shPng').checked}).toUpperCase();
    const allFit=opts?.limit&&rows.length&&rows.every(r=>r.size<=opts.limit);
    start.disabled=!rows.length||!opts||!!allFit;
    start.replaceChildren(icon('shrink'),allFit?'已符合目标大小':rows.length>1?'开始压缩 · '+rows.length+' 份':'开始压缩');
    const hint=!current?'直接用「推荐压缩」即可。附件有大小限制时，选「指定大小」。':
      current.type==='mp4'?'输出完整 MP4，保留主画面和第一条音轨。预览只播放开头，大小以成品为准。':
      current.type==='gif'?'保存为 GIF，保留动画和透明背景。压缩会减少颜色或缩小尺寸。':
      current.type==='zip'?'普通文件和文件夹合并为一个 ZIP，解压后内容不变。已压缩的文件可能无法继续变小。':
      current.kind==='png'&&opts?.keepPng?'保持 PNG 格式，可能缩小尺寸。取消勾选可试试更小的 WebP。':
      '保存为 '+outputType(current,opts||{}).toUpperCase()+'，自动移除拍摄和位置信息。压缩可能降低画质或缩小尺寸。';
    $('shHint').textContent=problem||hint+(mode()==='target'?' 1 MB = 1000 KB。超出目标不保存。':'');
    $('shHint').classList.toggle('problem',!!problem);
    preview(opts);
  }
  async function add(items,signal){
    stop();notice('');
    const batch=[],ordinary=[],warnings=[];
    if(items.length+count()>1000){
      notice('一次最多 1,000 个文件。这次没有加入，请分批选择。',true);
      update();return;
    }
    for(const [i,item] of items.entries()){
      signal.throwIfAborted();
      progress('正在识别 '+(i+1)+' / '+items.length,i/items.length);
      const file=item.file||item;
      try{
        const row=await classify(item,signal);
        if(row?.type==='mp4'&&!desktop)throw Error('请在 Windows 桌面版压缩 MP4。');
        if(row)batch.push(row);else ordinary.push(item);
      }catch(e){signal.throwIfAborted();warnings.push(file.name+' · '+e.message);}
    }
    if(ordinary.length){
      try{
        const group=zipRow(ordinary);
        if(group.large&&!desktop)throw Error('大文件压缩请使用 Windows 桌面版。');
        batch.push(group);
      }catch(e){warnings.push(e.message);}
    }
    signal.throwIfAborted();
    if(batch.length){rows.push(...batch);current=batch[0];}
    redraw();update();suggest();
    if(warnings.length)notice((batch.length?'部分文件未加入。':'')+warnings[0],true);
    else status('已自动选择输出格式，确认后点击「开始压缩」。');
  }
  async function save(signal){
    stop();
    const opts=options();
    let ok=0,saved=0,missed=0;
    for(const r of rows){r.message='';r.note.textContent='';}
    notice('');
    try{
      if(desktop&&!outputLabel()&&suggestedRoot){
        try{await defaultFolder(suggestedRoot,'compressed');}catch{await choose();}
      }else if(canWrite)await choose();
      for(const [i,r] of rows.entries()){
        signal.throwIfAborted();
        const name=compressedName(r,opts);
        const tick=(n,d)=>progress('正在压缩 '+(i+1)+' / '+rows.length+' · '+label(r),(i+n/Math.max(1,d))/rows.length);
        tick(0,1);
        try{
          checkGoal(r,opts);
          let result;
          if(r.type==='mp4'){
            const {rate,edge}=videoPlan(r,opts);
            result=await writeTool('compressVideo',[r],{name,rate,edge,size:opts.limit},signal,n=>tick(n,1000));
          }else if(r.type==='zip'&&desktop&&r.size>32*1024*1024){
            result=await writeTool('compressZip',r.items,{name,members:r.items.map(it=>it.path),size:opts.limit},signal,n=>tick(n,r.size));
          }else{
            const blob=await getBlob(r,opts,signal,tick);
            signal.throwIfAborted();
            result={name:await saveImage(name,blob.blob,signal),size:blob.size};
          }
          ok++;saved+=r.size-result.size;
          if(current===r){
            stats(bytes(r.size)+' → '+bytes(result.size),result.size);
            if(cache?.row===r&&r.type!=='zip'&&!after.querySelector('img')){
              media(after,cache.result.blob);
              $('shOut').textContent=outputType(r,opts).toUpperCase()+' · '+cache.result.w+' × '+cache.result.h;
            }
          }
          r.message=result.name+' · '+bytes(result.size)+' · '+summary(r,result.size);r.bad=false;
        }catch(e){
          signal.throwIfAborted();
          if(e.name==='AbortError')throw e;
          missed++;r.message=e.message;r.bad=true;
          if(current===r){
            stats(e.message,0,true);
            if(r.type!=='zip'&&r.type!=='mp4'&&!after.querySelector('img'))after.replaceChildren(node('span','未生成预览'));
          }
        }
        r.note.textContent=r.message;r.note.className=r.bad?'failure':'saved';
      }
      notice((canWrite?'已保存 ':'已请求下载 ')+ok+' 份，节省 '+bytes(saved)+(missed?'。跳过 '+missed+' 份，原因见列表。':'。'),!ok,ok>0);
    }finally{
      if(signal.aborted)notice('已停止，保留已完成的 '+ok+' 份。',false,ok>0);
      if(signal.aborted&&current&&$('shTrack').hidden){
        stats('已停止压缩。');
        if(after.querySelector('span'))after.replaceChildren(node('span','已停止预览'));
      }
    }
  }
  $('shAdd').onclick=()=>$('picker').click();
  $('shFolder').onclick=()=>$('folder').click();
  $('shClear').onclick=()=>discard();
  $('shStart').onclick=()=>run(save);
  $('shOpen').onclick=()=>reveal().catch(e=>status(e.message,true));
  for(const input of $('compressPane').querySelectorAll('.settingsBody input,.settingsBody select'))input.oninput=()=>{
    notice('');
    for(const r of rows){r.note.textContent='';r.message='';}
    update();
  };
  update();
  return {id:'compress',title:'智能压缩',panel:'compressPane',output:'shOutput',icon:'shrink',
    hint:'压缩后没有变小的文件会跳过',importItems:add,current:()=>current?.file,
    suggestedFolder:()=>suggestedRoot?suggestedRoot+'PackLens\\Compressed':'',
    enter(){suggest();update();},leave,
    renamed(old,file){
      for(const r of [...rows]){
        if(r.file===old||r.items?.some(it=>it.file===old))discard(r);
      }
    }};
}
