import { randomUUID, createHash } from 'node:crypto'
import { localize } from '../archive.ts'
import { mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync, existsSync, rmSync, createReadStream } from 'node:fs'
import { resolve } from 'node:path'
import { config } from '../config.ts'
import { artifacts, db, edges, films, nodes } from '../db/index.ts'
import { enhanceConfig, uploadVideoEnhance, quoteVideoEnhance, createVideoEnhance, getJob, GatewayError } from '../gateway/client.ts'
import { collectOne, toolStamp } from '../pipeline/generate.ts'
import { toolPrice } from './tool-pricing.ts'
import { toolPriceRule } from './canvas-tools.ts'
import { inspectDepthVideo } from '../pipeline/video-depth.ts'
import { videoOfNode } from './edit.ts'
import { boxOf } from './groups.ts'
import { ENHANCE_UPLOAD_BUDGET, ENHANCE_UPLOAD_RETRY_BUDGET, prepareVideoEnhanceInput } from '../pipeline/video-enhance-input.ts'

type Params = Record<string, unknown>
interface EnhanceDraft {
  id:string; owner:string; filmId:string; nodeId:string; sourceNodeId:string; requestId:string;
  source:string; sourceHash:string; createdAt:number; seconds:number; width:number; height:number;
  inputId?:string; expiresAt?:number; quote?:Params; quoteId?:string; quoteAt?:number;
  clientToken?:string; artifactId?:string; jobId?:string; message?:string;
  progress?:number; stage?:string; upstreamMessage?:string; lastCheckedAt?:number;
}
const root=resolve(config.dataDir,'video-enhance-jobs')
mkdirSync(root,{recursive:true})
const file=(id:string)=>resolve(root,id+'.json')
function save(j:EnhanceDraft){const tmp=file(j.id)+'.'+process.pid+'.tmp';writeFileSync(tmp,JSON.stringify(j),{mode:0o600});renameSync(tmp,file(j.id))}
function records():EnhanceDraft[]{return readdirSync(root).filter(f=>/^[a-f0-9-]+[.]json$/.test(f)).flatMap(f=>{try{return [JSON.parse(readFileSync(resolve(root,f),'utf8'))]}catch{return []}})}
function owned(owner:string,id:string){
  if(!/^[a-f0-9-]+$/.test(id))throw Error('高清任务不存在')
  const j=records().find(j=>j.id===id&&j.owner===owner)
  if(!j||films.get(j.filmId)?.ownerSub!==owner)throw Error('高清任务不存在')
  return j
}
// Filesystem lock also serializes CLI and HTTP processes. A dead process leaves a recoverable lock.
async function locked<T>(key:string,work:()=>Promise<T>):Promise<T>{
  const lock=resolve(root,createHash('sha256').update(key).digest('hex')+'.lock')
  try{mkdirSync(lock)}catch{
    let pid=0;try{pid=Number(readFileSync(resolve(lock,'pid'),'utf8'))}catch{}
    if(pid){try{process.kill(pid,0);throw Error('高清任务正在处理，请稍后查询')}catch(e){if((e as NodeJS.ErrnoException).code!=='ESRCH')throw e}}
    else throw Error('高清任务正在处理，请稍后查询')
    rmSync(lock,{recursive:true,force:true});mkdirSync(lock)
  }
  writeFileSync(resolve(lock,'pid'),String(process.pid))
  try{return await work()}finally{rmSync(lock,{recursive:true,force:true})}
}
async function hash(path:string){const h=createHash('sha256');for await(const chunk of createReadStream(path))h.update(chunk);return h.digest('hex')}
async function checkSource(j:EnhanceDraft){
  const n=nodes.get(j.sourceNodeId),target=nodes.get(j.nodeId)
  if(!n||!target||n.filmId!==j.filmId||target.filmId!==j.filmId)throw Error('源视频或高清节点已删除')
  if(videoOfNode(n)?.path!==j.source||!(await localize(j.source))||await hash(j.source)!==j.sourceHash)throw Error('源视频已更换，请重新创建高清节点')
}
/**
 * 上游报的那个数 → **向用户报的那个数**。
 *
 * 「视频高清」是条上一颗，所有者能给它单独配价（后台「画布工具」）。
 * 配了之后这一处不换算的话，浮层上写着「确认高清 · 120 点」而账单扣 240 ——
 * 这条路整个绕开了 `domain/quote.ts`，所以那边出口那一层的换算够不着它。
 * 换算只用在**报价和余额闸**上：真发给上游的 reservedPointsMilli 一个字不动，
 * 那是上游自己的账。
 */
