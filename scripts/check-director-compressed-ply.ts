import assert from 'node:assert/strict'
// @ts-ignore shared browser decoder
import {decodeSplats} from '../src/web/director-splat-data.js'
export function compressedPlyFixture(sh=0){
 const chunks=['min_x','min_y','min_z','max_x','max_y','max_z','min_scale_x','min_scale_y','min_scale_z','max_scale_x','max_scale_y','max_scale_z','min_r','min_g','min_b','max_r','max_g','max_b']
 const header=Buffer.from(['ply','format binary_little_endian 1.0','element chunk 1',...chunks.map(k=>'property float '+k),'element vertex 1',...['position','rotation','scale','color'].map(k=>'property uint packed_'+k),...(sh?['element sh 1',...Array.from({length:sh},(_,i)=>'property uchar f_rest_'+i)]:[]),'end_header',''].join('\n'))
 const data=Buffer.alloc(72+16+sh);[1,2,3,5,6,7,-2,-2,-2,-1,-1,-1,0,0,0,1,1,1].forEach((v,i)=>data.writeFloatLE(v,i*4));data.writeUInt32LE(0,72);data.writeUInt32LE((512<<20)+(512<<10)+512,76);data.writeUInt32LE(0xffffffff,80);data.writeUInt32LE(0xff0000ff,84);data.fill(128,88)
 return Buffer.concat([header,data]);
}
for(const sh of [0,9,24,45]){const b=compressedPlyFixture(sh),d=decodeSplats(b.buffer.slice(b.byteOffset,b.byteOffset+b.length),'ply');assert.deepEqual([...d.positions],[1,2,3]);assert.ok(Math.abs(d.scales[0]-Math.exp(-1))<1e-6);assert.deepEqual([...d.colors],[1,0,0,1]);assert.equal(d.shDegree,[0,9,24,45].indexOf(sh));assert.equal(d.sh.length,sh);assert.ok(d.rotations[3]>.99);assert.throws(()=>decodeSplats(b.buffer.slice(b.byteOffset,b.byteOffset+b.length-1),'ply'),/长度/)}
const bad=compressedPlyFixture();bad.writeFloatLE(NaN,bad.length-88);assert.throws(()=>decodeSplats(bad.buffer.slice(bad.byteOffset,bad.byteOffset+bad.length),'ply'),/范围/)
console.log('PASS: compressed PLY position/scale/quaternion/color, 0–3 SH, truncation and invalid range rejection')
