import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {spzFixture,ksplatFixture} from './director-splat-fixture.ts'
import {decodeSplats,decodeSplatFile} from '../src/web/director-splat-data.js'
// @ts-ignore browser pure module
import {curveValue} from '../src/web/director-animation.js'
const array=(b:Buffer)=>Uint8Array.from(b).buffer
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-5,a+' != '+b)
for(const version of [1,2,3])for(const degree of [0,1,2,3]){
 const raw=spzFixture(version,degree),data=await decodeSplatFile(array(gzipSync(raw)),'spz');assert.equal(data.count,1);assert.equal(data.shDegree,degree);assert.deepEqual([...data.positions],[-1,2,.5]);near(data.scales[0]!,Math.exp(-2));near(data.colors[3]!,200/255);if(version===3)assert.deepEqual([...data.rotations],[0,0,0,1]);
 const n=(degree+1)**2-1;if(n)for(let k=0;k<n;k++){near(data.sh[k]!,k/128);near(data.sh[n+k]!, (12+k)/128);near(data.sh[2*n+k]!,(-12+k)/128)}
 await assert.rejects(()=>decodeSplatFile(array(gzipSync(raw.subarray(0,raw.length-1))),'spz'),/长度/);
}
for(const level of [0,1,2])for(const degree of [0,1,2]){
 const b=ksplatFixture(level,degree),data=decodeSplats(array(b),'ksplat');assert.deepEqual([...data.positions],[1,2,3]);assert.deepEqual([...data.scales],[.25,.5,1]);assert.deepEqual([...data.rotations],[0,0,0,1]);assert.equal(data.shDegree,degree);const n=(degree+1)**2-1;for(let c=0;c<3;c++)for(let k=0;k<n;k++){const index=k<3?c*3+k:9+c*5+k-3;near(data.sh[c*n+k]!,level===0?index/64:level===1?.25:(128+index)/255*3-1.5)}
 for(const end of [10,4096,b.length-1])assert.throws(()=>decodeSplats(array(b.subarray(0,end)),'ksplat'));
 const bad=Buffer.from(b);bad.writeUInt32LE(200001,12);assert.throws(()=>decodeSplats(array(bad),'ksplat'));
 if(level){const badBucket=Buffer.from(b);badBucket.writeUInt32LE(2,5120);assert.throws(()=>decodeSplats(array(badBucket),'ksplat'),/分桶/);}
}
await assert.rejects(()=>decodeSplatFile(array(gzipSync(Buffer.alloc(21*1024*1024))),'spz'),/解压后/)
for(const curve of ['linear','smooth','in','out','inout','bezier']){near(curveValue(0,curve),0);near(curveValue(1,curve),1);let last=0;for(let x=0;x<=1;x+=.01){const value=curveValue(x,curve);assert.ok(value>=last-1e-8);last=value}}
near(curveValue(.5,'inout'),.5);near(curveValue(.25,'bezier',[0,0,1,1]),.25)
console.log('PASS: SPZ 1–3 gzip/SH, KSPLAT 0.1 all compression levels, corrupt/bomb rejection, curves')
