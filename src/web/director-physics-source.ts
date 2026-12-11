import {readFileSync} from 'node:fs'
export function patchDirectorPhysics(source:string):string {
 const replace=(before:string,after:string)=>{if(source.split(before).length!==2)throw Error('MMD physics changed: review PMX joint patch');source=source.replace(before,after)}
 replace('const constraint = new Ammo.btGeneric6DofSpringConstraint(bodyA.body, bodyB.body, formA2, formB2, true);','const constraint = createPmxConstraint(Ammo, bodyA.body, bodyB.body, formA2, formB2, params);')
 replace('    constraint.setLinearLowerLimit(lll);','    if(params.type===0||params.type===1){constraint.setLinearLowerLimit(lll);')
 replace('    constraint.setAngularUpperLimit(aul);','    constraint.setAngularUpperLimit(aul);}')
 replace('if (params.springPosition[i] !== 0)', 'if (params.type===0 && params.springPosition[i] !== 0)')
 replace('if (params.springRotation[i] !== 0)', 'if (params.type===0 && params.springRotation[i] !== 0)')
 replace('if (constraint.setParam !== void 0)', 'if (params.type===0 && constraint.setParam !== void 0)')
 return "import {createPmxConstraint} from '/director/director-pmx-constraints.js';\n"+source
}
export const DIRECTOR_PHYSICS_SOURCE=patchDirectorPhysics(readFileSync(new URL('../../node_modules/three-stdlib/animation/MMDPhysics.js',import.meta.url),'utf8')).replaceAll('from "three"','from "/director/three.module.js"')
