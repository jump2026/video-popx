import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {spawn,execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-director-generation-'))
process.env.DATA_DIR=dir
const {directorDraftInstructions,parseDirectorDraft,startDirectorDraft,listDirectorDrafts,getDirectorDraft,findDirectorDraft,findDirectorDraftRequest,publicDirectorDraft,directorDraftImport,rememberDirectorDraftImport}=await import('../src/domain/director-generation.ts')
// @ts-expect-error Browser-side module intentionally has no generated declaration.
import {prepareSceneAssistantImport} from '../src/web/director-generation.js'
const source={objects:[{kind:'character',name:'A',position:[0,0,0]},{kind:'camera',name:'机位',position:[0,2,5],target:[0,1,0]}]}
assert.match(directorDraftInstructions,/全景或环境占比大时距离约 z=8、fov 55~70/);assert.match(directorDraftInstructions,/脚底越靠画面下方且主体越大/);assert.match(directorDraftInstructions,/所有主体都能从该机位看到/);assert.match(directorDraftInstructions,/镜头运动用相机关键帧表达/)
const draft=parseDirectorDraft(JSON.stringify(source))
assert.equal(draft.objects[0].bodyRig,'glb-v1');assert.equal(draft.objects[0].color,'#4F8EF7')
const timed=parseDirectorDraft(JSON.stringify({duration:6,ratio:'16:9',objects:[{kind:'character',name:'走向窗边',position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],motionClips:[{motion:'walk',start:0,end:3,speed:1}],keys:[{time:0,position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],channels:['position','pose']},{time:3,position:[2,0,0],rotation:[0,90,0],scale:[1,1,1],channels:['position','pose']}]},{kind:'camera',name:'跟拍',position:[4,2,6],rotation:[0,0,0],scale:[1,1,1],target:[0,1,0],fov:50,keys:[{time:0,position:[4,2,6],rotation:[0,0,0],scale:[1,1,1],target:[0,1,0],fov:50,channels:['position','target','fov']},{time:6,position:[6,2,4],rotation:[0,0,0],scale:[1,1,1],target:[2,1,0],fov:42,channels:['position','target','fov']},{time:6,target:[3,1,0],fov:40,channels:['target','fov']}]}]}))
assert.equal(timed.duration,6);assert.equal(timed.objects[0].motionClips[0].motion,'walk');assert.equal(timed.objects[0].keys.length,2);assert.equal(timed.objects[1].keys.length,2);assert.equal(timed.objects[1].keys[1].fov,40)
assert.equal(timed.ratio,'16:9');assert.equal(timed.objects[1].curve,'smooth')
assert.deepEqual(timed.objects[1].keys[1].position,[6,2,4]);assert.deepEqual(timed.objects[1].keys[1].target,[3,1,0]);assert.deepEqual(timed.objects[1].keys[1].channels,['position','target','fov'])
const cameraFallback=parseDirectorDraft(JSON.stringify({objects:[source.objects[0]]}))
assert.equal(cameraFallback.objects.some((o:any)=>o.kind==='camera'),false)
assert.throws(()=>parseDirectorDraft(JSON.stringify({...source,sky:'url(http://example.com)'})),/环境颜色/)
assert.throws(()=>parseDirectorDraft(JSON.stringify({objects:[{...source.objects[0],position:[Infinity,0,0]},source.objects[1]]})),/位置/)
const stripped=parseDirectorDraft(JSON.stringify({objects:[{...source.objects[0],asset:'https://example.com/a.glb',parent:'foreign'},source.objects[1]]}))
assert.equal(stripped.objects[0].asset,undefined);assert.equal(stripped.objects[0].parent,undefined)
let generated=0;const existing={objects:[{id:'old-camera',kind:'camera',position:[9,2,9],target:[0,1,0],scale:[1,1,1]},{id:'old-person',kind:'character',position:[0,0,0],scale:[1,1,1]}]}
const noCameraReplace=prepareSceneAssistantImport(existing,cameraFallback,'replace',()=>`generated-${++generated}`)
assert.equal(noCameraReplace.objects.at(-1).id,'old-camera');assert.equal(noCameraReplace.cameraId,'old-camera')
const replacement=prepareSceneAssistantImport(existing,draft,'replace',()=>`generated-${++generated}`)
assert.equal(replacement.objects.some((o:any)=>o.id==='old-camera'),false);assert.deepEqual(replacement.objects.find((o:any)=>o.kind==='camera')?.position,[0,2,5])
const insertion=prepareSceneAssistantImport({...existing,duration:8},draft,'insert',()=>`generated-${++generated}`),insertedCamera=insertion.imported.find((o:any)=>o.kind==='camera'),insertedPerson=insertion.imported.find((o:any)=>o.kind==='character')
assert.ok(insertedPerson.position[0]>0);assert.equal(insertedCamera.position[0],insertedPerson.position[0]);assert.equal(insertedCamera.target[0],insertedPerson.position[0])
assert.equal(insertion.duration,10)
assert.equal(insertion.ratio,'auto')
const importTimeline={duration:12,objects:[
 {id:'draft-person',kind:'character',name:'时间线人物',position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],keys:[{id:'person-key',time:0,position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}]},
 {id:'draft-camera',kind:'camera',name:'时间线机位',position:[0,2,5],rotation:[0,0,0],scale:[1,1,1],target:[0,1,0],fov:50,follow:'draft-person',followOffset:[0,2,5],keys:[{id:'camera-key',time:0,position:[0,2,5],rotation:[0,0,0],scale:[1,1,1],target:[0,1,0],followOffset:[0,2,5],fov:50}]}
]}
const translated=prepareSceneAssistantImport({...existing,duration:8},importTimeline,'insert',()=>`timeline-${++generated}`),translatedPerson=translated.imported.find((o:any)=>o.kind==='character'),translatedCamera=translated.imported.find((o:any)=>o.kind==='camera')
assert.equal(translated.duration,12);assert.ok(translatedPerson.position[0]>0);assert.equal(translatedCamera.follow,translatedPerson.id)
assert.equal(translatedPerson.keys[0].position[0],translatedPerson.position[0]);assert.equal(translatedCamera.target[0],translatedPerson.position[0]);assert.equal(translatedCamera.followOffset[0],0);assert.equal(translatedCamera.keys[0].position[0],translatedCamera.position[0]);assert.equal(translatedCamera.keys[0].target[0],translatedCamera.target[0]);assert.equal(translatedCamera.keys[0].followOffset[0],0)
assert.throws(()=>prepareSceneAssistantImport({...existing,duration:16},importTimeline,'insert',()=>`overflow-${++generated}`),/超过 15 秒/)
let complete!:(value:typeof draft)=>void,calls=0
const job=startDirectorDraft('owner','node','request-1','insert',()=>{calls++;return new Promise(r=>complete=r)})
assert.equal(startDirectorDraft('owner','node','request-1','insert',async()=>draft).id,job.id)
assert.throws(()=>startDirectorDraft('owner','other','request-2','insert',async()=>draft),/正在处理/)
assert.equal(calls,1);assert.deepEqual(listDirectorDrafts('someone-else','node'),[])
complete(draft);await new Promise(r=>setTimeout(r,0));assert.equal(listDirectorDrafts('owner','node')[0].status,'done')
assert.equal(getDirectorDraft('owner','node',job.id),job);assert.equal(findDirectorDraft('owner',job.id),job);assert.equal(findDirectorDraftRequest('owner','node','request-1'),job)
const publicView:any=publicDirectorDraft(job);assert.equal(publicView.owner,undefined);assert.equal(publicView.imports,undefined)
const importHash='hash-a',importRecord={requestId:'import-1',requestHash:importHash,mode:'insert' as const,scene:{revision:1},createdAt:Date.now()}
assert.equal(directorDraftImport(job,'import-1',importHash,'insert'),undefined);rememberDirectorDraftImport(job,importRecord);assert.deepEqual(directorDraftImport(job,'import-1',importHash,'insert'),importRecord)
assert.throws(()=>directorDraftImport(job,'import-1','hash-b','insert'),/另一份场景/)
const waitJob=async(j:ReturnType<typeof startDirectorDraft>)=>{const deadline=Date.now()+2000;while(j.status==='running'&&Date.now()<deadline)await new Promise(r=>setTimeout(r,5));assert.notEqual(j.status,'running')}
let retried=0
const recovered=startDirectorDraft('retry-owner','node','retry-id','insert',async()=>{if(++retried<3)throw Error('temporary');return draft},{retryable:()=>true,retryDelayMs:1,maxWaitMs:1000})
await waitJob(recovered);assert.equal(recovered.status,'done');assert.equal(retried,3);assert.equal(recovered.message,undefined)
let deniedCalls=0
const denied=startDirectorDraft('denied-owner','node','denied-id','insert',async()=>{deniedCalls++;throw Error('invalid credential')},{retryable:()=>false,retryDelayMs:1})
await waitJob(denied);assert.equal(deniedCalls,1);assert.equal(denied.status,'error')
let timeoutCalls=0,aborts=0
const expired=startDirectorDraft('timeout-owner','node','timeout-id','insert',async signal=>{timeoutCalls++;signal.addEventListener('abort',()=>aborts++);return new Promise(()=>{})},{retryable:()=>true,retryDelayMs:1,attemptTimeoutMs:15,maxWaitMs:80})
await waitJob(expired);assert.equal(expired.status,'error');assert.match(expired.message!,/30分钟/);assert.ok(timeoutCalls>1);assert.equal(aborts,timeoutCalls)
let lateResolve!:(value:typeof draft)=>void,lateCalls=0
const late=startDirectorDraft('late-owner','node','late-id','insert',async()=>{lateCalls++;if(lateCalls===1)return new Promise(resolve=>lateResolve=resolve);return draft},{retryable:()=>true,retryDelayMs:1,attemptTimeoutMs:20,maxWaitMs:1000})
await waitJob(late);assert.equal(late.status,'done');const accepted=late.result;lateResolve({...draft,objects:[]});await new Promise(r=>setTimeout(r,0));assert.equal(late.result,accepted)
const restored=JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',`const m=await import('./src/domain/director-generation.ts');console.log(JSON.stringify(m.listDirectorDrafts('owner','node')))`],{env:process.env,encoding:'utf8'}))
assert.equal(restored[0].status,'done');assert.equal(restored[0].id,job.id)
const restoredImport=JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',`const m=await import('./src/domain/director-generation.ts');const j=m.findDirectorDraftRequest('owner','node','request-1');console.log(JSON.stringify(m.directorDraftImport(j,'import-1','hash-a','insert')))`],{env:process.env,encoding:'utf8'}))
assert.deepEqual(restoredImport,importRecord);assert.equal(restored[0].owner,undefined);assert.equal(restored[0].imports,undefined)
const interrupted=startDirectorDraft('restart-owner','node','restart-request','insert',async()=>new Promise(()=>{}),{retryable:()=>false,attemptTimeoutMs:20,maxWaitMs:50})
const afterRestart=JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',`const m=await import('./src/domain/director-generation.ts');console.log(JSON.stringify(m.listDirectorDrafts('restart-owner','node')))`],{env:process.env,encoding:'utf8'}))
assert.equal(afterRestart[0].status,'error');assert.match(afterRestart[0].message,/重启中断/)
const server=createServer((req,res)=>{
 if(req.url==='/assistant.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync('src/web/director-generation.js'));return}
 if(req.url==='/director.css'){res.setHeader('Content-Type','text/css');res.end(readFileSync('src/web/director.css'));return}
 res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/director.css"><div id="director" tabindex="0"><div class="dc-view"></div></div><script type="module">import {installSceneAssistant} from "/assistant.js";window.jobs=[];window.current={objects:[]};window.applied=[];window.applyRequestIds=[];window.messages=[];window.host={generateScene:async input=>{jobs.push({...input,id:input.requestId,status:"running",createdAt:Date.now()});return {id:input.requestId}},listSceneJobs:async()=>structuredClone(jobs)};window.mount=()=>installSceneAssistant({root:document.querySelector("#director"),host,getScene:()=>current,apply:(draft,mode,id,requestId)=>{applied.push({draft,mode,id,requestId});if(requestId)applyRequestIds.push(requestId);current={objects:draft.objects};},status:(message)=>messages.push(message)});window.assistant=mount();window.ready=true;</script>')
})
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
const port=(server.address() as any).port
const check=readFileSync(new URL('./director-generation-browser.js',import.meta.url),'utf8')
let output='';const child=spawn('node',['scripts/shoot.ts','http://127.0.0.1:'+port,join(dir,'assistant.png'),'--wait','1000','--eval',check],{env:{...process.env,SHOOT_PORT:String(10000+Math.floor(Math.random()*20000))},stdio:['ignore','pipe','pipe']});child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
try{const code=await new Promise(r=>child.on('exit',r));assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output);console.log('PASS: draft validation, job isolation/idempotency, image attachment, modal close, result deduplication, late replacement and failure recovery. '+dir)}finally{server.close()}
