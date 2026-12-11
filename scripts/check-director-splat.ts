import {evaluateSplatColor,shBasis} from '../src/web/director-splat-sh.js'
import assert from 'node:assert/strict'
import {decodeSplats,gaussianPlyHeaderProblem} from '../src/web/director-splat-data.js'
import {splatFixture,gaussianPlyFixture} from './director-splat-fixture.ts'
const array=(b:Buffer)=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)
const splat=splatFixture(),ply=gaussianPlyFixture()
assert.equal(decodeSplats(array(splat),'splat').count,3)
const decoded=decodeSplats(array(ply),'ply');assert.equal(decoded.count,1);assert.ok(Math.abs(decoded.scales[0]!-.2)<1e-6);assert.ok(Math.abs(decoded.colors[3]!-.880797)<1e-6)
assert.throws(()=>decodeSplats(array(splat.subarray(0,31)),'splat'),/32/)
const nan=Buffer.from(splat);nan.writeFloatLE(NaN,0);assert.throws(()=>decodeSplats(array(nan),'splat'),/非法/)
const zero=Buffer.from(splat);zero.writeFloatLE(0,12);assert.throws(()=>decodeSplats(array(zero),'splat'),/非法/)
assert.throws(()=>decodeSplats(array(Buffer.from('ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\nend_header\n')),'ply'),/不是高斯/)
assert.throws(()=>decodeSplats(array(ply.subarray(0,ply.length-1)),'ply'),/长度/)
assert.throws(()=>decodeSplats(array(splat),'spz'),/文件头/)
console.log('PASS: SPLAT and Gaussian PLY decode, scales/opacity, malformed/truncated/non-Gaussian rejection')

const near=(actual:number,expected:number)=>assert.ok(Math.abs(actual-expected)<1e-6,actual+' != '+expected)
for(const degree of [1,2,3]){
 const n=(degree+1)**2-1,rest=Array(n*3).fill(0);rest[1]=.5;rest[n+1]=-.5;rest[2*n+1]=.25;
 const data=decodeSplats(array(gaussianPlyFixture(rest,[0,0,0])),'ply');assert.equal(data.shDegree,degree);assert.equal(data.sh.length,n*3);
 const front=evaluateSplatColor(data,0,[0,0,2]),back=evaluateSplatColor(data,0,[0,0,-2]);
 near(front[0]!,.5+.5*.4886025119029199);near(back[0]!,.5-.5*.4886025119029199);near(front[1]!,back[0]!);near(front[2]!,.5+.25*.4886025119029199);
 // Independently expressed unit-sphere polynomials exercise every coefficient.
 const x=2/3,y=-1/3,z=2/3,expected=[-y*.4886025119029199,z*.4886025119029199,-x*.4886025119029199,1.0925484305920792*x*y,-1.0925484305920792*y*z,.31539156525252005*(3*z*z-1),-1.0925484305920792*x*z,.5462742152960396*(x*x-y*y),-.5900435899266435*y*(3*x*x-y*y),2.890611442640554*x*y*z,-.4570457994644658*y*(5*z*z-1),.3731763325901154*z*(5*z*z-3),-.4570457994644658*x*(5*z*z-1),1.445305721320277*z*(x*x-y*y),-.5900435899266435*x*(x*x-3*y*y)];
 for(let k=0;k<n;k++){data.sh.fill(0);data.sh[k]=1;near(evaluateSplatColor(data,0,[2,-1,2])[0]!,Math.max(0,Math.min(1,.5+expected[k]!)));}
}
near(shBasis(0,0,1,3)[11]!,2*.3731763325901154)
const raw=decodeSplats(array(gaussianPlyFixture([0,-2,0,0,0,0,0,0,0],[3,0,0])),'ply');assert.equal(raw.colors[0],1);near(evaluateSplatColor(raw,0,[0,0,1])[0]!,.5+3*.28209479177387814-2*.4886025119029199)
for(const length of [1,8,10,23,44,46])assert.throws(()=>decodeSplats(array(gaussianPlyFixture(Array(length).fill(0))),'ply'),/球谐/)
const gap=Buffer.from(gaussianPlyFixture(Array(9).fill(0)).toString('latin1').replace('f_rest_8','f_rest_9'),'latin1');assert.throws(()=>decodeSplats(array(gap),'ply'),/球谐/)
for(const invalid of [NaN,Infinity,1000001]){const rest=Array(9).fill(0);rest[8]=invalid;assert.throws(()=>decodeSplats(array(gaussianPlyFixture(rest)),'ply'),/非法|超出/)}
console.log('PASS: SH degrees 1–3, channel ordering, every basis term, opposite views, unclamped DC and invalid coefficient rejection')

// PLY 颜色写成 red / green / blue 也收：uchar 按 255 归一、float 按 0–1；没有 f_dc 也没有 rgb 就拒
const rgbPly=(type:'uchar'|'float',rgb:number[])=>{const fields=['x','y','z','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3','opacity'];const header=Buffer.from('ply\nformat binary_little_endian 1.0\nelement vertex 1\n'+fields.map(k=>'property float '+k+'\n').join('')+['red','green','blue'].map(k=>'property '+type+' '+k+'\n').join('')+'end_header\n');const body=Buffer.alloc(fields.length*4+(type==='uchar'?3:12));[1,2,3,Math.log(.2),Math.log(.2),Math.log(.2),1,0,0,0,0].forEach((v,i)=>body.writeFloatLE(v,i*4));rgb.forEach((v,i)=>type==='uchar'?body.writeUInt8(v,fields.length*4+i):body.writeFloatLE(v,fields.length*4+i*4));return Buffer.concat([header,body]);}
const byteColors=decodeSplats(array(rgbPly('uchar',[255,51,0])),'ply');assert.deepEqual([...byteColors.positions],[1,2,3]);near(byteColors.colors[0]!,1);near(byteColors.colors[1]!,.2);near(byteColors.colors[2]!,0);near(byteColors.colors[3]!,.5);assert.equal(byteColors.shDegree,0)
const floatColors=decodeSplats(array(rgbPly('float',[.25,.5,.75])),'ply');near(floatColors.colors[0]!,.25);near(floatColors.colors[2]!,.75)
assert.throws(()=>decodeSplats(array(Buffer.from(rgbPly('uchar',[1,2,3]).toString('latin1').replace('property uchar blue','property uchar bluu'),'latin1')),'ply'),/不是高斯/)
// 选文件后的 PLY 文件头预检（三句话）
assert.equal(gaussianPlyHeaderProblem(rgbPly('uchar',[1,2,3]).toString('latin1')),'')
assert.equal(gaussianPlyHeaderProblem(gaussianPlyFixture().toString('latin1')),'')
assert.equal(gaussianPlyHeaderProblem('ply\r\nformat binary_little_endian 1.0\r\nelement chunk 1\r\nproperty float min_x\r\nelement vertex 1\r\nproperty uint packed_position\r\nproperty uint packed_rotation\r\nproperty uint packed_scale\r\nproperty uint packed_color\r\nend_header\r\n'),'')
assert.equal(gaussianPlyHeaderProblem('ply\nformat ascii 1.0\nelement face 1\nend_header\n'),'PLY 文件头残缺，认不出高斯泼溅')
assert.equal(gaussianPlyHeaderProblem('PK\u0003\u0004'),'PLY 文件头残缺，认不出高斯泼溅')
assert.equal(gaussianPlyHeaderProblem('ply\nformat binary_little_endian 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n'),'这个 PLY 不是高斯泼溅（缺 scale/rot/opacity）')
console.log('PASS: PLY red/green/blue colours (uchar 255 / float 0–1), header precheck three messages')

