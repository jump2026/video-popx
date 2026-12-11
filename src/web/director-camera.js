// Pure camera resolution. Inputs and output are world-space; offsets stay world-space.
export function rotateCameraVector(v,q){const [x,y,z]=v,[qx,qy,qz,qw]=q,tx=2*(qy*z-qz*y),ty=2*(qz*x-qx*z),tz=2*(qx*y-qy*x);return [x+qw*tx+qy*tz-qz*ty,y+qw*ty+qz*tx-qx*tz,z+qw*tz+qx*ty-qy*tx];}
export function resolveDirectorCamera(o,base,resolve){
 const add=(a,b)=>a.map((v,i)=>v+b[i]),follow=o.follow?resolve(o.follow):null,look=o.lookAtTarget?resolve(o.lookAtTarget):null;
 let position=[...base.position],target=[...o.target],quaternion=null,up=[...(o.cameraUp||[0,1,0])];
 if(follow){const offset=o.followOffset||(o.followViewMode==='firstPerson'?(follow.kind==='character'?[0,1.2,0]:[0,0,0]):base.position);position=add(follow.position,offset);}
 const mode=o.aimMode||'auto';
 if(mode==='rotation'){const [x,y,z,w]=base.quaternion;quaternion=[-z,w,x,-y];target=add(position,rotateCameraVector([0,0,1],base.quaternion));up=rotateCameraVector([0,1,0],base.quaternion);}
 else if(mode==='object'&&look)target=add(look.position,[0,look.kind==='character'?1.2:0,0]);
 // 第一人称跟着目标转；空对象没有朝向，照常看注视坐标
 else if(mode==='auto'&&follow){if(o.followViewMode==='firstPerson'){if(follow.kind!=='empty'){target=add(position,rotateCameraVector([0,0,1],follow.quaternion));up=rotateCameraVector([0,1,0],follow.quaternion);}}else target=add(follow.position,[0,follow.kind==='character'?1.2:0,0]);}
 return {position,target,quaternion,up,fov:o.fov};
}