const hdPoints=(v:unknown)=>toolPrice(toolPriceRule('video-hd'),typeof v==='number'&&Number.isFinite(v)?v:null)

function isUploadTooLarge(error: unknown): error is GatewayError {
  return error instanceof GatewayError && error.status === 413
}

function mib(bytes: number): string {
  return (bytes / 1048576).toFixed(1)
}

/**
 * Prepare a bounded multipart input before asking the gateway for a quote.
 *
 * The provider's upload limit is not exposed by `/config`, and its reverse
 * proxy returns an HTML 413 page for an oversized multipart body. Keep that
 * implementation detail out of the canvas: retry once with a smaller cached
 * transcode, then return a stable Chinese error before quote or billing.
 */
async function uploadEnhanceInput(source: string): Promise<Record<string, unknown>> {
  let first: Awaited<ReturnType<typeof prepareVideoEnhanceInput>>
  try {
    first = await prepareVideoEnhanceInput(source, ENHANCE_UPLOAD_BUDGET)
  } catch (error) {
    throw new GatewayError(`高清源视频预处理失败：${error instanceof Error ? error.message : String(error)}`, 422, 'video_input_prepare_failed')
  }

  try {
    return await uploadVideoEnhance(first.path)
  } catch (error) {
    if (!isUploadTooLarge(error)) throw error

    let retry: Awaited<ReturnType<typeof prepareVideoEnhanceInput>>
    try {
      // A source below the first budget may still exceed an undocumented,
      // smaller provider limit. Force a real transcode in that case.
      retry = await prepareVideoEnhanceInput(source, ENHANCE_UPLOAD_RETRY_BUDGET, {
        force: !first.changed && first.originalBytes <= ENHANCE_UPLOAD_RETRY_BUDGET,
      })
    } catch (prepareError) {
      throw new GatewayError(`高清源视频上传体积过大（原文件约 ${mib(first.originalBytes)} MiB），系统自动压缩失败：${prepareError instanceof Error ? prepareError.message : String(prepareError)}`, 413, 'video_input_too_large')
    }

    try {
      return await uploadVideoEnhance(retry.path)
    } catch (retryError) {
      if (!isUploadTooLarge(retryError)) throw retryError
      throw new GatewayError(
        `高清源视频上传体积超过上游限制（原文件约 ${mib(first.originalBytes)} MiB），系统已自动压缩并重试，仍未被接受；未创建高清任务，也未扣点`,
        413,
        'video_input_too_large',
        retryError.body,
      )
    }
  }
}

