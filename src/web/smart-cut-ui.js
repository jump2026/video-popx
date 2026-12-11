import { config } from './smart-cut-config.js'
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
// 剪辑台工具条和左栏页签的那十二颗：我们自己的 16 视框、1.4 描边、圆头（和 SCP_I / AGT_I 同一套画法），显示尺寸照旧 16
const svg16 = inner => '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>'
const dotted = 'stroke-dasharray="0 2.1"'
const tools16 = {
  // 撤销 / 重做：一支折回来的箭头
  undo: '<path d="M5.6 2.2 2.2 5.6 5.6 9M2.6 5.6h7a4 4 0 0 1 0 8H7"/>',
  redo: '<path d="M10.4 2.2l3.4 3.4L10.4 9M13.4 5.6h-7a4 4 0 0 0 0 8H9"/>',
  // 分割 / 向左裁 / 向右裁：中间一刀，两边各一块片段；要裁掉的那块画成点线
  split: '<path d="M8 1.4v13.2"/><rect x="1.6" y="3.4" width="4.6" height="9.2" rx="1.2"/><rect x="9.8" y="3.4" width="4.6" height="9.2" rx="1.2"/>',
  left: '<path d="M8 1.4v13.2"/><rect x="1.6" y="3.4" width="4.6" height="9.2" rx="1.2" ' + dotted + '/><rect x="9.8" y="3.4" width="4.6" height="9.2" rx="1.2"/>',
  right: '<path d="M8 1.4v13.2"/><rect x="1.6" y="3.4" width="4.6" height="9.2" rx="1.2"/><rect x="9.8" y="3.4" width="4.6" height="9.2" rx="1.2" ' + dotted + '/>',
  // 文字：带衬线脚的 T
  text: '<path d="M2.4 4.4v-2h11.2v2M8 2.4v11.2M5.6 13.6h4.8"/>',
  // 转场：两块三角对顶（前一段收、后一段起）
  transition: '<path d="M2 3v10l6-5zM14 3v10L8 8z"/>',
  // 吸附：马蹄磁铁
  snap: '<path d="M3 1.8v6.4a5 5 0 0 0 10 0V1.8H9.6v6.4a1.6 1.6 0 0 1-3.2 0V1.8zM3 4.6h3.4M9.6 4.6H13"/>',
  // 时间线缩放：放大镜带减号 / 加号
  'zoom-out': '<circle cx="7" cy="7" r="5.2"/><path d="M10.8 10.8l3.4 3.4M4.6 7h4.8"/>',
  'zoom-in': '<circle cx="7" cy="7" r="5.2"/><path d="M10.8 10.8l3.4 3.4M4.6 7h4.8M7 4.6v4.8"/>',
  // 收起 / 展开预览：两支斜箭头往里收、往外放
  'preview-collapse': '<path d="M2 14l4.4-4.4M2.8 9.6h3.6v3.6M14 2 9.6 6.4M13.2 6.4H9.6V2.8"/>',
  'preview-expand': '<path d="M6.4 9.6 2 14M2 10.4V14h3.6M9.6 6.4 14 2M10.4 2H14v3.6"/>',
}
const paths = {
 scissors:'M6 8a3 3 0 1 0 0 .01M6 18a3 3 0 1 0 0 .01M8 10l12 10M8 16L20 4',
 close:'M6 6l12 12M18 6L6 18',chevron:'M8 10l4 4 4-4',check:'M5 12l4 4L19 6',
 screen:'M3 5h18v14H3z',play:'M8 5l11 7-11 7z',pause:'M8 5v14M16 5v14',
 minus:'M5 12h14',plus:'M5 12h14M12 5v14',
 volume:'M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14',
 mute:'M3 9h4l5-4v14l-5-4H3zM16 9l5 6M21 9l-5 6',download:'M12 3v12M7 10l5 5 5-5M4 16v5h16v-5',
 audio:'M4 10v4M8 6v12M12 3v18M16 6v12M20 10v4',layers:'M3 8l9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5',
 mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM6 10v2a6 6 0 0 0 12 0v-2M12 18v4M8 22h8',
 trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
 up:'M7 14l5-5 5 5',down:'M7 10l5 5 5-5',speed:'M5 17a8 8 0 1 1 14 0M12 13l5-5M12 13v1',
 eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
 'eye-off':'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M3 3l18 18',
 grip:'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
 subtitle:'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM7 12h4M13 12h4M7 15h10',
 fullscreen:'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5','exit-fullscreen':'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
 search:'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5',
 'no-style':'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8',
}
export const icon = name => tools16[name] ? svg16(tools16[name]) : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+(paths[name] || paths.screen)+'"/></svg>'
export const modeIcon = key => ({default:'scissors',explainerVideo:'audio',batchAd:'layers',talkingHeadVideo:'mic',smartMixCut:'plus'}[key] || 'scissors')
let dismiss = null
export function closePopover() { dismiss?.(); dismiss=null }
export function openPopover(anchor, kind, node, bridge) {
 if (document.querySelector('#sc-pop')?.dataset.kind === kind) {closePopover();return}
 closePopover()
 const pop=document.createElement('div');pop.id='sc-pop';pop.className='sc-pop'+(kind==='params'?' sc-params':'');pop.dataset.kind=kind
 pop.setAttribute('role',kind==='modes'?'menu':'dialog');pop.setAttribute('aria-label',kind==='modes'?((window.popT?window.popT("nodes:editingMode"):"剪辑模式")):((window.popT?window.popT("workflow:outputSettings"):"输出设置")))
 const params={aspectRatio:'16:9',resolution:'720P',duration:30,cutMode:'default',...node.params}
 const status=document.createElement('p');status.className='sc-error';status.hidden=true;status.setAttribute('role','status')
 let queue=Promise.resolve(),closed=false
 const sync=()=>{
  for(const b of pop.querySelectorAll('[data-ratio]'))b.setAttribute('aria-checked',String(b.dataset.ratio===params.aspectRatio))
  for(const b of pop.querySelectorAll('[data-resolution]'))b.setAttribute('aria-checked',String(b.dataset.resolution===params.resolution))
  for(const input of pop.querySelectorAll('input'))input.value=params.duration
  bridge.summary?.(params)
 }
 const save=patch=>{
  const task=queue.then(async()=>{
   if(closed)return false
   pop.setAttribute('aria-busy','true')
   try {
    await bridge.saveParams(node.id,patch)
    Object.assign(params,patch)
    if(!closed){status.hidden=true;status.textContent='';sync()}
    return true
   } catch(e) {
    if(!closed){sync();status.hidden=false;status.textContent=e.message||((window.popT?window.popT("editing:savingFailed"):"保存失败，请重试"))}
    return false
   } finally {pop.removeAttribute('aria-busy')}
  })
  queue=task
  return task
 }
 if(kind==='modes') {
  pop.innerHTML=config.modes.map(m=>'<button class="sc-menu-row" role="menuitemradio" aria-checked="'+(m.modeKey===params.cutMode)+'" data-mode="'+m.modeKey+'" title="'+esc(m.description)+'">'+icon(modeIcon(m.modeKey))+esc(m.name)+(m.modeKey===params.cutMode?'<span class="sc-tick">'+icon('check')+'</span>':'')+'</button>').join('')
  pop.onclick=async e=>{const button=e.target.closest('[data-mode]');if(!button)return;const mode=config.modes.find(m=>m.modeKey===button.dataset.mode);if(await save({cutMode:mode.modeKey,...mode.params})){if(!closed)closePopover();bridge.redraw();document.querySelector('.sc-mode')?.focus({preventScroll:true})}}
 } else {
  const ratios=config.params.aspectRatios
  pop.innerHTML=("<div class=\"sc-param-label\">" + (window.popH?window.popH("editing:ratio"):"比例") + "</div><div class=\"sc-ratios\">")+ratios.map(r=>{const [a,b]=r.split(':').map(Number),w=a>=b?16:16*a/b,h=b>=a?16:16*b/a;return '<button data-ratio="'+r+'" aria-label="'+r+'" role="radio" aria-checked="'+(params.aspectRatio===r)+'"><span class="sc-ratio-box" style="width:'+w+'px;height:'+h+'px"></span>'+r+'</button>'}).join('')+("</div><div class=\"sc-param-label\">" + (window.popH?window.popH("workbench:duration"):"时长") + "</div><div class=\"sc-duration\"><input type=\"range\" min=\"0\" max=\"300\" step=\"1\" value=\"")+Number(params.duration)+("\" aria-label=\"" + (window.popH?window.popH("workbench:duration"):"时长") + "\"><input type=\"number\" min=\"0\" max=\"300\" step=\"1\" value=\"")+Number(params.duration)+(("\" aria-label=\"" + (window.popH?window.popH("nodes:durationSeconds"):"时长（秒）") + "\"><span>s</span></div><div class=\"sc-param-label\">") + (window.popH?window.popH("workbench:quality"):"清晰度") + "</div><div class=\"sc-resolutions\">")+config.params.resolutions.map(r=>'<button data-resolution="'+r+'" role="radio" aria-checked="'+(params.resolution===r)+'">'+r+'</button>').join('')+'</div>'
  pop.onclick=e=>{const b=e.target.closest('[data-ratio],[data-resolution]');if(!b)return;const key=b.dataset.ratio?'aspectRatio':'resolution';save({[key]:b.dataset.ratio||b.dataset.resolution})}
  const range=pop.querySelector('[type=range]'),number=pop.querySelector('[type=number]')
  const commit=()=>{const v=Number(number.value);if(!number.value.trim()||!Number.isInteger(v)||v<0||v>300){status.hidden=false;status.textContent=((window.popT?window.popT("editing:durationRange"):"时长应为 0 至 300 秒"));number.value=params.duration;range.value=params.duration;return}status.hidden=true;save({duration:v})}
  range.oninput=()=>{number.value=range.value;bridge.summary({...params,duration:Number(range.value)})};range.onchange=commit;number.onchange=()=>{range.value=number.value;commit()};number.onkeydown=e=>{if(e.key==='Enter'){commit();number.blur()}}
 }
 pop.append(status);document.body.append(pop);anchor.setAttribute('aria-expanded','true')
 const place=()=>{if(!anchor.isConnected){closePopover();return}const r=anchor.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight;pop.style.left=Math.max(8,Math.min(innerWidth-w-8,r.left))+'px';pop.style.top=Math.max(8,r.top-h-4>=8?r.top-h-4:Math.min(innerHeight-h-8,r.bottom+4))+'px'}
 place()
 const outside=e=>{if(!pop.contains(e.target)&&!anchor.contains(e.target))closePopover()}
 const keys=e=>{if(!pop.contains(document.activeElement)&&document.activeElement!==anchor)return;if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();closePopover();anchor.focus({preventScroll:true})}else if(kind==='modes'&&['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();const all=[...pop.querySelectorAll('button')],i=all.indexOf(document.activeElement),next=e.key==='Home'?0:e.key==='End'?all.length-1:(i+(e.key==='ArrowDown'?1:-1)+all.length)%all.length;all[next].focus()}}
 document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',keys,true);window.addEventListener('resize',place);window.addEventListener('scroll',place,true)
 dismiss=()=>{closed=true;pop.remove();anchor.setAttribute('aria-expanded','false');document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',keys,true);window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true)}
 pop.tabIndex=-1;pop.focus({preventScroll:true})
}
export async function openWorkbench(bridge) { closePopover();const m=await import('./smart-cut-timeline.js');return m.openWorkbench(bridge) }
