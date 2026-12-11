import {validateSoftPoseShape,pmxAeroModels} from '../src/web/director-soft-shape.js'
import assert from 'node:assert/strict'
// @ts-ignore generated, pinned Emscripten module
import init from '../assets/director/physics/ammo.mjs'
import {createPmxConstraint} from '../src/web/director-pmx-constraints.js'
const ammo=await init.call({})
function rigidTest(type:number,motor=false){
 const owned:any[]=[];const own=(x:any)=>{owned.push(x);return x},v=(x=0,y=0,z=0)=>own(new ammo.btVector3(x,y,z)),t=()=>{const x=own(new ammo.btTransform());x.setIdentity();return x}
 const config=own(new ammo.btDefaultCollisionConfiguration()),dispatcher=own(new ammo.btCollisionDispatcher(config)),broad=own(new ammo.btDbvtBroadphase()),solver=own(new ammo.btSequentialImpulseConstraintSolver()),world=own(new ammo.btDiscreteDynamicsWorld(dispatcher,broad,solver,config));world.setGravity(v())
 const shape=own(new ammo.btBoxShape(v(.1,.1,.1))),bodies=[0,1].map(mass=>{const inertia=v();shape.calculateLocalInertia(mass,inertia);const motion=own(new ammo.btDefaultMotionState(t())),info=own(new ammo.btRigidBodyConstructionInfo(mass,motion,shape,inertia)),body=own(new ammo.btRigidBody(info));world.addRigidBody(body);body.setActivationState(4);return body})
 const p={type,translationLimitation1:type===3?[.01,0,0]:[-2,0,0],translationLimitation2:type===3?[.05,0,0]:[2,0,0],rotationLimitation1:type===3?[.3,.3,.3]:[-.8,0,0],rotationLimitation2:[.8,0,0],springPosition:type===3?[1,.3,1]:[motor?1:0,2,20],springRotation:type===3?[0,0,0]:[motor?1:0,1,20]}
 const c=own(createPmxConstraint(ammo,bodies[0],bodies[1],t(),t(),p));world.addConstraint(c,true);if(type===3)bodies[1].applyTorqueImpulse(v(0,1,0))
 for(let i=0;i<120;i++)world.stepSimulation(1/120,1,1/120)
 const transform=bodies[1].getWorldTransform(),x=transform.getOrigin().x(),q=transform.getRotation(),angle=2*Math.acos(Math.min(1,Math.abs(q.w())))
 world.removeConstraint(c);for(const body of bodies)world.removeRigidBody(body);for(const item of owned.reverse())ammo.destroy(item);return {x,angle}
}
const idle=rigidTest(4),powered=rigidTest(4,true),cone=rigidTest(3)
assert.ok(Math.abs(idle.x)<.001&&idle.angle<.001);assert.ok(Math.abs(powered.x)>.2&&Math.abs(powered.x)<2.05,JSON.stringify(powered));assert.ok(powered.angle>.1&&powered.angle<.9,JSON.stringify(powered));assert.ok(cone.angle>.01&&cone.angle<.4,JSON.stringify(cone))
function softTest(aero:number,matching:number){
 const owned:any[]=[];const own=(x:any)=>{owned.push(x);return x},v=(x=0,y=0,z=0)=>own(new ammo.btVector3(x,y,z));
 const config=own(new ammo.btSoftBodyRigidBodyCollisionConfiguration()),dispatcher=own(new ammo.btCollisionDispatcher(config)),broad=own(new ammo.btDbvtBroadphase()),solver=own(new ammo.btSequentialImpulseConstraintSolver()),softSolver=own(new ammo.btDefaultSoftBodySolver()),world=own(new ammo.btSoftRigidDynamicsWorld(dispatcher,broad,solver,config,softSolver));world.setGravity(v());world.getWorldInfo().set_m_gravity(v());
 const helper=own(new ammo.btSoftBodyHelpers()),body=own(helper.CreateFromTriMesh(world.getWorldInfo(),[0,0,0,1,0,0,0,1,0,0,0,1],[0,2,1,0,1,3,0,3,2,1,2,3],4,false)),adapter=own(new ammo.btDirectorSoftBodyConfig());adapter.setAeroModel(body,pmxAeroModels[aero]);assert.equal(adapter.getAeroModel(body),[0,1,3,4,6][aero]);body.setTotalMass(1,false);body.get_m_cfg().set_kMT(matching);body.get_m_cfg().set_kDG(.1);body.get_m_cfg().set_kLF(.1);body.setPose(false,true);body.get_m_materials().at(0).set_m_kLST(0);world.addSoftBody(body,1,-1);
 const node=body.get_m_nodes().at(0);node.get_m_x().setValue(-.5,.5,0);node.get_m_q().setValue(-.5,.5,0);for(let i=0;i<60;i++)world.stepSimulation(1/60,1,1/60);const x=node.get_m_x(),result=[x.x(),x.y(),x.z()];assert.ok(result.every(v=>Number.isFinite(v)&&Math.abs(v)<5),'stable pose matching: '+result);world.removeSoftBody(body);for(const item of owned.reverse())ammo.destroy(item);return result
}
for(let model=0;model<5;model++)softTest(model,.5)
const relaxed=softTest(0,0),matched=softTest(0,.5);assert.ok(Math.hypot(...matched.map((v,i)=>v-relaxed[i]!))>.01,'pose matching changes actual simulation')
console.log('PASS: native slider linear/angular motors, cone angular limit under impulse, all 5 aero modes, pose matching simulation, disposal. '+JSON.stringify({idle,powered,cone,relaxed,matched}))

assert.throws(()=>validateSoftPoseShape([0,0,0,1,0,0,1,0,1,0,0,1]),/共面/);validateSoftPoseShape([0,0,0,1,0,0,0,1,0,0,0,1]);console.log('PASS: singular pose-matching input rejected before simulation');
