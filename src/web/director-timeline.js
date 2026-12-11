import {curveValue} from './director-animation.js';
import {interpolateJoints} from './director-pose.js';
export const CHANNEL_FIELDS={position:['position'],rotation:['rotation'],scale:['scale','uniformScale'],target:['target'],fov:['fov'],up:['cameraUp'],follow:['followOffset'],pose:['joints','jointAngles','pose'],morphs:['morphs']};
export function channelsFor(o){return ['position','rotation','scale',...(o.kind==='camera'?['target','fov','up','follow']:[]),...(o.kind==='character'||o.asset?['pose','morphs']:[])];}
export function hasChannel(key,channel){return !key.channels||key.channels.includes(channel);}
export function keyChannels(o,key){return key.channels||channelsFor(o);}
// 段曲线（「设置曲线」）：某一路两个相邻关键帧之间单独的缓动，o.segmentCurves=[{channel,start,end,curve,bezier}]。
// 预设都是三次贝塞尔：线性 / 缓入 / 缓出 / 缓入缓出 / 平滑；手调的 curve='custom'。没有段曲线的段照旧走 channelCurve。
export const SPEED_CURVES={linear:[0,0,1,1],easeIn:[.42,0,1,1],easeOut:[0,0,.58,1],easeInOut:[.42,0,.58,1],smooth:[.25,.1,.25,1]};
export function segmentCurve(o,channel,start,end){return (o.segmentCurves||[]).find(c=>c.channel===channel&&Math.abs(c.start-start)<.001&&Math.abs(c.end-end)<.001)||null;}
export function segmentEase(c,x){return curveValue(x,'bezier',c.bezier||SPEED_CURVES[c.curve]||SPEED_CURVES.linear);}
// 绑了路径的「位置」：路径按时间均匀走，段曲线就是把这一段里的时间按曲线重排一下再交给路径求值
export function warpSegmentTime(o,channel,t){if(!o.segmentCurves?.length)return t;const times=[...new Set((o.keys||[]).filter(k=>hasChannel(k,channel)).map(k=>k.time))].sort((a,b)=>a-b);for(let i=0;i<times.length-1;i++)if(t>=times[i]&&t<=times[i+1]){const c=segmentCurve(o,channel,times[i],times[i+1]);return c?times[i]+segmentEase(c,(t-times[i])/Math.max(1e-6,times[i+1]-times[i]))*(times[i+1]-times[i]):t;}return t;}
export function channelCurve(o,channel){return o.channelCurves?.[channel]||{curve:o.curve||'linear',bezier:o.bezier};}
export function evaluateTimeline(o,t){
 if(!o.keys?.length)return {...o};
 const result={...o},all=[...(o.keys||[])].sort((a,b)=>a.time-b.time),lerp=(a,b,f)=>a.map((v,i)=>v+(b[i]-v)*f);
 for(const channel of channelsFor(o)){
  const keys=all.filter(k=>hasChannel(k,channel));if(!keys.length)continue;let a=keys[0],b=keys.at(-1);for(let i=0;i<keys.length-1;i++)if(t>=keys[i].time&&t<=keys[i+1].time){a=keys[i];b=keys[i+1];break;}if(t<=keys[0].time)a=b=keys[0];if(t>=keys.at(-1).time)a=b=keys.at(-1);const curve=channelCurve(o,channel),seg=a===b?null:segmentCurve(o,channel,a.time,b.time),raw=a===b?0:(t-a.time)/(b.time-a.time),f=seg?segmentEase(seg,raw):curveValue(raw,curve.curve,curve.bezier);
  if(channel==='pose'){result.jointRotations=interpolateJoints(o,a,b,f);continue;}
  if(channel==='morphs'){const left=a.morphs||o.morphs||{},right=b.morphs||o.morphs||{};result.morphs={};for(const name of new Set([...Object.keys(left),...Object.keys(right)]))result.morphs[name]=(left[name]||0)*(1-f)+(right[name]||0)*f;continue;}
  if(channel==='scale')result.uniformScale=(a.uniformScale??o.uniformScale??1)*(1-f)+(b.uniformScale??o.uniformScale??1)*f;
  const field=CHANNEL_FIELDS[channel][0],left=a[field]??o[field],right=b[field]??o[field];if(left===undefined||right===undefined)continue;
  if(field==='fov')result[field]=left+(right-left)*f;else{let value=field==='rotation'?left.map((v,i)=>{const raw=right[i]-v;/* Canonical angles cross the seam by the short arc; authored turns outside +/-180 stay unwrapped. */const delta=Math.abs(v)<=180&&Math.abs(right[i])<=180&&Math.abs(raw)>180?((raw%360+540)%360)-180:raw;return v+delta*f;}):lerp(left,right,f);if(field==='cameraUp'){const len=Math.hypot(...value);value=len>1e-8?value.map(v=>v/len):left;}result[field]=value;}
 }
 // Motion-capture foot targets are stored alongside pose keys. They follow
 // the same interpolation so the runtime IK solver can consume them during
 // playback and export.
 const ikKeys=all.filter(k=>hasChannel(k,'pose')&&k.ikTargets&&typeof k.ikTargets==='object');
 if(ikKeys.length){const targets={};for(const side of ['leftFoot','rightFoot']){let a=ikKeys[0],b=ikKeys.at(-1);for(let i=0;i<ikKeys.length-1;i++)if(t>=ikKeys[i].time&&t<=ikKeys[i+1].time){a=ikKeys[i];b=ikKeys[i+1];break;}if(t<=ikKeys[0].time)a=b=ikKeys[0];if(t>=ikKeys.at(-1).time)a=b=ikKeys.at(-1);const left=a.ikTargets?.[side],right=b.ikTargets?.[side];if(Array.isArray(left)&&left.length===3&&Array.isArray(right)&&right.length===3){const curve=channelCurve(o,'pose');const f=curveValue(a===b?0:(t-a.time)/(b.time-a.time),curve.curve,curve.bezier);targets[side]=left.map((v,i)=>v+(right[i]-v)*f);}}result.ikTargets=targets;}
 return result;
}
const copyFields=(target,source,channel)=>{for(const field of CHANNEL_FIELDS[channel]){if(source[field]!==undefined)target[field]=structuredClone(source[field]);else delete target[field];}};
export function mergeTimelineKeys(o){const merged=[];for(const key of [...o.keys].sort((a,b)=>a.time-b.time)){let other=merged.find(k=>Math.abs(k.time-key.time)<.00001);if(!other){merged.push(structuredClone(key));continue;}const channels=new Set([...keyChannels(o,other),...keyChannels(o,key)]);for(const channel of keyChannels(o,key))copyFields(other,key,channel);other.channels=[...channels];}o.keys=merged;}
export function removeChannelKey(o,index,channel){const key=o.keys[index];if(!key)return;if(!channel){o.keys.splice(index,1);return;}key.channels=keyChannels(o,key).filter(c=>c!==channel);if(!key.channels.length)o.keys.splice(index,1);}
export function writeChannelKey(o,snapshot,channel){const existing=o.keys.find(k=>Math.abs(k.time-snapshot.time)<.00001);snapshot.id=existing?.id||snapshot.id||crypto.randomUUID();if(!channel){o.keys=o.keys.filter(k=>Math.abs(k.time-snapshot.time)>.00001);o.keys.push(snapshot);}else{snapshot.channels=[channel];o.keys.push(snapshot);}mergeTimelineKeys(o);o.track=true;}
export function moveChannelKey(o,index,channel,time){const key=o.keys[index];if(!key)return;const moved=structuredClone(key);if(channel){moved.channels=[channel];removeChannelKey(o,index,channel);if(o.keys.includes(key))moved.id=crypto.randomUUID();}else o.keys.splice(index,1);moved.time=time;o.keys.push(moved);mergeTimelineKeys(o);}
