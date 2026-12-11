import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-submission-'))
process.env.DATA_DIR=dir
process.env.POPX_API_BASE='https://fixture.invalid'
process.env.POPX_GENERATION_API_KEY='fixture'
process.env.POPX_OPEN_STORAGE_CLIENT_ID=''
const {db,films,nodes,artifacts}=await import('../src/db/index.ts')
const {expireStale,unstickRuns}=await import('../src/domain/run.ts')
const {beginSubmission,endSubmission}=await import('../src/pipeline/submission.ts')
const {produceVideo,collectOne}=await import('../src/pipeline/generate.ts')
const {failCard}=await import('../src/domain/failure.ts')
const film=films.create({title:'提交恢复测试'})
function fixture(name:string,age=3600000){
 const n=nodes.create(film.id,{type:'video',name})
 const a=artifacts.create({filmId:film.id,nodeId:n.id,kind:'video',model:'fixture-video',prompt:'fixture',params:{}})
 const at=Date.now()-age
 db.prepare('UPDATE artifacts SET createdAt=? WHERE id=?').run(at,a.id)
 nodes.update(n.id,{data:{run:{status:'running',artifactId:null,jobId:null,points:null,message:null,at:at-1}}})
 return a
}
const old=fixture('interrupted'),live=fixture('active'),young=fixture('recent',1000),accepted=fixture('accepted',30*60000)
artifacts.patch(accepted.id,{jobId:'accepted',status:'running'})
beginSubmission(live.id)
const native=globalThis.fetch
let posts=0,mode='network',urls:string[]=[]
const model={id:'fixture-video',label:'Fixture',provider:'test',billingType:'per_second',pointRate:1,fixedPoints:null,modes:['text'],durations:[8],aspectRatios:['16:9'],resolutions:['720p'],maxReferenceImages:0,maxReferenceVideos:0,maxReferenceAudios:0,defaults:{durationSeconds:8,aspectRatio:'16:9',resolution:'720p'},capabilities:{}}
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=64x64:d=0.2','-c:v','libx264','-threads','1',join(dir,'sample.mp4')])
const video=readFileSync(join(dir,'sample.mp4'))
const waitAbort=(signal:AbortSignal)=>new Promise<Response>((_,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true})})
globalThis.fetch=async(input,init)=>{
 const url=new URL(String(input)); urls.push(url.pathname+url.search)
 if(init?.method==='POST'){
  posts++;assert.equal((init.body as FormData).get('clientToken')?.toString().length,36)
  assert.ok(init.signal)
  if(mode==='network')throw Error('connection reset')
  if(mode==='missing')return Response.json({status:'queued'})
  if(mode==='reject')return Response.json({error:{code:'invalid_parameter',message:'参数不合法'}},{status:400})
  if(mode==='slow')return waitAbort(init.signal!)
  return Response.json({jobId:'ordered',status:'queued'})
 }
 if(url.pathname==='/v1/videos/models')return Response.json({items:[model]})
 if(url.pathname.endsWith('/models')||url.pathname.endsWith('/channels')||url.pathname.endsWith('/operations'))return Response.json({items:[]})
 if(url.pathname.endsWith('/video')){
  assert.ok(init?.signal)
  if(url.search)return new Response(video,{headers:{'content-type':'video/mp4'}})
  if(mode==='fallback')return waitAbort(init!.signal!)
  if(mode==='html')return new Response('<html>bad</html>',{headers:{'content-type':'text/html'}})
  return new Response(video,{headers:{'content-type':'video/mp4'}})
 }
 return Response.json({jobId:url.pathname.split('/').at(-1),status:'completed',billing:{chargedPoints:0},media:{url:url.pathname+'/video',fallbackUrl:url.pathname+'/video?stored=1',backupStatus:mode==='ready'?'ready':'pending'},timing:{completedAt:Date.now()-1000}})
}
const keepAlive=setInterval(()=>{},1000)
const timeout=AbortSignal.timeout
try{
 assert.equal(unstickRuns(film.id),1)
 assert.equal(artifacts.get(old.id)!.status,'failed')
 assert.equal(failCard(artifacts.get(old.id)!).head,'提交未确认')
 assert.equal(failCard(artifacts.get(old.id)!).retry,'never')
 assert.equal((nodes.get(old.nodeId!)!.data.run as {status:string}).status,'failed')
 assert.equal(artifacts.get(live.id)!.status,'pending');assert.equal(artifacts.get(young.id)!.status,'pending');assert.equal(artifacts.get(accepted.id)!.status,'running')
 assert.equal(expireStale(film.id),0);assert.equal(unstickRuns(film.id),0);assert.equal(posts,0)
 endSubmission(live.id)
 const spec={model:model.id,prompt:'fixture',filmId:film.id,tier:'draft' as const,aspectRatio:'16:9',resolution:'720p',durationSeconds:8,wantAudio:false,tag:'fixture'}
 for(const scenario of ['network','missing','reject','slow']){
  mode=scenario;const n=nodes.create(film.id,{type:'video',name:scenario})
  AbortSignal.timeout=(ms:number)=>timeout(ms===120000?25:ms)
  const before:number=posts
  const a=await produceVideo({...spec,nodeId:n.id})
  assert.equal(posts-before,1,'never repeat ambiguous POST')
  assert.equal(a.status,'failed');assert.equal(a.jobId,null)
  assert.equal((a.params.submission as {stage:string}).stage,scenario==='reject'?'rejected':'uncertain')
  assert.equal((a.params.submission as {clientToken:string}).clientToken,a.id)
 }
 mode='ready';urls=[];const delivered=await collectOne(accepted.id)
 assert.equal(delivered.status,'completed');assert.deepEqual(readFileSync(join(dir,delivered.path!)),video)
 assert.ok(urls.some(x=>x.includes('stored=1')),'backup raced immediately')
 const fallback=fixture('slow primary');artifacts.patch(fallback.id,{status:'running',jobId:'fallback'})
 mode='fallback';AbortSignal.timeout=(ms:number)=>timeout(ms===60000?25:ms)
 const recovered=await collectOne(fallback.id)
 assert.equal(recovered.status,'completed')
 assert.equal((recovered.params.deliveryTiming as {source:string}).source,'stored')
 assert.deepEqual(readFileSync(join(dir,recovered.path!)),video)
 assert.equal(db.prepare('SELECT count(*) n FROM credit_ledger').get()!.n,0)
 console.log('PASS interrupted/recent/active/accepted states, persistent uncertainty, one POST with token, upload timeout, missing id, definitive rejection, stored video preference, stalled primary fallback, exact video bytes, no ledger mutation: '+dir)
}finally{clearInterval(keepAlive);globalThis.fetch=native;AbortSignal.timeout=timeout;endSubmission(live.id)}
