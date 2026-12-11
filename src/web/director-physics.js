import {createSoftWorld,createSoftBodies} from './director-soft-body.js';
import {MMDPhysics} from './stdlib/animation/MMDPhysics.js';
import {Vector3,Quaternion} from './three.module.js';
let engine;
export async function createPhysics(mesh){
 engine||=import('./ammo.js').then(module=>module.default.call({}));const ammo=await engine;if(mesh.userData.directorDisposed)return null;
 const allocations=new Set(),constructors=new Map();
 const tracked=new Proxy(ammo,{get(target,name){if(name==='destroy')return object=>{allocations.delete(object);target.destroy(object);};const value=target[name];if(typeof value!=='function'||!String(name).startsWith('bt'))return value;if(!constructors.has(name))constructors.set(name,new Proxy(value,{construct(fn,args){const object=Reflect.construct(fn,args);allocations.add(object);return object;}}));return constructors.get(name);}});
 const within=fn=>{const previous=globalThis.Ammo;globalThis.Ammo=tracked;try{return fn();}finally{globalThis.Ammo=previous;}};
 let physics,soft;
 try{physics=within(()=>new MMDPhysics(mesh,mesh.geometry.userData.MMD.rigidBodies,mesh.geometry.userData.MMD.constraints,{unitStep:1/60,maxStepNum:3,...(mesh.geometry.userData.directorPmx?.softBodies?.length?{world:createSoftWorld(tracked)}:{})}));soft=within(()=>createSoftBodies(mesh,physics,tracked,allocations));}catch(error){for(const object of [...allocations].reverse())ammo.destroy(object);throw error;}
 const impulse=new ammo.btVector3(0,0,0);allocations.add(impulse);
 let lastTime,wasEnabled=false,savedPose=null,simulatedPose=null,disposed=false,accumulator=0;
 const savePose=()=>{savedPose=mesh.skeleton.bones.map(b=>({position:b.position.clone(),quaternion:b.quaternion.clone()}));};
 const restorePose=()=>{if(!savedPose)return;mesh.skeleton.bones.forEach((b,i)=>{b.position.copy(savedPose[i].position);b.quaternion.copy(savedPose[i].quaternion);});savedPose=null;mesh.updateMatrixWorld(true);};
 const reset=()=>within(()=>{
  if(disposed)return;
  simulatedPose=null;accumulator=0;
  mesh.updateMatrixWorld(true);physics.reset();impulse.setValue(0,0,0);
  for(const {body} of physics.bodies){body.clearForces();body.setLinearVelocity(impulse);body.setAngularVelocity(impulse);body.activate();}soft?.reset();
 });
 const step=(delta,impulses=[])=>within(()=>{
  if(disposed||!Number.isFinite(delta)||delta<=0)return;
  savePose();mesh.updateMatrixWorld(true);
  accumulator+=Math.min(.05,delta);
  const steps=Math.floor((accumulator+1e-10)*60);accumulator-=steps/60;
  if(!steps){if(simulatedPose)for(const pose of simulatedPose){pose.bone.position.copy(pose.position);pose.bone.quaternion.copy(pose.quaternion);}return;}
  for(let tick=0;tick<steps;tick++){
  for(const entry of impulses){
   const target=physics.bodies[entry.index];if(!target||target.params.type===0||!entry.weight)continue;
   const body=target.body,q=body.getWorldTransform().getRotation(),rotation=new Quaternion(q.x(),q.y(),q.z(),q.w());
   for(const [field,method] of [['velocity','applyCentralImpulse'],['torque','applyTorqueImpulse']]){
    const v=new Vector3(...entry[field]).multiplyScalar(entry.weight);if(entry.local)v.applyQuaternion(rotation);
    impulse.setValue(v.x,v.y,v.z);body[method](impulse);
   }
   body.activate();
  }
  soft?.beforeStep();physics.update(1/60);
  }
  soft?.sync();
  simulatedPose=physics.bodies.filter(b=>b.params.type!==0&&b.params.boneIndex>=0).map(b=>{const bone=mesh.skeleton.bones[b.params.boneIndex];return {bone,position:bone.position.clone(),quaternion:bone.quaternion.clone()};});
 });
 return {step,reset,restorePose,advance(time,enabled,impulses=[]){
  if(disposed||!Number.isFinite(time))return;
  if(!enabled){if(wasEnabled)reset();}
  else if(!wasEnabled||lastTime===undefined||time<lastTime)reset();
  else if(time>lastTime)step(time-lastTime,impulses);
  else if(simulatedPose){savePose();for(const pose of simulatedPose){pose.bone.position.copy(pose.position);pose.bone.quaternion.copy(pose.quaternion);}}
  soft?.enable(enabled);lastTime=time;wasEnabled=enabled;
 },dispose(){if(disposed)return;disposed=true;restorePose();soft?.dispose();for(const constraint of physics.constraints)physics.world.removeConstraint(constraint.constraint);for(const body of physics.bodies)physics.world.removeRigidBody(body.body);for(const object of [...allocations].reverse())ammo.destroy(object);allocations.clear();}};
}
