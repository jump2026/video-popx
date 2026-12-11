import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
if(!process.argv.includes('--live'))throw Error('Pass --live to run a real model on isolated test media')
const dir=mkdtempSync(join(tmpdir(),'smart-live-'));process.env.DATA_DIR=dir
const {users,films,nodes,agentSessions,agentMessages}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
const {smartCutTask}=await import('../src/domain/smart-cut-task.ts')
const {runAgent}=await import('../src/domain/agent.ts')
const {probeMedia}=await import('../src/pipeline/breakdown.ts')
users.upsert({sub:'smart-live',username:'test',name:'test',picture:''},'test')
const user=users.get('smart-live')!,film=films.create({title:'Isolated smart cut model verification',ownerSub:user.sub})
const mode=process.argv.includes('--default')?'default':process.argv.includes('--mix')?'smartMixCut':'talkingHeadVideo',id='live-cut'
const sourceCount=mode==='default'?3:mode==='smartMixCut'?5:1
applyOps(film.id,[{op:'addNode',node:{id,type:'video-clip',params:{smartCut:true,cutMode:mode,aspectRatio:'16:9',resolution:'480P',duration:mode==='smartMixCut'?8:10,prompt:mode==='smartMixCut'?'使用提供的5段素材，按原素材音轨实测能量起点快剪8秒，保留一条原音轨。无需新配乐，不调用任何付费生成模型。':'去除可测量的停顿，保留所有口播语义，保留原声。不要新增字幕，不生成新素材，直接输出精剪视频。'}}}])
if(mode==='default')applyOps(film.id,[{op:'updateNode',id,patch:{params:{duration:6,prompt:'只使用提供的三个纯色视频，按蓝色、红色、绿色的顺序各取2秒，合成6秒成片，保留原音轨。不要生成新素材，不添加字幕或转场。'}}}])
for(let i=0;i<sourceCount;i++){
 const name='source-'+i+'.mp4',path=join(dir,name)
 if(mode==='talkingHeadVideo')execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=320x180:r=30','-i','/tmp/smart-cut-speech.flac','-t','11','-c:v','libx264','-threads','1','-c:a','aac',path])
 else execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color='+['red','green','blue','yellow','white'][i]+':s=320x180:r=30:d=4','-f','lavfi','-i','sine=frequency=440:duration=4','-af',"volume=enable='lt(mod(t,0.5),0.3)':volume=0",'-c:v','libx264','-threads','1','-c:a','aac',path])
 applyOps(film.id,[{op:'addNode',node:{id:'source-'+i,type:'upload',name:'素材'+i,params:{path:name}}},{op:'addEdge',edge:{sourceId:'source-'+i,targetId:id,sourceHandle:'out',targetHandle:'in'}}])
}
const session=agentSessions.create(user.sub,film.id,'智能剪辑实际验证'),controller=new AbortController(),events:unknown[]=[]
const timer=setTimeout(()=>controller.abort(),240000)
try{
 // look_at uses a balance-only check (undefined), not a media-generation quote.
 // Media generation still has to quote exactly zero points; token usage is metered separately.
 const result=await runAgent({user,session,signal:controller.signal,gate:need=>({ok:need===0||(mode==='default'&&need===undefined),reason:'验收仅允许视觉分析与零生成点数的本地剪辑'}),emit:event=>{events.push(event);if('tool'in event)console.log('tool',event.type,event.tool)}},smartCutTask(nodes.get(id)!).text)
 writeFileSync(join(dir,'events.json'),JSON.stringify(events,null,2));writeFileSync(join(dir,'history.json'),JSON.stringify(agentMessages.list(session.id),null,2))
 assert.ok(!events.some((e:any)=>e.type==='result'&&e.tool==='run_node'&&e.failed),'Agent export failure: '+dir)
 const output=nodes.get(id)!.data.output;assert.ok(output,'Agent did not produce output. Evidence: '+dir)
 const info=await probeMedia(join(dir,String(output)));assert.ok(info.duration>1&&info.duration<=11);assert.equal(info.hasAudio,true)
 if(mode==='default'){
  assert.ok(Math.abs(info.duration-6)<.15,'default output duration differs from request')
  for(const [at,channel] of [[1,2],[3,0],[5,1]]){
   const pixel:Buffer=execFileSync('ffmpeg',['-v','error','-ss',String(at),'-i',join(dir,String(output)),'-vf','scale=1:1','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'])
   assert.ok(pixel[channel!]!>90&&pixel[channel!]!>pixel[(channel!+1)%3]!+60&&pixel[channel!]!>pixel[(channel!+2)%3]!+60,'wrong source at '+at+' seconds: '+[...pixel])
  }
 }
 console.log(JSON.stringify({mode,output,seconds:info.duration,rounds:result.rounds,points:result.points,evidence:dir}))
}finally{clearTimeout(timer);writeFileSync(join(dir,'events.json'),JSON.stringify(events,null,2))}
