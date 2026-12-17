import { sevenJob } from './seven.js';
self.onmessage=async({data})=>{
  try{
    const result=await sevenJob(SevenZip,data,(n,total)=>self.postMessage({kind:'progress',n,total}));
    const transfer=data.entries ? result.map(v=>v.buffer) : [];
    self.postMessage({kind:'done',result},transfer);
  }catch(e){
    self.postMessage({kind:'error',code:e.code||'ENGINE',
      message:e.name==='PackError'?e.message:'解压引擎无法完成操作。请检查格式或减少所选数据。'});
  }
};
