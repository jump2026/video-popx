import {softBodyMaterial} from './director-soft-body.js';
import {qdefMaterial} from './director-qdef.js';
import {createClipPlayer,cloneClips} from './director-clips.js';
import {decodeSplatFile} from './director-splat-data.js';
import {buildSplats} from './director-splat.js';
import { GLTFLoader } from './GLTFLoader.js';
import { clone } from './SkeletonUtils.js';
import { Box3, Vector3 } from './three.module.js';
import {loadPmx} from './director-pmx.js';
import {installPmxMaterial} from './director-pmx-material.js';
import {sdefMaterial} from './director-sdef.js';

// Cache source scenes; editor instances share geometry and textures until close.
export class DirectorModels {
  constructor(media) { this.media=media; this.entries=new Map(); this.closed=false; }
  async load(path,textures={}) { const key=path+JSON.stringify(textures);
    if(!this.entries.has(key)) {
      const controller=new AbortController();
      const entry={controller,scene:null,promise:null};
      entry.promise=(async()=>{
        const response=await fetch(path.startsWith('/director/characters/')?path:this.media(path),{signal:controller.signal});
        if(!response.ok)throw Error('模型读取失败：'+response.status);
        const buffer=await response.arrayBuffer();
        if(/\.(splat|ply|spz|ksplat)$/.test(path)){const data=await decodeSplatFile(buffer,path.split('.').at(-1));if(this.closed)throw Error('编辑器已关闭');return {directorSplatData:data};}
        if(path.endsWith('.pmx')){const scene=await loadPmx(buffer,textures,this.media);entry.scene=scene;if(this.closed){this.disposeScene(scene);throw Error('编辑器已关闭');}return scene;}
        // Block external resources even for legacy or manually written scene paths.
        const manager=new (await import('./three.module.js')).LoadingManager();
        manager.setURLModifier(url=>{if(!url.startsWith('blob:'))throw Error('GLB 含外部资源，请重新导出为内嵌模型');return url;});
        const result=await new GLTFLoader(manager).parseAsync(buffer,'');
        // 内嵌动作跟着场景走，实例化时每个实例各拿一份重映射过节点的副本
        result.scene.animations=result.animations;
        entry.scene=result.scene;
        if(this.closed){this.disposeScene(result.scene);throw Error('编辑器已关闭');}
        return result.scene;
      })().catch(error=>{this.entries.delete(key);throw error;});
      this.entries.set(key,entry);
    }
    const source=await this.entries.get(key).promise;if(this.closed)throw Error('编辑器已关闭');if(source.directorSplatData)return buildSplats(source.directorSplatData);
    return this.instantiate(source,path);
  }
  // 已经解析过的模型直接同步出一份实例（重建场景时不闪一帧空白）；没缓存返回 null，调用方走 load
  cached(path,textures={}) { const entry=this.entries.get(path+JSON.stringify(textures||{})); return entry?.scene&&!this.closed?this.instantiate(entry.scene,path):null; }
  instantiate(source,path) {
    const result=clone(source);
    if(source.animations?.length){result.animations=cloneClips(source,result);result.userData.directorClipPlayer=createClipPlayer(result,result.animations);}
    if(path.endsWith('.pmx'))result.traverse(node=>{
      if(!node.isSkinnedMesh)return;
      node.material=node.material.map(material=>{const copy=material.clone();copy.directorSphereMap=material.directorSphereMap;if(node.geometry.userData.directorSdef)sdefMaterial(copy);if(node.geometry.userData.directorQdef)qdefMaterial(copy);installPmxMaterial(copy);if(node.geometry.userData.directorPmx?.softBodies?.length)softBodyMaterial(copy);return copy;});node.userData.directorOwnedMaterials=true;
      if(node.geometry.userData.directorPmx?.softBodies?.length||node.geometry.userData.directorPmx?.morphs.some(m=>m.type>=3&&m.type<=7)){node.geometry=node.geometry.clone();node.userData.directorOwnedGeometry=true;}
    });
    return result;
  }
  disposeInstance(scene) {
    scene.traverse(node=>{node.userData.directorDisposed=true;node.userData.directorClipPlayer?.dispose();node.userData.directorPhysics?.dispose();node.skeleton?.dispose();if(node.userData.directorOwnedMaterials)for(const material of (Array.isArray(node.material)?node.material:[node.material]))material.dispose();if(node.userData.directorOwnedGeometry)node.geometry.dispose();});
  }
  disposeScene(scene) {
    const geometries=new Set(),materials=new Set(),textures=new Set();
    scene.traverse(node=>{node.skeleton?.dispose();if(node.geometry)geometries.add(node.geometry);for(const material of node.material?(Array.isArray(node.material)?node.material:[node.material]):[]){materials.add(material);for(const value of Object.values(material))if(value?.isTexture)textures.add(value);}});
    for(const item of geometries)item.dispose();for(const item of materials)item.dispose();for(const item of textures){item.dispose();item.source?.data?.close?.();}
  }
  dispose(){this.closed=true;for(const entry of this.entries.values()){entry.controller.abort();if(entry.scene)this.disposeScene(entry.scene);}this.entries.clear();}
}
// 「几何模型 → 上传文件」的模型道具：最长边缩到 size 米、XZ 居中、底面落到原点、不转。
// 只给带 assetFit 的道具用；老场景里「本地上传」出来的模型道具没有这个字段，照旧按文件原样摆。
export function fitAssetModel(model,size){
 model.updateMatrixWorld(true);let box=new Box3().setFromObject(model);if(box.isEmpty())return model;
 const dims=box.getSize(new Vector3()),longest=Math.max(dims.x,dims.y,dims.z);
 if(longest>1e-9&&Number.isFinite(size)&&size>0){model.scale.multiplyScalar(size/longest);model.updateMatrixWorld(true);box=new Box3().setFromObject(model);}
 const c=box.getCenter(new Vector3());model.position.x-=c.x;model.position.y-=box.min.y;model.position.z-=c.z;model.updateMatrixWorld(true);return model;
}
