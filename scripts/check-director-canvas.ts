import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-director-canvas-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(20000+Math.floor(Math.random()*10000));delete process.env.LLM_API_KEY
const {users,sessions,films,nodes,edges}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
users.upsert({sub:'director-test',username:'director-test',name:'导演测试',picture:''},'director-test')
const sid=sessions.create('director-test'),film=films.create({title:'导演台画布验证',ownerSub:'director-test'})
applyOps(film.id,[{op:'addNode',node:{id:'director-browser',type:'director',name:'导演台'}}])
const canvas=nodes.get('director-browser')!.canvasId,base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log='';server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
const shoot=join(dir,'shoot.ts');writeFileSync(shoot,readFileSync(new URL('./shoot.ts',import.meta.url),'utf8').replace("'--disable-gpu',","'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))
try{
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const headers={cookie:'pop_sid='+sid,'content-type':'application/json'}
 assert.equal((await fetch(base+'/api/director-drafts?nodeId=director-browser',{headers})).status,200)
 assert.equal((await fetch(base+'/api/director-drafts?nodeId=missing',{headers})).status,404)
 assert.equal((await fetch(base+'/api/director-drafts',{method:'POST',headers,body:JSON.stringify({nodeId:'director-browser',prompt:'街角',mode:'insert',requestId:'request-test'})})).status,503)
 const script=readFileSync(new URL('./director-canvas-browser.js',import.meta.url),'utf8')
 let output='';const child=spawn('node',[shoot,base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'canvas.png'),'--cookie','pop_sid='+sid,'--wait','2500','--step','eval document.querySelector("#welcome .btn")?.click()','--step','wait 300','--step','tap 520,360','--step','wait 500','--eval',script],{env:{...process.env,SHOOT_PORT:String(31000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']});child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
 const code=await new Promise(r=>child.on('exit',r));assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output);const source=nodes.get(nodes.get('director-browser')!.data.directorImageSourceId as string);assert.ok(source);assert.equal(source.name,'reference-two.png');assert.equal(nodes.list(film.id,canvas).filter(n=>n.type==='upload').length,2);assert.deepEqual(edges.list(film.id,canvas).filter(e=>e.targetId==='director-browser').map(e=>e.sourceId),[source.id]);assert.ok(nodes.get('director-browser')!.data.directorScene);console.log('PASS: authenticated canvas prompt, attachment dialog, guarded API and director entry. '+dir)
}finally{server.kill()}
