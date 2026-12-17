// 在隔离的内存文件系统中只读解包。引擎为 7z-wasm 1.2.0，许可见 vendor/7z。
// unRAR code may not be used to develop a RAR (WinRAR) compatible archiver.
import { check, crc32, PackError } from '../core/bytes.js';
import { unsafePath, readableName } from '../core/policy.js';

export const quota = Object.freeze({
  maxFiles:20000, one:128*1024*1024, total:256*1024*1024, count:3000
});

export function parseListing(lines) {
  const items=[];
  let active;
  function finish(){
    if (!active) return;
    const r=active;
    active=undefined;
    if (r.Folder==='+' || /^D|(?:^|\s)d[rwx-]/.test(r.Attributes||'')) return;
    check(items.length<quota.maxFiles,'LIMIT','目录超过 20,000 个文件，请使用整包还原。');
    const size=Number(r.Size), path=r.Path;
    const special=r['Symbolic Link'] || r['Hard Link'] || r['Copy Link'] ||
      r['Alternate Stream']==='+' || /(?:^|\s)[lbcps][rwx-]/.test(r.Attributes||'');
    let reason=unsafePath(path) || path.split('/').some(p=>p.trim()!==p || p.length>240)
      ? '路径异常' : special ? '链接或特殊文件' : '';
    if(!reason && (!/^\d+$/.test(r.Size) || !Number.isSafeInteger(size))) reason='大小未知';
    if(!reason && size>quota.one) reason='超过单项 128 MiB';
    if(!reason && (r['Split Before']==='+' || r['Split After']==='+')) reason='需要分卷';
    items.push({id:items.length,path:readableName(path),size:reason ? 0:size,reason,
      encrypted:r.Encrypted==='+',crc:/^[\dA-F]{8}$/i.test(r.CRC)?parseInt(r.CRC,16):null});
  }
  for(const raw of lines){
    const i=raw.indexOf(' = ');
    if(i<1) continue;
    const key=raw.slice(0,i), val=raw.slice(i+3);
    if(key==='Path'){finish();active=Object.create(null);}
    if(active && !(key in active)) active[key]=val;
  }
  finish();
  const seen=new Map();
  for(const e of items){
    const other=seen.get(e.path);
    if(other) other.reason=e.reason='包内路径重复';
    seen.set(e.path,e);
  }
  return items;
}

function guardWrites(FS,entries){
  const allowed=new Map(entries.map(e=>['/out/'+e.path,e.size]));
  const checkSize=(name,length)=>{
    check(allowed.has(name) && Number.isSafeInteger(length) && length>=0 && length<=allowed.get(name),
      'OUTPUT','解压输出超出所选范围，操作已停止。');
  };
  const write=FS.write,truncate=FS.truncate,allocate=FS.allocate;
  FS.write=function(s,buf,off,len,pos,...rest){
    if(FS.isFile(s.node.mode)) checkSize(s.path,(pos??s.position)+len);
    return write.call(FS,s,buf,off,len,pos,...rest);
  };
  FS.truncate=function(path,n){
    checkSize(typeof path==='string'?path:FS.getPath(path),n);
    return truncate.call(FS,path,n);
  };
  FS.allocate=function(s,p,n){
    if(FS.isFile(s.node.mode)) checkSize(s.path,p+n);
    return allocate.call(FS,s,p,n);
  };
  FS.symlink=()=>{throw new PackError('LINK','不允许建立链接。');};
}

