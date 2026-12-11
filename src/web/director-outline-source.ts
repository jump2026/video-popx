import {readFileSync} from 'node:fs'
let source=readFileSync(new URL('../../node_modules/three/examples/jsm/effects/OutlineEffect.js',import.meta.url),'utf8')
const replace=(before:string,after:string)=>{if(source.split(before).length!==2)throw Error('OutlineEffect changed: review '+before);source=source.replace(before,after)}
replace("from 'three'", "from './three.module.js'")
source="import {softBodyMaterial} from './director-soft-body.js';\nimport {qdefMaterial} from './director-qdef.js';\nimport {sdefMaterial} from './director-sdef.js';\n"+source
replace("'uniform float outlineThickness;',", "'uniform float outlineThickness;', 'attribute float directorEdgeRatio;',")
replace('const float ratio = 1.0;', 'float ratio = directorEdgeRatio;')
replace('updateOutlineMaterial( outlineMaterial, originalMaterial );', 'updateOutlineMaterial( outlineMaterial, originalMaterial );\n if(!originalMaterial.userData.directorPmxMaterial)outlineMaterial.visible=false;\n if(originalMaterial.userData.directorSdef&&!outlineMaterial.userData.directorSdef)sdefMaterial(outlineMaterial);\n if(originalMaterial.userData.directorQdef&&!outlineMaterial.userData.directorQdef)qdefMaterial(outlineMaterial);\n if(originalMaterial.userData.directorSoft){softBodyMaterial(outlineMaterial);outlineMaterial.userData.directorSoftEnabled=originalMaterial.userData.directorSoftEnabled;}' )
replace('this.setSize = function ( width, height ) {', 'this.dispose = function () { for(const key of Object.keys(cache)){cache[key].material.dispose();delete cache[key];} };\n this.setSize = function ( width, height ) {')
export const DIRECTOR_OUTLINE_SOURCE=source
