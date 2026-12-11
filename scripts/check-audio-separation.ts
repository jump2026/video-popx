import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,mkdirSync,readFileSync,copyFileSync,chmodSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
const dir=mkdtempSync('/tmp/popx-audio-jobs-')
process.env.DATA_DIR=dir;process.env.AUDIO_SEPARATION_MODEL_DIR=join(dir,'models');process.env.AUDIO_SEPARATION_PYTHON=join(dir,'worker')
mkdirSync(process.env.AUDIO_SEPARATION_MODEL_DIR)
writeFileSync(join(process.env.AUDIO_SEPARATION_MODEL_DIR,'model_bs_roformer_ep_317_sdr_12.9755.ckpt'),'test fixture')
writeFileSync(join(process.env.AUDIO_SEPARATION_MODEL_DIR,'ready.json'),JSON.stringify({model:'model_bs_roformer_ep_317_sdr_12.9755.ckpt',sha256:'5b84f37e8d444c8cb30c79d77f613a41c05868ff9c9ac6c7049c00aefae115aa'}))
copyFileSync('scripts/audio/test-worker.py',process.env.AUDIO_SEPARATION_PYTHON);chmodSync(process.env.AUDIO_SEPARATION_PYTHON,0o700)
const {users,sessions,films,canvases,nodes,edges}=await import('../src/db/index.ts')
const {startAudioSeparation,listAudioSeparationJobs,cancelAudioSeparationJob}=await import('../src/domain/audio-separation.ts')
const {probe}=await import('../src/pipeline/assemble.ts')
users.upsert({sub:'owner-test',username:'owner-test',name:'test',picture:''},'owner-test')
const film=films.create({title:'音源分离隔离',ownerSub:'owner-test'}),second=canvases.create(film.id).id
const source=join(dir,'source.mp4')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=size=160x90:rate=24','-f','lavfi','-i','sine=frequency=440:sample_rate=44100','-t','1','-c:v','libx264','-c:a','aac',source])
const n=nodes.create(film.id,{type:'upload',canvasId:second,name:'原片',params:{path:'source.mp4'}})
const [a,b]=await Promise.all([startAudioSeparation('owner-test',n.id,'vocals','same'),startAudioSeparation('owner-test',n.id,'vocals','same')])
assert.equal(a.job.id,b.job.id);assert.equal(listAudioSeparationJobs('stranger',film.id).length,0)
await assert.rejects(()=>startAudioSeparation('owner-test',n.id,'background','same'),/身份/)
await a.done;assert.equal(a.job.status,'done',a.job.message??'job succeeds');assert.equal(a.job.attempts,1)
assert.equal(a.job.result!.nodes.length,2)
const [audio,video]=a.job.result!.nodes.map(x=>nodes.get(x.id)!)
assert.equal(audio!.canvasId,second);assert.equal(video!.canvasId,second);assert.ok(video!.x>audio!.x)
assert.equal((await probe(join(dir,a.job.result!.nodes[0]!.path))).hasAudio,true)
assert.equal((await probe(join(dir,a.job.result!.nodes[1]!.path))).hasAudio,false)
assert.equal(edges.list(film.id,second).length,2);assert.equal(nodes.get(n.id)!.params.path,'source.mp4')
const repeat=await startAudioSeparation('owner-test',n.id,'vocals','same');await repeat.done;assert.equal(nodes.list(film.id,second).length,3)
const c=await startAudioSeparation('owner-test',n.id,'background','cancel');cancelAudioSeparationJob('owner-test',c.job.id);await c.done;assert.equal(c.job.status,'cancelled');assert.equal(nodes.list(film.id,second).length,3)
assert.throws(()=>cancelAudioSeparationJob('stranger',a.job.id),/不存在/)
const reused=await startAudioSeparation('owner-test',n.id,'background','reuse');await reused.done
assert.equal(reused.job.status,'done');assert.equal(reused.job.reused,true)
assert.equal(readFileSync(join(process.env.AUDIO_SEPARATION_MODEL_DIR,'calls'),'utf8').trim().split('\n').length,1,'both selections share one inference')
// Corrupt cache availability: it must recompute rather than land dangling media.
unlinkSync(a.job.output!.background)
writeFileSync(join(process.env.AUDIO_SEPARATION_MODEL_DIR,'retry-once'),'1')
const retry=await startAudioSeparation('owner-test',n.id,'background','retry');await retry.done
assert.equal(retry.job.status,'done');assert.equal(retry.job.attempts,2);assert.equal(retry.job.message,undefined)
assert.equal(retry.job.reused,false,'missing cache output forces fresh inference')
const separateFilm=films.create({title:'缓存隔离',ownerSub:'owner-test'})
const isolated=nodes.create(separateFilm.id,{type:'upload',params:{path:'source.mp4'}})
const isolateJob=await startAudioSeparation('owner-test',isolated.id,'vocals','isolated-film');await isolateJob.done
assert.equal(isolateJob.job.status,'done');assert.equal(isolateJob.job.reused,false,'no reuse across films')
assert.equal(readFileSync(join(process.env.AUDIO_SEPARATION_MODEL_DIR,'starts'),'utf8').trim().split('\n').length,2,'worker stays warm after retry recovery')
const {runAudioWorker}=await import('../src/pipeline/audio-runtime.ts')
const abort=new AbortController(),cancelDir=join(dir,'runtime-cancel');mkdirSync(cancelDir)
const active=runAudioWorker(join(dir,'source.mp4'),cancelDir,abort.signal)
setTimeout(()=>abort.abort(),50)
await assert.rejects(()=>active)
const nextDir=join(dir,'runtime-restart');mkdirSync(nextDir)
await runAudioWorker(join(dir,'source.mp4'),nextDir,new AbortController().signal)
assert.ok(readFileSync(join(nextDir,'stems.json'),'utf8').includes('vocals'))

