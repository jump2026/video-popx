import assert from 'node:assert/strict'
// @ts-ignore Plain JS shared with the browser worker.
import {dimensions,alignWindow,resizeDepth,positionEmbedding} from '../src/web/video-depth-core.js'
assert.deepEqual(dimensions(1920,1080,'480p'),{width:854,height:480,modelWidth:924,modelHeight:518})
assert.deepEqual(dimensions(1080,1920,'720p'),{width:720,height:1280,modelWidth:518,modelHeight:924})
assert.throws(()=>dimensions(10000,100,'480p'),/狭长/)
const initial=Array.from({length:32},(_,i)=>new Float32Array([i+1,i+2,i+3,i+4]))
const first=alignWindow(initial,null,null)
const current=Array.from({length:32},(_,i)=>new Float32Array([i+5,i+7,i+9,i+11]))
current[0]=Float32Array.from(first.reference[0],(x:number)=>x*2+3)
current[1]=Float32Array.from(first.reference[1],(x:number)=>x*2+3)
const expected=current.map(f=>Float32Array.from(f,x=>Math.max(0,(x-3)/2)))
const second=alignWindow(current,initial.slice(-8),first.reference)
assert.equal(second.frames.length,30)
for(let i=0;i<30;i++)for(let k=0;k<4;k++){
 const gold=i<8?initial[24+i]![k]!*(1-i/7)+expected[i+2]![k]!*(i/7):expected[i+2]![k]!
 assert.ok(Math.abs(second.frames[i][k]-gold)<1e-5)
}
assert.deepEqual(second.reference[0],first.reference[0],'first keyframe stays anchored')
assert.deepEqual(second.reference[1],expected[12])
assert.deepEqual([...resizeDepth(new Float32Array([0,1,2,3]),2,2,3,3)],[0,.5,1,1,1.5,2,2,2.5,3])
const constant=new Float32Array(1370*384).fill(2)
for(const n of positionEmbedding(constant,4,6))assert.ok(Math.abs(n-2)<1e-5,'bicubic preserves constant embeddings')
console.log('PASS depth aspect sizes, temporal scale/shift, overlap interpolation, keyframe anchoring, align-corners resize')
