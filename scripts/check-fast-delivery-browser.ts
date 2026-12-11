import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {createServer} from 'node:http'
const dir=mkdtempSync(join(tmpdir(),'popx-fast-ui-'))
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=64x64:d=1','-c:v','libx264','-threads','1',join(dir,'sample.mp4')])
const bytes=readFileSync(join(dir,'sample.mp4'));let ready=false,completedAt=0,generationPosts=0
const gateway=createServer((req,res)=>{
 res.setHeader('Access-Control-Allow-Origin','*')
 if(req.url==='/ready'){ready=true;completedAt=Date.now();res.end('ready');return}
 if(req.method==='POST'){generationPosts++;res.writeHead(500);res.end('forbidden');return}
 if(req.url?.endsWith('/video')){res.writeHead(200,{'content-type':'video/mp4'});res.write(bytes.subarray(0,40));return}
 if(req.url?.includes('/video?stored')){res.writeHead(200,{'content-type':'video/mp4','content-length':bytes.length});res.end(bytes);return}
 res.setHeader('content-type','application/json')
 if(req.url?.includes('/jobs/')){res.end(JSON.stringify({jobId:'fixture',model:'fixture',status:ready?'completed':'running',billing:{chargedPoints:0},media:{url:'/video',fallbackUrl:'/video?stored=1',backupStatus:'processing'}}));return}
 res.end(JSON.stringify({items:[]}))
})
await new Promise<void>(r=>gateway.listen(0,'127.0.0.1',r));const gatewayBase='http://127.0.0.1:'+(gateway.address() as {port:number}).port
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(24000+Math.floor(Math.random()*8000))
process.env.LLM_API_KEY='';process.env.POPX_GENERATION_API_KEY='fixture';process.env.POPX_OPEN_STORAGE_CLIENT_ID='';process.env.POPX_API_BASE=gatewayBase
const {films,nodes,artifacts,sessions,users}=await import('../src/db/index.ts')
users.upsert({sub:'fixture',username:'fixture',name:'fixture',picture:''},'fixture')
const cookie=sessions.create('fixture'),film=films.create({title:'自动交付测试',ownerSub:'fixture'}),n=nodes.create(film.id,{id:'fast-video',type:'video',name:'快速视频',x:200,y:100})
const a=artifacts.create({filmId:film.id,nodeId:n.id,kind:'video',tier:'draft',model:'fixture',prompt:'',params:{}})
artifacts.patch(a.id,{status:'running',jobId:'fixture'})
nodes.update(n.id,{data:{run:{status:'running',artifactId:a.id,jobId:'fixture',message:null,points:null,at:Date.now()}}})
const base='http://127.0.0.1:'+process.env.PORT
const app=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
app.stdout.on('data',b=>log+=b);app.stderr.on('data',b=>log+=b)
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const check='(async()=>{const t=Date.now();if(data.graph.nodes.find(n=>n.id==="fast-video").data.run.status!=="running")throw Error("initial state");await fetch("'+gatewayBase+'/ready");while(Date.now()-t<7000){const el=document.querySelector("#nodes [data-id=fast-video]");const v=el?.querySelector("video");if(v&&v.readyState>=2&&!el.classList.contains("gen"))return JSON.stringify({fastCanvasPassed:true,ms:Date.now()-t,readyState:v.readyState});await new Promise(r=>setTimeout(r,100));}throw Error("canvas did not update")})()'
 const browser=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'ready.png'),'--cookie','pop_sid='+cookie,'--wait','1500','--step','eval document.querySelector("#welcome .btn")?.click()','--step','eval fitView()','--step','eval '+check+'.then(r=>window.fastResult=r).catch(e=>window.fastResult={error:e.message})','--step','wait 7000','--step','eval (()=>{if(typeof window.fastResult!=="string")throw Error(JSON.stringify(window.fastResult));return window.fastResult})()'],{env:{...process.env,SHOOT_PORT:'19487'},stdio:['ignore','pipe','pipe']});let output=''
 browser.stdout.on('data',b=>output+=b);browser.stderr.on('data',b=>output+=b)
 const code=await new Promise(r=>browser.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
 assert.equal(code,0,output);assert.match(output,/"fastCanvasPassed":true/);assert.equal(generationPosts,0)
 assert.equal(artifacts.get(a.id)!.status,'completed')
 console.log('PASS real browser auto-refreshes to playable video while original response remains stuck, no paid POST: '+dir+' '+output.match(/\{"fastCanvasPassed"[^\n]+/)?.[0])
}finally{writeFileSync(join(dir,'server.log'),log);app.kill();gateway.closeAllConnections();gateway.close()}
