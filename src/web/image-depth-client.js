export async function extractImageDepthInBrowser(job,{signal,onProgress=()=>{}}={}){
 if(!isSecureContext||!navigator.locks)throw Error('此浏览器不支持本地深度图生成，请使用新版 Chrome 或 Edge 并通过 HTTPS 打开');
 const response=await fetch(job.sourceUrl,{credentials:'same-origin'});if(!response.ok)throw Error('源图片读取失败');const blob=await response.blob();
 const controller=new AbortController();const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});
 try{const sourceHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');return await navigator.locks.request('popx-image-depth',{signal:controller.signal},()=>new Promise((resolve,reject)=>{const worker=new Worker('/director/image-depth-worker.js',{type:'module'});let done=false;const finish=(error,result)=>{if(done)return;done=true;worker.terminate();error?reject(error):resolve({...result,hash:sourceHash})};worker.onerror=e=>finish(Error(e.message||'本机深度组件无法运行'));worker.onmessage=({data})=>data.type==='progress'?onProgress(data.progress,data.stage):data.ok?finish(null,data):finish(Error(data.error||'本机深度图生成失败'));worker.postMessage({job,blob});}));}
 finally{signal?.removeEventListener('abort',abort)}
}
