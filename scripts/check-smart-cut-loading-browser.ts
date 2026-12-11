import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
const dir=mkdtempSync('/tmp/popx-cut-loading-');process.env.DATA_DIR=dir
const {users,sessions,films}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
users.upsert({sub:'loading-test',username:'loading-test',name:'test',picture:''},'loading-test')
const film=films.create({title:'loading verification',ownerSub:'loading-test'}),sid=sessions.create('loading-test')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=320x180:r=24:d=2','-c:v','libx264',join(dir,'silent.mp4')])
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=320x180:r=24:d=2','-c:v','libx264',join(dir,'blue.mp4')])
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=2','-af',"volume=enable='lt(t,1)':volume=0",join(dir,'wave.wav')])
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=1280x720:r=12:d=60','-c:v','libx264','-preset','ultrafast','-threads','2','-movflags','+faststart',join(dir,'long.mp4')])
applyOps(film.id,[{op:'addNode',node:{id:'loading-source',type:'upload',params:{path:'silent.mp4'}}},{op:'addNode',node:{id:'loading-cut',type:'video-clip',params:{smartCut:true}}},{op:'addEdge',edge:{sourceId:'loading-source',targetId:'loading-cut',sourceHandle:'out',targetHandle:'in'}}])
const port=String(36000+Math.floor(Math.random()*10000)),base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['src/server.ts'],{env:{...process.env,PORT:port,HOST:'127.0.0.1'},stdio:'ignore'})
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const test=readFileSync('scripts/smart-cut-loading-browser.js','utf8')
 const child=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'wave.png'),'--cookie','pop_sid='+sid,'--wait','1600','--step','tap body','--step','eval '+test,'--step','shot '+join(dir,'wave-preview.png'),'--step','tap #sc-workbench [data-action=close]','--step','wait 300','--eval','JSON.stringify({closed:!document.querySelector("#sc-workbench")})'],{env:{...process.env,SHOOT_PORT:process.env.SHOOT_PORT||String(47000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
 let out='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>out+=d);const [code]=await once(child,'exit');writeFileSync(join(dir,'browser.log'),out)
 assert.equal(code,0,out);assert.ok(out.includes('"ok":true'),out);assert.ok(!/✗|Error:/.test(out),out)
 console.log('PASS nonblocking fonts, real waveform decode/render, silence, trim/gain/mute, cancellation',dir)
}finally{server.kill()}