export function publicEnhance(j:EnhanceDraft){
  const a=j.artifactId?artifacts.get(j.artifactId):null
  const status=a?.status==='completed'?'completed':a?.status==='failed'?'failed':j.clientToken?(j.jobId?'running':'uncertain'):'draft'
  const explicitMessage=status==='failed'||status==='uncertain' ? (a?.error||j.message||null) : null
  return {id:j.id,filmId:j.filmId,nodeId:j.nodeId,sourceNodeId:j.sourceNodeId,seconds:j.seconds,width:j.width,height:j.height,
    status,
    parameters:j.quote?.parameters??{},quote:j.quote?{estimatedPoints:hdPoints(j.quote.estimatedPoints),reservedPoints:hdPoints(j.quote.reservedPoints),warnings:j.quote.warnings}:null,
    quoteId:j.quoteId,jobId:j.jobId,points:a?.points,artifactId:a?.id,message:explicitMessage,
    progress:typeof j.progress==='number'?j.progress:undefined,stage:j.stage||undefined,upstreamMessage:j.upstreamMessage||undefined}
}
export function listVideoEnhance(owner:string,filmId:string){return records().filter(j=>j.owner===owner&&j.filmId===filmId&&nodes.get(j.nodeId)).map(publicEnhance)}
export async function createEnhanceDraft(owner:string,sourceNodeId:string,requestId:string){
  if(!requestId||requestId.length>128)throw Error('缺少有效任务身份')
  return locked(owner+':'+requestId,async()=>{
    const previous=records().find(j=>j.owner===owner&&j.requestId===requestId)
    if(previous){if(previous.sourceNodeId!==sourceNodeId||!nodes.get(previous.nodeId))throw Error('任务身份已使用，请创建新的高清节点');return publicEnhance(previous)}
    const n=nodes.get(sourceNodeId),v=n&&videoOfNode(n)
    if(!n||!v||films.get(n.filmId)?.ownerSub!==owner)throw Error('源视频不存在')
    const c=await enhanceConfig();if(!c.enabled)throw Error(String(c.unavailableReason||'高清服务暂不可用'))
    await localize(v.path) // 本机只做临时中转：视频可能只在云上
    const meta=await inspectDepthVideo(v.path),seconds=meta.videoDuration||meta.duration
    if(!(seconds>0)||seconds>600)throw Error('高清支持10分钟以内的视频')
    const b=boxOf(n),x=n.x+b.w+90;let y=n.y
    for(;;){const hit=nodes.list(n.filmId,n.canvasId).find(o=>{const s=boxOf(o);return o.x<x+b.w&&o.x+s.w>x&&o.y<y+b.h&&o.y+s.h>y});if(!hit)break;y=hit.y+boxOf(hit).h+60}
    const j:EnhanceDraft={id:randomUUID(),owner,filmId:n.filmId,nodeId:randomUUID(),sourceNodeId,requestId,source:v.path,sourceHash:await hash(v.path),createdAt:Date.now(),seconds,width:meta.width,height:meta.height}
    db.exec('BEGIN')
    try{nodes.create(n.filmId,{id:j.nodeId,type:'video',canvasId:n.canvasId,name:'视频高清',x,y,params:{tier:'draft'},data:{videoEnhance:true,enhanceJobId:j.id,width:meta.width,height:meta.height,seconds}});edges.create(n.filmId,{sourceId:n.id,targetId:j.nodeId});save(j);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');rmSync(file(j.id),{force:true});throw e}
    return publicEnhance(j)
  })
}
export async function quoteEnhance(owner:string,id:string,parameters:Params){
  return locked(id,async()=>{
    const j=owned(owner,id);if(j.clientToken)throw Error('任务已提交，不能更换参数；请查询原任务')
    await checkSource(j)
    // Invalidate the old confirmation even when a new quote fails.
    delete j.quote;delete j.quoteId;delete j.quoteAt;save(j)
    if(!j.inputId||!Number.isFinite(j.expiresAt)||!j.expiresAt||j.expiresAt<Date.now()+60_000){const input=await uploadEnhanceInput(j.source);if(typeof input.inputId!=='string')throw Error('上游未返回素材身份');j.inputId=input.inputId;j.expiresAt=typeof input.expiresAt==='number'?input.expiresAt:Date.parse(String(input.expiresAt));save(j)}
    const q=await quoteVideoEnhance(j.inputId,parameters)
    if(!q.parameters||typeof q.parameters!=='object'||!Number.isSafeInteger(q.reservedPointsMilli)||Number(q.reservedPointsMilli)<0)throw Error('上游报价无效，未提交任务')
    j.quote=q;j.quoteId=randomUUID();j.quoteAt=Date.now();j.message=undefined;save(j);return publicEnhance(j)
  })
}
export async function confirmEnhance(owner:string,id:string,quoteId:string,gate:(points:number)=>void=()=>{}){
  return locked(id,async()=>{
    const j=owned(owner,id)
    if(j.quoteId!==quoteId||!j.quote)throw Error('报价已更新，请重新确认')
    if(j.artifactId&&artifacts.get(j.artifactId)?.status==='failed')throw Error('高清任务已失败，请从源视频重新创建')
    if(j.jobId)return publicEnhance(j)
    const firstAttempt=!j.clientToken
    if(!j.clientToken){
      if(!j.quoteAt||Date.now()-j.quoteAt>300_000)throw Error('报价已过期，请重新获取')
      await checkSource(j);gate(hdPoints(Number(j.quote.reservedPointsMilli)/1000)??Number(j.quote.reservedPointsMilli)/1000)
      // 盖上「视频高清」那颗的名字和当时的价。这条路不经过 run.ts 的 dispatch，
      // 漏了的话后台给它配的价永远不生效；结算走 collectOne → persist()，那边认 params.toolPrice
      const a=artifacts.create({nodeId:j.nodeId,filmId:j.filmId,kind:'video',tier:'draft',model:'video-enhance',prompt:'视频高清',params:{videoEnhance:true,...j.quote.parameters as Params,...toolStamp('video-hd')},userId:owner})
      j.artifactId=a.id;j.clientToken=randomUUID();save(j)
    }
    // Persist identity BEFORE networking. Ambiguous responses always reuse the same token.
    try{
      const job=await createVideoEnhance(j.inputId!,j.quote.parameters as Params,j.clientToken,Number(j.quote.reservedPointsMilli))
      if(!job.id)throw Error('上游未返回任务号，继续查询原请求')
      j.jobId=job.id;j.message=undefined;save(j)
      artifacts.patch(j.artifactId!,{jobId:job.id,status:'running',error:null})
    }catch(e){
      j.message=e instanceof Error?e.message:'高清提交响应不明';save(j)
      // A first explicit rejection is terminal. After an ambiguous response, preserve
      // the original identity: a later auth/config error does not prove it never ran.
      if(firstAttempt&&e instanceof GatewayError&&[400,401,402,403,404,413,415,422].includes(e.status)){
        artifacts.patch(j.artifactId!,{status:'failed',error:j.message})
      }
      throw e
    }
    return publicEnhance(j)
  })
}
export async function refreshEnhance(owner:string,id:string){
  return locked(id,async()=>{
  const j=owned(owner,id)
  if(j.jobId&&j.artifactId){
    const a=artifacts.get(j.artifactId)
    // Recover the gap between durable job receipt and artifact update.
    if(a&&!a.jobId)artifacts.patch(a.id,{jobId:j.jobId,status:'running'})
    // A short result-collection timeout is not a task failure. Ask the upstream
    // job endpoint for its live progress and only collect media once it is done.
    try {
      const upstream=await getJob('videos',j.jobId)
      j.progress=typeof upstream.progress==='number'?Math.max(0,Math.min(100,upstream.progress)):undefined
      j.stage=upstream.stage
      j.upstreamMessage=upstream.message
      j.lastCheckedAt=Date.now()
      if(upstream.status==='failed') {
        const failure=(typeof upstream.error==='string'?upstream.error:upstream.error?.message)||upstream.message||'上游高清任务失败'
        artifacts.patch(j.artifactId,{status:'failed',error:failure})
      } else if(upstream.status==='completed') await collectOne(j.artifactId,{},1000)
      else if(a?.error&&/超时|timeout/i.test(a.error)) artifacts.patch(a.id,{error:null,status:'running'})
      save(j)
    } catch {
      // Query/network timeout leaves the durable task running and retryable.
      if(a?.error&&/超时|timeout/i.test(a.error)) artifacts.patch(a.id,{error:null,status:'running'})
    }
  }
  return publicEnhance(j)
  })
}

export async function resumeVideoEnhanceJobs(){
  for(const j of records()){
    if(!j.jobId||!j.artifactId||!nodes.get(j.nodeId))continue
    const a=artifacts.get(j.artifactId)
    if(!a||a.status==='completed'||a.status==='failed')continue
    try{await refreshEnhance(j.owner,j.id)}catch{ /* Retry at the next sweep. */ }
  }
}
