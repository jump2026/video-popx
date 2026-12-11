import {Float32BufferAttribute} from './three.module.js';
import {quaternionGLSL} from './director-sdef.js';
export function installQdef(geometry,data){if(!data.vertices.some(v=>v.directorQdef))return;geometry.setAttribute('directorQdef',new Float32BufferAttribute(data.vertices.map(v=>v.directorQdef?1:0),1));geometry.userData.directorQdef=true;}
const helpers=String.raw`
attribute float directorQdef;
vec4 dqProduct(vec4 a,vec4 b){return vec4(a.w*b.xyz+b.w*a.xyz+cross(a.xyz,b.xyz),a.w*b.w-dot(a.xyz,b.xyz));}
void dqBlend(mat4 a,mat4 b,mat4 c,mat4 d,vec4 weights,out vec4 real,out vec4 dual){
 vec4 qa=directorQuat(a),qb=directorQuat(b),qc=directorQuat(c),qd=directorQuat(d),ref=qa;
 float w=weights.x;if(weights.y>w){w=weights.y;ref=qb;}if(weights.z>w){w=weights.z;ref=qc;}if(weights.w>w)ref=qd;
 qa*=dot(qa,ref)<0.0?-1.0:1.0;qb*=dot(qb,ref)<0.0?-1.0:1.0;qc*=dot(qc,ref)<0.0?-1.0:1.0;qd*=dot(qd,ref)<0.0?-1.0:1.0;
 real=qa*weights.x+qb*weights.y+qc*weights.z+qd*weights.w;
 dual=.5*(dqProduct(vec4(a[3].xyz,0),qa)*weights.x+dqProduct(vec4(b[3].xyz,0),qb)*weights.y+dqProduct(vec4(c[3].xyz,0),qc)*weights.z+dqProduct(vec4(d[3].xyz,0),qd)*weights.w);
 float len=max(length(real),.000001);real/=len;dual/=len;dual-=real*dot(real,dual);
}
`;
export function qdefMaterial(material){
 const previous=material.onBeforeCompile,key=material.customProgramCacheKey.bind(material),priorKey=key();material.userData.directorQdef=true;material.customProgramCacheKey=()=>priorKey+'-qdef-1';
 material.onBeforeCompile=shader=>{previous.call(material,shader);shader.vertexShader=shader.vertexShader.replace('#include <skinning_pars_vertex>','#include <skinning_pars_vertex>\n#ifdef USE_SKINNING\n'+(material.userData.directorSdef?'vec4 directorQuat(mat4 value);vec3 directorRotate(vec4 q,vec3 v);':quaternionGLSL)+helpers+'\n#endif');
 shader.vertexShader=shader.vertexShader.replace('#include <skinnormal_vertex>','vec3 dqNormal=objectNormal;\n#ifdef USE_TANGENT\nvec3 dqTangent=objectTangent;\n#endif\n#include <skinnormal_vertex>\n#ifdef USE_SKINNING\nif(directorQdef>.5){vec4 qr,qd;dqBlend(boneMatX,boneMatY,boneMatZ,boneMatW,skinWeight,qr,qd);objectNormal=mat3(bindMatrixInverse)*directorRotate(qr,mat3(bindMatrix)*dqNormal);\n#ifdef USE_TANGENT\nobjectTangent=mat3(bindMatrixInverse)*directorRotate(qr,mat3(bindMatrix)*dqTangent);\n#endif\n}\n#endif');
 shader.vertexShader=shader.vertexShader.replace('#include <skinning_vertex>','vec3 dqPosition=transformed;\n#include <skinning_vertex>\n#ifdef USE_SKINNING\nif(directorQdef>.5){vec4 qr,qd;dqBlend(boneMatX,boneMatY,boneMatZ,boneMatW,skinWeight,qr,qd);vec3 translation=2.0*dqProduct(qd,vec4(-qr.xyz,qr.w)).xyz;transformed=(bindMatrixInverse*vec4(directorRotate(qr,(bindMatrix*vec4(dqPosition,1)).xyz)+translation,1)).xyz;}\n#endif');};
}