export async function sevenJob(factory,job,progress=()=>{}){
  const {source,format,entries,password='',wasmBinary}=job;
  const type=({'7z':'7z','RAR 4':'Rar','RAR 5':'Rar5',ZIP:'zip',ZIP64:'zip'})[format];
  check(type,'TYPE','未识别的解包格式。');
  check(password.length<=512 && !password.includes('\0'),'PASSWORD','密码格式无效。');
  let words=0,errors='',done=0;
  const lines=[];
  const engine=await factory({
    ...(wasmBinary ? {wasmBinary}:{}),stdin:()=>null,
    print(line){
      if(!entries){
        words+=line.length+1;
        check(words<16*1024*1024,'LIMIT','目录过大，请使用整包还原。');
        lines.push(line);
      } else if(line.startsWith('- ') && done<entries.length) progress(++done,entries.length);
    },
    printErr(line){if(errors.length<6000) errors+=line+'\n';},
    quit:(code,err)=>{ if(code) throw err || new Error('exit'); }
  });
  const fs=engine.FS;
  const sources=job.volumes||[{engineName:'pack.'+(type.startsWith('Rar')?'rar':type),blob:source}];
  check(sources.length && sources.every(v=>/^pack\.(?:part\d+\.rar|r\d+|rar|7z|zip)$/.test(v.engineName)),'TYPE','不支持的分卷名称。');
  const input='/input/'+sources[0].engineName;
  fs.mkdir('/input');
  // 浏览器只挂载只读 Blob。Node 单测使用临时内存数据，不映射本机目录。
  if(sources[0].blob instanceof Uint8Array){
    for(const v of sources)fs.writeFile('/input/'+v.engineName,v.blob);
  }else fs.mount(engine.WORKERFS,{blobs:sources.map(v=>({name:v.engineName,data:v.blob}))},'/input');
  const args=[entries?'x':'l','-t'+type,'-sccUTF-8','-bd','-bsp0','-y'];
  if(password) args.push('-p'+password);
  if(entries){
    check(entries.length && entries.length<=quota.count,'LIMIT','一次最多提取 3,000 项。');
    let sum=0;
    for(const e of entries){
      check(!unsafePath(e.path) && !e.reason && Number.isSafeInteger(e.size) &&
        e.size>=0 && e.size<=quota.one,'ENTRY','资源名或大小不符合要求。');
      sum+=e.size;
    }
    check(sum<=quota.total,'LIMIT','所选资源超出批量限制。');
    fs.mkdir('/out');
    fs.writeFile('/pick.txt',new TextEncoder().encode(entries.map(e=>e.path).join('\n')+'\n'));
    guardWrites(fs,entries);
    args.push('-o/out','-ssc','-spd','-scsUTF-8','-bb1','-i@/pick.txt');
  }else args.push('-slt','-ba');
  args.push(input);
  let code;
  try {code=engine.callMain(args);}
  catch(e){ if(e instanceof PackError) throw e; code=e.status || 2; }
  if(code!==0){
    const message=errors+' '+lines.slice(-8).join(' ');
    if(/password|encrypted/i.test(message) || entries?.some(e=>e.encrypted))
      throw new PackError('PASSWORD',password?'密码不正确，或加密数据损坏。':'这个压缩包需要密码。');
    if(/memory|allocation/i.test(message)) throw new PackError('LIMIT','可用内存不足，请减少所选文件或先还原整包。');
    throw new PackError('EXTRACT',entries?'解压失败，请检查密码或压缩数据的完整性。':'无法读取目录，仍可尝试还原整包。');
  }
  if(!entries) return parseListing(lines);
  return entries.map(e=>{
    let data;
    try{
      let path='/out';
      for(const part of e.path.split('/')){
        path+='/'+part;
        check(!fs.isLink(fs.lstat(path).mode),'LINK','检测到链接，已停止。');
      }
      const stat=fs.lstat(path);
      check(fs.isFile(stat.mode) && stat.size===e.size,'SIZE','输出与目录信息不符。');
      data=fs.readFile(path);
    }catch(err){
      if(err instanceof PackError) throw err;
      throw new PackError('EXTRACT','未能完整读取选中的资源，未生成部分结果。');
    }
    check(e.crc==null || crc32(data)===e.crc,'CRC','资源 CRC32 校验失败。');
    fs.unlink('/out/'+e.path);
    return data;
  });
}
