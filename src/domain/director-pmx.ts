import {validatePmxSoft} from './director-pmx-soft.ts'
import {validatePmxConstraint} from '../web/director-pmx-constraints.js'
import {parseDirectorPmx} from './director-pmx-parser.ts'
import {resolveMorphWeights} from '../web/director-morph-weights.js'
export function validateDirectorPmx(data: Uint8Array): void {
 if(data.byteLength<17||data.byteLength>20*1024*1024||new TextDecoder().decode(data.subarray(0,4))!=='PMX ')throw Error('PMX 文件头或大小无效')
 const header=new DataView(data.buffer,data.byteOffset,data.byteLength)
 if(![2,Math.fround(2.1)].includes(header.getFloat32(4,true)))throw Error('当前支持 PMX 2.0 / 2.1')
 if(data[8]!==8||data[9]!>1||data[10]!>4||![...data.subarray(11,17)].every(n=>[1,2,4].includes(n)))throw Error('PMX 编码或索引规格无效')
 const parsed=parseDirectorPmx(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength) as ArrayBuffer)
 if(parsed.vertices.length>200000||parsed.faces.length>400000||parsed.bones.length>2000)throw Error('PMX 模型过大')
 for(const vertex of parsed.vertices)if(![...vertex.position,...vertex.normal,...vertex.uv].every(Number.isFinite))throw Error('PMX 顶点无效')
 for(const face of parsed.faces)if(!face.indices.every((n:number)=>Number.isInteger(n)&&n>=0&&n<parsed.vertices.length))throw Error('PMX 面索引无效')
 for(let i=0;i<parsed.bones.length;i++){const seen=new Set([i]);let parent=parsed.bones[i].parentIndex;while(parent!==-1){if(parent<0||parent>=parsed.bones.length||seen.has(parent))throw Error('PMX 骨骼层级无效');seen.add(parent);parent=parsed.bones[parent].parentIndex;}}
 if(parsed.rigidBodies.length>500||parsed.constraints.length>1000||parsed.morphs.length>256)throw Error('PMX 物理或表情数量过大')
 const finite=(value:any):boolean=>typeof value==='number'?Number.isFinite(value):Array.isArray(value)?value.every(finite):value&&typeof value==='object'?Object.values(value).every(finite):true
 if(!finite(parsed.vertices)||!finite(parsed.rigidBodies)||!finite(parsed.constraints)||!finite(parsed.morphs)||!finite(parsed.materials)||!finite(parsed.bones))throw Error('PMX 参数包含非法数值')
 for(const vertex of parsed.vertices)if(vertex.skinWeights.some((w:number)=>!Number.isFinite(w)||w<0||w>1)||Math.abs(vertex.skinWeights.reduce((sum:number,w:number)=>sum+w,0)-1)>.01)throw Error('PMX 蒙皮权重无效')
 for(const vertex of parsed.vertices)for(let i=0;i<vertex.skinIndices.length;i++)if((vertex.skinWeights[i]??0)>0&&(vertex.skinIndices[i]<0||vertex.skinIndices[i]>=Math.max(1,parsed.bones.length)))throw Error('PMX 蒙皮骨骼索引无效')
 for(const body of parsed.rigidBodies)if(body.boneIndex< -1||body.boneIndex>=parsed.bones.length||![0,1,2].includes(body.shapeType)||![0,1,2].includes(body.type)||body.groupIndex>15||body.width<=0||body.height<0||body.depth<0||body.weight<0)throw Error('PMX 刚体无效')
 for(const joint of parsed.constraints){validatePmxConstraint(joint,parsed.metadata.version);if(![joint.rigidBodyIndex1,joint.rigidBodyIndex2].every((index:number)=>index>=0&&index<parsed.rigidBodies.length))throw Error('PMX 物理约束无效')}
 for(const morph of parsed.morphs){if(morph.type===10&&morph.elements.some((e:any)=>![0,1].includes(e.local)))throw Error("PMX 冲量坐标空间无效");if(morph.type>=4&&morph.type<=7&&morph.type-3>parsed.metadata.additionalUvNum)throw Error('PMX 表情引用不存在的额外 UV');for(const element of morph.elements){if(morph.type===8&&![0,1].includes(element.type))throw Error('PMX 材质表情操作无效');const limit=(morph.type===0||morph.type===9)?parsed.morphs.length:morph.type===2?parsed.bones.length:morph.type===8?parsed.materials.length:morph.type===10?parsed.rigidBodies.length:parsed.vertices.length;if(!Number.isInteger(element.index)||element.index<(morph.type===8?-1:0)||element.index>=limit)throw Error('PMX 表情索引无效')}}
 validatePmxSoft(parsed);
 resolveMorphWeights(parsed.morphs,Object.fromEntries(parsed.morphs.map((m:any)=>[m.name,1])));
}
