import * as ort from './depth-ort.mjs';
import {positionEmbedding,normalizeRGBA,resizeDepth,dimensions} from './video-depth-core.js';
ort.env.wasm.numThreads=1;
ort.env.wasm.wasmPaths={mjs:new URL('./depth-ort-wasm-simd-threaded.jsep.mjs',location.href).href,wasm:new URL('./depth-ort-wasm-simd-threaded.jsep.wasm',location.href).href};
const progress=(value,stage)=>self.postMessage({type:'progress',progress:value,stage});
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
async function modelFile(name,entry){
 const r=await fetch('/depth-models/'+name+'?sha256='+entry.sha256);if(!r.ok)throw Error('深度模型下载失败，请重试');const b=await r.arrayBuffer();if(b.byteLength!==entry.bytes||await digest(b)!==entry.sha256)throw Error('深度模型校验失败，请重试');return b;
}
async function run(job,blob,manifest){
 const bmp=await createImageBitmap(blob),max=Number(String(job.resolution||'2k').replace('k',''))*1024,scale=Math.min(1,max/Math.max(job.width,job.height)),width=Math.max(1,Math.round(job.width*scale)),height=Math.max(1,Math.round(job.height*scale)),dims=dimensions(width,height,'480p'),{modelWidth:mw,modelHeight:mh}=dims;
 const canvas=new OffscreenCanvas(mw,mh),ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(bmp,0,0,mw,mh);bmp.close();
 progress(5,'加载本机深度模型');const sessions={};
 for(const file of ['encoder.onnx','temporal.onnx','decoder.onnx']){sessions[file]=await ort.InferenceSession.create(await modelFile(file,manifest.files[file]),{executionProviders:['wasm'],graphOptimizationLevel:'all'});}
 const ph=mh/14,pw=mw/14,featureSize=384*ph*pw,pathSize=64*(ph*2)*(pw*2);
 const pos=new ort.Tensor('float32',positionEmbedding(new Float32Array(await modelFile('position.f32',manifest.files['position.f32'])),ph,pw),[1,ph*pw+1,384]);
 const rgba=ctx.getImageData(0,0,mw,mh).data,image=new ort.Tensor('float32',normalizeRGBA(rgba,mw,mh),[1,3,mh,mw]);
 const encoded=await sessions['encoder.onnx'].run({image,position:pos});image.dispose();
 const feed={};for(let k=1;k<4;k++){const a=new Float32Array(32*featureSize);for(let i=0;i<32;i++)a.set(encoded['f'+k].data,i*featureSize);feed['f'+(k+1)]=new ort.Tensor('float32',a,[32,384,ph,pw]);}
 progress(48,'本机分析图片深度');const temporal=await sessions['temporal.onnx'].run(feed);for(const t of Object.values(feed))t.dispose();
 const data={f1:new ort.Tensor('float32',encoded.f1.data,[1,384,ph,pw]),f2:new ort.Tensor('float32',encoded.f2.data,[1,384,ph,pw]),path3:new ort.Tensor('float32',temporal.path3.data.subarray(0,pathSize),[1,64,ph*2,pw*2])};
 const out=await sessions['decoder.onnx'].run(data),depth=resizeDepth(out.depth.data,mw,mh,width,height);for(const t of Object.values(data))t.dispose();temporal.path3.dispose();for(const t of Object.values(encoded))t.dispose();pos.dispose();
 let lo=Infinity,hi=-Infinity;for(const v of depth){if(!Number.isFinite(v))throw Error('深度模型输出异常');lo=Math.min(lo,v);hi=Math.max(hi,v);}if(!(hi>lo))throw Error('深度输出为空');
 const imageData=new ImageData(width,height);for(let i=0;i<depth.length;i++){const v=Math.max(0,Math.min(255,Math.round((depth[i]-lo)/(hi-lo)*255)));imageData.data[i*4]=imageData.data[i*4+1]=imageData.data[i*4+2]=v;imageData.data[i*4+3]=255;}
 const resultCanvas=new OffscreenCanvas(width,height),resultCtx=resultCanvas.getContext('2d');resultCtx.putImageData(imageData,0,0);progress(95,'编码静态深度图');const file=await resultCanvas.convertToBlob({type:'image/png'});return {file,width,height};
}
self.onmessage=async({data})=>{try{progress(1,'读取源图片');const response=await fetch('/depth-models/manifest.json',{cache:'no-cache'});if(!response.ok)throw Error('深度模型尚未安装');const manifest=await response.json();if(manifest.version!==1)throw Error('深度模型版本不兼容，请刷新页面');const result=await run(data.job,data.blob,manifest);self.postMessage({ok:true,...result});}catch(e){self.postMessage({ok:false,error:e.message||'本机深度图生成失败'});}};
