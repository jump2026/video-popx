import {Float32BufferAttribute} from './three.module.js';
const functionsGLSL = '\nattribute float directorSdef;\nattribute vec3 directorC;\nattribute vec3 directorR0;\nattribute vec3 directorR1;\nvec4 directorQuat(mat4 value){\n mat3 m=mat3(value);m[0]=normalize(m[0]);m[1]=normalize(m[1]);m[2]=normalize(m[2]);\n float trace=m[0][0]+m[1][1]+m[2][2];vec4 q;\n if(trace>0.0){float s=sqrt(trace+1.0)*2.0;q=vec4((m[1][2]-m[2][1])/s,(m[2][0]-m[0][2])/s,(m[0][1]-m[1][0])/s,0.25*s);}\n else if(m[0][0]>m[1][1]&&m[0][0]>m[2][2]){float s=sqrt(1.0+m[0][0]-m[1][1]-m[2][2])*2.0;q=vec4(.25*s,(m[1][0]+m[0][1])/s,(m[2][0]+m[0][2])/s,(m[1][2]-m[2][1])/s);}\n else if(m[1][1]>m[2][2]){float s=sqrt(1.0+m[1][1]-m[0][0]-m[2][2])*2.0;q=vec4((m[1][0]+m[0][1])/s,.25*s,(m[2][1]+m[1][2])/s,(m[2][0]-m[0][2])/s);}\n else{float s=sqrt(1.0+m[2][2]-m[0][0]-m[1][1])*2.0;q=vec4((m[2][0]+m[0][2])/s,(m[2][1]+m[1][2])/s,.25*s,(m[0][1]-m[1][0])/s);}\n return normalize(q);\n}\nvec4 directorBlend(mat4 a,mat4 b,float weight){vec4 x=directorQuat(a),y=directorQuat(b);float d=dot(x,y);if(d<0.0){y=-y;d=-d;}if(d>.9995)return normalize(mix(x,y,weight));float angle=acos(clamp(d,-1.0,1.0));return (sin((1.0-weight)*angle)*x+sin(weight*angle)*y)/sin(angle);}\nvec3 directorRotate(vec4 q,vec3 v){return v+2.0*cross(q.xyz,cross(q.xyz,v)+q.w*v);}\n';
export const quaternionGLSL=functionsGLSL.slice(functionsGLSL.indexOf('vec4 directorQuat'));
export function installSdef(geometry,data){
 if(!data.vertices.some(v=>v.skinC))return;
 geometry.setAttribute('directorSdef',new Float32BufferAttribute(data.vertices.map(v=>v.skinC?1:0),1));
 for(const [attribute,key] of [['directorC','skinC'],['directorR0','skinR0'],['directorR1','skinR1']])geometry.setAttribute(attribute,new Float32BufferAttribute(data.vertices.flatMap(v=>v[key]?[v[key][0],v[key][1],-v[key][2]]:[0,0,0]),3));
 geometry.userData.directorSdef=true;
}
export function sdefMaterial(material){
 material.userData.directorSdef=true;
 material.customProgramCacheKey=()=> 'director-sdef-1';
 material.onBeforeCompile=shader=>{
  shader.vertexShader=shader.vertexShader.replace('#include <skinning_pars_vertex>','#include <skinning_pars_vertex>\n#ifdef USE_SKINNING\n'+functionsGLSL+'\n#endif');
  shader.vertexShader=shader.vertexShader.replace('#include <skinnormal_vertex>','vec3 directorNormal=objectNormal;\n#ifdef USE_TANGENT\nvec3 directorTangent=objectTangent;\n#endif\n#include <skinnormal_vertex>\n#ifdef USE_SKINNING\nif(directorSdef>.5){objectNormal=mat3(bindMatrixInverse)*directorRotate(directorBlend(boneMatX,boneMatY,skinWeight.y),mat3(bindMatrix)*directorNormal);\n#ifdef USE_TANGENT\nobjectTangent=mat3(bindMatrixInverse)*directorRotate(directorBlend(boneMatX,boneMatY,skinWeight.y),mat3(bindMatrix)*directorTangent);\n#endif\n}\n#endif');
  shader.vertexShader=shader.vertexShader.replace('#include <skinning_vertex>','vec3 directorPosition=transformed;\n#include <skinning_vertex>\n#ifdef USE_SKINNING\nif(directorSdef>.5){vec3 center=(bindMatrix*vec4(directorC,1.0)).xyz;vec3 r0=(bindMatrix*vec4(directorR0,1.0)).xyz;vec3 r1=(bindMatrix*vec4(directorR1,1.0)).xyz;vec3 rw=skinWeight.x*r0+skinWeight.y*r1;vec3 offset=(bindMatrix*vec4(directorPosition,1.0)).xyz-center;vec3 position=directorRotate(directorBlend(boneMatX,boneMatY,skinWeight.y),offset)+(boneMatX*vec4(center+r0-rw,1.0)).xyz*skinWeight.x+(boneMatY*vec4(center+r1-rw,1.0)).xyz*skinWeight.y;transformed=(bindMatrixInverse*vec4(position,1.0)).xyz;}\n#endif');
 };
}
