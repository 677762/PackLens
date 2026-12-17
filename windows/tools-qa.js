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
    $(id).value=text;$(id).dispatchEvent(new Event('input'));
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
    answer(true);
  }catch(e){answer(false,String(e)+' '+document.body.innerText.slice(0,1100));}
})();
