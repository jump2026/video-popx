import {Input,UrlSource,ALL_FORMATS,AudioSampleSink} from './mediabunny.js'
self.onmessage=async({data})=>{
 let input
 try{
  input=new Input({source:new UrlSource(data.url,{requestInit:{credentials:'same-origin'},maxCacheSize:8*1024*1024}),formats:ALL_FORMATS})
  const track=await input.getPrimaryAudioTrack()
  self.postMessage({type:'metadata',hasAudio:!!track})
  if(!track){self.postMessage({hasAudio:false,peaks:new Float32Array(0),hz:50});return}
  if(!await track.canDecode())throw Error('当前浏览器不支持此音轨的波形解码')
  const duration=data.duration,hz=50
  if(!Number.isFinite(duration)||duration<=0||duration>18000)throw Error('素材过长，暂无法显示波形')
  const peaks=new Float32Array(Math.ceil(duration*hz))
  for await(const sample of new AudioSampleSink(track).samples()){
   try{
    for(let channel=0;channel<sample.numberOfChannels;channel++){
     const pcm=new Float32Array(sample.numberOfFrames);sample.copyTo(pcm,{planeIndex:channel,format:'f32-planar'})
     for(let i=0;i<pcm.length;i++){const bin=Math.floor((sample.timestamp+i/sample.sampleRate)*hz);if(bin>=0&&bin<peaks.length)peaks[bin]=Math.max(peaks[bin],Math.abs(pcm[i]))}
    }
   }finally{sample.close()}
  }
  self.postMessage({hasAudio:true,peaks,hz},[peaks.buffer])
 }catch(error){self.postMessage({error:error.message||'波形读取失败'})}finally{input?.dispose()}
}
