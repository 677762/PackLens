import { fileKind, preview } from '../viewers/preview.js';
export function $(id){return document.getElementById(id);}
export function node(tag,text,cls){
  const el=document.createElement(tag);
  if(text!==undefined)el.textContent=text;
  if(cls)el.className=cls;
  return el;
}
export function icon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('class','ic');svg.setAttribute('aria-hidden','true');
  const use=document.createElementNS(svg.namespaceURI,'use');
  use.setAttribute('href','#i-'+name);svg.append(use);return svg;
}
// Match the decimal units people enter for attachment size limits.
export function decimalBytes(value){
  if(value<1000)return value+' B';
  const unit=value>=1e9?'GB':value>=1e6?'MB':'KB';
  const n=value/({GB:1e9,MB:1e6,KB:1e3})[unit];
  return Number(n.toFixed(n<10?2:1))+' '+unit;
}

export function bytes(n){
  let i=0;
  while(n>=1024 && i<4){i++;n/=1024;}
  return n.toFixed(i===0?0:i>=3?2:1)+' '+['B','KiB','MiB','GiB','TiB'][i];
}
export function category(path){
  const type=fileKind(path);
  if(['png','jpeg','gif','webp'].includes(type))return 'image';
  if(['mp3','ogg','wav'].includes(type))return 'audio';
  return type==='json'?'text':type;
}
export function eligible(p,e){return !e.reason && (!e.encrypted || !!p.password);}
export function filterEntries(items,prefix='',query='',type='',sort=''){
  const q=query.toLowerCase().trim();
  const result=items.filter(e=>e.path.startsWith(prefix)&&(!q||e.path.toLowerCase().includes(q))&&(!type||category(e.path)===type));
  if(sort==='name')result.sort((a,b)=>a.path.localeCompare(b.path,'zh-Hans',{numeric:true}));
  else if(sort)result.sort((a,b)=>sort==='big'?b.size-a.size:a.size-b.size);
  return result;
}
export function folders(items,prefix){
  const set=new Set();
  for(const e of items){
    if(!e.path.startsWith(prefix) || e.reason==='路径异常')continue;
    const i=e.path.indexOf('/',prefix.length);
    if(i>0)set.add(e.path.slice(0,i+1));
  }
  return [...set].sort();
}

