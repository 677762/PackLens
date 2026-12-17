import { inspectGroup } from '../volumes/groups.js';
self.onmessage=async({data})=>{
  try{
    const result=await inspectGroup(data.group,{deep:data.deep,onProgress:value=>postMessage({value})});
    postMessage({result});
  }catch(e){
    postMessage({error:e.message||'识别失败',code:e.code});
  }
};
