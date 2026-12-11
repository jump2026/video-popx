import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
const dir=mkdtempSync('/tmp/popx-link-browser-')
process.env.DATA_DIR=dir
process.env.POPX_OPEN_STORAGE_CLIENT_ID='';process.env.POPX_OPEN_STORAGE_CLIENT_SECRET=''
const {films,nodes,users,sessions}=await import('../src/db/index.ts')
users.upsert({sub:'link-test',username:'link-test',name:'test',picture:''},'link-test')
const film=films.create({title:'链接导入验证',ownerSub:'link-test'}),sid=sessions.create('link-test')
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24','-t','1','-c:v','libx264',join(dir,'source.mp4')])
execFileSync('ffmpeg',['-v','error','-i',join(dir,'source.mp4'),'-frames:v','1',join(dir,'source.png')])
const node=nodes.create(film.id,{type:'link',name:'链接导入节点',params:{}})
const port=String(36000+Math.floor(Math.random()*10000)),base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['--env-file-if-exists=.env','--import','./scripts/link-import/upstream-fixture.ts','src/server.ts'],{env:{...process.env,PORT:port,HOST:'0.0.0.0',LINK_TEST_FIXTURE_PATH:dir},stdio:['ignore','pipe','pipe']})
let log='';server.stdout.on('data',d=>log+=d);server.stderr.on('data',d=>log+=d)
console.log('RESULT_DIR='+dir)
try{
  for(let i=0;i<100;i++){if(server.exitCode!==null)throw Error(log);try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
  const check=readFileSync('scripts/link-import/browser-check.js','utf8')
  const browser=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'selection.png'),'--cookie','pop_sid='+sid,'--wait','1600','--eval-timeout','240000','--eval',check],{env:{...process.env,SHOOT_PORT:String(47000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
  let output='';browser.stdout.on('data',d=>output+=d);browser.stderr.on('data',d=>output+=d)
  const [code]=await once(browser,'exit');writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output)
  assert.equal(nodes.get(node.id)?.name,'我的下载清单','name persisted')
  console.log('PASS browser: external editable title, mixed selection, actual fixture download and nodes, quality, URL invalidation, no overflow; platform responses are fixtures',dir)
}finally{server.kill();writeFileSync(join(dir,'server.log'),log)}
