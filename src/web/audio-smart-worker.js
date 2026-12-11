import {pipeline,env} from './transformers.js';
import {Input,BlobSource,ALL_FORMATS,Output,BufferTarget,WavOutputFormat,Conversion} from './mediabunny.js';
env.allowLocalModels=true;env.allowRemoteModels=false;env.localModelPath='/audio-models/';env.useBrowserCache=true;
env.backends.onnx.wasm.numThreads=1;
env.backends.onnx.wasm.wasmPaths={mjs:new URL('./ort-wasm-simd-threaded.jsep.mjs',location.href).href,wasm:new URL('./ort-wasm-simd-threaded.jsep.wasm',location.href).href};
self.onmessage=async({data})=>{
 let input;
 try{
  self.postMessage({phase:'读取音频'});
  const response=await fetch(data.url,{credentials:'same-origin'});if(!response.ok)throw Error('音频读取失败');
  const blob=await response.blob();if(blob.size>32*1024*1024)throw Error('智能切分暂支持32MB以内音频');
  input=new Input({source:new BlobSource(blob),formats:ALL_FORMATS});const duration=await input.computeDuration();if(duration>180)throw Error('智能切分暂支持3分钟以内音频');
  const target=new BufferTarget(),output=new Output({format:new WavOutputFormat(),target});
  const conversion=await Conversion.init({input,output,tracks:'primary',video:{discard:true},audio:{codec:'pcm-f32',sampleRate:16000,numberOfChannels:1}});if(!conversion.isValid)throw Error('无法解码此音频');await conversion.execute();
  const bytes=target.buffer,view=new DataView(bytes);let offset=12,samples;
  while(offset+8<=bytes.byteLength){const size=view.getUint32(offset+4,true),tag=String.fromCharCode(...new Uint8Array(bytes,offset,4));if(tag==='data'){samples=new Float32Array(bytes.slice(offset+8,offset+8+size));break;}offset+=8+size+(size%2);}
  if(!samples?.length)throw Error('音频内容为空');
  const progress_callback=p=>{if(p.status==='progress')self.postMessage({phase:'加载语句识别模型',file:p.file,percent:Math.round(p.progress??0)});};
  let device='wasm';if(navigator.gpu&&await navigator.gpu.requestAdapter())device='webgpu';
  let recognizer;
  try{recognizer=await pipeline('automatic-speech-recognition','whisper-tiny',{device,dtype:'q8',session_options:{graphOptimizationLevel:'disabled'},progress_callback});}
  catch(error){if(device==='wasm')throw error;device='wasm';recognizer=await pipeline('automatic-speech-recognition','whisper-tiny',{device,dtype:'q8',session_options:{graphOptimizationLevel:'disabled'},progress_callback});}
  self.postMessage({phase:'分析语句与节拍',device});
  let transcript;try{transcript=await recognizer(samples,{return_timestamps:true,chunk_length_s:30,stride_length_s:5,task:'transcribe'});}finally{await recognizer.dispose();}
  // Snap phrase boundaries to nearby low-energy gaps. For instrumental spans,
  // use energy-onset beats instead of inventing lyrics or fixed equal segments.
  const hop=320,energy=[];for(let i=0;i<samples.length;i+=hop){let sum=0;for(let j=i;j<Math.min(samples.length,i+hop);j++)sum+=samples[j]*samples[j];energy.push(Math.sqrt(sum/hop));}
  const boundaries=[];for(const chunk of transcript.chunks??[]){const end=chunk.timestamp?.[1];if(Number.isFinite(end)&&end>.5&&end<duration-.5){const at=Math.round(end/.02);let best=at;for(let i=Math.max(1,at-10);i<Math.min(energy.length-1,at+11);i++)if(energy[i]<energy[best])best=i;boundaries.push(best*.02);}}
  if(!boundaries.length){let previous=0;for(let i=2;i<energy.length-1;i++){const t=i*.02,baseline=(energy[i-1]+energy[i-2])/2;if(t-previous>=2&&energy[i]>Math.max(.015,baseline*1.8)&&t<duration-.5){boundaries.push(t);previous=t;if(boundaries.length>=31)break;}}}
  const cuts=[0];for(const value of boundaries.sort((a,b)=>a-b))if(value-cuts.at(-1)>=.5&&cuts.length<32)cuts.push(value);cuts.push(duration);
  self.postMessage({ok:true,device,text:transcript.text,groups:cuts.slice(1).map((end,i)=>[[cuts[i],end]])});
 }catch(error){self.postMessage({ok:false,error:error.message});}
 finally{input?.dispose();}
};
