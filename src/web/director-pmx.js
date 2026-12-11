import {softBodyMaterial} from './director-soft-body.js';
import {installQdef,qdefMaterial} from './director-qdef.js';
import {resolveMorphWeights} from './director-morph-weights.js';
import * as T from './three.module.js';
import {Parser} from './mmdparser.js';
import {MMDLoader} from './stdlib/loaders/MMDLoader.js';
import {installPmxMaterial} from './director-pmx-material.js';
import {installSdef,sdefMaterial} from './director-sdef.js';
const white='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6G4sAAAAASUVORK5CYII=';
export async function loadPmx(buffer,textures,media){
 if(![2,Math.fround(2.1)].includes(new DataView(buffer).getFloat32(4,true)))throw Error('当前支持 PMX 2.0 / 2.1');
 const data=new Parser().parsePmx(buffer,true);
 if(!data.bones.length){data.bones=[{name:'root',position:[0,0,0],parentIndex:-1,transformationClass:0,flag:0}];data.metadata.boneCount=1;}
 const manager=new T.LoadingManager(),warnings=[];
 manager.setURLModifier(url=>{
  if(url.startsWith('data:image/png;base64,'))return url;
  const name=url.replaceAll(String.fromCharCode(92),'/').split('/').at(-1).toLowerCase();
  if(Object.hasOwn(textures||{},name))return media(textures[name]);
  warnings.push('缺少纹理：'+name);return white;
 });
 let pending=0,finish;const ready=new Promise(resolve=>finish=resolve),start=manager.itemStart.bind(manager),end=manager.itemEnd.bind(manager);
 manager.itemStart=url=>{pending++;start(url);};manager.itemEnd=url=>{end(url);if(--pending===0)finish();};
 let failed=false;manager.onError=()=>failed=true;
 const loader=new MMDLoader(manager),textureCache={};const mesh=loader.meshBuilder.build(data,'');
 mesh.material.forEach((m,i)=>{const source=data.materials[i];m.userData.directorPmxMaterial={specular:source.specular,shininess:source.shininess,envFlag:source.envFlag,edgeEnabled:!!(source.flag&16)};if(source.envTextureIndex!==-1&&[1,2,3].includes(source.envFlag)){if(source.envFlag===3&&!data.metadata.additionalUvNum)warnings.push('球面纹理缺少额外 UV');else m.directorSphereMap=loader.meshBuilder.materialBuilder._loadTexture(data.textures[source.envTextureIndex],textureCache);}});
 if(!pending)finish();await ready;
 if(failed){mesh.geometry.dispose();const textures=new Set();for(const m of mesh.material){for(const value of Object.values(m))if(value?.isTexture)textures.add(value);m.dispose();}for(const t of textures)t.dispose();throw Error('PMX 纹理加载失败，请检查上传文件');}
 mesh.geometry.userData.directorPmx={morphs:data.morphs,softBodies:data.softBodies||[]};mesh.userData.importWarnings=[...new Set(warnings)];
 for(let channel=1;channel<=data.metadata.additionalUvNum;channel++)mesh.geometry.setAttribute('directorUv'+channel,new T.Float32BufferAttribute(data.vertices.flatMap(v=>v.auvs[channel-1]),4));
 mesh.geometry.setAttribute('directorEdgeRatio',new T.Float32BufferAttribute(data.vertices.map(v=>v.edgeRatio),1));
 installSdef(mesh.geometry,data);if(mesh.geometry.userData.directorSdef)for(const material of mesh.material)sdefMaterial(material);
 installQdef(mesh.geometry,data);if(mesh.geometry.userData.directorQdef)for(const material of mesh.material)qdefMaterial(material);
 for(const material of mesh.material){installPmxMaterial(material);if(data.softBodies?.length)softBodyMaterial(material);}
 return mesh;
}
export function resetPmxMorphs(mesh){
 const cache=mesh.userData.directorMorphCache;if(!cache)return;
 for(const [index,value] of cache.bones){const bone=mesh.skeleton.bones[index];bone.position.fromArray(value.position);bone.quaternion.fromArray(value.quaternion);}cache.bones.clear();
}
export function applyPmxMorphs(mesh,weights={}){
 const data=mesh.geometry.userData.directorPmx;if(!data)return;
 const cache=mesh.userData.directorMorphCache||={bones:new Map(),materials:mesh.material.map(m=>({color:m.color.clone(),emissive:m.emissive.clone(),opacity:m.opacity,transparent:m.transparent,outline:structuredClone(m.userData.outlineParameters),specular:m.userData.directorMaterialState.specular.clone(),shininess:m.userData.directorMaterialState.shininess})),uvs:Object.fromEntries(Object.entries(mesh.geometry.attributes).filter(([name])=>name==='uv'||name.startsWith('directorUv')).map(([name,a])=>[name,a.array.slice()]))};
 mesh.material.forEach((m,i)=>{const base=cache.materials[i],state=m.userData.directorMaterialState;m.color.copy(base.color);m.emissive.copy(base.emissive);m.opacity=base.opacity;m.userData.outlineParameters=structuredClone(base.outline);state.specular.copy(base.specular);state.shininess=base.shininess;state.texture.set(1,1,1,1);state.sphere.set(1,1,1,1);state.toon.set(1,1,1,1);});
 mesh.morphTargetInfluences?.fill(0);
 mesh.userData.directorImpulses=[];
 for(const [name,base] of Object.entries(cache.uvs))mesh.geometry.attributes[name].array.set(base);
 const apply=(index,weight)=>{
  if(!weight)return;const morph=data.morphs[index];if(!morph)return;
  if(morph.type===1)mesh.morphTargetInfluences[index]=weight;
  if(morph.type===10)for(const e of morph.elements)mesh.userData.directorImpulses.push({...e,weight});
  if(morph.type===2)for(const e of morph.elements){const bone=mesh.skeleton.bones[e.index];if(!bone)continue;if(!cache.bones.has(e.index))cache.bones.set(e.index,{position:bone.position.toArray(),quaternion:bone.quaternion.toArray()});bone.position.addScaledVector(new T.Vector3(...e.position),weight);bone.quaternion.multiply(new T.Quaternion().slerp(new T.Quaternion(...e.rotation),weight));}
  if(morph.type>=3&&morph.type<=7){const uv=mesh.geometry.attributes[morph.type===3?'uv':'directorUv'+(morph.type-3)];if(uv)for(const e of morph.elements)for(let c=0;c<uv.itemSize;c++)uv.array[e.index*uv.itemSize+c]+=e.uv[c]*weight;}
  if(morph.type===8)for(const e of morph.elements)mesh.material.forEach((m,i)=>{
   if(e.index!==-1&&e.index!==i)return;
   const amount=(base,value)=>e.type===0?base*(1+(value-1)*weight):base+value*weight;
   const color=(target,values)=>target.setRGB(amount(target.r,values[0]),amount(target.g,values[1]),amount(target.b,values[2]));
   const vector=(target,values)=>target.fromArray(target.toArray().map((v,c)=>amount(v,values[c])));
   const state=m.userData.directorMaterialState,outline=m.userData.outlineParameters;
   color(m.color,e.diffuse);m.opacity=Math.max(0,Math.min(1,amount(m.opacity,e.diffuse[3])));color(m.emissive,e.ambient.map(v=>e.type===1&&m.map?v*.2:v));color(state.specular,e.specular);state.shininess=Math.max(0,amount(state.shininess,e.shininess));
   outline.color=outline.color.map((v,c)=>amount(v,e.edgeColor[c]));outline.alpha=Math.max(0,Math.min(1,amount(outline.alpha,e.edgeColor[3])));outline.thickness=Math.max(0,e.type===0?amount(outline.thickness,e.edgeSize):amount(outline.thickness,e.edgeSize/300));outline.visible=m.userData.directorPmxMaterial.edgeEnabled&&outline.thickness>0;
   vector(state.texture,e.textureColor);vector(state.sphere,e.sphereTextureColor);vector(state.toon,e.toonColor);

  });
 };
 const resolved=resolveMorphWeights(data.morphs,weights);data.morphs.forEach((m,i)=>{if(m.type!==0)apply(i,resolved[i]);});mesh.material.forEach((m,i)=>{const transparent=cache.materials[i].transparent||m.opacity<1||(!!m.map&&m.userData.directorMaterialState.texture.w<1);if(m.transparent!==transparent)m.needsUpdate=true;m.transparent=transparent;});for(const name of Object.keys(cache.uvs))mesh.geometry.attributes[name].needsUpdate=true;
}
