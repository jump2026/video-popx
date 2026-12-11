// PMX joint payload interpretation follows the PMX 2.1 specification and
// nanoem's physics Bullet adapter. Never silently turn a motor into a spring.
export function validatePmxConstraint(joint,version=2.1){
 if(!Number.isInteger(joint.type)||joint.type<0||joint.type>5)throw Error('PMX 约束类型无效');
 if(joint.type!==0&&version!==2.1)throw Error('此约束需要 PMX 2.1');
}
export function createPmxConstraint(ammo,bodyA,bodyB,frameA,frameB,p){
 validatePmxConstraint(p);
 switch(p.type){
  case 0:return new ammo.btGeneric6DofSpringConstraint(bodyA,bodyB,frameA,frameB,true);
  case 1:return new ammo.btGeneric6DofConstraint(bodyA,bodyB,frameA,frameB,true);
  case 2:return new ammo.btPoint2PointConstraint(bodyA,bodyB,frameA.getOrigin(),frameB.getOrigin());
  case 3:{const c=new ammo.btConeTwistConstraint(bodyA,bodyB,frameA,frameB),q=new ammo.btQuaternion(0,0,0,1);try{q.setEulerZYX(...p.springRotation);c.setLimit(p.rotationLimitation1[2],p.rotationLimitation1[1],p.rotationLimitation1[0],...p.springPosition);c.setDamping(p.translationLimitation1[0]);c.setFixThresh(p.translationLimitation2[0]);c.setMaxMotorImpulse(p.translationLimitation2[2]);c.setMotorTarget(q);return c;}finally{ammo.destroy(q);}}
  case 4:{const c=new ammo.btSliderConstraint(bodyA,bodyB,frameA,frameB,true);c.setLowerLinLimit(p.translationLimitation1[0]);c.setUpperLinLimit(p.translationLimitation2[0]);c.setLowerAngLimit(p.rotationLimitation1[0]);c.setUpperAngLimit(p.rotationLimitation2[0]);c.setPoweredLinMotor(p.springPosition[0]>0);c.setTargetLinMotorVelocity(p.springPosition[1]);c.setMaxLinMotorForce(p.springPosition[2]);c.setPoweredAngMotor(p.springRotation[0]>0);c.setTargetAngMotorVelocity(p.springRotation[1]);c.setMaxAngMotorForce(p.springRotation[2]);return c;}
  case 5:{const c=new ammo.btHingeConstraint(bodyA,bodyB,frameA,frameB,true);c.setLimit(p.rotationLimitation1[0],p.rotationLimitation2[0],...p.springPosition);c.enableAngularMotor(p.springRotation[0]>0,p.springRotation[1],p.springRotation[2]);return c;}
 }
}
