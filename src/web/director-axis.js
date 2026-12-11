import {Vector3} from './three.module.js';
// 视口角上的方向球：六个轴端按当前视角投到 72×72 的小圆里，点哪个就切到哪个正视角。
// 屏幕「右」取世界上方 × 视线；正对头顶 / 脚底时这个叉积是零，就沿用上一帧的「右」，翻过极点也不会突然转 180°。
const SIZE=72,MID=SIZE/2,POLE_R=28,STEM_R=22.4,PICK_R=10.5,EPS=1e-8;
const GREY='#888888';
export const axisDirections=[
 ['x','右侧视角',[1,0,0],'#fd5b5d'],['y','俯视',[0,1,0],'#38e2b3'],['z','正面视角',[0,0,1],'#4d79ff'],
 ['nx','左侧视角',[-1,0,0],GREY],['ny','仰视',[0,-1,0],GREY],['nz','背面视角',[0,0,-1],GREY],
];
const WORLD_UP=new Vector3(0,1,0);

// 视线（从注视点指向相机）和屏幕右、上三根轴；memory 存上一帧的「右」
function viewBasis(camera,target,memory){
 const back=target?camera.position.clone().sub(target):camera.getWorldDirection(new Vector3()).negate();
 if(back.lengthSq()<EPS)camera.getWorldDirection(back).negate();
 back.normalize();
 const right=new Vector3().crossVectors(WORLD_UP,back),hasMemory=memory.lengthSq()>EPS;
 if(right.lengthSq()<EPS)right.copy(hasMemory?memory:new Vector3(1,0,0));
 else{right.normalize();if(hasMemory&&right.dot(memory)<0)right.negate();}
 memory.copy(right);
 return {back,right,up:new Vector3().crossVectors(back,right).normalize()};
}

export function projectAxisNavigator(camera,target,previous){
 const {back,right,up}=viewBasis(camera,target,previous);
 return axisDirections.map(([key,label,dir,color])=>{
  const v=new Vector3(...dir),sx=v.dot(right),sy=v.dot(up);
  return {key,label,color,positive:key.length===1,x:MID+POLE_R*sx,y:MID-POLE_R*sy,lx:MID+STEM_R*sx,ly:MID-STEM_R*sy,z:v.dot(back)};
 });
}

const SVG_NS='http://www.w3.org/2000/svg';
const svgNode=(tag,attrs={})=>{const node=document.createElementNS(SVG_NS,tag);for(const name in attrs)node.setAttribute(name,String(attrs[name]));return node;};

export function createAxisNavigator(parent){
 const root=document.createElement('div');
 root.className='dc-axis';root.setAttribute('role','group');root.setAttribute('aria-label','视角方向');
 const svg=svgNode('svg',{viewBox:'0 0 '+SIZE+' '+SIZE,'aria-hidden':'true'});
 svg.append(svgNode('circle',{cx:MID,cy:MID,r:MID-1,stroke:'none',fill:'rgba(22,24,34,0.92)'}));
 root.append(svg);
 const poles={};
 for(const [key,label] of axisDirections){
  const stem=svgNode('line',{x1:MID,y1:MID,'stroke-width':'.8'}),dot=svgNode('circle',{r:'4.5',stroke:'none'}),group=svgNode('g');
  group.append(stem,dot);svg.append(group);
  const button=document.createElement('button');
  button.dataset.action='axis:'+key;button.setAttribute('aria-label',label);button.title=label;root.append(button);
  poles[key]={group,stem,dot,button};
 }
 parent.prepend(root);
 const memory=new Vector3(1,0,0);let layout=[],stacking='';
 // 鼠标点在圆里：离哪个轴端最近（同距离先算前面的）且不超过 10.5 就当点了它；键盘触发的点击直接落在按钮上，这里不管
 root.addEventListener('click',event=>{
  if(event.detail===0)return;
  event.stopPropagation();
  const box=root.getBoundingClientRect(),px=(event.clientX-box.left)*SIZE/box.width,py=(event.clientY-box.top)*SIZE/box.height;
  const frontFirst=[...layout].sort((a,b)=>b.z-a.z);let pick=null,gap=Infinity;
  for(const pole of frontFirst){const d=Math.hypot(px-pole.x,py-pole.y);if(d<gap){pick=pole;gap=d;}}
  if(pick&&gap<PICK_R)poles[pick.key].button.click();
 });
 const paint=pole=>{
  const {button,stem,dot}=poles[pole.key],faint=pole.positive?'1':pole.z>0?'.8':'.4';
  Object.assign(button.style,{left:pole.x+'px',top:pole.y+'px',zIndex:String(Math.round((pole.z+1)*10)+1)});
  for(const [name,value] of [['x2',pole.lx],['y2',pole.ly],['stroke',pole.color],['opacity',pole.positive?'1':'.3']])stem.setAttribute(name,String(value));
  for(const [name,value] of [['cx',pole.x],['cy',pole.y],['fill',pole.color],['opacity',faint]])dot.setAttribute(name,String(value));
 };
 return {
  update(camera,visible=true,target){
   root.hidden=!visible;if(!visible)return;
   layout=projectAxisNavigator(camera,target,memory);
   // 远的先画、近的后画，叠放次序变了才重排
   const backToFront=[...layout].sort((a,b)=>a.z-b.z),next=backToFront.map(p=>p.key).join();
   if(next!==stacking){for(const pole of backToFront)svg.append(poles[pole.key].group);stacking=next;}
   layout.forEach(paint);
  },
  dispose(){root.remove();},
 };
}
