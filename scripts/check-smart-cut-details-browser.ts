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

  const settings=`(async()=>{
    const check=(ok,m)=>{if(!ok)throw Error(m)},wait=ms=>new Promise(r=>setTimeout(r,ms));
    const root=document.querySelector('#sc-workbench');
    check(!!root.querySelector('.sc-clip-inspector'),'right click did not open clip settings');
    check(root.querySelector('.sc-inspector-header').textContent.includes('视频'),'video title mismatch');
    check(root.querySelectorAll('.sc-clip-field').length===3,'clip fields mismatch');
    check(Math.abs(root.querySelector('.sc-clip-field').getBoundingClientRect().height-44)<1,'clip field height mismatch');
    root.querySelector('.sc-context')?.remove();
    for(let i=0;i<30;i++)root.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
    root.querySelector('[data-action=split]').click();root.querySelector('[data-clip]').click();
    const change=(key,value)=>{const el=root.querySelector('[data-field='+key+']');el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}))};
    change('duration',.5);
    check(Math.abs(Number(root.querySelector('[data-field=speed]').value)-2)<.01,'duration trimmed content instead of retiming');
    const clips=()=>[...root.querySelectorAll('[data-clip]')];
    check(Math.abs(parseFloat(clips()[1].style.left)-50)<1,'duration did not ripple following clip');
    await wait(800);const saved=nodeById('smart-test').data.clipTimelineData.clips;
    check(saved.length===2&&Math.abs(saved[0].duration*saved[0].speed-1)<.01&&Math.abs(saved[1].startTime-.5)<.01&&Math.abs(saved[1].sourceOffset-1)<.01,'retiming did not preserve and save source ranges');
    change('speed',1);
    check(Math.abs(Number(root.querySelector('[data-field=duration]').value)-1)<.01&&Math.abs(parseFloat(clips()[1].style.left)-100)<1,'speed did not ripple following clip');
    // 倍速上限 10：1 秒压到 0.1 秒正好 10 倍、照收，所以拿 0.05 秒（20 倍）验拒收
    change('duration',.05);
    check(Number(root.querySelector('[data-field=speed]').value)===1,'out-of-range retiming was accepted');
    for(let i=0;i<3;i++)root.querySelector('[data-action=undo]').click();
    check(clips().length===1&&Math.abs(parseFloat(clips()[0].style.width)-200)<1,'undo did not restore original source');
    root.querySelector('[data-action=close]').click();await wait(500);
    return JSON.stringify({clipSettings:true,retime:true,ripple:true,undo:true});
  })().catch(e=>JSON.stringify({error:e.message}))`;
  const setup=`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<100&&!nodeById('smart-test');i++)await wait(100);
    await openSmartCut('smart-test');await wait(500);
    // 播放头回到 0 再新建（时间线会记住上次的播放头）：新字幕默认 2 秒，后面的拖动步骤先把它裁到 1 秒
    const root=document.querySelector('#sc-workbench');for(let i=0;i<120;i++)root.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
    // 「添加字幕」一下就建一条，不用再点「新建字幕」
    document.querySelector('[data-action=subtitle]').click();
    return JSON.stringify({ready:document.querySelectorAll('.sc-timeline-cue').length===1});
  })().catch(e=>JSON.stringify({error:e.message}))`
  const fonts=`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));const check=(ok,m)=>{if(!ok)throw Error(m)};
    document.querySelector('[data-style-tab=text]')?.click();document.querySelector('[data-action=font]').click();
    check(document.querySelectorAll('[data-font]').length<=24,'font list not virtualized');
    document.querySelector('.sc-font-category').click();document.querySelector('[data-font-category=google]').click();
    check(Number(document.querySelector('[data-font]').getAttribute('aria-setsize'))>1000,'full category missing');
    const search=document.querySelector('.sc-font-menu input');search.value='no_such_font';search.dispatchEvent(new Event('input'));
    check(document.querySelector('.sc-font-list').textContent.includes('没有找到'),'font search no-result state missing');
    document.querySelector('.sc-font-category').click();document.querySelector('[data-font-category=all]').click();
    search.value='Lobster';search.dispatchEvent(new Event('input'));
    const Native=FontFace;window.FontFace=class extends Native{load(){return Promise.reject(Error('network failure'))}};
    document.querySelector('[data-font="Lobster"]').click();await wait(100);window.FontFace=Native;
    check(document.querySelector('.sc-font-menu [role=status]').textContent.includes('失败'),'font load failure hidden');
    document.querySelector('[data-font="Lobster"]').click();for(let i=0;i<100&&document.querySelector('.sc-font-menu');i++)await wait(100);
    check(!document.querySelector('.sc-font-menu'),'font retry did not finish');
    check(document.querySelector('[data-action=font]').textContent.includes('Lobster'),'font not applied');
    document.querySelector('[data-action=close]').click();await wait(700);
    return JSON.stringify({font:true,virtual:true,retry:true});
  })().catch(e=>JSON.stringify({error:e.message}))`
  const narrow=String.raw`(async()=>{const check=(x,m)=>{if(!x)throw Error(m)};await openSmartCut('smart-test');await new Promise(r=>setTimeout(r,500));document.querySelector('[data-action=subtitle]').click();document.querySelector('[data-style-tab=text]').click();document.querySelector('[data-action=font]').click();const r=document.querySelector('.sc-font-menu').getBoundingClientRect();check(r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,'font popup outside viewport');document.querySelector('[data-action=export]').click();document.querySelector('[data-location=canvas]').click();const p=document.querySelector('.sc-export-panel').getBoundingClientRect();check(p.left>=0&&p.right<=innerWidth&&p.bottom<=innerHeight,'export outside viewport');document.querySelector('[data-export-field=format]').click();check(!!document.querySelector('.sc-export-options'),'format submenu missing');return JSON.stringify({narrow:true})})().catch(e=>JSON.stringify({error:e.message}))`
  const bridge=`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));const check=(ok,m)=>{if(!ok)throw Error(m)};
    selN=new Set(['smart-test']);markSel();syncGbar();
    await doOps([{op:'updateNode',id:'smart-test',patch:{params:{cutMode:'talkingHeadVideo',prompt:'删除长停顿，保留完整意思'}}}]);redrawGbar(true);
    await agtToggle();const input=document.querySelector('#agtIn');if(input)input.textContent='尚未发送的草稿';
    agtSkChips=[{id:'draft-skill',name:'草稿技能'}];agtRefIds=['draft-ref'];agtFilePaths=['draft-file'];agtPasteIds=[];
    const originalEnsure=agtEnsure,originalGo=agtGo;let delivery;
    agtEnsure=async()=>{agtS={id:'test-session',title:'test'};return agtS};agtGo=async(body)=>{delivery=body;agtRun=new AbortController()};
    await runSmartCutUI('smart-test');
    check(delivery?.text.includes('analyze_media')&&delivery.text.includes('smart-test'),'mode did not deliver workflow');
    check(delivery.skillIds.length===0&&delivery.fileRefs.length===0,'draft attachments leaked into task');
    check(agtRefIds[0]==='draft-ref'&&agtSkChips[0].id==='draft-skill'&&agtFilePaths[0]==='draft-file','mode consumed draft');
    check(!input||input.textContent.endsWith('尚未发送的草稿'),'mode replaced typed draft: '+JSON.stringify({old:input?.textContent,current:document.querySelector('#agtIn')?.textContent}));
    const before=agtPendQ.length;await runSmartCutUI('smart-test');check(agtPendQ.length===before,'duplicate submission was queued');
    agtRun=null;agtGo=originalGo;agtEnsure=originalEnsure;scAgentJobs.clear();
    return JSON.stringify({delivery:true,draft:true,duplicate:true});
  })().catch(e=>JSON.stringify({error:e.message}))`
  const args=['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'details.png'),'--cookie','pop_sid='+sid,'--wait','2000','--step','eval document.querySelector("#welcome .btn")?.click()','--step',"eval openSmartCut('smart-test')",'--step','rtap [data-clip]','--step','shot '+join(dir,'clip-settings.png'),'--step','eval '+settings,'--step','eval '+setup,'--step','hold [data-cue-handle=right]','--step','moveto @-100,0','--step','drop','--step','hold .sc-timeline-cue .sc-cue-label','--step','moveto @60,0','--step','drop','--step','hold [data-cue-handle=right]','--step','moveto @-20,0','--step','drop','--step','shot '+join(dir,'cue-drag.png'),'--step','eval '+fonts,'--step','eval '+bridge,'--eval','JSON.stringify({finished:true})']
  const child=spawn('node',args,{env:{...process.env,SHOOT_PORT:process.env.SHOOT_PORT||'19446'},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
  const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(output.includes('"clipSettings":true'),output);assert.ok(output.includes('"font":true'),output);assert.ok(output.includes('"delivery":true'),output)
  const {parseOverlay}=await import('../src/web/smart-cut-overlay.js')
  const cue=parseOverlay((nodes.get('smart-test')!.data.clipTimelineData as {overlayHtmlInline:string}).overlayHtmlInline).cues.find(c=>c.role==='caption')!
  assert.ok(cue.start>.5&&cue.start<.8,JSON.stringify(cue));assert.ok(cue.duration<.9,JSON.stringify(cue));assert.equal(cue.style.text.fontFamily,'Lobster')
  const small=spawn('node',['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'narrow.png'),'--cookie','pop_sid='+sid,'--w','393','--h','852','--touch','--wait','2000','--step','eval '+narrow],{env:{...process.env,SHOOT_PORT:'19446'},stdio:['ignore','pipe','pipe']});let smallOut='';small.stdout.on('data',c=>smallOut+=c);small.stderr.on('data',c=>smallOut+=c);await new Promise(r=>small.on('exit',r));writeFileSync(join(dir,'narrow.log'),smallOut);assert.ok(smallOut.includes('"narrow":true'),smallOut)
  console.log('PASS actual subtitle drag/trim/save, virtual font categories/search/failure/retry, Agent delivery preserves drafts and rejects duplicates: '+dir)
}finally{writeFileSync(join(dir,'server.log'),log);server.kill()}
