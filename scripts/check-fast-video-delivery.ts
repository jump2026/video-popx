import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {setTimeout as pause} from 'node:timers/promises'
const child=process.argv.includes('--resume')
const dir=child?process.env.DATA_DIR!:mkdtempSync(join(tmpdir(),'popx-fast-delivery-'))
process.env.DATA_DIR=dir
process.env.POPX_API_BASE='https://fixture.invalid'
process.env.POPX_GENERATION_API_KEY='fixture'
process.env.POPX_GENERATION_CHANNEL='custom'
process.env.POPX_SOURCE_BASE_URL='https://archive.invalid'
process.env.POPX_SOURCE_SKEY='skey_live_1111111111111111_'+'A'.repeat(43)
const {db,films,nodes,artifacts}=await import('../src/db/index.ts')
const {receiveVideo}=await import('../src/pipeline/video-delivery.ts')
const {collectOne}=await import('../src/pipeline/generate.ts')
const {startArchiveQueue}=await import('../src/archive.ts')
let releaseUpload:()=>void=()=>{},holdUpload=!child, uploadStarted=false, put=0, generationPosts=0, primaryCancelled=false, pending=0, mediaGets=0
const gate=new Promise<void>(r=>releaseUpload=r)
const videoPath=join(dir,'sample.mp4')
if(!child)execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=64x64:d=0.2','-c:v','libx264','-threads','1',videoPath])
const bytes=readFileSync(videoPath)
let mode='pending'
const native=globalThis.fetch
const keepAlive=setInterval(()=>{},1000)
globalThis.fetch=async(input,init)=>{
 const url=new URL(String(input))
 if(url.host==='archive.invalid'){
  if(url.pathname==='/v1/agent/self')return Response.json({keyId:'1111111111111111',instanceId:'fixture',status:'active',scopes:['storage:read','storage:write'],sourceVersion:'2026.10.30.2',workspace:{id:'fixture',label:'fixture'},balance:{points:500}})
  if(url.pathname==='/v1/storage/objects'&&init?.method==='POST'){
   uploadStarted=true;if(holdUpload)await gate
   const uploaded=Buffer.from(await new Response(init.body as never).arrayBuffer());put++
   return Response.json({id:'so_fixture',key:url.searchParams.get('key'),size:uploaded.length,sha256:createHash('sha256').update(uploaded).digest('hex'),state:'ready',origin:'client',error:null})
  }
  throw Error('Unexpected source storage request')
 }
 if(init?.method==='POST'){generationPosts++;throw Error('No new generation allowed')}
 if(url.pathname.endsWith('/video')){
  mediaGets++
  if(url.search){
   if(mode==='pending'&&pending++===0)return Response.json({code:'media_backup_pending',error:'pending'},{status:503})
   if(mode==='primary-wins')return new Response(new ReadableStream({start(c){init!.signal!.addEventListener('abort',()=>c.error(new Error('cancelled')),{once:true})}}))
   await pause(25);return new Response(bytes,{headers:{'content-type':'video/mp4','content-length':String(bytes.length)}})
  }
  if(mode==='primary-wins')return new Response(bytes,{headers:{'content-type':'video/mp4'}})
  if(mode==='invalid-fast')return new Response('invalid container',{headers:{'content-type':'video/mp4'}})
  return new Response(new ReadableStream({start(c){c.enqueue(bytes.subarray(0,50));init!.signal!.addEventListener('abort',()=>{primaryCancelled=true;c.error(new Error('cancelled'))},{once:true})}}),{headers:{'content-type':'video/mp4'}})
 }
 return Response.json({jobId:'original',status:'completed',model:'fixture',billing:{chargedPoints:0},media:{url:'/original/video',fallbackUrl:'/original/video?stored=1',backupStatus:'processing'},timing:{completedAt:Date.now()-1000}})
}
try{
 await (await import('../src/source/client.ts')).sourceSelf()
 if(child){
  startArchiveQueue()
  for(let i=0;i<100;i++){if(!db.prepare('SELECT count(*) n FROM source_archive_queue').get()!.n)break;await pause(20)}
  assert.equal(db.prepare('SELECT count(*) n FROM source_archive_queue').get()!.n,0)
  assert.ok(put>0);console.log('PASS queue resumed in fresh process')
 }else{
  const job={id:'original',status:'completed' as const,media:{url:'/original/video',fallbackUrl:'/original/video?stored=1',backupStatus:'processing'},raw:{}}
  const validate=async(b:Uint8Array)=>{assert.deepEqual(Buffer.from(b),bytes)}
  let t=Date.now();const backup=await receiveVideo(job,validate,{retryMs:10,timeoutMs:1000})
  assert.equal(backup.source,'stored');assert.ok(Date.now()-t<500);assert.ok(primaryCancelled)
  assert.ok(pending>=2);assert.deepEqual(Buffer.from(backup.bytes),bytes)
  mode='primary-wins';const primary=await receiveVideo(job,validate,{retryMs:10,timeoutMs:1000});assert.equal(primary.source,'primary')
  mode='invalid-fast';const valid=await receiveVideo(job,validate,{retryMs:100,timeoutMs:1000});assert.equal(valid.source,'stored','invalid fastest payload cannot win')
  mode='ready';const film=films.create({title:'race'}),n=nodes.create(film.id,{type:'video',name:'race'})
  const a=artifacts.create({filmId:film.id,nodeId:n.id,kind:'video',model:'fixture',prompt:'',params:{}})
  artifacts.patch(a.id,{jobId:'original',status:'running'})
  nodes.update(n.id,{data:{run:{status:'running',artifactId:a.id,jobId:'original',points:null,message:null,at:Date.now()}}})
  t=Date.now();const result=await collectOne(a.id)
  assert.ok(Date.now()-t<1500);assert.equal(result.status,'completed')
  assert.equal((nodes.get(n.id)!.data.run as {status:string}).status,'done')
  assert.deepEqual(readFileSync(join(dir,result.path!)),bytes)
  // Simulate restart in the rename-to-publication gap: file exists but DB is still running.
  const beforeRecovery=mediaGets
  artifacts.patch(a.id,{status:'running',path:null})
  nodes.update(n.id,{data:{run:{status:'running',artifactId:a.id,jobId:'original',points:null,message:null,at:Date.now()}}})
  const recovered=await collectOne(a.id)
  assert.equal(recovered.status,'completed');assert.equal(mediaGets,beforeRecovery,'publish existing validated file without another media GET')
  assert.equal((nodes.get(n.id)!.data.run as {status:string}).status,'done')
  for(let i=0;i<50&&!uploadStarted;i++)await pause(10)
  assert.ok(uploadStarted);assert.equal(put,0,'UI completes while cloud upload is still blocked')
  assert.equal(db.prepare('SELECT count(*) n FROM source_archive_queue').get()!.n,1)
  // Fresh process sees and drains persisted receipt while this process is still waiting.
  const output=execFileSync('node',['scripts/check-fast-video-delivery.ts','--resume'],{env:process.env,encoding:'utf8',timeout:10000})
  assert.match(output,/PASS queue resumed/)
  assert.equal(generationPosts,0)
  console.log('PASS pending backup becomes ready without waiting for original; fastest valid file wins; loser aborted; no new generation; actual pipeline publishes before held cloud upload; durable archive queue survives process restart: '+dir)
  releaseUpload();holdUpload=false;await pause(100)
 }
}finally{clearInterval(keepAlive);globalThis.fetch=native;releaseUpload();db.close();if(!child)rmSync(dir,{recursive:true,force:true})}