const silent=nodes.create(film.id,{type:'upload',canvasId:second,params:{path:a.job.result!.nodes[1]!.path}})
await assert.rejects(()=>startAudioSeparation('owner-test',silent.id,'vocals','silent'),/没有音轨/)
execFileSync('ffmpeg',['-v','error','-stream_loop','181','-i',source,'-t','181','-c','copy',join(dir,'long.mp4')])
const long=nodes.create(film.id,{type:'upload',canvasId:second,params:{path:'long.mp4'}})
await assert.rejects(()=>startAudioSeparation('owner-test',long.id,'vocals','long'),/不超过3分钟/)
const file=join(dir,'audio-separation-jobs',a.job.id+'.json'),persisted=JSON.parse(readFileSync(file,'utf8'));persisted.status='running';delete persisted.result;writeFileSync(file,JSON.stringify(persisted))
execFileSync('node',['--input-type=module','-e',"const m=await import('./src/domain/audio-separation.ts'); await m.resumeAudioSeparationJobs(); const j=m.listAudioSeparationJobs('owner-test','"+film.id+"').find(j=>j.requestId==='same'); if(j.status!=='done'||j.attempts!==1)process.exit(1)"],{env:process.env})
const sid=sessions.create('owner-test');process.env.HOST='127.0.0.1';process.env.PORT=String(22000+Math.floor(Math.random()*9000))
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:'ignore'}),base='http://127.0.0.1:'+process.env.PORT
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const headers={cookie:'pop_sid='+sid,'content-type':'application/json'}
 assert.equal((await fetch(base+'/api/films/'+film.id+'/audio-separation')).status,401)
 const state=await(await fetch(base+'/api/films/'+film.id+'/audio-separation',{headers})).json() as any
 assert.equal(state.available,true);assert.ok(state.jobs.every((j:any)=>!('source'in j)&&!('owner'in j)))
 const r=await fetch(base+'/api/films/'+film.id+'/audio-separation',{method:'POST',headers,body:JSON.stringify({nodeId:n.id,pick:'vocals',requestId:'same'})})
 assert.equal(r.status,202);assert.equal((await r.json() as any).job.id,a.job.id)
 const other=films.create({title:'别人的片',ownerSub:'stranger'})
 const alien=nodes.create(other.id,{type:'upload',params:{path:'source.mp4'}})
 assert.equal((await fetch(base+'/api/films/'+film.id+'/audio-separation',{method:'POST',headers,body:JSON.stringify({nodeId:alien.id,pick:'vocals',requestId:'alien'})})).status,404)
 // Exercise the actual authenticated canvas menu with an isolated fixture worker.
 const browserFilm=films.create({title:'音源分离浏览器',ownerSub:'owner-test'})
 const browserNode=nodes.create(browserFilm.id,{type:'upload',name:'视频素材',params:{path:'source.mp4'}})
 const script=readFileSync('scripts/audio/separation-browser.js','utf8')
 const browser=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+browserFilm.id+'&canvas='+browserNode.canvasId,join(dir,'audio-menu.png'),'--cookie','pop_sid='+sid,'--wait','2500','--step','eval document.querySelector("#welcome .btn")?.click()','--step','wait 300','--step','tap 520,360','--step','wait 600','--eval',script],{env:{...process.env,SHOOT_PORT:String(31000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
 let output='';browser.stdout.on('data',d=>output+=d);browser.stderr.on('data',d=>output+=d)
 const code=await new Promise(r=>browser.once('exit',r));writeFileSync(join(dir,'browser.log'),output)
 assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output)
}finally{server.kill()}
console.log('PASS: job identity, concurrent acceptance, cancel, output verification, canvas placement, committed recovery, HTTP auth/isolation. Fixture worker only. '+dir)
