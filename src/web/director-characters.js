import * as T from './three.module.js';
// Archived getDefaultCharacterModelPatch / lB: normalize to 1.75 m, -90° Y,
// then apply the preset scale. The eight files are distinct meshes and rigs.
export const characterColors=['#4F8EF7','#F75353','#34C759','#FF9F0A','#AF52DE','#FF2D55','#5AC8FA','#FFD60A'];
export const characterPresets={
 '标准男性':['male',1.03],'标准女性':['female',.94],'健硕':['muscular',1.14],
 '纤细':['slim',.97],'少年':['teen',.86],'儿童':['child',.63],'宽厚':['broad',1],'二头身':['chibi',.46],
};
export function characterPath(body){return '/director/characters/'+(characterPresets[body]||characterPresets['标准男性'])[0]+'.glb';}
const slots={body:['Root',null],torso:['Spine01','body'],head:['Head','torso'],leftArm:['L_Upperarm','torso'],rightArm:['R_Upperarm','torso'],leftElbow:['L_Forearm','leftArm'],rightElbow:['R_Forearm','rightArm'],leftLeg:['L_Thigh','body'],rightLeg:['R_Thigh','body'],leftKnee:['L_Calf','leftLeg'],rightKnee:['R_Calf','rightLeg']};
// ---- 两种人物共用的「代理关节」：root 下摆一套和骨骼同位置的空组，编辑器转的是它们，再换算回骨骼 ----
const JOINT_PARENT={body:null,torso:'body',head:'torso',leftArm:'torso',rightArm:'torso',leftElbow:'leftArm',rightElbow:'rightArm',leftLeg:'body',rightLeg:'body',leftKnee:'leftLeg',rightKnee:'rightLeg'};
const JOINT_ORDER=Object.keys(JOINT_PARENT);
const POSE_FIELD={leftArm:'l_arm',rightArm:'r_arm',leftElbow:'l_elbow',rightElbow:'r_elbow',leftLeg:'l_leg',rightLeg:'r_leg',leftKnee:'l_knee',rightKnee:'r_knee'};
const poseField=joint=>POSE_FIELD[joint]||joint;
// 从 node 一路乘到 top 底下（不含 top）的旋转
function rotationBelow(top,node,out){out.identity();for(let n=node;n&&n!==top;n=n.parent)out.premultiply(n.quaternion);return out;}
// 模型包围盒的 XZ 中心挪到原点、底面落到 y=0
function standOnOrigin(model){
 model.updateMatrixWorld(true);
 const box=new T.Box3().setFromObject(model);if(box.isEmpty())return;
 const mid=box.getCenter(new T.Vector3());model.position.x-=mid.x;model.position.y-=box.min.y;model.position.z-=mid.z;
}
// 模型现在的包围盒高度
function heightOf(model){model.updateMatrixWorld(true);const box=new T.Box3().setFromObject(model);return box.isEmpty()?0:box.max.y-box.min.y;}
// root > visual > model
function mount(model,dressVisual){const root=new T.Group(),visual=new T.Group();dressVisual(visual);visual.add(model);root.add(visual);root.updateMatrixWorld(true);return {root,visual};}
// links：[{joint, parent, bone}]，祖先在前。每个关节记住骨骼绑定时的局部旋转（restLocal）和相对 root 的旋转（restQ）
function proxyJoints(root,links,{restRotation,label}){
 const joints={},restAt={};
 for(const link of links){
  const world=link.bone.getWorldPosition(new T.Vector3()),pivot=new T.Group(),base=link.parent?restAt[link.parent]:new T.Vector3();
  if(label)pivot.name=label+link.joint;
  restAt[link.joint]=world.clone();pivot.position.subVectors(world,base);
  (link.parent?joints[link.parent]:root).add(pivot);joints[link.joint]=pivot;
  Object.assign(link,{pivot,restLocal:link.bone.quaternion.clone(),restQ:restRotation(link.bone)});
 }
 return {joints,restAt};
}
// 试摆：按语义角把骨骼摆一遍，读出每个关节相对父关节的 XYZ 欧拉（度），再把骨骼放回去。lenient = 坏值（缺字段）的关节跳过
function previewPose(root,links,lenient){
 const spin=new T.Quaternion();
 return pose=>{
  const saved=links.map(link=>link.bone.quaternion.clone()),reached={},angles={};
  try{
   for(const link of links){
    const wanted=lenient?pose?.[poseField(link.joint)]:pose[poseField(link.joint)];if(!wanted)continue;
    const [deg,order]=semanticEuler(link.joint,wanted);if(lenient&&!deg.every(Number.isFinite))continue;
    link.bone.quaternion.copy(link.restLocal).multiply(spin.setFromEuler(new T.Euler(...deg.map(T.MathUtils.degToRad),order)));
   }
   for(const link of links){
    const turned=rotationBelow(root,link.bone,new T.Quaternion()).multiply(link.restQ.clone().invert());reached[link.joint]=turned;
    const base=link.parent?reached[link.parent].clone().invert():new T.Quaternion(),e=new T.Euler().setFromQuaternion(base.multiply(turned));
    angles[link.joint]=[e.x,e.y,e.z].map(T.MathUtils.radToDeg);
   }
   return angles;
  }finally{saved.forEach((q,i)=>links[i].bone.quaternion.copy(q));}
 };
}
// 读回语义角：从骨骼现在的旋转反算；存档里那份（preferred）和它等价（差 < .001 弧度）就原样用存档的，免得 >90° 的抬手被读成另一组角。
// 没绑上的关节照存档值（lenient 时才会有）
function readPose(links,lenient){
 return (preferred={})=>{
  const out={};
  for(const joint of JOINT_ORDER){
   const field=poseField(joint),link=links.find(l=>l.joint===joint),wish=lenient?preferred?.[field]:preferred[field];
   if(!link){out[field]={...zeroSemantic(joint),...(wish||{})};continue;}
   const delta=link.restLocal.clone().invert().multiply(link.bone.quaternion),order=semanticEuler(joint,zeroSemantic(joint))[1];
   const e=new T.Euler().setFromQuaternion(delta,order);let value=semanticFromEuler(joint,[e.x,e.y,e.z].map(T.MathUtils.radToDeg));
   if(wish){const [deg]=semanticEuler(joint,wish);if(deg.every(Number.isFinite)&&delta.angleTo(new T.Quaternion().setFromEuler(new T.Euler(...deg.map(T.MathUtils.degToRad),order)))<.001)value={...wish};}
   out[field]=value;
  }
  return out;
 };
}
// 一个关节写回骨骼：骨骼局部旋转 = (父骨相对 root 的旋转)⁻¹ · 关节相对 root 的旋转 · 绑定旋转
function settleBone(root,link,aim,up){
 rotationBelow(root,link.pivot,aim).multiply(link.restQ);
 rotationBelow(root,link.bone.parent,up).invert();
 link.bone.quaternion.copy(up.multiply(aim));
}
const resetSkinBounds=model=>model.traverse(n=>{if(n.isSkinnedMesh){n.boundingBox=null;n.boundingSphere=null;}});

