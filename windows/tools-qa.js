// Only used by scripts/windows.mjs --tools with fresh, isolated fixtures.
(async()=>{
  const $=id=>document.getElementById(id),log=[],state=()=>$('status').textContent;
  const check=(v,label)=>{if(!v)throw Error(label+' · '+state());};
  async function wait(fn){
    const start=Date.now();
    while(!fn()){
      if(Date.now()-start>18000)throw Error('timeout · '+state());
      await new Promise(r=>setTimeout(r,30));
    }
  }
  const idle=()=>!document.body.classList.contains('busy');
  async function click(id){
    const b=$(id);check(!b.disabled&&!b.closest('[hidden]'),id);
    b.click();await wait(idle);log.push(id+' '+state());
  }
  function value(id,text){
    $(id).value=text;$(id).dispatchEvent(new Event('input',{bubbles:true}));
  }
  async function transfer(to){
    $('sendTo').value=to;$('sendTo').dispatchEvent(new Event('change'));await wait(idle);
    check(!$(to+'Pane').hidden,to);
  }
  function answer(ok,error){window.chrome.webview.postMessage({op:'qa',data:JSON.stringify({ok,log,error})});}
  try{
    await wait(()=>idle()&&$('jobCount').textContent==='1');
    check($('title').textContent==='trial.v1.dat','unexpected test input');
    await transfer('assist');
    check($('assistPane').textContent.includes('建议 .zip'),'suffix');
    check($('assistPane').textContent.includes('校验通过'),'assistant');
    await transfer('verify');
    check($('verifyPane').querySelector('output').textContent.length===64,'archive hash');
    await click('module-compress');
    await wait(()=>$('destination').textContent.includes('Compressed'));
    check($('target').title.endsWith('PackLens\\Compressed'),'suggested compression folder');
    await click('module-convert');
    await wait(()=>$('destination').textContent.includes('Pictures'));
    check($('target').title.endsWith('PackLens\\Pictures'),'suggested image folder');
    await click('module-analyze');
    check($('destination').textContent==='选择输出目录','output suggestion isolated');
    await click('target');await transfer('make');
    check($('makeList').childElementCount===1,'transfer');
    value('makeName','新建');
    value('otherFloor','100000');value('sysFloor','100000');
    await click('makeSubmit');check(state().includes('保护线'),'low space');
    value('otherFloor','20');value('sysFloor','120');
    await click('makeSubmit');check(state().includes('新建.png'),'make');
    check($('checkSummary').textContent.includes('校验通过 1 / 1'),'auto check '+$('planFiles').textContent);
    await click('makeGo');
    check($('facts').textContent.includes('PNG')&&$('title').textContent==='新建.png','analyze');
    await transfer('verify');
    const inside=$('verifyPane').querySelector('output').textContent;
    $('verifyPane').querySelector('[data-key=whole]').click();await wait(idle);
    check(inside.length===64&&$('verifyPane').querySelector('output').textContent!==inside,'raw file hash');
    await click('module-analyze');
    await click('restore');check(state().includes('已保存 1'),'restore');
    $('unpack').click();await wait(()=>$('directStop').textContent==='完成');
    check(state().includes('已解包 2'),'unpack');$('directStop').click();await wait(idle);
    await click('module-make');
    check($('makeName').value==='新建','persistent make');
    await click('format-png');check($('makeSubmit').disabled,'empty output selection');
    await click('format-zip');await click('makeSubmit');check(state().includes('新建 (2).zip'),'numbered ZIP');
    await click('makeClear');await click('format-zip');await click('format-png');await click('module-analyze');
    $('jobs').querySelector('button').click();await wait(idle);await transfer('rename');
    value('suffix','bak');await click('renameSubmit');await click('cancelRename');
    check(!$('confirmRename').open,'confirm cancelled');
    await click('renameSubmit');await click('applyRename');check(state().includes('同名'),'collision');
    value('suffix','txt');await click('copyMode');await click('renameSubmit');check(state().includes('trial.v1.txt'),'copy');
    await click('copyMode');value('suffix','.zip');
    await click('renameSubmit');await click('applyRename');check(state().includes('trial.v1.zip'),'rename');
    await click('renameGo');check($('title').textContent==='trial.v1.zip','inspect renamed');
    await transfer('make');check($('reuse').checked,'reuse zip');
    value('makeName','原包');await click('makeSubmit');check(state().includes('原包.png'),'wrap');
    await click('makeGo');await click('restore');check(state().includes('已保存 1'),'restore original');
    // Exercise the WebView File-object path, not the launch ID shortcut.
    await click('module-rename');
    let physical;
    const picker=document.createElement('input');picker.id='qaPick';picker.type='file';document.body.append(picker);
    function drop(){
      const transfer=new DataTransfer();
      transfer.items.add(physical);
      window.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));
    }
    picker.onchange=()=>{physical=picker.files[0];drop();};
    window.chrome.webview.postMessage({op:'qa-file'});
    await wait(()=>physical&&idle());
    check($('beforeName').textContent==='trial.v1.zip','file drop');
    value('suffix','bin');await click('copyMode');await click('renameSubmit');
    check(state().includes('trial.v1.bin'),'drop to copy');
    await click('module-assist');drop();await wait(idle);
    check($('assistPane').querySelector('[data-key=state]').dataset.state==='pass','physical file verification');
    await click('module-make');await click('makeClear');
    drop();await wait(idle);value('makeName','拖放');
    await click('makeSubmit');check(state().includes('拖放.png'),'disk drop to pack');
    await click('module-analyze');await transfer('make');value('makeName','合并');
    check($('makeList').children.length===2,'mixed list');
    await click('makeSubmit');check(state().includes('合并.png'),'mixed disk and host files');
    await click('toggleFormats');check($('planFiles').children.length===6,'all formats');
    value('makeName','全部格式');await click('makeSubmit');
    check(state().includes('全部格式.mp4')&&state().includes('全部格式.zip'),'multiple outputs');
    check($('planFiles').querySelectorAll('[data-state=pass]').length===6,'auto check '+$('planFiles').textContent);
    await click('makeGo');check($('title').textContent==='全部格式.png','multiple handles');
    await click('module-make');await click('makeClear');drop();await wait(idle);
    check($('reuse').checked,'reuse original on drop');
    value('makeName','复用');await click('makeSubmit');check(state().includes('复用.mp4'),'reuse multiple');
    check($('planFiles').querySelectorAll('[data-state=pass]').length===6,'check reused '+$('planFiles').textContent);
    await click('makeGo');await click('module-make');await click('makeClear');
    await click('module-analyze');await transfer('make');
    check($('reuse').checked&&$('reuseLabel').textContent.includes('旧封面'),'verified old cover');
    value('makeName','换封面');await click('makeSubmit');check(state().includes('换封面.gif'),'replace cover');
    check($('planFiles').querySelectorAll('[data-state=pass]').length===6,'check covers '+$('planFiles').textContent);
    await click('module-convert');
    const c=document.createElement('canvas');c.width=160;c.height=80;
    const ctx=c.getContext('2d');ctx.fillStyle='#417fff';ctx.fillRect(0,0,80,80);
    const raw=b64=>Uint8Array.from(atob(b64),x=>x.charCodeAt(0));
    physical=new File([raw(c.toDataURL().split(',')[1])],'透明测试.dat');
    drop();await wait(idle);
    check($('picCount').textContent==='1 张','image import '+$('picResult').textContent);
    await wait(()=>$('picAfter').naturalWidth>0);
    await click('picMany');$('picOthers').open=true;$('picAdvanced').open=true;
    value('picEdge','96');
    const targets=Array.from(document.querySelectorAll('input[name=pictureFormat]'));
    for(const b of targets)if(!b.checked)b.click();
    log.push('formats '+targets.map(b=>b.value).join(','));
    await click('picStart');
    check(state().includes('已校验并保存 '+targets.length+' 张'),'images '+$('picList').innerText);
    await click('picClear');
    physical=new File([raw('R0lGODlhAgACAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBCgABACwAAAAAAgACAIEAAP8AAAAAAAAAAAAIBgABCAQQEAA7')],'动图.gif');
    drop();await wait(idle);
    check($('picShow').value==='mp4'&&$('picMotion').hidden,'auto MP4 '+$('picAdvice').textContent);
    $('picCycles').value='3';$('picCycles').dispatchEvent(new Event('change'));
    await wait(()=>$('picVideo').readyState>=2||$('picOut').classList.contains('problem'));
    check(Math.abs($('picVideo').duration-0.6)<0.001,'movie '+$('picOut').textContent);
    await click('picStart');check(state().includes('保存 1 份')&&$('picList').textContent.includes('动图.mp4'),'movie save '+$('picList').textContent);
    await click('picStart');check($('picList').textContent.includes('动图 (2).mp4'),'movie conflict');
    document.querySelector('[name=pictureFormat][value=png]').click();
    check(!$('picMotion').hidden&&$('picStart').disabled,'animation consent');
    await click('picFirst');
    await click('picStart');
    check(state().includes('保存 1 张'),'first frame');
    await click('picStart');
    check($('picList').textContent.includes('动图 (2).png'),'image conflict');
    await click('picClear');
    window.chrome.webview.postMessage({op:'qa-file',name:'video'});
    await wait(()=>physical?.name==='动图.mp4'&&idle());
    check($('picShow').value==='gif'&&!$('clipOptions').hidden,'MP4 import '+$('picResult').textContent);
    value('clipStart','0.5');value('clipEnd','0.3');
    check($('picStart').disabled,'invalid clip');
    value('clipStart','0.1');value('clipEnd','0.5');
    await wait(()=>$('picAfter').naturalWidth||$('picOut').classList.contains('problem'));
    check($('picOut').textContent.includes('0.4 秒'),'GIF preview '+$('picOut').textContent);
    await click('picStart');
    check(state().includes('保存 1 份')&&$('picList').textContent.includes('动图.gif'),'GIF save '+$('picList').textContent);
    await click('picStart');check($('picList').textContent.includes('动图 (2).gif'),'GIF conflict');
    await click('picClear');
    const batch=new DataTransfer();
    for(const name of ['相册 A.png','相册 B.png'])batch.items.add(new File([raw(c.toDataURL().split(',')[1])],name));
    window.dispatchEvent(new DragEvent('drop',{dataTransfer:batch,bubbles:true,cancelable:true}));
    await wait(idle);
    check($('picCount').textContent==='2 张','batch import');
    document.querySelector('[name=pictureFormat][value=jpg]').click();
    await click('picMany');document.querySelector('[name=pictureFormat][value=png]').click();
    await click('picStart');check(state().includes('已校验并保存 4 张'),'batch export');
    await click('module-compress');
    const mixed=new DataTransfer();
    const testCanvas=document.createElement('canvas');testCanvas.width=480;testCanvas.height=300;
    const painter=testCanvas.getContext('2d'),rgb=painter.createImageData(480,300);
    for(let i=0;i<rgb.data.length;i+=4)rgb.data.set([(i/4)%233,i%181,i%247,255],i);
    painter.putImageData(rgb,0,0);
    mixed.items.add(new File([raw(testCanvas.toDataURL().split(',')[1])],'配图.png'));
    mixed.items.add(new File(['xyz'.repeat(12000)],'文字.txt'));
    window.dispatchEvent(new DragEvent('drop',{dataTransfer:mixed,bubbles:true,cancelable:true}));
    await wait(idle);
    document.querySelector('[name=shMode][value=target]').click();
    value('shUnit','KB');value('shNumber','18');
    await click('shStart');
    check(state().includes('已保存 2 份'),'mixed '+$('shList').textContent);
    await click('shClear');
    window.chrome.webview.postMessage({op:'qa-file',name:'bulk'});
    await wait(()=>physical?.name==='bulk.txt'&&idle());
    document.querySelector('[name=shMode][value=target]').click();
    value('shNumber','0.001');
    await click('shStart');
    check($('shList').textContent.includes('超出目标'),'rejected oversize ZIP '+$('shList').textContent);
    document.querySelector('[name=shMode][value=normal]').click();
    await click('shStart');
    check($('shList').textContent.includes('bulk.txt-压缩.zip'),'native ZIP '+$('shList').textContent);
    await click('shClear');
    if(window.testVideo){
      window.chrome.webview.postMessage({op:'qa-file',name:'compress'});
      await wait(()=>physical?.name==='compression.mp4'&&idle());
      check($('shSample'),'video import '+$('shResult').textContent);
      document.querySelector('[name=shMode][value=target]').click();
      value('shNumber','1');
      await click('shSample');
      check($('shAfter').querySelector('video'),'sample '+$('shResult').textContent);
      await wait(()=>$('shAfter').querySelector('video').readyState>=2);
      $('shStart').click();
      await wait(()=>!idle());
      $('cancel').click();await wait(idle);
      check($('shResult').textContent.includes('已停止'),'cancelled video');
      await click('shStart');
      check($('shList').textContent.includes('compression-压缩.mp4'),'compress '+$('shList').textContent);
      await click('shStart');
      check($('shList').textContent.includes('compression-压缩 (2).mp4'),'video conflict '+$('shList').textContent);
    }
    picker.multiple=true;
    let seq=0;
    picker.onchange=()=>{
      seq++;
      const transfer=new DataTransfer();
      for(const f of picker.files)transfer.items.add(f);
      window.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));
    };
    async function ingest(name){
      const old=seq;picker.value='';
      window.chrome.webview.postMessage({op:'qa-file',name});
      await wait(()=>seq!==old&&idle());
    }
    await click('module-batch');await ingest('names');await ingest('one');
    check($('bnList').children.length===3,'batch size');
    value('bnBase','占用_');await click('bnApply');await click('opOK');
    check($('bnResult').textContent.includes('占用')&&$('bnUndo').hidden,'collision');
    value('bnBase','已命名_');await click('bnApply');await click('opOK');
    check(!$('bnUndo').hidden,'rename');
    await click('bnUndo');await click('opOK');
    check($('bnUndo').hidden&&$('bnResult').textContent.includes('已恢复 3'),'undo');
    await click('module-duplicates');await ingest('names');
    check($('duList').querySelectorAll('input').length===2&&$('duApply').disabled,'content groups');
    await click('duPick');
    check($('duList').querySelectorAll('input:disabled').length===1,'keep one');
    await click('duApply');await click('opCancel');
    check(!$('opConfirm').open&&!$('duApply').disabled,'cancel recycle');
    if(window.testRecycle){
      await click('duApply');await click('opOK');
      check($('duResult').textContent.includes('已移入回收站 1'),'recycle');
    }
    await click('module-parts');await ingest('one');
    value('ptValue','5');value('ptUnit','KB');await click('ptApply');
    check($('ptResult').textContent.includes('已保存 3'),'split');
    await ingest('parts');
    check($('ptJoin').getAttribute('aria-pressed')==='true','auto join');
    await click('ptApply');await click('ptApply');
    check($('ptResult').textContent.includes('核对 A (2).txt'),'join conflict');
    await click('ptClear');await ingest('bad');await click('ptApply');
    check($('ptResult').textContent.includes('校验失败'),'bad part');
    answer(true);
  }catch(e){answer(false,String(e)+' '+document.body.innerText.slice(0,1100));}
})();
