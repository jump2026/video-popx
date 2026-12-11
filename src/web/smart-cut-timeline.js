import {config} from './smart-cut-config.js'
import {esc,icon} from './smart-cut-ui.js'
import {readOrderedSources,readWaveform,waveformPath,readMetadata} from './smart-cut-media.js'
import {reconcileSources} from './smart-cut-timeline-data.js'
import {stemTimeline} from './smart-cut-stems.js'
import {normalizeTimelineShape,transitionWindow,transitionSpan,leftNeighbour,rightNeighbour,clipBox,scaleAbout,dropBrokenTransitions,clipSpeed,TRANSITION_RANGE,CLIP_SCALE,SPEED_RANGE,GAIN_RANGE,MAX_TRACKS} from './smart-cut-shape.js'
import {parseOverlay,buildOverlay,mountOverlay,newCue,presetsFor,PRESET_TABS,applyPreset,applyStyleToAll,ANIMATIONS,RANGES,FONT_WEIGHTS,LIMITS,compositionSize,scaleCue,scaleFactor,cssColor,visibleAt} from './smart-cut-overlay.js'
// Only application-authored labels are passed here; media names and cue text stay verbatim.
const uiLabel=value=>window.popLabel?window.popLabel(value):value
const presetName=p=>window.__POPXTV_I18N__?.locale==='en'?p.names.en:p.names.mainland
const copy=value=>structuredClone(value)
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n))
const clock=value=>{const v=Math.max(0,value||0);return String(Math.floor(v/60)).padStart(2,'0')+':'+String(Math.floor(v%60)).padStart(2,'0')}
// 片段标签的时码：时:分:秒:帧（30 帧），帧位向下取整 —— 10.125 秒显示 :03
const frames=v=>{const f=Math.floor(Math.max(0,v||0)*30+1e-6),s=Math.floor(f/30);return [Math.floor(s/3600),Math.floor(s/60)%60,s%60,f%30].map(n=>String(n).padStart(2,'0')).join(':')}
const button=(action,label,glyph,extra='')=>'<button type="button" class="sc-btn" data-action="'+action+'" title="'+esc(uiLabel(label))+'" aria-label="'+esc(uiLabel(label))+'" '+extra+'>'+icon(glyph)+'</button>'
const TRANSITIONS=[['fade','淡入淡出'],['fadeblack','黑场过渡'],['fadewhite','白场过渡']]
// 左栏「素材库」的页签（布局 A），图标沿用工具条上同一颗
const LIBRARY_TABS=[['transition','转场'],['text','文字'],['subtitle','字幕']]
const transitionLabel=type=>uiLabel((TRANSITIONS.find(t=>t[0]===type)||[])[1]||'转场')
const fontCss=f=>'"SC '+f+'", "Noto Sans SC", sans-serif'
const flag=(list,i)=>list?.[i]===true
const round=(v,d)=>Math.round(v*10**d)/10**d
// 缩放条 0–100 线性对应每秒 2–500 像素，默认每秒 100 像素（条上 20）；±按钮、Ctrl/⌘ + = / −、Ctrl+滚轮每下 ×1.04
const SCALE=Object.freeze({min:2,max:500,unit:4.98,step:1.04})
const toSlider=s=>clamp(Math.round((s-SCALE.min)/SCALE.unit),0,100),fromSlider=v=>SCALE.min+SCALE.unit*v
// 主轨 = 最底下那条视频轨。它是磁吸的：裁剪、删除、粘贴以后后面的段补位或顺延，不留空隙
const onMain=c=>c?.type==='video'&&(c.zIndex||0)===0
// 音量线：线在音频条里的高度 p（0 底 – 1 顶）和增益的换算，dB = 20 + 40·log10(p)，p ≤ 0.01 就是 −60
const volumeLevel=db=>clamp(10**((db-20)/40),0,1)
const volumeDb=p=>p<=.01?-60:clamp(20+40*Math.log10(p),-60,20)
const SPEED=SPEED_RANGE,GAIN=GAIN_RANGE
let active=null
export async function openWorkbench(bridge) {
 if(active){active.focus();return}
 const before=document.activeElement,root=document.createElement('section');root.className='sc-workbench';root.id='sc-workbench';root.tabIndex=-1;root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');root.setAttribute('aria-label',((window.popT?window.popT("nodes:smartCut"):"智能剪辑")));document.body.append(root);active=root
 const lifecycle=new AbortController(),signal=lifecycle.signal
 // selected 是选中的片段；selectedJunction 是选中的接点块（存的是转场挂着的后一段的 id），两者互斥
 let closed=false,closing=false,playing=false,selected=null,selectedJunction=null,snap=false,raf=0,saveTimer=0,viewTimer=0,saveQueue=Promise.resolve(),saveError=null,editing=false,exporting=false,inspector='',history=[],future=[],lastTick=0,clipboards=null,dragging=false,liveEdit=false,overlayDirty=true
 // dragView：拖片段本体时画在时间线上的拖影 / 新轨插入线 / 吸附线；拖完清空（拖动期间 state 不动，松手才落）
 let previewExpanded=true,anchorFrame=0,dragView=null
 let subtitleTab='list',selectedCue=null,subtitleSearch='',styleTab='layout',presetTab='all',presetSearch='',spyHold=0
 const collapsedSections=new Set()
 // 布局 A（2026-10-04 用户选定）：左栏「素材库」常驻，页签 转场 / 文字 / 字幕。
 // 收起状态记在本机（读写都包 try/catch，存不了就当没记过）；没记过时窗口窄于 1200 默认收起。只记用户自己点出来的收起 / 展开
 const panelKey='popxtv.smartCut.panels'
 let libraryTab='transition',libraryHtml='',libraryCollapsed=(()=>{try{const v=JSON.parse(localStorage.getItem(panelKey)||'{}');if(typeof v?.left==='boolean')return v.left}catch{}return innerWidth<1200})()
 const saveLibraryState=()=>{try{localStorage.setItem(panelKey,JSON.stringify({left:libraryCollapsed}))}catch{}}
 const mediaPlayers=new Map(),videoPlayers=new Map(),colorLayers=new Map(),objectUrls=[]
 const fontLoads=new Map()
 const loadFont=family=>{
  if(!fontLoads.has(family))fontLoads.set(family,(async()=>{
   const bundled=['Source Han Sans CN','Noto Sans SC','Noto Serif SC','Roboto','Inter']
   if(bundled.includes(family)){const faces=await document.fonts.load('16px "SC '+family+'"');if(!faces.length)throw Error('字体未加载');return}
   const entry=config.fontCatalog.find(f=>f.family===family);if(!entry)throw Error('字体不可用')
   const face=await new FontFace('SC '+family,'url("/smart-fonts/'+entry.id+'")').load();document.fonts.add(face)
  })().catch(e=>{fontLoads.delete(family);throw e}));return fontLoads.get(family)
 }
 const hasSavedTimeline=bridge.node.data.clipTimelineData!=null
 const sources=[],missing=[]
 // 叠加层（字幕 / 文字）的画布：和导出同一套 1080 口径
 const composition=compositionSize(bridge.node.params.aspectRatio||'16:9'),W=composition.width,H=composition.height
 const normalize=v=>normalizeTimelineShape(v,{composition,fonts:config.subtitleFonts,kindOf:id=>bridge.sources.find(s=>s.nodeId===id)?.kind})
 let invalid=false,state
 try{state=normalize(copy(bridge.node.data.clipTimelineData??{clips:[]}))}catch(e){invalid=true;state=normalize({clips:[]});missing.push('已保存的时间线数据无效：'+(e.message||e)+'。请检查节点数据后重新打开')}
 let cues=[],subtitlesHidden=false
 if(state.overlayHtmlInline){try{const o=parseOverlay(state.overlayHtmlInline),k=o.width===W&&o.height===H?1:scaleFactor(o,composition);subtitlesHidden=o.subtitlesHidden;cues=o.cues.map(c=>k===1?c:scaleCue(c,k))}catch(e){invalid=true;missing.push('已保存的字幕数据无效：'+(e.message||e))}}
 let time=state.currentTime||0,scale=clamp(state.scale||100,SCALE.min,SCALE.max)
 // 看的状态（缩放、横向滚动）只看不改也存，关掉再开还原（存 scale / scrollX）
 const savedScrollX=state.scrollX||0,viewKey=(s,x)=>round(s,3)+':'+Math.round(x)
 let lastView=viewKey(scale,savedScrollX),viewRestored=false
 let loading=true,waveRunning=0,stemBusy=false,stemAvailable=null,stemPolling=false
 let stemJobs=[];const stemErrors=new Map()
 const waveQueue=[],clipIds=new Map()

 const total=()=>Math.max(.001,...state.clips.map(c=>c.startTime+c.duration))
 const current=()=>state.clips.find(c=>c.id===selected)
 const currentCue=()=>cues.find(c=>c.id===selectedCue)
 const junctionClip=()=>state.clips.find(c=>c.id===selectedJunction&&c.transitionIn)
 const sourceOf=c=>sources.find(s=>s.nodeId===c?.sourceNodeId)
 const blocked=()=>exporting||closing||loading||missing.length>0||stemBusy
 // 叠加层每次从卡片重建，越过总长的部分截掉（服务端也按总长校验）
 function serialize(){
  const T=total(),list=cues.filter(c=>c.start<T-.04).map(c=>({...c,duration:Math.floor(Math.min(c.duration,T-c.start)*1000)/1000})).filter(c=>c.duration>=.04)
  return {...copy(state),overlayHtmlInline:state.clips.length&&(list.length||subtitlesHidden)?buildOverlay(list,{width:W,height:H,duration:T,subtitlesHidden}):'',totalDuration:state.clips.length?round(T,3):0,currentTime:round(Math.min(time,T),3),scale:round(scale,3),scrollX:viewRestored?Math.round(scroll.scrollLeft):savedScrollX}
 }
 // 撤销栈连同当时的选中一起记：撤销回到动手前的选中，重做回到动手后的
 const snapshot=()=>({state:copy(state),cues:copy(cues),subtitlesHidden,sel:{selected,selectedCue,selectedJunction}})
 root.innerHTML=("<header class=\"sc-header\"><span class=\"sc-title\">" + (window.popH?window.popH("nodes:smartCut"):"智能剪辑") + ("</span><span class=\"sc-save\" role=\"status\">" + (window.popH?window.popH("workflow:readingAssets"):"正在读取素材…") + "</span><span class=\"sc-header-spacer\"></span><button class=\"sc-btn sc-invert\" data-action=\"export\" disabled>导出 "))+icon('chevron')+'</button>'+button('close','关闭','close')+'</header><div class="sc-preview-area"><aside class="sc-library" aria-label="素材库"><div class="sc-lib-head"><div class="sc-lib-tabs" role="tablist">'+LIBRARY_TABS.map(([key,sourceLabel])=>{const label=esc(uiLabel(sourceLabel));return '<button type="button" role="tab" data-library-tab="'+key+'" title="'+label+'" aria-label="'+label+'">'+icon(key)+'<span>'+label+'</span></button>'}).join('')+'</div>'+button('library-toggle','收起素材库','chevron','aria-expanded="true"')+'</div><div class="sc-lib-body" role="tabpanel"></div></aside><div class="sc-preview"><div class="sc-preview-empty">'+icon('scissors')+("<span>" + (window.popH?window.popH("workflow:readingAssets"):"正在读取素材…") + ("</span></div></div></div><div class=\"sc-timeline-area\"><div class=\"sc-timeline-resize\" role=\"separator\" aria-label=\"" + (window.popH?window.popH("workflow:resizeHeight"):"拖拽调整高度") + "\" tabindex=\"0\"></div><div class=\"sc-toolbar\"><div class=\"sc-tools-left\">"))+button('undo','撤销','undo')+button('redo','重做','redo')+button('split','分割','split','data-testid="clip-toolbar-split"')+button('trim-left','向左裁剪','left','data-testid="clip-toolbar-trim-left"')+button('trim-right','向右裁剪','right','data-testid="clip-toolbar-trim-right"')+button('text','添加文字','text','data-testid="clip-toolbar-text" aria-pressed="false"')+button('subtitle','添加字幕','subtitle','data-testid="clip-toolbar-subtitle" aria-pressed="false"')+button('transition','添加转场','transition','data-testid="clip-toolbar-transition" aria-pressed="false"')+'</div><div class="sc-transport"><span class="sc-current">00:00</span>'+button('play','播放','play')+'<span class="sc-total">00:00</span>'+button('fullscreen','全屏预览','fullscreen')+'</div><div class="sc-tools-right">'+button('snap','吸附','snap','aria-pressed="false" data-testid="clip-toolbar-snap"')+button('zoom-out','缩小时间线','zoom-out')+'<input type="range" min="0" max="100" step="1" value="'+toSlider(scale)+("\" aria-label=\"" + (window.popH?window.popH("workflow:timelineZoom"):"时间线缩放") + "\">")+button('zoom-in','放大时间线','zoom-in')+button('preview-layout','收起预览','preview-collapse','aria-expanded="true"')+button('close-inline','退出剪辑','close')+'</div></div><div class="sc-timeline-scroll"><div class="sc-timeline-inner"></div></div></div>'
 root.querySelector('[data-action=play]').classList.add('sc-play')
 const previewContainer=root.querySelector('.sc-preview'),preview=document.createElement('div');preview.className='sc-preview-stage';preview.append(...previewContainer.childNodes);previewContainer.append(preview)
 const empty=root.querySelector('.sc-preview-empty'),scroll=root.querySelector('.sc-timeline-scroll'),inner=root.querySelector('.sc-timeline-inner'),saveLabel=root.querySelector('.sc-save')
 const overlayHost=document.createElement('div');overlayHost.className='sc-overlay-host';preview.append(overlayHost)
 const overlay=mountOverlay(overlayHost,{width:W,height:H,font:fontCss})
 const selection=document.createElement('div');selection.className='sc-selection';selection.hidden=true;preview.append(selection)
 const buffering=document.createElement('span');buffering.className='sc-buffering-label';buffering.hidden=true;buffering.setAttribute('role','status');buffering.textContent=((window.popT?window.popT("workflow:buffering"):"正在缓冲…"));preview.append(buffering)
 const fsBar=document.createElement('div');fsBar.className='sc-fullscreen-bar';fsBar.hidden=true
 fsBar.innerHTML=button('fs-play','播放','play','data-fs-play')+("<span class=\"sc-fs-current\">00:00</span><input type=\"range\" class=\"sc-fs-progress\" min=\"0\" max=\"1000\" step=\"1\" value=\"0\" aria-label=\"" + (window.popH?window.popH("workflow:playbackProgress"):"播放进度") + "\"><span class=\"sc-fs-total\">00:00</span>")+button('exit-fullscreen','退出全屏','exit-fullscreen')
 previewContainer.append(fsBar)
 let k=1
 const resizePreview=()=>{const parts=String(bridge.node.params.aspectRatio||'16:9').split(':').map(Number),ratio=parts[0]/parts[1]||16/9,fs=document.fullscreenElement===previewContainer,h=previewContainer.clientHeight-(fs?48:0),w=Math.min(previewContainer.clientWidth,h*ratio);preview.style.width=w+'px';preview.style.height=w/ratio+'px';k=w/W||1;overlayHost.style.transform='scale('+k+')';syncPreview(true)}
 const previewObserver=new ResizeObserver(resizePreview);previewObserver.observe(previewContainer);signal.addEventListener('abort',()=>previewObserver.disconnect(),{once:true})
 document.addEventListener('fullscreenchange',()=>{const on=document.fullscreenElement===previewContainer;root.classList.toggle('sc-fullscreen',on);fsBar.hidden=!on;resizePreview();syncTransport()},{signal})
 function syncPreviewLayout(){
  bridge.previewLayout?.(previewExpanded)
  cancelAnimationFrame(anchorFrame);root.classList.toggle('sc-collapsed',!previewExpanded);root.setAttribute('aria-modal',String(previewExpanded));const toggle=root.querySelector('[data-action=preview-layout]');toggle.innerHTML=icon(previewExpanded?'preview-collapse':'preview-expand');toggle.title=previewExpanded?((window.popT?window.popT("workflow:collapsePreview"):"收起预览")):((window.popT?window.popT("workflow:expandPreview"):"展开预览"));toggle.setAttribute('aria-label',toggle.title);toggle.setAttribute('aria-expanded',String(previewExpanded))
  if(previewExpanded){previewContainer.style.cssText='';return}
  const follow=()=>{if(closed||previewExpanded)return;const rect=bridge.previewBounds?.();if(rect&&rect.width>0&&rect.height>0){previewContainer.style.cssText='position:fixed;left:'+rect.x+'px;top:'+rect.y+'px;width:'+rect.width+'px;height:'+rect.height+'px;visibility:visible'}else previewContainer.style.visibility='hidden';anchorFrame=requestAnimationFrame(follow)};follow()
 }
 function expandPreview(){if(previewExpanded)return;previewExpanded=true;syncPreviewLayout()}
 const message=text=>{root.querySelector('.sc-message')?.remove();const el=document.createElement('div');el.className='sc-message';el.setAttribute('role','status');el.textContent=text;root.append(el);setTimeout(()=>el.remove(),4000)}
 const dirty=()=>{editing=true;saveLabel.textContent=((window.popT?window.popT("workflow:saving"):"正在保存…"));clearTimeout(saveTimer);saveTimer=setTimeout(save,250)}
 function save(){clearTimeout(saveTimer);if(!editing)return saveQueue;editing=false;const snapshot=serialize(),view=viewKey(snapshot.scale,snapshot.scrollX);saveQueue=saveQueue.then(()=>bridge.save(snapshot)).then(()=>{saveError=null;lastView=view;if(!editing)saveLabel.textContent=''}).catch(error=>{saveError=error;editing=true;saveLabel.textContent=((window.popT?window.popT("workflow:saveFailedRetry"):"保存失败，点击重试"));message(error.message||'保存失败，请重试')});return saveQueue}
 // 只动了缩放 / 滚动：不显示「正在保存…」、不进撤销栈，停手一会儿再存；失败不打扰，下次改动会一起带上
 const viewChanged=()=>{if(closed||!viewRestored)return;clearTimeout(viewTimer);viewTimer=setTimeout(saveView,800)}
 function saveView(){
  clearTimeout(viewTimer)
  if(editing||saveError||loading||invalid||missing.length||exporting||stemBusy)return saveQueue
  const snapshot=serialize(),view=viewKey(snapshot.scale,snapshot.scrollX);if(view===lastView)return saveQueue
  saveQueue=saveQueue.then(()=>bridge.save(snapshot,{view:true})).then(()=>{lastView=view}).catch(()=>{});return saveQueue
 }
 saveLabel.onclick=()=>{if(saveError)save();else if(missing.length&&!loading)void initializeSources()}
 const remember=()=>{history.push(snapshot());if(history.length>60)history.shift();future=[]}
 const changed=()=>{dropBrokenTransitions(state.clips);overlayDirty=true;dirty();drawTimeline();drawInspector();syncPreview(true)}
 const mutate=fn=>{if(blocked())return;remember();fn();changed()}
 const select=id=>{selected=id;selectedCue=null;selectedJunction=null;drawTimeline();if(inspector)drawInspector();drawSelection()}
 function restore(s){
  state=s.state;cues=s.cues;subtitlesHidden=s.subtitlesHidden
  const sel=s.sel||{}
  selected=state.clips.some(c=>c.id===sel.selected)?sel.selected:null
  selectedCue=cues.some(c=>c.id===sel.selectedCue)?sel.selectedCue:null
  selectedJunction=state.clips.some(c=>c.id===sel.selectedJunction&&c.transitionIn)?sel.selectedJunction:null
  changed()
 }
 function pause(){playing=false;buffering.hidden=true;root.querySelector('.sc-play').removeAttribute('aria-busy');cancelAnimationFrame(raf);for(const v of videoPlayers.values())v.pause();for(const p of mediaPlayers.values())p.pause();syncTransport()}
 function syncTransport(){
  const T=total(),c=current()
  root.querySelector('.sc-current').textContent=clock(time);root.querySelector('.sc-total').textContent=clock(T)
  for(const play of root.querySelectorAll('[data-action=play],[data-action=fs-play]')){play.innerHTML=icon(playing?'pause':'play');play.setAttribute('aria-label',playing?'暂停':'播放');play.title=playing?'暂停':'播放'}
  fsBar.querySelector('.sc-fs-current').textContent=clock(time);fsBar.querySelector('.sc-fs-total').textContent=clock(T);const bar=fsBar.querySelector('.sc-fs-progress');bar.value=String(Math.round(clamp(time/T,0,1)*1000));bar.style.setProperty('--sc-p',clamp(time/T,0,1)*100+'%')
  const head=inner.querySelector('.sc-playhead');if(head)head.style.left=(94+time*scale)+'px'
  for(const action of ['split','trim-left','trim-right'])root.querySelector('[data-action='+action+']').disabled=!c||time<=c.startTime+.04||time>=c.startTime+c.duration-.04
  root.querySelector('[data-action=undo]').disabled=!history.length;root.querySelector('[data-action=redo]').disabled=!future.length
  const ex=root.querySelector('[data-action=export]');ex.disabled=!state.clips.some(c=>c.type==='video')||missing.length>0||exporting||loading||stemBusy
  // 视频轨全隐藏：「导出」照样能悬停，提示一句、菜单两项置灰
  if(noVisibleVideo())ex.title=((window.popT?window.popT("workflow:hiddenVideoTracks"):"视频轨全隐藏，先显示一条"));else ex.removeAttribute('title')
  root.querySelector('[data-action=text]').disabled=!state.clips.length
  for(const a of ['text','subtitle','transition'])root.querySelector('.sc-toolbar [data-action='+a+']').setAttribute('aria-pressed',String(inspector===a))
 }
 function seek(t){time=clamp(t,0,total());syncPreview(true);syncTransport()}

 /* ---------- 预览：每段视频一个 <video>，按 clipBox 摆；转场在接点两侧各垫半个窗口 ---------- */
 const trackHidden=c=>c.type==='video'&&flag(state.videoTrackHiddenPerTrack,c.zIndex||0)
 function noVisibleVideo(){const v=state.clips.filter(c=>c.type==='video');return v.length>0&&v.every(trackHidden)}
 const windows=()=>state.clips.map(c=>transitionWindow(state.clips,c)).filter(Boolean)
 function spanOf(c,ws){let a=c.startTime,b=c.startTime+c.duration;for(const w of ws){if(w.type!=='fade')continue;if(w.right===c)a=w.start;if(w.left===c)b=w.end}return [a,b]}
 function geom(c){const src=sourceOf(c);return clipBox({...c,width:c.width||src?.width,height:c.height||src?.height},W,H)}
 // 出声规则和导出管线同一份：视频看原声开关，音频看轨道静音/隐藏
 function audible(c){const src=sourceOf(c);if(!src?.hasAudio)return false;return c.type==='video'?!state.videoAudioMuted&&!flag(state.videoAudioMutedPerTrack,c.zIndex||0)&&!c.embedAudioMuted:!state.audioTrackMuted&&!flag(state.audioTrackMutedPerTrack,c.zIndex||0)&&!flag(state.audioTrackHiddenPerTrack,c.zIndex||0)&&!c.embedAudioMuted}
 // 音量增益可以是正的（最高 +20 dB）：<audio> 的 volume 封顶 1，超过 1 的那一截走 Web Audio 的增益节点。
 // 只有真用到正增益的那段才接进去 —— 接上之后这只 <audio> 就一直走增益节点
 let audioCtx=null;const gains=new WeakMap()
 function setGain(p,gain){
  if(gain<=1&&!gains.has(p)){p.volume=clamp(gain,0,1);return}
  try{
   let g=gains.get(p)
   if(!g){audioCtx??=new AudioContext();const node=audioCtx.createMediaElementSource(p);g=audioCtx.createGain();node.connect(g).connect(audioCtx.destination);gains.set(p,g)}
   if(audioCtx.state==='suspended')audioCtx.resume().catch(()=>{})
   p.volume=1;g.gain.value=Math.max(0,gain)
  }catch{p.volume=clamp(gain,0,1)}
 }
 function playerFor(c){let v=videoPlayers.get(c.id);if(!v){v=document.createElement('video');v.playsInline=true;v.muted=true;v.preload='auto';v.className='sc-video-layer';v.hidden=true;v.onerror=()=>{if(!v.hidden&&playing){pause();message('视频读取失败，请检查素材后重新播放')}};preview.insertBefore(v,overlayHost);videoPlayers.set(c.id,v)}return v}
 function place(player,c,t,force){
  const src=sourceOf(c);if(!src){player.hidden=true;player.pause();return}
  if(player.dataset.source!==src.nodeId){player.src=src.url;player.dataset.source=src.nodeId;force=true}
  const sp=clipSpeed(c),raw=c.sourceOffset+(t-c.startTime)*sp,at=clamp(raw,0,Math.max(0,(src.duration||raw)-.04)),frozen=Math.abs(raw-at)>1e-6
  player.dataset.frozen=frozen?'1':'';player.playbackRate=clamp(sp,.0625,16)
  if((force||frozen||Math.abs(player.currentTime-at)>.25)&&Math.abs(player.currentTime-at)>.001){try{player.currentTime=at}catch{}}
  if(playing&&!frozen&&player.paused)player.play().catch(()=>{});if(!playing||frozen)player.pause()
 }
 /*
  * 2026-10-13 三个新字段在预览里的样子（smart-cut-shape.js：片段 mask、顶层 colorGrade / fadeIn / fadeOut）。
  * 导出走 ffmpeg（pipeline/smart-cut-timeline.ts），这里只求观感接近：
  * 圆形遮罩 = clip-path 内切圆 + 一圈描边；调色 = 柔光色层（冷 / 暖 / 复古 / 电影）或画面滤镜（黑白 / 鲜艳），
  * 色层压在文字层之下，标题字幕不跟着染；片头片尾淡变 = 最上面一层按时间变透明度的黑 / 白，连文字一起淡。
  */
 const ringLayers=new Map();let gradeLayer=null,edgeLayer=null
 const GRADE_TINT={cool:['#2f6bff',.35],warm:['#ff9a3d',.3],vintage:['#c8a26a',.35],film:['#ffb070',.12]}
 const GRADE_FILTER={bw:s=>'grayscale('+s+')',vivid:s=>'saturate('+(1+.3*s)+') contrast('+(1+.06*s)+')',vintage:s=>'saturate('+(1-.15*s)+')',film:s=>'contrast('+(1+.08*s)+') saturate('+(1-.1*s)+')'}
 function decorate(shown){
  const g=state.colorGrade,s=g?g.strength/100:0
  for(const c of shown){
   const v=videoPlayers.get(c.id);if(!v)continue
   v.style.clipPath=c.mask?.shape==='circle'?'circle(closest-side at 50% 50%)':''
   v.style.filter=g&&GRADE_FILTER[g.preset]?GRADE_FILTER[g.preset](s):''
   let ring=ringLayers.get(c.id)
   if(c.mask?.shape==='circle'&&c.mask.borderWidth>0){
    if(!ring){ring=document.createElement('div');ring.className='sc-mask-ring';preview.insertBefore(ring,overlayHost);ringLayers.set(c.id,ring)}
    const box=geom(c),d=Math.min(box.width,box.height)*k,cx=(box.left+box.width/2)*k,cy=(box.top+box.height/2)*k
    ring.style.left=(cx-d/2)+'px';ring.style.top=(cy-d/2)+'px';ring.style.width=d+'px';ring.style.height=d+'px'
    ring.style.borderWidth=Math.max(1,c.mask.borderWidth*k)+'px';ring.style.borderColor=c.mask.borderColor||'#FFFFFF';ring.style.zIndex=String(Number(v.style.zIndex||1)+1);ring.hidden=false
   }else if(ring)ring.hidden=true
  }
  for(const [id,ring] of ringLayers)if(!shown.some(c=>c.id===id))ring.hidden=true
  const tint=g&&GRADE_TINT[g.preset]
  if(tint){if(!gradeLayer){gradeLayer=document.createElement('div');gradeLayer.className='sc-grade-layer';preview.insertBefore(gradeLayer,overlayHost)}gradeLayer.hidden=false;gradeLayer.style.background=tint[0];gradeLayer.style.opacity=String(tint[1]*s)}
  else if(gradeLayer)gradeLayer.hidden=true
  const T=total(),fi=state.fadeIn,fo=state.fadeOut;let a=0,color='#000'
  if(fi&&time<fi.duration){a=1-time/fi.duration;color=fi.color==='white'?'#fff':'#000'}
  if(fo&&time>T-fo.duration){const b=(time-(T-fo.duration))/fo.duration;if(b>a){a=b;color=fo.color==='white'?'#fff':'#000'}}
  if(a>0){if(!edgeLayer){edgeLayer=document.createElement('div');edgeLayer.className='sc-edge-fade';preview.append(edgeLayer)}edgeLayer.hidden=false;edgeLayer.style.background=color;edgeLayer.style.opacity=String(clamp(a,0,1))}
  else if(edgeLayer)edgeLayer.hidden=true
 }
 function syncPreview(force=false){
  const ws=windows(),live=new Set(state.clips.map(c=>c.id))
  for(const [id,v] of videoPlayers)if(!live.has(id)){v.pause();v.removeAttribute('src');v.load();v.remove();videoPlayers.delete(id)}
  const shown=state.clips.filter(c=>{if(c.type!=='video'||trackHidden(c))return false;const [a,b]=spanOf(c,ws);return time>=a&&time<b})
  const want=new Set(shown.map(c=>c.id))
  // 往后 3 秒内要出场的片子先把素材挂上，切过去不黑一下
  const upcoming=state.clips.filter(c=>c.type==='video'&&!trackHidden(c)&&!want.has(c.id)&&c.startTime>time&&c.startTime-time<3)
  for(const c of upcoming){const v=playerFor(c),src=sourceOf(c);if(src&&v.dataset.source!==src.nodeId){v.src=src.url;v.dataset.source=src.nodeId;try{v.currentTime=c.sourceOffset}catch{}}}
  for(const [id,v] of videoPlayers)if(!want.has(id)){v.hidden=true;v.pause()}
  for(const layer of colorLayers.values())layer.hidden=true
  for(const c of shown){
   const v=playerFor(c),box=geom(c),z=c.zIndex||0,w=ws.find(w=>w.type==='fade'&&w.right===c&&time<w.end)
   v.hidden=false;v.style.left=box.left*k+'px';v.style.top=box.top*k+'px';v.style.width=box.width*k+'px';v.style.height=box.height*k+'px'
   v.style.zIndex=String(1+z*3+(w?1:0));v.style.opacity=w?String(clamp((time-w.start)/w.duration,0,1)):'1'
   place(v,c,time,force)
  }
  for(const w of ws){
   if(w.type==='fade'||time<w.start||time>=w.end||trackHidden(w.right))continue
   const z=w.right.zIndex||0;let layer=colorLayers.get(z)
   if(!layer){layer=document.createElement('div');layer.className='sc-transition-color';preview.insertBefore(layer,overlayHost);colorLayers.set(z,layer)}
   const p=(time-w.start)/w.duration;layer.hidden=false;layer.style.zIndex=String(3+z*3);layer.style.background=w.type==='fadewhite'?'#fff':'#000';layer.style.opacity=String(1-Math.abs(2*p-1))
  }
  decorate(shown)
  const missingSource=shown.find(c=>!sourceOf(c))
  empty.hidden=shown.length>0&&!missingSource
  if(!empty.hidden)empty.querySelector('span').textContent=loading?((window.popT?window.popT("workflow:readingAssets"):"正在读取素材…")):missingSource?((window.popT?window.popT("workflow:clipReadFailed"):"该片段素材读取失败，请重试")):state.clips.length?((window.popT?window.popT("workflow:noFrameHere"):"当前位置没有画面")):((window.popT?window.popT("workflow:connectVideoFirst"):"先连上视频节点"))
  // 声音：每段一个 Audio；增益 = dB × 轨道音量 × 转场淡变（接点前后各半个窗口）
  const sounding=state.clips.filter(c=>time>=c.startTime&&time<c.startTime+c.duration&&audible(c))
  for(const [id,p] of mediaPlayers)if(!sounding.some(c=>c.id===id)){p.pause();if(!live.has(id)){p.src='';mediaPlayers.delete(id)}}
  for(const c of sounding){
   const src=sourceOf(c);let p=mediaPlayers.get(c.id);if(!p){p=new Audio(src.url);p.preload='auto';mediaPlayers.set(c.id,p)}
   let gain=10**((c.decibel||0)/20)*(c.type==='video'?state.videoAudioVolume??1:state.audioTrackVolume??1)
   for(const w of ws){const half=w.duration/2;if(w.right===c&&time<w.cut+half)gain*=clamp((time-w.cut)/half,0,1);if(w.left===c&&time>w.cut-half)gain*=clamp((w.cut-time)/half,0,1)}
   const sp=clipSpeed(c),at=c.sourceOffset+(time-c.startTime)*sp
   setGain(p,gain);p.playbackRate=clamp(sp,.0625,16)
   if(force||Math.abs(p.currentTime-at)>.25){try{p.currentTime=at}catch{}}
   if(playing&&p.paused)p.play().catch(()=>{});if(!playing)p.pause()
  }
  for(const c of state.clips.filter(c=>c.startTime>time&&c.startTime-time<3&&audible(c)&&!mediaPlayers.has(c.id))){const a=new Audio(sourceOf(c).url);a.preload='auto';mediaPlayers.set(c.id,a)}
  if(overlayDirty){overlay.render(cues,{subtitlesHidden});overlayDirty=false}
  overlay.seek(time)
  drawSelection()
 }
 /* ---------- 预览上的选中框：片段改 transform，文字/字幕改 X/Y、最大宽度、缩放 ---------- */
 function drawSelection(){
  const cue=currentCue(),c=current()
  let box=null
  if(cue&&visibleAt(cue,time,subtitlesHidden)){const el=overlay.element(cue.id),r=el?.getBoundingClientRect(),s=preview.getBoundingClientRect();if(r&&r.width)box={left:r.left-s.left,top:r.top-s.top,width:r.width,height:r.height,kind:'cue'}}
  else if(c&&c.type==='video'&&!trackHidden(c)&&time>=c.startTime&&time<c.startTime+c.duration&&sourceOf(c)){const g=geom(c);box={left:g.left*k,top:g.top*k,width:g.width*k,height:g.height*k,kind:'clip'}}
  if(!box||exporting){selection.hidden=true;return}
  if(selection.dataset.kind!==box.kind){selection.dataset.kind=box.kind;selection.innerHTML=['nw','ne','sw','se'].map(d=>'<i class="sc-sel-corner" data-corner="'+d+'" aria-label="'+(box.kind==='cue'?'调整文字大小':'调整视频尺寸')+'" title="'+(box.kind==='cue'?'调整文字大小':'调整视频尺寸')+'"></i>').join('')+(box.kind==='cue'?'<i class="sc-sel-edge" data-edge="w" aria-label="调整文本宽度" title="调整文本宽度"></i><i class="sc-sel-edge" data-edge="e" aria-label="调整文本宽度" title="调整文本宽度"></i>':'')}
  selection.hidden=false;selection.style.left=box.left+'px';selection.style.top=box.top+'px';selection.style.width=box.width+'px';selection.style.height=box.height+'px'
 }
 function hitTest(x,y){
  const inside=r=>r&&x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom
  const visible=cues.filter(c=>visibleAt(c,time,subtitlesHidden)).reverse()
  for(const c of visible)if(inside(overlay.element(c.id)?.getBoundingClientRect()))return {cue:c}
  const shown=state.clips.filter(c=>c.type==='video'&&!trackHidden(c)&&time>=c.startTime&&time<c.startTime+c.duration).sort((a,b)=>(b.zIndex||0)-(a.zIndex||0)||b.startTime-a.startTime)
  for(const c of shown){const v=videoPlayers.get(c.id);if(v&&!v.hidden&&inside(v.getBoundingClientRect()))return {clip:c}}
  return null
 }
 function stageDrag(e,handle){
  e.preventDefault();pause()
  const cue=currentCue(),c=cue?null:current();if(!cue&&!c)return
  const stage=preview.getBoundingClientRect(),startX=e.clientX,startY=e.clientY,beforeCue=cue&&copy(cue),beforeClip=c&&copy(c)
  const el=cue&&overlay.element(cue.id),r0=el?.getBoundingClientRect(),center=r0&&{x:(r0.left+r0.right)/2,y:(r0.top+r0.bottom)/2}
  const g0=c&&geom(c),toCanvas=ev=>({x:(ev.clientX-stage.left)/k,y:(ev.clientY-stage.top)/k})
  let moved=false;root.setPointerCapture(e.pointerId)
  const move=ev=>{
   if(!moved&&Math.hypot(ev.clientX-startX,ev.clientY-startY)<3)return
   if(!moved){remember();moved=true}
   const dx=(ev.clientX-startX)/k,dy=(ev.clientY-startY)/k
   if(cue){const l=cue.style.layout,b=beforeCue.style.layout
    if(handle==='move'){l.xPct=round(clamp(b.xPct+dx/W*100,0,100),1);l.yPct=round(clamp(b.yPct+dy/H*100,0,100),1)}
    else if(handle==='w'||handle==='e')l.maxWidthPct=Math.round(clamp(b.maxWidthPct+(handle==='e'?1:-1)*2*dx/(W*b.scalePct/100)*100,RANGES.maxWidthPct.min,RANGES.maxWidthPct.max))
    else{const d0=Math.hypot(startX-center.x,startY-center.y)||1,d1=Math.hypot(ev.clientX-center.x,ev.clientY-center.y);l.scalePct=Math.round(clamp(b.scalePct*d1/d0,RANGES.scalePct.min,RANGES.scalePct.max))}
    delete cue.presetId;overlayDirty=true
   }else{const [[a,,tx],[,ee,ty]]=beforeClip.transform
    if(handle==='move')c.transform=[[a,0,round(tx+dx,3)],[0,ee,round(ty+dy,3)]]
    else{const ax=handle[1]==='w'?g0.left+g0.width:g0.left,ay=handle[0]==='n'?g0.top+g0.height:g0.top,cx=handle[1]==='w'?g0.left:g0.left+g0.width,cy=handle[0]==='n'?g0.top:g0.top+g0.height,p=toCanvas(ev)
     const s=clamp(a*Math.hypot(p.x-ax,p.y-ay)/(Math.hypot(cx-ax,cy-ay)||1),CLIP_SCALE.min,CLIP_SCALE.max)
     const src=sourceOf(c);c.transform=scaleAbout({...beforeClip,width:c.width||src?.width,height:c.height||src?.height},W,H,round(s,4),{x:ax,y:ay})}
   }
   syncPreview()
  }
  const up=ev=>{root.removeEventListener('pointermove',move);root.removeEventListener('pointerup',up);root.removeEventListener('pointercancel',up)
   if(ev.type==='pointercancel'&&moved){if(cue)Object.assign(cue,beforeCue);else Object.assign(c,beforeClip);history.pop();overlayDirty=true}else if(moved)dirty()
   syncPreview();if(moved)drawInspector()
  }
  root.addEventListener('pointermove',move);root.addEventListener('pointerup',up);root.addEventListener('pointercancel',up)
 }
 function tick(now){
  if(!playing)return
  const shown=[...videoPlayers.values()].filter(v=>!v.hidden)
  if(shown.some(v=>v.error)){pause();message('视频读取失败，请检查素材后重新播放');return}
  const players=shown.concat(state.clips.filter(c=>time>=c.startTime&&time<c.startTime+c.duration&&audible(c)&&mediaPlayers.has(c.id)).map(c=>mediaPlayers.get(c.id)))
  if(players.some(p=>p.seeking||p.readyState<(p.dataset?.frozen?2:3))){
   for(const p of players)p.pause()
   lastTick=now;buffering.hidden=false;root.querySelector('.sc-play').setAttribute('aria-busy','true');raf=requestAnimationFrame(tick);return
  }
  const resumed=!buffering.hidden
  buffering.hidden=true;root.querySelector('.sc-play').removeAttribute('aria-busy')
  if(resumed){lastTick=now;syncPreview()}else time+=(now-lastTick)/1000
  lastTick=now
  if(time>=total()){time=total();pause();syncPreview(true);return}
  syncPreview();syncTransport();raf=requestAnimationFrame(tick)
 }
 function play(){if(!state.clips.length)return;if(playing){pause();return}if(time>=total())time=0;playing=true;lastTick=performance.now();syncPreview(true);syncTransport();raf=requestAnimationFrame(tick)}
 function waveformHTML(source,clip,width){
  if(!source||source.hasAudio===false)return ''
  if(source.wave?.peaks)return '<svg class="sc-audio-wave" viewBox="0 0 '+width+' 24" preserveAspectRatio="none" aria-label="音频波形"'+(!audible(clip)?' data-muted="true"':'')+'><path d="'+waveformPath(source.wave.peaks,source.wave.hz,clip,width,24)+'"/></svg>'
  const text=source.waveError?'波形读取失败，点击重试':'正在读取波形…'
  return '<button type="button" class="sc-wave-status" data-wave-retry="'+esc(source.nodeId)+'"'+(source.waveError?'':' disabled')+'>'+text+'</button>'
 }
 function queueWave(source){
  if(source.waveQueued||source.wave)return
  source.waveQueued=true;source.waveError=null;waveQueue.push(source);pumpWaves()
 }
 function pumpWaves(){
  while(waveRunning<2&&waveQueue.length&&!signal.aborted){
   const source=waveQueue.shift();waveRunning++
   readWaveform(source,signal,meta=>{source.hasAudio=meta.hasAudio;source.audioReady=true;if(!closed)drawTimeline()}).then(wave=>{source.wave=wave;source.hasAudio=wave.hasAudio}).catch(error=>{if(!signal.aborted)source.waveError=error.message}).finally(()=>{source.waveQueued=false;waveRunning--;if(!closed){drawTimeline();pumpWaves()}})
  }
 }

 /* ---------- 时间线：文本轨（蓝）→ 字幕轨（红）→ 视频轨（上层在上）→ 音频轨 ---------- */
 function drawTimeline(){
  // 刻度间隔随缩放走，标签之间至少留 60 像素（缩放条最小到每秒 2 像素）
  const T=total(),duration=Math.max(T+2,(scroll.clientWidth-94)/scale),width=duration*scale,step=[1,2,5,10,15,30,60,120,300].find(s=>s*scale>=60)||600,ws=windows()
  const videoZ=[...new Set([...Array.from({length:state.videoTrackCount||1},(_,i)=>i),...state.clips.filter(c=>c.type!=='audio').map(c=>c.zIndex||0)])].sort((a,b)=>b-a)
  // 音频轨从上往下 0、1、2…：拖到最后一条下面新开的那条接在最下面
  const audioZ=[...new Set(state.clips.filter(c=>c.type==='audio').map(c=>c.zIndex||0))].sort((a,b)=>a-b)
  const textTracks=[...new Set(cues.filter(c=>c.role==='text').map(c=>c.track))].sort((a,b)=>b-a)
  const captionTracks=[...new Set(cues.filter(c=>c.role==='caption').map(c=>c.track))].sort((a,b)=>b-a)
  if(!captionTracks.length&&(inspector==='subtitle'||libraryTab==='subtitle'&&!libraryCollapsed))captionTracks.push(0)
  const cueBlock=c=>'<button type="button" class="sc-timeline-cue sc-cue-'+c.role+'" data-select-cue="'+esc(c.id)+'" aria-label="'+esc(c.text||(c.role==='text'?'文字':'字幕'))+'" aria-selected="'+(selectedCue===c.id)+'"'+(c.hidden||c.trackHidden||(c.role==='caption'&&subtitlesHidden)?' data-hidden="true"':'')+' style="left:'+c.start*scale+'px;width:'+c.duration*scale+'px"><i class="sc-cue-handle" data-cue-handle="left"></i><span class="sc-cue-label">'+esc(c.text)+'</span><i class="sc-cue-handle" data-cue-handle="right"></i></button>'
  // 轨头按钮的提示跟着状态翻：隐藏后写「显示…」、静音后写「取消静音…」（视频轨两颗和字幕眼睛 §3 / §6；文本轨、音频轨照同一个规矩，推断）
  const textRow=n=>{const list=cues.filter(c=>c.role==='text'&&c.track===n),hidden=list.length>0&&list.every(c=>c.trackHidden);return '<div class="sc-track sc-overlay-track sc-text-track" data-overlay-track="text:'+n+("\"><div class=\"sc-track-label\"><span class=\"sc-track-pill\"><button type=\"button\" class=\"sc-btn sc-track-kind\" aria-label=\"" + (window.popH?window.popH("workflow:textTrack"):"文本轨") + "\" title=\"" + (window.popH?window.popH("workflow:textTrack"):"文本轨") + "\" tabindex=\"-1\">")+icon('text')+'</button>'+button('text-track-hide',hidden?'显示文本轨':'隐藏文本轨',hidden?'eye-off':'eye','data-track-index="'+n+'" aria-pressed="'+hidden+'"')+'</span><button type="button" class="sc-track-grip" data-grip="'+n+'" aria-label="拖动排序文本轨道" title="拖动排序文本轨道">'+icon('grip')+'</button></div>'+list.map(cueBlock).join('')+'</div>'}
  const captionRow=n=>'<div class="sc-track sc-overlay-track sc-caption-track" data-overlay-track="caption:'+n+'"><div class="sc-track-label"><span class="sc-track-pill"><button type="button" class="sc-btn sc-track-kind" aria-label="字幕轨道" title="字幕轨道" disabled>'+icon('subtitle')+'</button><button type="button" class="sc-btn sc-caption-eye" role="switch" data-action="captions-toggle" aria-checked="'+!subtitlesHidden+'" aria-label="'+(subtitlesHidden?'显示字幕':'关闭字幕')+'" title="'+(subtitlesHidden?'显示字幕':'关闭字幕')+'">'+icon(subtitlesHidden?'eye-off':'eye')+'</button></span></div>'+cues.filter(c=>c.role==='caption'&&c.track===n).map(cueBlock).join('')+'</div>'
  // 有声的片段在音频条里画一条音量线（视频片段和音频片段都有），上下拖改增益；改过的线常亮
  const volumeLine=(src,c)=>src&&src.hasAudio!==false?'<i class="sc-volume-line" aria-hidden="true"'+((c.decibel||0)!==0?' data-changed':'')+(dragView?.volume===c.id?' data-active':'')+' style="--sc-vol:'+volumeLevel(c.decibel||0)+'"></i>':''
  const clipBlock=(c,extra='')=>{const src=sourceOf(c),w=c.duration*scale,sp=clipSpeed(c),name=src?.name||'素材';return '<div class="sc-clip'+extra+'" role="button" tabindex="0" data-clip="'+esc(c.id)+'" aria-label="'+esc(name)+'" aria-selected="'+(c.id===selected)+'" style="left:'+c.startTime*scale+'px;width:'+w+'px"><span class="sc-handle" data-handle="left"></span><span class="sc-clip-name" title="'+esc(name)+'">'+esc(name)+' '+frames(c.duration)+(sp!==1?' · '+round(sp,2)+'×':'')+'</span><span class="sc-clip-duration">'+c.duration.toFixed(2)+' s</span><div class="sc-thumbs">'+(src?.strip?'<img src="'+esc(src.strip)+'" alt="" style="width:'+(src.duration/sp*scale)+'px;max-width:none;flex:none;transform:translateX(-'+(c.sourceOffset/sp*scale)+'px)">':'')+'</div>'+waveformHTML(src,c,w)+volumeLine(src,c)+'<span class="sc-handle" data-handle="right"></span></div>'}
  const junction=w=>'<button type="button" class="sc-junction" data-junction="'+esc(w.right.id)+'" aria-pressed="'+(selectedJunction===w.right.id)+'" title="'+transitionLabel(w.type)+' '+round(w.right.transitionIn.duration,1)+'s" aria-label="'+transitionLabel(w.type)+' '+round(w.right.transitionIn.duration,1)+'s" style="left:'+(w.cut*scale-clamp(w.duration*scale,24,200)/2)+'px;width:'+clamp(w.duration*scale,24,200)+'px">'+icon('transition')+'</button>'
  // 拖本体时：被拖的那段从原位置拿掉（原位置空出来），拖影画在要落的那一行
  const moving=c=>dragView&&!dragView.volume&&c.id===dragView.id
  const rowClips=(audio,z)=>state.clips.filter(c=>(c.type==='audio')===audio&&(c.zIndex||0)===z&&!moving(c)).map(c=>clipBlock(c)).join('')
  const ghostIn=key=>{if(!dragView||dragView.volume||dragView.row!==key)return '';const c=state.clips.find(x=>x.id===dragView.id);return c?clipBlock({...c,startTime:Math.max(0,dragView.start)},' sc-dragging'):''}
  const videoRow=z=>{const hidden=flag(state.videoTrackHiddenPerTrack,z),muted=flag(state.videoAudioMutedPerTrack,z);return '<div class="sc-track" data-track="v'+z+'"'+(hidden?' data-hidden="true"':'')+'><div class="sc-track-label">'+button('video-track-hide',hidden?'显示视频轨':'隐藏视频轨',hidden?'eye-off':'eye','data-z="'+z+'" aria-pressed="'+hidden+'"')+button('video-track-mute',muted?'取消静音视频原声':'静音视频原声',muted?'mute':'volume','data-z="'+z+'" aria-pressed="'+muted+'"')+'</div>'+rowClips(false,z)+ws.filter(w=>(w.right.zIndex||0)===z&&!moving(w.left)&&!moving(w.right)).map(junction).join('')+ghostIn('v'+z)+'</div>'}
  const audioRow=z=>{const hidden=flag(state.audioTrackHiddenPerTrack,z),muted=flag(state.audioTrackMutedPerTrack,z);return '<div class="sc-track sc-audio-track" data-track="a'+z+'"'+(hidden?' data-hidden="true"':'')+'><div class="sc-track-label">'+button('audio-track-hide',hidden?'显示音频轨':'隐藏音频轨',hidden?'eye-off':'eye','data-z="'+z+'" aria-pressed="'+hidden+'"')+button('audio-track-mute',muted?'取消静音音频轨':'静音音频轨',muted?'mute':'volume','data-z="'+z+'" aria-pressed="'+muted+'"')+'</div>'+rowClips(true,z)+ghostIn('a'+z)+'</div>'}
  inner.style.width=(width+94)+'px'
  inner.innerHTML='<div class="sc-ruler" style="--sc-tick:'+(scale*step/10)+'px">'+Array.from({length:Math.ceil(duration/step)},(_,i)=>'<span style="left:'+i*step*scale+'px">'+clock(i*step)+'</span>').join('')+'</div>'+textTracks.map(textRow).join('')+captionTracks.map(captionRow).join('')+videoZ.map(videoRow).join('')+audioZ.map(audioRow).join('')+(state.clips.length?'':'<div class="sc-empty-track">连接视频或音频素材后，即可在这里剪辑</div>')+'<div class="sc-playhead'+(dragView?.snapPlayhead?' sc-snapped':'')+'" style="left:'+(94+time*scale)+'px"></div>'
  // 拖出新轨：蓝色横线画在新轨要插进去的那条缝上；吸附上了：蓝色竖线画在吸到的时间点（吸到播放头时播放头也变蓝）
  if(dragView?.line){const rows=[...inner.querySelectorAll('.sc-track[data-track^="'+(dragView.line==='new-audio'?'a':'v')+'"]')],row=dragView.line==='new-top'?rows[0]:dragView.line==='new-above-main'?inner.querySelector('[data-track="v0"]'):rows.at(-1);if(row){const l=document.createElement('div');l.className='sc-new-track-line';l.style.top=(dragView.line==='new-audio'?row.offsetTop+row.offsetHeight+3:row.offsetTop-5)+'px';inner.append(l)}}
  if(dragView?.snap!=null){const l=document.createElement('div');l.className='sc-snap-line';l.style.left=(94+dragView.snap*scale)+'px';inner.append(l)}
  syncTransport()
 }

 /* ---------- 右栏。样式面板：
   每行 264×36 深色条；四段页签是锚点，四段排在同一条滚动列表里、段头带「−」收起；「应用到所有」钉在底部 ---------- */
 const SECTION_LABEL={layout:'布局',text:'文字',background:'背景',animation:'动画',highlight:'高亮'}
 const unitText=u=>u?'<span class="sc-row-unit">'+u+'</span>':''
 // 滑条行：整条就是滑块，底色按比例填满；右边的数可以直接改
 const scrub=(path,label,value,r,unit='',factor=1)=>'<div class="sc-row sc-scrub" data-scrub="'+path+'" role="slider" tabindex="0" aria-label="'+esc(uiLabel(label))+'" aria-valuemin="'+r.min+'" aria-valuemax="'+r.max+'" aria-valuenow="'+value+'"><span class="sc-scrub-fill" style="width:'+clamp((value-r.min)/(r.max-r.min)*100,0,100)+'%"></span><span class="sc-row-label">'+esc(uiLabel(label))+'</span><span class="sc-row-value"><input type="number" data-cue-field="'+path+'" data-factor="'+factor+'" aria-label="'+window.popH('workflow:fieldValue',{label:uiLabel(label)})+'" min="'+r.min+'" max="'+r.max+'" step="'+r.step+'" value="'+value+'">'+unitText(unit)+'</span></div>'
 const colorRow=(path,label,hex,opPath,op)=>'<div class="sc-row sc-color-row"><span class="sc-row-label">'+esc(uiLabel(label))+'</span><span class="sc-row-value"><input type="text" class="sc-hex" data-cue-field="'+path+'" aria-label="'+window.popH('workflow:fieldColor',{label:uiLabel(label)})+'" value="'+esc(hex)+'" maxlength="7" spellcheck="false">'+(opPath?'<input type="number" class="sc-op" data-cue-field="'+opPath+'" data-factor="1" aria-label="'+window.popH('workflow:fieldOpacity',{label:uiLabel(label)})+'" min="0" max="100" step="1" value="'+op+'">'+unitText('%'):'')+'<label class="sc-color-chip" style="background:'+esc(hex)+'"><input type="color" data-cue-field="'+path+'" aria-label="'+esc(uiLabel(label))+'" value="'+esc(hex.toLowerCase())+'"></label></span></div>'
 const selectRow=(path,label,value,options,kind='')=>'<label class="sc-row sc-select-row"><span class="sc-row-label">'+esc(uiLabel(label))+'</span><span class="sc-row-value"><select class="sc-select" data-cue-field="'+path+'"'+kind+' aria-label="'+esc(uiLabel(label))+'">'+options.map(([v,t])=>'<option value="'+v+'"'+(String(v)===String(value)?' selected':'')+'>'+esc(path==='animation.type'||path==='highlight.enabled'?uiLabel(t):t)+'</option>').join('')+'</select>'+icon('chevron')+'</span></label>'
 const sampleStyle=p=>{const t=p.style?.text||{},b=p.style?.background;return 'color:'+(t.color||'#FFFFFF')+';font-weight:'+(t.fontWeight||600)+';font-style:'+(t.fontStyle||'normal')+';font-family:'+fontCss(t.fontFamily||'Source Han Sans CN')+';-webkit-text-stroke:'+(t.stroke?.widthPx?Math.min(2,t.stroke.widthPx/3)+'px '+t.stroke.color:'0')+';paint-order:stroke fill'+(b?.enabled?';background:'+cssColor(b.color||'#000000',b.opacityPct??100)+';padding:1px 6px;border-radius:'+Math.min(4,b.radiusPx||0)+'px':'')}
 // 预设行：点了把左栏「素材库」切到这类的预设画廊（布局 A；原来是整块右栏换成「预设样式」）
 const presetRow=cue=>{const p=presetsFor(cue.role).find(p=>p.id===cue.presetId);return ("<button type=\"button\" class=\"sc-row sc-preset-row\" data-action=\"presets\" aria-label=\"" + (window.popH?window.popH("workflow:presetStyle"):"预设样式") + "\"><span class=\"sc-preset-mini\"")+(p?' style="'+esc(sampleStyle(p))+'"':'')+'>T</span><span class="sc-preset-current">'+esc(p?presetName(p):uiLabel('默认样式'))+'</span>'+icon('no-style')+'</button>'}
 // 预设画廊在左栏常驻：cue 是右栏正在改的那条（同类才算）；没选中同类时卡片置灰，点了不做事
 function presetPanel(role,cue){
  const list=presetsFor(role),tabs=PRESET_TABS[role==='text'?'text':'caption']
  if(!tabs.some(t=>t[0]===presetTab))presetTab='all'
  const q=presetSearch.trim().toLowerCase(),match=p=>(presetTab==='all'||p.categoryId===presetTab)&&(!q||p.names.mainland.toLowerCase().includes(q)||p.names.en.toLowerCase().includes(q))
  return '<div class="sc-preset-gallery"><div class="sc-preset-search">'+icon('search')+("<input type=\"search\" data-preset-search aria-label=\"" + (window.popH?window.popH("workflow:presetSearch"):"搜索预设样式") + "\" placeholder=\"" + (window.popH?window.popH("workflow:presetSearch"):"搜索预设样式") + "\" value=\"")+esc(presetSearch)+'"></div><div class="sc-preset-tabs" role="tablist">'+tabs.map(([key,sourceLabel])=>{const label=esc(uiLabel(sourceLabel));return '<button type="button" role="tab" data-preset-tab="'+key+'" aria-selected="'+(presetTab===key)+'">'+label+'</button>'}).join('')+'</div><div class="sc-preset-grid">'+list.map(p=>'<button type="button" class="sc-preset-card" data-preset="'+esc(p.id)+'" data-category="'+esc(p.categoryId)+'" data-names="'+esc((p.names.mainland+' '+p.names.en).toLowerCase())+'" aria-pressed="'+(!!cue&&(cue.presetId||'default')===p.id)+'"'+(cue?'':' disabled')+' title="'+esc(presetName(p))+'"'+(match(p)?'':' hidden')+'><span class="sc-preset-sample"><span style="'+esc(sampleStyle(p))+'">'+esc(presetName(p))+'</span></span><span class="sc-preset-name">'+esc(presetName(p))+'</span></button>').join('')+'</div><p class="sc-inline-warning sc-preset-none"'+(list.some(match)?' hidden':'')+(">" + (window.popH?window.popH("workflow:noPresetFound"):"没有找到预设") + "</p></div>")
 }
 function cueEditor(cue){
  const s=cue.style,l=s.layout,t=s.text,b=s.background,keys=['layout','text','background',cue.role==='text'?'animation':'highlight']
  if(!keys.includes(styleTab))styleTab='layout'
  const rows={
   layout:scrub('layout.xPct','X',l.xPct,RANGES.xPct,'%')+scrub('layout.yPct','Y',l.yPct,RANGES.yPct,'%')+scrub('layout.maxWidthPct','最大宽度',l.maxWidthPct,RANGES.maxWidthPct,'%')+scrub('layout.scalePct','缩放',l.scalePct,RANGES.scalePct,'%'),
   text:'<div class="sc-row"><span class="sc-row-label">字体</span><button type="button" class="sc-font-name" data-action="font" aria-haspopup="dialog" aria-label="字体"><span style="font-family:'+esc(fontCss(t.fontFamily))+'">'+esc(t.fontFamily)+'</span>'+icon('chevron')+'</button></div>'+selectRow('text.fontWeight','字重',t.fontWeight,FONT_WEIGHTS)+scrub('text.fontSizePx','字号',t.fontSizePx,RANGES.fontSizePx,'px')+scrub('text.letterSpacingPx','字间距',t.letterSpacingPx,RANGES.letterSpacingPx,'px')+scrub('text.lineHeight','行高',Math.round(t.lineHeight*100),{min:50,max:500,step:10},'%',100)+colorRow('text.color','文字颜色',t.color,'text.opacityPct',t.opacityPct)+colorRow('text.stroke.color','描边颜色',t.stroke.color,'text.stroke.opacityPct',t.stroke.opacityPct)+scrub('text.stroke.widthPx','描边大小',t.stroke.widthPx,RANGES.strokeSizePx,'px'),
   background:colorRow('background.color','背景颜色',b.color)+scrub('background.opacityPct','背景不透明度',b.opacityPct,RANGES.backgroundOpacityPct,'%')+scrub('background.radiusPx','圆角大小',b.radiusPx,RANGES.cornerRadiusPx,'px')+scrub('background.blurPx','背景模糊',b.blurPx,RANGES.backgroundBlurPx,'px'),
   animation:cue.animation?selectRow('animation.type','动画类型',cue.animation.type,ANIMATIONS,' data-raw'):'',
   highlight:cue.highlight?selectRow('highlight.enabled','逐词高亮',String(cue.highlight.enabled),[['true','开启'],['false','关闭']],' data-bool')+colorRow('highlight.textColor','高亮文字',cue.highlight.textColor,'highlight.textOpacityPct',cue.highlight.textOpacityPct)+colorRow('highlight.backgroundColor','高亮背景',cue.highlight.backgroundColor,'highlight.backgroundOpacityPct',cue.highlight.backgroundOpacityPct):'',
  }
  const section=k=>'<section class="sc-style-section" data-section="'+k+'"><div class="sc-section-head"><span>'+esc(uiLabel(SECTION_LABEL[k]))+'</span><button type="button" class="sc-section-toggle" data-section-toggle="'+k+'" aria-expanded="'+!collapsedSections.has(k)+'" aria-label="'+(collapsedSections.has(k)?'展开':'收起')+esc(uiLabel(SECTION_LABEL[k]))+'">'+icon(collapsedSections.has(k)?'plus':'minus')+'</button></div>'+(collapsedSections.has(k)?'':'<div class="sc-section-body">'+rows[k]+'</div>')+'</section>'
  // 文字：文本框和预设行在页签上面；字幕的文字在列表里改，样式页页签紧贴标题，字幕的预设行放在滚动列表最上面
  const top=cue.role==='text'?("<textarea class=\"sc-cue-textarea\" aria-label=\"" + (window.popH?window.popH("workflow:textContent"):"文字内容") + "\" data-cue-text=\"")+esc(cue.id)+'" maxlength="'+LIMITS.textLength+'">'+esc(cue.text)+'</textarea>'+presetRow(cue):''
  return '<div class="sc-style-panel">'+top+'<div class="sc-seg sc-style-tabs" role="tablist">'+keys.map(k=>'<button type="button" role="tab" data-style-tab="'+k+'" aria-selected="'+(styleTab===k)+'">'+esc(uiLabel(SECTION_LABEL[k]))+'</button>').join('')+'</div><div class="sc-style-scroll">'+(cue.role==='caption'?presetRow(cue):'')+keys.map(section).join('')+'</div><div class="sc-style-foot"><button type="button" class="sc-btn sc-apply-all" data-action="apply-all">应用到所有</button></div></div>'
 }
 // 转场卡：平时停在动图第一帧，悬停才从头播（三张动图是我们自己拿示例图做的，scripts/smart-cut-samples-regen.ts --transitions）
 const stills=new Map()
 const stillOf=type=>{if(!stills.has(type))stills.set(type,fetch('/director/smart-cut-'+type+'.webp').then(r=>r.blob()).then(b=>createImageBitmap(b)).catch(()=>null));return stills.get(type)}
 function paintStills(scope){for(const cv of scope.querySelectorAll('canvas[data-still]'))stillOf(cv.dataset.still).then(bmp=>{if(!bmp||!cv.isConnected)return;cv.width=bmp.width;cv.height=bmp.height;cv.getContext('2d').drawImage(bmp,0,0)})}
 const swatch=type=>'<span class="sc-transition-swatch"><canvas data-still="'+type+'" aria-hidden="true"></canvas><img data-anim="'+type+'" alt="" draggable="false" hidden></span>'
 // 左栏「素材库」（布局 A）：原来工具条弹出的转场库、右栏换出来的预设画廊、右栏的字幕列表都搬到这里常驻；右栏只管「选中什么改什么」
 function libraryBody(){
  if(libraryTab==='transition'){const t=junctionClip()?.transitionIn;return ("<div class=\"sc-transition-library\"><span class=\"sc-param-label\">" + (window.popH?window.popH("workflow:basicTransitions"):"基础转场") + "</span><div class=\"sc-transition-grid\">")+TRANSITIONS.map(([value,sourceLabel])=>{const label=esc(uiLabel(sourceLabel));return '<button type="button" class="sc-transition-card" data-transition="'+value+'" aria-pressed="'+(t?.type===value)+'" title="'+label+'">'+swatch(value)+'<span class="sc-transition-label">'+label+'</span></button>'}).join('')+'</div></div>'}
  if(libraryTab==='text'){const cue=currentCue()?.role==='text'?currentCue():null;return (cue?'':'<p class="sc-inline-warning">在时间线上选择一段文字，或点工具栏「添加文字」</p>')+presetPanel('text',cue)}
  const caps=cues.filter(c=>c.role==='caption').sort((a,b)=>a.start-b.start||a.track-b.track),cue=currentCue()?.role==='caption'?currentCue():null
  const tabs='<div class="sc-seg sc-lib-subtabs" role="tablist"><button type="button" role="tab" data-subtitle-tab="list" aria-selected="'+(subtitleTab==='list')+("\">" + (window.popH?window.popH("workflow:subtitles"):"字幕") + "</button><button type=\"button\" role=\"tab\" data-subtitle-tab=\"style\" aria-selected=\"")+(subtitleTab==='style')+'">样式</button></div>'
  if(subtitleTab==='list')return tabs+'<div class="sc-subtitle-search-wrap"><input type="search" class="sc-subtitle-search" aria-label="搜索字幕文本" placeholder="搜索字幕文本" value="'+esc(subtitleSearch)+'">'+icon('search')+'</div><button type="button" class="sc-btn sc-add-subtitle" data-action="add-subtitle">'+icon('plus')+'新建字幕</button><div class="sc-cue-list">'+(caps.length?caps.map((c,i)=>'<div class="sc-cue-row" role="button" tabindex="0" data-select-cue="'+esc(c.id)+'" aria-selected="'+(selectedCue===c.id)+'"'+(c.text.includes(subtitleSearch)?'':' hidden')+'><span class="sc-cue-main"><span class="sc-cue-head"><span class="sc-cue-index">'+(i+1)+'</span> <span class="sc-cue-time">'+clock(c.start)+' - '+clock(c.start+c.duration)+'</span></span><textarea class="sc-cue-text" rows="1" data-cue-text="'+esc(c.id)+'" aria-label="字幕文字" maxlength="'+LIMITS.textLength+'">'+esc(c.text)+'</textarea></span><span class="sc-cue-row-actions"><button type="button" data-cue-after="'+esc(c.id)+'" aria-label="在后面新增字幕" title="在后面新增字幕">'+icon('plus')+'</button><button type="button" data-remove-cue="'+esc(c.id)+'" aria-label="删除字幕" title="删除字幕">'+icon('trash')+'</button></span></div>').join(''):'<p class="sc-inline-warning">暂无字幕</p>')+'</div>'
  return tabs+(caps.length?(cue?'':'<p class="sc-inline-warning">在时间线上选择一条字幕</p>')+presetPanel('caption',cue):'<p class="sc-inline-warning">还没有字幕</p><button type="button" class="sc-btn sc-add-subtitle" data-action="add-subtitle">'+icon('plus')+'新建字幕</button>')
 }
 function drawLibrary(){
  const lib=root.querySelector('.sc-library');if(!lib)return
  lib.classList.toggle('sc-lib-collapsed',libraryCollapsed)
  const toggle=lib.querySelector('[data-action=library-toggle]');toggle.title=libraryCollapsed?((window.popT?window.popT("workflow:expandLibrary"):"展开素材库")):((window.popT?window.popT("workflow:collapseLibrary"):"收起素材库"));toggle.setAttribute('aria-label',toggle.title);toggle.setAttribute('aria-expanded',String(!libraryCollapsed))
  for(const b of lib.querySelectorAll('[data-library-tab]'))b.setAttribute('aria-selected',String(b.dataset.libraryTab===libraryTab))
  const body=lib.querySelector('.sc-lib-body');body.hidden=libraryCollapsed
  // 内容没变就不重画：转场卡悬停的动图、输入框焦点不被无关的刷新打断
  const html=libraryCollapsed?'':libraryBody();if(html===libraryHtml)return
  const keep=body.scrollTop;libraryHtml=html;body.innerHTML=html;body.scrollTop=keep;paintStills(body)
 }
 // 工具条 / 预设行带出来的切页签，顺带展开（不记）；窄屏（≤700，左右栏都是浮层）上「添加字幕」只切页签不展开，免得两层浮层叠在画面上
 function openLibrary(tab,expand=true){libraryTab=tab;if(expand)libraryCollapsed=false}
 // 切页签 / 收起展开；persist 只给用户自己点的那一下（收起钮、收起时点页签图标）
 function setLibrary(tab,collapsed,persist){if(tab)libraryTab=tab;if(collapsed!=null)libraryCollapsed=collapsed;if(persist)saveLibraryState();drawLibrary();drawTimeline()}
 function drawInspector(skipLibrary){paintInspector();if(!skipLibrary)drawLibrary()}
 function paintInspector(){
  const keep=root.querySelector('.sc-inspector-content')?.scrollTop||0,keepStyle=root.querySelector('.sc-style-scroll')?.scrollTop
  root.querySelector('.sc-inspector')?.remove();if(!inspector)return
  const panel=document.createElement('aside');panel.className='sc-inspector';const c=current()
  let title=c?.type==='audio'?'音频':'视频',body='',tools='',closer=button('close-inspector','关闭设置','close')
  if(inspector==='clip'){
   panel.classList.add('sc-clip-inspector')
   const field=(key,label,value,min,max,step,unit,up,down)=>'<label class="sc-clip-field"><span>'+esc(uiLabel(label))+'</span><span class="sc-clip-field-value"><input type="number" data-field="'+key+'" aria-label="'+esc(uiLabel(label))+'" value="'+value+'" min="'+min+'" max="'+max+'" step="'+step+'"><span>'+unit+'</span><span class="sc-steps"><button type="button" class="sc-step" data-step-field="'+key+'" data-step="1" aria-label="'+up+'" title="'+up+'">'+icon('up')+'</button><button type="button" class="sc-step" data-step-field="'+key+'" data-step="-1" aria-label="'+down+'" title="'+down+'">'+icon('down')+'</button></span></span></label>'
   body=c?("<div class=\"sc-field-stack\"><h3>" + (window.popH?window.popH("editing:speed"):"变速") + "</h3>")+field('speed','变速倍数',clipSpeed(c).toFixed(2),SPEED.min,SPEED.max,.01,'x','倍数上调','倍数下调')+field('duration','时长',c.duration.toFixed(1),.04,300,'any','s','时长上调','时长下调')+("</div><div class=\"sc-divider\"></div><div class=\"sc-field-stack\"><h3>" + (window.popH?window.popH("nodes:volume"):"音量") + "</h3>")+field('decibel','音量增益',(c.decibel||0).toFixed(1),GAIN.min,GAIN.max,.1,'dB','提高音量增益','降低音量增益')+'</div>':'<p class="sc-inline-warning">在时间线上选择一个片段</p>'
  }
  if(inspector==='text'){
   const cue=currentCue()
   title='文本样式';panel.classList.add('sc-style-inspector');body=cue?.role==='text'?cueEditor(cue):'<p class="sc-inline-warning">在时间线上选择一段文字，或点工具栏「添加文字」</p>';if(cue?.role==='text')tools='<button type="button" class="sc-btn" data-remove-cue="'+esc(cue.id)+'" aria-label="删除文字" title="删除文字">'+icon('trash')+'</button>'
  }
  // 字幕：列表搬到左栏「字幕」页签，右栏只剩这条的样式页（没选中字幕就落在第一条，和原来的样式页一样）
  if(inspector==='subtitle'){
   const caps=cues.filter(c=>c.role==='caption').sort((a,b)=>a.start-b.start||a.track-b.track)
   let cue=currentCue();if(cue?.role!=='caption'&&caps.length){cue=caps[0];selectedCue=cue.id}
   title='字幕样式';panel.classList.add('sc-style-inspector');body=cue?.role==='caption'?cueEditor(cue):'<p class="sc-inline-warning">还没有字幕</p><button type="button" class="sc-btn sc-add-subtitle" data-action="add-subtitle">'+icon('plus')+'新建字幕</button>'
  }
  if(inspector==='transition'){
   title='转场';const tc=junctionClip(),t=tc?.transitionIn,w=t&&transitionWindow(state.clips,tc)
   panel.classList.add('sc-transition-inspector')
   body=w?("<div class=\"sc-tfield\"><span class=\"sc-tlabel\">" + (window.popH?window.popH("workbench:name"):"名称") + "</span><span class=\"sc-tvalue\">")+transitionLabel(t.type)+("</span></div><div class=\"sc-tfield\"><span class=\"sc-tlabel\">" + (window.popH?window.popH("workbench:duration"):"时长") + "</span><div class=\"sc-transition-duration\">")+button('transition-minus','时长 -0.1s','minus')+'<span class="sc-tinput"><input type="number" data-field="transition-duration" aria-label="转场时长" min="'+TRANSITION_RANGE.min+'" max="'+TRANSITION_RANGE.max+'" step="'+TRANSITION_RANGE.step+'" value="'+t.duration.toFixed(1)+'"><span>s</span></span>'+button('transition-plus','时长 +0.1s','plus')+'</div></div><div class="sc-transition-detail"><img src="/director/smart-cut-'+t.type+'.webp" alt="'+transitionLabel(t.type)+("预览\" draggable=\"false\"></div><div class=\"sc-transition-foot\"><button type=\"button\" class=\"sc-btn sc-remove-transition\" data-action=\"remove-transition\">" + (window.popH?window.popH("workbench:delete"):"删除") + "</button></div>"):(("<p class=\"sc-inline-warning\">" + (window.popH?window.popH("workflow:transitionNotSelected"):"未选择转场") + "</p><div class=\"sc-transition-foot\"><button type=\"button\" class=\"sc-btn sc-remove-transition\" data-action=\"remove-transition\" disabled>") + (window.popH?window.popH("workbench:delete"):"删除") + "</button></div>")
  }
  panel.innerHTML='<div class="sc-inspector-header"><span class="sc-inspector-title">'+title+'</span><span class="sc-inspector-tools">'+tools+closer+'</span></div><div class="sc-inspector-content">'+body+'</div>';root.querySelector('.sc-preview-area').append(panel)
  panel.querySelector('.sc-inspector-content').scrollTop=keep
  const scroller=panel.querySelector('.sc-style-scroll')
  if(scroller){
   if(keepStyle!=null)scroller.scrollTop=keepStyle
   // 页签跟着滚动走：当前段是最后一个顶到上沿的，滚到底就算最后一段
   scroller.onscroll=()=>{if(performance.now()<spyHold)return;const secs=[...scroller.querySelectorAll('[data-section]')];let cur=secs[0]?.dataset.section;for(const s of secs)if(s.offsetTop<=scroller.scrollTop+8)cur=s.dataset.section;if(scroller.scrollTop+scroller.clientHeight>=scroller.scrollHeight-2)cur=secs.at(-1)?.dataset.section;if(cur&&cur!==styleTab){styleTab=cur;panel.querySelectorAll('[data-style-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.styleTab===cur)))}}
  }
 }
 function fontMenu(){
  const cue=currentCue();if(!cue)return
  root.querySelector('.sc-font-menu')?.remove();const trigger=root.querySelector('[data-action=font]'),panel=document.createElement('div');panel.className='sc-font-menu';panel.setAttribute('role','dialog');panel.setAttribute('aria-label','字体')
  let category='all',filtered=[],fontWindow=-1
  const labels={all:'全部字体',pinned:'常用字体',featured:'字体库',extended:'扩展字体',google:'Google Fonts'},pinned=['Source Han Sans CN','Noto Sans SC','Noto Serif SC','Roboto','Inter'],categories=new Map(config.fontCatalog.map(f=>[f.family,f.category]))
  panel.innerHTML='<input type="search" aria-label="搜索字体" placeholder="搜索字体"><div class="sc-font-category-wrap"><button class="sc-font-category" aria-haspopup="menu" aria-expanded="false">全部字体 '+icon('chevron')+'</button></div><div class="sc-font-list" role="listbox" aria-label="字体列表"></div><p role="status" hidden></p>'
  root.append(panel);const r=trigger.getBoundingClientRect();panel.style.left=clamp(r.right-288,8,innerWidth-296)+'px';panel.style.top=clamp(r.bottom+8,56,innerHeight-panel.offsetHeight-8)+'px'
  const list=panel.querySelector('.sc-font-list'),status=panel.querySelector('[role=status]'),categoryButton=panel.querySelector('.sc-font-category')
  const render=()=>{
   const start=Math.max(0,Math.floor(list.scrollTop/40)-8);if(start===fontWindow)return;fontWindow=start
   list.innerHTML=filtered.length?'<div style="height:'+filtered.length*40+'px;position:relative">'+filtered.slice(start,start+24).map((f,i)=>'<button style="position:absolute;top:'+(start+i)*40+'px" role="option" aria-posinset="'+(start+i+1)+'" aria-setsize="'+filtered.length+'" aria-selected="'+((cue.style.text.fontFamily||pinned[0])===f)+'" data-font-index="'+(start+i)+'" data-font="'+esc(f)+'"><span>'+esc(f)+'</span>'+((cue.style.text.fontFamily||pinned[0])===f?icon('check'):'')+'</button>').join('')+'</div>':'<p class="sc-inline-warning">没有找到字体</p>'
   for(const row of list.querySelectorAll('[data-font]'))row.querySelector('span').style.fontFamily='"SC '+row.dataset.font+'",sans-serif'
  }
  const draw=()=>{const query=panel.querySelector('input').value.toLowerCase();filtered=config.subtitleFonts.filter(f=>f.toLowerCase().includes(query)&&(category==='all'||category==='pinned'&&pinned.includes(f)||!pinned.includes(f)&&categories.get(f)===category));list.scrollTop=0;fontWindow=-1;render()}
  list.onscroll=render
  categoryButton.onclick=()=>{const previous=panel.querySelector('.sc-font-categories');if(previous){previous.remove();categoryButton.setAttribute('aria-expanded','false');return}categoryButton.setAttribute('aria-expanded','true');const menu=document.createElement('div');menu.className='sc-font-categories';menu.setAttribute('role','menu');menu.innerHTML=Object.entries(labels).map(([key,label])=>'<button role="menuitemradio" aria-checked="'+(key===category)+'" data-font-category="'+key+'">'+label+'</button>').join('');categoryButton.parentElement.append(menu);menu.querySelector('[aria-checked=true]').focus()}
  draw();panel.querySelector('input').oninput=draw;panel.querySelector('input').focus()
  panel.onclick=async e=>{
   const option=e.target.closest('[data-font-category]');if(option){category=option.dataset.fontCategory;categoryButton.innerHTML=labels[category]+' '+icon('chevron');categoryButton.setAttribute('aria-expanded','false');panel.querySelector('.sc-font-categories').remove();draw();categoryButton.focus();return}
   const font=e.target.closest('[data-font]')?.dataset.font;if(!font)return;status.hidden=false;status.textContent=((window.popT?window.popT("workflow:loadingFonts"):"正在加载字体…"))
   try{await loadFont(font);if(!panel.isConnected||exporting||closing)return;mutate(()=>{const c=cues.find(x=>x.id===cue.id);if(c){c.style.text.fontFamily=font;delete c.presetId}});panel.remove();root.querySelector('[data-action=font]')?.focus()}catch{status.textContent=((window.popT?window.popT("workflow:fontLoadFailed"):"字体加载失败，请重试"))}
  }
  panel.addEventListener('keydown',e=>{
   e.stopPropagation();const menu=panel.querySelector('.sc-font-categories')
   if(e.key==='Escape'){e.preventDefault();if(menu){menu.remove();categoryButton.setAttribute('aria-expanded','false');categoryButton.focus()}else{panel.remove();trigger.focus()}return}
   if(e.target.matches('input')&&e.key!=='ArrowDown')return
   if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault()
   if(menu){const items=[...menu.querySelectorAll('button')],at=items.indexOf(document.activeElement);items[(at+(e.key==='ArrowUp'?-1:1)+items.length)%items.length]?.focus();return}
   if(!filtered.length)return;const at=Number(document.activeElement.dataset.fontIndex??-1),next=e.key==='Home'?0:e.key==='End'?filtered.length-1:clamp(at+(e.key==='ArrowUp'?-1:1),0,filtered.length-1)
   if(next*40<list.scrollTop||next*40>=list.scrollTop+300)list.scrollTop=Math.max(0,next*40-120)
   render();list.querySelector('[data-font-index="'+next+'"]')?.focus({preventScroll:true})
  })
 }

 /* ---------- 卡片字段：路径 layout.* / text.* / background.* 落在 style 下，highlight.* / animation.* 落在卡片上 ---------- */
 function cueTarget(cue,path){const parts=path.split('.'),key=parts.pop();let o=['highlight','animation'].includes(parts[0])?cue:cue.style;for(const p of parts)o=o[p];return [o,key]}
 function readCueValue(el){
  if('bool' in el.dataset)return el.value==='true'
  if('raw' in el.dataset)return ANIMATIONS.some(a=>a[0]===el.value)?el.value:undefined
  const key=el.dataset.cueField.split('.').pop()
  if(/color/i.test(key)){const v=el.value.trim();return /^#[0-9a-f]{6}$/i.test(v)?v.toUpperCase():undefined}
  const v=Number(el.value);if(!el.value.trim()||!Number.isFinite(v))return undefined
  const min=Number(el.min),max=Number(el.max),factor=Number(el.dataset.factor||1)
  return round(clamp(v,Number.isFinite(min)&&el.min!==''?min:-Infinity,Number.isFinite(max)&&el.max!==''?max:Infinity)/factor,3)
 }
 function writeCue(cue,path,value){
  const [o,key]=cueTarget(cue,path);o[key]=value
  if(path==='background.opacityPct')cue.style.background.enabled=value>0
  if(path.startsWith('layout.')||path.startsWith('text.')||path.startsWith('background.'))delete cue.presetId
 }
 function freeTrack(role,start,duration,prefer,except){
  const limit=role==='text'?LIMITS.textTracks:LIMITS.captionTracks,end=start+duration,free=n=>!cues.some(c=>c.id!==except&&c.role===role&&c.track===n&&c.start<end-.001&&start<c.start+c.duration-.001)
  if(prefer!==undefined&&free(prefer))return prefer
  for(let n=0;n<limit;n++)if(free(n))return n
 }
 // styleFrom：新文字沿用上一段文字的样式
 function addCue(role,at,prefer,styleFrom){
  if(!state.clips.length||total()-at<.04){message('请把播放头移到时间线结束之前');return null}
  if(cues.length>=LIMITS.cues){message('字幕和文字合计最多 '+LIMITS.cues+' 条');return null}
  const d=Math.min(role==='text'?LIMITS.textDuration:LIMITS.captionDuration,total()-at),track=freeTrack(role,at,d,prefer)
  if(track===undefined){message(role==='text'?'这个位置的 '+LIMITS.textTracks+' 条文本轨都占满了':'这个位置的 '+LIMITS.captionTracks+' 条字幕轨都占满了');return null}
  let made=null
  mutate(()=>{made=newCue(role,at,H,track);made.duration=Math.max(.04,Math.floor(Math.min(made.duration,total()-made.start)*1000)/1000);if(styleFrom){made.style=copy(styleFrom.style);if(styleFrom.presetId)made.presetId=styleFrom.presetId}cues.push(made);selectedCue=made.id;selected=null;selectedJunction=null})
  return made
 }
 function editField(el){
  const value=Number(el.value),key=el.dataset.field
  // 转场时长越界不拒收，夹到 0.2 / 10
  if(key==='transition-duration'){if(!el.value.trim()||!Number.isFinite(value)){drawInspector();return}setTransitionDuration(clamp(value,TRANSITION_RANGE.min,TRANSITION_RANGE.max));return}
  if(!Number.isFinite(value)||!el.checkValidity()){el.setCustomValidity('请输入有效范围内的数值');el.reportValidity();el.setCustomValidity('');drawInspector();return}
  const c=current();if(!c)return;const source=sourceOf(c),sp=clipSpeed(c),next={...c,[key]:value}
  if(key==='speed')next.duration=c.duration*sp/value
  if(key==='duration')next.speed=c.duration*sp/value
  if(key==='decibel')next.decibel=round(clamp(value,GAIN.min,GAIN.max),1)
  const retime=key==='duration'||key==='speed',delta=next.duration-c.duration,oldEnd=c.startTime+c.duration
  const followers=retime?state.clips.filter(other=>other.id!==c.id&&other.type===c.type&&(other.zIndex||0)===(c.zIndex||0)&&other.startTime>=oldEnd-1/30):[]
  if(retime&&(next.speed<SPEED.min-1e-8||next.speed>SPEED.max+1e-8)){message('变速倍数应为 '+SPEED.min+' 至 '+SPEED.max+' 倍');drawInspector();return}
  if(!source||next.sourceOffset+next.duration*next.speed>source.duration+.001||next.startTime+next.duration>300||followers.some(other=>other.startTime+delta<0||other.startTime+delta+other.duration>300)){message('片段不能超出素材时长或 300 秒时间线');drawInspector();return}
  next.speed=clamp(round(next.speed,6),SPEED.min,SPEED.max)
  pause();mutate(()=>{Object.assign(c,next);for(const other of followers)other.startTime+=delta;time=Math.min(time,total())})
 }
 // 点转场卡：选中的接点块就换类型；选中片段就加在它前面的接点（第一段没有前一段，就加在它后面）；
 // 什么都没选就加在第一个接点。加上以后片段选中清空、只剩接点块按下，播放头跳到接点
 function setTransition(type){
  let target=junctionClip()
  if(!target){const c=current();if(c?.type==='video')target=leftNeighbour(state.clips,c)?c:rightNeighbour(state.clips,c)}
  if(!target)target=state.clips.filter(c=>leftNeighbour(state.clips,c)).sort((a,b)=>(a.zIndex||0)-(b.zIndex||0)||a.startTime-b.startTime)[0]
  if(!target){message('没有可加转场的接点');return}
  const left=leftNeighbour(state.clips,target)
  // 布局 A：转场库常驻左栏，点卡时右栏可能停在别的设置上，加上以后右栏换成这个转场（原来点卡时右栏本来就是转场）
  mutate(()=>{target.transitionIn={type,duration:round(transitionSpan(target.transitionIn?.duration??TRANSITION_RANGE.default,left,target),1)};selectedJunction=target.id;selected=null;selectedCue=null;inspector='transition'})
  seek(target.startTime)
 }
 function setTransitionDuration(value){
  const c=junctionClip(),left=c&&leftNeighbour(state.clips,c);if(!left){drawInspector();return}
  const d=round(transitionSpan(clamp(value,TRANSITION_RANGE.min,TRANSITION_RANGE.max),left,c),1)
  if(d<round(value,1)-1e-9)message('转场最长为两侧片段时长的两倍')
  mutate(()=>{c.transitionIn.duration=d})
 }
 function removeTransition(){const c=junctionClip();if(c)mutate(()=>{delete c.transitionIn;selectedJunction=null})}
 // 主轨磁吸：from 以后（含）的主轨片段整体挪 delta，跟着它们的分离音频（linkedVideoClipId / stemForClipId）一起挪，免得音画错位
 function rippleFrom(from,delta,except){
  if(Math.abs(delta)<1e-9)return
  const moved=new Set()
  for(const o of state.clips)if(o!==except&&onMain(o)&&o.startTime>=from-1/30){o.startTime=Math.max(0,round(o.startTime+delta,6));moved.add(o.id)}
  for(const o of state.clips)if(o.type==='audio'&&(moved.has(o.linkedVideoClipId)||moved.has(o.stemForClipId)))o.startTime=Math.max(0,round(o.startTime+delta,6))
 }
 /* ---------- 拖片段本体 ----------
   主轨上左右拖 = 重排：拖影中心越过哪段的中点就插到它后面，松手后主轨重新首尾相接；
   拖进别的轨：自由摆，压到别的段就挪到最近的空位；拖到最上面那条视频轨上方 = 顶上新开一条，拖到主轨下方 = 主轨正上方新开一条；
   主轨拖走一段后面补位，别的轨拖空了就收掉（主轨空了也留着）。音频片段只在音频轨之间走，拖到最后一条下面就新开一条 */
 const isVideoRow=c=>c.type!=='audio'
 function freeSlot(list,s,d){
  const sorted=[...list].sort((a,b)=>a.startTime-b.startTime),gaps=[];let edge=0,best=null
  for(const o of sorted){gaps.push([edge,o.startTime]);edge=Math.max(edge,o.startTime+o.duration)}gaps.push([edge,300])
  for(const [a,b] of gaps){if(b-a<d-1e-6)continue;const p=clamp(s,a,b-d);if(best===null||Math.abs(p-s)<Math.abs(best-s))best=p}
  return best===null?null:round(best,6)
 }
 function bodyPlan(c,ev,dx){
  const d=c.duration,raw=c.startTime+dx,audio=c.type==='audio',z0=c.zIndex||0,y=ev.clientY,key=audio?'a':'v'
  const rows=[...inner.querySelectorAll('.sc-track[data-track^="'+key+'"]')].map(el=>{const r=el.getBoundingClientRect();return {z:Number(el.dataset.track.slice(1)),top:r.top,bottom:r.bottom+8}}).sort((a,b)=>a.top-b.top)
  const hit=rows.find(r=>y>=r.top&&y<r.bottom)
  let target={z:z0}
  if(hit)target={z:hit.z}
  else if(rows.length&&!audio&&(state.videoTrackCount||1)<MAX_TRACKS){if(y<rows[0].top)target={line:'new-top'};else if(y>=rows.at(-1).bottom)target={line:'new-above-main'}}
  else if(rows.length&&audio&&y>=rows.at(-1).bottom&&Math.max(...rows.map(r=>r.z))+1<MAX_TRACKS)target={line:'new-audio'}
  // 落在主轨：按拖影中心和其余各段中点（拖动前的位置）比，算插到第几个；拖影跟手
  if(!audio&&!target.line&&target.z===0){const center=raw+d/2;return {row:'v0',start:raw,main:true,index:state.clips.filter(o=>o!==c&&onMain(o)&&o.startTime+o.duration/2<center).length}}
  let at=clamp(raw,0,300-d),snapAt=null,snapHead=false
  if(snap){const points=[0,time,...state.clips.filter(v=>v.id!==c.id).flatMap(v=>[v.startTime,v.startTime+v.duration])];for(const point of points){if(Math.abs(at-point)*scale<8){at=point;snapAt=point;snapHead=point===time}else if(Math.abs(at+d-point)*scale<8){at=point-d;snapAt=point;snapHead=point===time}}at=clamp(at,0,300-d)}
  if(target.line)return {row:key+z0,start:at,line:target.line,snap:snapAt,snapPlayhead:snapHead}
  const free=freeSlot(state.clips.filter(o=>o!==c&&isVideoRow(o)===!audio&&(o.zIndex||0)===target.z),at,d)
  if(free===null)return {row:key+z0,start:c.startTime,none:true}
  const kept=Math.abs(free-at)<1e-6
  return {row:key+target.z,z:target.z,start:free,snap:kept?snapAt:null,snapPlayhead:kept&&snapHead}
 }
 // 新开 / 收掉一条轨时，上面各轨的 zIndex 和逐轨开关数组跟着挪
 function shiftTracks(audio,from,delta){
  for(const o of state.clips)if((o.type==='audio')===audio&&(o.zIndex||0)>=from)o.zIndex=(o.zIndex||0)+delta
  for(const k of audio?['audioTrackHiddenPerTrack','audioTrackMutedPerTrack']:['videoTrackHiddenPerTrack','videoAudioMutedPerTrack']){const list=state[k]||[];if(list.length>from)delta>0?list.splice(from,0,false):list.splice(from-1,1);while(list.length&&!list.at(-1))list.pop();state[k]=list}
  if(!audio)state.videoTrackCount=Math.max(1,(state.videoTrackCount||1)+delta)
 }
 function applyBody(c,plan){
  if(!plan||plan.none)return false
  const d=c.duration,before=c.startTime,audio=c.type==='audio',fromMain=onMain(c)
  let src=c.zIndex||0
  if(plan.main){
   if(!fromMain&&Math.max(0,...state.clips.filter(onMain).map(o=>o.startTime+o.duration))+d>300.001){message('片段不能超出 300 秒时间线');return false}
   const others=state.clips.filter(o=>o!==c&&onMain(o)).sort((a,b)=>a.startTime-b.startTime),prev=others[plan.index-1]
   if(fromMain)rippleFrom(before+d,-d,c)
   const at=prev?prev.startTime+prev.duration:0
   rippleFrom(at,d,c);c.zIndex=0;c.startTime=round(at,6)
  }else{
   if(fromMain)rippleFrom(before+d,-d,c)
   if(plan.line==='new-top'){c.zIndex=state.videoTrackCount||1;state.videoTrackCount=c.zIndex+1}
   else if(plan.line==='new-above-main'){shiftTracks(false,1,1);if(src>=1)src++;c.zIndex=1}
   else if(plan.line==='new-audio')c.zIndex=Math.max(...state.clips.filter(o=>o.type==='audio').map(o=>o.zIndex||0))+1
   else c.zIndex=plan.z
   c.startTime=round(plan.start,6)
  }
  // 拖空了的轨收掉；主轨（最下面那条视频轨）空了也留着
  if((audio||src!==0)&&!state.clips.some(o=>(o.type==='audio')===audio&&(o.zIndex||0)===src))shiftTracks(audio,src+1,-1)
  // 分离出来的音频跟着它的视频走（推断：免得音画错位，和 rippleFrom 同一个规矩）
  const delta=c.startTime-before
  if(Math.abs(delta)>1e-9)for(const o of state.clips)if(o.type==='audio'&&(o.linkedVideoClipId===c.id||o.stemForClipId===c.id))o.startTime=clamp(round(o.startTime+delta,6),0,300-o.duration)
  return true
 }
 // 音量线：按住上下拖，增益跟着指针的高度走（不是按位移累加）；没选中的片段也能拖，松手选中它、出右栏；一次拖动记一步撤销
 function volumeDrag(e,id){
  const c=state.clips.find(x=>x.id===id),el=e.target.closest('[data-clip]');if(!c||!el)return
  e.preventDefault();pause();root.setPointerCapture(e.pointerId)
  const bottom=el.getBoundingClientRect().bottom,strip=el.closest('.sc-audio-track')?26:18,before=c.decibel||0,y0=e.clientY
  let moved=false
  const move=ev=>{if(!moved&&Math.abs(ev.clientY-y0)<2)return;if(!moved){remember();moved=true;dragging=true;dragView={volume:c.id}}c.decibel=round(volumeDb(clamp((bottom-ev.clientY)/strip,0,1)),2);drawTimeline();syncPreview();if(inspector==='clip'&&selected===c.id){const input=root.querySelector('[data-field=decibel]');if(input)input.value=c.decibel.toFixed(1)}}
  const up=ev=>{root.removeEventListener('pointermove',move);root.removeEventListener('pointerup',up);root.removeEventListener('pointercancel',up);dragView=null
   if(moved&&(ev.type==='pointercancel'||c.decibel===before)){c.decibel=before;history.pop()}else if(moved)dirty()
   selected=c.id;selectedCue=null;selectedJunction=null;expandPreview();inspector='clip';drawTimeline();drawInspector();drawSelection();syncPreview(true);setTimeout(()=>dragging=false,0)}
  root.addEventListener('pointermove',move);root.addEventListener('pointerup',up);root.addEventListener('pointercancel',up)
 }
 // 向左裁剪在主轨上：片段留在原起点、后面补位、播放头跳到片段起点；向右裁剪：后面补位、播放头不动。别的轨不磁吸，照旧留空隙
 function split(action){const c=current();if(!c||time<=c.startTime+.04||time>=c.startTime+c.duration-.04){message('请将播放头放在所选片段内部');return}const d=time-c.startTime,main=onMain(c),end=c.startTime+c.duration;mutate(()=>{if(action==='split'){const right={...copy(c),id:crypto.randomUUID(),startTime:time,sourceOffset:c.sourceOffset+d*clipSpeed(c),duration:c.duration-d};delete right.transitionIn;c.duration=d;state.clips.push(right);selected=right.id}else if(action==='trim-left'){c.sourceOffset+=d*clipSpeed(c);c.duration-=d;if(main){rippleFrom(end,-d,c);time=c.startTime}else c.startTime=time}else{c.duration=d;if(main)rippleFrom(end,d-(end-c.startTime),c)}})}
 // 删掉主轨上的片段，后面的段前移补位；选中清空
 function remove(){const c=current();if(!c)return;mutate(()=>{const end=c.startTime+c.duration;state.clips=state.clips.filter(x=>x.id!==c.id);if(onMain(c))rippleFrom(end,-c.duration);selected=null;time=Math.min(time,total())})}
 // 粘贴：主轨上插到播放头所在那段的起点、后面整体顺延，播放头跳到新段起点并选中它；
 // 播放头落在空隙里就插在播放头处，过了主轨末尾就接在末尾。别的轨照旧贴在播放头处
 function paste(){
  const src=clipboards;if(!src)return
  if(state.clips.length>=60){message('时间线已达到60片段上限');return}
  const c={...copy(src),id:crypto.randomUUID()};delete c.transitionIn
  if(onMain(src)){
   const main=state.clips.filter(onMain),end=Math.max(0,...main.map(o=>o.startTime+o.duration))
   const under=main.find(o=>time>=o.startTime-1e-6&&time<o.startTime+o.duration-1e-6)
   const at=under?under.startTime:Math.min(time,end)
   if(end+c.duration>300.001){message('片段不能超出 300 秒时间线');return}
   mutate(()=>{rippleFrom(at,c.duration);c.startTime=round(at,6);state.clips.push(c);selected=c.id;selectedCue=null;selectedJunction=null;time=c.startTime})
   return
  }
  mutate(()=>{c.startTime=clamp(time,0,300-c.duration);state.clips.push(c);selected=c.id;selectedCue=null;selectedJunction=null})
 }
 function removeCue(id){mutate(()=>{cues=cues.filter(c=>c.id!==id);if(selectedCue===id)selectedCue=null})}
 // 缩放以播放头为锚：缩放前后播放头在视口里的横坐标不变（scrollX += 播放头秒数 × 每秒像素的变化量）
 function zoom(value){
  const next=clamp(value,SCALE.min,SCALE.max),before=scroll.scrollLeft,old=scale
  scale=next;root.querySelector('.sc-tools-right input').value=toSlider(scale);drawTimeline()
  scroll.scrollLeft=Math.max(0,before+time*(next-old));viewChanged()
 }
 async function close(){if(closing)return;if(stemBusy){message('正在保存分离任务，请稍候');return}if(exporting){message('正在导出，请等待完成或取消导出');return}closing=true;pause();if(liveEdit){liveEdit=false;editing=true}await save();if(!saveError)await saveView();if(saveError){closing=false;message('修改尚未保存，请点击保存状态重试');return}closed=true;clearTimeout(viewTimer);audioCtx?.close().catch(()=>{});if(document.fullscreenElement===previewContainer)document.exitFullscreen?.().catch(()=>{});cancelAnimationFrame(anchorFrame);lifecycle.abort();clearTimeout(saveTimer);for(const p of mediaPlayers.values()){p.pause();p.src=''}for(const v of videoPlayers.values()){v.pause();v.removeAttribute('src');v.load()}overlay.destroy();for(const url of objectUrls)URL.revokeObjectURL(url);root.remove();active=null;before?.focus?.({preventScroll:true});bridge.closed?.()}
 const exportButton=root.querySelector('[data-action=export]');exportButton.setAttribute('aria-haspopup','dialog');exportButton.setAttribute('aria-expanded','false')
 let exportLeaveTimer=0
 function dismissExport(){if(exporting)return;root.querySelector('.sc-export-panel')?.remove();root.querySelector('.sc-export-menu')?.remove();exportButton.setAttribute('aria-expanded','false')}
 function exportMenu(){
  clearTimeout(exportLeaveTimer);if(exportButton.disabled||root.querySelector('.sc-export-panel')||root.querySelector('.sc-export-menu'))return
  const menu=document.createElement('div');menu.className='sc-export-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label',((window.popT?window.popT("workflow:exportLocation"):"导出位置")))
  const off=noVisibleVideo()?' aria-disabled="true"':''
  menu.innerHTML=("<div class=\"sc-export-caption\">" + (window.popH?window.popH("workflow:exportLocation"):"导出位置") + "</div><button role=\"menuitem\" data-location=\"local\"")+off+'>'+icon('download')+'导出到本地</button><button role="menuitem" data-location="canvas"'+off+'>'+icon('screen')+'导出到画布</button>'
  root.append(menu);exportButton.setAttribute('aria-expanded','true');menu.onpointerenter=()=>clearTimeout(exportLeaveTimer);menu.onpointerleave=()=>{exportLeaveTimer=setTimeout(dismissExport,120)}
  menu.onclick=e=>{const b=e.target.closest('[data-location]');if(b&&b.getAttribute('aria-disabled')!=='true')exportPanel(b.dataset.location)}
  menu.addEventListener('keydown',e=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault();e.stopPropagation();const opts=[...menu.querySelectorAll('button')],i=opts.indexOf(document.activeElement);opts[e.key==='Home'?0:e.key==='End'?opts.length-1:(i+(e.key==='ArrowUp'?-1:1)+opts.length)%opts.length]?.focus()})
 }
 exportButton.onpointerenter=exportMenu;exportButton.onpointerleave=()=>{exportLeaveTimer=setTimeout(()=>{if(!root.querySelector('.sc-export-panel'))dismissExport()},120)}
 root.addEventListener('pointerdown',e=>{if(!e.target.closest('.sc-export-panel,.sc-export-menu,[data-action=export]'))dismissExport()})
 function exportPanel(location='canvas'){
  clearTimeout(exportLeaveTimer);dismissExport();exportButton.setAttribute('aria-expanded','true')
  const panel=document.createElement('div');panel.className='sc-export-panel';panel.setAttribute('role','dialog');panel.setAttribute('aria-label',((window.popT?window.popT("workflow:exportSettings"):"导出设置")))
  // 分辨率每次默认 1080P
  const values={location,resolution:'1080P',format:bridge.node.params.cutExportFormat||'MP4'}
  const choices={location:[['local','本地'],['canvas','画布']],resolution:['480P','720P','1080P'].map(v=>[v,v]),format:[['MP4','MP4'],['WEBM','WEBM']]}
  const field=(key,label)=>'<div class="sc-export-row"><span>'+esc(uiLabel(label))+'</span><div class="sc-export-select"><button class="sc-select-trigger" data-export-field="'+key+'" aria-label="'+esc(uiLabel(label))+'" aria-haspopup="listbox" aria-expanded="false"><span>'+choices[key].find(v=>v[0]===values[key])[1]+'</span>'+icon('chevron')+'</button></div></div>'
  panel.innerHTML=("<h3>" + (window.popH?window.popH("workflow:exportSettings"):"导出设置") + "</h3>")+field('location','位置')+'<div class="sc-divider"></div>'+field('resolution','清晰度')+field('format','格式')+("<p data-export-status role=\"status\" hidden></p><div class=\"sc-export-actions\"><button class=\"sc-btn\" data-export-cancel>" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button><button class=\"sc-btn sc-invert\" data-export-confirm>" + (window.popH?window.popH("workbench:confirm"):"确认") + "</button></div>")
  const closeChoices=()=>{panel.querySelector('.sc-export-options')?.remove();panel.querySelectorAll('[data-export-field]').forEach(b=>b.setAttribute('aria-expanded','false'))}
  panel.addEventListener('click',e=>{const trigger=e.target.closest('[data-export-field]');if(!trigger||exporting)return;const was=trigger.getAttribute('aria-expanded')==='true';closeChoices();if(was)return;const key=trigger.dataset.exportField,list=document.createElement('div');list.className='sc-export-options';list.setAttribute('role','listbox');list.setAttribute('aria-label',trigger.getAttribute('aria-label'));list.innerHTML=choices[key].map(([value,label])=>'<button role="option" aria-selected="'+(values[key]===value)+'" data-value="'+value+'">'+label+(values[key]===value?icon('check'):'')+'</button>').join('');trigger.parentElement.append(list);trigger.setAttribute('aria-expanded','true');list.onclick=ev=>{const option=ev.target.closest('[data-value]');if(!option)return;values[key]=option.dataset.value;trigger.querySelector('span').textContent=option.textContent;closeChoices();trigger.focus({preventScroll:true})}})
  panel.addEventListener('keydown',e=>{const list=panel.querySelector('.sc-export-options');if(e.key==='Escape'){e.stopPropagation();if(list){const trigger=panel.querySelector('[aria-expanded=true]');closeChoices();trigger?.focus()}else if(!exporting){dismissExport();exportButton.focus()}e.preventDefault()}if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){const opts=[...(list||panel).querySelectorAll(list?'[role=option]':'[data-export-field]')];const i=opts.indexOf(document.activeElement);opts[e.key==='Home'?0:e.key==='End'?opts.length-1:(i+(e.key==='ArrowUp'?-1:1)+opts.length)%opts.length]?.focus();e.preventDefault();e.stopPropagation()}})
  root.append(panel);panel.querySelector('[data-export-field]')?.focus();panel.querySelector('[data-export-cancel]').onclick=async()=>{if(exporting){try{await bridge.cancel();message('已请求取消导出')}catch(e){message(e.message||'取消请求失败，请重试')}}else{dismissExport();exportButton.focus()}}
  panel.querySelector('[data-export-confirm]').onclick=async()=>{
   if(exporting||stemBusy)return
   if(noVisibleVideo()){const s=panel.querySelector('[data-export-status]');s.hidden=false;s.textContent=((window.popT?window.popT("workflow:hiddenVideoTracks"):"视频轨全隐藏，先显示一条"));return}
   exporting=true;syncTransport();pause();closeChoices();await save();if(saveError){exporting=false;syncTransport();return}
   panel.querySelectorAll('[data-export-field],[data-export-confirm]').forEach(b=>b.disabled=true)
   const status=panel.querySelector('[data-export-status]');status.hidden=false;status.textContent=((window.popT?window.popT("workflow:preparingExport"):"正在准备导出…"));const progress=document.createElement('progress');progress.removeAttribute('value');progress.setAttribute('aria-label',((window.popT?window.popT("workflow:exporting"):"正在导出")));panel.insertBefore(progress,status)
   try{const result=await bridge.export({timeline:serialize(),resolution:values.resolution,format:values.format,onStatus:text=>status.textContent=text});if(values.location==='local'){const a=document.createElement('a');a.href=result.url;a.download=(bridge.node.name||'智能剪辑')+'.'+values.format.toLowerCase();a.click()}status.textContent=values.location==='local'?((window.popT?window.popT("workflow:exportDownloaded"):"导出完成，已开始下载；副本已保存到画布")):((window.popT?window.popT("workflow:exportSaved"):"导出完成，已保存到画布"));message('导出完成');const confirm=panel.querySelector('[data-export-confirm]');confirm.textContent=((window.popT?window.popT("workflow:complete"):"完成"));confirm.disabled=false;confirm.onclick=()=>{dismissExport();exportButton.focus()}}
   catch(error){status.textContent=error.message||((window.popT?window.popT("workflow:exportFailed"):"导出失败，请重试"));panel.querySelectorAll('[data-export-field],[data-export-confirm]').forEach(b=>b.disabled=false)}
   finally{progress.remove();exporting=false;syncTransport()}
  }
 }
 root.addEventListener('click',async event=>{
  const b=event.target.closest('button');if(b?.disabled)return
  const action=b?.dataset.action
  if(stemBusy&&action){message('正在保存分离任务，请稍候');return}
  const waveRetry=event.target.closest('[data-wave-retry]');if(waveRetry){const source=sources.find(s=>s.nodeId===waveRetry.dataset.waveRetry);if(source?.waveError)queueWave(source);return}
  if((loading||missing.length)&&action&&!['close','close-inline','play','fs-play','fullscreen','exit-fullscreen','preview-layout','library-toggle','zoom-in','zoom-out','snap','close-inspector'].includes(action)){message(loading?'素材正在读取，请稍候':'请先点击读取状态重试失败素材');return}
  if((exporting||closing)&&action&&!['close','fullscreen','exit-fullscreen'].includes(action)){message('导出期间暂不能编辑时间线');return}
  if(action==='close'||action==='close-inline')return close()
  if(action==='preview-layout'){if(!bridge.previewBounds)return;previewExpanded=!previewExpanded;if(!previewExpanded){inspector='';drawInspector();dismissExport()}syncPreviewLayout();resizePreview();return}
  if(action==='play'||action==='fs-play')return play()
  if(action==='undo'&&history.length){future.push(snapshot());restore(history.pop())}
  if(action==='redo'&&future.length){history.push(snapshot());restore(future.pop())}
  if(['split','trim-left','trim-right'].includes(action))split(action)
  if(action==='delete')remove()
  if(action==='text'){expandPreview();const prev=currentCue()?.role==='text'?currentCue():cues.filter(c=>c.role==='text').at(-1),cue=addCue('text',time,undefined,prev);if(cue){inspector='text';styleTab='layout';drawInspector();drawTimeline()}}
  // 「添加字幕」一下就在播放头处建一条，右栏直接是这条的样式页；面板开着时再点是收起
  // 布局 A：字幕列表搬到了左栏，左栏同时切到「字幕」页签（收起着就展开），回列表照旧是点一下「字幕」
  if(action==='subtitle'){expandPreview();if(inspector==='subtitle')inspector='';else{const cue=addCue('caption',time);inspector='subtitle';subtitleTab=cue?'style':'list';openLibrary('subtitle',!matchMedia('(max-width:700px)').matches)}drawInspector();drawTimeline()}
  // 布局 A：「添加转场」不再弹库，改成把左栏切到「转场」页签（收起着就展开）；右栏照旧开 / 关转场设置
  if(action==='transition'){expandPreview();inspector=inspector===action?'':action;openLibrary('transition');drawInspector();drawTimeline()}
  if(action==='library-toggle')setLibrary(null,!libraryCollapsed,true)
  if(b?.dataset.libraryTab){if(b.dataset.libraryTab!==libraryTab)presetSearch='';setLibrary(b.dataset.libraryTab,false,libraryCollapsed)}
  if(action==='close-inspector'){inspector='';drawInspector();drawTimeline()}
  // 吸附开着时按钮写「关闭吸附」
  if(action==='snap'){snap=!snap;b.setAttribute('aria-pressed',snap);b.title=snap?((window.popT?window.popT("workflow:snapOff"):"关闭吸附")):((window.popT?window.popT("workflow:snapping"):"吸附"));b.setAttribute('aria-label',b.title)}
  if(action==='zoom-out')zoom(scale/SCALE.step);if(action==='zoom-in')zoom(scale*SCALE.step)
  if(action==='fullscreen'||action==='exit-fullscreen'){if(document.fullscreenElement)document.exitFullscreen();else if(action==='fullscreen')previewContainer.requestFullscreen?.().catch(()=>message('当前浏览器不支持全屏预览'))}
  if(action==='export'){expandPreview();exportMenu();root.querySelector('.sc-export-menu button')?.focus()}
  if(action==='video-track-hide'||action==='video-track-mute'||action==='audio-track-hide'||action==='audio-track-mute'){const z=Number(b.dataset.z),key={'video-track-hide':'videoTrackHiddenPerTrack','video-track-mute':'videoAudioMutedPerTrack','audio-track-hide':'audioTrackHiddenPerTrack','audio-track-mute':'audioTrackMutedPerTrack'}[action];mutate(()=>{const list=Array.from({length:Math.max(z+1,state[key].length)},(_,i)=>state[key][i]===true);list[z]=!list[z];while(list.length&&!list.at(-1))list.pop();state[key]=list})}
  if(action==='text-track-hide'){const n=Number(b.dataset.trackIndex),list=cues.filter(c=>c.role==='text'&&c.track===n),hide=!list.every(c=>c.trackHidden);mutate(()=>{for(const c of cues)if(c.role==='text'&&c.track===n){if(hide)c.trackHidden=true;else delete c.trackHidden}})}
  if(action==='captions-toggle')mutate(()=>{subtitlesHidden=!subtitlesHidden})
  if(action==='font')fontMenu()
  // 预设行：左栏切到这类的预设画廊（文字 → 「文字」页签，字幕 → 「字幕」页签的「样式」），光标进搜索框
  if(action==='presets'){const cue=currentCue();if(cue){presetSearch='';if(cue.role==='caption')subtitleTab='style';openLibrary(cue.role==='text'?'text':'subtitle');drawInspector();drawTimeline();root.querySelector('.sc-library [data-preset-search]')?.focus({preventScroll:true})}}
  if(b?.dataset.presetTab){presetTab=b.dataset.presetTab;drawInspector()}
  if(b?.dataset.preset){const cue=currentCue(),p=cue&&presetsFor(cue.role).find(p=>p.id===b.dataset.preset);if(p){const next=applyPreset(cue,p,H);void loadFont(next.style.text.fontFamily).then(()=>{if(!closed){overlayDirty=true;syncPreview()}}).catch(()=>{});mutate(()=>{cues=cues.map(c=>c.id===cue.id?next:c)})}}
  if(b?.dataset.sectionToggle){const k=b.dataset.sectionToggle;if(collapsedSections.has(k))collapsedSections.delete(k);else collapsedSections.add(k);drawInspector()}
  // 页签是锚点：滚到那一段，滚动期间先不让页签跟着滚动位置跳
  if(b?.dataset.styleTab){styleTab=b.dataset.styleTab;root.querySelectorAll('[data-style-tab]').forEach(x=>x.setAttribute('aria-selected',String(x===b)));const scroller=root.querySelector('.sc-style-scroll'),sec=scroller?.querySelector('[data-section="'+styleTab+'"]');if(sec){spyHold=performance.now()+400;scroller.scrollTop=sec.offsetTop}}
  // 应用到所有：生效，不出提示
  if(action==='apply-all'){const cue=currentCue();if(cue)mutate(()=>{cues=applyStyleToAll(cues,cue)})}
  // 左栏「字幕」页签里的 字幕 / 样式：点「样式」右栏同时出样式页（原来就是这一下出样式页）
  if(b?.dataset.subtitleTab){subtitleTab=b.dataset.subtitleTab;if(subtitleTab==='style'&&cues.some(c=>c.role==='caption'))inspector='subtitle';drawInspector()}
  // 新建字幕 / 在后面新增：建好就跳到新那条的样式页
  if(action==='add-subtitle'){const cue=addCue('caption',time);if(cue){inspector='subtitle';subtitleTab='style';openLibrary('subtitle');drawInspector();drawTimeline()}}
  if(b?.dataset.cueAfter){event.stopPropagation();const prev=cues.find(c=>c.id===b.dataset.cueAfter);if(prev){const cue=addCue('caption',prev.start+prev.duration,prev.track);if(cue){inspector='subtitle';subtitleTab='style';seek(cue.start);drawInspector()}}return}
  if(b?.dataset.removeCue){event.stopPropagation();removeCue(b.dataset.removeCue);return}
  // ▲▼ 步长：倍数 0.01、时长 0.1 秒、音量 0.5 dB
  if(b?.dataset.stepField){const input=root.querySelector('[data-field="'+b.dataset.stepField+'"]'),c=current();if(input&&c){const f=b.dataset.stepField,base=f==='speed'?clipSpeed(c):f==='duration'?c.duration:c.decibel||0,step=f==='speed'?.01:f==='decibel'?.5:.1;input.value=String(round(clamp(base+Number(b.dataset.step)*step,Number(input.min),Number(input.max)),2));editField(input)}}
  if(action==='transition-minus'||action==='transition-plus'){const c=junctionClip();if(c)setTransitionDuration(round(c.transitionIn.duration+(action==='transition-plus'?.1:-.1),1))}
  if(b?.dataset.transition)setTransition(b.dataset.transition)
  if(action==='remove-transition')removeTransition()
  const junction=event.target.closest('[data-junction]');if(junction&&!dragging){expandPreview();selectedJunction=junction.dataset.junction;selected=null;selectedCue=null;inspector='transition';drawInspector();drawTimeline();const c=junctionClip();if(c)seek(c.startTime);return}
  const row=event.target.closest('.sc-cue-row');if(row&&!b){if(dragging)return;const cue=cues.find(c=>c.id===row.dataset.selectCue);if(cue){selected=null;selectedJunction=null;selectedCue=cue.id;inspector='subtitle';seek(cue.start);drawTimeline();if(event.target.closest('textarea')){root.querySelectorAll('.sc-cue-row').forEach(r=>r.setAttribute('aria-selected',String(r===row)));libraryHtml='';drawInspector(true)}else drawInspector()}return}
  const c=event.target.closest('[data-clip]');if(c&&!dragging){select(c.dataset.clip);expandPreview();inspector='clip';drawInspector();drawTimeline()}
 })
 // 转场卡悬停：挂上动图从头播，移开换回第一帧
 root.addEventListener('pointerover',e=>{const card=e.target.closest('.sc-transition-card');if(!card||card.contains(e.relatedTarget))return;const img=card.querySelector('img[data-anim]');img.src='/director/smart-cut-'+img.dataset.anim+'.webp';img.hidden=false})
 root.addEventListener('pointerout',e=>{const card=e.target.closest('.sc-transition-card');if(!card||card.contains(e.relatedTarget))return;const img=card.querySelector('img[data-anim]');img.hidden=true;img.removeAttribute('src')})
 const stemPanel=document.createElement('div');stemPanel.className='sc-stem-jobs';stemPanel.setAttribute('aria-label',((window.popT?window.popT("workflow:audioSeparationTask"):"音源分离任务")));root.append(stemPanel)
 function stemReason(){
  const c=current(),source=sources.find(s=>s.nodeId===c?.sourceNodeId)
  return stemBusy?'正在保存任务，请稍候':loading||missing.length?'素材尚未读取完成':!bridge.stems?'当前入口未提供音源分离服务':stemAvailable===null?'正在检查音源分离服务':!stemAvailable?'音源分离服务暂不可用':!source?.audioReady?'正在检查素材音轨':!source.hasAudio?'该素材没有音轨':stemJobs.some(j=>j.nodeId===c?.sourceNodeId&&['queued','running'].includes(j.status))?'该素材正在分离，请稍候':''
 }
 function refreshStemMenu(){for(const b of root.querySelectorAll('[data-stem-pick]')){const reason=stemReason();b.disabled=!!reason;b.title=reason}}
 function drawStemJobs(){
  stemPanel.innerHTML=stemJobs.filter(j=>!bridge.stems?.applied.has(j.id)).map(j=>{const active=['queued','running'].includes(j.status),error=stemErrors.get(j.id)||j.message,label=j.pick==='vocals'?'人声':'背景音';return '<div class="sc-stem-job" data-stem-job="'+esc(j.id)+'"><span role="status">'+esc(active?label+'分离处理中…':error|| (j.status==='done'?label+'已生成，准备回填':j.status==='cancelled'?'已取消'+label+'分离':label+'分离失败'))+'</span>'+(active?("<button data-stem-action=\"cancel\">" + (window.popH?window.popH("workbench:cancel"):"取消") + "</button>"):'<button data-stem-action="retry">'+(j.status==='done'?'重试回填':'重试')+("</button><button data-stem-action=\"dismiss\">" + (window.popH?window.popH("workflow:ignore"):"忽略") + "</button>"))+'</div>'}).join('');refreshStemMenu()
 }
 async function submitStem(pick,retry=false,clip=current()){
  if(stemBusy||!clip||!bridge.stems)return
  stemBusy=true;pause();syncTransport();root.querySelector('.sc-context')?.remove()
  try{await save();if(saveError)throw saveError;const job=await bridge.stems.start(copy(clip),pick,retry);if(!closed){stemJobs=stemJobs.filter(j=>j.id!==job.id).concat(job);drawStemJobs()}}catch(e){message(e.message||'提交结果未确认，请重试查询；相同任务不会重复生成')}finally{stemBusy=false;syncTransport();refreshStemMenu()}
 }
 async function applyStem(job){
  stemBusy=true;pause();syncTransport()
  try{
   await save();if(saveError)throw saveError;if(closed)return
   const source=await readMetadata(bridge.stems.output(job),signal);if(closed)return
   const next=stemTimeline(serialize(),job,source)
   await bridge.stems.commit(job,next,source);if(closed)return
   const entry=snapshot();entry.state.sourceNodeIds=next.sourceNodeIds;history.push(entry);future=[]
   if(!sources.some(s=>s.nodeId===source.nodeId))sources.push({...source,hasAudio:true,audioReady:true})
   state=normalize(next);overlayDirty=true;queueWave(sources.find(s=>s.nodeId===source.nodeId));drawTimeline();drawInspector();syncPreview(true);message('已回填'+(job.pick==='vocals'?'人声':'背景音')+'，保留片段裁切与倍速')
  }catch(e){if(!closed)stemErrors.set(job.id,e.message||'回填失败，请重试')}finally{stemBusy=false;if(!closed){syncTransport();drawStemJobs()}}
 }
 async function pollStemJobs(){
  if(!bridge.stems||closed||closing||stemPolling||stemBusy||loading||exporting)return
  stemPolling=true
  try{const result=await bridge.stems.list();if(closed)return;stemAvailable=result.available;const latest=new Map();for(const j of result.jobs.filter(j=>j.timeline?.nodeId===bridge.node.id).sort((a,b)=>a.createdAt-b.createdAt))latest.set(j.timeline.clipId+':'+j.pick,j);stemJobs=[...latest.values()].filter(j=>!bridge.stems.applied.has(j.id));drawStemJobs();
   for(const job of stemJobs){if(closed||closing||stemBusy||exporting)break;if(job.status==='done'&&!stemErrors.has(job.id)&&!bridge.stems.applied.has(job.id))await applyStem(job)}
  }catch{if(!closed){stemAvailable=null;refreshStemMenu()}}finally{stemPolling=false}
 }
 stemPanel.onclick=async e=>{e.stopPropagation();const button=e.target.closest('[data-stem-action]'),job=stemJobs.find(j=>j.id===button?.closest('[data-stem-job]')?.dataset.stemJob);if(!job||stemBusy)return;const action=button.dataset.stemAction;
  if(action==='retry'&&job.status==='done'){stemErrors.delete(job.id);await pollStemJobs();return}
  if(action==='retry'){const clip=state.clips.find(c=>c.id===job.timeline.clipId);if(!clip){message('原片段已删除，请忽略此任务');return}await submitStem(job.pick,true,clip);return}
  stemBusy=true;syncTransport();try{if(action==='cancel')await bridge.stems.cancel(job);else{await save();if(saveError)throw saveError;await bridge.stems.commit(job,null,null)}}catch(error){message(error.message)}finally{stemBusy=false;syncTransport();await pollStemJobs()}
 }
 const stemTimer=setInterval(pollStemJobs,3000);signal.addEventListener('abort',()=>clearInterval(stemTimer),{once:true})
 root.addEventListener('contextmenu',e=>{
  const clip=e.target.closest('[data-clip]');if(!clip)return;e.preventDefault();e.stopPropagation();if(exporting||closing||stemBusy)return;select(clip.dataset.clip);expandPreview();inspector='clip';drawInspector();root.querySelector('.sc-context')?.remove()
  const c=current(),menu=document.createElement('div');menu.className='sc-context';menu.setAttribute('role','menu');menu.setAttribute('aria-label',((window.popT?window.popT("workflow:clipActions"):"片段操作")))
  menu.innerHTML='<div class="sc-stem-parent"><button role="menuitem" data-context="stems" aria-haspopup="menu" aria-expanded="false"><span>人声分离</span><span>›</span></button><div class="sc-stem-submenu" role="menu" aria-label="人声分离" hidden><button role="menuitem" data-stem-pick="vocals">仅保留人声</button><button role="menuitem" data-stem-pick="background">仅保留背景音</button></div></div><button role="menuitem" data-context="detach" '+(c.type==='audio'?'disabled':'')+(">音视频分离</button><button role=\"menuitem\" class=\"sc-context-delete\" data-context=\"delete\">" + (window.popH?window.popH("workbench:delete"):"删除") + "</button>")
  root.append(menu);menu.style.left=clamp(e.clientX,8,innerWidth-menu.offsetWidth-8)+'px';menu.style.top=clamp(e.clientY,8,innerHeight-menu.offsetHeight-8)+'px'
  const submenu=menu.querySelector('.sc-stem-submenu'),parent=menu.querySelector('[data-context=stems]')
  const openSub=()=>{refreshStemMenu();submenu.hidden=false;parent.setAttribute('aria-expanded','true');const r=menu.getBoundingClientRect();submenu.style.left=(r.right+submenu.offsetWidth+4>innerWidth?-submenu.offsetWidth-4:menu.offsetWidth-4)+'px';submenu.style.top=Math.min(0,innerHeight-r.top-submenu.offsetHeight-8)+'px'}
  const closeSub=()=>{submenu.hidden=true;parent.setAttribute('aria-expanded','false')}
  menu.querySelector('.sc-stem-parent').onpointerenter=openSub;menu.querySelector('.sc-stem-parent').onpointerleave=closeSub
  menu.onclick=ev=>{const button=ev.target.closest('button');if(!button||button.disabled)return;ev.stopPropagation();if(button.dataset.stemPick){void submitStem(button.dataset.stemPick);return}const action=button.dataset.context;if(action==='stems'){openSub();return}menu.remove();if(action==='delete')remove();if(action==='detach'){const source=sources.find(s=>s.nodeId===c.sourceNodeId);if(!source?.audioReady){message('正在检查音轨，请稍候');return}if(!source.hasAudio){message('该素材没有可分离的音轨');return}if(state.clips.length>=60){message('时间线已达到60片段上限');return}const zIndex=Array.from({length:8},(_,i)=>i).find(i=>!state.clips.some(a=>a.type==='audio'&&(a.zIndex||0)===i&&a.startTime<c.startTime+c.duration&&c.startTime<a.startTime+a.duration));if(zIndex===undefined){message('音频轨道已满');return}mutate(()=>{const a={...copy(c),id:crypto.randomUUID(),type:'audio',zIndex,linkedVideoClipId:c.id,transform:[[1,0,0],[0,1,0]]};delete a.transitionIn;delete a.embedAudioMuted;delete a.width;delete a.height;state.clips.push(a);c.embedAudioMuted=true})}}
  menu.addEventListener('keydown',ev=>{ev.stopPropagation();const inSub=submenu.contains(document.activeElement);if(ev.key==='Escape'||ev.key==='ArrowLeft'&&inSub){ev.preventDefault();if(!submenu.hidden){closeSub();parent.focus()}else{menu.remove();root.focus()}return}if(ev.key==='ArrowRight'&&document.activeElement===parent){ev.preventDefault();openSub();submenu.querySelector('button:not(:disabled)')?.focus();return}if(['ArrowDown','ArrowUp','Home','End'].includes(ev.key)){const buttons=[...(inSub?submenu:menu).querySelectorAll('button:not(:disabled)')].filter(b=>inSub||!submenu.contains(b)),i=buttons.indexOf(document.activeElement);buttons[ev.key==='Home'?0:ev.key==='End'?buttons.length-1:(i+(ev.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();ev.preventDefault()}if(ev.key==='Tab'){closeSub();menu.remove();root.focus();ev.preventDefault()}});parent.focus();refreshStemMenu()
 })
 root.addEventListener('pointerdown',e=>{if(!e.target.closest('.sc-font-menu,[data-action=font]'))root.querySelector('.sc-font-menu')?.remove();if(!e.target.closest('.sc-context'))root.querySelector('.sc-context')?.remove()})
 root.addEventListener('dblclick',e=>{const clip=e.target.closest('[data-clip]');if(clip){expandPreview();selected=clip.dataset.clip;selectedJunction=null;inspector='clip';drawInspector()}})
 root.querySelector('.sc-tools-right input').oninput=e=>zoom(fromSlider(Number(e.target.value)))
 // 滚轮：竖着滚 = 横向滚时间线，按着 Shift 也一样；Ctrl/⌘ + 滚轮 = 缩放，每一下 ×1.04、以播放头为锚
 scroll.addEventListener('wheel',e=>{
  if(e.ctrlKey||e.metaKey){e.preventDefault();if(e.deltaY)zoom(e.deltaY<0?scale*SCALE.step:scale/SCALE.step);return}
  if(Math.abs(e.deltaX)>=Math.abs(e.deltaY))return
  e.preventDefault();scroll.scrollLeft+=e.deltaY
 },{passive:false,signal})
 scroll.addEventListener('scroll',viewChanged,{passive:true,signal})
 // 快捷键。焦点在剪辑台里时走 root 上这一条；点过接点块、进过全屏以后焦点会掉到 body，那时由 document 捕获阶段那条转进来
 // （焦点在 body 也照样响应）。别的输入框（画布上的）里的键不碰
 function onKey(e){
  if(e.isComposing||e.keyCode===229)return
  if(e.key==='Tab'&&previewExpanded){const list=[...root.querySelectorAll('button,input,textarea,select,[tabindex="0"]')].filter(el=>!el.disabled&&el.getBoundingClientRect().width),first=list[0],last=list.at(-1);if(!root.contains(document.activeElement)){e.preventDefault();first?.focus()}else if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}e.stopPropagation();return}
  // Esc：全屏时只退全屏、导出弹层开着只关弹层，其余直接关剪辑台（右栏开着也关）
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(document.fullscreenElement===previewContainer){document.exitFullscreen?.()}else if(root.querySelector('.sc-export-panel,.sc-export-menu')&&!exporting){dismissExport();exportButton.focus();}else close();return}
  if(exporting||closing||stemBusy){e.preventDefault();e.stopPropagation();return}
  const bar=e.target.closest?.('.sc-scrub');if(bar&&e.target===bar&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();e.stopPropagation();const input=bar.querySelector('input'),step=Number(input.step)||1,dir=['ArrowRight','ArrowUp'].includes(e.key)?1:-1;input.value=String(round(clamp(Number(input.value)+dir*step*(e.shiftKey?10:1),Number(input.min),Number(input.max)),3));input.dispatchEvent(new Event('change',{bubbles:true}));root.querySelector('[data-scrub="'+bar.dataset.scrub+'"]')?.focus();return}
  if(e.target.closest?.('input,textarea,select,[contenteditable=true]')){e.stopPropagation();return}
  e.stopPropagation();const mod=e.ctrlKey||e.metaKey,k=e.key.toLowerCase()
  if(e.code==='Space'){e.preventDefault();play()}
  // Delete：选中的是接点块就只删转场
  if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();if(selectedCue)removeCue(selectedCue);else if(junctionClip())removeTransition();else remove()}
  if(mod&&k==='z'){e.preventDefault();root.querySelector('[data-action='+(e.shiftKey?'redo':'undo')+']').click()}
  if(mod&&k==='y'){e.preventDefault();root.querySelector('[data-action=redo]').click()}
  if(mod&&k==='c'){e.preventDefault();clipboards=current()?copy(current()):null}
  if(mod&&k==='v'&&clipboards){e.preventDefault();paste()}
  if(mod&&(e.key==='='||e.key==='+'||e.code==='Equal'||e.code==='NumpadAdd')){e.preventDefault();zoom(scale*SCALE.step)}
  if(mod&&(e.key==='-'||e.key==='_'||e.code==='Minus'||e.code==='NumpadSubtract')){e.preventDefault();zoom(scale/SCALE.step)}
  if(e.key==='ArrowLeft'){e.preventDefault();pause();seek(time-1/30)}if(e.key==='ArrowRight'){e.preventDefault();pause();seek(time+1/30)}
 }
 root.addEventListener('keydown',onKey)
 document.addEventListener('keydown',e=>{const t=e.target;if(!t||t===document||t===document.body||t===document.documentElement)onKey(e)},{capture:true,signal})
 // 卡片字段：拖滑条、取色、选下拉时实时改预览（一次拖动只记一步撤销）；数字框、色值框在 change 时才落
 function liveCue(el){
  // 字幕的文字在列表行里改，那一行不一定是选中的那条
  const cue=el.dataset.cueText?cues.find(c=>c.id===el.dataset.cueText):currentCue();if(!cue||blocked())return false
  if(el.dataset.cueText){if(!liveEdit){remember();liveEdit=true}cue.text=el.value.slice(0,LIMITS.textLength);overlayDirty=true;syncPreview();const label=inner.querySelector('[data-select-cue="'+CSS.escape(cue.id)+'"] .sc-cue-label');if(label)label.textContent=cue.text;return true}
  const path=el.dataset.cueField,value=readCueValue(el);if(value===undefined)return false
  if(!liveEdit){remember();liveEdit=true}
  writeCue(cue,path,value);overlayDirty=true;syncPreview()
  for(const o of root.querySelectorAll('[data-cue-field="'+path+'"]'))if(o!==el)o.value=o.type==='color'?String(value).toLowerCase():typeof value==='string'?value:el.value
  if(typeof value==='string'){const chip=el.closest('.sc-color-row')?.querySelector('.sc-color-chip');if(chip)chip.style.background=value}
  const bar=el.closest('.sc-scrub');if(bar){const v=Number(el.value),lo=Number(el.min),hi=Number(el.max);bar.querySelector('.sc-scrub-fill').style.width=clamp((v-lo)/(hi-lo)*100,0,100)+'%';bar.setAttribute('aria-valuenow',el.value)}
  return true
 }
 // 滑条行：按下的位置就是数值（按普通滑块算），拖着走、松手存一步
 function scrubDrag(e,bar){
  const input=bar.querySelector('input'),lo=Number(input.min),hi=Number(input.max),step=Number(input.step)||1,r=bar.getBoundingClientRect()
  e.preventDefault();root.setPointerCapture(e.pointerId)
  const set=x=>{input.value=String(round(clamp(Math.round((lo+(x-r.left)/r.width*(hi-lo))/step)*step,lo,hi),3));liveCue(input)}
  set(e.clientX)
  const move=ev=>set(ev.clientX),up=()=>{root.removeEventListener('pointermove',move);root.removeEventListener('pointerup',up);root.removeEventListener('pointercancel',up);if(liveEdit){liveEdit=false;dirty();drawTimeline()}}
  root.addEventListener('pointermove',move);root.addEventListener('pointerup',up);root.addEventListener('pointercancel',up)
 }
 root.addEventListener('change',e=>{
  const el=e.target
  if(exporting||closing||stemBusy){liveEdit=false;drawInspector();return}
  if(el.dataset.field){editField(el);return}
  if(el.dataset.cueText||el.dataset.cueField){
   const ok=liveCue(el)
   if(liveEdit){liveEdit=false;dirty();drawTimeline();if(!el.dataset.cueText)drawInspector()}
   else if(!ok){message(el.dataset.cueField&&/color/i.test(el.dataset.cueField)?'请输入 #RRGGBB 格式的颜色':'请输入有效的数值');drawInspector()}
  }
 })
 root.addEventListener('input',e=>{
  const el=e.target
  if(el.matches('.sc-subtitle-search')){subtitleSearch=el.value;root.querySelectorAll('.sc-cue-row').forEach(r=>r.hidden=!(cues.find(c=>c.id===r.dataset.selectCue)?.text.includes(subtitleSearch)));return}
  if(el.matches('[data-preset-search]')){presetSearch=el.value;const q=presetSearch.trim().toLowerCase();let any=false;root.querySelectorAll('.sc-preset-card').forEach(card=>{const show=(presetTab==='all'||card.dataset.category===presetTab)&&(!q||card.dataset.names.includes(q));card.hidden=!show;any||=show});const none=root.querySelector('.sc-preset-none');if(none)none.hidden=any;return}
  if(el.matches('.sc-fs-progress')){pause();seek(Number(el.value)/1000*total());return}
  if(el.dataset.cueText||(el.dataset.cueField&&(el.type==='range'||el.type==='color'||el.tagName==='SELECT')))liveCue(el)
 })
 root.addEventListener('pointerdown',e=>{e.stopPropagation();if(e.button!==0||exporting||closing||stemBusy)return
  const clipEl=e.target.closest('[data-clip]'),ruler=e.target.closest('.sc-ruler'),resize=e.target.closest('.sc-timeline-resize')
  // 右栏滑条行：点在数字框以外的地方就是拖滑块
  const bar=e.target.closest('.sc-scrub');if(bar&&!e.target.closest('input')){if(!blocked())scrubDrag(e,bar);return}
  // 预览上的选中框和直接点画面
  const selHandle=e.target.closest('[data-corner],[data-edge]')
  if(selHandle){if(!blocked())stageDrag(e,selHandle.dataset.corner||selHandle.dataset.edge);return}
  if(e.target.closest('.sc-preview-stage')){
   if(blocked())return
   // 选中框盖在画面上：框里点到的是另一张文字/字幕卡就改选它，否则拖当前选中的
   const hit=hitTest(e.clientX,e.clientY)
   if(e.target.closest('.sc-selection')&&!(hit?.cue&&hit.cue.id!==selectedCue)){stageDrag(e,'move');return}
   if(hit?.cue){selected=null;selectedJunction=null;selectedCue=hit.cue.id;inspector=hit.cue.role==='text'?'text':'subtitle';if(hit.cue.role==='caption')subtitleTab='style';drawTimeline();drawInspector();drawSelection();stageDrag(e,'move');return}
   if(hit?.clip){selected=hit.clip.id;selectedCue=null;selectedJunction=null;inspector='clip';drawTimeline();drawInspector();drawSelection();stageDrag(e,'move');return}
   if(selected||selectedCue){selected=null;selectedCue=null;drawTimeline();drawSelection();if(inspector==='clip'||inspector==='text')drawInspector()}
   return
  }
  // 文本轨排序：按住拖柄拖到另一条文本轨上松开，两条轨对调
  const grip=e.target.closest('[data-grip]')
  if(grip){if(blocked())return;e.preventDefault();const from=Number(grip.dataset.grip);root.setPointerCapture(e.pointerId)
   const up=ev=>{root.removeEventListener('pointerup',up);root.removeEventListener('pointercancel',up);if(ev.type==='pointercancel')return;const row=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('[data-overlay-track^="text:"]'),to=row?Number(row.dataset.overlayTrack.split(':')[1]):from;if(to!==from)mutate(()=>{for(const c of cues)if(c.role==='text')c.track=c.track===from?to:c.track===to?from:c.track})}
   root.addEventListener('pointerup',up);root.addEventListener('pointercancel',up);return
  }
  const cueEl=e.target.closest('.sc-timeline-cue')
  if(cueEl){
   if(blocked())return
   e.preventDefault();pause();selected=null;selectedJunction=null;selectedCue=cueEl.dataset.selectCue
   const cue=currentCue();if(!cue)return
   // 字幕面板停在列表页时点时间线上的字幕段，右栏留在列表；布局 A 的列表在左栏「字幕」页签
   if(cue.role==='caption'&&!(libraryTab==='subtitle'&&!libraryCollapsed&&subtitleTab==='list'))subtitleTab='style'
   inspector=cue.role==='text'?'text':'subtitle'
   const b=copy(cue),startX=e.clientX,side=e.target.dataset.cueHandle,q=t=>snap?Math.round(t*30)/30:t
   let moved=false;root.setPointerCapture(e.pointerId)
   const move=ev=>{const dx=(ev.clientX-startX)/scale;if(!moved&&Math.abs(ev.clientX-startX)<3)return;if(!moved){remember();moved=true;dragging=true}
    const T=total()
    if(side==='left'){cue.start=clamp(q(b.start+dx),0,b.start+b.duration-.04);cue.duration=b.start+b.duration-cue.start}
    else if(side==='right')cue.duration=clamp(q(b.start+b.duration+dx),b.start+.04,T)-b.start
    else{cue.start=clamp(q(b.start+dx),0,Math.max(0,T-b.duration));const row=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('[data-overlay-track]');if(row){const [role,n]=row.dataset.overlayTrack.split(':');if(role===cue.role)cue.track=Number(n)}}
    cue.start=round(cue.start,3);cue.duration=round(cue.duration,3)
    overlayDirty=true;drawTimeline();syncPreview(true)
   }
   const finish=ev=>{root.removeEventListener('pointermove',move);root.removeEventListener('pointerup',finish);root.removeEventListener('pointercancel',finish)
    if(moved&&ev.type==='pointercancel'){Object.assign(cue,b);history.pop();overlayDirty=true}
    else if(moved){const track=freeTrack(cue.role,cue.start,cue.duration,cue.track,cue.id);if(track===undefined){Object.assign(cue,b);history.pop();overlayDirty=true;message('这个位置的轨道都占满了')}else{cue.track=track;overlayDirty=true;dirty()}}
    else if(time<cue.start||time>=cue.start+cue.duration)seek(cue.start)
    drawTimeline();drawInspector();syncPreview(true);setTimeout(()=>dragging=false,0)
   }
   root.addEventListener('pointermove',move);root.addEventListener('pointerup',finish);root.addEventListener('pointercancel',finish);return
  }
  if(ruler){pause();const set=x=>seek((x-ruler.getBoundingClientRect().left)/scale);set(e.clientX);root.setPointerCapture(e.pointerId);const move=ev=>set(ev.clientX),up=()=>{root.removeEventListener('pointermove',move);root.removeEventListener('pointerup',up)};root.addEventListener('pointermove',move);root.addEventListener('pointerup',up,{once:true});return}
  if(resize){e.preventDefault();const area=root.querySelector('.sc-timeline-area'),y=e.clientY,h=area.offsetHeight;root.setPointerCapture(e.pointerId);const move=ev=>area.style.height=clamp(h+y-ev.clientY,180,innerHeight*.65)+'px',up=()=>{root.removeEventListener('pointermove',move);root.removeEventListener('pointerup',up)};root.addEventListener('pointermove',move);root.addEventListener('pointerup',up,{once:true});return}
  // 点轨道空白处 = 跳播放头（按住拖着走），选中不变
  const lane=e.target.closest('.sc-track')
  if(lane&&!clipEl&&!e.target.closest('button,.sc-track-label')){pause();const left=lane.getBoundingClientRect().left,set=x=>seek((x-left)/scale);set(e.clientX);root.setPointerCapture(e.pointerId);const move=ev=>set(ev.clientX),up=()=>{root.removeEventListener('pointermove',move);root.removeEventListener('pointerup',up)};root.addEventListener('pointermove',move);root.addEventListener('pointerup',up,{once:true});return}
  if(!clipEl||loading||missing.length)return
  // 音量线在片段里面，先认它：没选中的片段也能直接拖
  if(e.target.closest('.sc-volume-line')){if(!blocked())volumeDrag(e,clipEl.dataset.clip);return}
  // 本体：按下去时这段还没选中，这一下只选中、不拖；选中以后再按住才拖得动
  const wasSelected=selected===clipEl.dataset.clip
  e.preventDefault();pause();selected=clipEl.dataset.clip;selectedCue=null;selectedJunction=null;const c=current(),source=sourceOf(c),original=copy(c),startX=e.clientX,handle=e.target.dataset.handle;root.setPointerCapture(e.pointerId);let moved=false
  const body=!handle,frozen=body&&!wasSelected
  // 主轨上拖两端：片段起点不动，后面的段（连同跟着它们的分离音频）补位或让位，主轨不留空隙；别的轨照旧
  const main=!!handle&&onMain(c),oldEnd=original.startTime+original.duration,followers=[]
  if(main){const ids=new Set();for(const o of state.clips)if(o!==c&&onMain(o)&&o.startTime>=oldEnd-1/30){followers.push([o,o.startTime]);ids.add(o.id)}for(const o of state.clips)if(o.type==='audio'&&(ids.has(o.linkedVideoClipId)||ids.has(o.stemForClipId)))followers.push([o,o.startTime])}
  const room=main?300-Math.max(oldEnd,...followers.map(([o,s])=>s+o.duration)):0,shift=d=>{for(const [o,s] of followers)o.startTime=Math.max(0,round(s+d,6))}
  const move=ev=>{const delta=(ev.clientX-startX)/scale;if(frozen||!moved&&Math.abs(ev.clientX-startX)<3&&(!body||Math.abs(ev.clientY-e.clientY)<3))return;if(!moved){remember();moved=true;dragging=true}const rate=clipSpeed(original);if(handle==='left'&&main){const d=clamp(delta,Math.max(-original.sourceOffset/rate,-room),original.duration-.04);c.sourceOffset=original.sourceOffset+d*rate;c.duration=original.duration-d;shift(-d)}else if(handle==='right'&&main){c.duration=clamp(original.duration+delta,.04,Math.min((source.duration-original.sourceOffset)/rate,original.duration+room));shift(c.duration-original.duration)}else if(handle==='left'){const d=clamp(delta,Math.max(-original.sourceOffset/rate,-original.startTime),original.duration-.04);c.startTime=original.startTime+d;c.sourceOffset=original.sourceOffset+d*rate;c.duration=original.duration-d}else if(handle==='right'){c.duration=clamp(original.duration+delta,.04,Math.min((source.duration-original.sourceOffset)/rate,300-original.startTime))}else{dragView={id:c.id,...bodyPlan(c,ev,delta)};drawTimeline();return}drawTimeline();syncPreview(true)}
  // 松手就出右栏「视频」（单击、拖完都一样）。不能等随后那次 click：上面对 root 抓了指针，
  // 真指针点下去 click 的 target 是 root，找不到片段 —— 回归脚本用 el.click() 测不出来
  // 本体：拖动期间 state 没动，松手才按 dragView 落；落完和拖之前一样（原位放回）就不记这步撤销
  const sig=()=>JSON.stringify([state.clips.map(o=>[o.id,o.startTime,o.zIndex,o.transitionIn]),state.videoTrackCount,state.videoTrackHiddenPerTrack,state.videoAudioMutedPerTrack,state.audioTrackHiddenPerTrack,state.audioTrackMutedPerTrack]),before=body?sig():''
  const up=ev=>{root.removeEventListener('pointermove',move);root.removeEventListener('pointerup',up);root.removeEventListener('pointercancel',up);const plan=body?dragView:null;if(body)dragView=null
   if(body&&moved){if(ev?.type!=='pointercancel'&&applyBody(c,plan)&&sig()!==before){dropBrokenTransitions(state.clips);dirty()}else history.pop()}
   else if(moved){dropBrokenTransitions(state.clips);dirty()}if(state.clips.includes(c)){selected=c.id;selectedCue=null;selectedJunction=null;expandPreview();inspector='clip'}drawTimeline();drawInspector();drawSelection();syncPreview(true);setTimeout(()=>dragging=false,0)};root.addEventListener('pointermove',move);root.addEventListener('pointerup',up,{once:true});root.addEventListener('pointercancel',up,{once:true})
 })
 window.addEventListener('beforeunload',e=>{if(editing||saveError||exporting){e.preventDefault();e.returnValue=''}},{signal})
 root.querySelector('[data-action=preview-layout]').hidden=!bridge.previewBounds
 root.focus()
 function initialClips(results){
  let at=0;const clips=[]
  for(let i=0;i<results.length;i++){
   if(!results[i])break
   const source=results[i].source;if(!source)continue
   const audio=source.kind==='audio',duration=Math.min(source.duration,Math.max(0,300-(audio?0:at)))
   if(!clipIds.has(source.nodeId))clipIds.set(source.nodeId,crypto.randomUUID())
   if(duration>=.04){const clip={id:clipIds.get(source.nodeId),sourceNodeId:source.nodeId,type:audio?'audio':'video',startTime:audio?0:at,sourceOffset:0,duration,sourceDuration:source.duration,speed:1,decibel:0,zIndex:0,transform:[[1,0,0],[0,1,0]]};if(!audio&&source.width&&source.height){clip.width=source.width;clip.height=source.height}clips.push(clip)}
   if(!audio)at+=duration
  }
  return clips
 }
 async function initializeSources(){
  if(closed||invalid)return
  loading=true;missing.length=0;saveLabel.textContent=((window.popT?window.popT("workflow:readingAssets"):"正在读取素材…"));syncTransport()
  const known=new Map(sources.map(s=>[s.nodeId,s]))
  const results=await readOrderedSources(bridge.sources,signal,partial=>{
   if(closed)return
   sources.splice(0,sources.length,...partial.filter(r=>r?.source).map(r=>{const source=r.source,old=known.get(source.nodeId);const info=Object.assign(old||{},source,{hasAudio:old?.hasAudio??(source.kind==='audio'||source.hasAudio!==false),strip:source.kind==='audio'?null:source.url+(source.url.includes('?')?'&':'?')+'strip=1'});known.set(source.nodeId,info);return info}))
   if(!hasSavedTimeline)state.clips=initialClips(partial)
   saveLabel.textContent='正在读取素材 '+partial.filter(Boolean).length+' / '+bridge.sources.length
   drawTimeline();syncPreview(true)
  })
  if(closed||signal.aborted)return
  for(const result of results)if(result?.error)missing.push(result.error.message)
  let topologyChanged=false
  const connected=new Set(bridge.connectedSourceIds||bridge.sources.map(s=>s.nodeId))
  if(state.clips.some(c=>connected.has(c.sourceNodeId)&&!sources.some(s=>s.nodeId===c.sourceNodeId)))missing.push('已连接素材暂不可读取，请恢复素材后重新打开')
  if(!missing.length){
   const next=reconcileSources(serialize(),sources)
   if(next.added||next.removed){if(!next.removed){const entry=snapshot();entry.state.sourceNodeIds=next.state.sourceNodeIds;history.push(entry)}else history=[];future=[];message(next.removed?'已移除断开素材的片段并衔接时间线':'已将 '+next.added+' 段新素材追加到时间线末尾')}
   if(next.truncated)message('部分素材超过时间线的时长或片段数量上限')
   // 断开素材会把文字层跟着主轨收拢，这时卡片以收拢后的叠加层为准
   if(next.removed){try{cues=next.state.overlayHtmlInline?parseOverlay(next.state.overlayHtmlInline).cues:[]}catch{}}
   try{state=normalize(next.state)}catch{state=normalize({...next.state,overlayHtmlInline:''})}
   overlayDirty=true;topologyChanged=next.changed
  }
  for(const c of state.clips){const src=sourceOf(c);if(!src){missing.push('时间线引用的素材已缺失');continue}if(c.type==='video'&&!c.width&&src.width&&src.height){c.width=src.width;c.height=src.height}}
  loading=false;time=clamp(time,0,total())
  saveLabel.textContent=missing.length?((window.popT?window.popT("workflow:someAssetsFailed"):"部分素材读取失败，点击重试")):''
  if(missing.length)message(missing.join('；'))
  else if((!hasSavedTimeline&&state.clips.length)||topologyChanged)dirty()
  empty.querySelector('span').textContent=((window.popT?window.popT("workflow:connectVideoFirst"):"先连上视频节点"))
  drawTimeline();syncPreview(true)
  // 上次存下的横向滚动位置（宽度要先画出来才滚得过去）
  if(!viewRestored){scroll.scrollLeft=savedScrollX;viewRestored=true}
  for(const source of sources)queueWave(source)
 }
 // Font and waveform readiness never hold up metadata or timeline entry.
 for(const font of new Set(['Source Han Sans CN',...cues.map(c=>c.style.text.fontFamily)].filter(f=>config.subtitleFonts.includes(f))))void loadFont(font).then(()=>{if(!closed){overlayDirty=true;syncPreview(true)}}).catch(()=>{if(!closed)message('部分字体加载失败，可在字体菜单重试')})
 drawLibrary()
 if(invalid){loading=false;saveLabel.textContent=missing[0];drawTimeline()}
 else await initializeSources();if(!closed)syncPreviewLayout();void pollStemJobs()
 return {close,state:()=>serialize()}
}
