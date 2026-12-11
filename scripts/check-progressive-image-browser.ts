import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {createServer} from 'node:http'
const dir=mkdtempSync(join(tmpdir(),'popx-image-ui-'))
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=64x64','-frames:v','1','-threads','1',join(dir,'sample.png')])
const bytes=readFileSync(join(dir,'sample.png'));let ready=false,completedAt=0,generationPosts=0
let rest=false
const gateway=createServer((req,res)=>{
 res.setHeader('Access-Control-Allow-Origin','*')
 if(req.url==='/rest'){rest=true;res.end('ready');return}
 if(req.url==='/ready'){ready=true;completedAt=Date.now();res.end('ready');return}
 if(req.method==='POST'){generationPosts++;res.writeHead(500);res.end('forbidden');return}
 if(req.url?.startsWith('/results/')){const index=Number(req.url.split('/')[2]);if(!req.url.includes('?stored')){res.writeHead(200,{'content-type':'image/png'});res.write(bytes.subarray(0,40));return}if(index>1&&!rest){res.writeHead(503,{'content-type':'application/json'});res.end(JSON.stringify({code:'media_backup_pending',error:'pending'}));return}res.writeHead(200,{'content-type':'image/png','content-length':bytes.length});res.end(bytes);return}
 res.setHeader('content-type','application/json')
 if(req.url?.includes('/jobs/')){res.end(JSON.stringify({jobId:'fixture',model:'fixture',status:ready?'completed':'running',billing:{chargedPoints:0},resultCount:4,results:[0,1,2,3].map(index=>({index,imageUrl:'/results/'+index+'/image',fallbackUrl:'/results/'+index+'/image?stored=1',mimeType:'image/png',width:64,height:64}))}));return}
 res.end(JSON.stringify({items:[]}))
})
await new Promise<void>(r=>gateway.listen(0,'127.0.0.1',r));const gatewayBase='http://127.0.0.1:'+(gateway.address() as {port:number}).port
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(24000+Math.floor(Math.random()*8000))
process.env.LLM_API_KEY='';process.env.POPX_GENERATION_API_KEY='fixture';process.env.POPX_OPEN_STORAGE_CLIENT_ID='';process.env.POPX_API_BASE=gatewayBase
const {films,nodes,artifacts,sessions,users}=await import('../src/db/index.ts')
users.upsert({sub:'fixture',username:'fixture',name:'fixture',picture:''},'fixture')
const cookie=sessions.create('fixture'),film=films.create({title:'自动交付测试',ownerSub:'fixture'}),n=nodes.create(film.id,{id:'fast-image',type:'image',name:'渐进图片',x:200,y:100})
const a=artifacts.create({filmId:film.id,nodeId:n.id,kind:'image',tier:null,model:'fixture',prompt:'',params:{}})
artifacts.patch(a.id,{status:'running',jobId:'fixture'})
nodes.update(n.id,{data:{run:{status:'running',artifactId:a.id,jobId:'fixture',message:null,points:null,at:Date.now()}}})
const base='http://127.0.0.1:'+process.env.PORT
const app=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
app.stdout.on('data',b=>log+=b);app.stderr.on('data',b=>log+=b)
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const check='(async()=>{const t=Date.now();await fetch("'+gatewayBase+'/ready");let firstMs=0;while(Date.now()-t<7000){const el=document.querySelector("#nodes [data-id=fast-image]");const img=el?.querySelector("img");if(img&&img.complete&&img.naturalWidth>0&&el.querySelectorAll(".cand-layer").length===2&&!el.classList.contains("gen")){firstMs=Date.now()-t;break}await new Promise(r=>setTimeout(r,100));}if(!firstMs)throw Error("first images not published");await fetch("'+gatewayBase+'/rest");while(Date.now()-t<12000){const el=document.querySelector("#nodes [data-id=fast-image]");if(el?.querySelectorAll(".cand-layer").length===4)return JSON.stringify({fastCanvasPassed:true,firstMs,allMs:Date.now()-t});await new Promise(r=>setTimeout(r,100));}throw Error("remaining candidates did not update")})()'
 const browser=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'ready.png'),'--cookie','pop_sid='+cookie,'--wait','1500','--step','eval document.querySelector("#welcome .btn")?.click()','--step','eval fitView()','--step','eval '+check+'.then(r=>window.fastResult=r).catch(e=>window.fastResult={error:e.message})','--step','wait 12000','--step','eval (()=>{if(typeof window.fastResult!=="string")throw Error(JSON.stringify(window.fastResult));return window.fastResult})()'],{env:{...process.env,SHOOT_PORT:'19488'},stdio:['ignore','pipe','pipe']});let output=''
 browser.stdout.on('data',b=>output+=b);browser.stderr.on('data',b=>output+=b)
 const code=await new Promise(r=>browser.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
 assert.equal(code,0,output);assert.match(output,/"fastCanvasPassed":true/);assert.equal(generationPosts,0)
 assert.equal(artifacts.get(a.id)!.status,'completed')
 console.log('PASS real browser publishes two images then updates to four without refresh while original sources remain stuck, no paid POST: '+dir+' '+output.match(/\{"fastCanvasPassed"[^\n]+/)?.[0])
}finally{writeFileSync(join(dir,'server.log'),log);app.kill();gateway.closeAllConnections();gateway.close()}
