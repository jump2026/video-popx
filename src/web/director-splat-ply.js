// PlayCanvas compressed PLY wire layout: chunks of 256 vertices, 11/10/11 vectors,
// 2/10/10/10 smallest-three quaternions, optional quantized SH. Independent decoder.
// Format reference: playcanvas/engine src/framework/parsers/ply.js and
// src/scene/gsplat/gsplat-compressed-data.js (MIT).
export function compressedPlyReader(buffer,header,offset,maxCount){
 const elements=[];for(const line of header.split(/\r?\n/)){const w=line.trim().split(/\s+/);if(w[0]==='element')elements.push({name:w[1],count:Number(w[2]),properties:[]});else if(w[0]==='property'){if(!elements.length||w.length!==3)throw Error('压缩 PLY 属性无效');elements.at(-1).properties.push([w[1],w[2]]);}}
 const chunkNames=['min_x','min_y','min_z','max_x','max_y','max_z','min_scale_x','min_scale_y','min_scale_z','max_scale_x','max_scale_y','max_scale_z','min_r','min_g','min_b','max_r','max_g','max_b'];
 const vertexNames=['packed_position','packed_rotation','packed_scale','packed_color'],[chunks,vertices,sh]=elements;
 const valid=(element,name,type,names)=>element?.name===name&&element.properties.length===names.length&&element.properties.every((p,i)=>p[0]===type&&p[1]===names[i]);
 if(elements.length<2||elements.length>3||![12,18].includes(chunks?.properties.length)||!valid(chunks,'chunk','float',chunkNames.slice(0,chunks.properties.length))||!valid(vertices,'vertex','uint',vertexNames))throw Error('压缩 PLY 区块布局无效');
 const count=vertices.count;if(!Number.isSafeInteger(count)||count<1||count>maxCount||chunks.count!==Math.ceil(count/256))throw Error('压缩 PLY 顶点或区块数量无效');
 const shCount=sh?.properties.length||0,degree={0:0,9:1,24:2,45:3}[shCount];if(degree===undefined||sh&&(!shCount||sh.count!==count||!valid(sh,'sh','uchar',Array.from({length:shCount},(_,i)=>'f_rest_'+i))))throw Error('压缩 PLY 球谐布局无效');
 const chunkSize=chunks.properties.length*4,vertexOffset=offset+chunks.count*chunkSize,shOffset=vertexOffset+count*16;if(shOffset+count*shCount!==buffer.byteLength)throw Error('压缩 PLY 数据长度不匹配');
 const view=new DataView(buffer),range=(chunk,i)=>view.getFloat32(offset+chunk*chunkSize+i*4,true);
 for(let c=0;c<chunks.count;c++)for(let i=0;i<chunks.properties.length;i++){const v=range(c,i);if(!Number.isFinite(v)||Math.abs(v)>1000000)throw Error('压缩 PLY 区块范围无效');if(i%6<3&&v>range(c,i+3))throw Error('压缩 PLY 最小值大于最大值');}
 const vec=v=>[(v>>>21)/2047,((v>>>11)&1023)/1023,(v&2047)/2047];
 const interpolate=(c,start,values)=>values.map((v,i)=>range(c,start+i)*(1-v)+range(c,start+i+3)*v);
 return {count,shDegree:degree,readSH:shCount?i=>Array.from({length:shCount},(_,k)=>view.getUint8(shOffset+i*shCount+k)*8/255-4):null,read:i=>{
  const at=vertexOffset+i*16,c=Math.floor(i/256),p=view.getUint32(at,true),r=view.getUint32(at+4,true),s=view.getUint32(at+8,true),color=view.getUint32(at+12,true);
  const a=(((r>>>20)&1023)/1023-.5)*Math.SQRT2,b=(((r>>>10)&1023)/1023-.5)*Math.SQRT2,d=((r&1023)/1023-.5)*Math.SQRT2,m=Math.sqrt(Math.max(0,1-a*a-b*b-d*d));
  const rotation=[[a,b,d,m],[m,b,d,a],[b,m,d,a],[b,d,m,a]][r>>>30],rgb=[color>>>24,(color>>>16)&255,(color>>>8)&255].map(v=>v/255);
  return {position:interpolate(c,0,vec(p)),scale:interpolate(c,6,vec(s)).map(Math.exp),rotation,color:(chunks.properties.length===18?interpolate(c,12,rgb):rgb).concat((color&255)/255)};
 }};
}
