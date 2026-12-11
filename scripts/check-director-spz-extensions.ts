import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {spz4Fixture} from './check-director-spz4.ts'
import {spzFixture} from './director-splat-fixture.ts'
import {decodeSplatFile,decodeSplats} from '../src/web/director-splat-data.js'
import {evaluateSplatColor} from '../src/web/director-splat-sh.js'
// @ts-ignore Node-only independent covariance reference
import {Matrix4,Matrix3,Vector3,Quaternion} from 'three'
export function spzExtensionFixture(code:number,legacy=0){
 const record=Buffer.alloc(12);record.writeUInt32LE(0xadbe0003);record.writeUInt32LE(4,4);record.writeUInt32LE(code,8)
 if(legacy){const b=spzFixture(legacy,3);b[14]=2;return gzipSync(Buffer.concat([b,record]))}
 const b=spz4Fixture(3),header=Buffer.from(b.subarray(0,32));header[14]=2;header.writeUInt32LE(44,16);return Buffer.concat([header,record,b.subarray(32)])
}
const array=(b:Buffer)=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength) as ArrayBuffer
const base=decodeSplats(array(spzFixture(3,3)),'spz')
for(let code=0;code<=16;code++){
 const data=await decodeSplatFile(array(spzExtensionFixture(code)),'spz')
 const effective=code||4,inner=(effective-1)%8+1,sx=inner%2?-1:1,sy=(inner-1)&2?1:-1,sz=inner>4?-1:1
 const matrix=effective>8?new Matrix3().set(sx,0,0,0,0,sz,0,-sy,0):new Matrix3().set(sx,0,0,0,sy,0,0,0,sz)
 for(let i=0;i<data.count;i++){
  const expected=new Vector3().fromArray(base.positions,i*3).applyMatrix3(matrix)
  assert.ok(expected.distanceTo(new Vector3().fromArray(data.positions,i*3))<1e-6)
  const covariance=(d:any)=>{const m=new Matrix4().compose(new Vector3(),new Quaternion().fromArray(d.rotations,i*4),new Vector3().fromArray(d.scales,i*3));const r=new Matrix3().setFromMatrix4(m);return r.clone().multiply(r.clone().transpose())}
  const original=covariance(base),actual=covariance(data),transformed=matrix.clone().multiply(original).multiply(matrix.clone().transpose())
  assert.ok(actual.elements.every((v:number,k:number)=>Math.abs(v-transformed.elements[k])<1e-6),'coordinate '+code+' covariance')
  for(const direction of [[1,2,3],[-3,.5,2]]){const originalDirection=new Vector3(...direction).applyMatrix3(matrix.clone().transpose()).toArray();const a=evaluateSplatColor(data,i,direction),b=evaluateSplatColor(base,i,originalDirection);assert.ok(a.every((v,k)=>Math.abs(v-b[k]!)<1e-6),'coordinate '+code+' SH')}
 }
 for(const legacy of [1,2,3]){const decoded=await decodeSplatFile(array(spzExtensionFixture(code,legacy)),'spz');assert.equal(decoded.spzExtensions?.coordinateSystem,effective)}
}
const bad=spzExtensionFixture(17);await assert.rejects(()=>decodeSplatFile(array(bad),'spz'),/坐标系/)
const unknown=spzExtensionFixture(4);unknown.writeUInt32LE(0x1234,32);await assert.rejects(()=>decodeSplatFile(array(unknown),'spz'),/未支持/)
const truncated=spzExtensionFixture(4);truncated.writeUInt32LE(100,36);await assert.rejects(()=>decodeSplatFile(array(truncated),'spz'),/截断/)
const safe=spz4Fixture(0),record=Buffer.alloc(20),head=Buffer.from(safe.subarray(0,32));record.writeUInt32LE(0xadbe0002);record.writeUInt32LE(12,4);record.writeFloatLE(-.5,8);record.writeFloatLE(.8,12);record.writeFloatLE(2,16);head[14]=2;head.writeUInt32LE(52,16)
const orbit=await decodeSplatFile(array(Buffer.concat([head,record,safe.subarray(32)])),'spz');assert.equal(orbit.spzExtensions?.safeOrbit?.radiusMin,2)
record.writeFloatLE(NaN,8);await assert.rejects(()=>decodeSplatFile(array(Buffer.concat([head,record,safe.subarray(32)])),'spz'),/参数/)
console.log('PASS: SPZ 1–4 extensions, 16 coordinate systems, covariance and SH equivalence, orbit metadata and corrupt/unknown rejection')
