import {unpackLegacySpzExtensions} from './director-spz-extensions.js';
import {unpackSpz4} from './director-spz4.js';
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
/*
The MIT License (MIT)

Copyright (c) 2023 Mark Kellogg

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
// Binary layouts: Niantic SPZ (legacy v1–3), GaussianSplats3D KSPLAT 0.1.
export function halfFloat(n){const s=n&32768?-1:1,e=n>>10&31,m=n&1023;return s*(e===0?m*2**-24:e===31?(m?NaN:Infinity):(1+m/1024)*2**(e-15));}
export function packedReader(buffer,format,maxCount){
 const v=new DataView(buffer),u8=p=>v.getUint8(p),u16=p=>v.getUint16(p,true),u32=p=>v.getUint32(p,true),f32=p=>v.getFloat32(p,true);
 const require=(ok,message)=>{if(!ok)throw Error(format.toUpperCase()+'：'+message);};
 if(format==='spz'){
  require(buffer.byteLength>=16&&u32(0)===0x5053474e,'文件头无效');const version=u32(4),count=u32(8),shDegree=u8(12),bits=u8(13);
  require(version>=1&&version<=3,'支持 gzip SPZ 1–3，请转换此版本');require(count>0&&count<=maxCount&&shDegree<=3&&bits<=24,'数量、球谐阶数或精度无效');require((u8(14)&~1)===0,'暂不支持扩展区块');
  const n=(shDegree+1)**2-1,posBytes=version===1?6:9,rotBytes=version===3?4:3,alpha=16+count*posBytes,color=alpha+count,scale=color+count*3,rotation=scale+count*3,sh=rotation+count*rotBytes;
  require(sh+count*n*3===buffer.byteLength,'数据长度不匹配');
  return {count,shDegree,readSH:n?i=>Array.from({length:n*3},(_,k)=>(u8(sh+i*n*3+(k%n)*3+Math.floor(k/n))-128)/128):null,read:i=>{
   const p=16+i*posBytes;const position=[0,1,2].map(a=>{if(version===1)return halfFloat(u16(p+a*2));const b=p+a*3;return ((u8(b)|u8(b+1)<<8|u8(b+2)<<16)<<8>>8)/2**bits;});
   let q;if(version===3){let packed=u32(rotation+i*4);const largest=packed>>>30;q=[0,0,0,0];let sum=0;for(let a=3;a>=0;a--)if(a!==largest){q[a]=(packed&511)/511*Math.SQRT1_2*((packed&512)?-1:1);sum+=q[a]**2;packed>>>=10;}require(sum<=1.001,'四元数无效');q[largest]=Math.sqrt(Math.max(0,1-sum));}else{q=[0,1,2].map(a=>u8(rotation+i*3+a)/127.5-1);q.push(Math.sqrt(Math.max(0,1-q.reduce((s,x)=>s+x*x,0))));}
   return {position,scale:[0,1,2].map(a=>Math.exp(u8(scale+i*3+a)/16-10)),rotation:q,color:[0,1,2].map(a=>.5+.28209479177387814*(u8(color+i*3+a)/255-.5)/.15).concat(u8(alpha+i)/255)};
  }};
 }
 require(buffer.byteLength>=5120&&u8(0)===0&&u8(1)===1,'仅支持 KSPLAT 0.1');
 const sections=u32(4),count=u32(12),level=u16(20),minSH=f32(36)||-1.5,maxSH=f32(40)||1.5;
 require(sections>0&&sections<=1024&&u32(8)===sections&&u32(16)===count&&count>0&&count<=maxCount&&level<=2,'文件尚未完整保存或数量/压缩档无效');
 require(Number.isFinite(minSH)&&Number.isFinite(maxSH)&&minSH<maxSH,'球谐范围无效');
 let base=4096+sections*1024,total=0,shDegree=0;require(base<=buffer.byteLength,'分区头截断');const records=[];
 for(let s=0;s<sections;s++){
  const h=4096+s*1024,c=u32(h+4),bucketSize=u32(h+8),bucketCount=u32(h+12),block=f32(h+16),bucketBytes=u16(h+20),range=u32(h+24)||32767,full=u32(h+32),partial=u32(h+36),degree=u16(h+40);
  require(degree<=2&&c<=count&&total+c<=count,'分区数量或球谐阶数无效');const n=(degree+1)**2-1,component=level===0?4:level===1?2:1,stride=(level===0?44:24)+n*3*component;
  const bucketsBase=base+partial*4,dataBase=bucketsBase+bucketCount*bucketBytes,end=dataBase+c*stride;require(end<=buffer.byteLength,'分区数据截断');
  const bucketIndex=new Uint32Array(c);
  if(level){require(bucketBytes===12&&bucketCount===full+partial&&bucketSize>0&&Number.isFinite(block)&&block>0&&range>0&&range<=65535&&full*bucketSize<=c,'分桶参数无效');let k=0;for(let b=0;b<bucketCount;b++){const length=b<full?bucketSize:u32(base+(b-full)*4);require(length>0&&length<=bucketSize&&k+length<=c,'分桶长度无效');bucketIndex.fill(b,k,k+length);k+=length;for(let a=0;a<3;a++)require(Number.isFinite(f32(bucketsBase+b*12+a*4)),'分桶中心无效');}require(k===c,'分桶数量不匹配');}
  else require(bucketCount===0&&partial===0&&full===0,'无压缩分区不应包含桶');
  records.push({start:total,count:c,dataBase,stride,degree,n,component,bucketsBase,bucketIndex,range,factor:block/2/range});total+=c;base=end;shDegree=Math.max(shDegree,degree);
 }
 require(total===count&&base===buffer.byteLength,'总数量或长度不匹配');const lookup=new Uint16Array(count);records.forEach((r,s)=>lookup.fill(s,r.start,r.start+r.count));
 const entry=i=>{const r=records[lookup[i]],local=i-r.start;return {r,local,p:r.dataBase+local*r.stride};};const real=p=>level?halfFloat(u16(p)):f32(p);
 return {count,shDegree,readSH:shDegree?i=>{const {r,p}=entry(i),n=(shDegree+1)**2-1;return Array.from({length:n*3},(_,k)=>{const channel=Math.floor(k/n),term=k%n;if(term>=r.n)return 0;const index=term<3?channel*3+term:9+channel*5+term-3,offset=p+(level?24:44)+index*r.component;return level===2?u8(offset)/255*(maxSH-minSH)+minSH:real(offset);});}:null,read:i=>{const {r,local,p}=entry(i),step=level?2:4;return {position:[0,1,2].map(a=>level?(u16(p+a*2)-r.range)*r.factor+f32(r.bucketsBase+r.bucketIndex[local]*12+a*4):f32(p+a*4)),scale:[0,1,2].map(a=>real(p+(3+a)*step)),rotation:[1,2,3,0].map(a=>real(p+(6+a)*step)),color:[0,1,2,3].map(a=>u8(p+(level?20:40)+a)/255)};}};
}
export async function unpackSplatFile(buffer,format){
 if(format!=='spz')return buffer;
 if(buffer.byteLength>20*1024*1024)throw Error('高斯文件最大 20 MB');
 if(buffer.byteLength>=4&&new DataView(buffer).getUint32(0,true)===0x5053474e)return unpackSpz4(buffer);
 const reader=new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();const chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>20*1024*1024){await reader.cancel();throw Error('SPZ 解压后超过 20 MB');}chunks.push(value);}}finally{reader.releaseLock();}
 const result=new Uint8Array(size);let offset=0;for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length;}return unpackLegacySpzExtensions(result.buffer);
}
