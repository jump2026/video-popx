/** Verify the browser's effective sound value and published node specification without generating. */
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
const dir=mkdtempSync('/tmp/popx-video-sound-')
process.env.DATA_DIR=dir
process.env.POPX_OPEN_STORAGE_CLIENT_ID='';process.env.POPX_OPEN_STORAGE_CLIENT_SECRET=''
const {films,nodes,users,sessions}=await import('../src/db/index.ts')
users.upsert({sub:'sound-test',username:'sound-test',name:'test',picture:''},'sound-test')
const film=films.create({title:'视频默认声音验证',ownerSub:'sound-test'}),sid=sessions.create('sound-test')
for(const [i,params] of [{model:'minimax-h3'}, {model:'veo-3.1'}, {model:'ark-doubao-seedance-2-5-260628'}, {model:'minimax-h3',enableSound:'off'}, {model:'veo-3.1',enableSound:'auto'}].entries()) nodes.create(film.id,{type:'video',name:'声音测试 '+i,params,x:i*680,y:0})
const port=String(36000+Math.floor(Math.random()*10000)),base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['--env-file-if-exists=.env','src/server.ts'],{env:{...process.env,PORT:port,HOST:'0.0.0.0'},stdio:['ignore','pipe','pipe']})
let log='';server.stdout.on('data',d=>log+=d);server.stderr.on('data',d=>log+=d)
try{
  for(let i=0;i<100;i++){if(server.exitCode!==null)throw Error(log);try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
  const check=`(async()=>{await welcomeGo();const values=G().nodes.filter(n=>n.type==='video').sort((a,b)=>a.name.localeCompare(b.name)).map(n=>effParam(n,'enableSound').v);if(JSON.stringify(values)!==JSON.stringify(['on','on','on','off','auto']))throw Error(JSON.stringify(values));if(specs.specs.video.params.find(p=>p.key==='enableSound').default!=='on')throw Error('spec mismatch');return JSON.stringify({ok:true,values})})()`
  const browser=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'sound.png'),'--cookie','pop_sid='+sid,'--wait','1600','--eval',check],{env:{...process.env,SHOOT_PORT:String(47000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
  let output='';browser.stdout.on('data',d=>output+=d);browser.stderr.on('data',d=>output+=d)
  const [code]=await once(browser,'exit');writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output)
  console.log('PASS browser: all model defaults on; explicit off/auto preserved; no generation',dir)
}finally{server.kill();writeFileSync(join(dir,'server.log'),log)}
