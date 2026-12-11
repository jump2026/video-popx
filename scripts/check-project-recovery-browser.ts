import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
const dir=mkdtempSync('/tmp/popx-project-recovery-')
process.env.DATA_DIR=dir
const {films,users,sessions}=await import('../src/db/index.ts')
users.upsert({sub:'recovery-test',username:'recovery-test',name:'test',picture:''},'recovery-test')
const film=films.create({title:'valid project',ownerSub:'recovery-test'}),sid=sessions.create('recovery-test')
const port=String(36000+Math.floor(Math.random()*10000)),base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['src/server.ts'],{env:{...process.env,PORT:port,HOST:'127.0.0.1'},stdio:'ignore'})
try {
  for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
  const steps=[
    'eval (async()=>{await welcomeGo();const original=api;api=async()=>{const e=new Error("temporary failure");e.status=503;throw e};let caught=false;try{await loadProjectDetail()}catch(e){caught=e.status===503}finally{api=original}if(!caught)throw Error("503 swallowed");return "503 preserved"})()',
    'eval localStorage.setItem(cvKey(filmId),"deleted-canvas")',
    'eval location.reload()', 'wait 1800',
    'eval (()=>{if(!data?.film||data.film.id!=='+JSON.stringify(film.id)+'||canvasId==="deleted-canvas")throw Error("stale canvas recovery failed");localStorage.setItem("popxtv.canvas.missing-project","old-canvas");location.href="/canvas?film=missing-project"})()',
    'wait 2200',
    'eval (()=>{if(location.pathname!=="/project"||location.search||localStorage.getItem("popxtv.canvas.missing-project"))throw Error("missing project recovery failed");return "recovered"})()',
  ]
  const browser=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'recovery.png'),'--cookie','pop_sid='+sid,'--wait','1600',...steps.flatMap(s=>['--step',s]),'--eval','JSON.stringify({ok:location.pathname==="/project"})'],{env:{...process.env,SHOOT_PORT:String(47000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
  let output='';browser.stdout.on('data',d=>output+=d);browser.stderr.on('data',d=>output+=d)
  const [code]=await once(browser,'exit');writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output);assert.ok(!/✗|Error:/.test(output),output)
  console.log('PASS: valid project, stale canvas fallback, missing project redirects and clears stale canvas, temporary error preserved',dir)
} finally {server.kill()}
