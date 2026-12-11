import assert from 'node:assert/strict'
// @ts-ignore pure browser module
import {resolveDirectorCamera,rotateCameraVector} from '../src/web/director-camera.js'
const P:any=await import('../src/web/director-path.js')
// Independent rb/rv examples from the reference, checked in world coordinates.
for(const [shape,expected] of [['直线路径',[[1,2,3],[1,2,7]]],['矩形路径',[[1,2,3],[1,2,6],[5,2,6],[5,2,3],[1,2,3]]],['圆环路径',[[1,2,3],[-1,2,5],[-3,2,3],[-1,2,1],[1,2,3]]]] as const){
 const path=P.makePresetMotionPath('preset',[1,2,3],[0,0,1],shape);
 assert.deepEqual(path.points.map((p:any)=>P.transformPathPoint(path,p.position)),expected);
 if(shape==='直线路径')assert.deepEqual(path.position,[1,2,5]);
 if(shape==='圆环路径'){const tangent=P.transformPathPoint(path,path.points[0].out);assert.ok(Math.abs(tangent[2]-4.1045694996)<1e-9);assert.equal(path.points.at(-1).out,undefined);}
}
const turnedPreset=P.makePresetMotionPath('turned',[1,2,3],[1,0,0],'直线路径');assert.deepEqual(turnedPreset.points.map((p:any)=>P.transformPathPoint(turnedPreset,p.position)),[[1,2,3],[5,2,3]]);
console.log('PASS: reference path preset origin, heading, 4 by 3 rectangle, ring tangents and centered transforms');
const headingPoints:any[]=[{position:[0,2,0],mode:'vertex'},{position:[6,2,0],mode:'vertex'}]
P.alignPathStart(headingPoints,[0,7,2]);assert.deepEqual(headingPoints[0].out,[0,2,1.5]);assert.equal(headingPoints[0].mode,'asymmetric')
const extending=P.makeMotionPath('extend',[[0,0,0],[3,0,0]]);extending.points[1]={position:[3,0,0],mode:'symmetric',in:[2,0,0],out:[4,0,0]};const oldEndpoint=structuredClone(extending.points[1]);
assert.equal(P.extendPathEndpoint(extending,1,[6,0,0]),2);assert.deepEqual(extending.points[1],oldEndpoint);assert.deepEqual(extending.points[2].in,[5,0,0]);assert.equal(P.extendPathEndpoint(extending,1,[7,0,0]),null);assert.equal(P.extendPathEndpoint(extending,0,[-3,0,0]),0);assert.deepEqual(extending.points[0].position,[-3,0,0]);
const gestureSurface=new EventTarget() as any;gestureSurface.ownerDocument=new EventTarget();gestureSurface.setPointerCapture=()=>{};gestureSurface.hasPointerCapture=()=>false;let edits=0,moves=0,commits=0,cancels=0;
const disposeGesture=P.installPathExtension(gestureSurface,{pick:()=>({blank:true}),project:(e:any)=>[e.clientX,0,e.clientY],create:()=>{edits++;return true},move:()=>moves++,finish:(_:any,cancel:boolean)=>cancel?cancels++:commits++});
const pointer=(type:string,x:number,id=1)=>{const e=new Event(type,{cancelable:true});Object.assign(e,{pointerId:id,button:0,clientX:x,clientY:0});gestureSurface.dispatchEvent(e)};
pointer('pointerdown',0);pointer('pointermove',30,2);assert.equal(edits,0);pointer('pointermove',3);assert.equal(edits,0);pointer('pointermove',4);assert.equal(edits,1);assert.equal(moves,1);pointer('pointerup',4);assert.equal(commits,1);
pointer('pointerdown',10);await new Promise(r=>setTimeout(r,210));assert.equal(edits,2);pointer('lostpointercapture',10);assert.equal(cancels,1);
pointer('pointerdown',20);pointer('pointerup',20);await new Promise(r=>setTimeout(r,210));assert.equal(edits,3);assert.equal(commits,2);disposeGesture();pointer('pointerdown',30);await new Promise(r=>setTimeout(r,210));assert.equal(edits,3);
console.log('PASS: endpoint extension preserves old handles, heading clamp, 180ms hold, 4px drag, pointer ownership and disposal')
const drawnLine=P.finishDrawnPoints([[0,0,0],[.01,0,0],[1,0,.05],[2,0,0]],'pencil')
assert.deepEqual(drawnLine.map((p:any)=>p.position),[[0,0,0],[2,0,0]])
assert.deepEqual(drawnLine[0].out,[1/3,0,0]);assert.deepEqual(drawnLine[1].in,[5/3,0,0])
const drawnCorner=P.finishDrawnPoints([[0,0,0],[1,0,1],[2,0,0]],'pencil')
assert.equal(drawnCorner.length,3);assert.deepEqual(drawnCorner[1].out,[4/3,0,1])
const penHandles=new Map([[0,[0,0,1]]]),drawnPen=P.finishDrawnPoints([[0,0,0],[.01,0,0],[2,0,0]],'pen',penHandles)
assert.equal(drawnPen.length,2);assert.deepEqual(drawnPen[0].in,[0,0,-1]);assert.deepEqual(drawnPen[0].out,[0,0,1])
const startedPen=P.finishDrawnPoints([[0,0,0],[2,0,0]],'pen',new Map([[0,{out:[0,0,1],mode:'asymmetric'}],[1,{in:[1.5,0,0],out:[2.5,0,0],mode:'symmetric'}]]))
assert.equal(startedPen[0].in,undefined);assert.deepEqual(startedPen[0].out,[0,0,1]);assert.deepEqual(startedPen[1].in,[1.5,0,0]);assert.equal(startedPen[1].mode,'symmetric')
assert.deepEqual(P.finishDrawnPoints([],'pencil'),[])
console.log('PASS: reference drawing dedup, pencil simplification, endpoint preservation and automatic/dragged tangents')
import {validateDirectorScene} from '../src/domain/director.ts'
const near=(a:number,b:number,epsilon=1e-4)=>assert.ok(Math.abs(a-b)<epsilon,a+' != '+b)
const base={position:[4,2,6],quaternion:[0,0,0,1]},actor={kind:'character',position:[10,0,0],quaternion:[0,Math.SQRT1_2,0,Math.SQRT1_2]},prop={kind:'prop',position:[2,4,6],quaternion:[0,0,0,1]},resolve=(id:string)=>id==='actor'?actor:id==='prop'?prop:null
const camera={id:'camera',kind:'camera',name:'camera',position:[4,2,6],rotation:[0,0,0],scale:[1,1,1],target:[0,1,0],fov:50,keys:[]}
const legacy=resolveDirectorCamera({...camera,follow:'actor'},base,resolve);assert.deepEqual(legacy.position,[14,2,6]);assert.deepEqual(legacy.target,[10,1.2,0])
const follow=resolveDirectorCamera({...camera,follow:'actor',followOffset:[-6,2,6]},base,resolve);assert.deepEqual(follow.position,[4,2,6])
const first=resolveDirectorCamera({...camera,follow:'actor',followViewMode:'firstPerson'},base,resolve);assert.deepEqual(first.position,[10,1.2,0]);near(first.target[0],11);near(first.target[2],0)
const independent=resolveDirectorCamera({...camera,follow:'actor',followOffset:[0,2,3],aimMode:'object',lookAtTarget:'prop'},base,resolve);assert.deepEqual(independent.position,[10,2,3]);assert.deepEqual(independent.target,prop.position)
const manual=resolveDirectorCamera({...camera,aimMode:'rotation'},base,resolve);assert.deepEqual(manual.target,[4,2,7]);assert.deepEqual(rotateCameraVector([0,0,-1],[0,0,0,1]),[0,0,-1])
assert.deepEqual(resolveDirectorCamera({...camera,aimMode:'point',follow:'actor'},base,resolve).target,camera.target)
const path=P.makeMotionPath('path',[[0,0,0],[1,0,0],[10,0,0]]);for(const t of [0,1,2,5,8,10])near(P.evaluatePath(path,t,0,10,'linear').point[0],t,.003)
P.editPathPoint(path,1,'position',[5,0,0]);near(P.evaluatePath(path,5,0,10,'linear').point[0],5,.003)
path.points[0].mode='symmetric';P.editPathPoint(path,0,'out',[1,2,0]);assert.deepEqual(path.points[0].in,[-1,-2,0]);P.editPathPoint(path,0,'position',[1,0,0]);assert.deepEqual(path.points[0].out,[2,2,0]);assert.deepEqual(path.points[0].in,[0,-2,0])
const transformed=P.makeMotionPath('transformed',[[0,0,0],[2,0,0]]);transformed.position=[3,4,5];transformed.rotation=[0,90,0];transformed.scale=[2,1,1];const end=P.evaluatePath(transformed,10,0,10,'linear');near(end.point[0],3);near(end.point[1],4);near(end.point[2],1)
const samples=[7,0,4,10,1,4].map(t=>P.evaluatePath(transformed,t,0,10,'smooth'));assert.deepEqual(samples[2],samples[5]);assert.ok(samples.every(s=>s.point.every(Number.isFinite)))
const scene:any={version:1,revision:0,duration:10,ratio:'16:9',environment:{sky:'#000000',ground:true,grid:true},objects:[camera,{...camera,id:'actor',kind:'character'}, {...camera,id:'prop',kind:'prop'}],paths:[path]};validateDirectorScene(scene)
for(const patch of [{followOffset:[NaN,0,0]},{aimMode:'bad'},{lookAtTarget:'missing'},{lookAtTarget:'camera'},{followViewMode:'bad'},{pathId:'missing'},{pathId:'path',pathStart:0,pathEnd:10,follow:'actor'},{pathId:'path',pathStart:10,pathEnd:0},{pathId:'path',pathStart:0,pathEnd:10,track:false}]){const bad=structuredClone(scene);Object.assign(bad.objects[0],patch);assert.throws(()=>validateDirectorScene(bad))}
const bound=structuredClone(scene);Object.assign(bound.objects[0],{pathId:'path',pathStart:0,pathEnd:10,track:true,pathOrient:true});validateDirectorScene(bound)
for(const patch of [{points:[]},{scale:[0,1,1]},{points:[{position:[0,0,0],mode:'unknown'},{position:[1,0,0],mode:'vertex'}]}]){const bad=structuredClone(bound);Object.assign(bad.paths[0],patch);assert.throws(()=>validateDirectorScene(bad))}
console.log('PASS: independent camera aim/follow/first person/manual rotation, arc-length motion, handles, transforms, deterministic seeking and scene schema')
const TL:any=await import('../src/web/director-timeline.js')
const shortest:any={...camera,keys:[{time:0,position:[0,0,0],rotation:[0,179,0],scale:[1,1,1]},{time:1,position:[0,0,0],rotation:[0,-179,0],scale:[1,1,1]}]};assert.ok(Math.abs(TL.evaluateTimeline(shortest,.5).rotation[1])>170)
const fullTurn=structuredClone(shortest);fullTurn.keys[0].rotation=[0,0,0];fullTurn.keys[1].rotation=[0,360,0];near(TL.evaluateTimeline(fullTurn,.5).rotation[1],180);fullTurn.keys[1].rotation=[0,-720,0];near(TL.evaluateTimeline(fullTurn,.5).rotation[1],-360)
const animated:any={...camera,curve:'linear',keys:[{time:0,position:[0,0,0],channels:['position']},{time:10,position:[10,0,0],channels:['position']},{time:5,fov:80,channels:['fov']}]}
near(TL.evaluateTimeline(animated,2).position[0],2);near(TL.evaluateTimeline(animated,8).position[0],8);near(TL.evaluateTimeline(animated,2).fov,80)
TL.writeChannelKey(animated,{time:5,rotation:[0,90,0]},'rotation');assert.deepEqual(animated.keys.find((k:any)=>k.time===5).channels,['fov','rotation'])
TL.moveChannelKey(animated,animated.keys.findIndex((k:any)=>k.time===5),'rotation',7);assert.deepEqual(animated.keys.find((k:any)=>k.time===5).channels,['fov']);assert.deepEqual(animated.keys.find((k:any)=>k.time===7).channels,['rotation'])
TL.removeChannelKey(animated,animated.keys.findIndex((k:any)=>k.time===7),'rotation');assert.ok(!animated.keys.some((k:any)=>k.time===7))
const legacyKeys:any={...camera,keys:[{time:0,position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]},{time:10,position:[10,0,0],rotation:[0,90,0],scale:[2,2,2]}]};near(TL.evaluateTimeline(legacyKeys,5).position[0],5);TL.moveChannelKey(legacyKeys,0,'position',2);assert.ok(!legacyKeys.keys.find((k:any)=>k.time===0).channels.includes('position'));assert.ok(legacyKeys.keys.find((k:any)=>k.time===0).channels.includes('rotation'))
console.log('PASS: sparse property interpolation, merged channels, independent moves/deletes, legacy tracks')
const split:any={...camera,curve:'linear',channelCurves:{position:{curve:'in'},rotation:{curve:'out'},scale:{curve:'bezier',bezier:[0,0,1,1]}},keys:[{time:0,position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],fov:20},{time:10,position:[10,0,0],rotation:[0,100,0],scale:[3,3,3],fov:80}]}
const mid=TL.evaluateTimeline(split,5);assert.ok(mid.position[0]<5);assert.ok(mid.rotation[1]>50);near(mid.scale[0],2);near(mid.fov,50)
assert.deepEqual(TL.evaluateTimeline(split,5),mid,'arbitrary seeking is deterministic')
const reset=structuredClone(split);delete reset.channelCurves.position;near(TL.evaluateTimeline(reset,5).position[0],5);assert.equal(TL.evaluateTimeline(reset,5).rotation[1],mid.rotation[1])
const curvesScene=structuredClone(scene);curvesScene.objects[0]=split;validateDirectorScene(curvesScene)
for(const curves of [null,[],{position:{curve:'bad'}},{position:{curve:'bezier',bezier:[0,0,2,1]}},{unknown:{curve:'linear'}},{position:{curve:'linear',extra:true}}]){const bad=structuredClone(curvesScene);bad.objects[0].channelCurves=curves;assert.throws(()=>validateDirectorScene(bad),/属性/)}
const wrongKind=structuredClone(curvesScene);wrongKind.objects[2].channelCurves={fov:{curve:'linear'}};assert.throws(()=>validateDirectorScene(wrongKind),/属性/)
console.log('PASS: independent channel curves, fallback, reset isolation, deterministic evaluation and schema rejection')
// 段曲线（speedCurveSegments）：两帧之间单独的三次贝塞尔，优先于 channelCurves；绑路径的位置按段重排时间
{const seg=structuredClone(split);delete seg.channelCurves;seg.segmentCurves=[{channel:'position',start:0,end:10,curve:'easeIn',bezier:[.42,0,1,1]}]
 const linear=TL.evaluateTimeline({...seg,segmentCurves:[]},5).position[0],eased=TL.evaluateTimeline(seg,5).position[0]
 assert.ok(eased<linear-1,'easeIn segment lags behind linear at the midpoint ('+eased+' vs '+linear+')')
 near(TL.evaluateTimeline(seg,0).position[0],TL.evaluateTimeline({...seg,segmentCurves:[]},0).position[0]);near(TL.evaluateTimeline(seg,10).position[0],TL.evaluateTimeline({...seg,segmentCurves:[]},10).position[0])
 near(TL.warpSegmentTime(seg,'position',5),10*TL.segmentEase(seg.segmentCurves[0],.5));assert.equal(TL.warpSegmentTime({...seg,segmentCurves:[]},'position',5),5)
 const ok=structuredClone(curvesScene);ok.objects[0].segmentCurves=seg.segmentCurves;validateDirectorScene(ok)
 for(const bad of [{},[{channel:'position',start:2,end:1,curve:'linear',bezier:[0,0,1,1]}],[{channel:'pose',start:0,end:1,curve:'linear',bezier:[0,0,1,1]}],[{channel:'position',start:0,end:1,curve:'wobble',bezier:[0,0,1,1]}],[{channel:'position',start:0,end:1,curve:'custom',bezier:[1.5,0,1,1]}],[{channel:'position',start:0,end:1,curve:'custom',bezier:[0,0,1,1],extra:1}]]){const b=structuredClone(curvesScene);b.objects[0].segmentCurves=bad;assert.throws(()=>validateDirectorScene(b),/段曲线/)}
 console.log('PASS: segment curves (speedCurveSegments): eased evaluation, endpoints, path time warp and schema rejection')}
