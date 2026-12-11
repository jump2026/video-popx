import assert from 'node:assert/strict'
import {applyDirectorCommands} from '../src/domain/director-commands.ts'
const scene={version:1,sceneId:'s1',revision:0,duration:5,ratio:'auto',objects:[{id:'cam',kind:'camera',name:'机位',position:[0,1,4],rotation:[0,0,0],scale:[1,1,1],target:[0,1,0],fov:50,keys:[]},{id:'actor',kind:'character',name:'角色',position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],track:true,keys:[],motionClips:[]}],environment:{sky:'#060608',ground:true,grid:true}}
const next=applyDirectorCommands(scene,{baseRevision:0,commands:[{type:'modifyShot',target:'cam',changes:{fov:42}}]})
assert.equal(next.revision,1);assert.equal(next.objects[0].fov,42);assert.equal(scene.objects[0].fov,50)
const withMotion=applyDirectorCommands(next,{baseRevision:1,commands:[{type:'addMotionClip',target:'actor',clip:{id:'walk-1',motion:'walk',start:0,end:2,speed:1.25}}]})
assert.equal(withMotion.revision,2);assert.equal(withMotion.objects[1].motionClips[0].motion,'walk')
const editedMotion=applyDirectorCommands(withMotion,{baseRevision:2,commands:[{type:'modifyMotionClip',target:'actor',clipId:'walk-1',changes:{end:3,speed:1.5}}]})
assert.equal(editedMotion.objects[1].motionClips[0].end,3);assert.equal(editedMotion.objects[1].motionClips[0].speed,1.5)
const removedMotion=applyDirectorCommands(editedMotion,{baseRevision:3,commands:[{type:'removeMotionClip',target:'actor',clipId:'walk-1'}]})
assert.equal(removedMotion.objects[1].motionClips.length,0)
assert.throws(()=>applyDirectorCommands(next,{baseRevision:1,commands:[{type:'addMotionClip',target:'cam',clip:{id:'bad',motion:'walk',start:0,end:1,speed:1}}]}),/动作/)
assert.throws(()=>applyDirectorCommands(next,{baseRevision:1,commands:[{type:'addMotionClip',target:'actor',clip:{id:'a',motion:'walk',start:0,end:2,speed:1}},{type:'addMotionClip',target:'actor',clip:{id:'b',motion:'run',start:1,end:3,speed:1}}]}),/不能重叠/)
assert.throws(()=>applyDirectorCommands(next,{baseRevision:0,commands:[{type:'modifyShot',target:'cam',changes:{fov:30}}]}),/冲突/)
assert.throws(()=>applyDirectorCommands(next,{baseRevision:1,commands:[{type:'modifyShot',target:'missing',changes:{fov:30}}]}),/不存在/)
assert.equal(next.objects[0].fov,42)
assert.throws(()=>applyDirectorCommands(next,{baseRevision:1,commands:[{type:'modifyShot',target:'cam',changes:{fov:30,evil:1}}]}),/字段无效/)
console.log('PASS: director command revision, target and atomic validation')
