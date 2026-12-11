import assert from 'node:assert/strict'
import {pmxFixture} from './director-pmx-fixture.ts'
import {parseDirectorPmx,patchDirectorPmxParser} from '../src/domain/director-pmx-parser.ts'
import {validateDirectorPmx} from '../src/domain/director-pmx.ts'
import {resolveMorphWeights} from '../src/web/director-morph-weights.js'
const fixture=pmxFixture(true)
validateDirectorPmx(fixture)
const parsed=parseDirectorPmx(fixture.buffer.slice(fixture.byteOffset,fixture.byteOffset+fixture.byteLength) as ArrayBuffer)
assert.equal(parsed.morphs.length,9)
for(let channel=1;channel<=4;channel++){
 const morph=parsed.morphs.find((m:any)=>m.name==='uv'+channel)
 assert.equal(morph.type,channel+3)
 assert.deepEqual(morph.elements[0].uv,[.25,.5,.75,1])
}
assert.equal(parsed.rigidBodies.length,1,'extra UV payload must not shift following sections')
assert.equal(parsed.rigidBodies[0].name,'body')
assert.equal(parsed.morphs.find((m:any)=>m.name==='materialAdd').elements[0].type,1)
const bone=parsed.morphs.at(-1).elements[0]
assert.ok(Math.abs(bone.position[2]+.3)<1e-6,'bone translation handedness')
assert.ok(Math.abs(bone.rotation[0]+.1)<1e-6&&Math.abs(bone.rotation[1]+.2)<1e-6&&Math.abs(bone.rotation[2]-.3)<1e-6,'bone quaternion handedness')
const version=Buffer.from(fixture);version.writeFloatLE(2.1,4)
assert.throws(()=>validateDirectorPmx(version));validateDirectorPmx(Buffer.concat([version,Buffer.alloc(4)]));const qdef=pmxFixture(true,true);validateDirectorPmx(qdef);const dq=parseDirectorPmx(qdef.buffer.slice(qdef.byteOffset,qdef.byteOffset+qdef.length) as ArrayBuffer);assert.ok(dq.vertices.every((v:any)=>v.directorQdef));assert.equal(dq.metadata.version,2.1);const soft=Buffer.from(qdef);soft.writeUInt32LE(1,soft.length-4);assert.throws(()=>validateDirectorPmx(soft),/软体/)
const badHeader=Buffer.from(fixture);badHeader[11]=3
assert.throws(()=>validateDirectorPmx(badHeader),/索引规格/)
const missingUv=Buffer.from(fixture);const uvName=Buffer.from('uv4','utf16le');const pos=missingUv.indexOf(uvName);missingUv[pos+uvName.length+5]=11
assert.throws(()=>validateDirectorPmx(missingUv),/表情类型/)
for(const size of [17,80,fixture.length-1])assert.throws(()=>validateDirectorPmx(fixture.subarray(0,size)))
assert.throws(()=>patchDirectorPmxParser('changed dependency'),/parser changed/)
console.log('PASS: PMX UV1–4 payloads, following rigid body alignment, material payloads, version/header/morph rejection and truncation')
const impulseFixture=pmxFixture(true,true,true)
validateDirectorPmx(impulseFixture)
const impulseData=parseDirectorPmx(impulseFixture.buffer.slice(impulseFixture.byteOffset,impulseFixture.byteOffset+impulseFixture.byteLength) as ArrayBuffer)
const impulse=impulseData.morphs[9].elements[0]
assert.equal(impulse.local,1)
assert.ok(Math.abs(impulse.velocity[2]+.6)<1e-6)
assert.ok(Math.abs(impulse.torque[0]+.1)<1e-6&&Math.abs(impulse.torque[1]+.2)<1e-6&&Math.abs(impulse.torque[2]-.3)<1e-6,'Torque is an axial vector under reflection')
assert.equal(impulseData.rigidBodies[0].name,'body','impulse payload preserves following sections')
const resolved=resolveMorphWeights(impulseData.morphs,{nestedCombo:1,smile:.2})
assert.equal(resolved[0],.45);assert.equal(resolved[2],.25);assert.equal(resolved[7],.25);assert.equal(resolved[9],.25)
assert.equal(resolveMorphWeights(impulseData.morphs,{})[0],0)
const badImpulse=(offset:number,value:number)=>{const b=Buffer.from(impulseFixture);const start=b.indexOf(Buffer.from('impulse','utf16le'))+'impulse'.length*2+10;b[start+offset]=value;return b}
assert.throws(()=>validateDirectorPmx(badImpulse(0,1)),/表情索引/)
assert.throws(()=>validateDirectorPmx(badImpulse(1,2)),/坐标空间/)
const oldImpulse=Buffer.from(impulseFixture);oldImpulse.writeFloatLE(2,4);assert.throws(()=>validateDirectorPmx(oldImpulse))
const cyclic=Buffer.from(impulseFixture);const group=cyclic.indexOf(Buffer.from('nestedCombo','utf16le'))+'nestedCombo'.length*2+10;cyclic[group]=11;assert.throws(()=>validateDirectorPmx(cyclic),/循环/)
const many=Array.from({length:30},(_,i)=>({name:String(i),type:i===29?1:0,elements:i===29?[]:[{index:i+1,ratio:.5},{index:i+1,ratio:.5}]}))
assert.equal(resolveMorphWeights(many,{'0':1})[29],1,'Shared descendants resolve without exponential traversal')
console.log('PASS: PMX impulse payload/handedness/index/space, nested additive groups, cycles and shared descendants')

