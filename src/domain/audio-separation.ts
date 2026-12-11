import { randomUUID, createHash } from 'node:crypto'
import {localize} from '../archive.ts'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, rmSync, createReadStream } from 'node:fs'
import { resolve, relative } from 'node:path'
import { config, paths } from '../config.ts'
import { nodes } from '../db/index.ts'
import { probe } from '../pipeline/assemble.ts'
import { separateStems, audioSeparationAvailable } from '../pipeline/audio-separation.ts'
import { landSeparatedStems, separationSourceOfNode, type EditLanded } from './edit.ts'

export type AudioPick = 'vocals' | 'background'
export type ClipSeparationTarget = {nodeId:string;clipId:string;sourcePath?:string}
const outputVersion = 'bs-roformer-ep317-segment256-overlap2-mp3-v2-'+(config.audioSeparation.autocast?'autocast':'fp32')
type StemOutput = Awaited<ReturnType<typeof separateStems>>
export interface AudioSeparationJob {
  id:string; owner:string; filmId:string; nodeId:string; requestId:string; pick:AudioPick;
  source:string; sourceHash:string; createdAt:number; status:'queued'|'running'|'done'|'error'|'cancelled';
  result?:EditLanded; message?:string; attempts:number;
  output?:StemOutput; outputVersion?:string; reused?:boolean;
  timeline?:ClipSeparationTarget;
}
const root = resolve(config.dataDir, 'audio-separation-jobs')
const jobs = new Map<string, AudioSeparationJob>()
const running = new Map<string, AbortController>()
let tail = Promise.resolve()
const pending = new Set<string>()
async function fingerprint(path:string){
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(path))hash.update(chunk)
  return hash.digest('hex')
}
function persist(job:AudioSeparationJob) {
  mkdirSync(root,{recursive:true})
  const file=resolve(root,job.id+'.json'), temp=file+'.tmp'
  writeFileSync(temp,JSON.stringify(job),{mode:0o600});renameSync(temp,file)
}
function readJobs(){
  if(!existsSync(root))return
  for(const file of readdirSync(root).filter(f=>/^[a-f0-9-]+\.json$/.test(f))){
    try{
      const job=JSON.parse(readFileSync(resolve(root,file),'utf8')) as AudioSeparationJob
      if(job.id+'.json'!==file||typeof job.owner!=='string'||!['vocals','background'].includes(job.pick))continue
      if(!jobs.has(job.id))jobs.set(job.id,job)
    }catch{console.error('[audio-separation] 跳过损坏的任务记录')}
  }
}
readJobs()
export function listAudioSeparationJobs(owner:string,filmId:string,nodeId?:string){
  return [...jobs.values()].filter(j=>j.owner===owner&&j.filmId===filmId&&(!nodeId||j.nodeId===nodeId)).map(({source,sourceHash,owner,output,outputVersion,...j})=>j)
}
async function reusableOutput(job:AudioSeparationJob):Promise<StemOutput|undefined>{
  // Stay inside the same owner and film; never reuse by filename or request identity.
  for(const previous of [...jobs.values()].reverse()){
    if(previous.owner!==job.owner||previous.filmId!==job.filmId||previous.sourceHash!==job.sourceHash||previous.outputVersion!==outputVersion||!previous.output)continue
    const output=previous.output
    try{
      const [v,a,b]=await Promise.all([output.video?probe(output.video):Promise.resolve(null),probe(output.vocals),probe(output.background)])
      if((!output.video||v&&v.width===output.width&&v.height===output.height&&!v.hasAudio&&Math.abs(v.duration-output.durationSeconds)<.5)&&[a,b].every(p=>p.hasAudio&&!p.width&&Math.abs(p.duration-output.audioDurationSeconds)<.5))return output
    }catch{/* Missing or unreadable cached media is recomputed. */}
  }
}
export function cancelAudioSeparationJob(owner:string,id:string){
  const job=jobs.get(id)
  if(!job||job.owner!==owner)throw Error('任务不存在')
  if(job.status==='queued'||job.status==='running'){job.status='cancelled';persist(job);running.get(id)?.abort()}
  return job
}
function enqueue(job:AudioSeparationJob){
  if(job.status!=='queued'&&job.status!=='running')return Promise.resolve()
  if(pending.has(job.id))return tail
  pending.add(job.id)
  const queuedTimer=setTimeout(()=>{
    if(job.status==='queued'){job.status='error';job.message='音源分离等待超过30分钟，请稍后重试';persist(job)}
  },Math.max(1,job.createdAt+30*60_000-Date.now()))
  queuedTimer.unref()
  const task=tail.then(async()=>{
    clearTimeout(queuedTimer)
    if(job.status!=='queued'&&job.status!=='running'){pending.delete(job.id);return}
    const lease=resolve(root,job.id+'.lock')
    try{mkdirSync(lease);writeFileSync(resolve(lease,'pid'),String(process.pid))}catch(error){
      if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error
      try{
        const pid=Number(readFileSync(resolve(lease,'pid'),'utf8'))
        if(!Number.isInteger(pid)||pid<=0)throw Error('无效任务锁')
        try{process.kill(pid,0);pending.delete(job.id);return}catch(e){if((e as NodeJS.ErrnoException).code!=='ESRCH')throw e}
        rmSync(lease,{recursive:true,force:true});mkdirSync(lease);writeFileSync(resolve(lease,'pid'),String(process.pid))
      }catch{pending.delete(job.id);return}
    }
    const controller=new AbortController();running.set(job.id,controller)
    const remaining=job.createdAt+30*60_000-Date.now()
    const timer=setTimeout(()=>controller.abort(),Math.max(1,remaining))
    try{
      if(remaining<=0)throw Error('音源分离等待超过30分钟，请稍后重试')
      const n=nodes.get(job.nodeId)
      if(!n||n.filmId!==job.filmId)throw Error('源素材节点已删除')
      await localize(job.source) // 排队期间本机副本可能被删了（本机只做临时中转），跑之前拉回来
      if(separationSourceOfNode(n)?.path!==job.source||await fingerprint(job.source)!==job.sourceHash)throw Error('源素材已更换，请重新提取')
      controller.signal.throwIfAborted()
      // Recover a commit whose response/manifest write was interrupted.
      const outputs=nodes.list(job.filmId,n.canvasId).filter(n=>n.data.separationJobId===job.id)
      if(outputs.length===(job.output?.video===""?1:2)){
        job.result={op:job.pick,nodes:outputs.map(n=>({id:n.id,name:n.name,type:n.type as 'audio'|'video',path:String(n.data.separationPath)})),notes:[]}
      }else{
        job.status='running';persist(job)
        for(;;){
          job.attempts++;persist(job)
          try{
            const cached=await reusableOutput(job)
            const output=cached??await separateStems(job.source,resolve(paths.edit(job.filmId),job.id+'-'+job.attempts),controller.signal)
            controller.signal.throwIfAborted()
            const current=nodes.get(job.nodeId)
            if(!current||separationSourceOfNode(current)?.path!==job.source||await fingerprint(job.source)!==job.sourceHash)throw Error('源素材已更换或节点已删除')
            controller.signal.throwIfAborted()
            job.output=output;job.outputVersion=outputVersion;job.reused=!!cached;persist(job)
            job.result=await landSeparatedStems(job.nodeId,job.pick,output,job.owner==='local-cli'?null:job.owner,job.id)
            break
          }catch(error){
            if(controller.signal.aborted||/没有音轨|不超过3分钟|未安装|源素材|节点|路径/.test(String(error)))throw error
            await new Promise<void>((resolve,reject)=>{
              const end=()=>{clearTimeout(wait);reject(Error('已停止'))}
              const wait=setTimeout(()=>{controller.signal.removeEventListener('abort',end);resolve()},Math.min(job.attempts*5000,30000))
              controller.signal.addEventListener('abort',end,{once:true})
            })
          }
        }
      }
      job.status='done';delete job.message
    }catch(error){
      if((job as AudioSeparationJob).status!=='cancelled'){job.status='error';job.message=controller.signal.aborted?'音源分离等待超过30分钟，请稍后重试':String(error instanceof Error?error.message:error)}
    }finally{clearTimeout(timer);running.delete(job.id);pending.delete(job.id);persist(job);rmSync(lease,{recursive:true,force:true})}
  })
  tail=task.catch(()=>{});return task
}
export function resumeAudioSeparationJobs(){
  for(const job of jobs.values())if(job.status==='queued'||job.status==='running')enqueue(job)
  return tail
}
export async function startAudioSeparation(owner:string,nodeId:string,pick:AudioPick,requestId:string,timeline?:ClipSeparationTarget){
  if(!['vocals','background'].includes(pick))throw Error('请选择人声或背景音')
  if(!requestId||requestId.length>128)throw Error('缺少有效任务身份')
  const sameTarget=(job:AudioSeparationJob)=>job.timeline?.nodeId===timeline?.nodeId&&job.timeline?.clipId===timeline?.clipId
  const validateTarget=()=>{
    if(!timeline)return
    const source=nodes.get(nodeId),target=nodes.get(timeline.nodeId),data=target?.data.clipTimelineData as {clips?:{id:string;sourceNodeId:string}[]}|undefined
    if(!source||!target||target.filmId!==source.filmId||target.canvasId!==source.canvasId||target.type!=='video-clip'||!target.params.smartCut||!data?.clips?.some(c=>c.id===timeline.clipId&&c.sourceNodeId===nodeId))throw Error('剪辑片段已更换或删除，请重新打开剪辑台')
  }
  const existing=[...jobs.values()].find(j=>j.owner===owner&&j.requestId===requestId)
  if(existing){if(existing.nodeId!==nodeId||existing.pick!==pick||!sameTarget(existing))throw Error('相同任务身份不能更换源素材、剪辑片段或提取类型');return {job:existing,done:enqueue(existing)}}
  validateTarget()
  if(!audioSeparationAvailable())throw Error('音源分离模型尚未安装')
  const node=nodes.get(nodeId),source=node&&separationSourceOfNode(node)
  if(!node||!source)throw Error('源节点没有可读取的音视频')
  await localize(source.path) // 本机只做临时中转：素材可能只在云上
  const info=await probe(source.path)
  if(!info.hasAudio)throw Error('该素材没有音轨，无法提取')
  if(info.duration>180)throw Error('人声与背景音提取支持不超过3分钟的素材')
  const sourceHash=await fingerprint(source.path)
  validateTarget()
  // Recheck after await: concurrent HTTP requests must share one accepted job.
  const duplicate=[...jobs.values()].find(j=>j.owner===owner&&(j.requestId===requestId||(j.nodeId===nodeId&&j.pick===pick&&sameTarget(j)&&['queued','running'].includes(j.status))))
  if(duplicate){if(duplicate.nodeId!==nodeId||duplicate.pick!==pick||!sameTarget(duplicate))throw Error('任务身份冲突');return {job:duplicate,done:enqueue(duplicate)}}
  if([...jobs.values()].some(j=>j.owner===owner&&j.nodeId===nodeId&&['queued','running'].includes(j.status)))throw Error('当前素材正在分离，请等待完成')
  if([...jobs.values()].filter(j=>j.owner===owner&&['queued','running'].includes(j.status)).length>=3)throw Error('已有3个音源分离任务，请等待完成')
  const job:AudioSeparationJob={id:randomUUID(),owner,nodeId,filmId:node.filmId,requestId,pick,source:source.path,sourceHash,status:'queued',createdAt:Date.now(),attempts:0,...timeline?{timeline:{nodeId:timeline.nodeId,clipId:timeline.clipId,sourcePath:relative(config.dataDir,source.path)}}:{}}
  jobs.set(job.id,job);persist(job);return {job,done:enqueue(job)}
}
