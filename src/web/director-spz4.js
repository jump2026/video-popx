import {readSpzExtensions} from './director-spz-extensions.js';
import {Decompress} from 'fzstd';
const LIMIT=20*1024*1024;
/** NGSP v4: bounded Zstandard streams, repacked to the shared v3 attribute decoder. */
export function unpackSpz4(buffer){
 const bytes=new Uint8Array(buffer),view=new DataView(buffer),fail=s=>{throw Error('SPZ 4：'+s);};
 if(bytes.length<32||bytes.length>LIMIT||view.getUint32(0,true)!==0x5053474e||view.getUint32(4,true)!==4)fail('文件头无效');
 const count=view.getUint32(8,true),degree=bytes[12],bits=bytes[13],flags=bytes[14],streams=bytes[15],toc=view.getUint32(16,true);
 if(!count||count>200000||degree>3||bits>24)fail('数量、球谐阶数或精度无效');
 if(flags&~3||toc<32||toc>bytes.length||!(flags&2)&&toc!==32)fail('扩展标志或偏移无效');
 const extensions=flags&2?readSpzExtensions(buffer,32,toc):undefined;
 const sizes=[count*9,count,count*3,count*3,count*4,count*((degree+1)**2-1)*3].filter(Boolean),total=16+sizes.reduce((a,b)=>a+b,0);
 if(streams!==sizes.length||toc+streams*16>bytes.length||total>LIMIT)fail('流数量或解压大小无效');
 const result=new Uint8Array(total);result.set(bytes.subarray(0,16));new DataView(result.buffer).setUint32(4,3,true);result[15]=0;result[14]=flags&1;result.buffer.spzExtensions=extensions;
 let at=toc+streams*16,out=16;
 for(let i=0;i<streams;i++){
  const length=Number(view.getBigUint64(toc+i*16,true)),expected=Number(view.getBigUint64(toc+i*16+8,true));
  if(!Number.isSafeInteger(length)||length<6||at+length>bytes.length||expected!==sizes[i])fail('流长度不匹配');
  const stream=bytes.subarray(at,at+length);at+=length;
  if(new DataView(stream.buffer,stream.byteOffset,stream.length).getUint32(0,true)!==0xfd2fb528)fail('Zstandard 帧头无效');
  const descriptor=stream[4],single=!!(descriptor&32),sizeFlag=descriptor>>>6,dictBytes=[0,1,2,4][descriptor&3],sizeBytes=sizeFlag?2**sizeFlag:single?1:0,start=single?5:6;
  if(descriptor&8||descriptor&3||start+dictBytes+sizeBytes>stream.length)fail('Zstandard 字典或帧头无效');
  let declared=0;for(let k=0;k<sizeBytes;k++)declared+=stream[start+dictBytes+k]*2**(8*k);if(sizeFlag===1)declared+=256;
  if(sizeBytes&&declared!==expected)fail('Zstandard 解压大小不匹配');
  const window=single?declared:2**(10+(stream[5]>>>3))*(1+(stream[5]&7)/8);if(window>LIMIT)fail('Zstandard 窗口过大');
  let cursor=start+dictBytes+sizeBytes,last=false;
  while(!last){if(cursor+3>stream.length)fail('Zstandard 区块截断');const h=stream[cursor]|stream[cursor+1]<<8|stream[cursor+2]<<16;cursor+=3;last=!!(h&1);const type=(h>>>1)&3,n=h>>>3;if(type===3||n>131072)fail('Zstandard 区块无效');cursor+=type===1?1:n;}
  if(cursor+((descriptor&4)?4:0)!==stream.length)fail('Zstandard 帧长度不匹配');
  let written=0;const decoder=new Decompress(chunk=>{if(written+chunk.length>expected)fail('Zstandard 解压超过声明大小');result.set(chunk,out+written);written+=chunk.length;});decoder.push(stream,true);
  if(written!==expected)fail('Zstandard 解压数据截断');out+=expected;
 }
 if(at!==bytes.length)fail('文件末尾含额外数据');return result.buffer;
}