// A window of rows, plus one screenful of overscan. No decoded image cache across folders.
export class Explorer {
  constructor(changed,select,activate){
    this.activate=activate;
    this.changed=changed;this.select=select;this.grid=false;this.p=null;this.items=[];this.prefix='';
    this.opened=new Set();
    $('entries').onscroll=()=>this.render(false);
    new ResizeObserver(()=>this.render(true)).observe($('entries'));
    for(const key of ['query','filter','sort'])$(key).oninput=()=>this.filter();
    for(const key of ['rows','grid'])$(key).onclick=()=>{
      this.grid=key==='grid';
      $('rows').setAttribute('aria-pressed',!this.grid);$('grid').setAttribute('aria-pressed',this.grid);
      this.filter();
    };
    $('toggle').onchange=()=>{
      for(const e of this.items)if(eligible(this.p,e))$('toggle').checked?this.p.chosen.add(e.id):this.p.chosen.delete(e.id);
      this.changed();
    };
  }
  attach(p){
    this.cancel();this.p=p;this.prefix='';this.opened.clear();
    $('query').value=$('sort').value=$('filter').value='';
    this.tree();this.filter();
  }
  tree(){
    const el=$('tree');el.replaceChildren();
    $('treePanel').hidden=!this.p?.session;
    if(!this.p?.session)return;
    const items=this.p.session.entries, frag=document.createDocumentFragment();
    const path=this.prefix.split('/').filter(Boolean);
    const row=(prefix,depth,leaf)=>{
      const b=node('button');b.title=prefix||'全部资源';
      b.setAttribute('aria-pressed',prefix===this.prefix);
      b.style.paddingLeft=(8+Math.min(6,depth)*13)+'px';
      b.append(icon(prefix?'folder':'box'),node('span',leaf||'全部资源'));
      b.onclick=()=>{this.prefix=prefix;this.tree();this.filter();};
      frag.append(b);
    };
    row('',0);
    for(let i=0;i<path.length;i++)row(path.slice(0,i+1).join('/')+'/',i+1,path[i]);
    const children=folders(items,this.prefix);
    let top=0;
    const extend=()=>{
      const end=Math.min(top+150,children.length);
      for(;top<end;top++)row(children[top],path.length+1,children[top].slice(this.prefix.length,-1));
      if(top<children.length){
        const more=node('button','更多文件夹…','plain');
        more.onclick=()=>{more.remove();extend();};frag.append(more);
      }
      el.append(frag);
    };
    extend();
  }
  filter(){
    const session=this.p?.session;
    this.items=filterEntries(session?.entries||[],this.prefix,$('query').value,$('filter').value,$('sort').value);
    $('count').textContent=session?this.items.length.toLocaleString()+' 项':'';
    $('folderLabel').textContent=this.prefix;
    $('folderLabel').title=this.prefix;
    $('toggleLabel').textContent=this.prefix||$('query').value||$('filter').value?'全选筛选结果':'全选当前包';
    for(const id of ['tools','selectbar'])$(id).hidden=!session;
    $('entries').hidden=!this.items.length;
    $('empty').hidden=!this.p||!!this.items.length;
    $('empty').textContent=session?session.entries.length?'没有匹配的资源，请调整筛选条件。':'此压缩包没有文件。':
      this.p?.archive?'未能显示资源目录，可在右侧查看整包还原信息。':'没有可浏览的资源目录。';
    if(!session && this.p?.archive && !this.p.ask){
      const b=node('button','读取资源目录');
      b.onclick=()=>this.activate(this.p);
      if(this.p.deferred)$('empty').replaceChildren(icon('box'),node('h2','可直接整包还原'),
        node('p','大文件按需加载目录。要浏览或选择内部资源，请先读取目录。'));
      $('empty').append(b);
    }
    $('entries').scrollTop=0;this.render(true);this.changed();
  }
  cancel(){this.controller?.abort();this.controller=null;}
  sync(){
    const p=this.p;
    if(!p?.session)return;
    let total=0,chosen=0;
    for(const e of this.items)if(eligible(p,e)){total++;if(p.chosen.has(e.id))chosen++;}
    $('toggle').disabled=!total;
    $('toggle').checked=!!total&&chosen===total;
    $('toggle').indeterminate=!!chosen&&chosen<total;
    for(const line of $('visible').children){
      const id=Number(line.dataset.id);
      line.firstChild.checked=p.chosen.has(id);
      line.classList.toggle('current',p.selected===id);
    }
  }
  render(force){
    const el=$('entries'),body=$('visible'),p=this.p;
    if(!this.items.length){this.cancel();body.replaceChildren();return;}
    const cols=this.grid?Math.max(1,Math.floor(el.clientWidth/132)):1,h=this.grid?152:54;
    const first=Math.max(0,Math.floor(el.scrollTop/h)-2);
    const until=Math.ceil((el.scrollTop+el.clientHeight)/h)+2;
    if(!force && first===this.first && until===this.until && cols===this.cols)return;
    this.cancel();this.first=first;this.until=until;this.cols=cols;
    el.classList.toggle('tiles',this.grid);el.style.setProperty('--cols',cols);
    $('spacer').style.height=Math.ceil(this.items.length/cols)*h+'px';
    body.style.top=first*h+'px';
    const frag=document.createDocumentFragment(),thumbs=[];
    for(const e of this.items.slice(first*cols,until*cols)){
      const line=node('div',undefined,'line');line.dataset.id=e.id;
      const check=node('input');check.type='checkbox';check.disabled=!eligible(p,e);
      check.setAttribute('aria-label','勾选 '+e.path);
      check.onchange=()=>{check.checked?p.chosen.add(e.id):p.chosen.delete(e.id);this.changed();};
      const b=node('button',undefined,'entry');b.title=e.path;
      const type=category(e.path),art=node('div',undefined,'fileIcon '+type);
      art.append(icon(({text:'file',archive:'box',binary:'file'})[type]||type));
      const label=node('div',undefined,'name'),pos=e.path.lastIndexOf('/');
      label.append(node('span',e.path.slice(pos+1)),node('small',e.reason||(e.encrypted?'加密  ·  ':'')+(e.path.slice(0,pos+1)||'根目录')));
      b.append(art,label,node('span',e.reason?'受限':bytes(e.size),'amount'));
      b.onclick=()=>this.select(e);
      line.append(check,b);frag.append(line);
      if(this.grid && type==='image' && eligible(p,e) && e.size<=4*1024*1024)thumbs.push({e,art});
    }
    body.replaceChildren(frag);this.sync();
    if(thumbs.length){
      this.controller=new AbortController();
      const signal=this.controller.signal;
      setTimeout(()=>this.thumbnails(p,thumbs,signal),90);
    }
  }
  async thumbnails(p,tasks,signal){
    while(tasks.length&&!signal.aborted){
      const group=[];
      let sum=0;
      while(tasks.length && group.length<24 && sum+tasks[0].e.size<=8*1024*1024){
        sum+=tasks[0].e.size;group.push(tasks.shift());
      }
      try{
        const data=await p.session.extract(group.map(t=>t.e),signal);
        for(const [i,{e,art}] of group.entries()){
          if(signal.aborted)return;
          const item=preview(e.path,data[i]);
          if(!item.mime.startsWith('image/'))continue;
          const blob=new Blob([data[i]],{type:item.mime});
          try{
            const bitmap=await createImageBitmap(blob);
            const canvas=node('canvas'),scale=Math.min(120/bitmap.width,76/bitmap.height,4);
            canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
            const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=scale<1;
            ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
            if(!signal.aborted)art.replaceChildren(canvas);
          }catch{}
        }
      }catch{ /* Keep file icons if a thumbnail fails. Explicit preview shows the diagnostic. */ }
    }
  }
}
