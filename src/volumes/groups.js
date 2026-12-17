import { unsplit } from './spanned.js';
import { check, readRange } from '../core/bytes.js';
import { signatureOf } from '../formats/signatures.js';
import { zip } from '../formats/zip.js';
import { rar } from '../restore/containers.js';
import { outputName, recover } from '../restore/detect.js';
import { scanFile } from '../restore/scan.js';

function spec(name){
  let m=name.match(/^(.+)\.(zip|7z)\.(\d{3,})$/i);
  if(m)return [m[2].toLowerCase()+'.001',m[1],Number(m[3])];
  m=name.match(/^(.+)\.part(\d+)\.rar$/i);
  if(m)return ['part',m[1],Number(m[2])];
  m=name.match(/^(.+)\.z(\d{2,})$/i);
  if(m)return ['z',m[1],Number(m[2])];
  m=name.match(/^(.+)\.r(\d{2,})$/i);
  if(m)return ['r',m[1],Number(m[2])+2];
  m=name.match(/^(.+)\.(zip|rar)$/i);
  if(m)return [m[2].toLowerCase()==='zip'?'z':'r',m[1],m[2].toLowerCase()==='zip'?Infinity:1];
}

export function groupInputs(inputs){
  const groups=new Map(),list=[];
  for(const input of inputs){
    const file=input.file||input;
    const path=(input.path||file.webkitRelativePath||file.name).replaceAll('\\','/');
    const parts=spec(file.name);
    const single={path,files:[file],kind:'single'};
    if(!parts){list.push(single);continue;}
    const [kind,base,number]=parts;
    const key=path.slice(0,path.lastIndexOf('/')+1)+'\0'+kind+'\0'+base.toLowerCase();
    if(!groups.has(key)){
      const group={kind,base,path,parts:[]};
      list.push(group);groups.set(key,group);
    }
    groups.get(key).parts.push({file,number,path});
  }
  return list.flatMap(g=>{
    if(!g.parts)return g;
    const {parts,kind}=g;
    parts.sort((a,b)=>a.number-b.number);
    const isMain=p=>kind==='z' && p.number===Infinity || kind==='r' && p.number===1;
    if(parts.every(isMain))return parts.map(({file,path})=>({files:[file],kind:'single',path}));
    g.files=parts.map(p=>p.file);
    g.path=parts[0].path;
    if(kind==='z' && !isMain(parts.at(-1)))g.issue='缺少结尾分卷 '+g.base+'.zip';
    const suffix=i=>kind==='part'?'.part'+i+'.rar':kind==='z'?'.z'+String(i).padStart(2,'0'):
      kind==='r'?i===1?'.rar':'.r'+String(i-2).padStart(2,'0'):'.'+kind.split('.')[0]+'.'+String(i).padStart(3,'0');
    g.next=g.base+suffix(parts.length+1);
    for(const [i,p] of parts.entries()){
      if(i && p.number===parts[i-1].number){g.issue='分卷编号重复，无法安全排序。';break;}
      if(p.number!==i+1 && !(kind==='z' && p.number===Infinity)){
        g.issue='缺少分卷或编号错误，请检查 '+g.base+suffix(i+1);break;
      }
      if(!p.file.size){g.issue='空分卷 '+p.file.name;break;}
    }
    delete g.parts;
    return g;
  });
}

async function rarSet(group,signal){
  const {files,kind,base}=group;
  let format,previous,bytes=0;
  const volumes=[];
  const root=outputName(base+'.rar','rar').slice(0,-4);
  for(const [i,file] of files.entries()){
    signal?.throwIfAborted();
    const fmt=signatureOf(await readRange(file,0,Math.min(8,file.size)));
    check(['RAR 4','RAR 5'].includes(fmt) && (!format||format===fmt),'SPLIT','RAR 分卷格式不同或文件头损坏。');
    format=fmt;
    const vol={files:0};
    const a=await rar(file,0,fmt,signal,{vol});
    check(!a.encrypted && vol.more!==undefined,'SPLIT','无法确认加密目录的分卷顺序，请使用原工具。');
    check((vol.index===undefined || vol.index===i) && !(vol.first && i!==0),'SPLIT','RAR 内部卷号与文件名顺序不符。');
    check(Boolean(vol.before)===Boolean(previous?.after),'SPLIT','RAR 相邻卷的数据衔接不符。');
    if(i<files.length-1)check(vol.more,'SPLIT','RAR 结束卷之后还有多余的分卷。');
    else check(!vol.more && !vol.after,'SPLIT','缺少后续分卷，请检查 '+group.next);
    previous=vol;
    const suffix=kind==='part'?'.part'+(i+1)+'.rar':i?'.r'+String(i-1).padStart(2,'0'):'.rar';
    volumes.push({name:root+suffix,engineName:'pack'+suffix,blob:file});
    bytes+=file.size;
  }
  return {format,ext:'rar',name:root+'.rar',start:0,end:bytes,size:bytes,volumes,
    proof:'已核对 '+files.length+' 个 RAR 卷的头、顺序与结束标记。按原卷保存，提取时校验内容。'};
}
export async function inspectGroup(group,options={}){
  const {files,kind,base}=group;
  check(!group.issue,'SPLIT',group.issue);
  if(kind==='single')return scanFile(files[0],options);
  if(kind==='r'||kind==='part')return {archives:[await rarSet(group,options.signal)]};
  const joined=new Blob(files);
  const isZip=kind!=='7z.001';
  let blob=joined,adjusted=false,prefix;
  if(isZip) {
    const e=await zip.probe({file:joined,head:new Uint8Array()});
    check(e,'SPLIT','缺少后续分卷或 ZIP 目录损坏，请检查 '+group.next);
    if(kind==='z' || e.disk>0 && e.disk!==65535) {
      ({blob,prefix}=await unsplit(files,joined,e,options.signal));adjusted=true;
    }
  }
  if(!adjusted){
    check(files.slice(0,-1).every(f=>f.size===files[0].size) && files.at(-1).size<=files[0].size,
      'SPLIT','数字分卷长度不一致，可能有下载不完整的卷。');
  }
  let a;
  try{a=await recover(blob,options);}
  catch(e){
    if(e.code==='7Z')check(false,'SPLIT',e.message+' 请检查 '+group.next);
    throw e;
  }
  check(a.found && a.start===0 && a.ext===(isZip?'zip':'7z'),'SPLIT','所选卷无法组成完整压缩包。');
  a.name=outputName(base+'.'+a.ext,a.ext);a.end=joined.size;
  a.adjusted||=adjusted;if(prefix)a.prefix=prefix;
  a.proof=files.length+' 卷，'+(adjusted?'已重建跨卷目录偏移。':'')+a.proof;
  return {archives:[a]};
}
