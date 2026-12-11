import assert from 'node:assert/strict'
import {evaluateTimeline,writeChannelKey,moveChannelKey,removeChannelKey} from '../src/web/director-timeline.js'
import {validateDirectorScene} from '../src/domain/director.ts'
const o:any={id:'person',kind:'character',name:'角色',position:[0,0,0],rotation:[0,0,0],scale:[1,2,3],uniformScale:1,keys:[]}
const key=(time:number,uniformScale:number)=>({time,position:[0,0,0],rotation:[0,0,0],scale:[1,2,3],uniformScale})
writeChannelKey(o,key(0,1),'scale');writeChannelKey(o,key(2,3),'scale')
assert.equal(evaluateTimeline(o,1).uniformScale,2)
assert.deepEqual(evaluateTimeline(o,1).scale,[1,2,3])
moveChannelKey(o,1,'scale',4);assert.equal(evaluateTimeline(o,2).uniformScale,2)
removeChannelKey(o,1,'scale');assert.equal(evaluateTimeline(o,4).uniformScale,1)
const legacy={...o,uniformScale:undefined,keys:[{...key(0,1),uniformScale:undefined},{...key(2,3),uniformScale:undefined}]}
assert.equal(evaluateTimeline(legacy,1).uniformScale,1)
const scene:any={version:1,revision:0,duration:10,ratio:'auto',environment:{sky:'#060608',ground:true,grid:true,panorama:null},objects:[o],shots:[]}
validateDirectorScene(scene)
for(const value of [0,10.1,NaN,Infinity]){o.uniformScale=value;assert.throws(()=>validateDirectorScene(scene),/统一缩放/)}
o.uniformScale=2;const reopened=JSON.parse(JSON.stringify(scene));validateDirectorScene(reopened);assert.equal(reopened.objects[0].uniformScale,2)
console.log('PASS: independent uniform scale, interpolation, channel move/remove, legacy fallback, validation and JSON roundtrip')
