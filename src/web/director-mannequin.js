import * as T from './three.module.js';
import {bodyDimensions,bodyVariants} from './director-body-dimensions.js';
import {solveLimb3D} from './director-pose.js';
// 参考人台：胶囊和球拼出来的关节人偶。尺寸见 director-body-dimensions.js，各体型只覆盖其中几项。
const VARIANT_BY_BODY={'标准男性':'mannequin','标准女性':'female','健硕':'muscular','纤细':'slim','儿童':'child','少年':'teen','宽厚':'broad','二头身':'chibi'};
const SKIN={color:'#b5cfe8',roughness:.45,metalness:.05,side:T.DoubleSide},KNUCKLE={color:'#3d7899',roughness:.3,metalness:.14,side:T.DoubleSide};
const UNIT=[1,1,1],ORIGIN=[0,0,0],UP=new T.Vector3(0,1,0);

// 搭的过程按「往哪个关节挂什么」一步步写下来：pivot 新开一个关节组，ball 挂球，pill 挂两点之间的胶囊，can 挂圆柱
function mannequinSteps(d){
 const chest=d.torsoLowerH+d.torsoUpperH+.01,steps=[
  ['pivot','root','body',[0,d.hipY,0]],
  ['pivot','body','torso',ORIGIN],
  ['ball','body',d.pelvisR,ORIGIN,[d.pelvisSX,d.pelvisSY,d.pelvisSZ]],
  ['pill','torso',[0,-.01,0],[0,chest,0],d.torsoUpperTop,[.9,1,.72]],
 ],limbs={};
 for(const [side,s] of [['left',-1],['right',1]]){
  const thigh=[.018*s,-d.thighL-.035,0],shin=[.012*s,-d.calfL-.02,0];
  const shoulder=[s*d.armOffsetX,d.armOffsetY,0],upperArm=[s*d.uaOut,-d.uaL-.03,0],foreArm=[s*d.faOut,-d.faL-.02,0];
  const hip=side+'Leg',knee=side+'Knee',arm=side+'Arm',elbow=side+'Elbow';
  steps.push(
   ['pivot','body',hip,[s*d.legSpread,0,0]],
   ['ball',hip,d.thighR*1.2,ORIGIN,UNIT,true],
   ['pill',hip,[0,-1.15*d.thighR,0],thigh,d.thighR],
   ['pivot',hip,knee,thigh],
   ['ball',knee,d.kneeR,ORIGIN,UNIT,true],
   ['pill',knee,[0,-.95*d.kneeR,0],shin,d.calfR],
   ['ball',knee,d.ankleR,shin,UNIT,true],
   ['ball',knee,d.footR,[shin[0],shin[1]-.025,shin[2]+.012],[.82,.58,.74]],
   ['pill','torso',[s*.06,chest-.02,0],shoulder,d.shoulderBallR,[1,1,.78]],
   ['pivot','torso',arm,shoulder],
   ['ball',arm,d.shoulderBallR,ORIGIN,UNIT,true],
   ['pill',arm,[0,-.9*d.shoulderBallR,0],upperArm,d.uaR],
   ['pivot',arm,elbow,upperArm],
   ['ball',elbow,d.elbowR,ORIGIN,UNIT,true],
   ['pill',elbow,[0,-.9*d.elbowR,0],foreArm,d.faR],
   ['ball',elbow,d.wristR,foreArm,UNIT,true],
   ['ball',elbow,d.handR,[foreArm[0]+s*.012,foreArm[1]-.038,.002],[d.handSX,d.handSY,d.handSZ]],
  );
  limbs[arm]={upper:upperArm,lower:foreArm};limbs[hip]={upper:thigh,lower:shin};
 }
 steps.push(
  ['ball','torso',1.3*d.neckBot,[0,chest+.005,0],UNIT,true],
  ['can','torso',[d.neckTop,d.neckBot,d.neckH,16],d.neckY],
  ['pivot','torso','head',[0,d.headY,0]],
  ['ball','head',d.headR,[0,.05,0],[d.headSX,d.headSY,d.headSZ]],
 );
 return {steps,limbs};
}

export function referenceMannequin(object){
 const dims={...bodyDimensions,...bodyVariants[VARIANT_BY_BODY[object.body]||'mannequin']};
 const skin=new T.MeshStandardMaterial(SKIN),knuckle=new T.MeshStandardMaterial(KNUCKLE);
 const root=new T.Group(),joints={},nodes={root},{steps,limbs}=mannequinSteps(dims);
 const place=(mesh,at,scale)=>{mesh.position.fromArray(at);mesh.scale.fromArray(scale);return mesh;};
 const make={
  pivot:(key,at)=>{const group=new T.Group();group.position.fromArray(at);nodes[key]=joints[key]=group;return group;},
  ball:(r,at,scale,isJoint)=>place(new T.Mesh(new T.SphereGeometry(r,24,18),isJoint?knuckle:skin),at,scale),
  pill:(from,to,r,scale=UNIT)=>{
   const a=new T.Vector3(...from),b=new T.Vector3(...to),span=new T.Vector3().subVectors(b,a),length=span.length();
   const mesh=new T.Mesh(new T.CapsuleGeometry(r,Math.max(.001,length-2*r),12,24),skin);
   mesh.position.addVectors(a,b).multiplyScalar(.5);mesh.quaternion.setFromUnitVectors(UP,span.normalize());mesh.scale.fromArray(scale);return mesh;
  },
  can:(size,y)=>{const mesh=new T.Mesh(new T.CylinderGeometry(...size),skin);mesh.position.y=y;return mesh;},
 };
 for(const [kind,parent,...args] of steps)nodes[parent].add(make[kind](...args));
 Object.assign(root.userData,{joints,limbs,bodyRig:'reference-v1'});
 return root;
}
export function solveMannequinLimb(root,limb,point){
 const rest=root?.userData.limbs?.[limb],arm=limb.endsWith('Arm');if(!rest)return solveLimb3D(...point,arm?.38:.47,arm?.32:.5,arm?-1:1);
 const a=new T.Vector3(...rest.upper),b=new T.Vector3(...rest.lower),down=new T.Vector3(0,-1,0),result=solveLimb3D(...point,a.length(),b.length(),arm?-1:1),alignA=new T.Quaternion().setFromUnitVectors(a.normalize(),down),alignB=new T.Quaternion().setFromUnitVectors(b.normalize(),down),q=values=>new T.Quaternion().setFromEuler(new T.Euler(...values.map(T.MathUtils.degToRad))),angles=q=>{const e=new T.Euler().setFromQuaternion(q);return [e.x,e.y,e.z].map(T.MathUtils.radToDeg);};
 return {...result,upper:angles(q(result.upper).multiply(alignA)),lower:angles(alignA.clone().invert().multiply(q(result.lower)).multiply(alignB))};
}
