import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {setTimeout as pause} from 'node:timers/promises'
const child=process.argv.includes('--resume')
const dir=child?process.env.DATA_DIR!:mkdtempSync(join(tmpdir(),'popx-progressive-'))
process.env.DATA_DIR=dir;process.env.POPX_API_BASE='https://fixture.invalid';process.env.POPX_GENERATION_API_KEY='fixture'
process.env.POPX_OPEN_STORAGE_CLIENT_ID='';process.env.POPX_OPEN_STORAGE_CLIENT_SECRET=''
if(!child)execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=64x64','-frames:v','1','-threads','1',join(dir,'sample.png')])
const bytes=readFileSync(join(dir,'sample.png'))
const {films,nodes,artifacts,users,db}=await import('../src/db/index.ts')
const {collectOne,resumeUnfinished}=await import('../src/pipeline/generate.ts')
const {receiveMedia}=await import('../src/pipeline/media-delivery.ts')
const {downloadArtifact}=await import('../src/gateway/client.ts')
let release:()=>void=()=>{},backupHits=0,cancelled=false
const gate=new Promise<void>(r=>release=r),hits:string[]=[]
const native=globalThis.fetch,keepAlive=setInterval(()=>{},1000)
globalThis.fetch=async(input,init)=>{
 assert.equal(init?.method??'GET','GET','never create another generation')
 const u=new URL(String(input));hits.push(u.pathname+u.search)
 if(u.pathname==='/stream')return new Response(new ReadableStream({async start(c){for(let i=0;i<4;i++){c.enqueue(bytes.subarray(Math.floor(i*bytes.length/4),Math.floor((i+1)*bytes.length/4)));if(i<3)await pause(10500)}c.close()}}),{headers:{'content-type':'image/png','content-length':String(bytes.length)}})
 if(u.pathname==='/race'){
  if(u.search){if(backupHits++===0)return Response.json({code:'media_backup_pending',error:'pending'},{status:503});return new Response(bytes)}
  return new Response(new ReadableStream({start(c){init!.signal!.addEventListener('abort',()=>{cancelled=true;c.error(Error('aborted'))},{once:true})}}))
 }
 if(u.pathname==='/bad')return new Response('not an image',{headers:{'content-type':'image/png'}})
 if(u.pathname==='/good'){await pause(30);return new Response(bytes)}
 if(u.pathname==='/v1/images/jobs/billing-zero')return Response.json({jobId:'billing-zero',status:'completed',pricing:{chargedPoints:0},results:[{index:0,imageUrl:'/good',mimeType:'image/png'}],resultCount:1})
 if(u.pathname.includes('/results/')){
  const index=Number(u.pathname.split('/').at(-2))
  if(child){assert.ok([9,1].includes(index),'do not download saved candidates again');return new Response(bytes)}
  if(!u.search)return new Response('forbidden',{status:403})
  if(index===7){await pause(20);return new Response(bytes)}
  if(index===3){await pause(100);return new Response(bytes)}
  await gate;return new Response('not found',{status:404})
 }
 if(u.pathname==='/v1/images/jobs/original/image')return new Response('missing',{status:404})
 if(child&&process.argv.includes('--partial-receipt'))return Response.json({jobId:'original',status:'completed',pricing:{chargedPoints:2},resultCount:1})
 if(child)return Response.json({code:'job_not_found',error:'gone'},{status:404})
 return Response.json({jobId:'original',status:'completed',resultCount:4,pricing:{chargedPoints:2},results:[7,3,9,1].map(index=>({index,imageUrl:'/results/'+index+'/image',fallbackUrl:'/results/'+index+'/image?stored=1',mimeType:'image/png',width:64,height:64}))})
}
try{
 if(child){
  const id=readFileSync(join(dir,'artifact-id'),'utf8')
  assert.equal(artifacts.pendingCandidates().length,1)
  await resumeUnfinished()
  const a=artifacts.get(id)!
  assert.equal(a.params.candidateDeliveryPending,false);assert.equal(a.params.candidateSavedCount,4)
  assert.equal(a.params.selectedCandidate,3);assert.match(a.path!,/-candidate-3.png$/)
  assert.equal(db.prepare("SELECT count(*) n FROM credit_ledger WHERE kind='generation' AND ref=?").get(id)!.n,1,'exactly one debit across initial delivery and recovery')
  assert.equal(users.get('fixture')!.credits,8)
  assert.equal(a.points,2);assert.deepEqual((a.params.candidates as {index:number}[]).map(c=>c.index),[1,3,7,9])
  for(const c of a.params.candidates as {path:string}[])assert.deepEqual(readFileSync(join(dir,c.path)),bytes)
  console.log('PASS fresh process fills only missing candidates using durable receipt after upstream job 404; selected main and original charge preserved')
 }else{
  users.upsert({sub:'fixture',username:'fixture',name:'fixture',picture:''},'fixture');users.setBilling('fixture','credits');users.addCredits('fixture',10,'fixture','fixture')
  const film=films.create({title:'progressive'}),n=nodes.create(film.id,{type:'image',name:'progressive'})
  const a=artifacts.create({filmId:film.id,nodeId:n.id,kind:'image',tier:'draft',model:'midjourney-v8.2',prompt:'',params:{},userId:'fixture'})
  artifacts.patch(a.id,{status:'running',jobId:'original'});nodes.update(n.id,{data:{run:{status:'running',artifactId:a.id,jobId:'original',at:Date.now()}}})
  let returned=false;const collecting=collectOne(a.id).then(r=>{returned=true;return r})
  for(let i=0;i<200&&Number(artifacts.get(a.id)!.params.candidateSavedCount || 0)<2;i++)await pause(10)
  assert.equal(returned,false,'slow candidates still receiving')
  const partial=artifacts.get(a.id)!
  assert.equal(partial.status,'completed');assert.equal(partial.params.candidateSavedCount,2)
  assert.equal((nodes.get(n.id)!.data.run as {status:string}).status,'done','first image immediately published')
  artifacts.selectCandidate(a.id,3);release();await collecting
  artifacts.mergeParams(a.id,{candidateRetryAt:0});writeFileSync(join(dir,'artifact-id'),a.id)
  const output=execFileSync('node',['scripts/check-progressive-image-delivery.ts','--resume'],{env:process.env,encoding:'utf8',timeout:15000})
  assert.match(output,/PASS fresh process/);console.log(output.trim())
  artifacts.mergeParams(a.id,{candidates:partial.params.candidates,candidateSavedCount:2,candidateDeliveryPending:true,candidateRetryAt:0})
  const sparse=execFileSync('node',['scripts/check-progressive-image-delivery.ts','--resume','--partial-receipt'],{env:process.env,encoding:'utf8',timeout:15000})
  assert.match(sparse,/PASS fresh process/);console.log('PASS sparse latest response preserves original four candidates and selection; ledger remains exactly one debit')
  const cropNode=nodes.create(film.id,{type:'image',name:'crop'})
  const cropped=artifacts.create({filmId:film.id,nodeId:cropNode.id,kind:'image',model:'fixture',prompt:'',params:{candidateCropTo:'16:9'}})
  artifacts.patch(cropped.id,{status:'running',jobId:'original'})
  const cropResult=await collectOne(cropped.id)
  assert.equal(cropResult.status,'completed')
  for(const c of cropResult.params.candidates as {width:number;height:number}[])assert.equal(c.width/c.height,16/9,'each candidate is cropped before publication using persisted target')
  console.log('PASS persisted crop target applies before individual candidate publication')
  users.upsert({sub:'toolbar-billing',username:'toolbar-billing',name:'toolbar',picture:''},'fixture')
  users.setBilling('toolbar-billing','credits');users.addCredits('toolbar-billing',10)
  const billedNode=nodes.create(film.id,{type:'image',name:'zero upstream toolbar charge'})
  const billed=artifacts.create({filmId:film.id,nodeId:billedNode.id,kind:'image',model:'fixture',prompt:'',params:{billingPoints:2},userId:'toolbar-billing'})
  artifacts.patch(billed.id,{status:'running',jobId:'billing-zero'})
  const billedResult=await collectOne(billed.id)
  assert.equal(billedResult.points,2)
  assert.equal(users.get('toolbar-billing')!.credits,8)
  await collectOne(billed.id)
  assert.equal(db.prepare("SELECT count(*) n FROM credit_ledger WHERE kind='generation' AND ref=?").get(billed.id)!.n,1)
  console.log('PASS persisted toolbar price survives recovery with zero upstream charge; user debited exactly once')
  const race=await receiveMedia('images','original',['/race','/race?stored=1'],async b=>{assert.deepEqual(Buffer.from(b),bytes)},{retryMs:20,timeoutMs:1000})
  assert.equal(race.source,'stored');assert.ok(backupHits>=2);assert.ok(cancelled)
  const valid=await receiveMedia('images','original',['/bad','/good'],async b=>{assert.deepEqual(Buffer.from(b),bytes)},{retryMs:100,timeoutMs:1000})
  assert.equal(valid.source,'stored','invalid fast payload cannot win')
  assert.deepEqual(Buffer.from(await downloadArtifact('images','original','/stream')),bytes,'continuous stream may exceed old 30s limit')
  console.log('PASS progressive publishing, pending backup retry, loser cancellation, invalid payload rejection, 31.5s continuous image transfer, no new generation: '+dir)
 }
}finally{release();clearInterval(keepAlive);globalThis.fetch=native}