// ---- 内置人物 ----
export function prepareCharacter(model,body,color){
 const tall=heightOf(model);
 if(!(Number.isFinite(tall)&&tall>=.001))throw Error('默认人物模型没有有效高度');
 model.scale.multiplyScalar(1.75/tall);standOnOrigin(model);model.rotation.y=-Math.PI/2;
 const preset=characterPresets[body]||characterPresets['标准男性'];
 const {root,visual}=mount(model,v=>v.scale.setScalar(preset[1]));
 const byName=new Map();model.traverse(n=>{if(n.isBone)byName.set(n.name,n);});
 for(const [name] of Object.values(slots))if(!byName.has(name))throw Error('默认人物骨骼缺失：'+name);
 for(const name of ['L_Hand','R_Hand','L_Foot','R_Foot'])if(!byName.has(name))throw Error('默认人物末端骨骼缺失：'+name);
 // 编辑器的关节角是场景里的 XYZ；不改文件里的绑定旋转，把世界里的增量换到每根骨的父坐标系
 const links=Object.entries(slots).map(([joint,[name,parent]])=>({joint,parent,bone:byName.get(name)}));
 const {joints,restAt}=proxyJoints(root,links,{restRotation:bone=>bone.getWorldQuaternion(new T.Quaternion())});
 const limbs={};
 for(const side of ['left','right'])for(const [part,mid,tip] of [['Arm','Elbow','Hand'],['Leg','Knee','Foot']]){
  const top=side+part,bend=side+mid,end=byName.get((side==='left'?'L_':'R_')+tip).getWorldPosition(new T.Vector3());
  limbs[top]={upper:new T.Vector3().subVectors(restAt[bend],restAt[top]).toArray(),lower:end.sub(restAt[bend]).toArray()};
 }
 model.traverse(n=>{
  if(!n.isMesh)return;
  const tinted=[].concat(n.material).map(material=>{const copy=material.clone();copy.color?.set(color);return copy;});
  n.material=tinted.length===1?tinted[0]:tinted;n.userData.directorOwnedMaterials=true;n.frustumCulled=false;
 });
 Object.assign(root.userData,{asset:true,joints,limbs,bodyRig:'glb-v1'});
 root.userData.referencePoseAngles=previewPose(root,links,false);
 root.userData.readReferencePose=readPose(links,false);
 // 只管这套自带骨架（导入模型走它们自己的更新）。环绕视角时父组会一直要求刷新：世界矩阵和姿势都没变就不往下传
 const sync={dirty:true,done:false,world:new T.Matrix4()};
 visual.traverse(n=>{n.updateMatrix();n.matrixAutoUpdate=false;});
 root.updateMatrixWorld=function(){
  if(this.matrixAutoUpdate)this.updateMatrix();
  if(this.parent)this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix);else this.matrixWorld.copy(this.matrix);
  this.matrixWorldNeedsUpdate=false;
  if(sync.done&&!sync.dirty&&sync.world.equals(this.matrixWorld))return;
  for(const child of this.children)child.updateMatrixWorld(true);
  sync.world.copy(this.matrixWorld);sync.done=true;sync.dirty=false;
 };
 const lastPose=new Float64Array(links.length*4).fill(NaN),aim=new T.Quaternion(),up=new T.Quaternion();
 root.userData.updateCharacter=()=>{
  let moved=false;
  links.forEach((link,i)=>{const q=link.pivot.quaternion;[q.x,q.y,q.z,q.w].forEach((v,k)=>{if(lastPose[i*4+k]!==v)moved=true;lastPose[i*4+k]=v;});});
  if(!moved)return false;
  sync.dirty=true;
  for(const link of links){settleBone(root,link,aim,up);link.bone.updateMatrix();}
  root.updateWorldMatrix(true,true);
  // 蒙皮网格的包围盒 three 会缓存，摆完清掉，拾取才准
  resetSkinBounds(model);
  return true;
 };
 return root;
}
// ---- 上传角色（「添加角色 → 本地上传」）----
// 摆放：保持文件原尺寸，包围盒 XZ 中心对到原点、底面落到 y=0，再绕 Y 转 -90°（同内置人物的朝向修正）。不染色。
// 姿势：骨骼名字小写去符号后按下表认 11 个关节（先全等、再包含，一根骨只认一次）；姿势 = 绑定姿态 × 关节角欧拉，
// 轴序和正负同内置人物（身体 / 躯干 / 头 YXZ，上臂 / 大腿 ZXY，肘 / 膝单轴）。没认出来的关节不动，也不提示。
// 名字表是英文常见写法；日文 / 中文那几个是给 PMX 加的。
export const UPLOAD_BONE_NAMES={
 body:['hips','pelvis','hip','root','センター','下半身'],
 torso:['upperchest','chest','spine2','spine1','spine','上半身2','上半身'],
 head:['head','頭','头'],
 leftArm:['leftupperarm','leftarm','lupperarm','larm','upperarml','arml','左腕'],
 rightArm:['rightupperarm','rightarm','rupperarm','rarm','upperarmr','armr','右腕'],
 leftElbow:['leftforearm','leftlowerarm','lforearm','llowerarm','forearml','lowerarml','左ひじ','左肘'],
 rightElbow:['rightforearm','rightlowerarm','rforearm','rlowerarm','forearmr','lowerarmr','右ひじ','右肘'],
 leftLeg:['leftupleg','leftupperleg','leftthigh','lupleg','lupperleg','lthigh','uplegl','upperlegl','thighl','左足'],
 rightLeg:['rightupleg','rightupperleg','rightthigh','rupleg','rupperleg','rthigh','uplegr','upperlegr','thighr','右足'],
 leftKnee:['leftleg','leftlowerleg','leftcalf','lleg','llowerleg','lcalf','legl','lowerlegl','calfl','左ひざ','左膝'],
 rightKnee:['rightleg','rightlowerleg','rightcalf','rleg','rlowerleg','rcalf','legr','lowerlegr','calfr','右ひざ','右膝'],
};
const boneKey=name=>String(name||'').normalize('NFKC').toLowerCase().replace(/[^a-z0-9぀-ヿ一-鿿]/g,'');
/** 名字表认骨骼：返回 {关节名: Bone}，认不出的关节不在里面。先找全等的、再找包含的，一根骨只认一次 */
export function matchUploadBones(model){
 const pool=[];model.traverse(n=>{if(n.isBone)pool.push({bone:n,key:boneKey(n.name),taken:false});});
 const firstFree=same=>names=>{for(const name of names){const slot=pool.find(s=>!s.taken&&same(s.key,name));if(slot)return slot;}return null;};
 const found={},byWhole=firstFree((key,name)=>key===name),byPart=firstFree((key,name)=>key.includes(name));
 Object.entries(UPLOAD_BONE_NAMES).forEach(([joint,names])=>{const slot=byWhole(names)??byPart(names);if(!slot)return;slot.taken=true;found[joint]=slot.bone;});
 return found;
}
// 语义关节角 ↔ 骨骼局部欧拉（轴序、正负同内置人物）
function semanticEuler(joint,a){
 if(joint==='body'||joint==='torso')return [[-a.bend,-a.turn,-a.tilt],'YXZ'];
 if(joint==='head')return [[-a.nod,-a.turn,-a.tilt],'YXZ'];
 if(/(Arm|Leg)$/.test(joint)){const left=joint.startsWith('left');return [[a.raise,left?-a.turn:a.turn,left?a.straddle:-a.straddle],'ZXY'];}
 return [[joint.endsWith('Knee')?-a.bend:a.bend,0,0],'XYZ'];
}
function semanticFromEuler(joint,[x,y,z]){
 if(/(Arm|Leg)$/.test(joint)){const left=joint.startsWith('left');return {raise:x,straddle:left?z:-z,turn:left?-y:y};}
 if(joint==='head')return {nod:-x,turn:-y,tilt:-z};
 if(joint==='body'||joint==='torso')return {bend:-x,turn:-y,tilt:-z};
 return {bend:joint.endsWith('Knee')?-x:x};
}
const zeroSemantic=joint=>/(Elbow|Knee)$/.test(joint)?{bend:0}:joint==='head'?{nod:0,turn:0,tilt:0}:/(Arm|Leg)$/.test(joint)?{raise:0,straddle:0,turn:0}:{bend:0,turn:0,tilt:0};
/**
 * 把一份上传模型（已实例化的克隆）包成上传角色：root > visual(Y -90°) > model。
 * root.userData 和内置人物同一套接口：joints（11 个代理关节，只有认出来的那几个）、referencePoseAngles、readReferencePose、updateCharacter；
 * 外加 matchedBones（关节名 → 骨骼名）给界面和检查用。没有 limbs —— 上传角色不给手脚 IK。
 */
