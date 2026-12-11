// Small, bounded media readers shared by the editor. No full-video fetch for metadata.
const metadataCache=new Map(),waveCache=new Map()
function cachePut(cache,key,value,limit){cache.delete(key);cache.set(key,value);while(cache.size>limit)cache.delete(cache.keys().next().value)}
export function readMetadata(source,signal){
 if(signal.aborted)return Promise.reject(new DOMException('Aborted','AbortError'))
 const cached=metadataCache.get(source.url)
 if(cached)return Promise.resolve({...source,...cached})
 return new Promise((resolve,reject)=>{
  const el=document.createElement(source.kind==='audio'?'audio':'video');el.preload='metadata';el.muted=true
  let settled=false
  const finish=(error,info)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);el.onloadedmetadata=null;el.onerror=null;el.pause();el.removeAttribute('src');el.load();if(error)reject(error);else{cachePut(metadataCache,source.url,info,60);resolve({...source,...info})}}
  const abort=()=>finish(new DOMException('Aborted','AbortError'))
  const timer=setTimeout(()=>finish(Error('素材读取超时：'+source.name)),20000)
  el.onerror=()=>finish(Error('无法读取素材：'+source.name))
  el.onloadedmetadata=()=>{if(!Number.isFinite(el.duration)||el.duration<=0)return finish(Error('素材时长无效：'+source.name));finish(null,el.videoWidth&&el.videoHeight?{duration:el.duration,width:el.videoWidth,height:el.videoHeight}:{duration:el.duration})}
  signal.addEventListener('abort',abort,{once:true});el.src=source.url
 })
}
export async function readOrderedSources(items,signal,onResult,concurrency=4){
 const results=new Array(items.length);let cursor=0
 await Promise.all(Array.from({length:Math.min(concurrency,items.length)},async()=>{
  while(cursor<items.length&&!signal.aborted){const i=cursor++;try{results[i]={source:await readMetadata(items[i],signal)}}catch(error){if(signal.aborted)return;results[i]={error}}if(!signal.aborted)onResult(results,i)}
 }));return results
}
export function readWaveform(source,signal,onMetadata){
 if(signal.aborted)return Promise.reject(new DOMException('Aborted','AbortError'))
 const cached=waveCache.get(source.url)
 if(cached){onMetadata?.(cached);return Promise.resolve(cached)}
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('./smart-cut-wave-worker.js',import.meta.url),{type:'module'});let settled=false
  const finish=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);worker.terminate();if(error)reject(error);else{cachePut(waveCache,source.url,result,12);resolve(result)}}
  const abort=()=>finish(new DOMException('Aborted','AbortError'))
  const timer=setTimeout(()=>finish(Error('波形读取超时')),90000)
  signal.addEventListener('abort',abort,{once:true})
  worker.onerror=()=>finish(Error('当前浏览器无法读取音频波形'))
  worker.onmessage=({data})=>{if(data.type==='metadata')onMetadata?.(data);else if(data.error)finish(Error(data.error));else finish(null,data)}
  worker.postMessage({url:new URL(source.url,location.href).href,duration:source.duration})
 })
}
// Each displayed column covers its actual source-time interval (trim + playback rate).
export function waveformPath(peaks,hz,clip,width,height){
 if(!peaks?.length)return ''
 const columns=Math.max(1,Math.min(800,Math.ceil(width))),gain=Math.pow(10,(clip.decibel||0)/20),rate=clip.speed??clip.playbackRate??1
 let top='',bottom=''
 for(let x=0;x<columns;x++){
  const start=Math.floor((clip.sourceOffset+x/columns*clip.duration*rate)*hz),end=Math.ceil((clip.sourceOffset+(x+1)/columns*clip.duration*rate)*hz)
  let peak=0;for(let i=Math.max(0,start);i<Math.min(peaks.length,Math.max(start+1,end));i++)peak=Math.max(peak,peaks[i])
  const amp=Math.min(1,peak*gain)*height/2,y=height/2,px=(x/(Math.max(1,columns-1))*width).toFixed(2)
  top+=(x?'L':'M')+px+','+(y-amp).toFixed(2);bottom='L'+px+','+(y+amp).toFixed(2)+bottom
 }
 return top+bottom+'Z'
}
