import { crc32, check } from '../core/bytes.js';
import { unsafePath } from '../core/policy.js';
import { quota } from '../engine/seven.js';

// 区分同名包，也处理大小写、Unicode 规范化和“同名文件与文件夹”的冲突。
function key(s){ return s.normalize('NFC').toLowerCase(); }
function claim(used,name,isFile) {
  let next=name;
  const cut=isFile && name.lastIndexOf('.')>0 ? name.lastIndexOf('.') : name.length;
  for(let i=2;used.has(key(next));i++) next=name.slice(0,cut)+' ('+i+')'+name.slice(cut);
  used.add(key(next));
  return next;
}
function filenameSpace(){
  const tree=new Map();
  return path=>{
    check(!unsafePath(path),'PATH','不能输出异常路径。');
    const parts=path.split('/');
    let prefix='';
    for(let i=0;i<parts.length;i++){
      const dir=tree.get(prefix)||{used:new Set(),children:new Map()};
      tree.set(prefix,dir);
      const part=parts[i],last=i===parts.length-1;
      if(last) return prefix+claim(dir.used,part,true);
      if(!dir.children.has(part)) dir.children.set(part,claim(dir.used,part,false));
      prefix+=dir.children.get(part)+'/';
    }
  };
}
export function planSelection(packs){
  const plan=[],reserve=filenameSpace(),roots=new Set();
  const selected=packs.filter(p=>p.chosen?.size);
  let size=0,count=0,renamed=0;
  for(const pack of selected){
    const root=selected.length>1?claim(roots,pack.archive.name.replace(/\.[^.]+$/u,''),false)+'/':'';
    const files=[];
    for(const entry of pack.session.entries){
      if(!pack.chosen.has(entry.id)) continue;
      check(!entry.reason && !unsafePath(entry.path) && entry.size<=quota.one,'PATH','所选条目中含有不能提取的项目。');
      const path=reserve(root+entry.path);
      if(path!==root+entry.path) renamed++;
      files.push({entry,path});
      size+=entry.size;
      count++;
    }
    plan.push({pack,files});
  }
  check(count>0,'SELECTION','请先勾选需要的文件。');
  check(count<=quota.count && size<=quota.total,'LIMIT','一次最多提取 3,000 项、合计 256 MiB。请分批勾选。');
  const base=selected.length>1?'PackLens':selected[0].archive.name.replace(/\.[^.]+$/u,'');
  return {plan,count,size,renamed,base:base+'-已提取'};
}

// 默认使用存储模式，新建包时尝试 Deflate。只保留更小的结果。
export function zipSink(compress=false){
  const parts=[],central=[],enc=new TextEncoder();
  let offset=0,length=0,count=0;
  return {
    async add(path,data){
      check(!unsafePath(path) && data instanceof Uint8Array,'PATH','无法输出此路径。');
      const raw=enc.encode(path),sum=crc32(data);
      check(raw.length<=65535 && offset+30+raw.length+data.length<4294967295,'LIMIT','超出 ZIP32 写入范围。');
      let body=new Blob([data]);
      if(compress&&data.length&&typeof CompressionStream==='function'){
        let codec;
        try{codec=new CompressionStream('deflate-raw');}catch{}
        if(codec){
          const packed=await new Response(body.stream().pipeThrough(codec)).blob();
          if(packed.size<body.size)body=packed;
        }
      }
      const buf=new Uint8Array(30), dir=new Uint8Array(46);
      const a=new DataView(buf.buffer), b=new DataView(dir.buffer);
      a.setUint32(0,0x04034b50,true); a.setUint16(4,20,true); a.setUint16(6,0x800,true);
      const now=new Date();
      a.setUint16(10,(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1),true);
      a.setUint16(12,((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate(),true);
      a.setUint32(14,sum,true);a.setUint16(8,body.size<data.length?8:0,true);a.setUint32(18,body.size,true);a.setUint32(22,data.length,true);
      a.setUint16(26,raw.length,true);
      b.setUint32(0,0x02014b50,true);b.setUint16(4,20,true);
      dir.set(buf.subarray(4),6);b.setUint32(42,offset,true);
      parts.push(buf,raw,body);
      central.push(dir,raw);
      length+=46+raw.length;
      offset+=30+raw.length+body.size;
      count++;
    },
    finish(){
      check(count>0 && count<65535,'LIMIT','无法写入空结果或过多文件。');
      const end=new Uint8Array(22),v=new DataView(end.buffer);
      v.setUint32(0,0x06054b50,true);v.setUint16(8,count,true);v.setUint16(10,count,true);
      v.setUint32(12,length,true);v.setUint32(16,offset,true);
      return new Blob([...parts,...central,end],{type:'application/zip'});
    }
  };
}
export async function folderSink(parent,base){
  let root,name;
  for(let n=1;n<10000;n++){
    name=n===1?base:base+' ('+n+')';
    try{await parent.getDirectoryHandle(name);}
    catch(e){
      if(e.name==='TypeMismatchError') continue;
      if(e.name!=='NotFoundError') throw e;
      root=await parent.getDirectoryHandle(name,{create:true});break;
    }
  }
  check(root,'FOLDER','无法新建提取目录。');
  return {
    async add(path,data){
      check(!unsafePath(path),'PATH','目标路径异常。');
      const parts=path.split('/'),leaf=parts.pop();
      let dir=root;
      for(const part of parts) dir=await dir.getDirectoryHandle(part,{create:true});
      let exists=true;
      try{await dir.getFileHandle(leaf);}
      catch(e){ if(e.name!=='NotFoundError') throw e; exists=false; }
      check(!exists,'EXISTS','目录中有同名文件，已停止以免覆盖。');
      const file=await dir.getFileHandle(leaf,{create:true}), w=await file.createWritable();
      try{await w.write(data);await w.close();}
      catch(e){await w.abort().catch(()=>{});throw e;}
    },
    finish(){return name;}
  };
}
export async function extractSelection(info,sink,signal,progress=()=>{}){
  let done=0;
  for(const {pack,files} of info.plan) {
    let start=0;
    while(start<files.length){
      signal?.throwIfAborted();
      let end=start+1,size=files[start].entry.size;
      while(end<files.length && size+files[end].entry.size<=48*1024*1024){
        size+=files[end].entry.size;end++;
      }
      const group=files.slice(start,end);
      progress(done,info.count,'解压',group[0].entry.path,pack);
      const values=await pack.session.extract(group.map(f=>f.entry),signal);
      check(values.length===group.length,'COUNT','文件数量不一致，已停止。');
      for(let i=0;i<group.length;i++){
        signal?.throwIfAborted();
        check(values[i]?.length===group[i].entry.size,'SIZE','文件长度不正确，已停止。');
        await sink.add(group[i].path,values[i]);
        values[i]=null;
        progress(++done,info.count,'保存',group[i].path,pack);
      }
      start=end;
      await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
  signal?.throwIfAborted();
  return sink.finish();
}