const flips=pmxFixture(true,true,true,true)
validateDirectorPmx(flips)
const flipData=parseDirectorPmx(flips.buffer.slice(flips.byteOffset,flips.byteOffset+flips.byteLength) as ArrayBuffer)
assert.equal(flipData.morphs[12].type,9)
assert.equal(flipData.rigidBodies[0].name,'body')
for(const weight of [.001,.2,.5,.66666])assert.equal(resolveMorphWeights(flipData.morphs,{flip:weight,smile:.2})[0],.75)
for(const weight of [2/3,.9,1]){const w=resolveMorphWeights(flipData.morphs,{flip:weight});assert.equal(w[0],0);assert.equal(w[7],.5)}
assert.equal(resolveMorphWeights(flipData.morphs,{flip:0,smile:.2})[0],.2)
const flipOffset=flips.indexOf(Buffer.from('flip','utf16le'))+8+10
const badFlip=Buffer.from(flips);badFlip[flipOffset]=255;assert.throws(()=>validateDirectorPmx(badFlip),/索引/)
const cyclicFlip=Buffer.from(flips);cyclicFlip[flipOffset]=12;assert.throws(()=>validateDirectorPmx(cyclicFlip),/循环/)
const badFlipWeight=Buffer.from(flips);badFlipWeight.writeFloatLE(NaN,flipOffset+1);assert.throws(()=>validateDirectorPmx(badFlipWeight),/非法数值/)
const oldFlip=Buffer.from(flips);oldFlip.writeFloatLE(2,4);assert.throws(()=>validateDirectorPmx(oldFlip))
const groupFlip=[{name:'group',type:0,elements:[{index:1,ratio:.5}]},{name:'flip',type:9,elements:[{index:2,ratio:.8},{index:3,ratio:.6}]},{name:'a',type:1,elements:[]},{name:'b',type:1,elements:[]}]
assert.equal(resolveMorphWeights(groupFlip,{group:1})[2],.8)
assert.equal(resolveMorphWeights(groupFlip,{group:0})[2],0)
console.log('PASS: PMX 2.1 flip thresholds, target assignment, group control, zero restore, binary alignment and bad references')

for(const type of [0,1,2,3,4,5]){const b=pmxFixture(true,true,false,false,type);validateDirectorPmx(b);const model=parseDirectorPmx(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength) as ArrayBuffer);assert.equal(model.constraints[0].type,type);assert.equal(model.rigidBodies.length,2);}
for(const type of [6])assert.throws(()=>validateDirectorPmx(pmxFixture(true,true,false,false,type)),/约束|锥形/)
const {validatePmxConstraint}=await import('../src/web/director-pmx-constraints.js')
validatePmxConstraint({type:4,springPosition:[1,2,10],springRotation:[1,2,10]})
assert.throws(()=>validatePmxConstraint({type:1},2),/2.1/)
const {patchDirectorPhysics}=await import('../src/web/director-physics-source.ts')
assert.throws(()=>patchDirectorPhysics('changed dependency'),/physics changed/)
console.log('PASS: PMX spring, 6DOF, point, cone, powered slider and hinge payloads; unknown parameters and dependency drift rejected')

const cloth=pmxFixture(true,true,false,false,undefined,true);validateDirectorPmx(cloth);const clothData=parseDirectorPmx(cloth.buffer.slice(cloth.byteOffset,cloth.byteOffset+cloth.byteLength) as ArrayBuffer);assert.equal(clothData.softBodies.length,1);assert.ok(Math.abs(clothData.softBodies[0].stiffness[0]-.8)<1e-6);assert.deepEqual(clothData.softBodies[0].pins,[0]);
const badCloth=Buffer.from(cloth);badCloth[badCloth.length-1]=99;assert.throws(()=>validateDirectorPmx(badCloth),/固定点/)
const {validatePmxSoft}=await import('../src/domain/director-pmx-soft.ts');for(const change of [{type:2},{aero:5},{mass:NaN},{iterations:[999,1,1,1]},{materialIndex:9},{pins:[0,0]}]){const copy=structuredClone(clothData);Object.assign(copy.softBodies[0],change);assert.throws(()=>validatePmxSoft(copy));}
console.log('PASS: triangle soft body binary coefficients, material/pin validation, limits and unsupported parameter rejection')

validateDirectorPmx(pmxFixture(true,true,false,false,undefined,'rope'));console.log('PASS: PMX rope shape accepted and unknown shape rejected');

for(let aero=0;aero<5;aero++){const copy=structuredClone(clothData);copy.softBodies[0].aero=aero;validatePmxSoft(copy);}
const planar=structuredClone(clothData);planar.softBodies[0].config[7]=.5;assert.throws(()=>validatePmxSoft(planar),/共面|立体/);
const volume=structuredClone(planar);volume.vertices=[{position:[0,0,0]},{position:[1,0,0]},{position:[0,1,0]},{position:[0,0,1]}];volume.faces=[{indices:[0,2,1]},{indices:[0,1,3]},{indices:[0,3,2]},{indices:[1,2,3]}];volume.materials[0].faceCount=4;validatePmxSoft(volume);
volume.softBodies[0].anchors=[{body:0,vertex:0,near:1}];assert.throws(()=>validatePmxSoft(volume),/近接/);
console.log('PASS: PMX schema accepts five aero modes and volume matching; rejects planar matching and near anchors');
