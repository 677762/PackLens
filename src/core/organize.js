import { unsafePath } from './policy.js';
import { stem } from '../export/create.js';

export function planNames(rows,rule){
  const targets=new Map();
  const list=rows.map((row,i)=>{
    const old=row.file.name,base=stem(old),ext=old.slice(base.length);
    let name=old,issue='';
    if(rule.kind==='number'){
      if(!Number.isInteger(rule.start)||rule.start<0||rule.start>99999999||![1,2,3,4,5,6].includes(rule.width))issue='检查起始编号和位数';
      else name=rule.base+String(i+rule.start).padStart(rule.width,'0')+ext;
    }else if(rule.kind==='wrap'){
      name=rule.prefix+base+rule.suffix+ext;
    }else if(rule.kind==='replace'){
      if(!rule.find)issue='请输入要替换的文字';
      else name=base.replaceAll(rule.find,()=>rule.to)+ext;
    }else if(rule.kind==='ext'){
      const tail=rule.ext.trim().replace(/^\./,'');
      if(!/^[\p{L}\p{N}_+-]+(?:\.[\p{L}\p{N}_+-]+)*$/u.test(tail)||tail.length>64)issue='请输入有效后缀名';
      else name=base+'.'+tail;
    }else throw Error('请选择改名方式。');
    name=name.normalize('NFC');
    if(!issue&&(name.includes('/')||unsafePath(name)||name===ext))issue='名称为空、过长或含有非法字符';
    const line={name,issue,changed:old!==name};
    const key=(row.dir+'/'+name).toLowerCase();
    if(targets.has(key))line.issue=targets.get(key).issue='同一目录内重名';
    targets.set(key,line);
    return line;
  });
  return {list,count:list.filter(t=>t.changed).length,issue:list.find(t=>t.issue)?.issue};
}

// Hash only equal-length candidates. Indexes always refer to the original selection.
export async function groupCopies(rows,hash,signal){
  const sizes=new Map(),groups=new Map();
  for(const r of rows)sizes.set(r.file.size,(sizes.get(r.file.size)||0)+1);
  const candidates=rows.filter(r=>sizes.get(r.file.size)>1);
  const digests=new Map();
  for(const [i,r] of candidates.entries()){
    signal.throwIfAborted();
    const digest=await hash(r.file,i,candidates.length);
    signal.throwIfAborted();
    const key=r.file.size+'-'+digest;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(r);
    digests.set(r,digest);
  }
  return [...groups.values()].filter(g=>g.length>1).sort((a,b)=>
    b[0].file.size*(b.length-1)-a[0].file.size*(a.length-1)).map(group=>({group,hash:digests.get(group[0])}));
}
export function recyclePlan(groups,selected){
  const items=[],names=[],links=[];
  let size=0;
  for(const {group,hash} of groups){
    const keep=group.find(r=>!selected.has(r));
    if(!keep)throw Error('每组至少保留一份。');
    if(!group.some(r=>selected.has(r)))continue;
    const index=items.length;
    items.push(keep);names.push(hash);links.push(-1);
    for(const r of group)if(selected.has(r)){
      items.push(r);names.push(hash);links.push(index);size+=r.file.size;
    }
  }
  return {items,names,links,size};
}
