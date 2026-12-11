import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {moveChannelKey} from '../src/web/director-timeline.js'
const source=readFileSync(new URL('../src/web/director-client.js',import.meta.url),'utf8')
let listener:(e:{value:boolean})=>void=()=>{},writes=0,draws=0
const context:any={
 state:{objects:[{id:'camera',position:[0,2,5],keys:[{time:0},{time:2}]}]},
 transform:{addEventListener:(_:string,fn:typeof listener)=>listener=fn},
 controls:{enabled:true},viewMode:'director',beforeDrag:null,dragging:false,
 poseJoint:null,pathHandle:null,autoKey:false,dirty:false,undo:[],redo:['keep'],groundDrag:null,groundDragStart:()=>null,pathMover:null,mode:'translate',rebuild:()=>{},
 clone:structuredClone,chosen:()=>context.state.objects[0],
 putKey:()=>writes++,draw:()=>draws++,status:()=>{},markDirty:()=>{context.dirty=true},
}
const start=source.indexOf("transform.addEventListener('dragging-changed'")
const end=source.indexOf("transform.addEventListener('objectChange'",start)
runInNewContext(source.slice(start,end),context)
listener({value:true});listener({value:false})
assert.equal(writes,0,'press/release without moving must not insert a key')
assert.equal(context.dirty,false)
assert.equal(context.undo.length,0)
assert.deepEqual(context.redo,['keep'])
assert.equal(draws,0,'no-op should not rebuild the editor')
listener({value:true});context.state.objects[0].position[0]=1;listener({value:false})
assert.equal(writes,1,'a real transform still records the animated camera')
assert.equal(context.undo.length,1)
assert.equal(context.undo[0].objects[0].position[0],0)
assert.equal(context.controls.enabled,true)
console.log('PASS: no-op transform preserves keyframes, dirty state, undo/redo and DOM; actual move records once')
let pointerListener:(e:any)=>void=()=>{},timelineDraws=0
Object.assign(context,{root:{addEventListener:(_:string,fn:typeof pointerListener)=>pointerListener=fn},
 pathMenu:false,toolMenu:false,trackPathMenu:null,motionMenu:false,shapeMenu:false,host:{},saving:false,exporting:false,playing:false,
 time:0,gestureFinish:null,updateTime:()=>{},renderFrame:()=>{},drawTimeline:()=>timelineDraws++,moveChannelKey})
context.state.duration=10
context.state.objects[0].keys=[{time:0,position:[0,0,0]},{time:2,position:[2,0,0]}]
const pointerStart=source.indexOf("root.addEventListener('pointerdown',e=>{e.stopPropagation();if(trackPathMenu")
assert.ok(pointerStart>0,'timeline pointerdown handler not found')
runInNewContext(source.slice(pointerStart,source.indexOf("root.addEventListener('dblclick'",pointerStart)),context)
const marker:any={dataset:{key:'camera:1'},style:{},setPointerCapture:()=>{}}
const lane={getBoundingClientRect:()=>({left:0,width:1000})}
const event:any={button:0,pointerId:9,clientX:200,stopPropagation:()=>{},preventDefault:()=>{},
 target:{closest:(s:string)=>s==='[data-key]'?marker:s==='[data-lane]'?lane:null}}
pointerListener(event)
assert.equal(context.time,2)
marker.onpointermove({...event,clientX:205})
marker.onpointerup(event)
assert.equal(timelineDraws,0,'click and sub-threshold jitter preserve the marker DOM')
assert.equal(context.state.objects[0].keys[1].time,2)
pointerListener(event)
marker.onpointermove({...event,clientX:500})
assert.equal(context.time,5)
marker.onpointercancel(event)
assert.equal(context.time,2,'cancel returns playback to the selected key')
assert.equal(context.state.objects[0].keys[1].time,2)
console.log('PASS: selected-key time, 6px drag threshold, stable click DOM and cancellation')