export function prepareUploadedCharacter(model){
 standOnOrigin(model);
 const {root}=mount(model,v=>{v.name='upload-visual';v.rotation.y=-Math.PI/2;});
 const matched=matchUploadBones(model);
 // 父关节没认出来就再往上找
 const nearestParent=joint=>{let up=JOINT_PARENT[joint];while(up&&!matched[up])up=JOINT_PARENT[up];return up;};
 const links=JOINT_ORDER.filter(joint=>matched[joint]).map(joint=>({joint,parent:nearestParent(joint),bone:matched[joint]}));
 const {joints}=proxyJoints(root,links,{restRotation:bone=>rotationBelow(root,bone,new T.Quaternion()),label:'upload-joint-'});
 // 骨骼按层级深度排（祖先先算），写局部四元数时父骨已经是这一帧的姿态
 const depthOf=node=>{let d=0;for(let n=node.parent;n;n=n.parent)d++;return d;};
 const ordered=[...links].sort((a,b)=>depthOf(a.bone)-depthOf(b.bone));
 Object.assign(root.userData,{asset:true,joints,uploadedCharacter:true,matchedBones:Object.fromEntries(links.map(l=>[l.joint,l.bone.name]))});
 root.userData.referencePoseAngles=previewPose(root,links,true);
 // 认出来的关节从骨骼上读；没认出来的照存档里的值（滑块照样能拖，只是什么都不动）
 root.userData.readReferencePose=readPose(links,true);
 // 每次都从代理关节写回骨骼（不做脏检查：动作片段、物理、骨骼映射都可能在上一帧动过同一根骨）
 const aim=new T.Quaternion(),up=new T.Quaternion();
 root.userData.updateCharacter=()=>{
  if(!ordered.length)return false;
  for(const link of ordered)settleBone(root,link,aim,up);
  root.updateMatrixWorld(true);resetSkinBounds(model);
  return true;
 };
 return root;
}
