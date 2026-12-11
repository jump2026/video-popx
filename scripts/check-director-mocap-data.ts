import assert from 'node:assert/strict'
// @ts-ignore browser-independent data helpers
import {PersonTracker,handAngles,faceWeights,mappedFaceWeights,fingerKeys} from '../src/web/director-mocap-data.js'
// @ts-ignore browser-independent pose interpolation
import {interpolateJoints} from '../src/web/director-pose.js'
const person=(x:number)=>Array.from({length:33},()=>({x,y:.5,z:0,visibility:1}))
const tracker=new PersonTracker(2)
assert.deepEqual(tracker.update([person(.8),person(.2)],0),[{slot:0,index:1},{slot:1,index:0}])
assert.deepEqual(tracker.update([person(.21),person(.79)],100).sort((a:any,b:any)=>a.slot-b.slot),[{slot:0,index:0},{slot:1,index:1}])
assert.equal(tracker.update([person(.5)],200).length,1)
assert.equal(new PersonTracker(1).update([person(.1),person(.9)],0).length,1)
const hand=Array.from({length:21},(_,i)=>({x:i,y:0,z:0}))
assert.equal(Object.keys(handAngles(hand,'left')).length,15)
assert.ok(Object.values(handAngles(hand,'left')).every((v:any)=>v[0]===0))
hand[6]={x:5,y:1,z:0};assert.equal(handAngles(hand,'left').leftIndex1[0],90)
assert.deepEqual(handAngles([], 'left'),{})
const weights=faceWeights([{categoryName:'jawOpen',score:2},{categoryName:'bad',score:NaN},{categoryName:'_neutral',score:1}])
assert.deepEqual(weights,{jawOpen:1});assert.deepEqual(mappedFaceWeights(weights,['jawOpen','あ','missing']),{jawOpen:1,'あ':1})
const angle=(n:number)=>Object.fromEntries(fingerKeys.map((k:string)=>[k,[n,0,0]]))
const interpolated=interpolateJoints({jointAngles:{}},{jointAngles:angle(0)},{jointAngles:angle(90)},.5)
assert.equal(interpolated.leftIndex1[0],45);assert.equal(interpolated.rightPinky3[0],45)
console.log('PASS: multi-person identity/order, hand bend, face filtering/mapping and finger keyframe interpolation')
