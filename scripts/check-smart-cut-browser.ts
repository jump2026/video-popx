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
  const script='(async()=>{for(let i=0;i<100&&!nodeById("smart-test");i++)await new Promise(r=>setTimeout(r,200));if(!nodeById("smart-test"))throw Error("canvas did not load");selN=new Set(["smart-test"]);markSel();syncGbar();const bar=document.querySelector("#gbar");if(getComputedStyle(bar).display==="none")throw Error("bar hidden");if(!bar.innerText.includes("默认模式"))throw Error("mode missing");const prompt=bar.querySelector(".g-p");prompt.textContent="先展示产品，再展示使用场景";prompt.dispatchEvent(new Event("input",{bubbles:true}));await new Promise(r=>setTimeout(r,2300));return JSON.stringify({ok:true,width:bar.getBoundingClientRect().width,prompt:nodeById("smart-test").params.prompt});})()'
  let output=''
  const child=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'canvas.png'),'--cookie','pop_sid='+sid,'--wait','2500','--step','eval document.querySelector("#welcome .btn")?.click()','--step','wait 300','--step','eval '+script,'--step','eval (async()=>{cam.k=.71;cam.x=243;cam.y=164;renderCanvas();markSel();syncGbar();await smartCutMenu(document.querySelector(".sc-mode"),"modes","smart-test");})()','--step','wait 300','--step','shot '+join(dir,'modes.png'),'--step','key Escape','--step','eval smartCutMenu(document.querySelector(".sc-output"),"params","smart-test")','--step','wait 300','--step','shot '+join(dir,'params.png'),'--step','key Escape','--step','eval openSmartCut("smart-test")','--step','wait 1000','--step','shot '+join(dir,'editor.png'),'--step','tap 200,690','--step','tap 190,650','--step','eval document.querySelector("[data-action=split]").click()','--step','wait 500','--step','eval document.querySelector("[data-action=transition]").click()','--step','eval document.querySelector("[data-transition=fade]").click()','--step','shot '+join(dir,'transitions.png'),'--step','eval document.querySelector("[data-action=subtitle]").click()','--step','shot '+join(dir,'subtitles.png'),'--step','eval document.querySelector("[data-subtitle-tab=style]").click()','--step','eval document.querySelector("[data-action=presets]").click()','--step','eval document.querySelector("[data-preset=ancient-style]").click()','--step','eval document.querySelector("[data-action=presets-close]").click()','--step','shot '+join(dir,'subtitle-text.png'),'--step','eval document.querySelector("[data-style-tab=text]").click()','--step','eval document.querySelector("[data-action=font]").click()','--step','eval document.querySelector("[data-font=Roboto]").click()','--step','wait 1000','--step','eval document.querySelector("[data-action=export]").click()','--step','eval document.querySelector("[data-location=canvas]").click()','--step','shot '+join(dir,'export.png'),'--step','eval (()=>{document.querySelector("[data-export-field=format]").click();document.querySelector("[data-value=WEBM]").click()})()','--step','eval document.querySelector("[data-export-confirm]").click()','--step','eval (async()=>{for(let i=0;i<100;i++){const s=document.querySelector("[data-export-status]")?.textContent||"";if(s.includes("导出完成"))return true;if(s.includes("失败"))throw Error(s);await new Promise(r=>setTimeout(r,250))}throw Error("export did not complete")})()','--eval','JSON.stringify({ok:!!document.querySelector("#sc-workbench"),status:document.querySelector("[data-export-status]")?.textContent})'],{env:{...process.env,SHOOT_PORT:process.env.SHOOT_PORT||String(31000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
  child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
  const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output)
  assert.equal(nodes.get('smart-test')!.params.prompt,'先展示产品，再展示使用场景');assert.ok(nodes.get('smart-test')!.data.output,output);const saved=nodes.get('smart-test')!.data.clipTimelineData as {clips:{transitionIn?:{type:string;duration:number}}[];overlayHtmlInline:string};assert.equal(saved.clips.length,2);assert.equal(saved.clips.filter(c=>c.transitionIn?.type==='fade').length,1)
  assert.match(String(nodes.get('smart-test')!.data.output),/\.webm$/)
  const {parseOverlay}=await import('../src/web/smart-cut-overlay.js');const cue=parseOverlay(saved.overlayHtmlInline).cues[0]!
  assert.equal(cue.style.text.fontFamily,'Roboto');assert.equal(cue.style.text.color,'#C8A97E')
  const {listOutputs}=await import('../src/domain/bundle.ts')
  assert.ok((await listOutputs(film.id)).some(o=>o.path===nodes.get('smart-test')!.data.output),'WEBM must appear in canvas output list')
  const resume=`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const check=(ok,text)=>{if(!ok)throw Error(text)};
    for(let i=0;i<100&&!nodeById('smart-test');i++)await wait(200);
    check(nodeById('smart-test'),'canvas did not load');
    await openSmartCut('smart-test');await wait(500);
    let root=document.querySelector('#sc-workbench');
    check(root.querySelectorAll('[data-clip]').length===2,'saved clips did not reopen');
    const placeholder=()=>document.querySelector('[data-id=smart-test] .sc-preview-placeholder');
    check(placeholder()?.textContent.includes('视频预览已展开'),'expanded node placeholder missing');
    placeholder().querySelector('button').click();await wait(100);
    check(root.classList.contains('sc-collapsed'),'preview did not collapse');
    const collapsedGlyph=root.querySelector('[data-action=preview-layout] svg').innerHTML;
    check(!document.querySelector('#place.on'),'collapsing incorrectly entered follow mode');
    check(!placeholder(),'collapsed node retained expanded placeholder');
    check(root.getAttribute('aria-modal')==='false','canvas remained modal');
    const bounds=()=>document.querySelector('[data-id=smart-test] .n-in').getBoundingClientRect();
    check(Math.abs(root.querySelector('.sc-preview').getBoundingClientRect().x-bounds().x)<1,'preview did not attach to node');
    cam.x+=30;applyCam();await wait(100);
    check(Math.abs(root.querySelector('.sc-preview').getBoundingClientRect().x-bounds().x)<1,'preview did not follow canvas');
    root.querySelector('[data-action=preview-layout]').click();await wait(100);
    check(!root.classList.contains('sc-collapsed'),'preview did not expand');
    check(root.querySelector('[data-action=preview-layout] svg').innerHTML!==collapsedGlyph,'layout toggle kept wrong glyph');
    check(placeholder(),'expanded node placeholder did not return');
    check(root.querySelectorAll('[data-clip]').length===2,'layout switch lost clips');
    root.querySelector('[data-action=preview-layout]').click();await wait(100);
    root.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await wait(600);
    check(!document.querySelector('#sc-workbench')&&!placeholder(),'Escape left collapsed editor or placeholder');
    await openSmartCut('smart-test');await wait(300);root=document.querySelector('#sc-workbench');
    check(root.querySelectorAll('[data-clip]').length===2,'Escape lost saved clips');
    root.querySelector('[data-clip]').click();
    root.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true}));
    check(root.querySelectorAll('[data-clip]').length===1,'delete failed');
    root.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true}));
    check(root.querySelectorAll('[data-clip]').length===2,'undo failed');
    root.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,shiftKey:true,bubbles:true}));
    check(root.querySelectorAll('[data-clip]').length===1,'redo failed');
    root.querySelector('[data-action=export]').click();
    let menu=root.querySelector('.sc-export-menu');
    menu.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
    check(document.activeElement.dataset.location==='canvas','export menu keyboard navigation failed');
    root.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    check(!root.querySelector('.sc-export-menu'),'escape did not dismiss menu');
    root.querySelector('[data-clip]').click();
    root.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true}));
    check(root.querySelector('[data-action=export]').disabled,'empty export enabled');
    root.querySelector('[data-action=close]').click();await wait(1000);
    check(!document.querySelector('#sc-workbench'),'close failed');
    check(!placeholder(),'closed workbench left stale node placeholder');
    await openSmartCut('smart-test');await wait(500);
    check(!document.querySelector('[data-clip]'),'empty saved timeline was repopulated');
    check(document.querySelector('[data-action=export]').disabled,'reopened empty timeline export enabled');
    return JSON.stringify({reopen:true,undo:true,redo:true,empty:true,keyboard:true});
  })()`
  const again=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'reopen-empty.png'),'--cookie','pop_sid='+sid,'--wait','2000','--step','eval document.querySelector("#welcome .btn")?.click()','--eval',resume],{env:{...process.env,SHOOT_PORT:process.env.SHOOT_PORT2||String(41000+Math.floor(Math.random()*10000))},stdio:['ignore','pipe','pipe']})
  let resumeOutput='';again.stdout.on('data',c=>resumeOutput+=c);again.stderr.on('data',c=>resumeOutput+=c)
  const resumeCode=await new Promise(r=>again.on('exit',r));writeFileSync(join(dir,'resume.log'),resumeOutput)
  assert.equal(resumeCode,0,resumeOutput);assert.ok(resumeOutput.includes('"empty":true'),resumeOutput)
  const revision=Number(nodes.get('smart-test')!.data.smartCutRevision);assert.throws(()=>applyOps(film.id,[{op:'updateNode',id:'smart-test',patch:{data:{smartCutExpectedRevision:revision-1,smartCutRevision:revision}}}]));
  console.log('PASS smart-cut composer, split, transition, subtitle, WEBM canvas export, reopen, undo/redo, empty persistence, keyboard and revision protection: '+dir)
} finally {writeFileSync(join(dir,'server.log'),log);server.kill()}
