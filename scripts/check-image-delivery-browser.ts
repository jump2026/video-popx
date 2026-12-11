import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-delivery-ui-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(22000+Math.floor(Math.random()*10000))
process.env.LLM_API_KEY='';process.env.POPX_GENERATION_API_KEY=''
process.env.POPX_API_BASE='http://127.0.0.1:9'
const {users,sessions,films,nodes,artifacts}=await import('../src/db/index.ts')
users.upsert({sub:'delivery-test',username:'delivery-test',name:'结果接收测试',picture:''},'delivery-test')
const cookie=sessions.create('delivery-test'),film=films.create({title:'图片结果接收状态',ownerSub:'delivery-test'})
for(const [i,stage] of ['receiving','receive_failed','receive_blocked'].entries()){
 const n=nodes.create(film.id,{id:stage,type:'image',name:stage==='receiving'?'正在接收图片':'等待上游副本',x:i*800,y:100})
 const a=artifacts.create({filmId:film.id,nodeId:n.id,kind:'image',model:'midjourney-v8.2',prompt:'',params:{resultDelivery:{stage:stage==='receive_blocked'?'receive_failed':stage,message:stage==='receive_blocked'?'原图 HTTP 403；上游备份失败':'图片来源拒绝下载（HTTP 403）；上游存储副本尚未就绪'}}})
 artifacts.patch(a.id,{status:'running',jobId:'fixture-'+stage})
 nodes.update(n.id,{data:{run:{status:'running',artifactId:a.id,jobId:'fixture-'+stage,points:null,message:null,at:Date.now()-600000}}})
}
const base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
server.stdout.on('data',b=>log+=b);server.stderr.on('data',b=>log+=b)
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const check='(()=>{tickGen();const states=["receiving","receive_failed","receive_blocked"].map(id=>{const el=document.querySelector("#nodes [data-id="+id+"]");return {id,pct:el.querySelector(".n-pct").textContent,eta:el.querySelector(".n-eta").textContent,detail:el.querySelector(".n-eta").title,msg:el.querySelector(".n-msg").textContent}});if(states.some(s=>s.pct)||!states[0].eta.includes("正在接收")||!states[1].eta.includes("接收失败")||!states[1].detail.includes("403")||!states[2].eta.includes("需要上游恢复")||states[2].eta.includes("自动重试")||!states[2].msg.includes("刷新页面无法解决"))throw Error(JSON.stringify(states));return JSON.stringify({deliveryStatePassed:true,states})})()'
 const steps=['eval document.querySelector("#welcome .btn")?.click()','eval fitView()','wait 500','eval '+check,'eval location.reload()','wait 2000','eval '+check]
 const child=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'delivery.png'),'--cookie','pop_sid='+cookie,'--wait','1800',...steps.flatMap(s=>['--step',s])],{env:{...process.env,SHOOT_PORT:'19479'},stdio:['ignore','pipe','pipe']});let output=''
 child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b)
 const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
 assert.equal(code,0,output);assert.equal(output.split('"deliveryStatePassed":true').length-1,2,output)
 console.log('PASS browser receiving / retry states, hides 99%, precise Chinese cause and page reload: '+dir)
}finally{writeFileSync(join(dir,'server.log'),log);server.kill()}
