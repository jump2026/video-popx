import * as T from './three.module.js';
// 参考道具：每件 = 一张零件表，零件写「形状和尺寸 / 颜色 / 摆在哪（可列多处，共用一份几何和材质）/ 转角 / 拉伸」。
// 零件按搭的先后排（材质也按这个先后建，深度相同时谁先画就看它）；front 的零件放在组里最前面，ink 同名的零件共用一份材质。
// 尺寸、颜色是定好的数。

// 形状：零件里写哪个键就用哪种几何，值是这种几何的参数
const SOLIDS={
 box:(w,h,d)=>new T.BoxGeometry(w,h,d),
 post:(top,bottom,h)=>new T.CylinderGeometry(top,bottom,h,12),
 drum:(top,bottom,h,sides)=>new T.CylinderGeometry(top,bottom,h,sides),
 cone:(r,h,sides)=>new T.ConeGeometry(r,h,sides),
 ball:(r,ws,hs)=>new T.SphereGeometry(r,ws,hs),
 donut:(r,tube,rs,ts)=>new T.TorusGeometry(r,tube,rs,ts),
 disc:(inner,outer,sides)=>new T.RingGeometry(inner,outer,sides),
 pebble:(r,detail)=>new T.DodecahedronGeometry(r,detail),
 sheet:(w,h)=>new T.PlaneGeometry(w,h),
};
const SOLID_KEYS=Object.keys(SOLIDS);

// 颜色：'#rgb' 是哑光（粗糙 .7、金属 .1）；['#rgb', 金属度] 换金属度；对象就原样当材质参数
const SHELL={color:'#d7e7ff',roughness:.62,metalness:.04};
const toMaterialOptions=paint=>typeof paint==='string'?{color:paint,roughness:.7,metalness:.1}
 :Array.isArray(paint)?{color:paint[0],roughness:.7,metalness:paint[1]}:paint;

const WOOD='#8B6914',HALF_PI=Math.PI/2;
const shellPiece=(solid,y,turn)=>[{...solid,paint:SHELL,at:[0,y,0],turn}];
const conifer=(trunk,tiers,tierHeight,leaf)=>[
 trunk,
 ...tiers.map(([y,r])=>({cone:[r,tierHeight,8],paint:leaf,ink:'leaf',front:true,at:[0,y,0]})),
];
const flight=Array.from({length:5},(_,step)=>({box:[1.2,.18,.3*(5-step)],paint:'#9e9080',at:[0,.18*step+.09,.3*(5-step)/2-.75]}));
const wall=width=>[{box:[width,2.4,.15],paint:'#c8beb2',at:[0,1.2,0]}];

