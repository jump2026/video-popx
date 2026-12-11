import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile,writeFile} from 'node:fs/promises'
import {resolve,extname} from 'node:path'
import {stretchAudio,wavBytes} from '../web/audio-edit-core.js'
const run=promisify(execFile)
export type AudioEditSpec={op:'trim'|'speed'|'custom'|'smart';speed?:number;groups?:[number,number][][]}
export function validateAudioEdit(spec:AudioEditSpec,duration:number){
 if(!['trim','speed','custom','smart'].includes(spec?.op))throw Error('请选择音频编辑操作')
 if(spec.op==='speed'){
  if(!Number.isFinite(spec.speed)||spec.speed!<.1||spec.speed!>4)throw Error('变速倍率应为0.1至4')
  return [duration/spec.speed!]
 }
 if(!Array.isArray(spec.groups)||!spec.groups.length||spec.groups.length>32)throw Error('请选择1至32段音频')
 return spec.groups.map(group=>{
  if(!Array.isArray(group)||!group.length||group.length>32)throw Error('截取区间无效')
  let total=0
  for(const range of group){if(!Array.isArray(range)||range.length!==2)throw Error('截取区间无效');const [a,b]=range;if(!Number.isFinite(a)||!Number.isFinite(b)||a<0||b<=a||b>duration+.05)throw Error('截取区间超出音频');total+=b-a}
  return total
 })
}
export async function editAudioFiles(source:string,dir:string,spec:AudioEditSpec,signal?:AbortSignal){
 const ff=(args:string[])=>run('ffmpeg',['-y','-v','error',...args],{signal,maxBuffer:4<<20})
 if(spec.op==='speed'){
  const {stdout}=await run('ffprobe',['-v','error','-select_streams','a:0','-show_entries','stream=sample_rate,channels','-of','json',source],{signal})
  const info=JSON.parse(stdout).streams[0],channels=Number(info.channels),rate=Number(info.sample_rate)
  const pcm=resolve(dir,'source.f32');await ff(['-i',source,'-map','0:a:0','-f','f32le','-c:a','pcm_f32le',pcm])
  const bytes=await readFile(pcm);if(bytes.length>96*1024*1024)throw Error('音频超过处理内存预算')
  const samples=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)),length=samples.length/channels
  const planar=Array.from({length:channels},(_,ch)=>Float32Array.from({length},(_,i)=>samples[i*channels+ch]!))
  const output=resolve(dir,'speed.wav');await writeFile(output,new Uint8Array(wavBytes(stretchAudio(planar,spec.speed!),rate)));return [output]
 }
 const mp3=extname(source).toLowerCase()==='.mp3',outputs:string[]=[]
 for(const [i,ranges] of spec.groups!.entries()){
  const output=resolve(dir,'cut-'+i+(mp3?'.mp3':'.wav'))
  const filters=ranges.map(([a,b],j)=>'[0:a:0]atrim=start='+a+':end='+b+',asetpts=PTS-STARTPTS[a'+j+']')
  filters.push(ranges.map((_,j)=>'[a'+j+']').join('')+'concat=n='+ranges.length+':v=0:a=1[out]')
  await ff(['-i',source,'-filter_complex',filters.join(';'),'-map','[out]',...(mp3?['-c:a','libmp3lame','-b:a','320k']:['-c:a','pcm_s16le']),output]);outputs.push(output)
 }
 return outputs
}
