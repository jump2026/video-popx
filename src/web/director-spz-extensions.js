/*
MIT License

Copyright (c) 2025 Niantic Labs
Copyright (c) 2025 Adobe Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
// SPZ extension records and coordinate conversion follow Niantic/Adobe spz:
// splat-extensions.h, coordinate-system-adobe.cc and splat-types.h.
export function readSpzExtensions(buffer,start,end){
 const view=new DataView(buffer),result={},seen=new Set();
 if(start>=end||start<0||end>buffer.byteLength)throw Error('SPZ 扩展范围无效');
 for(let at=start;at<end;){
  if(at+8>end)throw Error('SPZ 扩展头截断');
  const type=view.getUint32(at,true),size=view.getUint32(at+4,true);at+=8;
  if(seen.has(type)||at+size>end)throw Error('SPZ 扩展重复或截断');seen.add(type);
  if(type===0xadbe0003){if(size!==4)throw Error('SPZ 坐标扩展长度无效');const code=view.getUint32(at,true);if(code>16)throw Error('SPZ 坐标系无效');result.coordinateSystem=code||4;}
  else if(type===0xadbe0002){if(size!==12)throw Error('SPZ 相机扩展长度无效');const values=[0,4,8].map(n=>view.getFloat32(at+n,true));if(!values.every(Number.isFinite)||values[0]>values[1]||values[0]<-Math.PI/2||values[1]>Math.PI/2||values[2]<0||values[2]>100000)throw Error('SPZ 相机扩展参数无效');result.safeOrbit={elevationMin:values[0],elevationMax:values[1],radiusMin:values[2]};}
  else throw Error('SPZ 未支持的扩展：0x'+type.toString(16));
  at+=size;
 }
 return result;
}
export function applySpzExtensions(data,extensions){
 if(!extensions)return data;data.spzExtensions=extensions;
 const code=extensions.coordinateSystem||4;if(code===4)return data;
 const shifted=(code-1)%8+1,flips=[shifted%2? -1:1,((shifted-1)&2)?1:-1,shifted<=4?1:-1],rotated=code>8;
 // Column-major inverse of the storage-to-RUB matrix, used to evaluate SH in
 // its original frame. This avoids an approximate SH coefficient resampling.
 data.shDirectionMatrix=rotated?[flips[0],0,0,0,0,flips[2],0,-flips[1],0]:[flips[0],0,0,0,flips[1],0,0,0,flips[2]];
 data.min.fill(Infinity);data.max.fill(-Infinity);
 for(let i=0;i<data.count;i++){
  const p=i*3,q=i*4,x=data.positions[p]*flips[0],y=data.positions[p+1]*flips[1],z=data.positions[p+2]*flips[2];data.positions[p]=x;data.positions[p+1]=rotated?z:y;data.positions[p+2]=rotated?-y:z;
  const qx=data.rotations[q]*flips[1]*flips[2],qy=data.rotations[q+1]*flips[0]*flips[2],qz=data.rotations[q+2]*flips[0]*flips[1],qw=data.rotations[q+3],s=Math.SQRT1_2;
  data.rotations[q]=rotated?s*(qx-qw):qx;data.rotations[q+1]=rotated?s*(qy+qz):qy;data.rotations[q+2]=rotated?s*(qz-qy):qz;data.rotations[q+3]=rotated?s*(qw+qx):qw;
  const radius=3*Math.max(data.scales[p],data.scales[p+1],data.scales[p+2]);for(let a=0;a<3;a++){data.min[a]=Math.min(data.min[a],data.positions[p+a]-radius);data.max[a]=Math.max(data.max[a],data.positions[p+a]+radius);}
 }
 return data;
}
export function unpackLegacySpzExtensions(buffer){
 if(buffer.byteLength<16)return buffer;const view=new DataView(buffer),version=view.getUint32(4,true),flags=view.getUint8(14);
 if(!(flags&2))return buffer;
 if(flags&~3||version<1||version>3)throw Error('SPZ 扩展版本或标志无效');
 const n=view.getUint32(8,true),degree=view.getUint8(12);if(n>200000||degree>3)throw Error('SPZ 扩展数量或球谐阶数无效');
 const end=16+n*((version===1?6:9)+1+3+3+(version===3?4:3)+((degree+1)**2-1)*3);
 const extensions=readSpzExtensions(buffer,end,buffer.byteLength),result=buffer.slice(0,end);new Uint8Array(result)[14]=flags&1;result.spzExtensions=extensions;return result;
}
