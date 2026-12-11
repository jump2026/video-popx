import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,createReadStream,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
const dir=mkdtempSync('/tmp/popx-depth-local-jobs-')
process.env.DATA_DIR=dir;process.env.VIDEO_DEPTH_PYTHON='/does-not-exist/no-server-inference'
process.env.POPX_OPEN_STORAGE_CLIENT_ID='';process.env.POPX_OPEN_STORAGE_CLIENT_SECRET=''
const {users,sessions,films,nodes,artifacts}=await import('../src/db/index.ts')
const depth=await import('../src/domain/video-depth.ts')
users.upsert({sub:'depth-owner',username:'depth-owner',name:'test',picture:''},'depth-owner')
users.upsert({sub:'stranger',username:'stranger',name:'test',picture:''},'stranger')
const film=films.create({title:'local depth',ownerSub:'depth-owner'}),sid=sessions.create('depth-owner')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=24','-t','1','-c:v','libx264',join(dir,'source.mp4')])
execFileSync('ffmpeg',['-v','error','-i',join(dir,'source.mp4'),'-vf','scale=854:480,format=gray','-c:v','libx264','-pix_fmt','yuv420p',join(dir,'result.mp4')])
const source=nodes.create(film.id,{type:'upload',params:{path:'source.mp4'}})
const make=(key:string)=>depth.createVideoDepthDraft('depth-owner',source.id,key)
const draft=await make('first');assert.equal((await make('first')).id,draft.id)
await assert.rejects(()=>depth.confirmVideoDepth('depth-owner',draft.id,'480p','run'),/画布页面/)
const run=await depth.confirmVideoDepth('depth-owner',draft.id,'480p','run','browser-a');await run.done
assert.equal(run.job.status,'queued','server does not perform inference even without Python')
await assert.rejects(()=>depth.confirmVideoDepth('depth-owner',draft.id,'480p','other','browser-b'),/另一页面/)
assert.equal((await depth.confirmVideoDepth('depth-owner',draft.id,'480p','run','browser-a')).job.attempts,1)
assert.throws(()=>depth.updateLocalVideoDepth('stranger',draft.id,'browser-a','run',30,'test'),/不存在/)
assert.throws(()=>depth.updateLocalVideoDepth('depth-owner',draft.id,'browser-b','run',30,'test'),/失效/)
depth.updateLocalVideoDepth('depth-owner',draft.id,'browser-a','run',40,'本机提取深度')
await assert.rejects(()=>depth.saveLocalVideoDepth('depth-owner',draft.id,'browser-a','run','bad',createReadStream(join(dir,'result.mp4'))),/不匹配/)
const done=await depth.saveLocalVideoDepth('depth-owner',draft.id,'browser-a','run',draft.sourceHash,createReadStream(join(dir,'result.mp4')))
assert.equal(done.status,'done');assert.equal(artifacts.forNode(draft.nodeId).length,1)
await depth.saveLocalVideoDepth('depth-owner',draft.id,'browser-a','run',draft.sourceHash,createReadStream(join(dir,'result.mp4')))
assert.equal(artifacts.forNode(draft.nodeId).length,1,'lost response upload is idempotent')
assert.equal(artifacts.forNode(draft.nodeId)[0]!.params.execution,'browser')
const stopped=await make('cancel');await depth.confirmVideoDepth('depth-owner',stopped.id,'480p','stop-run','browser-a')
depth.cancelVideoDepth('depth-owner',stopped.id)
await assert.rejects(()=>depth.saveLocalVideoDepth('depth-owner',stopped.id,'browser-a','stop-run',stopped.sourceHash,createReadStream(join(dir,'result.mp4'))),/停止/)
await depth.confirmVideoDepth('depth-owner',stopped.id,'480p','retry','browser-a');stopped.leaseUntil=Date.now()-1;writeFileSync(join(dir,'video-depth-jobs',stopped.id+'.json'),JSON.stringify(stopped))
assert.equal(depth.listVideoDepthJobs('depth-owner',film.id).find(j=>j.id===stopped.id)!.status,'error','closed page expires')
await depth.confirmVideoDepth('depth-owner',stopped.id,'480p','retry2','browser-b')
assert.throws(()=>depth.updateLocalVideoDepth('depth-owner',stopped.id,'browser-a','retry',50,'old'),/失效/)
depth.cancelVideoDepth('depth-owner',stopped.id)
const invalid=await make('invalid');await depth.confirmVideoDepth('depth-owner',invalid.id,'480p','invalid','browser-a')
await assert.rejects(()=>depth.saveLocalVideoDepth('depth-owner',invalid.id,'browser-a','invalid',invalid.sourceHash,createReadStream(join(dir,'source.mp4'))),/尺寸/)
assert.equal(artifacts.forNode(invalid.nodeId).length,0);depth.cancelVideoDepth('depth-owner',invalid.id)
const legacy=await make('legacy');legacy.status='queued';legacy.clientId=undefined
await depth.resumeVideoDepthJobs();assert.equal(legacy.status,'error','legacy jobs cannot restart Python')
const bytes=readFileSync(join(dir,'source.mp4'))
const changed=await make('changed');writeFileSync(join(dir,'source.mp4'),Buffer.concat([bytes,Buffer.from('change')]))
await assert.rejects(()=>depth.confirmVideoDepth('depth-owner',changed.id,'480p','changed','browser-a'),/更换/)
writeFileSync(join(dir,'source.mp4'),bytes)
process.env.HOST='127.0.0.1';process.env.PORT=String(25000+Math.floor(Math.random()*5000))
const child=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d)
const base='http://127.0.0.1:'+process.env.PORT,path=base+'/api/films/'+film.id+'/video-depth',headers={cookie:'pop_sid='+sid,'content-type':'application/json'}
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 assert.equal((await fetch(path)).status,401)
 const state=await(await fetch(path,{headers})).json() as any;assert.equal(state.execution,'browser')
 const post=async(url:string,body:any)=>fetch(url,{method:'POST',headers,body:JSON.stringify(body)})
 const created=await post(path,{sourceNodeId:source.id,requestId:'http'});assert.equal(created.status,201)
 const j=(await created.json() as any).job
 assert.ok(j.sourceUrl.startsWith('/media/'));assert.ok(!('source'in j))
 const run=await post(path+'/'+j.id,{resolution:'480p',requestId:'http-run',clientId:'http-client'});assert.equal(run.status,202)
 const upload=await fetch(path+'/'+j.id+'/result',{method:'POST',headers:{cookie:'pop_sid='+sid,'content-type':'application/octet-stream','x-depth-client':'http-client','x-request-id':'http-run','x-source-sha256':j.sourceHash},body:readFileSync(join(dir,'result.mp4'))})
 assert.equal(upload.status,200,await upload.clone().text());assert.equal((await upload.json() as any).job.status,'done')
 assert.equal((await fetch(base+'/depth-models/manifest.json')).status,200)
 assert.equal((await fetch(base+'/director/video-depth-worker.js')).status,200)
 assert.equal((await fetch(base+'/director/depth-ort-wasm-simd-threaded.jsep.wasm')).status,200)
 if(process.env.DEPTH_TEST_UI==='1'){
  const browser=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'depth-ui.png'),'--cookie','pop_sid='+sid,'--wait','1500','--eval',readFileSync('scripts/depth/browser.js','utf8')],{env:{...process.env,SHOOT_PORT:String(35000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
  let output='';browser.stdout.on('data',d=>output+=d);browser.stderr.on('data',d=>output+=d)
  const code=await new Promise(r=>browser.once('exit',r));writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output)
 }

}finally{child.kill();writeFileSync(join(dir,'server.log'),log)}
console.log('PASS local depth ownership/leases/cancel/idempotency/source validation/HTTP; no server inference',dir)
