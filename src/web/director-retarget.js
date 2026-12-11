import * as T from './three.module.js';
import {fingerKeys,fingerNames} from './director-mocap-data.js';
export const rigNames=['leftArm','rightArm','leftElbow','rightElbow','leftLeg','rightLeg','leftKnee','rightKnee',...fingerKeys];
const aliases={leftArm:['leftarm','左腕'],rightArm:['rightarm','右腕'],leftElbow:['leftforearm','左ひじ','左肘'],rightElbow:['rightforearm','右ひじ','右肘'],leftLeg:['leftupleg','左足'],rightLeg:['rightupleg','右足'],leftKnee:['leftleg','左ひざ','左膝'],rightKnee:['rightleg','右ひざ','右膝']};
for(const side of ['left','right'])for(let f=0;f<5;f++)for(let i=1;i<=3;i++){const name=fingerNames[f],jp=['親指','人指','中指','薬指','小指'][f];aliases[side+name+i]=[side+'hand'+name.toLowerCase()+i,(side==='left'?'左':'右')+jp+(name==='Thumb'?i-1:i)];}
export function rigBones(root){const result=[];root.traverse(n=>{if(n.isBone)result.push(n);});return result;}
export function inferRigMap(root){const map={};for(const bone of rigBones(root)){const name=bone.name.normalize('NFKC').toLowerCase().replace(/[^a-z0-9一-龥ぁ-ん]/g,'').replace('mixamorig','');for(const key of rigNames)if(aliases[key].includes(name))map[key]=bone.name;}return map;}
export function applyRigPose(root,angles,map,axes={}){
 const bones=new Map(rigBones(root).map(b=>[b.name,b]));root.updateWorldMatrix(true,true);
 const rootQ=root.getWorldQuaternion(new T.Quaternion()),down=new T.Vector3(0,-1,0);
 for(const key of rigNames){
  const bone=bones.get(map?.[key]);if(!bone||!angles?.[key])continue;
  if(fingerKeys.includes(key)){bone.userData.directorRestQuaternion||=bone.quaternion.toArray();const axis=new T.Vector3(...(axes[key]||[1,0,0])).normalize(),basis=new T.Quaternion().setFromUnitVectors(new T.Vector3(1,0,0),axis),rotation=new T.Quaternion().setFromEuler(new T.Euler(...angles[key].map(T.MathUtils.degToRad)));rotation.premultiply(basis).multiply(basis.clone().invert());bone.quaternion.fromArray(bone.userData.directorRestQuaternion).multiply(rotation);bone.updateWorldMatrix(false,true);continue;}
  const child=bone.children.find(n=>n.isBone&&n.position.lengthSq()>1e-8);if(!child)continue;
  bone.userData.directorRestQuaternion||=bone.quaternion.toArray();
  const rest=new T.Quaternion().fromArray(bone.userData.directorRestQuaternion),restDirection=child.position.clone().normalize().applyQuaternion(rest);
  const source=new T.Quaternion().setFromEuler(new T.Euler(...angles[key].map(T.MathUtils.degToRad)));
  const parentKey=key.includes('Elbow')?key.replace('Elbow','Arm'):key.includes('Knee')?key.replace('Knee','Leg'):null;
  if(parentKey&&angles[parentKey])source.premultiply(new T.Quaternion().setFromEuler(new T.Euler(...angles[parentKey].map(T.MathUtils.degToRad))));
  const target=down.clone().applyQuaternion(source).applyQuaternion(rootQ);
  const parentQ=bone.parent.getWorldQuaternion(new T.Quaternion());target.applyQuaternion(parentQ.invert());
  bone.quaternion.copy(new T.Quaternion().setFromUnitVectors(restDirection,target.normalize()).multiply(rest));bone.updateWorldMatrix(false,true);
 }
}
export class PoseFilter {
 constructor(){this.tracks=new Map();}
 update(angles,time){const result={};for(const [name,value] of Object.entries(angles)){
  const q=new T.Quaternion().setFromEuler(new T.Euler(...value.map(T.MathUtils.degToRad))),old=this.tracks.get(name);
  if(old){const alpha=1-Math.exp(-Math.min(100,Math.max(1,time-old.at))/120);old.q.slerp(q,alpha);old.at=time;}else this.tracks.set(name,{q,at:time});
 }
 for(const [name,track] of this.tracks){if(time-track.at>500)continue;const e=new T.Euler().setFromQuaternion(track.q);result[name]=[e.x,e.y,e.z].map(T.MathUtils.radToDeg);}return result;}
}
