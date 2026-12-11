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
execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=red:s=64x64','-frames:v','1',join(dir,'static.png')])
applyOps(film.id,[{op:'addNode',node:{id:'static-test',type:'upload',name:'静态素材',params:{path:'static.png'},x:100,y:100}}])
const canvas=nodes.get('smart-test')!.canvasId,base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
try {
  for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
  const script=`(async()=>{for(let i=0;i<100&&!nodeById('static-test');i++)await new Promise(r=>setTimeout(r,150));const before=G().nodes.length;await addNode('video',{x:600,y:100},{from:{node:'static-test',port:'out',side:'out'},handle:'in'});const video=G().nodes.find(n=>n.type==='video');if(!video||G().nodes.length!==before+1)throw Error('video card was not created');if(!G().edges.some(e=>e.sourceId==='static-test'&&e.targetId===video.id))throw Error('reference edge missing');return JSON.stringify({created:true,linked:true});})()`
  let output=''
  const child=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'create-video.png'),'--cookie','pop_sid='+sid,'--wait','2500','--step','eval document.querySelector("#welcome .btn")?.click()','--eval',script],{env:{...process.env,SHOOT_PORT:'19443'},stdio:['ignore','pipe','pipe']})
  child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
  const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(output.includes('"created":true'),output);assert.ok(output.includes('"linked":true'),output)
  console.log('PASS static card creates video and reference edge: '+dir)
} finally {writeFileSync(join(dir,'server.log'),log);server.kill()}