// [界面名, 存档 key, 零件表]；顺序就是道具菜单的顺序
const CATALOG=[
 ['立方体','mesh_cube',shellPiece({box:[.8,.8,.8]},.4)],
 ['球体','mesh_sphere',shellPiece({ball:[.45,32,18]},.45)],
 ['圆柱体','mesh_cylinder',shellPiece({drum:[.42,.42,.9,32]},.45)],
 ['圆环','mesh_torus',shellPiece({donut:[.34,.12,20,48]},.46)],
 ['圆锥','mesh_cone',shellPiece({cone:[.45,.9,32]},.45)],
 ['四棱锥','mesh_pyramid',shellPiece({cone:[.48,.9,4]},.45,[0,Math.PI/4,0])],
 ['椅子','chair',[
  {box:[.44,.04,.42],paint:'#5C4510',at:[0,.48,0]},
  {box:[.44,.4,.04],paint:WOOD,at:[0,.68,-.2]},
  {box:[.04,.48,.04],paint:WOOD,front:true,at:[[-.18,.24,-.16],[.18,.24,-.16],[-.18,.24,.16],[.18,.24,.16]]},
 ]],
 ['沙发','sofa',[
  {box:[1.4,.28,.7],paint:'#2d3748',at:[0,.14,0]},
  {box:[1.3,.18,.55],paint:'#4a5568',at:[0,.37,.05]},
  {box:[1.4,.5,.12],paint:'#4a5568',at:[0,.56,-.3]},
  {box:[.14,.28,.7],paint:'#2d3748',at:[-.63,.48,0]},
  {box:[.14,.28,.7],paint:'#2d3748',at:[.63,.48,0]},
 ]],
 ['方桌','square_table',[
  {box:[1.2,.06,.65],paint:'#7c5c30',at:[0,.76,0]},
  {box:[.06,.72,.06],paint:'#5a4020',front:true,at:[[-.54,.36,-.27],[.54,.36,-.27],[-.54,.36,.27],[.54,.36,.27]]},
 ]],
 ['圆桌','round_table',[
  {drum:[.55,.55,.06,24],paint:'#7c5c30',at:[0,.76,0]},
  {post:[.06,.06,.72],paint:'#5a4020',at:[0,.36,0]},
 ]],
 ['墙体（2米）','wall_2m',wall(2)],
 ['墙体（3米）','wall_3m',wall(3)],
 ['立柱','column',[
  {post:[.15,.18,2.6],paint:'#d4cfc8',at:[0,1.3,0]},
  {post:[.25,.2,.15],paint:'#bcb6b0',at:[0,2.67,0]},
  {post:[.22,.22,.12],paint:'#bcb6b0',at:[0,.06,0]},
 ]],
 ['楼梯','staircase',flight],
 ['小树','tree_small',conifer({post:[.05,.08,.7],paint:'#5C3A1E',at:[0,.35,0]},[[.7,.45],[1.05,.35],[1.35,.22]],.48,'#3a8c40')],
 ['大树','tree_large',conifer({post:[.1,.15,1.2],paint:'#5C3A1E',at:[0,.6,0]},[[1.2,.8],[1.75,.62],[2.25,.44]],.75,'#2e7d32')],
 ['岩石','rock',[{pebble:[.35,0],paint:'#888880',at:[0,.25,0],stretch:[1.2,.7,1]}]],
 ['灌木','bush',[
  {ball:[.32,8,6],paint:'#4a7c40',ink:'leaf',at:[0,.25,0]},
  {ball:[.24,8,6],paint:'#4a7c40',ink:'leaf',at:[-.22,.2,.1]},
  {ball:[.24,8,6],paint:'#4a7c40',ink:'leaf',at:[.2,.2,-.1]},
 ]],
 ['汽车','car',[
  {box:[1.8,.5,.9],paint:'#3366cc',at:[0,.5,0]},
  {box:[1.1,.42,.82],paint:'#2255aa',at:[-.1,.96,0]},
  {box:[.04,.38,.75],paint:'#88aade',at:[.42,.85,0]},
  {box:[.04,.38,.75],paint:'#88aade',at:[-.62,.85,0]},
  {drum:[.2,.2,.12,16],paint:['#222222',.3],turn:[HALF_PI,0,0],front:true,at:[[.62,.22,.46],[.62,.22,-.46],[-.62,.22,.46],[-.62,.22,-.46]]},
 ]],
 ['自行车','bicycle',[
  {donut:[.28,.04,8,24],paint:['#333333',.3],turn:[0,HALF_PI,0],at:[[.5,.3,0],[-.5,.3,0]]},
  {box:[1,.04,.04],paint:'#555555',at:[0,.5,0]},
  {box:[.25,.04,.12],paint:'#222222',at:[-.3,.65,0]},
  {box:[.08,.04,.35],paint:'#666666',at:[.42,.72,0]},
 ]],
 ['路灯','streetlamp',[
  {post:[.04,.06,3.2],paint:'#888888',at:[0,1.6,0]},
  {box:[.6,.04,.04],paint:'#888888',at:[.3,3.22,0]},
  {ball:[.12,10,8],paint:'#ffffcc',at:[.6,3.22,0]},
 ]],
 ['长椅','bench',[
  {box:[1.4,.06,.4],paint:WOOD,at:[0,.44,0]},
  {box:[1.4,.36,.06],paint:'#7a5c10',at:[0,.62,-.18]},
  {box:[.06,.42,.35],paint:['#666666',.4],front:true,at:[[-.6,.21,0],[.6,.21,0]]},
 ]],
 ['垃圾桶','trash_bin',[
  {post:[.18,.15,.6],paint:'#336633',at:[0,.3,0]},
  {post:[.19,.19,.05],paint:'#224422',at:[0,.62,0]},
 ]],
 ['箭头','arrow',[
  {box:[.6,.08,.18],paint:'#FF9900',at:[-.15,.04,0]},
  {cone:[.18,.3,4],paint:'#FF9900',turn:[0,0,-HALF_PI],at:[.3,.04,0]},
 ]],
 ['区域标记','area_marker',[
  {disc:[.45,.5,36],paint:{color:'#FF4444',side:T.DoubleSide,transparent:true,opacity:.8},turn:[-HALF_PI,0,0],at:[0,.01,0]},
  {post:[.015,.015,1.2],paint:'#FF4444',at:[0,.6,0]},
  {ball:[.06,10,8],paint:'#FF4444',at:[0,1.26,0]},
 ]],
 // 展示板：板面打 _isImagePlane 记号，导演台载入图片时找它换贴图
 ['展示板','image_board',[
  {box:[.04,1.5,.04],paint:'#888888',at:[0,.75,0]},
  {sheet:[1,.7],paint:{color:'#888888',roughness:.5},at:[0,1.5,0],tag:{_isImagePlane:true}},
 ],{isImageBoard:true}],
];

export const propPresets=Object.fromEntries(CATALOG.map(([label,key])=>[label,key]));
const byLabel=new Map(CATALOG.map(entry=>[entry[0],entry]));

// 按零件表搭一件：每条零件一份材质（列了多处的共用它，ink 同名的也共用）；着色（tint）把这件的每份材质都改成同一色
function assembleProp(parts,rootTag,tint){
 const root=new T.Group(),inks=new Map(),materials=[],lead=[],rest=[];
 for(const part of parts){
  const solid=SOLID_KEYS.find(key=>key in part),geometry=SOLIDS[solid](...part[solid]);
  let material=part.ink&&inks.get(part.ink);
  if(!material){
   material=new T.MeshStandardMaterial(toMaterialOptions(part.paint));materials.push(material);
   if(part.ink)inks.set(part.ink,material);
  }
  const spots=typeof part.at[0]==='number'?[part.at]:part.at;
  for(const spot of spots){
   const mesh=new T.Mesh(geometry,material);
   mesh.position.fromArray(spot);
   if(part.turn)mesh.rotation.set(part.turn[0],part.turn[1],part.turn[2]);
   if(part.stretch)mesh.scale.fromArray(part.stretch);
   if(part.tag)Object.assign(mesh.userData,part.tag);
   (part.front?lead:rest).push(mesh);
  }
 }
 root.add(...lead,...rest);
 if(rootTag)Object.assign(root.userData,rootTag);
 if(tint)for(const material of materials)material.color.set(tint);
 return root;
}

export function buildReferenceProp(name,tint){
 const entry=byLabel.get(name);
 return entry?assembleProp(entry[2],entry[3],tint):undefined;
}
