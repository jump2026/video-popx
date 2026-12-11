import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
const dir=mkdtempSync('/tmp/popx-connection-browser-')
process.env.DATA_DIR=dir
process.env.POPX_OPEN_STORAGE_CLIENT_ID='';process.env.POPX_OPEN_STORAGE_CLIENT_SECRET=''
const {films,users,sessions,nodes}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
const {nodeInputs,runNode}=await import('../src/domain/run.ts')
users.upsert({sub:'connection-test',username:'connection-test',name:'test',picture:''},'connection-test')
const film=films.create({title:'connection regression',ownerSub:'connection-test'}),sid=sessions.create('connection-test')
for(const [name,color] of [['source','red'],['source-b','blue']])execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color='+color+':size=320x180:rate=24','-t','1','-c:v','libx264',join(dir,name+'.mp4')])
applyOps(film.id,[
  {op:'addNode',node:{id:'source-a',type:'upload',name:'A',x:0,y:0,params:{path:'source.mp4'}}},
  {op:'addNode',node:{id:'source-b',type:'upload',name:'B',x:0,y:500,params:{path:'source-b.mp4'}}},
  {op:'addNode',node:{id:'target',type:'video-clip',name:'成片',x:800,y:0,params:{smartCut:true}}},
])
const port=String(36000+Math.floor(Math.random()*10000)),base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['src/server.ts'],{env:{...process.env,PORT:port,HOST:'127.0.0.1'},stdio:['ignore','pipe','pipe']})
let log='';server.stdout.on('data',d=>log+=d);server.stderr.on('data',d=>log+=d)
try{
  for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
  const setup = '(async()=>{await welcomeGo();cam.k=.7;cam.x=200;cam.y=200;applyCam();drawWires();window.check=(ok,msg)=>{if(!ok)throw Error(msg)};window.order=()=>G().edges.filter(e=>e.targetId==="target").sort((a,b)=>a.createdAt-b.createdAt).map(e=>e.sourceId).join(",");window.selectIds=(ids)=>{selN=new Set(ids);markSel();drawWires();syncGbar()};window.clearEdges=async()=>{await doOps(G().edges.map(e=>({op:"removeEdge",id:e.id})));selectIds([])};return "ready"})()'
  const steps=[
    'eval '+setup,
    'hold [data-node=source-a][data-side=out]', 'moveto [data-id=target] .n-in','drop',
    'eval check(order()==="source-a","first source")',
    'hold [data-node=source-b][data-side=out]','moveto #titles [data-id=target]','drop',
    'eval check(order()==="source-a,source-b","second source via title")',
    'eval clearEdges()',
    'hold [data-node=source-a][data-side=out]','moveto [data-id=target] .n-in',
    'eval linking.moved=false','drop',
    'eval check(order()==="source-a","release coordinates recover missing move flag")',
    'eval clearEdges()',
    'hold [data-node=source-a][data-side=out]','moveto [data-id=target] .n-in',
    'eval (()=>{const r=document.querySelector("#nodes [data-id=target]").getBoundingClientRect();const overlay=document.createElement("div");overlay.id="wcut";overlay.style.cssText="position:fixed;z-index:9999;pointer-events:auto;display:block;left:"+r.left+"px;top:"+r.top+"px;width:"+r.width+"px;height:"+r.height+"px";window.testHitOverlay=overlay;document.body.prepend(overlay)})()',
    'eval (()=>{const r=testHitOverlay.getBoundingClientRect();check(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===testHitOverlay,"overlay is actual top hit")})()',
    'drop',
    'eval check(order()==="source-a","wire overlay does not swallow drop")',
    'eval testHitOverlay.remove()',
    'eval clearEdges()',
    'eval (()=>{window.originalElementsFromPoint=document.elementsFromPoint.bind(document);document.elementsFromPoint=(x,y)=>{const r=document.querySelector("#nodes [data-id=target]").getBoundingClientRect();return x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom?[wrap()]:originalElementsFromPoint(x,y)}})()',
    'hold [data-node=source-a][data-side=out]','moveto [data-id=target] .n-in','drop',
    'eval check(order()==="source-a","container-only hit uses card geometry")',
    'eval document.elementsFromPoint=originalElementsFromPoint',
    'eval (()=>{const r=document.querySelector("#nodes [data-id=target]").getBoundingClientRect();const modal=document.createElement("div");modal.style.cssText="position:fixed;inset:0;z-index:99999";document.body.append(modal);try{check(!connectionDropNode({clientX:r.left+r.width/2,clientY:r.top+r.height/2}),"modal blocks drop")}finally{modal.remove()}})()',
    'hold [data-node=source-b][data-side=out]','moveto #titles [data-id=target]','drop',
    'eval selectIds(["target"])',
    'tap .sc-reference:nth-child(2) .sc-order-prev',
    'eval check(order()==="source-b,source-a","order save")',
    'eval undoGraph()',
    'eval check(order()==="source-a,source-b","order undo")',
    'eval clearEdges()',
    'hold [data-node=source-a][data-side=out]','moveto [data-id=target] .n-in','drop',
    'hold [data-node=source-b][data-side=out]','moveto [data-id=target] .n-in','drop',
    'eval check(order()==="source-a,source-b","second source via body")',
    'eval clearEdges()',
    'eval selectIds(["source-b","source-a"])',
    'hold #mplus','moveto [data-id=target] .n-in','eval mlink.moved=false','drop',
    'eval check(order()==="source-a,source-b","multi append spatial order")',
    'hold #mplus','moveto #titles [data-id=target]','drop',
    'eval check(order()==="source-a,source-b","multi duplicates")',
    'eval clearEdges()',
    'eval selectIds(["source-b","source-a"])',
    'hold [data-node=source-a][data-side=out]','moveto [data-id=target] .n-in','drop',
    'eval check(order()==="source-a,source-b","selected source port batch")',
    'eval selectIds(["target"])',
    'tap .sc-reference:nth-child(2) .sc-order-prev',
    'eval check(order()==="source-b,source-a","final order")',
    'eval location.reload()','wait 1800',
    'eval '+setup,
    'eval check(order()==="source-b,source-a","refresh order")',
    ...[.25,1].flatMap(k=>[
      'eval clearEdges()',
      'eval cam.k='+k+';cam.x=100;cam.y=120;applyCam();drawWires()',
      'hold [data-node=source-a][data-side=out]','moveto [data-id=target] .n-in','drop',
      'hold [data-node=source-b][data-side=out]','moveto #titles [data-id=target]','drop',
      'eval check(order()==="source-a,source-b","scaled body and title drop")',
    ]),
    'eval '+setup,
    'eval selectIds(["target"])',
    'tap .sc-reference:nth-child(2) .sc-order-prev',
    'eval doOps([{op:"updateNode",id:"target",patch:{params:{smartCut:false}}}])',
    'eval selectIds(["target"])',
    'eval check(document.querySelectorAll(".sc-reference").length===2,"plain clip material panel")',
    'wait 700',
  ]
  const browser=spawn(process.execPath,['scripts/shoot.ts',base+'/canvas?film='+film.id,join(dir,'connections.png'),'--cookie','pop_sid='+sid,'--wait','1600',...steps.flatMap(s=>['--step',s]),'--eval','JSON.stringify({ok:order()==="source-b,source-a"})'],{env:{...process.env,SHOOT_PORT:String(47000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
  let output='';browser.stdout.on('data',d=>output+=d);browser.stderr.on('data',d=>output+=d)
  const [code]=await once(browser,'exit');writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output);assert.ok(!/✗|Error:/.test(output),output)
  assert.deepEqual(nodeInputs('target').map(u=>u.node.id),['source-b','source-a'])
  await runNode('target')
  const path=join(dir,String(nodes.get('target')!.data.output))
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_format','-of','json',path],{encoding:'utf8'}))
  assert.ok(Math.abs(Number(probe.format.duration)-2)<.15,'two 1-second clips must stay 2 seconds')
  const pixel=(at:string)=>execFileSync('ffmpeg',['-v','error','-ss',at,'-i',path,'-frames:v','1','-vf','scale=1:1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'])
  const first=pixel('0.5'),second=pixel('1.5')
  assert.ok(first[2]>first[0]+100&&second[0]>second[2]+100,'actual output must be blue then red')
  console.log('PASS browser: release coordinates, wire overlay, container fallback, modal blocking, 25/70/100 percent zoom, consecutive sources, title drop, multi drop, duplicates, selected-port batch, order, undo, reload; actual output blue then red, 2 seconds',dir)
}finally{server.kill();writeFileSync(join(dir,'server.log'),log)}
