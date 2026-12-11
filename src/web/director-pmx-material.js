import * as T from './three.module.js';

// Material-local uniforms must be recreated after cloning; texture objects remain shared.
export function installPmxMaterial(material){
 const data=material.userData.directorPmxMaterial;if(!data)return;
 const state={specular:new T.Color().fromArray(data.specular),shininess:data.shininess,texture:new T.Vector4(1,1,1,1),sphere:new T.Vector4(1,1,1,1),toon:new T.Vector4(1,1,1,1)};
 material.userData.directorMaterialState=state;
 const previous=material.onBeforeCompile,priorKey=material.customProgramCacheKey();
 material.customProgramCacheKey=()=>priorKey+'-pmx-material-1-'+data.envFlag+'-'+!!material.directorSphereMap;
 material.onBeforeCompile=shader=>{
  previous.call(material,shader);
  const uniforms={directorSpecular:{value:state.specular},directorShininess:{get value(){return state.shininess;}},directorTexture:{value:state.texture},directorSphere:{value:state.sphere},directorToon:{value:state.toon},directorSphereMap:{value:material.directorSphereMap||null}};
  Object.assign(shader.uniforms,uniforms);
  shader.fragmentShader='uniform vec3 directorSpecular;\nuniform float directorShininess;\nuniform vec4 directorTexture;\nuniform vec4 directorSphere;\nuniform vec4 directorToon;\nuniform sampler2D directorSphereMap;\n'+shader.fragmentShader;
  shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\n#ifdef USE_MAP\ndiffuseColor *= directorTexture;\n#endif');
  shader.fragmentShader=shader.fragmentShader.replace('#include <gradientmap_pars_fragment>',T.ShaderChunk.gradientmap_pars_fragment.replace('vec3( texture2D( gradientMap, coord ).r )','texture2D( gradientMap, coord ).rgb'));
  const lighting=T.ShaderChunk.lights_toon_pars_fragment.replace('getGradientIrradiance( geometryNormal, directLight.direction ) * directLight.color','getGradientIrradiance( geometryNormal, directLight.direction ) * directorToon.rgb * directorToon.a * directLight.color').replace('reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );','reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );\nreflectedLight.directSpecular += max(dot(geometryNormal,directLight.direction),0.0)*directLight.color*BRDF_BlinnPhong(directLight.direction,geometryViewDir,geometryNormal,directorSpecular,max(directorShininess,0.0001));');
  shader.fragmentShader=shader.fragmentShader.replace('#include <lights_toon_pars_fragment>',lighting).replace('vec3 outgoingLight = reflectedLight.directDiffuse','vec3 outgoingLight = reflectedLight.directSpecular + reflectedLight.directDiffuse');
  if(material.directorSphereMap){
   const coord=data.envFlag===3?'directorExtraUv.xy':'normal.xy * vec2(0.5,-0.5) + 0.5';
   if(data.envFlag===3){shader.vertexShader='attribute vec4 directorUv1;\nvarying vec4 directorExtraUv;\n'+shader.vertexShader;shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\ndirectorExtraUv=directorUv1;');shader.fragmentShader='varying vec4 directorExtraUv;\n'+shader.fragmentShader;}
   shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>','vec4 directorSphereSample=texture2D(directorSphereMap,'+coord+')*directorSphere;\noutgoingLight '+(data.envFlag===2?'+=':'*=')+' directorSphereSample.rgb;\n#include <opaque_fragment>');
  }
 };
 return state;
}
