/** Real isolated HTTP/browser checks: publication, tenant boundaries, grouped snapshots and LOD. */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
const dir=mkdtempSync('/tmp/popx-style-check-')
process.env.DATA_DIR=dir
process.env.POPX_OPEN_STORAGE_CLIENT_ID='';process.env.POPX_OPEN_STORAGE_CLIENT_SECRET=''
const {db,films,users,sessions,officialStyles,nodes}=await import('../src/db/index.ts')
users.upsert({sub:'style-owner',username:'style-owner',name:'Owner',picture:''},'style-owner')
users.upsert({sub:'style-reader',username:'style-reader',name:'Reader',picture:''},'style-owner')
const owner=sessions.create('style-owner'),reader=sessions.create('style-reader')
const film=films.create({title:'风格库隔离验证',ownerSub:'style-reader'})
mkdirSync(join(dir,'uploads/style-owner'),{recursive:true})
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=1200x1600','-frames:v','1',join(dir,'fixture.png')])
for(let i=0;i<40;i++)copyFileSync(join(dir,'fixture.png'),join(dir,'uploads/style-owner/'+i+'.png'))
const port=String(36000+Math.floor(Math.random()*8000)),base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['--env-file-if-exists=.env','src/server.ts'],{env:{...process.env,PORT:port,HOST:'0.0.0.0'},stdio:['ignore','pipe','pipe']})
let log='';server.stdout.on('data',d=>log+=d);server.stderr.on('data',d=>log+=d)
const req=async(path:string,token:string,method='GET',body?:unknown)=>fetch(base+'/api'+path,{method,headers:{cookie:'pop_sid='+token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})})
try{
 for(let i=0;i<100;i++){if(server.exitCode!==null)throw Error(log);try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const payload={name:'二次元 · 多图测试',category:'人物',description:'测试数据，不发布到生产',prompt:'整组提示词',coverPath:'uploads/style-owner/0.png',tags:['二次元'],enabled:true,
 content:{images:Array.from({length:40},(_,i)=>({id:'image-'+i,path:'uploads/style-owner/'+i+'.png',prompt:i===1?'第二张独立提示词':'',promptKind:'original'})),model:'Niji 7',originalText:'原文 <script>不应执行</script>',promptKind:'original',source:{url:'https://example.com/work',author:'fixture',platform:'fixture',likes:300,collectedAt:Date.now()}}}
 assert.equal((await req('/admin/styles',reader,'POST',payload)).status,403)
 const create=await req('/admin/styles',owner,'POST',payload);assert.equal(create.status,201,await create.clone().text());const style=await create.json() as any
 assert.equal(style.content.images.length,40);assert.ok(style.content.images.every((im:any)=>im.path.startsWith('styles/')))
 const media=await fetch(base+'/media/'+style.content.images[1].path,{headers:{cookie:'pop_sid='+reader}});assert.equal(media.status,200)
 assert.equal((await fetch(base+'/media/uploads/style-owner/0.png',{headers:{cookie:'pop_sid='+reader}})).status,404)
 assert.equal((await req('/admin/styles',owner,'POST',{...payload,content:{...payload.content,images:[{id:'bad',path:'../fixture.png'}]},coverPath:'../fixture.png'})).status,400)
 const promptless=await req('/admin/styles',owner,'POST',{...payload,name:'无提示词场景',category:'场景',prompt:'',content:{...payload.content,images:[{id:'a',path:'uploads/style-owner/0.png',prompt:''}],source:{url:'javascript:alert(1)',likes:null}}})
 assert.equal(promptless.status,201);const promptlessRow=await promptless.json() as any;assert.equal(promptlessRow.content.source.url,'')
 for(let i=0;i<42;i++)officialStyles.create({name:'其他人物 '+i,category:'人物',description:'',prompt:'',coverPath:style.coverPath,tags:['写实'],enabled:true})
 const draft=officialStyles.create({name:'未发布',category:'分镜',description:'',prompt:'',coverPath:style.coverPath,tags:[],enabled:false})
 assert.equal((await req('/styles/'+draft.id,reader)).status,404)
 const page=await (await req('/styles?page=1&category=人物&q=二次元&prompt=1',reader)).json() as any
 assert.equal(page.total,1);assert.equal(page.items[0].imageCount,40);assert.equal(page.items[0].hasPrompt,true)
 assert.equal(page.items[0].content,undefined,'List must omit full image/text payloads')
 const pre='window.testStyleId='+JSON.stringify(style.id)+';'+readFileSync('scripts/style-library/controls-check.js','utf8')
 const browser=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'gallery.png'),'--cookie','pop_sid='+reader,'--pre',pre,'--wait','1600','--eval-timeout','60000','--eval',readFileSync('scripts/style-library/browser-check.js','utf8')],{env:{...process.env,SHOOT_PORT:String(48000+Math.floor(Math.random()*6000))},stdio:['ignore','pipe','pipe']})
 let output='';browser.stdout.on('data',d=>output+=d);browser.stderr.on('data',d=>output+=d)
 const [code]=await once(browser,'exit');writeFileSync(join(dir,'browser.log'),output)
 assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output)
 const narrowCheck = `(async()=>{await welcomeGo();styleLibrary(null);for(let i=0;i<100&&!styleLibDetail;i++)await new Promise(r=>setTimeout(r,100));if(!styleLibDetail)throw Error('no detail');const controls=await window.testStyleControls();await styleLibSee(window.testStyleId);const d=document.querySelector('#dlg');if(d.scrollWidth>d.clientWidth+1)throw Error('dialog overflow');styleLibZoom();const light=document.querySelector('.slib-lightbox');if(!light?.open)throw Error('original preview not open');light.close();document.getElementById('slib-sort').click();return JSON.stringify({ok:true,viewport:innerWidth,dialog:d.getBoundingClientRect().width,controls})})()`
 const keyboardSteps=[
  'key Escape','key Space','key ArrowDown','key Enter',
  'eval (()=>{if(styleLibSort!=="likes"||document.activeElement.id!=="slib-sort")throw Error("Real keyboard selection failed");document.getElementById("slib-prompt").focus()})()',
  'key Space',
  'eval (()=>{if(!styleLibPromptOnly||!document.activeElement.checked)throw Error("Real Space checkbox toggle failed")})()',
  'key Space',
  'eval (()=>{if(styleLibPromptOnly)throw Error("Real Space checkbox reset failed");document.getElementById("slib-sort").click()})()',
  'key Tab',
  'eval (()=>{if(document.querySelector(".slib-menu")||!document.activeElement.closest(".slib-cats"))throw Error("Real Tab navigation failed");document.getElementById("slib-sort").click();return "PASS real keyboard Enter Space Tab"})()',
  'wait 200',
 ]
 const narrow=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'gallery-mobile.png'),'--cookie','pop_sid='+reader,'--pre',pre,'--w','430','--h','932','--wait','1600','--step','eval '+narrowCheck,...keyboardSteps.flatMap(step=>['--step',step])],{env:{...process.env,SHOOT_PORT:String(48000+Math.floor(Math.random()*6000))},stdio:['ignore','pipe','pipe']})
 let narrowOutput='';narrow.stdout.on('data',d=>narrowOutput+=d);narrow.stderr.on('data',d=>narrowOutput+=d)
 const [narrowCode]=await once(narrow,'exit');writeFileSync(join(dir,'mobile.log'),narrowOutput)
 assert.equal(narrowCode,0,narrowOutput);assert.ok(narrowOutput.includes('"ok":true'),narrowOutput)
 assert.ok(narrowOutput.includes('PASS real keyboard Enter Space Tab'),narrowOutput)
 assert.ok(!/step → (?:Error|TypeError):/.test(narrowOutput),narrowOutput)
 const snapshot=nodes.list(film.id).find(n=>n.data.officialStyleId===style.id)!
 assert.ok(snapshot)
 await req('/admin/styles/'+style.id,owner,'PATCH',{prompt:'后来修改',enabled:false})
 assert.equal(nodes.get(snapshot.id)?.data.styleGroupPrompt,'整组提示词','Existing snapshots do not follow later edits')
 console.log('PASS API publication, access isolation, optional/per-image prompts, filters, immutable snapshots; browser LOD/UI',dir)
 console.log(output.split('\n').find(l=>l.includes('"ok":true')))
} finally {server.kill();writeFileSync(join(dir,'server.log'),log);db.close()}
