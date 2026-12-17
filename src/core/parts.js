import { unsafePath } from './policy.js';
import { fingerprint } from './verify.js';

export const suffix='.packlens.json';
export function partName(name,i){return name+'.'+String(i+1).padStart(3,'0');}
function checkName(name){
  if(typeof name!=='string'||name.length>225||unsafePath(name)||name.includes('/')||name!==name.normalize('NFC'))
    throw Error('原文件名过长或不安全，请换一个简短名称。');
}
export function chunkBytes(value,unit){
  const n=Math.floor(value*({KB:1000,MB:1000000,GB:1000000000})[unit]+1e-7);
  if(!Number.isSafeInteger(n)||n<1000||n>1e12)throw Error('请填写有效大小，最小 1 KB。');
  return n;
}
// Suggest an easy-to-read size that produces a handful of pieces.
export function suggestChunk(size){
  const half=Math.max(1000,Math.floor(size/2));
  const power=10**Math.floor(Math.log10(half));
  const bytes=([5,2,1].find(n=>n*power<=half)||1)*power;
  const unit=bytes>=1e9?'GB':bytes>=1e6?'MB':'KB';
  return {unit,value:bytes/({KB:1e3,MB:1e6,GB:1e9})[unit]};
}
export function splitPlan(file,chunk){
  checkName(file.name);
  if(!Number.isSafeInteger(chunk)||chunk<1000||chunk>1e12)throw Error('分片大小无效。');
  if(!Number.isSafeInteger(file.size)||file.size<=1000)throw Error('文件太小。请选择大于 1 KB 的文件。');
  const count=Math.ceil(file.size/chunk);
  if(count<2)throw Error('原文件比每片上限小或相等，请调小每片大小。');
  if(count>999)throw Error('分片超过 999 份，请调大每片大小。');
  return {name:file.name,size:file.size,chunk,count};
}
export async function joinPlan(files){
  const manifests=files.filter(f=>f.name.endsWith(suffix));
  if(manifests.length!==1)throw Error('请同时添加一份 .packlens.json 校验清单和对应的所有分片。');
  const manifest=manifests[0];
  if(manifest.size>131072)throw Error('校验清单过大。');
  let data;
  try{data=JSON.parse(await manifest.text());}catch{throw Error('校验清单无法读取。');}
  const valid=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
  if(data?.format!=='PackLens/1'||!Number.isSafeInteger(data.size)||data.size<1||
     !Array.isArray(data.hashes)||!data.hashes.every(valid)||!valid(data.sha256))
    throw Error('校验清单不完整或格式不正确。');
  const plan=splitPlan(data,data.chunk);
  if(manifest.name!==plan.name+suffix||plan.count!==data.hashes.length)throw Error('清单名称或分片数量不符。');
  const byName=new Map(files.map(f=>[f.name,f]));
  if(byName.size!==files.length)throw Error('分片重复，请只选择一组文件。');
  const parts=data.hashes.map((_,i)=>{
    const name=partName(plan.name,i),file=byName.get(name);
    if(!file)throw Error('缺少分片 · '+name);
    if(file.size!==Math.min(plan.chunk,plan.size-i*plan.chunk))throw Error('分片大小不符 · '+name);
    return file;
  });
  if(files.length!==plan.count+1)throw Error('包含无关文件，请只选择一组分片和校验清单。');
  return {...plan,parts,hashes:data.hashes,sha256:data.sha256};
}
export async function browserParts(plan,file,signal,tick){
  if(plan.size>256*1024*1024)throw Error('超过 256 MiB，请使用桌面版分割合并。');
  const {name,size,chunk,count}=plan,volumes=[],hashes=[];
  for(let i=0;i<count;i++){
    const part=file?file.slice(i*chunk,(i+1)*chunk):plan.parts[i];
    const hash=await fingerprint(part,{signal});
    if(!file&&hash!==plan.hashes[i])throw Error('分片校验失败 · '+part.name);
    hashes.push(hash);volumes.push({name:partName(name,i),blob:part});tick((i+1)/(count+1));
  }
  const blob=file||new Blob(plan.parts),sha256=await fingerprint(blob,{signal});
  if(!file){
    if(sha256!==plan.sha256)throw Error('整体 SHA-256 不符。');
    return {blob,name,sha256};
  }
  const data=JSON.stringify({format:'PackLens/1',name,size,chunk,hashes,sha256});
  volumes.push({name:name+suffix,blob:new Blob([data],{type:'application/json'})});
  return {volumes,name,size,sha256};
}
