export const jointNames=['body','torso','head','leftArm','rightArm','leftElbow','rightElbow','leftLeg','rightLeg','leftKnee','rightKnee'];
export function jointRotation(joints,pose,name,angles){
 if(angles?.[name])return angles[name];
 const angle=joints?.[name]||0;
 return name.endsWith('Arm')&&pose==='T型'?[0,0,angle]:[angle,0,0];
}
export function interpolateJoints(object,a,b,f){
 const result={};
 for(const name of new Set([...jointNames,...Object.keys(object.jointAngles||{}),...Object.keys(a.jointAngles||{}),...Object.keys(b.jointAngles||{})])){
  const x=jointRotation(a.joints??object.joints,a.joints?a.pose:object.pose,name,a.jointAngles??object.jointAngles);
  const y=jointRotation(b.joints??object.joints,b.joints?b.pose:object.pose,name,b.jointAngles??object.jointAngles);
  result[name]=x.map((v,i)=>v+(y[i]-v)*f);
 }
 return result;
}
/** Two-link IK in the limb's local Y/Z plane; unreachable targets are clamped. */
export function solveLimb(y,z,upper,lower,bend=1){
 if(![y,z,upper,lower,bend].every(Number.isFinite)||upper<=0||lower<=0)throw Error('IK 参数无效');
 const requested=Math.hypot(y,z),distance=Math.max(Math.abs(upper-lower)+1e-5,Math.min(upper+lower-1e-5,requested));
 const elbow=Math.acos(Math.max(-1,Math.min(1,(distance*distance-upper*upper-lower*lower)/(2*upper*lower))))*(bend<0?-1:1);
 const shoulder=Math.atan2(-z,-y)-Math.atan2(lower*Math.sin(elbow),upper+lower*Math.cos(elbow));
 const degrees=a=>((a*180/Math.PI+540)%360)-180;
 return {upper:degrees(shoulder),lower:degrees(elbow),clamped:Math.abs(requested-distance)>1e-4};
}
export function solveLimb3D(x,y,z,upper,lower,bend=1){
 if(![x,y,z,upper,lower].every(Number.isFinite)||upper<=0||lower<=0)throw Error('IK 参数无效');
 const length=Math.hypot(x,y,z),distance=Math.max(Math.abs(upper-lower)+1e-5,Math.min(upper+lower-1e-5,length));
 const d=length>1e-8?[x/length,y/length,z/length]:[0,-1,0];
 const pole=Math.abs(d[2])<.9?[0,0,bend]:[bend,0,0],dot=pole.reduce((s,v,i)=>s+v*d[i],0);
 const normal=pole.map((v,i)=>v-dot*d[i]),n=Math.hypot(...normal);normal.forEach((v,i)=>normal[i]=v/n);
 const along=(upper*upper-lower*lower+distance*distance)/(2*distance),height=Math.sqrt(Math.max(0,upper*upper-along*along));
 const elbow=d.map((v,i)=>v*along+normal[i]*height),forearm=d.map((v,i)=>v*distance-elbow[i]);
 const angles=v=>{const l=Math.hypot(...v);return [Math.atan2(-v[2],-v[1]),0,Math.asin(Math.max(-1,Math.min(1,v[0]/l)))];};
 const a=angles(elbow),cx=Math.cos(a[0]),sx=Math.sin(a[0]),cz=Math.cos(a[2]),sz=Math.sin(a[2]);
 const v=[forearm[0],forearm[1]*cx+forearm[2]*sx,-forearm[1]*sx+forearm[2]*cx];
 const local=[v[0]*cz+v[1]*sz,-v[0]*sz+v[1]*cz,v[2]],b=angles(local);
 return {upper:a.map(v=>v*180/Math.PI),lower:b.map(v=>v*180/Math.PI),clamped:Math.abs(distance-length)>1e-4};
}

// Live director pose panel / properties.json: semantic fields, in displayed order.
export const poseControlGroups=[
 ['body','身体','body',[['bend','前倾',-90,90],['turn','转身',-90,90],['tilt','侧倾',-45,45]]],
 ['torso','躯干','torso',[['bend','前倾',-45,45],['turn','扭转',-45,45],['tilt','侧倾',-30,30]]],
 ['head','头部','head',[['nod','点头',-60,60],['turn','转头',-90,90],['tilt','歪头',-30,30]]],
 ['leftArm','手臂 — 肩 · 左','l_arm',[['raise','前举',-90,180],['straddle','外展',-10,90],['turn','扭转',-90,90]]],
 ['rightArm','手臂 — 肩 · 右','r_arm',[['raise','前举',-90,180],['straddle','外展',-10,90],['turn','扭转',-90,90]]],
 ['leftElbow','肘部 · 左','l_elbow',[['bend','弯曲',0,150]]],
 ['rightElbow','肘部 · 右','r_elbow',[['bend','弯曲',0,150]]],
 ['leftLeg','腿部 — 髋 · 左','l_leg',[['raise','前抬',-90,90],['straddle','外展',-30,60],['turn','扭转',-45,45]]],
 ['rightLeg','腿部 — 髋 · 右','r_leg',[['raise','前抬',-90,90],['straddle','外展',-30,60],['turn','扭转',-45,45]]],
 ['leftKnee','膝部 · 左','l_knee',[['bend','弯曲',0,150]]],
 ['rightKnee','膝部 · 右','r_knee',[['bend','弯曲',0,150]]],
];

// Reference director O/e1: deterministic gait in semantic bind-local angles.
export function characterMotionPose(motion,time,speed=1){
 const pose={body:{bend:0,turn:0,tilt:0},torso:{bend:2,turn:0,tilt:0},head:{nod:-10,turn:0,tilt:0},l_arm:{raise:-5,straddle:7,turn:0},r_arm:{raise:-5,straddle:7,turn:0},l_elbow:{bend:15},r_elbow:{bend:15},l_leg:{raise:0,straddle:0,turn:0},r_leg:{raise:0,straddle:0,turn:0},l_knee:{bend:0},r_knee:{bend:0}};
 if(motion==='wave'){const n=Math.sin(time*speed*Math.PI*3);pose.r_arm={raise:112+10*n,straddle:-16,turn:8};pose.r_elbow.bend=58+18*n;pose.l_arm.raise=-8;pose.torso.tilt=1.8*n;return pose;}
 const phase=time*speed*(motion==='run'?1.55:1)*10.5,n=Math.sin(phase),lift=(1-Math.cos(2*phase))*.5;
 pose.body.bend=1.5+1.2*lift;pose.body.tilt=1.1*n;pose.torso.turn=-2.8*n;pose.torso.tilt=-.8*n;
 pose.l_arm.raise+=20*n;pose.r_arm.raise-=20*n;pose.l_elbow.bend+=8+5*Math.max(0,n);pose.r_elbow.bend+=8+5*Math.max(0,-n);
 pose.l_leg.raise=-24*n;pose.r_leg.raise=24*n;pose.l_knee.bend=24*Math.max(0,-n)+4*lift;pose.r_knee.bend=24*Math.max(0,n)+4*lift;
 return pose;
}
