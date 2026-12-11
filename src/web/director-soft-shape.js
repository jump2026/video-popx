// Bullet adds LiftDrag entries; PMX's five enum values are not contiguous in Bullet.
export const pmxAeroModels=Object.freeze([0,1,3,4,6]);
// Bullet's shape-matching frame inverts the rest covariance. A planar or
// collapsed point set is singular and otherwise produces explosive motion.
export function validateSoftPoseShape(points){
 const n=points.length/3,mean=[0,0,0];if(n<4||!Number.isInteger(n))throw Error('PMX 姿态匹配需要非共面的立体网格');
 for(let i=0;i<points.length;i++)mean[i%3]+=points[i]/n;
 let xx=0,yy=0,zz=0,xy=0,xz=0,yz=0;
 for(let i=0;i<points.length;i+=3){const x=points[i]-mean[0],y=points[i+1]-mean[1],z=points[i+2]-mean[2];xx+=x*x;yy+=y*y;zz+=z*z;xy+=x*y;xz+=x*z;yz+=y*z;}
 const scale=Math.max(xx,yy,zz);xx/=scale;yy/=scale;zz/=scale;xy/=scale;xz/=scale;yz/=scale;
 const determinant=xx*yy*zz+2*xy*xz*yz-xx*yz*yz-yy*xz*xz-zz*xy*xy;
 if(!Number.isFinite(determinant)||determinant<1e-8)throw Error('PMX 姿态匹配不支持共面或近退化网格，请关闭姿态匹配后导入');
}
