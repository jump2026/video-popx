import {Input,BlobSource,ALL_FORMATS,AudioSampleSink,Output,BufferTarget,Mp3OutputFormat,WavOutputFormat,Conversion} from './mediabunny.js';
import {registerMp3Encoder} from './mp3-encoder.js';
import {stretchAudio,wavBytes} from './audio-edit-core.js';

async function decode(input){
 const track=await input.getPrimaryAudioTrack();if(!track||!await track.canDecode())throw Error('浏览器不支持此音频解码');
 const chunks=[];let length=0,rate=0,count=0;
 for await(const sample of new AudioSampleSink(track).samples()){
  try{
   if(rate&&(rate!==sample.sampleRate||count!==sample.numberOfChannels))throw Error('音频格式中途发生变化');
   rate=sample.sampleRate;count=sample.numberOfChannels;length+=sample.numberOfFrames;
   if(length*count>24_000_000)throw Error('音频超过本地内存预算');
   chunks.push(Array.from({length:count},(_,i)=>{const data=new Float32Array(sample.numberOfFrames);sample.copyTo(data,{planeIndex:i,format:'f32-planar'});return data;}));
  }finally{sample.close();}
 }
 const channels=Array.from({length:count},()=>new Float32Array(length));let offset=0;
 for(const chunk of chunks){chunk.forEach((data,i)=>channels[i].set(data,offset));offset+=chunk[0].length;}
 return {channels,rate};
}
self.onmessage=async({data})=>{
 const opened=[];const make=blob=>{const input=new Input({source:new BlobSource(blob),formats:ALL_FORMATS});opened.push(input);return input;};
 try{
  const response=await fetch(data.url,{credentials:'same-origin'});if(!response.ok)throw Error('音频读取失败');
  const reader=response.body.getReader(),parts=[];let size=0;
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>64*1024*1024){await reader.cancel();throw Error('音频超过本地内存预算');}parts.push(value);}
  const blob=new Blob(parts),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
  const source=make(blob),duration=await source.computeDuration();if(!duration||duration>600)throw Error('音频超过本地处理时长预算');
  const files=[];
  if(data.spec.op==='speed'){
   const {channels,rate}=await decode(source);files.push(new Blob([wavBytes(stretchAudio(channels,data.spec.speed),rate)],{type:'audio/wav'}));
  }else{
   const groups=data.spec.groups;if(!Array.isArray(groups)||!groups.length||groups.length>32)throw Error('切分区间无效');
   const isMp3=(await source.getPrimaryAudioTrack())?.codec==='mp3';if(isMp3)registerMp3Encoder();
   let decoded;
   for(const ranges of groups){
    for(const [start,end] of ranges)if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>duration+.05)throw Error('切分区间超出音频');
    const target=new BufferTarget(),format=isMp3?new Mp3OutputFormat():new WavOutputFormat();
    let input=make(blob),trim={start:ranges[0][0],end:ranges[0][1]};
    {
     decoded??=await decode(source);const {channels,rate}=decoded;
     const pieces=ranges.map(([a,b])=>[Math.round(a*rate),Math.min(channels[0].length,Math.round(b*rate))]);
     const length=pieces.reduce((n,[a,b])=>n+b-a,0);
     const joined=channels.map(ch=>{const out=new Float32Array(length);let at=0;for(const [a,b] of pieces){out.set(ch.subarray(a,b),at);at+=b-a;}return out;});
     input=make(new Blob([wavBytes(joined,rate)]));trim=undefined;
    }
    const output=new Output({format,target});const conversion=await Conversion.init({input,output,tracks:'primary',video:{discard:true},audio:isMp3?{codec:'mp3',bitrate:320000}:{codec:'pcm-s16'},trim});
    if(!conversion.isValid)throw Error('浏览器无法导出此音频');await conversion.execute();files.push(new Blob([target.buffer],{type:format.mimeType}));
   }
  }
  if(files.reduce((n,f)=>n+f.size,0)>96*1024*1024)throw Error('音频输出超过本地预算');
  self.postMessage({ok:true,hash,files});
 }catch(error){self.postMessage({ok:false,error:error.message});}
 finally{for(const input of opened)input.dispose();}
};
