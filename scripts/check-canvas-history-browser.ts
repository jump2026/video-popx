import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-history-ui-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(21000+Math.floor(Math.random()*10000));delete process.env.LLM_API_KEY
const {users,sessions,films,nodes,artifacts,canvases}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
users.upsert({sub:'history-test',username:'history-test',name:'撤销测试',picture:''},'history-test')
const sid=sessions.create('history-test'),film=films.create({title:'画布撤销验证',ownerSub:'history-test'})
execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=24','-t','1','-c:v','libx264','-threads','1',join(dir,'source.mp4')])
applyOps(film.id,[{op:'addNode',node:{id:'source',type:'upload',name:'上传视频',params:{path:'source.mp4'},x:80,y:160,data:{natRatio:16/9}}},{op:'addNode',node:{id:'video',type:'video',name:'生成视频',x:900,y:160}},{op:'addNode',node:{id:'text',type:'text',name:'文字',x:80,y:650}}])
const made=artifacts.create({filmId:film.id,nodeId:'video',kind:'video',tier:'draft',model:'fixture',prompt:'',params:{delivered:{width:320,height:180}}})
artifacts.patch(made.id,{status:'completed',path:'source.mp4',points:8})
const canvas=nodes.get('video')!.canvasId,other=canvases.create(film.id,'另一画布'),base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
const test=`(async()=>{
 const check=(ok,m)=>{if(!ok)throw Error(m)},wait=ms=>new Promise(r=>setTimeout(r,ms));
 for(let i=0;i<100&&!nodeById('video');i++)await wait(100);
 window.historyChecks=[];const good=m=>historyChecks.push(m);
 selN=new Set(['source','video']);selE.clear();await groupSel([...selN].map(nodeById),'group');
 let group=[...selN][0];check(nodeById(group)?.type==='group','group failed');
 await undoGraph();check(!nodeById(group)&&selN.has('source')&&selN.has('video'),'group undo selection');
 await redoGraph();check(nodeById('source').parentId===group&&selN.has(group),'group redo selection');
 await doOps([{op:'updateNode',id:group,patch:{x:-80,y:-80,w:1900,h:900,data:{groupColor:'#ff9500'}}}]);
 const geometry=()=>{const n=nodeById(group);return [n.x,n.y,n.w,n.h,n.data.groupColor].join(',')},before=geometry();
 await delSelection();check(!nodeById(group)&&!nodeById('source')&&!nodeById('video'),'group delete must include members');await undoGraph();check(nodeById('source')&&nodeById('video')&&selN.has(group)&&geometry()===before,'group delete undo');await redoGraph();await undoGraph();good('delete group with members');
 await ungroupSel();check(!nodeById(group)&&selN.size===0,'ungroup selection');
 await undoGraph();check(geometry()===before&&selN.has(group)&&nodeById('video').parentId===group,'ungroup restore');
 await redoGraph();check(!nodeById(group),'ungroup redo');good('group/ungroup/geometry/selection');
 await doOps([{op:'addEdge',edge:{sourceId:'source',targetId:'video'}}]);const edge=G().edges[0].id;
 await doOps([{op:'removeEdge',id:edge}]);await undoGraph();check(G().edges.some(e=>e.id===edge),'edge id changed');
 await undoGraph();check(!G().edges.some(e=>e.id===edge),'older edge history broken');
 await redoGraph();await redoGraph();check(G().edges.length===0,'edge redo sequence');good('edge identity and older history');
 await doOps([{op:'addEdge',edge:{sourceId:'source',targetId:'video'}}]);
 selN=new Set(['video']);selE.clear();markSel();await delSelection();await load();
 check(!nodeById('video')&&!data.nodeArtifacts.video,'delete did not clear video after refresh');
 await undoGraph();check(picPath(nodeById('video'))==='source.mp4','video not restored until polling');
 check(selN.has('video')&&G().edges.length===1,'video selection/edge not restored');
 fitNode('video');await wait(300);const el=document.querySelector('.node[data-id="video"] video');check(!!el,'video DOM absent');
 for(let i=0;i<50&&el.readyState<2;i++)await wait(100);check(el.readyState>=2&&el.videoWidth===320,'restored media cannot decode');
 if(!MUTED)el.parentElement.querySelector('[data-v="mute"]').click();await el.play();for(let i=0;i<30&&el.currentTime===0;i++)await wait(100);el.pause();check(el.currentTime>0,'restored video cannot play '+JSON.stringify({connected:el.isConnected,paused:el.paused,time:el.currentTime,ready:el.readyState}));
 await redoGraph();check(!nodeById('video'),'delete redo');await undoGraph();good('video restore/decode/playback after refresh');
 const native=window.fetch;let fail=true;window.fetch=async(...args)=>{if(fail&&String(args[0]).endsWith('/graph')){fail=false;return new Response(JSON.stringify({error:'fixture rejected'}),{status:400,headers:{'content-type':'application/json'}})}return native(...args)};
 const depth=undoStack.length;await undoGraph();check(undoStack.length===depth,'failure consumed history');window.fetch=native;await wait(300);
 check(await undoGraph(),'retry failed');await redoGraph();good('failed undo retains retryable history');
 await doOps([{op:'updateNode',id:'text',patch:{name:'一步'}}]);await doOps([{op:'updateNode',id:'text',patch:{name:'两步'}}]);
 await Promise.all([undoGraph(),undoGraph()]);check(nodeById('text').name==='文字','rapid undo lost steps');
 await Promise.all([redoGraph(),redoGraph()]);check(nodeById('text').name==='两步','rapid redo lost steps');
 await undoGraph();const size=undoStack.length;await doOps([{op:'updateNode',id:'text',patch:{name:'一步'}}]);check(undoStack.length===size&&redoStack.length===1,'no-op destroyed redo');
 await doOps([{op:'updateNode',id:'text',patch:{name:'新分支'}}]);check(redoStack.length===0,'new edit retained redo');good('rapid undo/redo, no-op, new branch');
 window.fetch=async(...args)=>{const result=await native(...args);if(String(args[0]).endsWith('/graph'))await wait(150);return result};
 const writing=doOps([{op:'updateNode',id:'text',patch:{name:'待保存'}}]);const undoing=undoGraph();await writing;await undoing;window.fetch=native;
 check(nodeById('text').name==='新分支','undo overtook pending write');good('undo waits for pending save');
 await doOps([{op:'updateNode',id:'text',patch:{name:'键盘撤销'}}]);
 return JSON.stringify({readyForKeyboard:true,checks:historyChecks});
})().catch(e=>JSON.stringify({error:e.message,stack:e.stack}))`
try {
 for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
 const isolate=`(async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms)),native=window.fetch;let pending;window.fetch=async(...args)=>{const r=await native(...args);if(String(args[0]).endsWith('/graph'))await new Promise(resolve=>pending=resolve);return r};const write=doOps([{op:'updateNode',id:'text',patch:{name:'旧画布保存'}}]);for(let i=0;i<50&&!pending;i++)await wait(20);switchCanvas('OTHER_ID');pending();await write;window.fetch=native;await load();return JSON.stringify({canvasIsolation:canvasId==='OTHER_ID'&&G().nodes.length===0&&undoStack.length===0})})().catch(e=>JSON.stringify({error:e.message,stack:e.stack}))`.replaceAll('OTHER_ID',other.id)
 const args=['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'other-canvas.png'),'--cookie','pop_sid='+sid,'--wait','2000','--step','eval document.querySelector("#welcome .btn")?.click()','--step','eval '+test,'--step','key ctrl+z','--step','wait 400','--step','eval JSON.stringify({keyboardUndo:nodeById("text").name==="新分支"})','--step','key ctrl+shift+z','--step','wait 400','--step','eval JSON.stringify({keyboardRedo:nodeById("text").name==="键盘撤销"})','--step','eval fitView()','--step','wait 400','--step','shot '+join(dir,'restored-video.png'),'--step','eval location.reload()','--step','wait 2000','--step','eval JSON.stringify({reloadPersisted:!!nodeById("video")&&picPath(nodeById("video"))==="source.mp4"&&G().edges.length===1&&undoStack.length===0&&redoStack.length===0})','--step','eval '+isolate]
 const child=spawn('node',args,{env:{...process.env,SHOOT_PORT:'19472'},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
 const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
 assert.equal(code,0,output);for(const key of ['readyForKeyboard','keyboardUndo','keyboardRedo','reloadPersisted','canvasIsolation'])assert.ok(output.includes('"'+key+'":true'),output)
 assert.equal(artifacts.forNode('video')[0]?.id,made.id)
 console.log('PASS browser grouping, wires, video decode/playback, failure/retry, rapid history, keyboard and canvas isolation: '+dir)
}finally{writeFileSync(join(dir,'server.log'),log);server.kill()}
