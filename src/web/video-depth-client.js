export function extractDepthInBrowser(job,{signal,onProgress=()=>{}}={}) {
 const work=async()=>{
  signal?.throwIfAborted();
  if(!isSecureContext || !navigator.storage?.getDirectory || !globalThis.VideoEncoder || !globalThis.VideoDecoder)throw Error('此浏览器不支持本地视频处理，请使用新版 Chrome 或 Edge 并通过 HTTPS 打开');
  const run=()=>new Promise((resolve,reject)=>{
   signal?.throwIfAborted();
   const worker=new Worker('/director/video-depth-worker.js',{type:'module'});
   let settled=false;
   const finish=(error,result)=>{if(settled)return;settled=true;clearTimeout(timeout);signal?.removeEventListener('abort',abort);worker.terminate();error?reject(error):resolve(result);};
   const abort=()=>finish(new DOMException('已停止','AbortError'));
   const timeout=setTimeout(()=>finish(Error('本地处理已超时，请缩短视频后重试')),6*60*60*1000);
   signal?.addEventListener('abort',abort,{once:true});
   worker.onerror=event=>finish(Error(event.message||'本地深度组件无法运行'));
   worker.onmessage=({data})=>{
    if(data.type==='progress')onProgress(data.progress,data.stage);
    else if(data.ok)finish(null,data);
    else finish(Error(data.error||'本地深度提取失败'));
   };
   worker.postMessage(job);
  });
  // Cross-tab lock: a second tab waits without starting another model instance.
  if(!navigator.locks)throw Error('此浏览器不支持本地任务排队，请使用新版 Chrome 或 Edge');
  onProgress(0,'等待本机处理');
  return navigator.locks.request('popx-video-depth',{signal},run);
 };
 return work();
}
export async function cleanDepthFiles(id){
 try{const root=await navigator.storage.getDirectory();await root.removeEntry('popx-depth-'+id,{recursive:true});}catch{}
}
