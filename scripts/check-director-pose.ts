import assert from 'node:assert/strict'
import { solveLimb, solveLimb3D, interpolateJoints } from '../src/web/director-pose.js'
import { validateDirectorScene } from '../src/domain/director.ts'

for (const [upper,lower,bend] of [[.38,.32,-1],[.47,.5,1]]) {
  for (const [y,z] of [[-.5,.2],[-.3,-.4],[.2,.3]]) {
    const result=solveLimb(y,z,upper,lower,bend)
    const a=result.upper*Math.PI/180,b=result.lower*Math.PI/180
    assert.ok(Math.abs(-upper*Math.cos(a)-lower*Math.cos(a+b)-y)<1e-8)
    assert.ok(Math.abs(-upper*Math.sin(a)-lower*Math.sin(a+b)-z)<1e-8)
    assert.equal(result.clamped,false)
  }
  assert.equal(solveLimb(10,10,upper,lower,bend).clamped,true)
  assert.ok(Number.isFinite(solveLimb(0,0,upper,lower,bend).upper))
}
assert.throws(()=>solveLimb(NaN,0,.38,.32))
const rotate=(v:number[],angles:number[])=>{const [x,,z]=angles.map(a=>a*Math.PI/180),a=v[0]*Math.cos(z)-v[1]*Math.sin(z),b=v[0]*Math.sin(z)+v[1]*Math.cos(z);return [a,b*Math.cos(x)-v[2]*Math.sin(x),b*Math.sin(x)+v[2]*Math.cos(x)]}
for(const target of [[.2,-.4,.3],[-.3,.2,-.4],[0,-.5,0],[.4,0,0]]){
 const result=solveLimb3D(...target as [number,number,number],.38,.32)
 const elbow=rotate([0,-.38,0],result.upper),end=rotate(rotate([0,-.32,0],result.lower),result.upper)
 target.forEach((value,i)=>assert.ok(Math.abs(elbow[i]+end[i]-value)<1e-8,'3D IK reconstructs target'))
}
const middle=interpolateJoints({joints:{}},{joints:{leftArm:-90},pose:'T型'},{joints:{leftArm:90}},.5)
assert.deepEqual(middle.leftArm,[45,0,-45])
const character={id:'actor',kind:'character',name:'角色',position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],joints:{},keys:[{time:0,position:[0,0,0],rotation:[0,0,0],joints:{leftElbow:40}}]}
const scene={version:1,revision:0,duration:10,ratio:'auto',environment:{ground:true,grid:true,sky:'#000000'},objects:[character]}
validateDirectorScene(scene)
character.keys[0].joints.leftElbow=181
assert.throws(()=>validateDirectorScene(scene),/关键帧无效/)
const torsoFrames=interpolateJoints({joints:{}},{joints:{},jointAngles:{torso:[10,20,30]}},{joints:{},jointAngles:{torso:[30,60,90]}},.5)
assert.deepEqual(torsoFrames.torso,[20,40,60])
assert.deepEqual(torsoFrames.body,[0,0,0])
console.log('PASS: IK forward reconstruction, reach limits, T-pose interpolation and keyframe validation')
