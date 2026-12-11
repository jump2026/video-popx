import {existsSync,createReadStream} from 'node:fs'
import {createHash} from 'node:crypto'
import {createAnalysisReuse} from './analysis-reuse.ts'
import {createAnalysisQueue} from './analysis-queue.ts'
import {validateTranscript} from './transcript-validation.ts'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {probeMedia} from './breakdown.ts'
const exec=promisify(execFile)
/** 20 ms RMS frames; silence and energy-onset candidates are measurements, not semantic labels. */
export function analyzeEnergy(samples:Float32Array,rate=16000){
 const hop=Math.round(rate*.02),energy:number[]=[]
 for(let i=0;i<samples.length;i+=hop){let sum=0;for(let j=i;j<Math.min(samples.length,i+hop);j++)sum+=samples[j]!*samples[j]!;energy.push(Math.sqrt(sum/Math.min(hop,samples.length-i)))}
 const max=energy.reduce((a,b)=>Math.max(a,b),0),floor=Math.max(.004,max*.025)
 const silence:{start:number;end:number}[]=[],beats:number[]=[];let start:number|null=null,last=-1
 for(let i=0;i<=energy.length;i++){
  if(i<energy.length&&energy[i]!<floor){start??=i;continue}
  if(start!==null){if(i-start>=10)silence.push({start:start*.02,end:Math.min(samples.length/rate,i*.02)});start=null}
  if(i<2||i>=energy.length)continue
  const previous=(energy[i-1]!+energy[i-2]!)/2,t=i*.02
  if(t-last>=.24&&energy[i]!>Math.max(floor*3,previous*1.7)){beats.push(t);last=t}
 }
 return {duration:samples.length/rate,silence,beats}
}
/** language：识别语言（whisper 的写法，如 chinese）。不给就让模型自己判 —— tiny 判中文常判成英文，10-14 有一部片的中文旁白整句认成了英文 */
type AnalysisOptions = {speech?:boolean;signal?:AbortSignal;scope?:string;language?:string}
type Analysis = Awaited<ReturnType<typeof analyzeCutAudioInner>>
const reuse = createAnalysisReuse<Analysis>(r => r.transcriptValidation.status !== 'needs_review')
const queueAnalysis=createAnalysisQueue()
async function fileDigest(path:string,signal?:AbortSignal){
 const hash=createHash('sha256')
 for await(const chunk of createReadStream(path,{signal})) hash.update(chunk)
 return hash.digest('hex')
}
async function analysisVersion(speech:boolean){
 const files = ['smart-cut-analysis.ts','smart-cut-analysis-worker.ts','transcript-validation.ts']
 const hash=createHash('sha256')
 for(const file of files) hash.update(await readFile(resolve(import.meta.dirname,file)))
 if(speech){
  // Manifest hashes identify model weights; stat also invalidates replaced local files.
  const ready=JSON.parse(await readFile(resolve('.tools/audio-smart/ready.json'),'utf8'))
  hash.update(JSON.stringify(ready))
  for(const file of Object.keys(ready.files??{}).sort()){
   const location=resolve('.tools/audio-smart',file),s=await stat(location)
   hash.update(JSON.stringify([file,s.size,s.mtimeMs,s.ctimeMs]))
  }
 }
 return hash.digest('hex')
}
export async function analyzeCutAudio(path:string,options:AnalysisOptions={}){
 options.signal?.throwIfAborted()
 if(options.speech&&!existsSync(resolve('.tools/audio-smart/ready.json')))throw Error('语句识别模型尚未安装，请联系管理员')
 const before=await stat(path)
 const digest=await fileDigest(path,options.signal)
 const version=await analysisVersion(options.speech===true)
 const identity=(s:NonNullable<Awaited<ReturnType<typeof stat>>>)=>JSON.stringify([s.size,s.mtimeMs,s.ctimeMs,s.ino])
 if(identity(before)!==identity(await stat(path)))throw Error('素材正在变化，请读取更新后的素材再分析')
 const key=JSON.stringify([options.scope??resolve(path),digest,options.speech===true,version,options.speech?options.language??'':''])
 return reuse(key,signal=>queueAnalysis(async()=>{
   // The source can change while waiting for another analysis to finish.
   if(identity(before)!==identity(await stat(path)))throw Error('排队期间素材发生变化，请读取更新后的素材再分析')
   const result=await analyzeCutAudioInner(path,{...options,signal})
   if(identity(before)!==identity(await stat(path)))throw Error('分析期间素材发生变化，结果未复用，请重新读取素材')
   return result
 },signal),options.signal)
}
async function analyzeCutAudioInner(path:string,options:{speech?:boolean;signal?:AbortSignal;language?:string}){
 if(options.speech&&!existsSync(resolve('.tools/audio-smart/ready.json')))throw Error('语句识别模型尚未安装，请联系管理员')
 const meta=await probeMedia(path,options.signal)
 if(!meta.hasAudio)throw Error('素材没有音轨，无法分析语句或节拍')
 if(meta.duration<=0||meta.duration>1800)throw Error('语音分析支持 30 分钟以内素材')
 const dir=await mkdtemp(join(tmpdir(),'smart-analysis-')),pcm=join(dir,'audio.f32')
 try{
  await exec('ffmpeg',['-v','error','-i',path,'-t',String(meta.duration),'-vn','-ac','1','-ar','16000','-f','f32le',pcm],{signal:options.signal,maxBuffer:1<<20})
  const bytes=await readFile(pcm),samples=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))
  const energy=analyzeEnergy(samples)
  if(!options.speech||samples.every(v=>Math.abs(v)<.004))return {...energy,...validateTranscript({text:'',chunks:[]},energy.duration,options.speech===true),processingLocation:'server' as const}
  const {stdout}=await exec(process.execPath,[resolve(import.meta.dirname,'smart-cut-analysis-worker.ts'),pcm,...(options.language?[options.language]:[])],{signal:options.signal,maxBuffer:4<<20,timeout:900000})
  const line=stdout.split('\n').find(s=>s.startsWith('SMART_TRANSCRIPT '))
  if(!line)throw Error('语句识别未返回结果')
  const transcript=JSON.parse(line.slice(17))
  return {...energy,...validateTranscript(transcript,energy.duration),processingLocation:'server' as const}
 }finally{await rm(dir,{recursive:true,force:true})}
}
