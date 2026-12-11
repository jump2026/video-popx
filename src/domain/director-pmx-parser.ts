import {PMX_SOFT_PARSE} from './director-pmx-soft.ts'
import {readFileSync} from 'node:fs'

// Both upload validation and the browser module use this source. Fail on dependency drift.
export function patchDirectorPmxParser(source:string):string {
 for(let type=4;type<=7;type++){
  const before='} else if ( p.type === '+type+' ) {  // additional uv'+(type-3)+'\n\n\t\t\t\t\t// TODO: implement'
  if(source.split(before).length!==2)throw Error('PMX parser changed: review additional UV patch')
  source=source.replace(before,'} else if ( p.type === '+type+' ) {\nvar m = {};\nm.index = dv.getIndex( pmx.metadata.vertexIndexSize, true );\nm.uv = dv.getFloat32Array( 4 );\np.elements.push( m );')
 }
 const marker='p.elementCount = dv.getUint32();\n\t\t\tp.elements = [];'
 const start=source.indexOf('Parser.prototype.parsePmx =')
 const morph=source.indexOf('var parseMorphs =',start)
 const index=source.indexOf(marker,morph)
 if(index<0)throw Error('PMX parser changed: review morph bounds patch')
 source=source.slice(0,index)+source.slice(index).replace(marker,marker+"\nif (p.type > 10) throw new Error('暂不支持此 PMX 表情类型：' + p.type);if(p.type>=9&&pmx.metadata.version!==2.1)throw new Error('翻转和冲量表情需要 PMX 2.1');")
 const material='} else if ( p.type === 8 ) {  // material morph'
 if(source.split(material).length!==2)throw Error('PMX parser changed: review impulse morph')
 source=source.replace(material,"} else if(p.type===9){p.elements.push({index:dv.getIndex(pmx.metadata.morphIndexSize),ratio:dv.getFloat32()});} else if(p.type===10){var m={index:dv.getIndex(pmx.metadata.rigidBodyIndexSize),local:dv.getUint8(),velocity:dv.getFloat32Array(3),torque:dv.getFloat32Array(3)};p.elements.push(m);"+material)
 const handedness="if ( model.metadata.format === 'pmx' && m.type !== 1 ) {"
 if(source.split(handedness).length!==2)throw Error('PMX parser changed: review bone morph coordinates')
 source=source.replace(handedness,handedness+"\nif(m.type === 2) for(var k=0;k<m.elements.length;k++){helper.leftToRightVector3(m.elements[k].position);helper.leftToRightQuaternion(m.elements[k].rotation);}if(m.type===10)for(var k=0;k<m.elements.length;k++){helper.leftToRightVector3(m.elements[k].velocity);m.elements[k].torque[0]*=-1;m.elements[k].torque[1]*=-1;}")
 const version='metadata.version = dv.getFloat32();\n\n\t\tif ( metadata.version !== 2.0'
 if(source.split(version).length!==2)throw Error('PMX parser changed: review version')
 source=source.replace(version,'metadata.version = dv.getFloat32();if(Math.abs(metadata.version-2.1)<0.000001)metadata.version=2.1;\n\n\t\tif ( metadata.version !== 2.0')
 const qdef='} else if ( p.type === 2 ) {  // BDEF4'
 if(source.split(qdef).length!==2)throw Error('PMX parser changed: review QDEF')
 source=source.replace(qdef,'} else if ( p.type === 2 || p.type === 4 ) {\n if(p.type===4&&metadata.version!==2.1)throw new Error("QDEF 需要 PMX 2.1");p.directorQdef = p.type === 4; p.type = 2;')
 const end='if ( leftToRight === true ) this.leftToRightModel( pmx );'
 source=source.replace(end,"if(pmx.metadata.version===2.1){"+PMX_SOFT_PARSE+"}\nif(dv.offset!==buffer.byteLength)throw new Error('PMX 数据末尾长度不匹配');\n"+end)
 return source
}
export const DIRECTOR_PMX_PARSER_SOURCE=patchDirectorPmxParser(readFileSync(new URL('../../node_modules/mmd-parser/build/mmdparser.module.js',import.meta.url),'utf8'))
// Only trusted installed package source is evaluated, never uploaded data.
const {Parser}=await import('data:text/javascript;base64,'+Buffer.from(DIRECTOR_PMX_PARSER_SOURCE).toString('base64'))
export function parseDirectorPmx(buffer:ArrayBuffer){return new Parser().parsePmx(buffer,true)}
