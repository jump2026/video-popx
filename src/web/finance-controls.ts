import { DATE_RANGES_JS } from './date-ranges.ts'
import { ADMIN_UI_JS } from './admin-ui.ts'
/** Scoped adapters retain the original form values and change events. */
const FINANCE_CONTROLS_CORE_JS = String.raw`
let fcOpen=null
function adminScrollbars(){
 if(document.getElementById('admin-scroll-style'))return
 const style=document.createElement('style');style.id='admin-scroll-style';style.textContent='@property --admin-scroll-thumb{syntax:"<color>";inherits:false;initial-value:transparent}:where(#members,.admin-surface),:where(#members,.admin-surface) *,.fc-pop{--admin-scroll-thumb:transparent;scrollbar-color:var(--admin-scroll-thumb) transparent!important;scrollbar-width:thin!important;transition:--admin-scroll-thumb .15s cubic-bezier(.4,0,.2,1)}:where(#members,.admin-surface)[data-admin-scrolling],:where(#members,.admin-surface) [data-admin-scrolling],.fc-pop[data-admin-scrolling]{--admin-scroll-thumb:var(--dim,#919191)}:where(#members,.admin-surface)::-webkit-scrollbar-thumb,:where(#members,.admin-surface) *::-webkit-scrollbar-thumb,.fc-pop::-webkit-scrollbar-thumb{background-color:var(--admin-scroll-thumb)!important;border:2px solid transparent;background-clip:padding-box}:where(#members,.admin-surface)::-webkit-scrollbar-track,:where(#members,.admin-surface) *::-webkit-scrollbar-track,.fc-pop::-webkit-scrollbar-track{background:transparent!important}@media(prefers-reduced-motion:reduce){:where(#members,.admin-surface),:where(#members,.admin-surface) *,.fc-pop{transition-duration:0s!important}}';document.head.appendChild(style)
 const timers=new WeakMap();
 document.addEventListener('scroll',e=>{const el=e.target;if(!(el instanceof Element)||!el.matches(':where(#members,.admin-surface),:where(#members,.admin-surface) *,.fc-pop'))return;el.setAttribute('data-admin-scrolling','');clearTimeout(timers.get(el));timers.set(el,setTimeout(()=>el.removeAttribute('data-admin-scrolling'),700))},true)
}
function adminFade(el,show=true,duration=150){
 if(!el)return Promise.resolve();const opacity=getComputedStyle(el).opacity,interrupted=!!el._adminFade;el._adminFade?.cancel();
 if(matchMedia('(prefers-reduced-motion: reduce)').matches)return Promise.resolve();
 const animation=el.animate([{opacity:show&&!interrupted?0:opacity},{opacity:show?1:0}],{duration,easing:'cubic-bezier(.4,0,.2,1)'});el._adminFade=animation;
 return animation.finished.catch(()=>{}).finally(()=>{if(el._adminFade===animation)el._adminFade=null});
}
function adminPanelVisible(el,show){
 const token={};el._panelMotion=token;el.inert=!show;
 if(show){const wasHidden=el.hidden;el.hidden=false;if(wasHidden)adminFade(el,true,250);return}
 adminFade(el,false,250).then(()=>{if(el._panelMotion===token)el.hidden=true});
}
function financialControls(root){
 if(!root)return
 if(!document.getElementById('fc-style')){
  const style=document.createElement('style');style.id='fc-style';style.textContent='.fc-wrap{position:relative;display:inline-flex;min-width:0;vertical-align:middle}.fc-wrap.fc-hidden{display:none!important}.fc-wrap>.fc-native{position:absolute!important;opacity:0!important;width:1px!important;height:1px!important;padding:0!important;pointer-events:none!important;clip-path:inset(50%)}.fc-wrap .fc-trigger{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:32px;min-width:120px;border:1px solid var(--line);border-radius:8px;padding:0 12px;background:var(--bg);color:var(--text);font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}.fc-wrap .fc-trigger:after{content:"⌄";color:var(--dim)}.fc-wrap .fc-trigger:disabled{opacity:.4;cursor:default}.fc-pop{position:fixed;z-index:300;box-sizing:border-box;background:var(--float,#262626);color:var(--text);border:1px solid var(--line);border-radius:12px;padding:8px;box-shadow:0 8px 32px #00000040;max-height:320px;overflow:auto;font-family:inherit;font-size:13px;line-height:20px;scrollbar-width:auto;scrollbar-color:auto}.fc-pop::-webkit-scrollbar,.fin-table-wrap::-webkit-scrollbar,.billing-surface [data-result]::-webkit-scrollbar{width:10px;height:10px}.fc-pop::-webkit-scrollbar-thumb,.fin-table-wrap::-webkit-scrollbar-thumb,.billing-surface [data-result]::-webkit-scrollbar-thumb{background:var(--cffffff1f,#ffffff1f);border-radius:9999px;border:2px solid transparent;background-clip:padding-box}.fc-pop::-webkit-scrollbar-button,.fin-table-wrap::-webkit-scrollbar-button,.billing-surface [data-result]::-webkit-scrollbar-button{display:none;width:0;height:0}.fc-pop::-webkit-scrollbar-track{background:transparent}.fin-table-wrap,.billing-surface [data-result]{scrollbar-width:auto;scrollbar-color:auto}.fc-trigger{transition:background-color .15s cubic-bezier(.4,0,.2,1)}.fc-pop button{transition:background-color .2s cubic-bezier(.4,0,.2,1);border:0;background:transparent;color:var(--text);border-radius:8px;min-height:32px;padding:0 8px;font:inherit;cursor:pointer;text-align:left}.fc-pop button:hover{background:var(--cffffff0d,#ffffff0d)}.fc-pop button[aria-selected=true]{background:var(--cffffff26,#ffffff26)}.fc-pop .fc-option{display:block;width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.fc-pop .fc-option:disabled{opacity:.4;cursor:default}.fc-pop :focus-visible,.fc-trigger:focus-visible{outline:2px solid var(--accent);outline-offset:1px}.fc-month-head{display:flex;align-items:center;justify-content:space-between;gap:4px;margin-bottom:8px}.fc-month-head strong{font-size:13px;font-weight:500}.fc-calendar-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}.fc-calendar-grid span{text-align:center;color:var(--dim);font-size:12px}.fc-calendar-grid button{padding:0;text-align:center;min-width:28px}.fc-calendar-grid button:disabled{opacity:.3;cursor:default}.fc-date-foot{display:flex;justify-content:space-between;border-top:1px solid var(--line);padding-top:8px;margin-top:8px}.fc-date-foot button{color:var(--dim)}@media(max-width:760px){.fin-filters .fc-wrap,.billing-surface .bill-filters label .fc-wrap{flex:1}.fin-filters .fc-trigger,.billing-surface .bill-filters label .fc-trigger{width:100%}}';document.head.appendChild(style)
 }
 function scan(){
  for(const native of root.querySelectorAll('select,input[type=date]')){
   let wrap=native._fcWrap
   if(!wrap){
    wrap=document.createElement('span');wrap.className='fc-wrap';native.before(wrap);wrap.appendChild(native);native._fcWrap=wrap;native.classList.add('fc-native');native.tabIndex=-1
    const button=document.createElement('button');button.type='button';button.className='fc-trigger';wrap.appendChild(button);native._fcButton=button
    button.setAttribute('aria-haspopup',native.tagName==='SELECT'?'listbox':'dialog');button.setAttribute('aria-expanded','false')
    button.onclick=()=>{if(button.getAttribute('aria-expanded')==='true'){if(fcOpen)fcOpen();return}if(fcOpen)fcOpen();if(native.tagName==='SELECT')fcSelect(native,button);else fcDate(native,button)}
    native.addEventListener('change',()=>financialControls(root));native.addEventListener('input',()=>financialControls(root))
   }
   const button=native._fcButton,label=native.tagName==='SELECT'?(native.selectedOptions[0]?.textContent||((window.popT?window.popT("billing:pleaseChoose"):"请选择"))):(native.value||((window.popT?window.popT("billing:selectDate"):"选择日期")))
   if(button.textContent!==label)button.textContent=label
   const hidden=native.hidden;wrap.classList.toggle('fc-hidden',hidden)
   if(button.disabled!==native.disabled)button.disabled=native.disabled
   button.setAttribute('aria-label',(native.getAttribute('aria-label')||native.labels?.[0]?.textContent.trim()||((window.popT?window.popT("workbench:select"):"选择")))+'：'+label)
  }
 }
 scan()
 if(!root._fcObserver){let queued=false;root._fcObserver=new MutationObserver(()=>{if(queued)return;queued=true;queueMicrotask(()=>{queued=false;scan()})});root._fcObserver.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','disabled']})}
}
function fcPanel(button,width){
 adminScrollbars()
 const pop=document.createElement('div');pop.className='fc-pop';pop.style.width=Math.min(width,innerWidth-16)+'px';(button.closest('dialog[open]')||document.body).appendChild(pop);button.setAttribute('aria-expanded','true')
 let closing=false;adminFade(pop);
 const close=(focus=false)=>{if(closing)return;closing=true;pop.inert=true;pop.style.pointerEvents='none';adminFade(pop,false).then(()=>pop.remove());button.setAttribute('aria-expanded','false');document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',escape,true);window.removeEventListener('resize',resize);window.removeEventListener('scroll',scroll,true);if(fcOpen===close)fcOpen=null;if(focus&&button.isConnected)button.focus({preventScroll:true})}
 const outside=e=>{if(!pop.contains(e.target)&&!button.contains(e.target))close()}
 const escape=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true)}}
 const resize=()=>close(),scroll=e=>{if(!pop.contains(e.target))close()}
 document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',escape,true);window.addEventListener('resize',resize);window.addEventListener('scroll',scroll,true);fcOpen=close
 const position=()=>{const r=button.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight;pop.style.left=Math.max(8,Math.min(r.left,innerWidth-w-8))+'px';pop.style.top=Math.max(8,Math.min(r.bottom+8,innerHeight-h-8))+'px'}
 return {pop,close,position}
}
function fcSelect(native,button){
 const {pop,close,position}=fcPanel(button,Math.max(200,button.offsetWidth));pop.setAttribute('role','listbox');pop.setAttribute('aria-label',native.getAttribute('aria-label')||((window.popT?window.popT("billing:selectOption"):"选择选项")))
 for(const option of native.options){const b=document.createElement('button');b.type='button';b.className='fc-option';b.textContent=option.textContent;b.title=option.textContent;b.disabled=option.disabled;b.setAttribute('role','option');b.setAttribute('aria-selected',String(option.selected));b.onclick=()=>{native.value=option.value;native.dispatchEvent(new Event('change',{bubbles:true}));button.textContent=option.textContent;close(true)};pop.appendChild(b)}
 pop.onkeydown=e=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault();e.stopPropagation();const items=[...pop.querySelectorAll('button:not(:disabled)')],i=items.indexOf(document.activeElement);items[e.key==='Home'?0:e.key==='End'?items.length-1:(i+(e.key==='ArrowDown'?1:items.length-1))%items.length]?.focus()}
 position();(pop.querySelector('[aria-selected=true]')||pop.querySelector('button:not(:disabled)'))?.focus({preventScroll:true})
}
function fcDate(native,button){
 const {pop,close,position}=fcPanel(button,300);pop.style.maxHeight=Math.min(400,innerHeight-16)+'px';pop.setAttribute('role','dialog');pop.setAttribute('aria-label',((window.popT?window.popT("billing:selectDate"):"选择日期")))
 const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),initial=native.value||today
 let year=Number(initial.slice(0,4)),month=Number(initial.slice(5,7))-1
 const choose=value=>{native.value=value;native.dispatchEvent(new Event('input',{bubbles:true}));native.dispatchEvent(new Event('change',{bubbles:true}));button.textContent=value||((window.popT?window.popT("billing:selectDate"):"选择日期"));close(true)}
 function draw(){
  pop.innerHTML=("<div class=\"fc-month-head\"><button data-fc-move=\"-12\" aria-label=\"" + (window.popH?window.popH("billing:prevYear"):"上一年") + "\">«</button><button data-fc-move=\"-1\" aria-label=\"" + (window.popH?window.popH("billing:prevMonth"):"上个月") + "\">‹</button><strong>")+new Intl.DateTimeFormat(window.__POPXTV_I18N__?.locale || 'zh-CN',{year:'numeric',month:'long',timeZone:'UTC'}).format(new Date(Date.UTC(year,month,1)))+("</strong><button data-fc-move=\"1\" aria-label=\"" + (window.popH?window.popH("billing:nextMonth"):"下个月") + "\">›</button><button data-fc-move=\"12\" aria-label=\"" + (window.popH?window.popH("billing:nextYear"):"下一年") + "\">»</button></div><div class=\"fc-calendar-grid\">")+Array.from({length:7},(_,i)=>new Intl.DateTimeFormat(window.__POPXTV_I18N__?.locale || 'zh-CN',{weekday:'short',timeZone:'UTC'}).format(new Date(Date.UTC(2024,0,1+i)))).map(x=>'<span>'+x+'</span>').join('')+("</div><div class=\"fc-date-foot\"><button data-fc-clear>" + (window.popH?window.popH("billing:clear"):"清除") + "</button><button data-fc-today>" + (window.popH?window.popH("billing:today"):"今天") + "</button></div>")
  const grid=pop.querySelector('.fc-calendar-grid'),first=new Date(Date.UTC(year,month,1)),offset=(first.getUTCDay()+6)%7,count=new Date(Date.UTC(year,month+1,0)).getUTCDate()
  for(let i=0;i<offset;i++)grid.appendChild(document.createElement('span'))
  for(let day=1;day<=count;day++){const value=year+'-'+String(month+1).padStart(2,'0')+'-'+String(day).padStart(2,'0'),b=document.createElement('button');b.textContent=day;b.dataset.fcDay=value;b.setAttribute('aria-label',value);b.setAttribute('aria-selected',String(value===native.value));b.disabled=!!((native.min&&value<native.min)||(native.max&&value>native.max));b.onclick=()=>choose(value);grid.appendChild(b)}
  for(const b of pop.querySelectorAll('[data-fc-move]'))b.onclick=()=>{const d=new Date(Date.UTC(year,month+Number(b.dataset.fcMove),1));if(d.getUTCFullYear()<1900||d.getUTCFullYear()>2200)return;year=d.getUTCFullYear();month=d.getUTCMonth();draw()}
  pop.querySelector('[data-fc-clear]').onclick=()=>choose('');pop.querySelector('[data-fc-today]').onclick=()=>choose(today);position()
 }
 pop.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)||!document.activeElement?.dataset.fcDay)return;e.preventDefault();e.stopPropagation();const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key],date=new Date(Date.parse(document.activeElement.dataset.fcDay)+delta*86400000);year=date.getUTCFullYear();month=date.getUTCMonth();draw();pop.querySelector('[data-fc-day="'+date.toISOString().slice(0,10)+'"]')?.focus()}
 draw();(pop.querySelector('[aria-selected=true]')||pop.querySelector('[data-fc-day]:not(:disabled)'))?.focus({preventScroll:true})
}
`

export const FINANCE_CONTROLS_JS = ADMIN_UI_JS + DATE_RANGES_JS + FINANCE_CONTROLS_CORE_JS
