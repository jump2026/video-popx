import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
const dir=mkdtempSync(join(tmpdir(),'popx-director-prompt-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(25000+Math.floor(Math.random()*3000));delete process.env.LLM_API_KEY
const {users,sessions,films,nodes}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
const {startDirectorDraft,publicDirectorDraft}=await import('../src/domain/director-generation.ts')
const sub='prompt-test';users.upsert({sub,username:sub,name:sub,picture:''},'')
const sid=sessions.create(sub),film=films.create({title:'导演台输入闭环验证',ownerSub:sub}),nodeId='prompt-director'
const scene={version:1,sceneId:nodeId,revision:0,duration:10,ratio:'16:9',environment:{sky:'#060608',ground:true,grid:true},objects:[{id:'camera',kind:'camera',name:'原机位',position:[0,2,8],rotation:[0,0,0],scale:[1,1,1],target:[0,1.5,0],fov:60,keys:[]}]}
applyOps(film.id,[{op:'addNode',node:{id:nodeId,type:'director',name:'输入测试',data:{directorScene:scene}}}])
const draft=JSON.parse(readFileSync(new URL('./fixtures/director-house.json',import.meta.url),'utf8'))
// Replay a captured real generation; only the paid generation POST is substituted.
// Polling, editor import, graph save and reopen use the actual application server.
const fixture=createServer(async(req,res)=>{
 res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','content-type');
 if(req.method==='OPTIONS'){res.end();return}
 let body='';for await(const part of req)body+=part
 const input=JSON.parse(body)
 const job=startDirectorDraft(sub,nodeId,input.requestId,input.mode,async()=>{await new Promise(r=>setTimeout(r,1800));return structuredClone(draft)})
 res.setHeader('content-type','application/json');res.end(JSON.stringify(publicDirectorDraft(job)))
})
await new Promise<void>(r=>fixture.listen(0,'127.0.0.1',r))
const fixturePort=(fixture.address() as any).port
await import('../src/server.ts')
const base='http://127.0.0.1:'+process.env.PORT
for(let i=0;i<100;i++){try{if((await fetch(base)).status)break}catch{}await new Promise(r=>setTimeout(r,100))}
const shoot=join(dir,'shoot.ts');writeFileSync(shoot,readFileSync(new URL('./shoot.ts',import.meta.url),'utf8').replace("'--disable-gpu',","'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))
const pre=`(()=>{const original=window.fetch;window.fetch=(url,opts)=>String(url)==='/api/director-drafts'&&opts?.method==='POST'?original('http://127.0.0.1:${fixturePort}',{method:'POST',headers:{'content-type':'application/json'},body:opts.body}):original(url,opts);})()`
const check=`(async()=>{
const wait=ms=>new Promise(r=>setTimeout(r,ms)),q=s=>document.querySelector(s),check=(v,m)=>{if(!v)throw Error(m)},until=async(fn,m)=>{for(let i=0;i<150;i++){if(fn())return;await wait(100)}throw Error(m)};
q('#welcome .btn')?.click();await wait(700);q('[data-director-open]').click();await until(()=>q('#director .dc-prompt'),'editor opens');await wait(1500);
let root=q('#director'),input=root.querySelector('.dc-prompt textarea');input.value='建个房子';input.dispatchEvent(new Event('input',{bubbles:true}));root.querySelector('.dc-prompt [type=submit]').click();check(root.querySelector('.dc-prompt-feedback').textContent.includes('提交'),'immediate feedback in full editor');
await until(()=>root.querySelector('.dc-prompt-feedback').textContent.includes('已导入'),'house auto imported');check(root.querySelector('.dc-list').textContent.includes('房屋墙体'),'house appears in scene list');check(root.querySelector('.dc-list').textContent.includes('屋顶'),'roof appears');check(root.querySelector('.dc-view canvas')?.width>0,'3D viewport rendered');
root.querySelector('[data-action=close]').click();await until(()=>!q('#director'),'close saves first, then closes');q('[data-director-open]').click();await until(()=>q('#director .dc-prompt'),'reopened');await wait(1200);root=q('#director');check(root.querySelector('.dc-list').textContent.includes('房屋墙体'),'saved house reopens');await wait(3200);check(root.querySelectorAll('.dc-row[data-select]').length===9,'reopening does not duplicate house');
return JSON.stringify({ok:true,objects:9,reopened:true});})().catch(e=>JSON.stringify({error:e.message,stack:e.stack}))`
let output='';const child=spawn(process.execPath,[shoot,base+'/canvas?film='+film.id+'&canvas='+nodes.get(nodeId)!.canvasId,join(dir,'house.png'),'--cookie','pop_sid='+sid,'--wait','1500','--pre',pre,'--eval',check],{env:{...process.env,SHOOT_PORT:String(39000+Math.floor(Math.random()*1000))},stdio:['ignore','pipe','pipe']});child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
try{const code=await new Promise(r=>child.on('exit',r));assert.equal(code,0,output);assert.match(output,/"ok":true/,output);const saved:any=nodes.get(nodeId)!.data.directorScene;assert.equal(saved.objects.length,9);assert.equal(saved.appliedDrafts.length,1);assert.ok(saved.revision>=1);console.log('PASS: real editor click, progress, captured house import, save, reopen and no duplicate; '+dir+'\n'+output);process.exit(0)}catch(e){console.error(e);process.exit(1)}
