import assert from 'node:assert/strict'
import {mkdtempSync,copyFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'smart-workflows-'));process.env.DATA_DIR=dir
const {users,films,nodes,agentSessions}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
const {smartCutPreset}=await import('../src/domain/smart-cut-preset.ts')
const {smartCutTask}=await import('../src/domain/smart-cut-task.ts')
const {analyzeEnergy,analyzeCutAudio}=await import('../src/pipeline/smart-cut-analysis.ts')
users.upsert({sub:'smart-workflow',username:'test',name:'test',picture:''},'test')
const film=films.create({title:'Workflow isolation',ownerSub:'smart-workflow'})
for(const key of ['explainerVideo','batchAd','talkingHeadVideo','smartMixCut']){
 applyOps(film.id,[{op:'addNode',node:{id:key,type:'video-clip',params:{smartCut:true},x:1000,y:0}}])
 const node=nodes.get(key)!,ops=await smartCutPreset(node,key);applyOps(film.id,ops,{canvasId:node.canvasId})
 const task=smartCutTask(nodes.get(key)!);assert.equal(task.modeKey,key);assert.ok(task.sources.length>0);assert.ok(task.settings.prompt)
 const retry=await smartCutPreset(nodes.get(key)!,key);assert.equal(retry.filter(o=>o.op==='addNode').length,0,'preset duplicated sources')
 assert.ok(task.text.includes('smartCutManual=true'));assert.ok(task.text.includes(key==='batchAd'?'逐张查看产品图':'analyze_media'))
}
const prior=nodes.get('talkingHeadVideo')!
assert.throws(()=>applyOps(film.id,[{op:'updateNode',id:prior.id,patch:{data:{clipTimelineData:{tracks:[]},smartCutExpectedRevision:0}}}]),/clips/)
assert.deepEqual(nodes.get(prior.id)!.data,prior.data,'invalid timeline changed saved data or revision')
assert.throws(()=>applyOps(film.id,[{op:'addNode',node:{id:'invalid',type:'video-clip',params:{smartCut:true},data:{clipTimelineData:{tracks:[]}}}}]),/clips/)
assert.equal(nodes.get('invalid'),null)
const {AGENT_TOOLS}=await import('../src/domain/agent.ts'),{deliveries}=await import('../src/domain/agent-delivery.ts')
const session=agentSessions.create('smart-workflow',film.id,'Rollback regression'),tool=AGENT_TOOLS.find(t=>t.name==='apply_ops')!
const ctx={session,user:users.get('smart-workflow')!,signal:new AbortController().signal,emit:()=>{},gate:()=>({ok:true})}
const bad={ops:[{op:'updateNode',id:prior.id,patch:{params:{smartCutManual:true}}}]}
const rejected=await deliveries.tool(session.id,'regression:bad',bad,()=>tool.run(bad,ctx)) as any
assert.equal(rejected.已回滚,true)
const good={ops:[{op:'updateNode',id:prior.id,patch:{data:{smartCutManual:true}}}]}
await deliveries.tool(session.id,'regression:good',good,()=>tool.run(good,ctx));assert.equal(nodes.get(prior.id)!.data.smartCutManual,true)
let unsafeRuns=0
// 第一次 await 之前就抛、库里一行没动 = 什么都没做成：回「未执行、可修正」，不暂停
const early=await deliveries.tool(session.id,'unknown:early',{},async()=>{throw Error('bad args')}) as any
assert.equal(early.未执行,true)
// 已经 await 过（可能已交给上游）再抛：结果未确认，照旧拒绝，同一请求里后续写入也冻结
await assert.rejects(deliveries.tool(session.id,'unknown:bad',{},async()=>{await new Promise(r=>setTimeout(r,1));throw Error('unknown external state')}))
await assert.rejects(deliveries.tool(session.id,'unknown:retry',{},async()=>{unsafeRuns++}),/结果未确认/);assert.equal(unsafeRuns,0)
const raw=new Float32Array(64000);for(let i=16000;i<32000;i++)raw[i]=.5*Math.sin(i*.25);for(let i=48000;i<64000;i++)raw[i]=.5*Math.sin(i*.25)
const energy=analyzeEnergy(raw);assert.ok(energy.silence.some(s=>s.start<=2.02&&s.end>=2.98));assert.ok(energy.beats.some(t=>Math.abs(t-1)<.04))
const source=join(dir,'pulse.wav');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=2','-af',"volume=enable='between(t,0.5,1.1)':volume=0",source])
const measured=await analyzeCutAudio(source);assert.ok(measured.silence.some(s=>s.end-s.start>.4));assert.equal(measured.processingLocation,'server')
const controller=new AbortController();controller.abort();await assert.rejects(analyzeCutAudio(source,{signal:controller.signal}))
if(process.argv[2]){copyFileSync(process.argv[2],join(dir,'speech.flac'));const result=await analyzeCutAudio(join(dir,'speech.flac'),{speech:true});assert.match(result.text,/country/i);assert.ok(result.chunks.length);console.log('real speech recognized:',result.text)}
const {smartCutFont}=await import('../src/pipeline/smart-cut-fonts.ts');const font=await smartCutFont('Lobster');assert.ok(execFileSync('fc-scan',['--format','%{family}',font],{encoding:'utf8'}).includes('Lobster'))
const {renderEditorTimeline}=await import('../src/pipeline/smart-cut-timeline.ts');const video=join(dir,'video.mp4');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=black:s=320x180:d=2','-c:v','libx264','-threads','1',video])
const timeline={clips:[{id:'clip',sourceNodeId:'video',startTime:0,sourceOffset:0,duration:2}],subtitles:[{id:'text',text:'Real font',start:0,end:2,style:{fontFamily:'Lobster',fontSize:72}}]}
const output=join(dir,'font.mp4');await renderEditorTimeline({sources:[{nodeId:'video',name:'Video',path:video,duration:2,hasAudio:false,kind:'video'}],timeline,aspectRatio:'16:9',resolution:'480P',output,workDir:dir})
const pixels=execFileSync('ffmpeg',['-v','error','-ss','1','-i',output,'-frames:v','1','-f','rawvideo','-pix_fmt','gray','pipe:1'],{maxBuffer:2<<20});assert.ok(pixels.filter(v=>v>180).length>100,'downloaded font did not render')
console.log('PASS four preset workflows, idempotence, measured silence/onsets, cancellation, real font export: '+dir)
