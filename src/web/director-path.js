import {curveValue} from './director-animation.js';
export function alignPathStart(points,forward){
 if(points.length<2||!forward)return points;const norm=Math.hypot(forward[0],forward[2]),a=points[0],distance=Math.hypot(...points[1].position.map((v,k)=>v-a.position[k]));if(norm<=1e-4||distance<=1e-4)return points;
 const length=Math.min(Math.max(distance/3,.001),1.5);a.out=a.position.map((v,k)=>v+(k===1?0:forward[k]/norm*length));if(a.mode==='vertex')a.mode='asymmetric';return points;
}
export function extendPathEndpoint(path,index,position){
 if(path.points.length<2||path.points.length>=120||index!==0&&index!==path.points.length-1||!position.every(v=>Number.isFinite(v)&&Math.abs(v)<=10000))return null;
 const first=index===0,source=path.points[index],p={position:[...position],mode:source.mode==='vertex'?'vertex':'asymmetric'};if(source.mode!=='vertex')p[first?'out':'in']=position.map((v,k)=>v+(source.position[k]-v)/3);if(first)path.points.unshift(p);else path.points.push(p);smoothAutoHandles(path.points);invalidatePath(path);return first?0:path.points.length-1;
}
// 存盘时「不填 handleMode」的点：手柄 = 锚点 ∓ (后一点 − 前一点)/6（Catmull-Rom 换算成三次贝塞尔），端点只留朝内那一侧。
export function smoothAutoHandles(points){
 points.forEach((p,i)=>{if(p.mode!=='auto')return;const prev=points[i-1]?.position||p.position,next=points[i+1]?.position||p.position,d=next.map((v,k)=>(v-prev[k])/6);if(i>0)p.in=p.position.map((v,k)=>v-d[k]);else delete p.in;if(i<points.length-1)p.out=p.position.map((v,k)=>v+d[k]);else delete p.out;});return points;
}
// 画完 / 预设的路径都把原点放到锚点+手柄包围盒中心（「运动轨迹」页显示的位置就是这个数），点改存成相对坐标。
export function centerMotionPath(path){
 const all=path.points.flatMap(p=>[p.position,p.in,p.out].filter(Boolean));if(!all.length)return path;const center=[0,1,2].map(k=>{let lo=Infinity,hi=-Infinity;for(const p of all){lo=Math.min(lo,p[k]);hi=Math.max(hi,p[k]);}return (lo+hi)/2;});
 path.points=path.points.map(p=>({...p,...Object.fromEntries(['position','in','out'].filter(k=>p[k]).map(k=>[k,p[k].map((v,i)=>v-center[i])]))}));path.position=path.position.map((v,i)=>v+center[i]);invalidatePath(path);return path;
}
export function installPathExtension(surface,{pick,project,create,move,finish}){
 let drag=null,timer=null,disposed=false;const stop=e=>{e.preventDefault();e.stopImmediatePropagation();};
 const clear=()=>{if(timer!==null)clearTimeout(timer);timer=null;};
 const end=cancel=>{const d=drag;if(!d)return;clear();drag=null;if(surface.hasPointerCapture?.(d.id))surface.releasePointerCapture(d.id);finish(d,cancel);};
 const start=e=>{if(disposed||drag||e.button!==0)return;const context=pick(e);if(!context)return;const point=project(e,context);if(!point)return;stop(e);drag={...context,id:e.pointerId,x:e.clientX,y:e.clientY,point,down:true,created:false};try{surface.setPointerCapture(e.pointerId);}catch{}timer=setTimeout(()=>{timer=null;const d=drag;if(!d)return;if(d.blank)d.created=create(d,d.point);if(!d.down)end(false);},180);};
 const update=e=>{const d=drag;if(!d||d.id!==e.pointerId||!d.down)return;stop(e);const p=project(e,d);if(!p)return;if(!d.created&&Math.hypot(e.clientX-d.x,e.clientY-d.y)<4)return;clear();if(!d.created)d.created=create(d,d.blank?d.point:p);if(d.created)move(d,p);};
 const up=e=>{const d=drag;if(!d||d.id!==e.pointerId)return;stop(e);d.down=false;if(d.created||timer===null||!d.blank)end(false);};
 const lost=e=>{if(drag?.id===e.pointerId&&drag.down)end(true);};
 const key=e=>{if(!drag||!['Escape','Enter'].includes(e.key))return;stop(e);end(e.key==='Escape');};
 surface.addEventListener('pointerdown',start,true);surface.addEventListener('pointermove',update,true);surface.addEventListener('pointerup',up,true);surface.addEventListener('pointercancel',up,true);surface.addEventListener('lostpointercapture',lost,true);surface.ownerDocument.addEventListener('keydown',key,true);
 return ()=>{disposed=true;end(true);surface.removeEventListener('pointerdown',start,{capture:true});surface.removeEventListener('pointermove',update,{capture:true});surface.removeEventListener('pointerup',up,{capture:true});surface.removeEventListener('pointercancel',up,{capture:true});surface.removeEventListener('lostpointercapture',lost,{capture:true});surface.ownerDocument.removeEventListener('keydown',key,{capture:true});};
}
// Reference drawing finalization: 0.03 dedup, XZ RDP 0.12, neighbor tangents / 6.
export function finishDrawnPoints(points,mode,handles=new Map()){
 let kept=[];for(let i=0;i<points.length;i++){const position=points[i];if(!kept.length||Math.hypot(...position.map((v,k)=>v-kept.at(-1).position[k]))>=.03)kept.push({position:[...position],handle:handles.get(i)});}
 if(mode==='pencil'){
  const simplify=items=>{if(items.length<=2)return items;const a=items[0].position,b=items.at(-1).position,dx=b[0]-a[0],dz=b[2]-a[2],length=dx*dx+dz*dz;let max=0,index=0;for(let i=1;i<items.length-1;i++){const p=items[i].position,t=length<=1e-8?0:Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[2]-a[2])*dz)/length)),distance=Math.hypot(p[0]-a[0]-t*dx,p[2]-a[2]-t*dz);if(distance>max){max=distance;index=i;}}return max<=.12?[items[0],items.at(-1)]:[...simplify(items.slice(0,index+1)).slice(0,-1),...simplify(items.slice(index))];};
  kept=simplify(kept);
 }
 if(kept.length>120)kept=mode==='pen'?kept.slice(0,120):Array.from({length:120},(_,i)=>kept[Math.round(i/119*(kept.length-1))]);
 return kept.map((p,i)=>{
  const prev=kept[i-1]?.position||p.position,next=kept[i+1]?.position||p.position,delta=next.map((v,k)=>(v-prev[k])/6),handle=p.handle;
  if(handle&&!Array.isArray(handle))return {position:p.position,mode:handle.mode||'symmetric',...(handle.in?{in:[...handle.in]}:{}),...(handle.out?{out:[...handle.out]}:{})};
  return {position:p.position,mode:handle?'symmetric':i===0?'asymmetric':'auto',...(i>0||handle?{in:handle?p.position.map((v,k)=>2*v-handle[k]):p.position.map((v,k)=>v-delta[k])}:{}),...(i<kept.length-1||handle?{out:handle?[...handle]:p.position.map((v,k)=>v+delta[k])}:{})};
 });
}
export function pathPoint(path,t){
 // auto 点的手柄现算（不信存盘的 in/out），外部写进来没带手柄的 auto 点也一样顺滑。
 const points=path.points,n=points.length-1,u=Math.max(0,Math.min(1,t))*n,i=Math.min(n-1,Math.floor(u)),f=u-i,a=points[i],b=points[i+1],p=a.position,auto=(k,s)=>{const c=points[k].position,prev=points[k-1]?.position||c,next=points[k+1]?.position||c;return c.map((v,j)=>v+s*(next[j]-prev[j])/6);},q=a.mode==='vertex'?p:a.mode==='auto'?auto(i,1):(a.out||p),r=b.mode==='vertex'?b.position:b.mode==='auto'?auto(i+1,-1):(b.in||b.position);
 return [0,1,2].map(k=>(1-f)**3*p[k]+3*(1-f)**2*f*q[k]+3*(1-f)*f*f*r[k]+f**3*b.position[k]);
}
export function transformPathPoint(path,p){
 let [x,y,z]=p.map((v,i)=>v*path.scale[i]);const [a,b,c]=path.rotation.map(v=>v*Math.PI/180);
 // Three.js XYZ Euler applies Z, then Y, then X to vectors.
 [x,y]=[x*Math.cos(c)-y*Math.sin(c),x*Math.sin(c)+y*Math.cos(c)];[x,z]=[x*Math.cos(b)+z*Math.sin(b),-x*Math.sin(b)+z*Math.cos(b)];[y,z]=[y*Math.cos(a)-z*Math.sin(a),y*Math.sin(a)+z*Math.cos(a)];return [x+path.position[0],y+path.position[1],z+path.position[2]];
}
// transformPathPoint 的逆：世界坐标 → 路径自身坐标（先减位置，再按 X、Y、Z 反着转回去，最后除缩放）
export function untransformPathPoint(path,p){
 let [x,y,z]=p.map((v,i)=>v-path.position[i]);const [a,b,c]=path.rotation.map(v=>-v*Math.PI/180);
 [y,z]=[y*Math.cos(a)-z*Math.sin(a),y*Math.sin(a)+z*Math.cos(a)];[x,z]=[x*Math.cos(b)+z*Math.sin(b),-x*Math.sin(b)+z*Math.cos(b)];[x,y]=[x*Math.cos(c)-y*Math.sin(c),x*Math.sin(c)+y*Math.cos(c)];
 return [x,y,z].map((v,i)=>v/(path.scale[i]||1));
}
const tables=new WeakMap();
export function evaluatePath(path,time,start,end,curve,bezier){
 let table=tables.get(path);if(!table){const count=Math.min(2400,Math.max(100,(path.points.length-1)*24)),lengths=[0];let prev=transformPathPoint(path,pathPoint(path,0));for(let i=1;i<=count;i++){const next=transformPathPoint(path,pathPoint(path,i/count));lengths.push(lengths.at(-1)+Math.hypot(...next.map((v,k)=>v-prev[k])));prev=next;}table={lengths,count,total:lengths.at(-1)};tables.set(path,table);}
 const progress=curveValue((time-start)/Math.max(.001,end-start),curve,bezier),distance=progress*table.total;let lo=0,hi=table.count;while(lo+1<hi){const mid=(lo+hi)>>1;if(table.lengths[mid]<distance)lo=mid;else hi=mid;}const fraction=(distance-table.lengths[lo])/Math.max(1e-12,table.lengths[hi]-table.lengths[lo]),t=(lo+Math.min(1,Math.max(0,fraction)))/table.count;
 const point=transformPathPoint(path,pathPoint(path,t)),a=transformPathPoint(path,pathPoint(path,Math.max(0,t-.0001))),b=transformPathPoint(path,pathPoint(path,Math.min(1,t+.0001)));return {point,tangent:b.map((v,i)=>v-a[i]),progress};
}
export function invalidatePath(path){tables.delete(path);}
export function editPathPoint(path,index,part,value){
 const p=path.points[index],old=p.position;
 if(part==='position'){const d=value.map((v,i)=>v-old[i]);p.position=[...value];for(const key of ['in','out'])if(p[key])p[key]=p[key].map((v,i)=>v+d[i]);}
 else{if(p.mode==='auto')p.mode='symmetric';p[part]=[...value];if(p.mode==='symmetric')p[part==='in'?'out':'in']=value.map((v,i)=>2*p.position[i]-v);else if(p.mode==='vertex')p.mode='asymmetric';}smoothAutoHandles(path.points);invalidatePath(path);
}
export function makeMotionPath(id,points,name='运动路径'){
 return {id,name,position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],points:points.map(position=>({position:[...position],mode:'vertex'}))};
}
// Reference rb/rv: presets start at the actor and follow its horizontal heading.
export function makePresetMotionPath(id,origin,forward,shape,name=shape){
 const length=Math.hypot(forward[0],forward[2]),f=length>1e-4?[forward[0]/length,0,forward[2]/length]:[0,0,1],right=[f[2],0,-f[0]];
 const add=(a,b,k=1)=>a.map((v,i)=>v+b[i]*k),at=(x,z)=>add(add(origin,right,x),f,z),point=(position,mode='vertex',inPoint,outPoint)=>({position,mode,...(inPoint?{in:inPoint}:{}),...(outPoint?{out:outPoint}:{})});
 let points;
 if(shape==='圆环路径'){
  const h=1.1045694996,a=at(0,0),b=at(-2,2),c=at(-4,0),d=at(-2,-2);
  points=[point(a,'symmetric',add(a,f,-h),add(a,f,h)),point(b,'symmetric',add(b,right,h),add(b,right,-h)),point(c,'symmetric',add(c,f,h),add(c,f,-h)),point(d,'symmetric',add(d,right,-h),add(d,right,h)),point([...a],'symmetric',add(a,f,-h))];
 }else points=(shape==='矩形路径'?[[0,0],[0,3],[4,3],[4,0],[0,0]]:[[0,0],[0,4]]).map(([x,z])=>point(at(x,z)));
 return centerMotionPath({...makeMotionPath(id,[],name),points});
}
export function validateMotionPaths(s){
 const fail=m=>{throw Error('导演台路径：'+m);},vec=(v,scale=false)=>Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&x>=(scale?.01:-10000)&&x<=(scale?100:10000));
 if(s.paths!==undefined&&(!Array.isArray(s.paths)||s.paths.length>64))fail('最多64条路径');const ids=new Set();
 for(const path of s.paths||[]){if(!path||typeof path.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(path.id)||ids.has(path.id))fail('ID无效或重复');ids.add(path.id);if(typeof path.name!=='string'||path.name.length>100)fail('名称无效');if(!vec(path.position)||!vec(path.rotation)||!vec(path.scale,true))fail('变换无效');if(!Array.isArray(path.points)||path.points.length<2||path.points.length>120)fail('需要2–120个控制点');for(const p of path.points)if(!p||!vec(p.position)||!['vertex','symmetric','asymmetric','auto'].includes(p.mode)||(p.in!==undefined&&!vec(p.in))||(p.out!==undefined&&!vec(p.out)))fail('控制点无效');}
 for(const o of s.objects||[]){if(o.pathId!==undefined&&(typeof o.pathId!=='string'||!ids.has(o.pathId)))fail('路径引用无效');if(o.pathOrient!==undefined&&typeof o.pathOrient!=='boolean')fail('朝向开关无效');if(o.pathId){if(o.follow)fail('路径与跟随不能同时启用');if(o.track===false)fail('路径需要动画轨道');if(!Number.isFinite(o.pathStart)||!Number.isFinite(o.pathEnd)||o.pathStart<0||o.pathEnd>s.duration||o.pathEnd<=o.pathStart)fail('路径时间范围无效');}}
}
