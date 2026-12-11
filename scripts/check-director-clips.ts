import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {clipSample} from '../src/web/director-clip-time.js'
import {validateDirectorScene} from '../src/domain/director.ts'
const three=new URL('../node_modules/three/build/three.module.js',import.meta.url).href
const T=await import(three)
const source=readFileSync(new URL('../src/web/director-clips.js',import.meta.url),'utf8').replace("'./three.module.js'",JSON.stringify(three)).replace("'./director-clip-time.js'",JSON.stringify(new URL('../src/web/director-clip-time.js',import.meta.url).href))
const {createClipPlayer,cloneClips}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const segment={id:'clip1',clip:0,start:1,end:5,in:.5,out:1.5,speed:1,loop:false,weight:1,fadeIn:0,fadeOut:0}
assert.equal(clipSample(segment,0),null);assert.equal(clipSample(segment,1)?.time,.5);assert.equal(clipSample(segment,4)?.time,1.5)
assert.equal(clipSample({...segment,loop:true},2.25)?.time,.75)
assert.equal(clipSample({...segment,fadeIn:1,fadeOut:1},1.5)?.weight,.5)
const root=new T.Group(),child=new T.Object3D();child.name='actor';root.add(child)
const clip=new T.AnimationClip('move',2,[new T.VectorKeyframeTrack('actor.position',[0,2],[0,0,0,2,0,0])])
const player=createClipPlayer(root,[clip])
for(const time of [1.5,2,4,1.5]){player.evaluate([segment],time);assert.ok(Math.abs(child.position.x-(clipSample(segment,time)?.time||0))<1e-6)}
player.evaluate([{...segment,id:'first',in:0,out:1},{...segment,id:'second',in:1,out:2}],1)
assert.ok(Math.abs(child.position.x-.5)<1e-6,'Two slices of one clip blend independently')
player.evaluate([],2);assert.equal(child.position.x,0,'Removing clips restores bind state')
player.dispose()
const anonymous=new T.Group(),unnamed=new T.Object3D();anonymous.add(unnamed);anonymous.animations=[new T.AnimationClip('unnamed',2,[new T.VectorKeyframeTrack(unnamed.uuid+'.position',[0,2],[0,0,0,2,0,0])])];const instance=anonymous.clone(),copied=cloneClips(anonymous,instance),anonymousPlayer=createClipPlayer(instance,copied);anonymousPlayer.evaluate([{...segment,start:0,end:2,in:0,out:2}],1);assert.equal(instance.children[0].position.x,1,'Cloned anonymous nodes retain UUID animation bindings');assert.equal(unnamed.position.x,0,'Source cache is not animated by a cloned instance');anonymousPlayer.dispose()
const scene={version:1,revision:0,duration:5,ratio:'16:9',environment:{sky:'#000000',ground:true,grid:true},objects:[{id:'model',kind:'prop',name:'model',asset:'uploads/test/model.glb',position:[0,0,0],rotation:[0,0,0],scale:[1,1,1],animationClips:[segment]}]}
validateDirectorScene(scene)
for(const patch of [{end:6},{in:2},{out:0},{speed:0},{clip:-1},{fadeIn:5}])assert.throws(()=>validateDirectorScene({...scene,objects:[{...scene.objects[0],animationClips:[{...segment,...patch}]}]}))
console.log('PASS: clip trimming, loops, fades, same-source crossfade, deterministic seeking, reset and shared schema')
