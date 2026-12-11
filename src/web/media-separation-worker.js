import {Input,BlobSource,ALL_FORMATS,Output,BufferTarget,Mp4OutputFormat,WavOutputFormat,Conversion} from './mediabunny.js';

self.onmessage=async({data})=>{
 const inputs=[];
 try{
  const response=await fetch(data.url,{credentials:'same-origin'});
  if(!response.ok)throw Error('源视频读取失败');
  const declared=Number(response.headers.get('content-length'));
  if(declared>64*1024*1024)throw Error('源视频超过本地处理内存预算');
  const reader=response.body.getReader(),chunks=[];let size=0;
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>64*1024*1024){await reader.cancel();throw Error('源视频超过本地处理内存预算');}chunks.push(value);}
  const blob=new Blob(chunks),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
  const makeInput=()=>{const input=new Input({source:new BlobSource(blob),formats:ALL_FORMATS});inputs.push(input);return input;};
  const videoInput=makeInput(),videoTrack=await videoInput.getPrimaryVideoTrack(),audioTrack=await videoInput.getPrimaryAudioTrack();
  if(!videoTrack||!audioTrack)throw Error('源视频缺少音轨或画面');
  if(await videoInput.computeDuration()>180)throw Error('源视频超过本地处理时长预算');
  // Copy video packets. No decoding, re-encoding, or GPU work is needed for demuxing.
  if(!['avc','hevc','av1'].includes(videoTrack.codec))throw Error('视频编码需要兼容处理');
  if(!await audioTrack.canDecode())throw Error('浏览器不支持此音频解码');
  const videoTarget=new BufferTarget(),audioTarget=new BufferTarget();
  const videoOutput=new Output({format:new Mp4OutputFormat({fastStart:'in-memory'}),target:videoTarget});
  const audioOutput=new Output({format:new WavOutputFormat(),target:audioTarget});
  const video=await Conversion.init({input:videoInput,output:videoOutput,tracks:'primary',audio:{discard:true}});
  const audio=await Conversion.init({input:makeInput(),output:audioOutput,tracks:'primary',video:{discard:true},audio:{codec:'pcm-s16',sampleRate:32000,numberOfChannels:1}});
  if(!video.isValid||!audio.isValid)throw Error('浏览器无法完成此格式的拆分');
  await video.execute();await audio.execute();
  self.postMessage({ok:true,hash,video:new Blob([videoTarget.buffer],{type:'video/mp4'}),audio:new Blob([audioTarget.buffer],{type:'audio/wav'})});
 }catch(error){self.postMessage({ok:false,error:error.message});}
 finally{for(const input of inputs)input.dispose();}
};
