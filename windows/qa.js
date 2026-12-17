(async()=>{
  const log=[], $=id=>document.getElementById(id), status=()=>$('status').textContent;
  const idle=()=>!document.body.classList.contains('busy');
  const wait=async(fn,ms=20000)=>{
    const t=performance.now();
    while(!fn()){
      if(performance.now()-t>ms)throw Error("timeout "+status());
      await new Promise(resolve=>setTimeout(resolve,30));
    }
  };
  const check=(v,n)=>{if(!v)throw Error(n+' '+status());};
  const press=async(id,ms)=>{
    check(!$(id).disabled&&!$(id).hidden,id);$(id).click();await wait(idle,ms);log.push(status());
  };
  try{
    await wait(()=>idle()&&$('jobs').querySelector('.task'));
    log.push($('facts').innerText);
    await press('target');
    if($('jobCount').textContent==='1' && $('jobs').innerText.includes('locked.7z')){
      $('sendTo').value='verify';$('sendTo').dispatchEvent(new Event('change'));await wait(idle);
      const unlock=$('verifyPane').querySelector('[data-key=unlock]');
      check(!unlock.hidden,'protected archive cannot pass without password');
      for(const value of ['bad-password','test-code']){
        unlock.querySelector('input').value=value;unlock.querySelector('button').click();await wait(idle);
        check(!unlock.querySelector('input').value,'password retained');
        check(unlock.hidden===(value==='test-code'),'password retry status');
      }
      check($('verifyPane').querySelector('[data-key=state]').dataset.state==='pass','protected archive check');
      await press('module-analyze');
      $('unpack').click();
      const field=()=>$('directList').querySelector('input[type=password]');
      await wait(()=>field());
      const input=field();
      check($('directStart').disabled,'locked archive');
      input.value='bad-password';input.form.requestSubmit();
      await wait(()=>field() && field()!==input);
      check($('directStart').disabled,'wrong password');
      field().value='test-code';field().form.requestSubmit();
      await wait(()=>!$('directStart').disabled);
      $('directStart').click();await wait(()=>$('directStop').textContent==='完成');
      check(status().includes('已解包 1 份'),'password retry');
      log.push(status());$('directStop').click();await wait(idle);
      $('report').click();await press('exportReport');
    }else if($('facts').textContent.includes('GiB')){
      $('restore').click();
      await wait(()=>status().includes('%')&&!status().includes('0 /')&&!idle());
      $('cancel').click();await wait(idle);
      check(status().includes('取消 1'),'cancel');log.push(status());
      const t=performance.now();
      await press('retry',300000);
      log.push({copyMs:Math.round(performance.now()-t)});
      check(status().includes('已保存 1'),'retry');
    }else{
      const count=Number($('jobCount').textContent);
      for(let k=0;k<2;k++){
        await press('all');
        check(status().includes('已保存 '+count),$('issue').innerText);
      }
      $('toggle').click();
      await press('folderSave');
      check(status().includes('已提取'),'extract');
      await press('extract');check(status().includes('已保存'),'zip');
      await press('example');
      await wait(()=>$('display').querySelector('img')?.naturalWidth>0);
      await press('restore');check(status().includes('已保存 1'),'demo');
      await press('download');check(status().includes('已保存'),'image');
      $('report').click();log.push($('logs').innerText);
      await press('exportReport');check(status().includes('已保存'),'JSON');
      $('disks').click();
      await wait(()=>$('directDlg').open&&!$('directStart').disabled);
      check($('driveList').children.length>0,'drives');
      check($('directList').querySelectorAll('input:checked').length===4,'native plan');
      // The isolated QA directory can be on either the system or a data drive.
      const floors=[$('sysFloor'),$('otherFloor')],defaults=floors.map(f=>f.value);
      floors.forEach(f=>{f.value='100000';f.dispatchEvent(new Event('input'));});
      check($('directStart').disabled,'disk reserve');
      $('directStop').click();await wait(idle);
      await press('restore');
      check(status().includes('失败 1'),'restore reserve');
      $('disks').click();
      await wait(()=>$('directDlg').open && $('directList').querySelectorAll('input:checked').length===4);
      floors.forEach((f,i)=>{f.value=defaults[i];f.dispatchEvent(new Event('input'));});
      await wait(()=>!$('directStart').disabled);
      check(!$('directStart').disabled,'restored capacity');
      $('directStop').click();await wait(idle);
      $('unpack').click();
      await wait(()=>$('directStop').textContent==='完成' && $('directDlg').open);
      log.push($('directList').innerText,status());
      check(status().includes('已解包 4 份'),'direct');
      $('directStop').click();await wait(idle);
      check(!$('directDlg').open,'dialog closed');
      $('report').click();
      check($('logs').innerText.includes('已解包'),'unpack log');
      await press('exportReport');
    }
    window.chrome.webview.postMessage({op:'qa',data:JSON.stringify({ok:true,log})});
  }catch(e){
    window.chrome.webview.postMessage({op:'qa',data:JSON.stringify({ok:false,log,error:String(e),text:document.body.innerText.slice(0,1400)})});
  }
})();
