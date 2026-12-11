import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {createServer} from 'node:http'
const dir=mkdtempSync(join(tmpdir(),'popx-candidate-interaction-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(24000+Math.floor(Math.random()*8000))
process.env.LLM_API_KEY='';process.env.POPX_GENERATION_API_KEY='fixture';process.env.POPX_OPEN_STORAGE_CLIENT_ID='';process.env.POPX_OPEN_STORAGE_CLIENT_SECRET=''
let generationPosts=0
const gateway=createServer((req,res)=>{if(req.method==='POST')generationPosts++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[]}))})
await new Promise<void>(r=>gateway.listen(0,'127.0.0.1',r))
process.env.POPX_API_BASE='http://127.0.0.1:'+(gateway.address() as {port:number}).port
const {films,nodes,edges,artifacts,sessions,users,artifactCandidateOrder,db}=await import('../src/db/index.ts')
users.upsert({sub:'fixture',username:'fixture',name:'fixture',picture:''},'fixture')
const cookie=sessions.create('fixture'),film=films.create({title:'四图交互验收',ownerSub:'fixture'})
mkdirSync(join(dir,'films',film.id,'artifacts'),{recursive:true})
const candidates=[0,1,2,3].map(index=>{
 const path='films/'+film.id+'/artifacts/'+index+'.png',full=join(dir,path)
 if(process.env.CANDIDATE_IMAGES)copyFileSync(join(process.env.CANDIDATE_IMAGES,index+'.png'),full)
 else execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color='+['red','blue','green','yellow'][index]+':s=1456x816','-frames:v','1','-threads','1',full])
 return{index,path,width:1456,height:816,mimeType:'image/png',availableActions:[]}
})
const ns=['midjourney-v8.2','niji-7'].map((model,i)=>{
 const n=nodes.create(film.id,{id:i?'niji-candidates':'mj-candidates',type:'image',name:model,x:i?1700:0,y:0})
 const a=artifacts.create({filmId:film.id,nodeId:n.id,kind:'image',model,prompt:'',params:{candidates,candidateSavedCount:4,candidateResultCount:4,selectedCandidate:0}})
 artifacts.patch(a.id,{status:'completed',path:candidates[0]!.path,points:2})
 return{n,a}
})
const sink=nodes.create(film.id,{type:'image',name:'reference-target',x:2200,y:0})
edges.create(film.id,{sourceId:ns[0]!.n.id,targetId:sink.id,sourceHandle:'out',targetHandle:'in'})
const ledgerBefore=db.prepare("SELECT count(*) n FROM credit_ledger WHERE kind!='opening'").get()!.n
const edgeBefore=JSON.stringify(edges.list(film.id)),nodeBefore=JSON.stringify(nodes.list(film.id).map(n=>[n.id,n.x,n.y]))
const base='http://127.0.0.1:'+process.env.PORT
const app=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
app.stdout.on('data',b=>log+=b);app.stderr.on('data',b=>log+=b)
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const setup=readFileSync('scripts/candidate-interaction-probe.js','utf8')
 const args=['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'final.png'),'--cookie','pop_sid='+cookie,'--h','913','--wait','1800',
 '--step','eval document.querySelector("#welcome .btn")?.click()',
 '--step','eval '+setup,
 '--step','shot '+join(dir,'closed.png'),
 '--step','eval candidateCheck.open()',
 '--step','shot '+join(dir,'open.png'),
 '--step','hover #nodes [data-id="mj-candidates"] .cand-layer.d0',
 '--step','wait 350',
 '--step','eval candidateCheck.hover()',
 '--step','eval candidateCheck.swap()',
 '--step','shot '+join(dir,'selected.png'),
 '--step','key Escape',
 '--step','eval candidateCheck.escape()',
 '--step','tap js:({x:100,y:200})',
 '--step','eval candidateCheck.closed()',
 '--step','eval candidateCheck.failureAndNiji()',
 '--step','tap #nodes [data-id="mj-candidates"] [data-candidate="0"] [data-act="cand-select"]',
 '--step','tap #nodes [data-id="mj-candidates"] [data-candidate="3"] [data-act="cand-select"]',
 '--step','eval JSON.stringify({candidateInteractionPassed:true,evidence:window.candidateEvidence})',
 '--step','eval setTimeout(()=>location.reload(),0)',
 '--step','wait 2000',
 '--step','eval (()=>{const a=nodeArt(nodeById("mj-candidates"));if(a.selectedCandidate!==3||JSON.stringify(a.candidateOrder)!=="[3,1,2,0]"||candOpen.size)throw Error("reload lost persisted candidate order");return JSON.stringify({reloadPassed:true})})()']
 if(process.env.CANDIDATE_REDUCED==='1')args.push('--reduced-motion')
 const browser=spawn('node',args,{env:{...process.env,SHOOT_PORT:'19581'},stdio:['ignore','pipe','pipe']});let output=''
 browser.stdout.on('data',b=>output+=b);browser.stderr.on('data',b=>output+=b)
 const code=await new Promise(r=>browser.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
 assert.equal(code,0,output);assert.ok(!output.includes('Error:'),output);assert.match(output,/"candidateInteractionPassed":true/);assert.match(output,/"reloadPassed":true/)
 assert.deepEqual(artifactCandidateOrder(artifacts.get(ns[0]!.a.id)),[3,1,2,0])
 assert.deepEqual(artifactCandidateOrder(artifacts.get(ns[1]!.a.id)),[2,1,0,3])
 assert.equal(JSON.stringify(edges.list(film.id)),edgeBefore);assert.equal(JSON.stringify(nodes.list(film.id).map(n=>[n.id,n.x,n.y])),nodeBefore)
 assert.equal(db.prepare("SELECT count(*) n FROM credit_ledger WHERE kind!='opening'").get()!.n,ledgerBefore);assert.equal(generationPosts,0)
 console.log('PASS real browser MJ/Niji open, hover, two-slot swap, 300ms role settling, repeat click lock, rollback, Escape/outside, server reload, unchanged edges/positions/ledger: '+dir)
}finally{writeFileSync(join(dir,'server.log'),log);app.kill();gateway.closeAllConnections();gateway.close()}
