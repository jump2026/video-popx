import {applySpzExtensions} from './director-spz-extensions.js';
import {compressedPlyReader} from './director-splat-ply.js';
import {packedReader,unpackSplatFile} from './director-splat-packed.js';
// Shared CPU decoder used by upload validation and the renderer. No executable PLY data.
export const MAX_SPLATS=200000;
export function decodeSplats(buffer,format){
 if(buffer.byteLength>20*1024*1024||!buffer.byteLength)throw Error('高斯文件须为 1 字节至 20 MB');
 const view=new DataView(buffer);let count,read,shDegree=0,readSH=null;
 if(format==='splat'){
  if(buffer.byteLength%32)throw Error('SPLAT 记录长度须为 32 字节');count=buffer.byteLength/32;
  read=i=>{const p=i*32;return {position:[0,4,8].map(o=>view.getFloat32(p+o,true)),scale:[12,16,20].map(o=>view.getFloat32(p+o,true)),rotation:[29,30,31,28].map(o=>(view.getUint8(p+o)-128)/128),color:[24,25,26,27].map(o=>view.getUint8(p+o)/255)};};
 }else if(format==='ply'){
  const prefix=new TextDecoder().decode(new Uint8Array(buffer,0,Math.min(buffer.byteLength,65536))),match=/^end_header\r?\n/m.exec(prefix);
  if(!prefix.startsWith('ply\n')&&!prefix.startsWith('ply\r\n')||!match)throw Error('PLY 文件头无效');
  const header=prefix.slice(0,match.index+match[0].length),offset=new TextEncoder().encode(header).length;
  if(!/^format binary_little_endian 1\.0\r?$/m.test(header))throw Error('请导出 binary_little_endian 高斯 PLY');
  if(/^element chunk /m.test(header)){({count,read,shDegree,readSH}=compressedPlyReader(buffer,header,offset,MAX_SPLATS));}else{
  const types={char:[1,'getInt8'],uchar:[1,'getUint8'],short:[2,'getInt16'],ushort:[2,'getUint16'],int:[4,'getInt32'],uint:[4,'getUint32'],float:[4,'getFloat32'],double:[8,'getFloat64']};
  let stride=0,element=null;const fields=Object.create(null);
  for(const line of header.split(/\r?\n/)){const words=line.trim().split(/\s+/);if(words[0]==='element'){if(words[1]!=='vertex'&&Number(words[2])!==0)throw Error('仅支持逐顶点高斯 PLY，不支持面或压缩区块');element=words[1];if(element==='vertex'){if(count!==undefined)throw Error('PLY 顶点区重复');count=Number(words[2]);}}if(words[0]==='property'&&element==='vertex'){const type=Object.hasOwn(types,words[1])?types[words[1]]:null;if(!type||words.length!==3||Object.hasOwn(fields,words[2]))throw Error('PLY 顶点属性无效');fields[words[2]]={offset:stride,type,typeName:words[1]};stride+=type[0];}}
  // 颜色两种写法都收：球谐基色 f_dc_0–2，或直接的 red / green / blue（整数类型按满量程归一，浮点按 0–1）
  const required=['x','y','z','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3','opacity'],hasDc=['f_dc_0','f_dc_1','f_dc_2'].every(key=>Object.hasOwn(fields,key)),rgbKeys=['red','green','blue'];
  if(!required.every(key=>Object.hasOwn(fields,key))||!hasDc&&!rgbKeys.every(key=>Object.hasOwn(fields,key)))throw Error('这不是高斯 PLY：缺少缩放、旋转、不透明度或颜色（f_dc_0–2 或 red / green / blue）');
  const fullScale={char:127,uchar:255,short:32767,ushort:65535,int:2147483647,uint:4294967295},rgbScale=rgbKeys.map(key=>fullScale[fields[key]?.typeName]||1);
  if(offset+stride*count!==buffer.byteLength)throw Error('PLY 数据长度不匹配');
  const value=(i,key)=>{const f=fields[key];return view[f.type[1]](offset+i*stride+f.offset,true);};
  const rest=Object.keys(fields).filter(key=>key.startsWith('f_rest_'));const degreeByCount={0:0,9:1,24:2,45:3};
  if(!Object.hasOwn(degreeByCount,rest.length)||!rest.every((_,i)=>Object.hasOwn(fields,'f_rest_'+i)))throw Error('PLY 球谐属性须连续且为 0、9、24 或 45 项');
  shDegree=degreeByCount[rest.length];if(rest.length)readSH=i=>Array.from({length:rest.length},(_,k)=>value(i,'f_rest_'+k));
  const keys=Object.keys(fields);read=i=>{for(const key of keys)if(!Number.isFinite(value(i,key)))throw Error('PLY 包含非法属性');return {position:['x','y','z'].map(k=>value(i,k)),scale:[0,1,2].map(k=>Math.exp(value(i,'scale_'+k))),rotation:[1,2,3,0].map(k=>value(i,'rot_'+k)),color:(hasDc?[0,1,2].map(k=>.5+.28209479177387814*value(i,'f_dc_'+k)):rgbKeys.map((k,c)=>value(i,k)/rgbScale[c])).concat(1/(1+Math.exp(-value(i,'opacity'))))};};
  }
 }else if(format==='spz'||format==='ksplat'){({count,read,shDegree,readSH}=packedReader(buffer,format,MAX_SPLATS));}else throw Error('当前支持 SPLAT / PLY / SPZ / KSPLAT');
 if(!Number.isInteger(count)||count<1||count>MAX_SPLATS)throw Error('高斯数量须为 1 至 '+MAX_SPLATS);
 const positions=new Float32Array(count*3),scales=new Float32Array(count*3),rotations=new Float32Array(count*4),colors=new Float32Array(count*4);
 const sh=new Float32Array(count*((shDegree+1)**2-1)*3),shBase=new Float32Array(count*3);
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<count;i++){const row=read(i),length=Math.hypot(...row.rotation);if(![...row.position,...row.scale,...row.rotation,...row.color].every(Number.isFinite)||row.position.some(v=>Math.abs(v)>100000)||row.scale.some(v=>v<=0||v>10000)||length<1e-8)throw Error('高斯 '+i+' 包含非法坐标、尺度或旋转');if(readSH){const values=readSH(i);if(values.some(v=>!Number.isFinite(v)||Math.abs(v)>1000000))throw Error('高斯球谐系数超出范围');sh.set(values,i*values.length);}shBase.set(row.color.slice(0,3),i*3);positions.set(row.position,i*3);scales.set(row.scale,i*3);rotations.set(row.rotation.map(v=>v/length),i*4);colors.set(row.color.map(v=>Math.max(0,Math.min(1,v))),i*4);for(let a=0;a<3;a++){min[a]=Math.min(min[a],row.position[a]-3*Math.max(...row.scale));max[a]=Math.max(max[a],row.position[a]+3*Math.max(...row.scale));}}
 return applySpzExtensions({count,positions,scales,rotations,colors,min,max,shDegree,sh,shBase},buffer.spzExtensions);
}

