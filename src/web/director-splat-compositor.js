import * as T from './three.module.js';
import {buildSplats,installSplatScene} from './director-splat.js';
import {evaluateSplatColor} from './director-splat-sh.js';
/** One world-space draw gives interleaved depth order across independent splat objects. */
export function createSplatCompositor(scene,world){
 installSplatScene(scene);
 let merged=null,members=[],signature='',data=null;const hidden=new Map();
 const restore=()=>{for(const [m,value] of hidden){m.material.visible=value;}hidden.clear();};
 const disposeMesh=()=>{if(merged){scene.remove(merged);merged.geometry.dispose();merged.material.dispose();merged=null;}data=null;};
 const point=new T.Vector3(),cameraPoint=new T.Vector3(),inverse=new T.Matrix4(),linear=new T.Matrix3(),cov=new T.Matrix3(),worldCov=new T.Matrix3(),color=new T.Color(),rgb=new Float64Array(3),basis=new Float64Array(15),direction=[0,0,0];
 return {get mesh(){return merged;},update(camera){
  restore();world.updateMatrixWorld(true);camera.updateMatrixWorld(true);const sources=[];world.traverseVisible(m=>{if(m.userData.directorSplat&&m.material.visible!==false)sources.push(m);});
  if(sources.length<2){disposeMesh();signature='';members=[];return;}
  const next=sources.map(m=>m.uuid).join('|');
  if(next!==signature){disposeMesh();signature=next;members=sources.map(m=>({mesh:m,matrix:new T.Matrix4(),camera:new T.Vector3(),ready:false,step:1}));const count=members.reduce((sum,m)=>sum+Math.ceil(m.mesh.userData.splatData.count/m.step),0);data={count,positions:new Float32Array(count*3),covariance0:new Float32Array(count*3),covariance1:new Float32Array(count*3),colors:new Float32Array(count*4),shDegree:0,min:[-100000,-100000,-100000],max:[100000,100000,100000]};merged=buildSplats(data);scene.add(merged);}
  for(const m of sources){hidden.set(m,m.material.visible);m.material.visible=false;}
  let dirty=false,out=0;for(const member of members){const {mesh,step}=member;const d=mesh.userData.splatData,s=mesh.userData.splatSource;inverse.copy(mesh.matrixWorld).invert();cameraPoint.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse);const moved=!member.ready||!member.matrix.equals(mesh.matrixWorld),recolor=!member.ready||Boolean(d.shDegree&&(moved||!member.camera.equals(cameraPoint)));if(!moved&&!recolor){out+=Math.ceil(d.count/step);continue;}dirty=true;linear.setFromMatrix4(mesh.matrixWorld);const transpose=linear.clone().transpose();
   for(let i=0;i<d.count;i+=step){const src=i*3,dst=out*3;if(moved){point.fromArray(d.positions,src).applyMatrix4(mesh.matrixWorld);point.toArray(data.positions,dst);
    const a=s.covariance0,b=s.covariance1;cov.set(a[src],a[src+1],a[src+2],a[src+1],b[src],b[src+1],a[src+2],b[src+1],b[src+2]);worldCov.copy(linear).multiply(cov).multiply(transpose);const e=worldCov.elements;data.covariance0.set([e[0],e[1],e[2]],dst);data.covariance1.set([e[4],e[5],e[8]],dst);}
    if(recolor){if(d.shDegree){direction[0]=d.positions[src]-cameraPoint.x;direction[1]=d.positions[src+1]-cameraPoint.y;direction[2]=d.positions[src+2]-cameraPoint.z;evaluateSplatColor(d,i,direction,rgb,basis);color.setRGB(rgb[0],rgb[1],rgb[2]).convertSRGBToLinear();}else color.setRGB(s.splatColor[i*4],s.splatColor[i*4+1],s.splatColor[i*4+2]);
    const colors=merged.userData.splatSource.splatColor;colors[out*4]=color.r;colors[out*4+1]=color.g;colors[out*4+2]=color.b;colors[out*4+3]=d.colors[i*4+3];}out++;
   }member.matrix.copy(mesh.matrixWorld);member.camera.copy(cameraPoint);member.ready=true;
  }if(dirty)merged.userData.invalidateSplat();
 },dispose(){restore();disposeMesh();members=[];signature='';}};
}
