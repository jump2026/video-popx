import * as ort from './depth-ort.mjs';
import {Input,BlobSource,ALL_FORMATS,CanvasSink,Output,StreamTarget,Mp4OutputFormat,CanvasSource} from './mediabunny.js';
import {dimensions,positionEmbedding,normalizeRGBA,resizeDepth,alignWindow,KEYFRAMES} from './video-depth-core.js';
ort.env.wasm.numThreads=1;
ort.env.wasm.wasmPaths={mjs:new URL('./depth-ort-wasm-simd-threaded.jsep.mjs',location.href).href,wasm:new URL('./depth-ort-wasm-simd-threaded.jsep.wasm',location.href).href};
const progress=(value,stage)=>self.postMessage({type:'progress',progress:value,stage});
const digest=async buffer=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),x=>x.toString(16).padStart(2,'0')).join('');
async function modelFile(name,entry){
 const url='/depth-models/'+name+'?sha256='+entry.sha256;
 const cache=await caches.open('popx-vda-small-v1');
 let response=await cache.match(url),bytes;
 if(response){bytes=await response.arrayBuffer();if(bytes.byteLength===entry.bytes&&await digest(bytes)===entry.sha256)return bytes;await cache.delete(url);}
 response=await fetch(url);if(!response.ok)throw Error('深度模型下载失败，请重试');
 bytes=await response.arrayBuffer();if(bytes.byteLength!==entry.bytes||await digest(bytes)!==entry.sha256)throw Error('深度模型校验失败，请重试');
 await cache.put(url,new Response(bytes));return bytes;
}
async function sourceBlob(url){
 const response=await fetch(url,{credentials:'same-origin'});if(!response.ok)throw Error('源视频读取失败');
 const max=256*1024*1024;if(Number(response.headers.get('content-length'))>max)throw Error('本地深度提取支持256MB以内的源视频');
 const reader=response.body.getReader(),parts=[];let size=0;
 for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw Error('源视频超过256MB');}parts.push(value);}
 return new Blob(parts);
}
async function run(job,device,blob,manifest){
 const sessions=[],root=await navigator.storage.getDirectory(),name='popx-depth-'+job.id;
 await root.removeEntry(name,{recursive:true}).catch(()=>{});
 const dir=await root.getDirectoryHandle(name,{create:true});
 let input,handle,output,success=false;
 try{
  const dims=dimensions(job.width,job.height,job.resolution),{width:w,height:h,modelWidth:mw,modelHeight:mh}=dims;
  input=new Input({source:new BlobSource(blob),formats:ALL_FORMATS});
  const track=await input.getPrimaryVideoTrack();if(!track||!await track.canDecode())throw Error('此浏览器无法解码源视频');
  const stats=await track.computePacketStats();
  // 校验的是源视频**原始**帧率：下面那两步一夹（Math.max(1,…)）NaN 会被夹成 NaN 再被 min 吃掉，
  // 但「读不出帧率」这件事就再也看不见了，所以判据必须留在 stats 上。
  if(!Number.isFinite(stats.averagePacketRate)||stats.averagePacketRate<=0)throw Error('源视频帧率无法读取');
  const requestedFps=Number(job.fps)||30;
  const sourceFps=Math.min(120,Math.max(1,stats.averagePacketRate));
  const seconds=job.seconds,fps=Math.min(requestedFps,sourceFps),count=Math.max(1,Math.ceil(seconds*fps-1e-6));
  if(seconds>180||(job.resolution==='720p'&&seconds>30))throw Error('视频超过所选清晰度的时长限制');
  const estimate=await navigator.storage.estimate(),required=w*h*(count+32)*4+512*1024*1024;
  if(estimate.quota-estimate.usage<required)throw Error('本机浏览器存储空间不足，请缩短视频或释放空间');
  const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d');
  const videoSource=new CanvasSource(canvas,{codec:'avc',bitrate:6_000_000});
  // Check encoding before spending time on inference.
  const supported=await VideoEncoder.isConfigSupported({codec:'avc1.420034',width:w,height:h,bitrate:6_000_000,framerate:fps});
  if(!supported.supported)throw Error('此浏览器无法编码所选尺寸的视频');
  progress(3,'加载本机深度模型 · '+(device==='webgpu'?'GPU':'CPU'));
  const models={};
  for(const file of ['encoder.onnx','temporal.onnx','decoder.onnx']){
   models[file]=await ort.InferenceSession.create(await modelFile(file,manifest.files[file]),{executionProviders:device==='webgpu'?['webgpu','wasm']:['wasm'],graphOptimizationLevel:'all'});
   sessions.push(models[file]);
  }
  const ph=mh/14,pw=mw/14,featureSize=384*ph*pw,pathSize=64*(ph*2)*(pw*2);
  const pos=new ort.Tensor('float32',positionEmbedding(new Float32Array(await modelFile('position.f32',manifest.files['position.f32'])),ph,pw),[1,ph*pw+1,384]);
  const sink=new CanvasSink(track,{width:mw,height:mh,fit:'fill',poolSize:1});
  const first=await track.getFirstTimestamp();
  const cache=new Map();
  const frameFile=await dir.getFileHandle('depths.f32',{create:true});handle=await frameFile.createSyncAccessHandle();
  let previousIds,previousTail,reference,written=0;
  const write=(index,frame)=>{const data=new Uint8Array(frame.buffer,frame.byteOffset,frame.byteLength);if(handle.write(data,{at:index*w*h*4})!==data.byteLength)throw Error('本机深度缓存写入不完整');};
  for(let start=0;start<count;start+=22){
   const windows=Math.ceil(count/22),windowIndex=start/22,base=8+80*windowIndex/windows,span=80/windows;
   progress(base,'本机计算画面特征 · '+(device==='webgpu'?'GPU':'CPU'));
   let encoded=0;
   const ids=Array.from({length:32},(_,i)=>previousIds&&i<10?previousIds[KEYFRAMES[i]]:Math.min(start+i,count-1));
   const keep=new Set(ids);for(const id of cache.keys())if(!keep.has(id))cache.delete(id);
   for(const id of keep)if(!cache.has(id)){
    const frame=await sink.getCanvas(first+id/fps);if(!frame)throw Error('源视频帧解码失败');
    const rgba=frame.canvas.getContext('2d',{willReadFrequently:true}).getImageData(0,0,mw,mh).data;
    const image=new ort.Tensor('float32',normalizeRGBA(rgba,mw,mh),[1,3,mh,mw]);
    const features=await models['encoder.onnx'].run({image,position:pos});
    cache.set(id,[features.f1.data,features.f2.data,features.f3.data,features.f4.data]);
    image.dispose();for(const tensor of Object.values(features))tensor.dispose();
    progress(base+span*.45*(++encoded)/keep.size,'本机计算画面特征 · '+(device==='webgpu'?'GPU':'CPU'));
   }
   const feed={};
   for(let k=1;k<4;k++){
    const array=new Float32Array(32*featureSize);for(let i=0;i<32;i++)array.set(cache.get(ids[i])[k],i*featureSize);
    feed['f'+(k+1)]=new ort.Tensor('float32',array,[32,384,ph,pw]);
   }
   progress(base+span*.45,'本机分析连续动作 · '+(device==='webgpu'?'GPU':'CPU'));
   const temporal=await models['temporal.onnx'].run(feed);
   progress(base+span*.8,'本机生成深度画面');
   for(const tensor of Object.values(feed))tensor.dispose();
   const window=[];
   for(let i=0;i<32;i++){
    const features=cache.get(ids[i]);
    const data={f1:new ort.Tensor('float32',features[0],[1,384,ph,pw]),f2:new ort.Tensor('float32',features[1],[1,384,ph,pw]),path3:new ort.Tensor('float32',temporal.path3.data.subarray(i*pathSize,(i+1)*pathSize),[1,64,ph*2,pw*2])};
    const result=await models['decoder.onnx'].run(data);
    const frame=resizeDepth(result.depth.data,mw,mh,w,h);
    for(const value of frame)if(!Number.isFinite(value))throw Error('深度模型输出异常');
    window.push(frame);progress(base+span*(.8+.2*(i+1)/32),'本机生成深度画面');result.depth.dispose();for(const tensor of Object.values(data))tensor.dispose();
   }
   temporal.path3.dispose();
   const aligned=alignWindow(window,previousTail,reference),offset=previousTail?written-8:0;
   aligned.frames.forEach((frame,i)=>write(offset+i,frame));written=offset+aligned.frames.length;
   previousTail=aligned.frames.slice(-8).map(f=>f.slice());reference=aligned.reference;previousIds=ids;
   handle.flush();progress(8+80*Math.min(start+22,count)/count,'本机提取深度 · '+(device==='webgpu'?'GPU':'CPU'));
  }
  cache.clear();pos.dispose();for(const session of sessions.splice(0))await session.release();
  const pixels=new Float32Array(w*h),bytes=new Uint8Array(pixels.buffer);let lo=Infinity,hi=-Infinity;
  const read=i=>{if(handle.read(bytes,{at:i*bytes.length})!==bytes.length)throw Error('本机深度缓存读取不完整');};
  for(let i=0;i<count;i++){read(i);for(const v of pixels){lo=Math.min(lo,v);hi=Math.max(hi,v);}}
  if(!(hi>lo))throw Error('深度输出为空');
  progress(90,'本机编码深度视频');
  const file=await dir.getFileHandle('depth.mp4',{create:true});
  output=new Output({format:new Mp4OutputFormat({fastStart:false}),target:new StreamTarget(await file.createWritable())});
  output.addVideoTrack(videoSource,{frameRate:fps});await output.start();
  const rgba=ctx.createImageData(w,h);
  for(let i=0;i<count;i++){
   read(i);for(let j=0;j<pixels.length;j++){const value=Math.max(0,Math.min(255,Math.floor((pixels[j]-lo)/(hi-lo)*255)));rgba.data[j*4]=rgba.data[j*4+1]=rgba.data[j*4+2]=value;rgba.data[j*4+3]=255;}
   ctx.putImageData(rgba,0,0);await videoSource.add(i/fps,Math.min(1/fps,seconds-i/fps));
  }
  videoSource.close();await output.finalize();handle.close();handle=null;
  await dir.removeEntry('depths.f32');success=true;
  return {file:await file.getFile(),device,width:w,height:h,fps};
 }finally{
  input?.dispose();handle?.close();for(const session of sessions)await session.release().catch(()=>{});
  if(!success){await output?.cancel().catch(()=>{});await root.removeEntry(name,{recursive:true}).catch(()=>{});}
 }
}
self.onmessage=async({data:job})=>{
 try{
  progress(1,'读取源视频');const blob=await sourceBlob(job.sourceUrl);
  const hash=await digest(await blob.arrayBuffer());if(hash!==job.sourceHash)throw Error('源视频已更换，请重新创建深度提取');
  const response=await fetch('/depth-models/manifest.json',{cache:'no-cache'});if(!response.ok)throw Error('深度模型尚未安装');
  const manifest=await response.json();if(manifest.version!==1)throw Error('深度模型版本不兼容，请刷新页面');
  let device='wasm';
  if(navigator.gpu){const adapter=await navigator.gpu.requestAdapter();if(adapter){
   try{ort.env.webgpu.device=await adapter.requestDevice({requiredLimits:{maxBufferSize:Math.min(adapter.limits.maxBufferSize,1024**3),maxStorageBufferBindingSize:adapter.limits.maxStorageBufferBindingSize}});device='webgpu';}catch{}
  }}
  let result;
  try{result=await run(job,device,blob,manifest);}catch(error){
   if(device==='wasm')throw error;
   console.warn('Depth WebGPU unavailable, retrying locally with WASM',error);
   progress(3,'本机 GPU 不兼容，切换本机 CPU');result=await run(job,'wasm',blob,manifest);
  }
  self.postMessage({ok:true,...result,hash});
 }catch(error){self.postMessage({ok:false,error:error.message||'本机深度提取失败'});}
};
