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
    if($('facts').textContent.includes('GiB')){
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
    }
    window.chrome.webview.postMessage({op:'qa',data:JSON.stringify({ok:true,log})});
  }catch(e){
    window.chrome.webview.postMessage({op:'qa',data:JSON.stringify({ok:false,log,error:String(e),text:document.body.innerText.slice(0,1400)})});
  }
})();
