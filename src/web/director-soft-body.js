import {validateSoftPoseShape,pmxAeroModels} from './director-soft-shape.js';
import {Float32BufferAttribute,Vector3} from './three.module.js';
export function softBodyMaterial(material){
 if(material.directorSoftHook)return;material.directorSoftHook=true;material.userData.directorSoft=true;material.userData.directorSoftEnabled||={value:0};
 const previous=material.onBeforeCompile,cache=material.customProgramCacheKey.bind(material);
 material.customProgramCacheKey=()=>cache()+'-soft-1';
 material.onBeforeCompile=shader=>{previous.call(material,shader);shader.uniforms.directorSoftEnabled=material.userData.directorSoftEnabled||={value:0};shader.vertexShader='attribute vec3 directorSoftPosition;\nattribute vec3 directorSoftNormal;\nattribute float directorSoftMask;\nuniform float directorSoftEnabled;\n'+shader.vertexShader;shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>','if(directorSoftMask*directorSoftEnabled>.5)transformed=directorSoftPosition;\n#include <project_vertex>').replace('#include <defaultnormal_vertex>','if(directorSoftMask*directorSoftEnabled>.5)objectNormal=directorSoftNormal;\n#include <defaultnormal_vertex>');};
}
export function createSoftWorld(ammo){
 const config=new ammo.btSoftBodyRigidBodyCollisionConfiguration(),dispatcher=new ammo.btCollisionDispatcher(config),broadphase=new ammo.btDbvtBroadphase(),solver=new ammo.btSequentialImpulseConstraintSolver(),softSolver=new ammo.btDefaultSoftBodySolver(),world=new ammo.btSoftRigidDynamicsWorld(dispatcher,broadphase,solver,config,softSolver),gravity=new ammo.btVector3(0,-98,0);
 world.setGravity(gravity);world.getWorldInfo().set_m_gravity(gravity);return world;
}
export function createSoftBodies(mesh,physics,ammo,allocations){
 const specifications=mesh.geometry.userData.directorPmx.softBodies||[];
 if(!specifications.length)return null;
 const geometry=mesh.geometry,position=new Float32BufferAttribute(new Float32Array(geometry.attributes.position.count*3),3),normal=new Float32BufferAttribute(new Float32Array(geometry.attributes.position.count*3),3),mask=new Float32BufferAttribute(new Float32Array(geometry.attributes.position.count),1);
 geometry.setAttribute('directorSoftPosition',position);geometry.setAttribute('directorSoftNormal',normal);geometry.setAttribute('directorSoftMask',mask);
 let bodies=[],disposed=false;const point=new Vector3(),helper=new ammo.btSoftBodyHelpers();
 const clear=()=>{for(const {body} of bodies){physics.world.removeSoftBody(body);ammo.destroy(body);allocations.delete(body);}bodies=[];};
 const enable=value=>{for(const material of mesh.material){material.userData.directorSoftEnabled||={value:0};material.userData.directorSoftEnabled.value=value?1:0;}};
 const edgeA=new Vector3(),edgeB=new Vector3(),faceNormal=new Vector3();
 const sync=()=>{
  for(const {body,indices,p} of bodies){const nodes=body.get_m_nodes();for(let i=0;i<indices.length;i++){const node=nodes.at(i),x=node.get_m_x(),n=node.get_m_n();position.setXYZ(indices[i],x.x(),x.y(),x.z());normal.setXYZ(indices[i],n.x(),n.y(),n.z());}
   if(p.type===1){
    // Bullet ropes have no faces. Shade the original displayed mesh from its
    // deformed vertices, rather than uploading Bullet's zero node normals.
    for(const index of indices)normal.setXYZ(index,0,0,0);
    const group=geometry.groups[p.materialIndex];for(let at=group.start;at<group.start+group.count;at+=3){const a=geometry.index.getX(at),b=geometry.index.getX(at+1),c=geometry.index.getX(at+2);edgeA.fromBufferAttribute(position,b).sub(point.fromBufferAttribute(position,a));edgeB.fromBufferAttribute(position,c).sub(point);faceNormal.crossVectors(edgeA,edgeB);for(const index of [a,b,c])normal.setXYZ(index,normal.getX(index)+faceNormal.x,normal.getY(index)+faceNormal.y,normal.getZ(index)+faceNormal.z);}
    for(const index of indices){faceNormal.fromBufferAttribute(normal,index);if(faceNormal.lengthSq()<1e-12)faceNormal.fromBufferAttribute(geometry.attributes.normal,index);faceNormal.normalize();normal.setXYZ(index,faceNormal.x,faceNormal.y,faceNormal.z);}
   }
  }position.needsUpdate=normal.needsUpdate=true;
 };
 const reset=()=>{
  if(disposed)return;enable(false);clear();mask.array.fill(0);mesh.updateMatrixWorld(true);mesh.skeleton.update();
  try{for(const p of specifications){
   const group=geometry.groups[p.materialIndex],unique=new Map(),triangles=[];
   for(let i=group.start;i<group.start+group.count;i++){const vertex=geometry.index.getX(i);if(!unique.has(vertex))unique.set(vertex,unique.size);triangles.push(unique.get(vertex));}
   const indices=[...unique.keys()],vertices=[];for(const index of indices){mesh.getVertexPosition(index,point);vertices.push(point.x,point.y,point.z);mask.setX(index,1);}
   let body;
   if(p.type===1){
    // Build links from authored positions, rather than straightening a curved
    // rope and leaving Bullet with incorrect rest lengths after moving nodes.
    const origin=new ammo.btVector3(0,0,0);body=new ammo.btSoftBody(physics.world.getWorldInfo(),0,origin,[]);allocations.add(body);bodies.push({body,indices,p,unique});
    for(let i=0;i<indices.length;i++){origin.setValue(...vertices.slice(i*3,i*3+3));body.appendNode(origin,1);}
    const ropeMaterial=body.appendMaterial();for(let i=1;i<indices.length;i++)body.appendLink(i-1,i,ropeMaterial,true);
    ammo.destroy(origin);allocations.delete(origin);
   }else{body=helper.CreateFromTriMesh(physics.world.getWorldInfo(),vertices,triangles,triangles.length/3,!!(p.flags&4));allocations.add(body);bodies.push({body,indices,p,unique});}
   body.setTotalMass(p.mass,false);body.getCollisionShape().setMargin(p.margin);
   const aero=new ammo.btDirectorSoftBodyConfig();aero.setAeroModel(body,pmxAeroModels[p.aero]);ammo.destroy(aero);allocations.delete(aero);
   const config=body.get_m_cfg(),configNames=['kVCF','kDP','kDG','kLF','kPR','kVC','kDF','kMT','kCHR','kKHR','kSHR','kAHR'],clusterNames=['kSRHR_CL','kSKHR_CL','kSSHR_CL','kSR_SPLT_CL','kSK_SPLT_CL','kSS_SPLT_CL'];
   configNames.forEach((name,i)=>config['set_'+name](p.config[i]));clusterNames.forEach((name,i)=>config['set_'+name](p.cluster[i]));['viterations','piterations','diterations','citerations'].forEach((name,i)=>config['set_'+name](p.iterations[i]));
   const materials=body.get_m_materials(),material=materials.at(materials.size()-1);for(let j=0;j<materials.size();j++)['m_kLST','m_kAST','m_kVST'].forEach((name,i)=>materials.at(j)['set_'+name](p.stiffness[i]));
   if(p.flags&1&&p.bending>0)body.generateBendingConstraints(p.bending,material);if(p.flags&2)body.generateClusters(p.clusters,128);config.set_collisions(p.flags&2?0x22:0x11);
   if(p.config[7]>0){validateSoftPoseShape(vertices);body.setPose(false,true);}
   for(const index of p.pins)body.setMass(unique.get(index),0);
   for(const anchor of p.anchors)body.appendAnchor(unique.get(anchor.vertex),physics.bodies[anchor.body].body,false,1);
   physics.world.addSoftBody(body,1<<p.group,p.mask);
  }mask.needsUpdate=true;sync();}catch(error){clear();throw error;}
 };
 return {reset,enable,sync,beforeStep(){for(const {body,p,unique} of bodies)for(const index of p.pins){mesh.getVertexPosition(index,point);const node=body.get_m_nodes().at(unique.get(index));node.get_m_x().setValue(point.x,point.y,point.z);node.get_m_q().setValue(point.x,point.y,point.z);node.get_m_v().setValue(0,0,0);}},dispose(){if(disposed)return;disposed=true;enable(false);clear();}};
}
