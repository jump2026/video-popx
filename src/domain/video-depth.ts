import { randomUUID, createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, rmSync, createReadStream } from 'node:fs'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Transform, type Readable } from 'node:stream'
import { relative, resolve } from 'node:path'
import { config, paths } from '../config.ts'
import { artifacts, db, edges, nodes } from '../db/index.ts'
import { archive, localize } from '../archive.ts'
import { depthResolution, inspectDepthVideo, type DepthResolution } from '../pipeline/video-depth.ts'
import { videoOfNode } from './edit.ts'
import { boxOf } from './groups.ts'

type Status = 'draft' | 'queued' | 'running' | 'done' | 'error' | 'cancelled'
export interface VideoDepthJob {
  id: string; owner: string; filmId: string; canvasId: string; sourceNodeId: string; nodeId: string;
  requestId: string; runRequestId?: string; source: string; sourceHash: string;
  width: number; height: number; seconds: number; resolution: DepthResolution; fps: 30 | 60 | 120;
  status: Status; progress: number; stage: string; message?: string; createdAt: number; submittedAt?: number;
  attempts: number; artifactId?: string; clientId?: string; leaseUntil?: number;
  output?: {path: string; width: number; height: number; duration: number; fps: number; resolution: DepthResolution};
}
const root = resolve(config.dataDir, 'video-depth-jobs')
const jobs = new Map<string, VideoDepthJob>(), uploads = new Set<string>()
const LEASE_MS = 90_000
const active = (j: VideoDepthJob) => j.status === 'queued' || j.status === 'running'
function persist(j: VideoDepthJob) {
  mkdirSync(root, { recursive: true })
  const file = resolve(root, j.id + '.json')
  const temp = file + '.' + process.pid + '.tmp'
  writeFileSync(temp, JSON.stringify(j), { mode: 0o600 }); renameSync(temp, file)
}
function sync(j: VideoDepthJob) {
  persist(j)
  const node = nodes.get(j.nodeId)
  if (node && node.filmId === j.filmId) nodes.update(node.id, { data: { ...node.data,
    isDepthMapRefOutput: true, depthJobId: j.id, depthStatus: j.status,
    depthResolution: j.resolution, depthFps: j.fps || 30, depthSeconds: j.seconds, depthProgress: j.progress,
    depthStage: j.stage, depthMessage: j.message ?? null } })
}
if (existsSync(root)) for (const file of readdirSync(root).filter(f => /^[a-f0-9-]+[.]json$/.test(f))) {
  try {
    const j = JSON.parse(readFileSync(resolve(root, file), 'utf8')) as VideoDepthJob
    if (j.id + '.json' === file && typeof j.owner === 'string' && typeof j.source === 'string') jobs.set(j.id, j)
  } catch { console.error('[video-depth] 跳过损坏的任务记录') }
}
// CLI and HTTP share persisted metadata; always observe external cancellation.
function refreshJob(j: VideoDepthJob) {
  try {
    const saved=JSON.parse(readFileSync(resolve(root,j.id+'.json'),'utf8'))
    if(saved.id===j.id && saved.owner===j.owner) Object.assign(j,saved)
  } catch {}
}
let lastDiscovery=0
function discoverJobs() {
  if(Date.now()-lastDiscovery<1000 || !existsSync(root))return
  lastDiscovery=Date.now()
  for(const file of readdirSync(root).filter(f=>/^[a-f0-9-]+[.]json$/.test(f))) {
    const id=file.slice(0,-5)
    if(jobs.has(id))continue
    try {const j=JSON.parse(readFileSync(resolve(root,file),'utf8')) as VideoDepthJob
      if(j.id===id && typeof j.owner==='string' && typeof j.source==='string')jobs.set(id,j)
    } catch {}
  }
}
export function publicDepthJob(j: VideoDepthJob) {
  const { owner, source, sourceHash, output, ...publicJob } = j
  return {...publicJob, fps: j.fps || 30, execution: 'browser', sourceUrl: '/media/' + relative(config.dataDir, source).split('/').map(encodeURIComponent).join('/'), sourceHash}
}
export function listVideoDepthJobs(owner: string, filmId: string) {
  discoverJobs()
  for (const j of jobs.values()) if (j.owner === owner && j.filmId === filmId) {refreshJob(j);expire(j)}
  return [...jobs.values()].filter(j => j.owner === owner && j.filmId === filmId && nodes.get(j.nodeId)).map(publicDepthJob)
}
function owned(owner: string, id: string) {
  discoverJobs()
  const j = jobs.get(id)
  if (!j || j.owner !== owner) throw Error('深度任务不存在')
  refreshJob(j)
  return j
}
async function fingerprint(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
async function checkSource(j: VideoDepthJob) {
  const source = nodes.get(j.sourceNodeId), target = nodes.get(j.nodeId)
  if (!source || !target || source.filmId !== j.filmId || target.filmId !== j.filmId) throw Error('源视频或结果节点已删除')
  // 本机只做临时中转：排队期间本机副本可能被删了，先从云上拉回来
  if (!(await localize(j.source))) throw Error('源视频文件已不存在，请重新上传')
  if (videoOfNode(source)?.path !== j.source || await fingerprint(j.source) !== j.sourceHash) throw Error('源视频已更换，请重新创建深度提取节点')
}
export async function createVideoDepthDraft(owner: string, sourceNodeId: string, requestId: string) {
  if (!requestId || requestId.length > 128) throw Error('缺少有效任务身份')
  const existing = () => [...jobs.values()].find(j => j.owner === owner && j.requestId === requestId)
  const acceptExisting = (j: VideoDepthJob) => {
    if (j.sourceNodeId !== sourceNodeId) throw Error('相同任务身份不能更换源视频')
    if (!nodes.get(j.nodeId)) throw Error('结果节点已删除，请重新创建')
    return j
  }
  discoverJobs()
  const old = existing(); if (old) return acceptExisting(old)
  const source = nodes.get(sourceNodeId), video = source && videoOfNode(source)
  if (!source || !video) throw Error('源节点没有可读取的视频')
  await localize(video.path) // 本机只做临时中转：视频可能只在云上
  const info = await inspectDepthVideo(video.path), seconds = info.videoDuration || info.duration
  depthResolution('480p', seconds)
  if (!info.width || !info.height) throw Error('源视频无法读取')
  const hash = await fingerprint(video.path)
  const duplicate = existing(); if (duplicate) return acceptExisting(duplicate)
  if ([...jobs.values()].filter(j => j.owner === owner && (active(j) || j.status === 'draft') && nodes.get(j.nodeId)).length >= 20) throw Error('待处理深度节点过多，请先完成或删除已有节点')
  const size = boxOf(source), x = source.x + size.w + 90
  let y = source.y
  for (;;) {
    const overlap = nodes.list(source.filmId, source.canvasId).find(n => {
      const b = boxOf(n); return n.x < x + size.w && n.x + b.w > x && n.y < y + size.h && n.y + b.h > y
    })
    if (!overlap) break
    y = overlap.y + boxOf(overlap).h + 60
  }
  const j: VideoDepthJob = { id: randomUUID(), owner, filmId: source.filmId, canvasId: source.canvasId,
    sourceNodeId, nodeId: randomUUID(), requestId, source: video.path, sourceHash: hash,
    width: info.width, height: info.height, seconds, resolution: '480p', fps: 30, status: 'draft', progress: 0,
    stage: '等待确认', createdAt: Date.now(), attempts: 0 }
  db.exec('BEGIN')
  try {
    nodes.create(source.filmId, { id: j.nodeId, type: 'video', canvasId: source.canvasId,
      name: '深度动作捕捉-' + (source.name || '视频'), x, y, params: { tier: 'draft' },
      data: { width: info.width, height: info.height, seconds, isDepthMapRefOutput: true,
        depthJobId: j.id, depthStatus: 'draft', depthResolution: '480p', depthSeconds: seconds,
        depthSourceNodeId: sourceNodeId } })
    edges.create(source.filmId, { sourceId: sourceNodeId, targetId: j.nodeId })
    persist(j); db.exec('COMMIT'); jobs.set(j.id, j)
  } catch (e) { db.exec('ROLLBACK'); rmSync(resolve(root, j.id + '.json'), { force: true }); throw e }
  return j
}
// A lease records browser ownership only. No request can enqueue server inference.
function expire(j: VideoDepthJob) {
  if (active(j) && (!j.clientId || (j.leaseUntil || 0) < Date.now()) && !uploads.has(j.id)) {
    j.status = 'error'; j.stage = '本地处理已中断'; j.message = '处理页面已关闭或连接中断，请重新提取'; sync(j)
  }
}
function depthFps(value: unknown): 30 | 60 | 120 {
  const fps = Number(value)
  if (fps !== 30 && fps !== 60 && fps !== 120) throw Error('请选择30、60或120 FPS')
  return fps
}
export async function confirmVideoDepth(owner: string, id: string, resolution: unknown, fpsValue: unknown, requestId = '', clientId = '') {
  // Keep the pre-FPS call shape (resolution, requestId, clientId) for CLI/tests.
  if (typeof fpsValue === 'string' && !/^\d+$/.test(fpsValue)) {
    clientId = requestId || ''
    requestId = fpsValue
    fpsValue = 30
  }
  const j = owned(owner, id), resolved = depthResolution(resolution, j.seconds), fps = depthFps(fpsValue)
  if (!requestId || requestId.length > 128 || !clientId || clientId.length > 128) throw Error('请在画布页面使用本机深度提取')
  expire(j)
  if (j.status === 'done') return {job: j, done: Promise.resolve()}
  if (active(j)) {
    if (j.clientId !== clientId || j.runRequestId !== requestId) throw Error('另一页面正在处理此任务')
    if (j.resolution !== resolved || j.fps !== fps) throw Error('已提交任务不能更换参数')
    return {job: j, done: Promise.resolve()}
  }
  await checkSource(j)
  if (active(j)) return confirmVideoDepth(owner,id,resolution,fps,requestId,clientId)
  if (uploads.has(id)) throw Error('上一结果正在保存，请稍后重试')
  if ([...jobs.values()].filter(x => x.owner === owner && active(x)).length >= 3) throw Error('已有3个深度提取任务，请等待完成')
  j.resolution = resolved; j.fps = fps; j.runRequestId = requestId; j.clientId = clientId; j.leaseUntil = Date.now()+LEASE_MS
  j.status = 'queued'; j.stage = '等待本机处理'; j.progress = 0; j.submittedAt = Date.now(); j.attempts++
  delete j.message; delete j.output; sync(j)
  return {job: j, done: Promise.resolve()}
}
function clientJob(owner: string, id: string, clientId: string, requestId: string) {
  const j = owned(owner,id); expire(j)
  if (j.clientId !== clientId || j.runRequestId !== requestId) throw Error('本地任务身份已失效')
  return j
}
export function updateLocalVideoDepth(owner: string,id: string,clientId: string,requestId: string,progress: unknown,stage: unknown,error?: unknown) {
  const j=clientJob(owner,id,clientId,requestId)
  if (!active(j)) return publicDepthJob(j)
  if (!nodes.get(j.nodeId) || !nodes.get(j.sourceNodeId)) return cancelVideoDepth(owner,id)
  j.leaseUntil=Date.now()+LEASE_MS
  if (typeof error === 'string') {j.status='error';j.stage='提取失败';j.message=error.slice(0,300)}
  else {
    j.status='running'
    if (typeof progress === 'number' && Number.isFinite(progress)) j.progress=Math.max(j.progress,Math.min(99,Math.max(0,progress)))
    if (typeof stage === 'string') j.stage=stage.slice(0,80)
  }
  sync(j);return publicDepthJob(j)
}
export function cancelVideoDepth(owner: string,id: string) {
  const j=owned(owner,id)
  if (active(j) || j.status === 'draft') {j.status='cancelled';j.stage='已停止';sync(j)}
  return publicDepthJob(j)
}
export async function saveLocalVideoDepth(owner: string,id: string,clientId: string,requestId: string,hash: string,body: Readable) {
  const j=clientJob(owner,id,clientId,requestId)
  if (j.status === 'done') {body.resume();return publicDepthJob(j)}
  if (!active(j)) throw Error('任务已停止或失效，请重新提取')
  if (hash !== j.sourceHash) throw Error('源视频不匹配，请重新提取')
  if (uploads.has(id)) throw Error('结果正在保存，请稍后查询')
  uploads.add(id)
  const directory=resolve(paths.edit(j.filmId),'depth-'+j.id)
  mkdirSync(directory,{recursive:true})
  const temp=resolve(directory,'upload-'+randomUUID()+'.mp4'),output=resolve(directory,'depth.mp4')
  try {
    await checkSource(j)
    let bytes=0
    const limit=new Transform({transform(chunk,_encoding,callback){
      bytes+=chunk.length
      callback(bytes>512*1024*1024 || !active(j) ? Error('上传超限或任务已停止') : null,chunk)
    }})
    await pipeline(body,limit,createWriteStream(temp,{flags:'wx'}))
    const result=await inspectDepthVideo(temp),size=j.resolution==='720p'?720:480
    const scale=size/Math.min(j.width,j.height),width=Math.round(j.width*scale/2)*2,height=Math.round(j.height*scale/2)*2
    if (result.width!==width || result.height!==height || result.hasAudio || Math.abs((result.videoDuration||result.duration)-j.seconds)>.15) throw Error('本地深度视频的尺寸、时长或音轨不符合要求')
    await checkSource(j)
    refreshJob(j)
    if (!active(j)) throw Error('任务已停止')
    const existing=artifacts.forNode(j.nodeId).find(a=>a.params.depthJobId===id && a.status==='completed')
    if (existing) j.artifactId=existing.id
    else {
      renameSync(temp,output)
      db.exec('BEGIN')
      try {
        const a=artifacts.create({filmId:j.filmId,nodeId:j.nodeId,kind:'video',tier:'draft',model:'video_depth_anything',prompt:'',userId:owner==='local-cli'?null:owner,
          params:{depthJobId:id,resolution:j.resolution,encoder:'vits',execution:'browser',sourceNodeId:j.sourceNodeId}})
        artifacts.patch(a.id,{status:'completed',path:relative(config.dataDir,output),points:0,error:null})
        const node=nodes.get(j.nodeId)!
        nodes.update(node.id,{data:{...node.data,width,height,seconds:result.duration}})
        db.exec('COMMIT');j.artifactId=a.id
      } catch(e) {db.exec('ROLLBACK');throw e}
    }
    j.status='done';j.progress=100;j.stage='提取完成';delete j.message;sync(j)
    const a=j.artifactId ? artifacts.get(j.artifactId) : null;if(a?.path)void archive(a.path).catch(e=>console.error('[video-depth archive]',e))
    return publicDepthJob(j)
  } finally {uploads.delete(id);rmSync(temp,{force:true})}
}
export function resumeVideoDepthJobs() {
  for (const j of jobs.values()) {
    const committed=active(j)&&artifacts.forNode(j.nodeId).find(a=>a.params.depthJobId===j.id&&a.status==='completed')
    if(committed){j.artifactId=committed.id;j.status='done';j.progress=100;j.stage='提取完成';sync(j)}
    else expire(j)
  }
  return Promise.resolve()
}
