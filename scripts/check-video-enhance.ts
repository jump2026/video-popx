import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { Script } from 'node:vm'

const dir=mkdtempSync('/tmp/popx-enhance-check-')
process.env.DATA_DIR=dir
process.env.POPX_GENERATION_API_KEY='test-only'
process.env.POPX_OPEN_STORAGE_CLIENT_ID=''
process.env.POPX_OPEN_STORAGE_CLIENT_SECRET=''
let uploads=0, submissions=0, loseResponse=true
let rejectNext=false
const tokens=new Set<string>()
const gateway=createServer(async(req,res)=>{
  const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(chunk)
  const path=req.url||''
  const send=(body:unknown)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(body))}
  if(path.endsWith('/config'))return send({enabled:true,defaults:{version:'fast',resolution:'720p'},versions:{fast:{label:'极速版',resolutions:['720p','1080p']},professional:{label:'专业版',resolutions:['1080p','4k']}},limits:{fps:[15,120],bitrate:[10,150000],bitDepths:[8,10,12,16]}})
  if(path.endsWith('/inputs')){uploads++;return send({inputId:'input-one',expiresAt:Date.now()+3600000})}
  if(path.endsWith('/quote')){const b=JSON.parse(Buffer.concat(chunks).toString());return send({parameters:b.parameters,reservedPointsMilli:1000,reservedPoints:1,estimatedPoints:1,warnings:[]})}
  if(path.endsWith('/enhance/jobs')){
    if(rejectNext){rejectNext=false;res.statusCode=422;return send({error:'unsupported parameters'})}
    const b=JSON.parse(Buffer.concat(chunks).toString());tokens.add(b.clientToken);submissions++
    if(loseResponse){loseResponse=false;req.socket.destroy();return}
    return send({id:'enhance-test',status:'queued'})
  }
  if(path.endsWith('/content')){res.setHeader('content-type','video/mp4');res.end(readFileSync(join(dir,'result.mp4')));return}
  if(path.includes('/videos/'))return send({id:'enhance-test',status:'completed',points:1})
  res.writeHead(404);res.end()
})
gateway.listen(0,'127.0.0.1');await once(gateway,'listening')
process.env.POPX_API_BASE='http://127.0.0.1:'+(gateway.address() as {port:number}).port
try{
  const {films,nodes,artifacts,users,sessions}=await import('../src/db/index.ts')
  const hd=await import('../src/domain/video-enhance.ts')
  const {CANVAS_JS}=await import('../src/web/canvas.ts');new Script(CANVAS_JS)
  const film=films.create({title:'enhance regression',ownerSub:'enhance-test'})
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=24','-t','1','-c:v','libx264',join(dir,'source.mp4')])
  execFileSync('ffmpeg',['-v','error','-i',join(dir,'source.mp4'),'-vf','scale=1280:720','-c:v','libx264',join(dir,'result.mp4')])
  const source=nodes.create(film.id,{type:'upload',params:{path:'source.mp4'}})
  const draft=await hd.createEnhanceDraft('enhance-test',source.id,'one')
  assert.equal((await hd.createEnhanceDraft('enhance-test',source.id,'one')).id,draft.id)
  await assert.rejects(()=>hd.quoteEnhance('stranger',draft.id,{}),/不存在/)
  const quote=await hd.quoteEnhance('enhance-test',draft.id,{version:'fast',resolution:'720p'})
  const newer=await hd.quoteEnhance('enhance-test',draft.id,{version:'fast',resolution:'1080p'})
  assert.equal(uploads,1)
  if(process.env.ENHANCE_TEST_UI==='1'){
    users.upsert({sub:'enhance-test',username:'enhance-test',name:'test',picture:''},'enhance-test')
    const sid=sessions.create('enhance-test')
    const port=String(36000+Math.floor(Math.random()*10000)),base='http://127.0.0.1:'+port
    const app=spawn(process.execPath,['src/server.ts'],{env:{...process.env,PORT:port,HOST:'127.0.0.1'},stdio:['ignore','pipe','pipe']})
    let log='';app.stdout.on('data',d=>log+=d);app.stderr.on('data',d=>log+=d)
    try{
      for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
      const code=readFileSync('scripts/check-video-enhance-browser.js','utf8')
      const browser=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'enhance-ui.png'),'--cookie','pop_sid='+sid,'--wait','1800','--step','eval '+code,'--step','key Tab','--step','key Space','--eval',"JSON.stringify({active:document.activeElement?.outerHTML.slice(0,350),choice:enhanceChoices.get(gbarId),keyboardOK:document.activeElement?.dataset.enhanceResolution==='1080p'&&enhanceChoices.get(gbarId)?.resolution==='1080p'})"],{env:{...process.env,SHOOT_PORT:String(47000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
      let output='';browser.stdout.on('data',d=>output+=d);browser.stderr.on('data',d=>output+=d)
      const [exit]=await once(browser,'exit');writeFileSync(join(dir,'browser.log'),output)
      assert.equal(exit,0,output);assert.ok(output.includes('\"ok\":true')||output.includes('"ok":true'),output);assert.ok(output.includes('"overflow":false'),output);assert.ok(output.includes('"keyboardOK":true'),output)
    }finally{app.kill();writeFileSync(join(dir,'server.log'),log)}
  }
  await assert.rejects(()=>hd.confirmEnhance('enhance-test',draft.id,quote.quoteId!),/更新/)
  await assert.rejects(()=>hd.confirmEnhance('enhance-test',draft.id,newer.quoteId!,()=>{throw Error('余额不足')}),/余额/)
  assert.equal(submissions,0)
  await assert.rejects(()=>hd.confirmEnhance('enhance-test',draft.id,newer.quoteId!),/网络/)
  assert.equal(hd.listVideoEnhance('enhance-test',film.id)[0].status,'uncertain')
  const running=await hd.confirmEnhance('enhance-test',draft.id,newer.quoteId!)
  assert.equal(running.status,'running');assert.equal(tokens.size,1)
  await hd.confirmEnhance('enhance-test',draft.id,newer.quoteId!)
  assert.equal(submissions,2);assert.equal(artifacts.forNode(draft.nodeId).length,1)
  await assert.rejects(()=>hd.quoteEnhance('enhance-test',draft.id,{}),/已提交/)
  await hd.resumeVideoEnhanceJobs()
  const done=await hd.refreshEnhance('enhance-test',draft.id)
  assert.equal(done.status,'completed');assert.ok(artifacts.get(done.artifactId!)?.path)
  const rejected=await hd.createEnhanceDraft('enhance-test',source.id,'rejected')
  const rejectedQuote=await hd.quoteEnhance('enhance-test',rejected.id,{version:'fast',resolution:'1080p'})
  rejectNext=true
  await assert.rejects(()=>hd.confirmEnhance('enhance-test',rejected.id,rejectedQuote.quoteId!),/unsupported/)
  assert.equal((await hd.refreshEnhance('enhance-test',rejected.id)).status,'failed','explicit first rejection must not offer ambiguous recovery')
  await assert.rejects(()=>hd.confirmEnhance('enhance-test',rejected.id,rejectedQuote.quoteId!),/已失败/)
  const altered=await hd.createEnhanceDraft('enhance-test',source.id,'two')
  writeFileSync(join(dir,'source.mp4'),'changed')
  await assert.rejects(()=>hd.quoteEnhance('enhance-test',altered.id,{}),/更换/)
  console.log('PASS: browser syntax, ownership, draft and submission idempotency, quote invalidation, balance gate, lost response recovery, background collection and source mutation; mock enhancement output',dir)
}finally{gateway.closeAllConnections();gateway.close()}