// 选文件后、上传前的 PLY 文件头预检：text 是文件开头一段（取前 256 KB）。
// 认：逐点高斯（x y z / scale_0–2 / rot_0–3 / opacity，颜色 f_dc_0–2 或 red green blue），或压缩 PLY（chunk + packed_*）。没问题返回空串
export function gaussianPlyHeaderProblem(text){
 const end=text.indexOf('end_header');
 if(!/^ply\r?\n/.test(text)||!/^element vertex /m.test(text)||end<0)return 'PLY 文件头残缺，认不出高斯泼溅';
 const header=text.slice(0,end),names=new Set([...header.matchAll(/^property\s+(?!list\s)\S+\s+(\S+)\s*$/gm)].map(m=>m[1])),has=list=>list.every(k=>names.has(k));
 const plain=has(['x','y','z','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3','opacity'])&&(has(['f_dc_0','f_dc_1','f_dc_2'])||has(['red','green','blue']));
 const packed=/^element chunk /m.test(header)&&has(['packed_position','packed_rotation','packed_scale','packed_color']);
 return plain||packed?'':'这个 PLY 不是高斯泼溅（缺 scale/rot/opacity）';
}

export async function decodeSplatFile(buffer,format){return decodeSplats(await unpackSplatFile(buffer,format),format);}
