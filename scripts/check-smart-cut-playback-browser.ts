import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-smart-cut-ui-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(20000+Math.floor(Math.random()*10000));delete process.env.LLM_API_KEY
const {users,sessions,films,nodes}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
users.upsert({sub:'cut-test',username:'cut-test',name:'剪辑测试',picture:''},'cut-test')
const sid=sessions.create('cut-test'),film=films.create({title:'智能剪辑验证',ownerSub:'cut-test'})
applyOps(film.id,[{op:'addNode',node:{id:'smart-test',type:'video-clip',name:'智能剪辑',params:{smartCut:true},x:500,y:120}}])
execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=30','-t','2','-c:v','libx264','-threads','1',join(dir,'source.mp4')])
applyOps(film.id,[{op:'addNode',node:{id:'cut-source',type:'upload',name:'测试视频',params:{path:'source.mp4'},x:1100,y:120}},{op:'addEdge',edge:{sourceId:'cut-source',targetId:'smart-test',sourceHandle:'out',targetHandle:'in'}}])
const canvas=nodes.get('smart-test')!.canvasId,base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
try {
  for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}

  const setup=String.raw`(async()=>{for(let i=0;i<100&&!nodeById('smart-test');i++)await new Promise(r=>setTimeout(r,100));document.querySelector('#welcome .btn')?.click();cam={...cam,x:10,y:30,k:.65};applyCam();return 'ready'})()`
  const test=String.raw`(async()=>{const check=(x,m)=>{if(!x)throw Error(m)};const v=document.querySelector('video[data-sc-result]');check(v&&!v.paused&&v.muted,'hover/default muted');v.dataset.scVolume='.3';v.dataset.scMuted='0';syncVol(v.parentElement.querySelector('.n-play'),v);await persistSmartVolume(v);check(v===document.querySelector('video[data-sc-result]')&&!v.paused,'volume interrupted playback '+JSON.stringify({same:v===document.querySelector('video[data-sc-result]'),paused:v.paused,time:v.currentTime,ended:v.ended}));check(nodeById('smart-test').data.cutPlaybackVolume===.3,'volume not saved');return 'PLAYBACK_PASS'})().catch(e=>'TEST_FAIL '+e.message)`
  applyOps(film.id,[{op:'updateNode',id:'smart-test',patch:{data:{smartCutManual:true,clipTimelineData:{clips:[{id:'c1',sourceNodeId:'cut-source',type:'video',startTime:0,sourceOffset:0,duration:2}]}},params:{resolution:'480P'}}}])
  const {runNode}=await import('../src/domain/run.ts');await runNode('smart-test')
  const child=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'playback.png'),'--cookie','pop_sid='+sid,'--wait','2000','--step','eval '+setup,'--step','hover .node[data-id="smart-test"]','--step','wait 500','--step','tap .node[data-id=smart-test] [data-v=toggle]','--step','tap .node[data-id=smart-test] [data-v=toggle]','--step','eval '+test],{env:{...process.env,SHOOT_PORT:process.env.SHOOT_PORT||'19447'},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c);await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'playback.log'),output);assert.ok(output.includes('PLAYBACK_PASS'),output)
  console.log('PASS actual output hover, default muted and volume persistence without playback interruption: '+dir)
}finally{writeFileSync(join(dir,'server.log'),log);server.kill()}
