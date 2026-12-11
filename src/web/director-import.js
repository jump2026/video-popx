import * as T from './three.module.js';
import {GLTFLoader} from './GLTFLoader.js';
import {TGALoader} from './addons/loaders/TGALoader.js';
import {GLTFExporter} from './addons/exporters/GLTFExporter.js';
// Normalize local multi-file assets into a self-contained GLB before upload.
export async function prepareDirectorModel(file,files,signal){
 const extension=file.name.split('.').at(-1).toLowerCase();if(!['gltf','obj','fbx','stl','dae'].includes(extension))return file;
 if(files.length>64||files.reduce((sum,f)=>sum+f.size,0)>20*1024*1024)throw Error('模型及依赖文件合计最多 20 MB、64 个文件');
 const cancelled=()=>{if(signal?.aborted)throw new DOMException('已取消导入','AbortError');};cancelled();
 const urls=new Map(),names=new Map();for(const f of files){const key=f.name.toLowerCase();if(names.has(key))throw Error('存在重名依赖，请先合并目录：'+f.name);names.set(key,f);}
 let pending=0,finish,error=null,model;const manager=new T.LoadingManager();manager.addHandler(/\.tga$/i,new TGALoader(manager));const ready=new Promise(resolve=>finish=resolve);
 const start=manager.itemStart.bind(manager),end=manager.itemEnd.bind(manager);manager.itemStart=url=>{pending++;start(url);};manager.itemEnd=url=>{pending--;end(url);if(!pending)finish();};manager.onError=url=>error=Error('依赖加载失败：'+url.split('/').at(-1));
 manager.setURLModifier(url=>{cancelled();if(url.startsWith('blob:')||/^data:(image\/|application\/octet-stream|application\/gltf-buffer)/i.test(url))return url;
  const key=decodeURIComponent(url.split(/[?#]/)[0]).replaceAll('\\','/').split('/').at(-1).toLowerCase(),f=names.get(key);if(!f)throw Error('缺少本地依赖：'+key+'，请与模型一起选择');if(!urls.has(key))urls.set(key,URL.createObjectURL(f));return urls.get(key);
 });
 try{
  const buffer=await file.arrayBuffer();cancelled();
  if(extension==='gltf'){const gltf=await new GLTFLoader(manager).parseAsync(new TextDecoder().decode(buffer),'');model=gltf.scene;model.animations=gltf.animations;}
  if(extension==='obj'){
   const {OBJLoader}=await import('./addons/loaders/OBJLoader.js'),loader=new OBJLoader(manager),text=new TextDecoder().decode(buffer);const mtl=/^mtllib\s+(.+)$/m.exec(text)?.[1]?.trim();
   if(mtl){const f=names.get(mtl.replaceAll('\\','/').split('/').at(-1).toLowerCase());if(!f)throw Error('缺少材质文件：'+mtl);const {MTLLoader}=await import('./addons/loaders/MTLLoader.js');const materials=new MTLLoader(manager).parse(await f.text(),'');materials.preload();loader.setMaterials(materials);}model=loader.parse(text);
  }
  if(extension==='fbx'){const {FBXLoader}=await import('./addons/loaders/FBXLoader.js');model=new FBXLoader(manager).parse(buffer,'');}
  if(extension==='dae'){const {ColladaLoader}=await import('./addons/loaders/ColladaLoader.js');model=new ColladaLoader(manager).parse(new TextDecoder().decode(buffer),'').scene;}
  if(extension==='stl'){const {STLLoader}=await import('./addons/loaders/STLLoader.js');const geometry=new STLLoader(manager).parse(buffer);model=new T.Mesh(geometry,new T.MeshStandardMaterial({color:0xb5b5b5,vertexColors:geometry.hasAttribute('color')}));}
  if(pending){let timeout,onAbort;try{await Promise.race([ready,new Promise((_,reject)=>{onAbort=()=>reject(new DOMException('已取消导入','AbortError'));signal?.addEventListener('abort',onAbort,{once:true});timeout=setTimeout(()=>reject(Error('模型依赖加载超时，请检查纹理')),20000);})]);}finally{clearTimeout(timeout);signal?.removeEventListener('abort',onAbort);}}cancelled();if(error)throw error;
  let count=0;model.traverse(n=>{count+=n.geometry?.attributes.position?.count||0;});if(!count||count>500000)throw Error('模型须包含几何体，最多 50 万顶点');
  const binary=await new GLTFExporter().parseAsync(model,{binary:true,onlyVisible:false,animations:model.animations||[]});cancelled();
  if(binary.byteLength>20*1024*1024)throw Error('内嵌纹理后的 GLB 超过 20 MB');return new File([binary],file.name.replace(/\.[^.]+$/,'.glb'),{type:'model/gltf-binary'});
 }finally{
  for(const url of urls.values())URL.revokeObjectURL(url);const resources=new Set();model?.traverse(n=>{if(n.geometry)resources.add(n.geometry);n.skeleton?.dispose();for(const material of n.material?(Array.isArray(n.material)?n.material:[n.material]):[]){resources.add(material);for(const value of Object.values(material))if(value?.isTexture)resources.add(value);}});for(const resource of resources)resource.dispose();
 }
}
