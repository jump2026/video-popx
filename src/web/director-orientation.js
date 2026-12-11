import * as T from './three.module.js';
export function deviceQuaternion(alpha,beta,gamma,screenAngle=0){
 if(![alpha,beta,gamma,screenAngle].every(Number.isFinite))throw Error('方向数据无效');
 const radians=T.MathUtils.degToRad;
 return new T.Quaternion().setFromEuler(new T.Euler(radians(beta),radians(alpha),-radians(gamma),'YXZ'))
  .multiply(new T.Quaternion(-Math.SQRT1_2,0,0,Math.SQRT1_2))
  .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),-radians(screenAngle))).normalize().toArray();
}
