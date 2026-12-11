import * as ort from '/director/depth-ort.mjs';
ort.env.wasm.numThreads=1;
ort.env.wasm.wasmPaths={mjs:new URL('/director/depth-ort-wasm-simd-threaded.jsep.mjs',location.href).href,wasm:new URL('/director/depth-ort-wasm-simd-threaded.jsep.wasm',location.href).href};
export async function probe(){
 const adapter=await navigator.gpu?.requestAdapter();if(!adapter)throw Error('No WebGPU adapter');
 ort.env.webgpu.device=await adapter.requestDevice({requiredLimits:{maxBufferSize:Math.min(adapter.limits.maxBufferSize,1024**3),maxStorageBufferBindingSize:adapter.limits.maxStorageBufferBindingSize}});
 const {positionEmbedding}=await import('/director/video-depth-core.js');
 const position=new Float32Array(await(await fetch('/depth-models/position.f32')).arrayBuffer());
 const sessions=[];
 try{
  const create=async(name)=>{window.depthState={stage:'WebGPU '+name};const s=await ort.InferenceSession.create('/depth-models/'+name+'.onnx',{executionProviders:['webgpu','wasm']});sessions.push(s);return s;};
  const encoder=await create('encoder');
  const feature=await encoder.run({image:new ort.Tensor('float32',new Float32Array(1*3*56*84).fill(.5),[1,3,56,84]),position:new ort.Tensor('float32',positionEmbedding(position,4,6),[1,25,384])});
  const temporal=await create('temporal'),feeds={};
  for(const name of ['f2','f3','f4']){const array=new Float32Array(32*384*4*6);for(let i=0;i<32;i++)array.set(feature[name].data,i*384*4*6);feeds[name]=new ort.Tensor('float32',array,[32,384,4,6]);}
  const path=await temporal.run(feeds);
  const decoder=await create('decoder');
  const result=await decoder.run({f1:feature.f1,f2:feature.f2,path3:new ort.Tensor('float32',path.path3.data.slice(0,64*8*12),[1,64,8,12])});
  if(result.depth.data.length!==56*84||!result.depth.data.every(Number.isFinite))throw Error('Invalid GPU depth output');
  return {done:true,device:'webgpu',adapter:adapter.info.description||adapter.info.device||adapter.info.vendor,shape:result.depth.dims};
 }finally{for(const s of sessions)await s.release();}
}
