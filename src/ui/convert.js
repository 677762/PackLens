import { $, node, icon, bytes } from './explorer.js';
import { desktop, canWrite, choose, reveal, diskList, outputLabel, defaultFolder, pictureFormats, nativePicture, saveImage } from './platform.js';
import { pictureTypes, basicOutputs, browserPicture, pictureKind, pictureName } from '../core/pictures.js';
import { recommend, capacity } from '../restore/direct.js';
import { canAnimate, moving, makeMovie } from '../export/animation.js';
import { clipControls, isClip } from './clips.js';
import { readClip, clipPlan } from '../export/clip.js';
import { recover } from '../restore/detect.js';

export function convertModule({run,status,progress,refresh,targetInfo}){
  const rows=[],selected=new Set(['jpg']);
  const label=ext=>pictureTypes[ext][0];
  const many=$('picMany'),show=$('picShow'),first=$('picFirst');
  const video=$('picVideo'),cycles=$('picCycles'),videoSupport=canAnimate();
  let suggestedRoot,sequence=0,sourceURL,movieURL,cachedMovie;
  const clips=clipControls(update);
  const pictures=()=>rows.filter(r=>!isClip(r));
  const animated=()=>rows.filter(moving);
  const stillCount=()=>selected.size-Number(selected.has('mp4'));
  const totalFiles=()=>rows.filter(isClip).length+pictures().length*stillCount()+(selected.has('mp4')?animated().length:0);
  const seconds=ms=>Number((ms/1000).toFixed(3))+' 秒';
  async function movieFor(row,signal,tick){
    const options=opts('mp4');
    const key=[row.key,options.edge,options.quality,options.color,options.cycles].join('/');
    if(cachedMovie?.key===key)return cachedMovie.result;
    const result=await makeMovie(row,options,signal,tick);
    signal.throwIfAborted();
    cachedMovie={key,result};
    return result;
  }
  function clearVideo(){
    if(movieURL){
      video.pause();video.removeAttribute('src');video.load();
      URL.revokeObjectURL(movieURL);movieURL=null;
    }
    video.hidden=true;
    if(sourceURL){
      URL.revokeObjectURL(sourceURL);sourceURL=null;
      $('picBefore').removeAttribute('src');delete $('picBefore').dataset.fileKey;
    }
  }
  function leave(){stop();clearVideo();clips.clear();cachedMovie=null;}
  let current,worker,available=basicOutputs,ready,previewTask,timer,manuallyChosen=false;
  async function suggestFolder(){
    if(!desktop||outputLabel())return;
    try{
      const disks=(await diskList()).drives.filter(d=>!d.removable);
      const plan={need:64*1024*1024,largest:0};
      const floors={system:$('sysFloor').valueAsNumber,other:$('otherFloor').valueAsNumber};
      const best=recommend(disks,plan,floors);
      suggestedRoot=best&&!capacity(best,plan,floors).reason?best.root:null;
    }catch{suggestedRoot=null;}
    targetInfo();
  }
  function init(){
    return ready??=pictureFormats().then(formats=>{
      worker=!!formats;
      if(worker)available=formats;
      choices();update();
    });
  }
  function choices(){
    $('picCommon').replaceChildren();$('picExtra').replaceChildren();$('picMovie').replaceChildren();
    const offer=videoSupport&&rows.some(moving);
    $('picMovie').hidden=!offer;
    if(!offer&&selected.delete('mp4')&&!selected.size)selected.add('png');
    for(const [ext,[name,use]] of Object.entries(pictureTypes)){
      if(ext==='mp4'?!offer:!available.includes(ext))continue;
      const row=node('label',undefined,'picChoice'),box=node('input');
      box.type=many.checked?'checkbox':'radio';box.checked=selected.has(ext);box.name='pictureFormat';box.value=ext;
      box.onchange=()=>{
        manuallyChosen=true;
        if(!many.checked)selected.clear();
        if(box.checked)selected.add(ext);else selected.delete(ext);
        update(box.checked?ext:null);
      };
      row.append(box,node('b',name),node('small',use));
      $(ext==='mp4'?'picMovie':['jpg','png','webp'].includes(ext)?'picCommon':'picExtra').append(row);
    }
  }
  function opts(ext){
    return {ext,cycles:Number(cycles.value),quality:Number($('picQuality').value),compression:Number($('picCompress').value),
      edge:Number($('picEdge').value),side:Number($('picSide').value),color:$('picColor').value,
      flatten:!$('picAlpha').checked,first:first.checked,keep:worker&&!$('picPrivate').checked};
  }
  function stop(){
    clearTimeout(timer);previewTask?.abort();previewTask=null;
  }
  function message(text,bad=false,open=false){
    $('picResult').hidden=!text;
    $('picResult').classList.toggle('problem',bad);
    $('picResult').querySelector('span').textContent=text;
    $('picOpen').hidden=!desktop||!open;
    if(text)status(text,bad);
  }
  function draw(){
    const list=$('picList'),scroll=list.scrollTop;
    $('picCount').textContent=rows.length?rows.length+(rows.some(isClip)?' 项':' 张'):'';
    $('picEmpty').hidden=!!rows.length;
    $('picClear').hidden=$('picWork').hidden=!rows.length;
    list.replaceChildren();
    for(const r of rows){
      const line=node('div',undefined,'picFile'),item=node('button'),img=node('img'),body=node('span');
      img.alt='';img.src=r.thumb;
      item.setAttribute('aria-pressed',r===current);
      item.title=r.path;item.append(img,body);
      body.append(node('b',r.file.name),node('small',label(r.kind)+' · '+r.width+' × '+r.height+' · '+bytes(r.file.size)+(isClip(r)?' · '+r.duration+' 秒 → GIF':moving(r)?' · 动图':r.multi?' · 多帧':'')));
      r.result=node('small',r.note||'',r.bad?'failure':'saved');body.append(r.result);
      item.onclick=()=>{
        current=r;
        for(const b of list.querySelectorAll('[aria-pressed]'))b.setAttribute('aria-pressed',b===item);
        update();refresh();
      };
      const remove=node('button',undefined,'icon');
      remove.setAttribute('aria-label','移除 '+r.file.name);remove.title='移除';remove.append(icon('close'));
      remove.onclick=()=>discard(r);
      line.append(item,remove);list.append(line);
    }
    list.scrollTop=scroll;refresh();
  }
  function discard(r){
    if(r)rows.splice(rows.indexOf(r),1);else rows.length=0;
    if(!r||current===r)current=rows[0];
    cachedMovie=null;
    if(!rows.length){
      manuallyChosen=false;many.checked=false;cycles.value='1';selected.clear();selected.add('jpg');
    }else if(!manuallyChosen&&videoSupport&&pictures().length&&pictures().every(moving)){
      selected.clear();selected.add('mp4');
    }
    choices();
    first.checked=false;message('');draw();update();
    status(r?'已从列表移除，原文件保留。':'已清空转换列表。');
  }
  const active=(...exts)=>exts.some(e=>selected.has(e));
  function update(preferred){
    const focus=preferred||show.value;
    show.replaceChildren();
    const videoRows=rows.filter(isClip),onlyVideos=rows.length&&videoRows.length===rows.length;
    const outputs=isClip(current)?['gif']:[...selected];
    for(const ext of outputs)show.add(new Option(label(ext),ext));
    if(outputs.includes(focus))show.value=focus;
    show.disabled=outputs.length<=1;
    $('picOthers').querySelector('summary').textContent='更多格式'+
      (active('gif','tiff','bmp','ico','avif','heic')?' · '+[...selected].filter(x=>!['jpg','png','webp','mp4'].includes(x)).map(label).join('、'):'');
    const movie=active('mp4'),motion=rows.some(r=>r.multi)&&stillCount()>0;
    const total=totalFiles(),skipped=movie?pictures().length-animated().length:0;
    $('picRepeat').hidden=!movie;
    $('picMotion').hidden=!motion;
    const valid=$('picEdge').checkValidity();
    if(!valid&&!$('picAdvanced').open)$('picAdvanced').open=true;
    const ok=onlyVideos||selected.size>0&&valid&&(!motion||first.checked);
    const invalid=videoRows.find(r=>{try{clipPlan(r);return false;}catch{return true;}});
    $('picStart').disabled=!total||!ok||!!invalid;
    const title=onlyVideos?'转为 GIF':movie&&!stillCount()&&!videoRows.length?'转为 MP4':'开始转换';
    $('picStart').replaceChildren(icon('save'),title+(total?' · '+total+(movie||videoRows.length?' 份':' 张'):''));
    if(current&&!isClip(current)&&!moving(current)&&movie&&!stillCount()){
      current=rows.find(moving);draw();
    }
    clips.display(current);
    if(isClip(current)&&!ok)$('clipNotice').textContent+=' · 请先点击列表中的图片，检查转换设置。';
    const opaque=active('jpg','bmp','mp4'),alpha=Array.from(selected).some(x=>!['jpg','bmp','mp4'].includes(x));
    $('picKeepRow').hidden=!alpha;
    $('picColorRow').hidden=!opaque&&$('picAlpha').checked;
    $('picQualityRow').hidden=!active('jpg','webp','avif','heic','mp4');
    $('picCompressRow').hidden=!worker||!active('png');
    $('picIconRow').hidden=!active('ico');
    $('picPrivateRow').hidden=!worker||!active('png','jpg','webp','avif','heic');
    $('picQ').textContent=$('picQuality').value+'%';
    const privacy=$('picPrivate').checked||$('picPrivateRow').hidden;
    $('picPrivacy').textContent=!stillCount()?'视频不包含原图的拍摄和定位信息。':privacy?'另存的图片默认去掉拍摄和定位信息。':'部分格式会保留原照片的拍摄信息，可能包含位置。';
    $('picPrivacy').classList.toggle('problem',!privacy);
    const warn=opaque&&!movie&&rows.some(r=>r.alpha);
    const movieHint=(skipped?'仅 '+animated().length+' 张动图会生成视频。':'')+
      '预览循环播放，文件播放 '+cycles.value+' 遍。透明处填充'+($('picColor').value==='#ffffff'?'白色。':'所选颜色。');
    const plain=rows.length?'原图会保留，重名自动编号。':manuallyChosen?'可拖入多张图片，也可以选择文件夹。':'不确定选哪个？导入图片后会自动推荐。';
    $('picAdvice').textContent=!selected.size?'请选择至少一种格式。':!valid?'长边请填 1 到 16384 的整数，或留空保持原尺寸。':
      movie?movieHint:
      rows.some(moving)&&!videoSupport?'当前环境不能输出 MP4，请更新浏览器或 Edge WebView2。':
      warn?[...selected].filter(e=>['jpg','bmp'].includes(e)).map(label).join(' 和 ')+' 不支持透明。透明处会填充'+($('picColor').value==='#ffffff'?'白色':'所选颜色')+'，想保留透明可选 PNG。':
      active('ico')?'图标会按比例居中，四周补齐为正方形。':
      !canWrite?'转换后的图片由浏览器下载。':plain;
    $('picAdvice').classList.toggle('problem',!selected.size||!valid||warn);
    if(invalid&&invalid!==current){
      const notice=$(isClip(current)?'clipNotice':'picAdvice');
      notice.textContent='请检查「'+invalid.file.name+'」的起止时间。';
      notice.classList.add('problem');
    }
    preview();
  }
  function preview(){
    stop();clearVideo();clips.clearPreview();
    const r=current,ext=show.value;
    $('picAfter').hidden=ext==='mp4';
    $('picAfter').removeAttribute('src');$('picOut').classList.remove('problem');
    if(!r){$('picBefore').removeAttribute('src');$('picOut').textContent='';return;}
    if(!isClip(r)&&$('picBefore').dataset.fileKey!==r.key){
      if(moving(r))sourceURL=URL.createObjectURL(r.file.slice(0,r.file.size,'image/'+r.kind));
      $('picBefore').src=sourceURL||r.thumb;$('picBefore').dataset.fileKey=r.key;
    }
    $('picSource').textContent=label(r.kind);
    const stats=(w,h,n)=>w+' × '+h+' · '+bytes(n);
    $('picIn').textContent=stats(r.width,r.height,r.file.size);
    if(isClip(r)){
      try{clipPlan(r);}catch{$('picOut').textContent='等待选择有效片段';return;}
    }
    if(!ext||(!isClip(r)&&!$('picEdge').checkValidity())){$('picOut').textContent='等待选择';return;}
    if(ext!=='mp4'||cachedMovie&&!cachedMovie.key.startsWith(r.key+'/'))cachedMovie=null;
    if(ext==='mp4'&&!moving(r)){$('picOut').textContent='这一项无法生成动图视频';return;}
    $('picOut').textContent='正在生成预览…';
    const {signal}=previewTask=new AbortController();
    timer=setTimeout(async()=>{
      try{
        if(isClip(r)){
          const result=await clips.encode(r,signal,(i,n)=>{
            if(!signal.aborted)$('picOut').textContent='动图预览 · '+i+' / '+n+' 帧';
          });
          signal.throwIfAborted();
          clips.show(result.blob);
          $('picOut').textContent=stats(result.w,result.h,result.size)+' · '+seconds(result.duration);
          return;
        }
        if(ext==='mp4'){
          const result=await movieFor(r,signal,(i,n)=>{
            if(!signal.aborted)$('picOut').textContent='视频预览 · '+i+' / '+n+' 帧';
          });
          signal.throwIfAborted();
          movieURL=URL.createObjectURL(result.blob);
          video.hidden=false;video.muted=true;video.src=movieURL;video.play().catch(()=>{});
          $('picOut').textContent=stats(result.w,result.h,result.size)+' · '+seconds(result.duration);
          return;
        }
        const result=worker?await nativePicture(r.file,opts(ext),signal):await browserPicture(r.file,opts(ext),signal);
        signal.throwIfAborted();
        if(!moving(r))$('picBefore').src=result.before;
        $('picAfter').src=result.after;
        const percent=Math.round((1-result.size/r.file.size)*100);
        $('picOut').textContent=stats(result.w,result.h,result.size)+(percent>0?' · 小了 '+percent+'%':'');
      }catch(e){
        if(signal.aborted)return;
        $('picOut').classList.add('problem');$('picOut').textContent=e.message||'未能生成预览，请换一种格式。';
      }
    },180);
  }
  async function add(items,signal,{movie=false}={}){
    stop();await init();stop();message('');
    const batch=[],reasons=[];
    for(const item of items){
      signal.throwIfAborted();
      if(rows.length+batch.length>=500){reasons.push('一次最多处理 500 个文件');break;}
      const file=item.file||item,path=item.path||file.webkitRelativePath||file.name;
      progress('正在识别文件 '+(batch.length+reasons.length+1)+' / '+items.length,(batch.length+reasons.length)/items.length);
      try{
        if(!file.size)throw Error('文件是空的');
        const header=new Uint8Array(await file.slice(0,64).arrayBuffer());
        const mp4=header.length>=12&&String.fromCharCode(...header.slice(4,8))==='ftyp'&&String.fromCharCode(...header.slice(8,12))!=='qt  ';
        const kind=pictureKind(header)||(mp4?'mp4':'');
        if(!kind)throw Error('请选择支持的图片或 MP4 视频');
        if(kind!=='mp4'&&file.size>64*1024*1024)throw Error('超过 64 MiB，请先缩小图片。伪装包请到「解压分析」打开');
        if(['png','jpg','webp','gif','mp4'].includes(kind)){
          let archive;
          try{archive=await recover(file,{signal});}catch(e){if(e.name==='AbortError')throw e;}
          if(archive?.found)throw Error('检测到附带的压缩包，请转到「解压分析」，以免丢失包内文件');
        }
        const meta=kind==='mp4'?await readClip(file,signal):
          worker?await nativePicture(file,{},signal):await browserPicture(file,{},signal);
        batch.push({file,path,key:String(++sequence),...meta});
      }catch(e){
        signal.throwIfAborted();
        reasons.push(file.name+' · '+e.message);
      }
    }
    if(batch.length){
      current=batch[0];rows.push(...batch);
      if(batch.some(r=>!isClip(r)))first.checked=false;
      if(movie&&videoSupport&&batch.every(moving)){
        selected.clear();selected.add('mp4');manuallyChosen=true;many.checked=false;
      }else if(!manuallyChosen&&!many.checked&&pictures().length){
        const images=pictures();
        const ext=videoSupport&&images.every(moving)?'mp4':images.some(r=>r.alpha)?(images.every(r=>r.kind==='png')?'webp':'png'):
          images.every(r=>r.kind==='jpg')?'webp':'jpg';
        selected.clear();selected.add(ext);
      }
      choices();
    }
    draw();update();
    if(reasons.length)message('已添加 '+batch.length+' 项，跳过 '+(items.length-batch.length)+' 项。'+reasons[0],true);
    else if(batch.some(isClip))status('已添加 '+batch.length+' 项。视频会转成 GIF，点击列表可单独选择片段。');
    else status('已添加 '+batch.length+' 张图片。'+(active('mp4')?'已选 MP4，保留动画。':!manuallyChosen&&!$('picStart').disabled?'已选好推荐格式，可直接转换。':''));
  }
  async function convert(signal){
    stop();
    const total=totalFiles(),unit=active('mp4')||rows.some(isClip)?' 份':' 张';
    let ok=0,index=0,errors=0;
    message('');
    for(const r of rows){r.note='';r.bad=false;r.result.textContent='';}
    try{
      if(desktop&&!outputLabel()&&suggestedRoot){
        try{await defaultFolder(suggestedRoot,'pictures');}
        catch{await choose();}
      }else if(canWrite)await choose();
      for(const r of rows){
        const results=[];
        for(const ext of isClip(r)?['gif']:selected){
          if(ext==='mp4'&&!moving(r)){
            if(!stillCount()){r.note='非动图，已跳过';r.result.textContent=r.note;r.result.className='';}
            continue;
          }
          signal.throwIfAborted();
          progress('正在转换 '+(++index)+' / '+total+' · '+r.file.name+' → '+label(ext),(index-1)/total);
          try{
            const name=pictureName(r.file.name,ext);
            let saved;
            if(isClip(r)){
              const result=await clips.encode(r,signal,(i,n)=>progress('正在转为 GIF · '+i+' / '+n+' 帧',(index-1+i/n)/total));
              signal.throwIfAborted();
              saved=await saveImage(name,result.blob,signal);
            }else if(ext==='mp4'){
              const result=await movieFor(r,signal,(i,n)=>progress('正在转为 MP4 · '+i+' / '+n+' 帧',(index-1+i/n)/total));
              signal.throwIfAborted();
              saved=await saveImage(name,result.blob,signal);
            }else if(worker)saved=(await nativePicture(r.file,opts(ext),signal,name)).name;
            else{
              const result=await browserPicture(r.file,opts(ext),signal,true);
              signal.throwIfAborted();saved=await saveImage(name,result.blob,signal);
            }
            results.push(saved);ok++;
          }catch(e){
            signal.throwIfAborted();
            if(e.name==='AbortError')throw e;
            r.bad=true;errors++;results.push(label(ext)+' 未保存 · '+e.message);
          }
          r.note=results.join('、');r.result.textContent=r.note;r.result.className=r.bad?'failure':'saved';
        }
      }
      message((canWrite?'已校验并保存 ':'已校验并请求下载 ')+ok+unit+(errors?'，'+errors+unit+'未完成，见列表。':'，原文件已保留。'),!!errors,ok>0);
    }finally{
      if(signal.aborted){
        message('已停止，保留已完成的 '+ok+unit+'文件。',false,ok>0);
        if(isClip(current)&&!$('picAfter').hasAttribute('src'))$('picOut').textContent='已停止，点击视频可重新预览';
        if(show.value==='mp4'&&!movieURL)$('picOut').textContent='已停止，点选动图可重新预览';
      }
      if(!signal.aborted&&(show.value==='mp4'?!movieURL:!$('picAfter').hasAttribute('src')))preview();
    }
  }
  many.onchange=()=>{
    manuallyChosen=true;
    if(!many.checked){const ext=show.value||'jpg';selected.clear();selected.add(ext);}
    choices();update();
  };
  show.onchange=preview;
  cycles.onchange=()=>update('mp4');
  for(const input of $('picAdvanced').querySelectorAll('input,select'))input.oninput=()=>update();
  first.onchange=()=>update();
  $('picReset').onclick=()=>{
    for(const input of $('picAdvanced').querySelectorAll('input,select')){
      if(input.type==='checkbox')input.checked=input.defaultChecked;
      else if(input.tagName==='SELECT')input.selectedIndex=0;
      else input.value=input.defaultValue;
    }
    update();
  };
  $('picBrowse').onclick=()=>{
    const picker=$('picker');
    picker.accept='.png,.jpg,.jpeg,.jpe,.gif,.bmp,.webp,.ico,.avif,.tif,.tiff,.heic,.heif,.apng,.mp4,.m4v';
    try{picker.click();}finally{picker.removeAttribute('accept');}
  };
  $('picFolder').onclick=()=>$('folder').click();
  $('picClear').onclick=()=>discard();
  $('picStart').onclick=()=>run(convert);
  $('picOpen').onclick=()=>reveal().catch(e=>status(e.message,true));
  choices();update();
  return {id:'convert',title:'图片与视频转换',icon:'image',panel:'convertPane',output:'convertOutput',
    hint:'仅在本机处理，原文件保留',importItems:add,current:()=>current?.file,
    suggestedFolder:()=>suggestedRoot?suggestedRoot+'PackLens\\Pictures':'',
    enter(){init();suggestFolder();if(current)update();},leave,
    renamed(old,file){
      for(const r of rows.filter(r=>r.file===old)){
        if(!file)discard(r);else{r.file=file;r.path=file.name;clips.clear();draw();if(!$('convertPane').hidden)update();}
      }
    }};
}
