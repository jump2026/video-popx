import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-ui-details-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(20000+Math.floor(Math.random()*10000));delete process.env.LLM_API_KEY
const {users,sessions,films,nodes}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24','-t','1','-c:v','libx264',join(dir,'source.mp4')])
users.upsert({sub:'ui-test',username:'ui-test',name:'UI测试',picture:''},'ui-test')
const sid=sessions.create('ui-test'),film=films.create({title:'UI详情验证',ownerSub:'ui-test'})
applyOps(film.id,[{op:'addNode',node:{id:'video-browser',type:'upload',name:'视频素材',params:{path:'source.mp4'}}},{op:'addNode',node:{id:'director-ui',type:'director',x:1000,y:1000}}])
const canvas=nodes.get('video-browser')!.canvasId,base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log='';server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const script=readFileSync(new URL('./canvas-ui-details-browser.js',import.meta.url),'utf8')
 const child=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'details.png'),'--cookie','pop_sid='+sid,'--wait','2500','--step','eval document.querySelector("#welcome .btn")?.click()','--step','eval centerNode("video-browser")','--step','wait 600','--step','hover [data-vb=breakdown]','--step','wait 150','--step','hover [data-video-tool=cut]','--step','wait 250','--eval',script],{env:{...process.env,SHOOT_PORT:String(31000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
 let output='';child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
 const code=await new Promise(r=>child.on('exit',r));assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output)
 console.log('PASS: toolbar menu styling/reachability, long agent draft caret/scroll, director composer buttons. '+dir)
}finally{server.kill()}
