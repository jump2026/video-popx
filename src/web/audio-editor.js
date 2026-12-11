import {SPEED_STOPS,speedFromSlider,sliderFromSpeed,parseAudioCuts} from './audio-edit-core.js';
let active;
export function closeAudioEditor(){active?.close();}
export async function openAudioEditor(host,mode){
 closeAudioEditor();
 const {node,element}=host,audio=element.querySelector('audio'),wave=element.querySelector('.au-w');
 if(!audio||!wave)throw Error('音频还未加载');
 if(!Number.isFinite(audio.duration)||audio.duration<=0)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{cleanup();reject(Error('音频加载超时'));},10000);const cleanup=()=>{clearTimeout(timer);audio.removeEventListener('loadedmetadata',ready);};const ready=()=>{cleanup();resolve();};audio.addEventListener('loadedmetadata',ready,{once:true});});
 const duration=audio.duration;let start=0,end=Math.min(duration,Math.max(.5,duration/3)),speed=1,busy=false,closed=false;
 const panel=document.createElement('div');panel.className='ae-panel';panel.dataset.mode=mode;panel.setAttribute('role','region');panel.setAttribute('aria-label',mode==='trim'?((window.popT?window.popT("editing:trim"):"截取")):mode==='speed'?((window.popT?window.popT("editing:speed"):"变速")):((window.popT?window.popT("editing:customSplit"):"自定义切分")));
 const overlay=document.createElement('div');overlay.className='ae-range';
 const span=document.createElement('span');span.className='ae-duration';overlay.append(span);
 for(const edge of ['start','end']){const handle=document.createElement('button');handle.className='ae-handle ae-'+edge;handle.dataset.edge=edge;handle.setAttribute('aria-label',edge==='start'?((window.popT?window.popT("editing:trimStart"):"截取起点")):((window.popT?window.popT("editing:trimEnd"):"截取终点")));overlay.append(handle);}
 const time=v=>String(Math.floor(v/60)).padStart(2,'0')+':'+String(Math.floor(v%60)).padStart(2,'0');
 const renderRange=()=>{overlay.style.left=start/duration*100+'%';overlay.style.width=(end-start)/duration*100+'%';span.textContent=(end-start).toFixed(2)+' s';const label=panel.querySelector('.ae-time');if(label)label.textContent=time(start)+' - '+time(end);};
 const close=()=>{
  if(closed)return;closed=true;cancelAnimationFrame(frame);audio.pause();audio.playbackRate=1;overlay.remove();panel.remove();wave.removeEventListener('pointerdown',drag,true);wave.removeEventListener('click',suppress,true);document.removeEventListener('keydown',key,true);if(active?.panel===panel)active=null;host.onClose();
 };
 active={close,panel};
 const key=e=>{if(e.key==='Escape'&&!busy){e.preventDefault();e.stopImmediatePropagation();close();}};
 document.addEventListener('keydown',key,true);
 panel.addEventListener('pointerdown',e=>e.stopPropagation());panel.addEventListener('click',e=>e.stopPropagation());
 if(mode==='speed'){
  panel.innerHTML=("<button class=\"ae-close\" aria-label=\"关闭变速\">×</button><span>" + (window.popH?window.popH("editing:speed"):"变速") + "</span><div class=\"ae-speed\"><small>0.1x</small><input class=\"ae-slider\" type=\"range\" min=\"0\" max=\"6\" step=\"0.001\" value=\"2\" aria-label=\"选择变速倍率\"><small>4.0x</small></div><div class=\"ae-value\"><input aria-label=\"输入变速倍率\" value=\"1.00x\" inputmode=\"decimal\"><div><button data-step=\"1\" aria-label=\"提高变速倍率\">⌃</button><button data-step=\"-1\" aria-label=\"降低变速倍率\">⌄</button></div></div><button class=\"ae-confirm\" aria-label=\"确认变速\">↑</button>");
  const input=panel.querySelector('.ae-value input'),slider=panel.querySelector('.ae-slider');
  const set=v=>{if(!Number.isFinite(v))v=speed;speed=Math.round(Math.max(.1,Math.min(4,v))*100)/100;input.value=speed.toFixed(2)+'x';slider.value=sliderFromSpeed(speed);audio.playbackRate=speed;};
  slider.oninput=()=>set(speedFromSlider(slider.value));input.onchange=()=>set(Number(input.value.replace(/x$/i,'')));input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();input.blur();}};
  panel.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>set(Math.round((speed+Number(b.dataset.step)*.1)*10)/10));
 }else if(mode==='custom'){
  panel.setAttribute('role','dialog');panel.innerHTML=(("<div class=\"ae-heading\">" + (window.popH?window.popH("editing:customSplit"):"自定义切分") + "<button class=\"ae-close\" aria-label=\"") + (window.popH?window.popH("workbench:close"):"关闭") + "\">×</button></div><textarea aria-label=\"切分要求\" placeholder=\"想怎么切？如：留 0–2 秒；删掉 10–15 秒；在 5 秒、12 秒处切开；留 0–3 秒和 8–12 秒\"></textarea><div class=\"ae-error\" role=\"alert\"></div><div class=\"ae-actions\"><button class=\"ae-cancel\">" + (window.popH?window.popH("workbench:cancel"):"取消") + ("</button><button class=\"ae-confirm\" disabled>" + (window.popH?window.popH("workflow:confirmSplit"):"确认切分") + "</button></div>"));
  const description=panel.querySelector('textarea'),confirm=panel.querySelector('.ae-confirm');description.oninput=()=>{confirm.disabled=!description.value.trim();panel.querySelector('.ae-error').textContent='';};
  panel.querySelector('.ae-cancel').onclick=close;
 }else{
  panel.innerHTML=(("<button class=\"ae-close\" aria-label=\"关闭截取\">×</button><span>" + (window.popH?window.popH("editing:trim"):"截取") + "</span><span class=\"ae-spacer\"></span><span class=\"ae-time\"></span><button class=\"ae-confirm\" aria-label=\"生成截取音频\">") + (window.popH?window.popH("nodes:generate"):"生成") + "</button>");
  wave.append(overlay);renderRange();wave.addEventListener('pointerdown',drag,true);wave.addEventListener('click',suppress,true);
 }
 panel.querySelector('.ae-close').onclick=()=>{if(!busy)close();};
 panel.querySelector('.ae-confirm').onclick=async()=>{
  if(busy)return;if(mode==='speed'&&speed===1)return close();
  let spec;
  try{spec=mode==='speed'?{op:'speed',speed}:mode==='trim'?{op:'trim',groups:[[[start,end]]]}:{op:'custom',groups:parseAudioCuts(panel.querySelector('textarea').value,duration)};}
  catch(error){
   if(mode==='custom'&&/请写明/.test(error.message)&&host.plan){
    busy=true;panel.querySelectorAll('button,input,textarea').forEach(e=>e.disabled=true);
    try{spec=await host.plan(panel.querySelector('textarea').value);}catch(error){panel.querySelector('.ae-error').textContent=error.message;busy=false;panel.querySelectorAll('button,input,textarea').forEach(e=>e.disabled=false);return;}
   }else{panel.querySelector('.ae-error').textContent=error.message;return;}
  }
  busy=true;audio.pause();panel.querySelectorAll('button,input,textarea').forEach(e=>e.disabled=true);
  try{await host.submit(spec);close();}catch(error){host.error(error.message);busy=false;panel.querySelectorAll('button,input,textarea').forEach(e=>e.disabled=false);}
 };
 document.body.append(panel);let frame;
 function position(){
  if(closed)return;if(!element.isConnected||!host.isCurrent()){close();return;}
  const r=element.getBoundingClientRect();panel.style.left=Math.max(8,Math.min(innerWidth-panel.offsetWidth-8,r.x+r.width/2-panel.offsetWidth/2))+'px';panel.style.top=Math.max(8,Math.min(innerHeight-panel.offsetHeight-8,r.bottom+16))+'px';frame=requestAnimationFrame(position);
 }
 position();
 function suppress(e){e.stopImmediatePropagation();}
 function drag(e){
  if(busy||e.button!==0)return;e.preventDefault();e.stopImmediatePropagation();
  const r=wave.getBoundingClientRect(),at=(e.clientX-r.left)/r.width*duration,edge=e.target.dataset.edge??(Math.abs(at-start)<Math.abs(at-end)?'start':'end');
  const min=Math.min(.5,duration),move=ev=>{const t=Math.max(0,Math.min(duration,(ev.clientX-r.left)/r.width*duration));if(edge==='start')start=Math.min(end-min,t);else end=Math.max(start+min,t);audio.currentTime=edge==='start'?start:end;renderRange();};
  move(e);wave.setPointerCapture(e.pointerId);const up=()=>{wave.removeEventListener('pointermove',move);wave.removeEventListener('pointerup',up);wave.removeEventListener('pointercancel',up);};wave.addEventListener('pointermove',move);wave.addEventListener('pointerup',up);wave.addEventListener('pointercancel',up);
 }
}
