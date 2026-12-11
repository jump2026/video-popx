import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-smart-cut-ui-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(20000+Math.floor(Math.random()*10000));delete process.env.LLM_API_KEY
const {users,sessions,films,nodes}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
users.upsert({sub:'cut-test',username:'cut-test',name:'剪辑测试',picture:''},'cut-test')
const sid=sessions.create('cut-test'),film=films.create({title:'智能剪辑验证',ownerSub:'cut-test'})
applyOps(film.id,[{op:'addNode',node:{id:'smart-test',type:'video-clip',name:'智能剪辑',params:{smartCut:true},x:500,y:120}}])
execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=30','-t','2','-c:v','libx264','-threads','1',join(dir,'source.mp4')])
applyOps(film.id,[{op:'addNode',node:{id:'cut-source',type:'upload',name:'测试视频',params:{path:'source.mp4'},x:1100,y:120}},{op:'addEdge',edge:{sourceId:'cut-source',targetId:'smart-test',sourceHandle:'out',targetHandle:'in'}}])
const canvas=nodes.get('smart-test')!.canvasId,base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
try {
  for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}

  const setup=`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    for(let i=0;i<100&&!nodeById('smart-test');i++)await wait(100);
    const edge=G().edges.find(e=>e.targetId==='smart-test');await delEdge(edge.id);
    await doOps([{op:'updateNode',id:'cut-source',patch:{x:100,y:100}},{op:'updateNode',id:'smart-test',patch:{x:850,y:100}}]);
    cam.k=.65;cam.x=40;cam.y=70;renderCanvas();
    if(sizeOf(nodeById('smart-test')).w!==350)throw Error('empty geometry');
    window.originalGraphFetch=window.fetch;window.graphGate=true;
    window.fetch=(url,options)=>{if(graphGate&&String(url).includes('/graph'))return new Promise(resolve=>{window.releaseGraph=()=>{graphGate=false;resolve(originalGraphFetch(url,options))}});return originalGraphFetch(url,options)};

  })()`
  const verify=`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));const check=(ok,msg)=>{if(!ok)throw Error(msg)};
    check(G().edges.some(e=>e.sourceId==='cut-source'&&e.targetId==='smart-test'),'real port drag did not connect');
    check(sizeOf(nodeById('smart-test')).w===566,'connected geometry');
    const preview=document.querySelector('[data-id=smart-test] .sc-node-preview');
    check(preview&&getComputedStyle(preview.querySelector('.sc-source-picture')).height==='252px','preview geometry');
    check(preview.querySelectorAll('.sc-source-ruler>span').length===12,'ruler missing');
    check(preview.querySelector('button').textContent==='打开智能剪辑','entry missing');
    selN=new Set(['smart-test']);markSel();syncGbar();
    check(document.querySelectorAll('.sc-reference').length===1,'reference missing');
    const {openPopover,closePopover}=await import('/director/smart-cut-ui.js');
    let fail=true,saved=null,summary=null;
    const bridge={saveParams:async(id,patch)=>{await wait(30);if(fail)throw Error('模拟保存失败');saved=patch},summary:p=>summary={...p},redraw:()=>{}};
    openPopover(document.querySelector('.sc-mode'),'modes',nodeById('smart-test'),bridge);
    document.querySelector('[data-mode=batchAd]').click();await wait(100);
    check(document.querySelector('#sc-pop .sc-error')?.textContent==='模拟保存失败','failed mode closed or lost error');
    check(!saved,'failed mode persisted');fail=false;
    document.querySelector('[data-mode=batchAd]').click();await wait(100);
    check(!document.querySelector('#sc-pop')&&saved.cutMode==='batchAd','mode retry failed');
    openPopover(document.querySelector('.sc-output'),'params',nodeById('smart-test'),bridge);
    fail=true;document.querySelector('[data-ratio="9:16"]').click();await wait(100);
    check(document.querySelector('[data-ratio="16:9"]').getAttribute('aria-checked')==='true'&&summary.aspectRatio==='16:9','failed ratio did not roll back');
    fail=false;document.querySelector('[data-ratio="9:16"]').click();await wait(100);
    check(document.querySelector('[data-ratio="9:16"]').getAttribute('aria-checked')==='true','ratio retry failed');
    check(document.querySelector('#sc-pop .sc-error').hidden,'error did not clear');
    const input=document.querySelector('#sc-pop [type=number]');input.value='301';input.dispatchEvent(new Event('change'));
    check(!document.querySelector('#sc-pop .sc-error').hidden,'invalid duration accepted');
    closePopover();
    document.querySelector('.sc-reference button').click();await wait(500);
    check(!G().edges.some(e=>e.targetId==='smart-test')&&sizeOf(nodeById('smart-test')).w===350,'remove did not restore empty');
    const originalFetch=window.fetch;let rejectWrite;
    window.fetch=(url,options)=>String(url).includes('/graph')?new Promise(resolve=>{rejectWrite=()=>resolve(new Response(JSON.stringify({error:'模拟接入失败'}),{status:500,headers:{'content-type':'application/json'}}))}):originalFetch(url,options);
    const failed=doOps([{op:'addEdge',edge:{sourceId:'cut-source',targetId:'smart-test',sourceHandle:'out',targetHandle:'in'}}]);await wait(30);
    check(document.querySelector('[data-id=smart-test] .sc-node-preview')?.getAttribute('aria-busy')==='true','failed request never showed pending');
    rejectWrite();check(await failed===false,'failed request returned success');window.fetch=originalFetch;await wait(300);
    check(!document.querySelector('[data-id=smart-test] .sc-node-preview')&&!G().edges.some(e=>e.targetId==='smart-test'),'failed connection did not restore empty card');
    document.querySelector('#gbar [data-act=ref]').click();await wait(200);
    check(refPick?.id==='smart-test','reference picker missing');
    return JSON.stringify({drag:true,geometry:true,remove:true,saveFailure:true,retry:true});
  })().catch(e=>JSON.stringify({error:e.message,stack:e.stack}))`
  const args=['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'material.png'),'--cookie','pop_sid='+sid,'--wait','2000','--step','eval document.querySelector("#welcome .btn")?.click()','--step','eval '+setup,'--step','wait 700','--step','hold [data-node=cut-source][data-side=out]','--step','moveto [data-node=smart-test][data-side=in]','--step','drop','--step','eval (()=>{const p=document.querySelector("[data-id=smart-test] .sc-node-preview");if(!p||p.getAttribute("aria-busy")!=="true"||!p.querySelector("button").disabled)throw Error("pending connection feedback missing");if(G().edges.some(e=>e.targetId==="smart-test"))throw Error("unsaved edge treated as committed");releaseGraph()})()','--step','wait 800','--step','shot '+join(dir,'connected.png'),'--step','eval '+verify,'--step','tap [data-id=cut-source] .n-in','--step','wait 700','--eval',`JSON.stringify({picked:G().edges.some(e=>e.sourceId==='cut-source'&&e.targetId==='smart-test')})`]
  const child=spawn('node',args,{env:{...process.env,SHOOT_PORT:process.env.SHOOT_PORT||'19444'},stdio:['ignore','pipe','pipe']});let output=''
  child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
  const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(output.includes('"drag":true'),output);assert.ok(output.includes('"picked":true'),output)
  console.log('PASS real material port drag, connected/empty geometry, reference remove/pick, failed settings rollback and retry: '+dir)
} finally {writeFileSync(join(dir,'server.log'),log);server.kill()}
