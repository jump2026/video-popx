let queue=Promise.resolve();
export function separateInBrowser(url){
 return runMediaWorker('/director/media-separation-worker.js',{url});
}
export function editAudioInBrowser(url,spec,signal){
 return runMediaWorker('/director/audio-edit-worker.js',{url,spec},signal);
}
function runMediaWorker(script,payload,signal){
 const task=queue.then(()=>new Promise((resolve,reject)=>{
  if(signal?.aborted)return reject(new DOMException('已取消','AbortError'));
  if(typeof Worker==='undefined')return reject(Error('浏览器不支持后台处理'));
  const worker=new Worker(script,{type:'module'});
  const finish=(error,result)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);worker.terminate();error?reject(error):resolve(result);};
  const timer=setTimeout(()=>finish(Error('本地处理超过时间预算')),120000);
  const abort=()=>finish(new DOMException('已取消','AbortError'));signal?.addEventListener('abort',abort,{once:true});
  worker.onerror=()=>finish(Error('浏览器处理组件不可用'));
  worker.onmessage=({data})=>data.ok?finish(null,data):finish(Error(data.error));
  worker.postMessage(payload);
 }));
 queue=task.catch(()=>{});return task;
}
