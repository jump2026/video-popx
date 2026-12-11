import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-submission-ui-'))
process.env.HOST='127.0.0.1';process.env.DATA_DIR=dir;process.env.PORT=String(24000+Math.floor(Math.random()*8000))
process.env.LLM_API_KEY='';process.env.POPX_GENERATION_API_KEY='';process.env.POPX_API_KEY='';process.env.POPX_API_BASE='http://127.0.0.1:9'
const {db,users,sessions,films,nodes,artifacts}=await import('../src/db/index.ts')
users.upsert({sub:'fixture',username:'fixture',name:'fixture',picture:''},'fixture')
const cookie=sessions.create('fixture'),film=films.create({title:'提交状态恢复',ownerSub:'fixture'})
const n=nodes.create(film.id,{id:'interrupted',type:'video',name:'提交中断视频',x:100,y:100})
const a=artifacts.create({filmId:film.id,nodeId:n.id,kind:'video',model:'fixture',prompt:'',params:{}})
const at=Date.now()-70*60000
db.prepare('UPDATE artifacts SET createdAt=? WHERE id=?').run(at,a.id)
nodes.update(n.id,{data:{run:{status:'running',artifactId:null,jobId:null,points:null,message:null,at:at-1}}})
const base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
server.stdout.on('data',b=>log+=b);server.stderr.on('data',b=>log+=b)
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const check='(()=>{const el=document.querySelector("#nodes [data-id=interrupted]");const text=el?.textContent||"";if(!text.includes("提交未确认")||!text.includes("请勿重复生成")||el.querySelector(".n-gen")||el.classList.contains("gen"))throw Error(text);return JSON.stringify({submissionStatePassed:true,text})})()'
 const steps=['eval document.querySelector("#welcome .btn")?.click()','eval fitView()','wait 300','eval '+check,'eval location.reload()','wait 1600','eval '+check]
 const child=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'submission.png'),'--cookie','pop_sid='+cookie,'--wait','1500',...steps.flatMap(s=>['--step',s])],{env:{...process.env,SHOOT_PORT:'19483'},stdio:['ignore','pipe','pipe']});let output=''
 child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b)
 const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
 assert.equal(code,0,output);assert.equal(output.split('"submissionStatePassed":true').length-1,2,output)
 assert.equal(artifacts.get(a.id)!.status,'failed');assert.equal(artifacts.get(a.id)!.jobId,null)
 console.log('PASS real canvas stops spinner and shows submission uncertainty across reload: '+dir)
}finally{writeFileSync(join(dir,'server.log'),log);server.kill()}
