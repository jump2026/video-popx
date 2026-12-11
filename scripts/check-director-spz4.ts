import assert from 'node:assert/strict'
import {zstdCompressSync} from 'node:zlib'
import {spzFixture} from './director-splat-fixture.ts'
// @ts-ignore shared browser decoder
import {decodeSplatFile,decodeSplats} from '../src/web/director-splat-data.js'
export function spz4Fixture(degree=0){const legacy=spzFixture(3,degree),n=legacy.readUInt32LE(8),sizes=[9*n,n,3*n,3*n,4*n,((degree+1)**2-1)*3*n].filter(Boolean),streams:Buffer[]=[];let at=16;for(const size of sizes){streams.push(zstdCompressSync(legacy.subarray(at,at+size)));at+=size;}const header=Buffer.alloc(32+streams.length*16);legacy.copy(header,0,0,16);header.writeUInt32LE(4,4);header[15]=streams.length;header.writeUInt32LE(32,16);streams.forEach((s,i)=>{header.writeBigUInt64LE(BigInt(s.length),32+i*16);header.writeBigUInt64LE(BigInt(sizes[i]!),40+i*16)});return Buffer.concat([header,...streams]);}
const array=(b:Buffer)=>b.buffer.slice(b.byteOffset,b.byteOffset+b.length) as ArrayBuffer
for(let degree=0;degree<=3;degree++){const b=spz4Fixture(degree),decoded=await decodeSplatFile(array(b),'spz'),legacy=decodeSplats(array(spzFixture(3,degree)),'spz');for(const field of ['positions','scales','rotations','colors','sh'] as const)assert.deepEqual(decoded[field],legacy[field],field);await assert.rejects(()=>decodeSplatFile(array(b.subarray(0,b.length-1)),'spz'))}
const extensions=spz4Fixture();extensions[14]=2;await assert.rejects(()=>decodeSplatFile(array(extensions),'spz'),/扩展/)
const bad=spz4Fixture();bad.writeBigUInt64LE(999999999n,40);await assert.rejects(()=>decodeSplatFile(array(bad),'spz'),/长度/)
console.log('PASS: SPZ 4 Zstandard streams, 0–3 SH parity, bounds, truncation and unsupported extension rejection')
