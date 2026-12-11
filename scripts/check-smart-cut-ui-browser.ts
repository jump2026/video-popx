/*
 * 剪辑台的逐条验收。
 * 一次性临时库、两段 3 秒测试片（红、蓝，带正弦音），真浏览器里点：
 *   工具栏文案 / 片段标签与浮动时长 / ▲▼ / 转场库尺寸、先选后一段再点卡、接点块、±0.1、接点处交叉淡化 /
 *   添加文字、文本轨头、四段页签默认值、预设画廊搜索与套用、预览选中框手柄（拉宽、挪动、片段缩放）/
 *   字幕列表、悬停两颗、样式页高亮、关闭字幕 / 逐轨隐藏与静音 / 全屏底栏 / 导出烧字 / 重开还原。
 * 不调任何付费接口（LLM_API_KEY 删掉、导出走本地 ffmpeg）。
 */
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-smart-cut-ui-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(20000+Math.floor(Math.random()*10000));delete process.env.LLM_API_KEY
const {users,sessions,films,nodes}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
const {parseOverlay}=await import('../src/web/smart-cut-overlay.js')
users.upsert({sub:'ui-test',username:'ui-test',name:'界面验收',picture:''},'ui-test')
const sid=sessions.create('ui-test'),film=films.create({title:'剪辑台界面验收',ownerSub:'ui-test'})
for(const [name,color,hz] of [['red','red',440],['blue','blue',660]] as const)
  execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c='+color+':s=1280x720:r=30','-f','lavfi','-i','sine=frequency='+hz,'-t','3','-c:v','libx264','-c:a','aac','-shortest','-threads','1',join(dir,name+'.mp4')])
applyOps(film.id,[
  {op:'addNode',node:{id:'smart-test',type:'video-clip',name:'智能剪辑',params:{smartCut:true},x:500,y:120}},
  {op:'addNode',node:{id:'red',type:'upload',name:'红色测试片',params:{path:'red.mp4'},x:1100,y:40}},
  {op:'addNode',node:{id:'blue',type:'upload',name:'蓝色测试片',params:{path:'blue.mp4'},x:1100,y:260}},
  {op:'addEdge',edge:{sourceId:'red',targetId:'smart-test',sourceHandle:'out',targetHandle:'in'}},
  {op:'addEdge',edge:{sourceId:'blue',targetId:'smart-test',sourceHandle:'out',targetHandle:'in'}},
])
const canvas=nodes.get('smart-test')!.canvasId,base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
// 每段 eval 共用的开头
const head=`const check=(ok,m)=>{if(!ok)throw Error(m)},wait=ms=>new Promise(r=>setTimeout(r,ms)),root=document.querySelector('#sc-workbench');
  const size=el=>{const r=el.getBoundingClientRect();return Math.round(r.width)+'x'+Math.round(r.height)};
  const key=(k,n)=>{for(let i=0;i<n;i++)root.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true}))};
  const saved=()=>nodeById('smart-test').data.clipTimelineData;
  const {parseOverlay}=await import('/director/smart-cut-overlay.js');const cues=()=>parseOverlay(saved().overlayHtmlInline||'').cues;
  const shadow=()=>root.querySelector('.sc-overlay-host').shadowRoot;`
