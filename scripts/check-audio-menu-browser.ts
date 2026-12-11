import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
const dir=mkdtempSync('/tmp/popx-audio-menu-browser-')
process.env.DATA_DIR=dir
process.env.POPX_OPEN_STORAGE_CLIENT_ID='';process.env.POPX_OPEN_STORAGE_CLIENT_SECRET=''
const {films,nodes,users,sessions}=await import('../src/db/index.ts')
users.upsert({sub:'audio-menu-test',username:'audio-menu-test',name:'test',picture:''},'audio-menu-test')
const film=films.create({title:'audio menu browser',ownerSub:'audio-menu-test'}),sid=sessions.create('audio-menu-test')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24','-f','lavfi','-i','sine=frequency=660','-t','1','-c:v','libx264','-c:a','aac',join(dir,'source.mp4')])
nodes.create(film.id,{type:'upload',params:{path:'source.mp4'}})
const port=String(36000+Math.floor(Math.random()*10000)),base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['src/server.ts'],{env:{...process.env,PORT:port,HOST:'127.0.0.1'},stdio:['ignore','pipe','pipe']})
let log='';server.stdout.on('data',d=>log+=d);server.stderr.on('data',d=>log+=d)
try{
  for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
  const check=readFileSync('scripts/audio/browser-menu-check.js','utf8')
  const browser=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'menu.png'),'--cookie','pop_sid='+sid,'--pre',readFileSync('scripts/audio/browser-availability-fixture.js','utf8'),'--wait','1600','--step','eval '+check,'--step','eval location.reload()','--step','wait 2000','--eval',check],{env:{...process.env,SHOOT_PORT:String(47000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
  let output='';browser.stdout.on('data',d=>output+=d);browser.stderr.on('data',d=>output+=d)
  const [code]=await once(browser,'exit');writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(output.includes('"firstPass":true'),output);assert.ok(output.includes('"ok":true'),output);assert.ok(output.includes('"overflow":false'),output)
  console.log('PASS real browser: unknown/unavailable/available menu, one submit, cross-canvas notices, actual reload recovery, failure feedback; inference mocked',dir)
}finally{server.kill();writeFileSync(join(dir,'server.log'),log)}
