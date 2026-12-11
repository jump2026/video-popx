/** Integration check: forwards model-catalog GETs only; EVERY POST is intercepted locally.
 * Run with node --env-file-if-exists=.env scripts/check-reference-outbound.ts.
 * Uses a disposable database and synthesized media; creates no upstream tasks.
 */
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtempSync,writeFileSync,copyFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
const dir=mkdtempSync('/tmp/popxtv-reference-audit-')
process.env.DATA_DIR=dir
const realBase=process.env.POPX_API_BASE||'https://gpt-image-2.cdn.popx.com',key=process.env.POPX_GENERATION_API_KEY||process.env.POPX_API_KEY
const sent:any[]=[]
const stub=createServer(async(req,res)=>{
 const parts=[];for await(const c of req)parts.push(c);const bytes=Buffer.concat(parts)
 if(req.method==='POST'){
  if(req.url==='/v1/videos/jobs'){
   const form=await new Response(bytes,{headers:{'content-type':String(req.headers['content-type'])}}).formData()
   sent.push(await Promise.all([...form].map(async([name,v])=>typeof v==='string'?{name,value:v}:{name,file:v.name,bytes:v.size,mime:v.type})))
  }
  res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'AUDIT_BLOCKED_NO_GENERATION',code:'audit_block'}}));return
 }
 try{const r=await fetch(realBase+req.url,{headers:{authorization:'Bearer '+key},signal:AbortSignal.timeout(15000)});res.writeHead(r.status,{'content-type':'application/json'});res.end(await r.text())}catch(e){res.writeHead(500);res.end('{}')}
})
await new Promise<void>(r=>stub.listen(0,'127.0.0.1',r));process.env.POPX_API_BASE='http://127.0.0.1:'+(stub.address() as any).port
const {discover}=await import('../src/gateway/client.ts')
const {films,nodes,users,artifacts}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
const {runNode}=await import('../src/domain/run.ts')
const d=await discover();writeFileSync(join(dir,'models.json'),JSON.stringify(d.videoModels,null,2))
const model=d.videoModels.find(m=>m.id==='MiniMax-H3')||d.videoModels.find(m=>m.id.includes('seedance')&&m.modes.includes('references'))!
const alternatives=d.videoModels.filter(m=>m.id==='minimax-h3-768p')
console.log('models',JSON.stringify({primary:model.id,alternatives:alternatives.map(m=>({id:m.id,modes:m.modes,limits:m.limits}))}))
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=720x720:r=24:d=3','-c:v','libx264','-threads','1',join(dir,'source.mp4')])
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=512x512','-frames:v','1','-threads','1',join(dir,'source.png')])
for(const [name,duration] of [['source',3],['short',1],['long',16],['half',8],['half2',8]] as const)execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`sine=frequency=440:duration=${duration}`,'-c:a','libmp3lame',join(dir,name+'.mp3')])
users.upsert({sub:'audit',username:'audit',name:'audit',picture:''},'')
const film=films.create({title:'attachment audit',ownerSub:'audit'})
const results:any[]=[]
async function test(name:string,refs:string[],modelId=model.id,mode='mixed2video',prompt?:string,durationSeconds=5){
 const target='target-'+name
 const ops:any[]=[{op:'addNode',node:{id:target,type:'video',params:{model:modelId,modeType:mode,promptMode:'manual',prompt:prompt??refs.map((_,i)=>'参考 {{Mixed '+(i+1)+'}}').join('，')+'，生成安静的海边镜头',durationSeconds,aspectRatio:'1:1'}}}]
 refs.forEach((file,i)=>{const id=target+'-'+i;ops.push({op:'addNode',node:{id,type:/\.(mp3|m4a)$/.test(file)?'audio':'upload',name:file,params:{path:file}}},{op:'addEdge',edge:{sourceId:id,targetId:target,sourcePort:'out',targetPort:'in'}})})
 applyOps(film.id,ops)
 const before=sent.length,events:any[]=[];let outcome:any
 try{outcome=await runNode(target,{onEvent:e=>{if(e.type==='note')events.push(e.message)}})}catch(e){outcome=String(e)}
 results.push({name,modelId,refs,mode,events,outcome,payload:sent.slice(before),artifact:outcome?.artifactId?artifacts.get(outcome.artifactId):null});console.log(JSON.stringify({case:name,posts:sent.length-before,status:outcome?.status,message:outcome?.message}))
}
await test('image-audio',['source.png','source.mp3'])
await test('video-audio',['source.mp4','source.mp3'])
await test('mixed',['source.png','source.mp3','source.mp4'])
await test('video-only',['source.mp4'])
await test('audio-only',['source.mp3'])
if(alternatives.length){await test('short-audio',['source.png','short.mp3','source.mp3']);await test('frames-with-media',['source.png','source.mp3','source.mp4'],alternatives[0].id,'singleImage2video')}
writeFileSync(join(dir,'bad.mp3'),'not audio')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=550:duration=3','-c:a','aac',join(dir,'convert.m4a')])
copyFileSync(join(dir,'source.mp4'),join(dir,'silent.m4a'))
if(alternatives.length){
 await test('no-audio-stream',['source.png','silent.m4a'],alternatives[0].id)
 await test('missing-audio',['source.png','missing.mp3'],alternatives[0].id)
 await test('long-audio',['source.png','long.mp3'])
 await test('total-audio',['source.png','half.mp3','half2.mp3'])
 await test('bad-audio',['source.png','bad.mp3'],alternatives[0].id)
 await test('converted',['source.png','convert.m4a'],alternatives[0].id)
}
const overseas=d.videoModels.find(m=>m.id==='dreamina-seedance-2-5-260628')
assert.ok(overseas,'Seedance overseas channel must be available for this integration check')
assert.equal(overseas.maxPromptLength,undefined,'official docs do not state a hard prompt limit');assert.equal(overseas.channelPromptMax,4000,'channel declaration must remain separate')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=1280x720:r=24:d=27','-c:v','libx264','-threads','1',join(dir,'depth27.mp4')])
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=27','-c:a','libmp3lame',join(dir,'song27.mp3')])
const nineImages=Array.from({length:9},(_,i)=>'character-'+i+'.png');for(const file of nineImages)copyFileSync(join(dir,'source.png'),join(dir,file))
const overseasRefs=[...nineImages,'depth27.mp4','song27.mp3']
await test('overseas-long-prompt',overseasRefs,overseas.id,'mixed2video','字'.repeat(10216),27)
const longPrompt=results.at(-1);assert.equal(longPrompt.payload.length,1);assert.equal(longPrompt.payload[0].find((v:any)=>v.name==='prompt').value.length,10216,'long prompt is not truncated or blocked')
await test('overseas-audio-only',['song27.mp3'],overseas.id,'mixed2video',undefined,27)
const audioOnly=results.at(-1).payload[0];assert.ok(audioOnly);assert.equal(audioOnly.find((v:any)=>v.name==='mode').value,'references');assert.deepEqual(audioOnly.filter((v:any)=>v.file).map((v:any)=>v.name),['referenceAudios[]'])
await test('overseas-converted-audio',['convert.m4a'],overseas.id,'text2video')
const convertedAudio=results.at(-1);assert.equal(convertedAudio.payload.length,1,'convertible source is not rejected as an unsupported final format')
assert.equal(convertedAudio.payload[0].find((v:any)=>v.name==='mode').value,'references')
assert.ok(convertedAudio.payload[0].find((v:any)=>v.name==='referenceAudios[]').file.endsWith('.mp3'))
assert.equal(convertedAudio.artifact.params.referenceAudios.length,1);assert.equal(convertedAudio.artifact.params.submittedInputs.referenceAudios.length,1)
const official=d.videoModels.find(m=>m.id==='ark-doubao-seedance-2-5-260628')
assert.ok(official,'official Seedance 2.5 channel must be available')
await test('official-converted-audio',['convert.m4a'],official.id,'text2video')
const officialAudio=results.at(-1);assert.equal(officialAudio.payload.length,1)
assert.equal(officialAudio.payload[0].find((v:any)=>v.name==='mode').value,'references')
assert.equal(officialAudio.payload[0].filter((v:any)=>v.file).length,1)
assert.ok(officialAudio.payload[0].find((v:any)=>v.name==='referenceAudios[]').file.endsWith('.mp3'))
const {probe}=await import('../src/pipeline/assemble.ts')
const sourceDuration=(await probe(join(dir,'convert.m4a'))).duration
const outputDuration=(await probe(join(dir,officialAudio.artifact.params.submittedInputs.referenceAudios[0]))).duration
assert.ok(Math.abs(sourceDuration-outputDuration)<0.05,'conversion preserves full audio duration')
await test('overseas-silent-audio',['silent.m4a'],overseas.id,'text2video')
assert.equal(results.at(-1).payload.length,0,'failed conversion never submits')
await test('overseas-mixed',overseasRefs,overseas.id,'mixed2video',undefined,27)
const normal=results.at(-1).payload[0];assert.ok(normal,'valid overseas request reaches intercepted submit')
for(const [name,count] of [['referenceImages[]',9],['referenceVideos[]',1],['referenceAudios[]',1]])assert.equal(normal.filter((v:any)=>v.name===name).length,count)
assert.equal(normal.find((v:any)=>v.name==='durationSeconds').value,'27')
await test('overseas-first-frame',['source.png'],overseas.id,'singleImage2video',undefined,27)
const frame=results.at(-1).payload[0];assert.ok(frame);assert.equal(frame.find((v:any)=>v.name==='aspectRatio').value,'adaptive')
assert.equal(frame.find((v:any)=>v.name==='firstFrame').file,'source.png')
for(const name of ['audio-only','short-audio','long-audio','total-audio','bad-audio','no-audio-stream','missing-audio']){
 const r=results.find(r=>r.name===name);if(!r)continue;assert.equal(r.payload.length,0,name+' must not submit');assert.equal(r.outcome.status,'failed')
}
const mixed=results.find(r=>r.name==='mixed');assert.deepEqual(mixed.payload[0].filter((v:any)=>v.file).map((v:any)=>v.name).sort(),['referenceAudios[]','referenceImages[]','referenceVideos[]'])
const converted=results.find(r=>r.name==='converted');if(converted){const p=converted.artifact.params;assert.equal(p.referenceAudios.length,1);assert.equal(p.submittedInputs.referenceAudios.length,1);assert.notEqual(p.referenceAudios[0],p.submittedInputs.referenceAudios[0]);assert.ok(converted.payload[0].find((v:any)=>v.name==='referenceAudios[]').file.endsWith('.mp3'))}
writeFileSync(join(dir,'results.json'),JSON.stringify(results,null,2));console.log('EVIDENCE',dir);stub.close();process.exit(0)
