import {makePeer,descriptionReady} from './director-rtc.js';
import {deviceQuaternion} from './director-orientation.js';
const params=new URLSearchParams(location.hash.slice(1)),id=params.get('id');
const storageKey='director-phone:'+id;let token=params.get('token');
try{token||=sessionStorage.getItem(storageKey);if(token)sessionStorage.setItem(storageKey,token);}catch{}
history.replaceState(null,'',location.pathname+(id?'#id='+encodeURIComponent(id):''));
const status=document.querySelector('#status'),start=document.querySelector('#start'),stop=document.querySelector('#stop');
let peer=null,channel=null,version=0,signaling=false,active=false,pending=false,latest=null,seq=Date.now(),closed=false,expired=false;
const preview=document.createElement('video');preview.muted=true;preview.autoplay=true;preview.playsInline=true;preview.className='phone-preview';document.body.append(preview);
const fallback=document.createElement('img');fallback.alt='机位预览';fallback.className='phone-preview';fallback.hidden=true;document.body.append(fallback);
const previewStatus=document.createElement('p');previewStatus.role='status';previewStatus.textContent=((window.popT?window.popT("workflow:waitingForView"):"等待画面连接"));document.body.append(previewStatus);
async function request(data){
 const response=await fetch('/api/director-phone/control',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({id,...data}),signal:AbortSignal.timeout(8000)});
 const result=await response.json();if(!response.ok){if(/过期|凭证/.test(result.error)){expired=true;pause();peer?.close();try{sessionStorage.removeItem(storageKey);}catch{}}throw Error(result.error||'连接失败');}return result;
}
const signalTimer=setInterval(async()=>{
 if(signaling||!id||!token||expired||closed)return;signaling=true;
 try{
  const data=await request({signal:true});if(closed||!data.offer||data.version===version)return;
  peer?.close();channel=null;version=data.version;const current=makePeer(data.iceServers);peer=current;
  current.ontrack=event=>{if(peer!==current)return;preview.srcObject=event.streams[0];preview.play().catch(()=>{});};
  current.ondatachannel=event=>channel=event.channel;
  await current.setRemoteDescription({type:'offer',sdp:data.offer});await current.setLocalDescription(await current.createAnswer());await descriptionReady(current);
  if(peer===current&&!closed)await request({signal:true,answer:current.localDescription.sdp,version:data.version});
 }catch(e){version=0;previewStatus.textContent=e.message;}finally{signaling=false;}
},1000);
let previewPending=false;
const previewTimer=setInterval(async()=>{
 if(closed||expired||previewPending||!id||!token)return;
 const live=peer?.connectionState==='connected'&&preview.readyState>=2;
 preview.hidden=!live;fallback.hidden=live;
 if(live){previewStatus.textContent=((window.popT?window.popT("workflow:liveViewConnected"):"实时画面已连接"));return;}
 previewPending=true;
 try{const data=await request({preview:true});if(closed)return;if(data.frame){fallback.src=data.frame;previewStatus.textContent=((window.popT?window.popT("workflow:httpsPreview"):"兼容预览 · 正在通过 HTTPS 同步"));}else{fallback.removeAttribute('src');previewStatus.textContent=((window.popT?window.popT("workflow:waitingDesktop"):"等待桌面画面，方向控制可独立使用"));}}catch(e){previewStatus.textContent=e.message;}finally{previewPending=false;}
},500);
const sample=e=>{if([e.alpha,e.beta,e.gamma].every(Number.isFinite))latest={alpha:e.alpha,beta:e.beta,gamma:e.gamma,quaternion:deviceQuaternion(e.alpha,e.beta,e.gamma,screen.orientation?.angle??(Number(window.orientation)||0))};};
function pause(){active=false;latest=null;window.removeEventListener('deviceorientation',sample);start.disabled=false;stop.disabled=true;status.textContent=((window.popT?window.popT("workflow:pausedResume"):"已暂停，点击开启可继续"));}
start.onclick=async()=>{
 try{
  if(!id||!token||expired)throw Error('配对链接无效或过期，请重新扫码');
  if(!isSecureContext)throw Error('请使用 HTTPS 打开此页面');
  if(!window.DeviceOrientationEvent)throw Error('当前设备不支持方向传感器');
  if(typeof DeviceOrientationEvent.requestPermission==='function'&&await DeviceOrientationEvent.requestPermission()!=='granted')throw Error('传感器权限被拒绝，请在浏览器设置中允许后重试');
  latest=null;active=true;start.disabled=true;stop.disabled=false;window.addEventListener('deviceorientation',sample);status.textContent='等待传感器数据…';
 }catch(e){status.textContent=e.message;}
};
stop.onclick=pause;document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
const orientationTimer=setInterval(async()=>{
 if(!active||pending||!latest||closed)return;pending=true;
 try{const data={...latest,seq:++seq};if(channel?.readyState==='open'&&channel.bufferedAmount<16000)channel.send(JSON.stringify(data));else await request(data);status.textContent=((window.popT?window.popT("workflow:directionConnected"):"已连接 · 正在传送方向"));}catch(e){status.textContent=e.message;}finally{pending=false;}
},100);
window.addEventListener('pagehide',()=>{closed=true;pause();peer?.close();clearInterval(signalTimer);clearInterval(previewTimer);clearInterval(orientationTimer);});