const js=(name:string,body:string)=>'eval (async()=>{'+head+body+';return JSON.stringify({'+name+':true})})().catch(e=>JSON.stringify({error:"'+name+': "+e.message}))'
try {
  for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
  const basics=js('basics',`
    const t=a=>root.querySelector('.sc-toolbar [data-action='+a+']');
    check(t('text')?.title==='添加文字'&&t('subtitle')?.title==='添加字幕'&&t('transition')?.title==='添加转场','toolbar titles');
    check(!root.querySelector('[data-action=fit]'),'fit button still present');
    check(!root.querySelector('.sc-save').textContent.includes('已保存'),'已保存 label still shown');
    check(root.querySelector('.sc-tools-right input[type=range]').max==='100','zoom slider 0-100');
    const clips=[...root.querySelectorAll('[data-clip]')];check(clips.length===2,'two clips expected, got '+clips.length);
    const label=clips[0].querySelector('.sc-clip-name').textContent;check(/^红色测试片 00:00:03:00$/.test(label),'clip label: '+label);
    check(clips[0].querySelector('.sc-clip-duration').textContent==='3.00 s','floating duration: '+clips[0].querySelector('.sc-clip-duration').textContent);
    check(root.querySelector('[data-action=video-track-hide]')?.getAttribute('aria-label')==='隐藏视频轨'&&root.querySelector('[data-action=video-track-mute]')?.getAttribute('aria-label')==='静音视频原声','video track head');
    check(saved().clips.every(c=>c.speed===1&&c.width===1280&&c.height===720&&JSON.stringify(c.transform)==='[[1,0,0],[0,1,0]]'),'initial clips in new shape: '+JSON.stringify(saved().clips));
    // 第二段是上一步用真指针（CDP mousePressed/Released）点开的，不是 el.click()：
    // el.click() 绕过了 pointerdown 里对 root 的 setPointerCapture，单击不出右栏的 bug 一直没被它测出来
    check(root.querySelector('.sc-clip-inspector .sc-inspector-header')?.textContent.includes('视频'),'real pointer click on a clip did not open the 视频 panel');
    check(clips[1].getAttribute('aria-selected')==='true','real pointer click did not select the clip');
    check(root.querySelector('[data-field=duration]').value==='3.0','duration one decimal: '+root.querySelector('[data-field=duration]').value);
    const steps=[...root.querySelectorAll('.sc-step')];check(steps.length===6&&steps.every(s=>size(s)==='20x16'),'steppers 20x16: '+steps.map(size).join('|'));
    root.querySelector('[data-step-field=speed][data-step="1"]').click();await wait(50);
    check(root.querySelector('[data-field=speed]').value==='1.01','speed step up 0.01: '+root.querySelector('[data-field=speed]').value);
    root.querySelector('[data-step-field=decibel][data-step="-1"]').click();await wait(50);
    check(root.querySelector('[data-field=decibel]').value==='-0.5','decibel step down 0.5 dB: '+root.querySelector('[data-field=decibel]').value);
    root.querySelector('[data-action=undo]').click();root.querySelector('[data-action=undo]').click();await wait(50);
    root.querySelectorAll('[data-clip]')[0].click();
    t('transition').click();await wait(100);
    // 布局 A：转场库常驻左栏「素材库」，「添加转场」切到「转场」页签；左栏宽度跟右栏一样（300）
    const lib=root.querySelector('.sc-transition-library'),pane=root.querySelector('.sc-library');check(lib&&root.querySelector('[data-library-tab=transition]').getAttribute('aria-selected')==='true','添加转场 did not switch 素材库 to 转场');
    check(size(pane).startsWith('300x')&&size(pane).split('x')[0]===size(root.querySelector('.sc-inspector')).split('x')[0],'素材库 width = right panel 300: '+size(pane)+' / '+size(root.querySelector('.sc-inspector')));
    const cards=[...lib.querySelectorAll('[data-transition]')];check(cards.length===3&&cards.every(c=>size(c)==='108x130'),'cards 108x130: '+cards.map(size).join('|'));
    check(t('transition').getAttribute('aria-pressed')==='true','transition toolbar not pressed');
    // 第一段没有前一段：卡加在它后面那个接点；加上以后片段选中清空、接点块按下、播放头跳到接点（）
    lib.querySelector('[data-transition=fade]').click();await wait(100);
    const j0=root.querySelector('.sc-junction');check(j0&&j0.getAttribute('aria-pressed')==='true','card with the first clip selected did not add (and select) the first junction');
    check(!root.querySelector('[data-clip][aria-selected=true]'),'clip selection not cleared after adding a transition');
    check(root.querySelector('.sc-current').textContent==='00:03','playhead did not jump to the junction: '+root.querySelector('.sc-current').textContent);
    root.querySelectorAll('[data-clip]')[1].click();t('transition').click();await wait(100);
    check(root.querySelector('.sc-transition-library'),'library did not reopen');
    root.querySelector('.sc-transition-library [data-transition=fade]').click();await wait(900);
    const right=saved().clips.find(c=>c.startTime>1);check(right?.transitionIn?.type==='fade'&&right.transitionIn.duration===2,'transitionIn saved: '+JSON.stringify(right?.transitionIn));
    check(!('transitions' in saved())&&!('subtitles' in saved())&&saved().clips.every(c=>!('playbackRate' in c)&&!('muted' in c)),'legacy fields written');
    const j=root.querySelector('.sc-junction');check(j&&j.getAttribute('aria-label')==='淡入淡出 2s'&&j.getAttribute('aria-pressed')==='true','junction: '+j?.getAttribute('aria-label')+' '+j?.getAttribute('aria-pressed'));
    check(size(j)==='200x60','junction 200x60: '+size(j));
    check(root.querySelector('.sc-transition-library [data-transition=fade]').getAttribute('aria-pressed')==='true','card pressed');
    root.querySelector('[data-action=transition-plus]').click();await wait(50);
    check(root.querySelector('[data-field=transition-duration]').value==='2.1','plus 0.1: '+root.querySelector('[data-field=transition-duration]').value);
    root.querySelector('[data-action=transition-minus]').click();await wait(50);
    check(root.querySelector('[data-field=transition-duration]').value==='2.0','minus 0.1');
    check(root.querySelector('[data-action=transition-plus]').title==='时长 +0.1s'&&root.querySelector('[data-action=transition-minus]').title==='时长 -0.1s','± titles');
    check(size(root.querySelector('[data-action=remove-transition]'))==='50x32','remove 50x32: '+size(root.querySelector('[data-action=remove-transition]')));
    await wait(600);
    const layers=[...root.querySelectorAll('.sc-video-layer:not([hidden])')];
    check(layers.length===2&&layers.some(v=>Math.abs(Number(v.style.opacity)-.5)<.05),'crossfade at cut: '+layers.map(v=>v.style.opacity).join(','));
    root.querySelector('[data-action=close-inspector]').click();key('ArrowLeft',200);key('ArrowRight',15);await wait(200)`)
  const text=js('text',`
    root.querySelector('.sc-toolbar [data-action=text]').click();await wait(200);
    const block=root.querySelector('.sc-timeline-cue.sc-cue-text');check(block,'text cue on timeline');
    check(Math.abs(parseFloat(block.style.width)-300)<1&&Math.abs(parseFloat(block.style.left)-50)<5,'text cue 3s at playhead: '+block.style.left+' '+block.style.width);
    const headRow=root.querySelector('[data-overlay-track="text:0"] .sc-track-label');
    check(headRow.querySelector('[aria-label=文本轨]')&&headRow.querySelector('[data-action=text-track-hide]')?.getAttribute('aria-label')==='隐藏文本轨','text track head');
    check(size(headRow.querySelector('[data-grip]'))==='16x24'&&headRow.querySelector('[data-grip]').getAttribute('aria-label')==='拖动排序文本轨道','grip 16x24: '+size(headRow.querySelector('[data-grip]')));
    check(root.querySelector('.sc-inspector-header').textContent.includes('文本样式'),'text inspector title');
    check([...root.querySelectorAll('[data-style-tab]')].map(b=>b.textContent).join()==='布局,文字,背景,动画','style tabs');
    const num=p=>root.querySelector('[data-cue-field="'+p+'"][type=number]').value;
    check([num('layout.xPct'),num('layout.yPct'),num('layout.maxWidthPct'),num('layout.scalePct')].join()==='50,88,86,100','layout defaults: '+[num('layout.xPct'),num('layout.yPct'),num('layout.maxWidthPct'),num('layout.scalePct')]);
    const row=root.querySelector('.sc-scrub');check(size(row)==='264x36','scrub row 264x36: '+size(row));
    const tabsTop=root.querySelector('.sc-style-tabs').getBoundingClientRect().top,foot=root.querySelector('.sc-style-foot');check(foot&&foot.getBoundingClientRect().bottom<=root.querySelector('.sc-inspector').getBoundingClientRect().bottom+1,'apply-all not pinned at bottom');
    const el=shadow().querySelector('.hf-cue');check(el?.textContent.trim()==='输入文本'&&el.style.opacity==='1','overlay shows default text: '+el?.textContent+' '+el?.style.opacity);
    const sel=root.querySelector('.sc-selection:not([hidden])');check(sel,'selection box missing');
    const corners=[...sel.querySelectorAll('.sc-sel-corner')],edges=[...sel.querySelectorAll('.sc-sel-edge')];
    check(corners.length===4&&corners.every(c=>size(c)==='12x12')&&edges.length===2&&edges.every(c=>size(c)==='6x20'),'handles: '+corners.map(size)+' / '+edges.map(size));
    check(edges[0].getAttribute('aria-label')==='调整文本宽度','edge label');
    const ta=root.querySelector('[data-cue-text]');ta.value='HELLO';ta.dispatchEvent(new Event('input',{bubbles:true}));ta.dispatchEvent(new Event('change',{bubbles:true}));
    check(shadow().querySelector('.hf-cue').textContent.trim()==='HELLO'&&root.querySelector('.sc-cue-text .sc-cue-label').textContent==='HELLO','text edit not live');
    // 滑条行：点在行上 30% 的位置，X 就变成 30
    const bar=root.querySelector('[data-scrub="layout.xPct"]'),br=bar.getBoundingClientRect(),at=br.left+br.width*.3;
    bar.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:at,clientY:br.top+10,button:0,pointerId:1}));root.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:at,clientY:br.top+10,pointerId:1}));
    check(num('layout.xPct')==='30','scrub click did not set X: '+num('layout.xPct'));
    check(Math.abs(parseFloat(bar.querySelector('.sc-scrub-fill').style.width)-30)<.5,'scrub fill not 30%');
    root.querySelector('[data-style-tab=text]').click();await wait(50);
    check(root.querySelector('[data-style-tab=text]').getAttribute('aria-selected')==='true','tab not selected');
    const sc=root.querySelector('.sc-style-scroll');check(Math.abs(sc.scrollTop-sc.querySelector('[data-section=text]').offsetTop)<2||sc.scrollTop+sc.clientHeight>=sc.scrollHeight-2,'tab did not scroll to section');
    check(num('text.fontSizePx')==='56'&&root.querySelector('[data-cue-field="text.fontWeight"]').value==='600'&&num('text.lineHeight')==='140','text defaults: '+[num('text.fontSizePx'),num('text.lineHeight')]);
    check(root.querySelector('[data-cue-field="text.fontWeight"]').options.length===9&&root.querySelector('[data-cue-field="text.fontWeight"]').options[0].textContent==='Thin','weights Thin..Black');
    check(root.querySelector('[data-cue-field="background.color"].sc-hex').value==='#000000','background default colour');
    check([...root.querySelectorAll('[data-section=background] .sc-row-label')].map(e=>e.textContent).join()==='背景颜色,背景不透明度,圆角大小,背景模糊','background labels');
    const op=root.querySelector('[data-cue-field="background.opacityPct"][type=number]');op.value='60';op.dispatchEvent(new Event('change',{bubbles:true}));
    const anim=root.querySelector('[data-cue-field="animation.type"]');check(anim.options.length===10&&[...anim.options].map(o=>o.textContent).join()==='无动画,淡入,弹起,虚化浮现,放大进入,向左滑入,向右滑入,擦除显现,脉冲,波浪','10 animations');
    anim.value='fade';anim.dispatchEvent(new Event('change',{bubbles:true}));
    root.querySelector('[data-section-toggle=layout]').click();check(!root.querySelector('[data-section=layout] .sc-section-body'),'section did not collapse');root.querySelector('[data-section-toggle=layout]').click();
    // 布局 A：预设行把左栏切到「文字」页签的预设画廊（原来是整块右栏换成「预设样式」）
    root.querySelector('[data-action=presets]').click();await wait(50);
    check(root.querySelector('[data-library-tab=text]').getAttribute('aria-selected')==='true'&&document.activeElement===root.querySelector('.sc-library [data-preset-search]'),'preset row did not open the text preset gallery in 素材库');
    const gallery=root.querySelector('.sc-library .sc-preset-gallery');check(gallery,'preset gallery');
    check([...gallery.querySelectorAll('[data-preset-tab]')].map(b=>b.textContent).join()==='全部,花字','text preset tabs');
    check(gallery.querySelector('[data-preset-search]').placeholder==='搜索预设样式','preset search placeholder');
    const presetCards=[...gallery.querySelectorAll('[data-preset]')];check(presetCards.every(c=>size(c)==='128x125'),'preset cards 128x125: '+presetCards.map(size));
    const s=gallery.querySelector('[data-preset-search]');s.value='标语';s.dispatchEvent(new Event('input',{bubbles:true}));
    const shown=[...gallery.querySelectorAll('[data-preset]:not([hidden])')].map(c=>c.dataset.preset);check(shown.join()==='product-slogan','preset search: '+shown);
    gallery.querySelector('[data-preset=product-slogan]').click();await wait(50);
    check(root.querySelector('.sc-preset-current').textContent==='产品标语','preset row shows chosen preset');
    check(root.querySelector('[data-action=apply-all]').textContent==='应用到所有','apply-all');
    await wait(900);const c=cues().find(c=>c.role==='text');
    check(c&&c.text==='HELLO'&&c.style.layout.xPct===30&&c.presetId==='product-slogan'&&c.animation.type==='fade'&&c.style.background.enabled,'saved text cue: '+JSON.stringify(c))`)
  const moved=js('moved',`
    const c=cues().find(c=>c.role==='text');
    check(c.style.layout.maxWidthPct<80,'edge drag did not narrow: '+c.style.layout.maxWidthPct);
    check(c.style.layout.xPct>30.5&&c.style.layout.yPct<87,'body drag did not move: '+JSON.stringify(c.style.layout));
    root.querySelector('[data-action=close-inspector]').click();root.querySelectorAll('[data-clip]')[0].click();await wait(100);
    check(root.querySelector('.sc-selection:not([hidden]) .sc-sel-corner')?.getAttribute('aria-label')==='调整视频尺寸','clip selection handles')`)
  const scaled=js('scaled',`
    await wait(900);const [[a,,tx],[,e,ty]]=saved().clips[0].transform,[tx0,ty0]=window.__nudged;
    check(a<.95&&a>.05&&Math.abs(a-e)<1e-9,'corner drag did not scale: '+JSON.stringify(saved().clips[0].transform));
    check(Math.abs(tx-tx0)<1&&Math.abs(ty-ty0)<1,'top-left anchor moved: '+[tx0,ty0,tx,ty]);
    const v=[...root.querySelectorAll('.sc-video-layer:not([hidden])')][0],stage=root.querySelector('.sc-preview-stage').getBoundingClientRect();
    check(Math.abs(v.getBoundingClientRect().width/stage.width-a)<.02,'preview layer not scaled')`)
  const nudged=js('nudged',`
    await wait(900);const [[a,,tx],[,e,ty]]=saved().clips[0].transform;
    check(a===1&&e===1&&tx<-20&&ty<-20,'body drag did not move the clip: '+JSON.stringify(saved().clips[0].transform));window.__nudged=[tx,ty]`)
  const subtitles=js('subtitles',`
    // 「添加字幕」一下就在播放头处建一条，右栏直接是这条的样式页
    root.querySelector('.sc-toolbar [data-action=subtitle]').click();await wait(100);
    check([...root.querySelectorAll('[data-subtitle-tab]')].map(b=>b.textContent).join()==='字幕,样式','subtitle tabs');
    check(root.querySelector('[data-subtitle-tab=style]').getAttribute('aria-selected')==='true'&&cues().filter(c=>c.role==='caption').length+root.querySelectorAll('.sc-cue-caption').length>=1,'添加字幕 did not create a caption and open its style page');
    root.querySelector('[data-subtitle-tab=list]').click();
    check(size(root.querySelector('[data-action=add-subtitle]'))==='266x32','add subtitle 266x32: '+size(root.querySelector('[data-action=add-subtitle]')));
    const row=root.querySelector('.sc-cue-row');check(row.querySelector('.sc-cue-index').textContent==='1','row index');
    check(/^00:00 - 00:02$/.test(row.querySelector('.sc-cue-time').textContent),'row time: '+row.querySelector('.sc-cue-time').textContent);
    check(getComputedStyle(row.querySelector('.sc-cue-head')).color==='rgb(34, 195, 230)','head colour cyan: '+getComputedStyle(row.querySelector('.sc-cue-head')).color);
    check(row.querySelector('[data-cue-after]').getAttribute('aria-label')==='在后面新增字幕'&&row.querySelector('[data-remove-cue]').getAttribute('aria-label')==='删除字幕','row hover buttons');
    const rt=row.querySelector('textarea[data-cue-text]');rt.value='第一句';rt.dispatchEvent(new Event('input',{bubbles:true}));rt.dispatchEvent(new Event('change',{bubbles:true}));
    check(root.querySelector('.sc-cue-caption .sc-cue-label').textContent==='第一句','list row edit not live');
    row.querySelector('[data-cue-after]').click();await wait(100);
    check(root.querySelector('[data-subtitle-tab=style]').getAttribute('aria-selected')==='true','在后面新增 did not jump to the new caption style page');
    const blocks=[...root.querySelectorAll('.sc-timeline-cue.sc-cue-caption')];check(blocks.length===2,'two captions: '+blocks.length);
    check([...blocks[0].querySelectorAll('.sc-cue-handle')].every(h=>size(h)==='8x22'),'caption handles 8x22');
    const trackHead=root.querySelector('[data-overlay-track^="caption:"] .sc-track-label');
    check(trackHead.querySelector('[aria-label=字幕轨道]').disabled,'caption track button disabled');
    const sw=trackHead.querySelector('[data-action=captions-toggle]');check(sw.getAttribute('aria-label')==='关闭字幕'&&sw.getAttribute('aria-checked')==='true','caption switch');
    root.querySelector('[data-subtitle-tab=style]').click();
    check([...root.querySelectorAll('[data-style-tab]')].map(b=>b.textContent).join()==='布局,文字,背景,高亮','caption style tabs');
    check([...root.querySelectorAll('[data-section=highlight] .sc-row-label')].map(e=>e.textContent).join()==='逐词高亮,高亮文字,高亮背景','highlight rows');
    const hl=root.querySelector('[data-cue-field="highlight.enabled"]');check(hl.value==='false'&&[...hl.options].map(o=>o.textContent).join()==='开启,关闭','highlight select');
    hl.value='true';hl.dispatchEvent(new Event('change',{bubbles:true}));
    root.querySelector('[data-action=presets]').click();
    check([...root.querySelectorAll('[data-preset-tab]')].map(b=>b.textContent).join()==='全部,基础,影视风格,生活种草','caption preset tabs');
    root.querySelector('[data-action=captions-toggle]').click();await wait(900);
    check(parseOverlay(saved().overlayHtmlInline).subtitlesHidden===true,'subtitlesHidden not saved');
    check([...shadow().querySelectorAll('.hf-cue[data-role=caption]')].every(e=>e.style.opacity==='0'),'captions still visible');
    root.querySelector('[data-action=captions-toggle]').click();await wait(900);
    const caps=cues().filter(c=>c.role==='caption');check(caps.length===2&&caps.some(c=>c.highlight.enabled)&&caps.every(c=>c.style.text.fontSizePx===56),'saved captions: '+JSON.stringify(caps.map(c=>[c.start,c.duration,c.highlight.enabled,c.style.text.fontSizePx])));
    check(parseOverlay(saved().overlayHtmlInline).subtitlesHidden===false,'subtitles not shown again')`)
  const tracks=js('tracks',`
    root.querySelector('[data-action=close-inspector]').click();
    root.querySelector('[data-action=video-track-hide][data-z="0"]').click();await wait(900);
    check(JSON.stringify(saved().videoTrackHiddenPerTrack)==='[true]','hidden flag: '+JSON.stringify(saved().videoTrackHiddenPerTrack));
    check(!root.querySelector('.sc-video-layer:not([hidden])')&&root.querySelector('[data-action=video-track-hide]').getAttribute('aria-pressed')==='true','hidden track still drawn');
    root.querySelector('[data-action=video-track-hide][data-z="0"]').click();
    root.querySelector('[data-action=video-track-mute][data-z="0"]').click();await wait(900);
    check(JSON.stringify(saved().videoTrackHiddenPerTrack)==='[]'&&JSON.stringify(saved().videoAudioMutedPerTrack)==='[true]','track flags: '+JSON.stringify([saved().videoTrackHiddenPerTrack,saved().videoAudioMutedPerTrack]));
    root.querySelector('[data-action=text-track-hide]').click();await wait(900);
    check(cues().find(c=>c.role==='text').trackHidden===true&&shadow().querySelector('.hf-cue[data-role=text]').style.opacity==='0','text track hide');
    root.querySelector('[data-action=text-track-hide]').click();await wait(900);
    check(!cues().find(c=>c.role==='text').trackHidden,'text track shown again')`)
  const fullscreen=js('fullscreen',`
    await wait(300);check(document.fullscreenElement===root.querySelector('.sc-preview'),'not fullscreen');
    const bar=root.querySelector('.sc-fullscreen-bar');check(!bar.hidden,'bar hidden');
    check(size(bar.querySelector('[data-action=fs-play]'))==='32x32'&&size(bar.querySelector('[data-action=exit-fullscreen]'))==='32x32','bar buttons 32: '+size(bar.querySelector('[data-action=fs-play]')));
    const want=Math.min(600,bar.clientWidth-24-220);check(size(bar.querySelector('.sc-fs-progress'))===want+'x20','progress '+want+'x20 (600x20 at a wide screen): '+size(bar.querySelector('.sc-fs-progress')));
    check(getComputedStyle(bar.querySelector('.sc-fs-current')).color==='rgb(34, 195, 230)','current time cyan');
    check(bar.querySelector('[data-action=exit-fullscreen]').getAttribute('aria-label')==='退出全屏','exit label')`)
  const exported=js('exported',`
    if(document.fullscreenElement)await document.exitFullscreen();await wait(300);
    root.querySelector('[data-action=export]').click();root.querySelector('[data-location=canvas]').click();root.querySelector('[data-export-confirm]').click();
    for(let i=0;i<600;i++){const s=root.querySelector('[data-export-status]')?.textContent||'';if(s.includes('导出完成'))break;if(s.includes('失败'))throw Error(s);await wait(250)}
    check((root.querySelector('[data-export-status]')?.textContent||'').includes('导出完成'),'export did not finish')`)
  const reopen=js('reopen',`
    const before=saved();root.querySelector('[data-action=close]').click();await wait(600);
    await openSmartCut('smart-test');await wait(1500);const again=document.querySelector('#sc-workbench');
    check(again.querySelectorAll('.sc-cue-text').length===1&&again.querySelectorAll('.sc-cue-caption').length===2,'cues lost on reopen');
    check(again.querySelector('.sc-junction')?.getAttribute('aria-label')==='淡入淡出 2s','junction lost on reopen');
    const mm=s=>String(Math.floor(s/60)).padStart(2,'0')+':'+String(Math.floor(s%60)).padStart(2,'0');
    check(before.currentTime>0&&again.querySelector('.sc-current').textContent===mm(before.currentTime),'playhead not restored: '+before.currentTime+' '+again.querySelector('.sc-current').textContent);
    again.querySelector('[data-action=close]').click();await wait(600)`)
  const shots=(n:string)=>['--step','shot '+join(dir,n+'.png')]
  const args=['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'final.png'),'--cookie','pop_sid='+sid,'--w','1600','--h','1000','--wait','2000',
    '--step','eval document.querySelector("#welcome .btn")?.click()','--step',"eval openSmartCut('smart-test')",'--step','wait 2500',...shots('01-open'),
    '--step','tap js:document.querySelectorAll("#sc-workbench [data-clip]")[1]','--step',basics,...shots('02-transition'),'--step','eval (async()=>{const r=document.querySelector("#sc-workbench");r.querySelectorAll("[data-clip]")[1].click();r.querySelector(".sc-toolbar [data-action=transition]").click();await new Promise(x=>setTimeout(x,1500))})()',...shots('02b-transition-library'),'--step','eval document.querySelector("#sc-workbench [data-action=close-inspector]").click()',
    '--step',text,...shots('03-text-panel'),'--step','eval document.querySelector("#sc-workbench [data-action=presets]").click()','--step','wait 300',...shots('03b-preset-gallery'),
    '--step','hold .sc-sel-edge[data-edge=e]','--step','moveto @-60,0','--step','drop','--step','wait 300',
    '--step','hold .sc-selection','--step','moveto @40,-30','--step','drop','--step','wait 1200',...shots('04-text-moved'),
    '--step',moved,
    '--step','hold .sc-selection','--step','moveto @-60,-40','--step','drop','--step','wait 300','--step',nudged,
    '--step','hold .sc-sel-corner[data-corner=se]','--step','moveto @-200,-110','--step','drop','--step','wait 300',...shots('05-clip-scaled'),
    '--step',scaled,
    '--step',subtitles,...shots('06-subtitle'),
    '--step',tracks,
    '--step','tap [data-action=fullscreen]','--step','wait 800',...shots('07-fullscreen'),'--step',fullscreen,
    '--step',exported,'--step',reopen,
    '--eval','JSON.stringify({finished:true})']
  const child=spawn('node',args,{env:{...process.env,SHOOT_PORT:process.env.SHOOT_PORT||String(19500+Math.floor(Math.random()*400))},stdio:['ignore','pipe','pipe']});let output=''
  child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
  const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(!output.includes('"error"'),output)
  for(const k of ['basics','text','moved','nudged','scaled','subtitles','tracks','fullscreen','exported','reopen'])assert.ok(output.includes('"'+k+':true') || output.includes('"'+k+'":true'),'step '+k+' did not pass:\n'+output)
  // 导出：总长 6 秒（转场窗口以接点为中心，不吃总长），文字卡（浅底 #F5F5F5）烧进了画面
  const n=nodes.get('smart-test')!,file=join(dir,String(n.data.output))
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format=duration:stream=width,height','-of','json',file],{encoding:'utf8'}))
  assert.ok(Math.abs(Number(probe.format.duration)-6)<.15,'export duration '+probe.format.duration)
  const cue=parseOverlay((n.data.clipTimelineData as {overlayHtmlInline:string}).overlayHtmlInline).cues.find(c=>c.role==='text')!
  const w=probe.streams[0].width,h=probe.streams[0].height,x=Math.round(cue.style.layout.xPct/100*w),y=Math.round(cue.style.layout.yPct/100*h)
  const px=[...execFileSync('ffmpeg',['-v','error','-ss','2','-i',file,'-vf','crop=40:12:'+(x-20)+':'+(y-6)+',scale=1:1','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'])]
  assert.ok(px[1]!>60,'text card not burned at '+x+','+y+': '+px)
  console.log('PASS 剪辑台验收：工具栏/标签/▲▼、转场（先选后段、接点块 200×60、±0.1、居中交叉淡化）、文字（轨头、四段默认值、预设搜索套用、拉宽/挪动）、片段缩放、字幕（列表悬停、高亮、关闭字幕）、逐轨隐藏静音、全屏底栏、导出烧字 G='+px[1]+'、重开还原：'+dir)
}finally{writeFileSync(join(dir,'server.log'),log);server.kill()}
