import { $, node, bytes } from './explorer.js';
import { changedName, stem } from '../export/create.js';
import { writeTool, desktop } from './platform.js';
import { downloadFile } from '../export/download.js';

export function renameModule({run,progress,status,send,renamed,refresh}){
  let file,created;
  const copy=()=>!desktop||$('copyMode').checked;
  const target=()=>changedName(file.name,$('suffix').value);
  const dlg=$('confirmRename');
  function note(text,bad=false){
    $('renameNote').textContent=text;$('renameNote').classList.toggle('problem',bad);
  }
  function showName(id,base,tail){
    $(id).replaceChildren(document.createTextNode(base),node('strong',tail));
  }
  function update(){
    $('renameDone').hidden=true;created=null;
    $('oldCaption').textContent='当前文件名';$('newCaption').textContent=copy()?'副本文件名':'更改后';
    $('renameEmpty').hidden=!!file;
    $('renameView').hidden=$('renameClear').hidden=!file;
    $('renameOutput').hidden=!desktop||!copy();
    $('suffix').previousElementSibling.hidden=$('suffix').value.trim().startsWith('.');
    $('renameSubmit').lastChild.textContent=copy()?desktop?'另存副本':'下载副本':'原地更改后缀';
    $('renameSubmit').disabled=true;
    $('renameSize').textContent=file?bytes(file.size):'';
    note(!desktop?'网页版仅下载副本。原地改名请使用 Windows 版。':
      copy()?'保存到输出目录。同名自动编号。':'直接在原目录改名。若已有同名文件，将停止操作。');
    if(!file)return;
    const base=stem(file.name);
    showName('beforeName',base,file.name.slice(base.length));
    showName('afterName',base,'.…');
    if(!$('suffix').value.trim())return;
    try{
      const next=target();
      showName('afterName',base,next.slice(base.length));$('renameSubmit').disabled=false;
    }catch(e){note(e.message,true);}
  }
  function add(inputs,signal,settings={}){
    if(inputs.length!==1||inputs[0].path?.includes('/')||inputs[0].webkitRelativePath?.includes('/')){
      const msg='请一次拖入一个文件，不要拖入文件夹。';
      note(msg,true);throw Error(msg);
    }
    file=inputs[0].file||inputs[0];
    if(settings.suffix)$('suffix').value=settings.suffix;
    update();status('已选择 '+file.name);
  }
  async function apply(signal){
    const name=target(),old=file,original=!copy();
    $('renameDone').hidden=true;
    try{
      progress('正在更改后缀…');
      if(desktop){
        created=await writeTool('changeSuffix',[{file}],{name,inPlace:original},signal,n=>
          progress('另存副本 · '+bytes(n)+' / '+bytes(old.size),n/Math.max(1,old.size)));
      }else{
        downloadFile({name,blob:old});created={name,file:new File([old],name)};
      }
      const text=(original?'已改名为 ':desktop?'已另存为 ':'已请求下载 ')+created.name;
      if(original){
        file=created.file;
        await renamed(old,file);
        $('oldCaption').textContent='原文件名';$('newCaption').textContent='当前文件名';
        $('renameSubmit').disabled=true;
        $('suffix').value='';$('suffix').previousElementSibling.hidden=false;
      }
      $('renamedName').textContent=text;$('renameDone').hidden=false;$('renameGo').hidden=!created.file;
      note('文件内容未改变。');status(text);
    }catch(e){note(e.name==='AbortError'?'已取消。':e.message,e.name!=='AbortError');throw e;}
  }
  $('copyRow').hidden=!desktop;
  $('copyMode').onchange=update;
  $('suffix').oninput=()=>{update();status(file?'已选择 '+file.name:'请先选择文件。');};
  $('suffix').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$('renameSubmit').click();};
  for(const b of $('presets').children)b.onclick=()=>{$('suffix').value=b.textContent;$('suffix').oninput();};
  $('renameBrowse').onclick=()=>$('choose').click();
  $('renameClear').onclick=()=>{file=null;update();refresh();status('已移除文件。');};
  $('renameSubmit').onclick=()=>{
    if(copy())return run(apply);
    $('confirmNames').textContent=file.name+'  →  '+target();
    dlg.showModal();
  };
  $('cancelRename').onclick=()=>dlg.close();
  $('applyRename').onclick=()=>{dlg.close();run(apply);};
  $('renameGo').onclick=()=>send('analyze',created?.file);
  update();
  return {id:'rename',title:'更改后缀名',icon:'rename',panel:'renamePane',output:'renameOutput',
    hint:'每次处理一个文件',single:true,importItems:add,renamed(old){if(file===old){file=null;update();}}};
}
