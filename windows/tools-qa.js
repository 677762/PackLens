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
    await click('target');await transfer('make');
    check($('makeList').childElementCount===1,'transfer');
    value('makeName','新建');
    value('otherFloor','100000');value('sysFloor','100000');
    await click('makeSubmit');check(state().includes('保护线'),'low space');
    value('otherFloor','20');value('sysFloor','120');
    await click('makeSubmit');check(state().includes('新建.png'),'make');
    await click('makeGo');
    check($('facts').textContent.includes('PNG')&&$('title').textContent==='新建.png','analyze');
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
    await click('module-make');await click('makeClear');
    drop();await wait(idle);value('makeName','拖放');
    await click('makeSubmit');check(state().includes('拖放.png'),'disk drop to pack');
    await click('module-analyze');await transfer('make');value('makeName','合并');
    check($('makeList').children.length===2,'mixed list');
    await click('makeSubmit');check(state().includes('合并.png'),'mixed disk and host files');
    await click('toggleFormats');check($('planFiles').children.length===6,'all formats');
    value('makeName','全部格式');await click('makeSubmit');
    check(state().includes('全部格式.mp4')&&state().includes('全部格式.zip'),'multiple outputs');
    await click('makeGo');check($('title').textContent==='全部格式.png','multiple handles');
    await click('module-make');await click('makeClear');drop();await wait(idle);
    check($('reuse').checked,'reuse original on drop');
    value('makeName','复用');await click('makeSubmit');check(state().includes('复用.mp4'),'reuse multiple');
    await click('makeGo');await click('module-make');await click('makeClear');
    await click('module-analyze');await transfer('make');
    check($('reuse').checked&&$('reuseLabel').textContent.includes('旧封面'),'verified old cover');
    value('makeName','换封面');await click('makeSubmit');check(state().includes('换封面.gif'),'replace cover');
    answer(true);
  }catch(e){answer(false,String(e)+' '+document.body.innerText.slice(0,1100));}
})();
