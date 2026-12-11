import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {Script, createContext} from 'node:vm'
const dir=mkdtempSync(join(tmpdir(),'popx-image-delivery-'))
process.env.DATA_DIR=dir
process.env.POPX_API_BASE='https://delivery-fixture.invalid'
process.env.POPX_GENERATION_API_KEY='fixture-key'
process.env.POPX_OPEN_STORAGE_CLIENT_ID=''
process.env.POPX_OPEN_STORAGE_CLIENT_SECRET=''
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=64x64','-frames:v','1','-threads','1',join(dir,'sample.png')])
const bytes=readFileSync(join(dir,'sample.png'))
const {films,nodes,artifacts,db}=await import('../src/db/index.ts')
const {collectOne}=await import('../src/pipeline/generate.ts')
const {syncNodeRun,expireStale}=await import('../src/domain/run.ts')
const {getJob,downloadArtifact}=await import('../src/gateway/client.ts')
const {resultDeliveryProgress,deliveryRetryDeferred}=await import('../src/pipeline/result-delivery.ts')
const film=films.create({title:'下载回退回归'})
const make=(id:string)=>{
 const n=nodes.create(film.id,{type:'image',name:id})
 const a=artifacts.create({filmId:film.id,nodeId:n.id,kind:'image',model:'midjourney-v8.2',prompt:'fixture',params:{}})
 artifacts.patch(a.id,{status:'running',jobId:id})
 nodes.update(n.id,{data:{run:{status:'running',artifactId:a.id,jobId:id,points:null,message:null,at:Date.now()}}})
 return a
}
let ready=false, primaryReady=false, html=false, missing=false, jobGone=false
const hits:string[]=[],native=globalThis.fetch
globalThis.fetch=async(input,init)=>{
 assert.equal(init?.method??'GET','GET','recovery must never submit a generation')
 const url=new URL(String(input));hits.push(url.pathname+url.search)
 assert.equal(url.host,'delivery-fixture.invalid')
 assert.equal(new Headers(init?.headers).get('authorization'),'Bearer fixture-key')
 if(url.pathname.endsWith('/image')){
  if(url.searchParams.has('stored')&&ready&&!missing||!url.searchParams.has('stored')&&primaryReady) return new Response(bytes,{headers:{'content-type':'image/png'}})
  if(missing)return new Response('missing',{status:404})
  if(html)return new Response('<html>challenge</html>',{headers:{'content-type':'text/html'}})
  return url.searchParams.has('stored')
   ? Response.json({code:'media_unavailable',error:'上游存储副本暂不可用'},{status:503})
   : new Response('<html><title>Just a moment...</title></html>',{status:403})
 }
 if(jobGone)return Response.json({code:'job_not_found',error:'任务不存在。'},{status:404})
 const id=url.pathname.split('/').at(-1)!
 return Response.json({jobId:id,status:'completed',progress:100,resultCount:4,pricing:{chargedPoints:2},billingAccount:{secretFixture:'must-not-persist'},historyItem:{id:'history-fixture'},results:[0,1,2,3].map(index=>({index,imageUrl:'/v1/images/jobs/'+id+'/results/'+index+'/image',fallbackUrl:'/v1/images/jobs/'+id+'/results/'+index+'/image?stored=1',storageState:'local',backupStatus:'pending',mimeType:'image/png',width:64,height:64}))})
}
try{
 const a=make('two-paths-fail'),failed=await collectOne(a.id)
 assert.equal(failed.status,'running');assert.equal(failed.path,null)
 assert.match(failed.error!,/HTTP 403/);assert.match(failed.error!,/存储副本暂不可用/)
 assert.equal((failed.params.resultDelivery as {stage:string}).stage,'receive_failed')
 assert.equal((failed.params.candidateDownloadErrors as unknown[]).length,4)
 assert.equal(hits.filter(h=>h.includes('stored')).length,4,'unavailable backup should wait for next collection')
 assert.ok(syncNodeRun(failed));assert.equal((nodes.get(a.nodeId!)!.data.run as {message:string}).message,failed.error)
 assert.equal(resultDeliveryProgress(JSON.parse(JSON.stringify(failed.params)))!.stage,'receive_failed','state survives restart')
 assert.equal(resultDeliveryProgress({resultDelivery:{stage:'receive_failed',message:'上游存储副本备份失败，需上游恢复文件'}})!.stage,'receive_blocked')
 const deferred={resultDelivery:{stage:'receive_failed',nextAttemptAt:1000}}
 assert.equal(deliveryRetryDeferred(deferred,999),true);assert.equal(deliveryRetryDeferred(deferred,1000),false)
 artifacts.mergeParams(a.id,{resultDelivery:{stage:'receive_failed',message:'备份失败',nextAttemptAt:Date.now()+300000}})
 const beforeRefresh=hits.length;await collectOne(a.id);await collectOne(a.id);assert.equal(hits.length,beforeRefresh,'page refresh must not bypass delivery cooldown')
 artifacts.mergeParams(a.id,{resultDelivery:failed.params.resultDelivery})
 db.prepare('UPDATE artifacts SET createdAt=? WHERE id=?').run(Date.now()-25*3600000,a.id)
 assert.equal(expireStale(film.id),0,'completed generation must not be expired as generation timeout')
 assert.ok(failed.params.completedResult,'capture receipt before downloading')
 assert.ok(!JSON.stringify(failed.params.completedResult).includes('secretFixture'),'do not persist account payload')
 ready=true;jobGone=true
 artifacts.mergeParams(a.id,{candidateRetryAt:0});const saved=await collectOne(a.id);assert.equal(saved.status,'completed');assert.equal((saved.params.candidates as unknown[]).length,4)
 assert.equal((saved.params.candidateDownloadErrors as unknown[]).length,0);assert.equal(saved.points,2);assert.equal(resultDeliveryProgress(saved.params),null)
 for(const c of saved.params.candidates as {path:string}[])assert.deepEqual(readFileSync(join(dir,c.path)),bytes)
 const hitCount=hits.length;await collectOne(a.id);assert.equal(hits.length,hitCount,'completed task is not recollected')
 assert.equal(artifacts.forNode(a.nodeId!).length,1,'one task and one artifact for four candidates')
 jobGone=false
 const b=make('primary-works');primaryReady=true;ready=false;const start=hits.length
 assert.equal((await collectOne(b.id)).status,'completed');assert.ok(hits.slice(start).some(h=>h.includes('stored')),'both download paths start immediately')
 const job=await getJob('images','normalization');assert.match(job.results![0]!.fallbackUrl!,/stored/);assert.equal(job.results![0]!.backupStatus,'pending')
 primaryReady=false;html=true;await assert.rejects(downloadArtifact('images','html','/image'),/没有返回图片文件/);html=false
 missing=true;const c=make('download-404');db.prepare('UPDATE artifacts SET createdAt=? WHERE id=?').run(Date.now()-3600000,c.id)
 const gone=await collectOne(c.id);assert.equal(gone.status,'running');assert.equal((gone.params.resultDelivery as {stage:string}).stage,'receive_failed','download 404 is not job missing')
 jobGone=true;missing=false;const orphan=make('missing-completed')
 artifacts.mergeParams(orphan.id,{resultDelivery:{stage:'receive_failed',message:'备份失败'}})
 db.prepare('UPDATE artifacts SET createdAt=? WHERE id=?').run(Date.now()-3600000,orphan.id)
 const unresolved=await collectOne(orphan.id);assert.equal(unresolved.status,'running');assert.match(unresolved.error!,/任务记录已失效/)
 assert.equal(resultDeliveryProgress(unresolved.params)!.stage,'receive_blocked')
 console.log('PASS completed receipt survives task 404, preserves four files and original charge; missing legacy receipt does not invent generation failure')
 console.log('PASS primary 403 + backup unavailable, four stored candidates recovered byte-for-byte, no new generation, no duplicate artifact, primary success, HTML rejection, download 404, durable delivery and node message')
}finally{globalThis.fetch=native}
// Exercise the actual canvas timer with a DOM-shaped fixture: no 99% or generation ETA after completion.
const source=readFileSync('src/web/canvas.ts','utf8'),start=source.indexOf('function tickGen()'),end=source.indexOf('/** 幂等点火',start)
const labels=new Map<string,any>();const el={dataset:{art:'test'},querySelector:(s:string)=>{if(!labels.has(s))labels.set(s,{textContent:'99%',style:{},title:''});return labels.get(s)}}
const context=createContext({document:{querySelectorAll:()=>[el]},data:{progress:{test:{stage:'receive_failed',pct:100,startedAt:Date.now()-600000,etaSecs:30,message:'生成已完成，结果接收失败，自动重试中',detail:'图片来源拒绝下载（HTTP 403）'}}},genShown:new Map(),Date,genDur:()=>'',clearInterval:()=>{},genTimer:null})
new Script(source.slice(start,end)+';tickGen()').runInContext(context)
assert.equal(labels.get('.n-pct').textContent,'');assert.equal(labels.get('.n-pct').style.display,'none');assert.match(labels.get('.n-eta').textContent,/接收失败/);assert.match(labels.get('.n-eta').title,/403/);assert.match(labels.get('.n-msg').textContent,/生成已完成/)
console.log('PASS actual canvas progress timer hides 99% and shows delivery failure with precise reason; '+dir)
