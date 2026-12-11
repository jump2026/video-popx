import {validateSoftPoseShape} from '../web/director-soft-shape.js'
function parsePmxSoft(dv:any,pmx:any){
 pmx.softBodies=[];const count=dv.getUint32();if(count>32)throw Error('PMX 软体数量过大');
 for(let i=0;i<count;i++){
  const p:any={name:dv.getTextBuffer(),englishName:dv.getTextBuffer(),type:dv.getUint8(),materialIndex:dv.getIndex(pmx.metadata.materialIndexSize),group:dv.getUint8(),mask:dv.getUint16(),flags:dv.getUint8(),bending:dv.getUint32(),clusters:dv.getUint32(),mass:dv.getFloat32(),margin:dv.getFloat32(),aero:dv.getUint32(),config:dv.getFloat32Array(12),cluster:dv.getFloat32Array(6),iterations:dv.getUint32Array(4),stiffness:dv.getFloat32Array(3),anchors:[],pins:[]};
  const anchors=dv.getUint32();if(anchors>20000)throw Error('PMX 软体锚点过多');for(let j=0;j<anchors;j++)p.anchors.push({body:dv.getIndex(pmx.metadata.rigidBodyIndexSize),vertex:dv.getIndex(pmx.metadata.vertexIndexSize,true),near:dv.getUint8()});
  const pins=dv.getUint32();if(pins>20000)throw Error('PMX 软体固定点过多');for(let j=0;j<pins;j++)p.pins.push(dv.getIndex(pmx.metadata.vertexIndexSize,true));pmx.softBodies.push(p);
 }
}
export const PMX_SOFT_PARSE='try{('+parsePmxSoft.toString()+')(dv,pmx);}catch(error){throw new Error("PMX 软体区块无效："+error.message);}'
export function validatePmxSoft(model:any){
 const occupied=new Set<number>();let count=0;
 for(const p of model.softBodies||[]){
  if(![0,1].includes(p.type))throw Error('PMX 软体类型无效');
  if(!Number.isInteger(p.aero)||p.aero<0||p.aero>4||p.config[7]<0||p.config[7]>1)throw Error('PMX 空气动力学或姿态匹配参数无效');
  if(p.anchors.some((a:any)=>a.near))throw Error('当前软体尚不支持近接锚点参数');
  if(p.materialIndex<0||p.materialIndex>=model.materials.length||p.group>15||p.flags>7||p.bending>16||p.clusters>128||p.mass<=0||p.mass>100000||p.margin<0||p.margin>100||p.iterations.some((n:number)=>n>128))throw Error('PMX 软体参数无效');
  if(p.config.some((n:number)=>!Number.isFinite(n)||Math.abs(n)>10000)||p.cluster.some((n:number)=>!Number.isFinite(n)||n<0||n>1)||p.stiffness.some((n:number)=>!Number.isFinite(n)||n<0||n>1)||![p.mass,p.margin].every(Number.isFinite))throw Error('PMX 软体系数无效');
  const start=model.materials.slice(0,p.materialIndex).reduce((n:number,m:any)=>n+m.faceCount,0),end=start+model.materials[p.materialIndex].faceCount;
  const vertices=new Set<number>();for(const face of model.faces.slice(start,end))for(const v of face.indices)vertices.add(v);
  if(p.config[7]>0)validateSoftPoseShape([...vertices].flatMap(v=>model.vertices[v].position));
  if(vertices.size<3||count+vertices.size>20000)throw Error('PMX 软体网格为空或过大');count+=vertices.size;
  for(const v of vertices){if(occupied.has(v))throw Error('PMX 软体材质不可共享顶点');occupied.add(v);}
  if(p.pins.some((v:number)=>!vertices.has(v))||new Set(p.pins).size!==p.pins.length||p.anchors.some((a:any)=>!vertices.has(a.vertex)||a.body<0||a.body>=model.rigidBodies.length||![0,1].includes(a.near)))throw Error('PMX 软体固定点或锚点索引无效');
 }
}
