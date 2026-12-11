import {createHash} from 'node:crypto'
import {localize} from '../archive.ts'
import {createReadStream} from 'node:fs'
import {mkdir,mkdtemp,open,rm,rename} from 'node:fs/promises'
import {relative,resolve,sep} from 'node:path'
import {config,paths} from '../config.ts'
import {nodes} from '../db/index.ts'
import {probe} from '../pipeline/assemble.ts'
import {editAudioFiles,validateAudioEdit,type AudioEditSpec} from '../pipeline/audio-edit.ts'
import {landMany,type EditLanded} from './edit.ts'
import {ToolPreflightError} from './tool-execution.ts'
export async function audioFingerprint(path:string){const hash=createHash('sha256');for await(const bytes of createReadStream(path))hash.update(bytes);return hash.digest('hex')}
export function audioSource(nodeId:string){
 const node=nodes.get(nodeId);if(!node||node.type!=='audio'||typeof node.params.path!=='string')throw Error('源节点没有音频文件')
 const path=resolve(config.dataDir,node.params.path);if(!path.startsWith(config.dataDir+sep))throw Error('音频路径无效')
 return {node,path}
}
export async function replaceAudioNode(nodeId:string,expectedPath:string,body:AsyncIterable<Buffer>){
 const {node}=audioSource(nodeId);if(node.params.path!==expectedPath)throw Error('源音频已更换，请重新打开')
 await mkdir(paths.edit(node.filmId),{recursive:true});const dir=await mkdtemp(resolve(paths.edit(node.filmId),'audio-replace-')),file=resolve(dir,'audio.bin');let kept=false
 try{
  const handle=await open(file,'wx');let size=0,head=Buffer.alloc(0)
  try{for await(const bytes of body){size+=bytes.length;if(size>64*1024*1024)throw Error('音频不能超过64MB');if(head.length<16)head=Buffer.concat([head,bytes]).subarray(0,16);await handle.writeFile(bytes)}}finally{await handle.close()}
  const extension=head.toString('ascii',0,4)==='RIFF'&&head.toString('ascii',8,12)==='WAVE'?'.wav':head.toString('ascii',0,3)==='ID3'||head[0]===255&&(head[1]!&224)===224?'.mp3':head.toString('ascii',0,4)==='fLaC'?'.flac':head.toString('ascii',0,4)==='OggS'?'.ogg':undefined
  if(!extension)throw Error('请选择WAV、MP3、FLAC或OGG音频')
  const info=await probe(file);if(!info.hasAudio||info.width||!info.duration)throw Error('不是有效音频')
  const current=nodes.get(nodeId);if(!current||current.params.path!==expectedPath)throw Error('源音频已更换或删除')
  const target=resolve(dir,'audio'+extension);await rename(file,target)
  nodes.update(nodeId,{params:{...current.params,path:relative(config.dataDir,target)},data:{...current.data,seconds:info.duration}});kept=true;return {path:relative(config.dataDir,target),seconds:info.duration}
 }finally{if(!kept)await rm(dir,{recursive:true,force:true})}
}
export async function editAudioNode(nodeId:string,owner:string,spec:AudioEditSpec,requestId:string,upload?:{hash:string;sizes:number[];body:AsyncIterable<Buffer>}){
 // This entire phase is read-only. Failures here are definite non-execution.
 const {node,path,durations,sourceHash,operationHash}=await (async()=>{
  try{
   if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId))throw Error('缺少有效任务身份')
   const {node,path}=audioSource(nodeId);await localize(path) // 本机只做临时中转：音频可能只在云上
   const info=await probe(path)
   if(!info.hasAudio||info.width||!info.duration||info.duration>600)throw Error('音频应为10分钟以内的有效音轨')
   const durations=validateAudioEdit(spec,info.duration),sourceHash=await audioFingerprint(path)
   if(upload&&upload.hash!==sourceHash)throw Error('源音频已更换，请重新编辑')
   return {node,path,durations,sourceHash,operationHash:createHash('sha256').update(JSON.stringify(spec)).digest('hex')}
  }catch(error){throw new ToolPreflightError(error instanceof Error?error.message:String(error),{cause:error})}
 })()
 const recover=():EditLanded|undefined=>{
  const found=nodes.list(node.filmId,node.canvasId).filter(n=>n.data.audioEditRequestId===requestId)
  if(!found.length)return
  if(found.some(n=>n.data.audioEditSource!==nodeId||n.data.sourceHash!==sourceHash||n.data.audioEditSpecHash!==operationHash))throw Error('任务身份不能用于另一项编辑')
  if(found.length!==durations.length)throw Error('音频产物记录不完整')
  found.sort((a,b)=>Number(a.data.audioEditIndex)-Number(b.data.audioEditIndex))
  return {op:'audio-edit',nodes:found.map(n=>({id:n.id,name:n.name,type:'audio',path:String(n.params.path)})),notes:[]}
 }
 const recovered=recover();if(recovered)return recovered
 if(upload&&(!Array.isArray(upload.sizes)||upload.sizes.length!==durations.length||upload.sizes.some(n=>!Number.isInteger(n)||n<44)||upload.sizes.reduce((a,b)=>a+b,0)>96*1024*1024))throw Error('上传音频长度无效')
 await mkdir(paths.edit(node.filmId),{recursive:true});const dir=await mkdtemp(resolve(paths.edit(node.filmId),'audio-edit-'));let landed=false
 try{
  let outputs:string[]
  if(upload){
   outputs=upload.sizes.map((_,i)=>resolve(dir,'audio-'+i+(spec.op!=='speed'&&path.toLowerCase().endsWith('.mp3')?'.mp3':'.wav')))
   const handles=[]
   try{
    for(const output of outputs)handles.push(await open(output,'wx'))
    let index=0,written=0
    for await(const chunk of upload.body){let at=0;while(at<chunk.length){if(index>=handles.length)throw Error('上传音频长度不匹配');const size=Math.min(upload.sizes[index]!-written,chunk.length-at);await handles[index]!.writeFile(chunk.subarray(at,at+size));at+=size;written+=size;if(written===upload.sizes[index]){index++;written=0}}}
    if(index!==handles.length)throw Error('上传音频不完整')
   }finally{await Promise.all(handles.map(h=>h.close()))}
  }else outputs=await editAudioFiles(path,dir,spec,AbortSignal.timeout(120000))
  for(const [i,file] of outputs.entries()){const p=await probe(file);if(!p.hasAudio||p.width||Math.abs(p.duration-durations[i]!)>.15)throw Error('音频输出时长校验失败')}
  const current=nodes.get(nodeId)
  if(!current||current.params.path!==node.params.path||await audioFingerprint(path)!==sourceHash)throw Error('源音频已更换或删除')
  const concurrent=recover();if(concurrent)return concurrent
  const result=landMany('audio-edit',[node],outputs.map((file,i)=>({type:'audio' as const,name:(node.name||'音频')+(spec.op==='speed'?'_'+spec.speed+'x':spec.op==='trim'?'_截取':'_切分'+(i+1)),file,params:{},data:{seconds:durations[i],audioEditRequestId:requestId,audioEditSource:nodeId,audioEditSpecHash:operationHash,audioEditIndex:i,sourceHash,processingLocation:upload?'browser':'server',audioEditSpec:spec}})),[],owner,undefined)
  landed=true;return result
 }finally{if(!landed)await rm(dir,{recursive:true,force:true})}
}
