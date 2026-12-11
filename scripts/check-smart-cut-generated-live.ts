/** Real generation acceptance on an isolated DB. Explicit --live and quote ceiling required. */
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
if(!process.argv.includes('--live'))throw Error('Pass --live')
const mode=process.argv.includes('--batch')?'batchAd':'explainerVideo'
const ceiling=Number(process.argv.find(a=>a.startsWith('--max-points='))?.split('=')[1])
assert.ok(ceiling>0&&Number.isFinite(ceiling),'Pass --max-points for generation quote ceiling')
const dir=mkdtempSync('/tmp/smart-generated-live-');process.env.DATA_DIR=dir
const {users,films,nodes,agentSessions,agentMessages}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
const {smartCutTask}=await import('../src/domain/smart-cut-task.ts')
const {runAgent}=await import('../src/domain/agent.ts')
const {probeMedia}=await import('../src/pipeline/breakdown.ts')
const {smartCutPreset}=await import('../src/domain/smart-cut-preset.ts')
const {outputFiles}=await import('../src/domain/run.ts')
users.upsert({sub:'generated-acceptance',username:'test',name:'test',picture:''},'test')
const user=users.get('generated-acceptance')!,film=films.create({title:'Isolated generated smart cut acceptance',ownerSub:user.sub}),id='acceptance-cut'
const common='这是功能验收，请直接执行。先查询当前模型和报价，选择支持所需输入的低价模型及最短合法时长。最多生成必要的画面，不生成新音乐、不添加字幕；生成请求失败或结果不明就停止，不另建节点重试。'
applyOps(film.id,[{op:'addNode',node:{id,type:'video-clip',params:{smartCut:true,cutMode:mode,aspectRatio:'16:9',resolution:'480P',duration:4,prompt:common+(mode==='batchAd'?'为两张产品图各生成一条4秒广告，以参考视频的慢推镜头为灵感。分别保留两条广告产物，当前剪辑节点只导出第一条4秒，不把两个产品混在一起。':'音频参考就是最终旁白，保留整段4秒原声。制作一段安静的自然风景讲解画面，导出4秒视频。不需要音色克隆或新配音。')}}}])
if(mode==='batchAd'){
 const ops=await smartCutPreset(nodes.get(id)!,mode);applyOps(film.id,ops)
 // A product-only sample avoids conflating real-person model restrictions with editor acceptance.
 execFileSync('ffmpeg',['-v','error','-loop','1','-i','assets/smart-cut/presets/batchAd-1.png','-t','4','-vf','scale=720:720,format=yuv420p','-r','24','-c:v','libx264','-threads','1',join(dir,'product-reference.mp4')])
 const reference=nodes.list(film.id).find(n=>String(n.params.path||'').endsWith('batchAd-0-preview.mp4'))!
 applyOps(film.id,[{op:'updateNode',id:reference.id,patch:{name:'纯产品参考视频（验收样本）',params:{path:'product-reference.mp4'}}}])
 execFileSync('ffmpeg',['-v','error','-i','assets/smart-cut/presets/batchAd-1.png','-vf','hue=h=120','-frames:v','1',join(dir,'second-product.png')])
 applyOps(film.id,[{op:'addNode',node:{id:'second-product',type:'upload',name:'第二张产品图（变色验收样本）',params:{path:'second-product.png'}}},{op:'addEdge',edge:{sourceId:'second-product',targetId:id,sourceHandle:'out',targetHandle:'in'}}])
 // Preset defaults must not replace this bounded acceptance request.
 applyOps(film.id,[{op:'updateNode',id,patch:{params:{aspectRatio:'16:9',resolution:'480P',duration:4}}}])
}else{
 execFileSync('ffmpeg',['-v','error','-i','/tmp/smart-cut-speech.flac','-t','4',join(dir,'narration.wav')])
 applyOps(film.id,[{op:'addNode',node:{id:'narration',type:'audio',params:{path:'narration.wav'}}},{op:'addEdge',edge:{sourceId:'narration',targetId:id,sourceHandle:'out',targetHandle:'in'}}])
}
const session=agentSessions.create(user.sub,film.id,'真实生成验收'),controller=new AbortController(),events:any[]=[]
let quoted=0
const timer=setTimeout(()=>controller.abort(),600000)
console.log(JSON.stringify({mode,evidence:dir,generationQuoteCeiling:ceiling}))
try{
 const result=await runAgent({user,session,signal:controller.signal,gate:need=>{
  if(need===undefined)return {ok:true}
  if(need===null||need<0||quoted+need>ceiling)return {ok:false,reason:'验收生成报价上限，停止并保留已完成结果'}
  quoted+=need;return {ok:true}
 },emit:event=>{events.push(event);if('tool'in event)console.log('tool',event.type,event.tool)}},smartCutTask(nodes.get(id)!).text)
 const output=nodes.get(id)!.data.output;assert.ok(output,'No final output; evidence '+dir)
 const info=await probeMedia(join(dir,String(output)));assert.ok(Math.abs(info.duration-4)<.2,'Wrong duration')
 if(mode==='explainerVideo')assert.equal(info.hasAudio,true,'Narration missing')
 const graph=nodes.list(film.id),generated=graph.filter(n=>n.id!==id&&n.data.smartCutFor===id&&n.type==='video'&&outputFiles(n).length)
 assert.ok(generated.length>=(mode==='batchAd'?2:1),'Required independent generated results missing')
 for(const node of generated){const media=await probeMedia(outputFiles(node)[0]!);assert.ok(media.duration>0)}
 const report={mode,output,duration:info.duration,hasAudio:info.hasAudio,generated:generated.map(n=>n.id),agentPoints:result.points,quoted,evidence:dir}
 writeFileSync(join(dir,'verification.json'),JSON.stringify(report,null,2));console.log('PASS',JSON.stringify(report))
}finally{
 clearTimeout(timer);writeFileSync(join(dir,'events.json'),JSON.stringify(events,null,2));writeFileSync(join(dir,'history.json'),JSON.stringify(agentMessages.list(session.id),null,2))
}
