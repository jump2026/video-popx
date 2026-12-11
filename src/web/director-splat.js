import * as T from './three.module.js';
import {createSplatSorter} from './director-splat-sort.js';
import {decodeSplats} from './director-splat-data.js';
const vertexShader=String.raw`
attribute vec3 center;
attribute vec3 covariance0;
attribute vec3 covariance1;
attribute vec4 splatColor;
uniform vec2 viewport;
#ifdef DIRECTOR_SH
attribute float shIndex;
uniform sampler2D shTexture;
uniform vec2 shTextureSize;
uniform vec3 localCamera;
uniform mat3 shDirectionMatrix;
vec3 shCoefficient(float term){float index=shIndex*16.0+term;return texture2D(shTexture,(vec2(mod(index,shTextureSize.x),floor(index/shTextureSize.x))+.5)/shTextureSize).rgb;}
vec3 viewColor(vec3 direction){
 float len=length(direction);vec3 v=len>0.0?direction/len:vec3(0,0,1);float x=v.x,y=v.y,z=v.z,xx=x*x,yy=y*y,zz=z*z;
 vec3 c=shCoefficient(0.0)-.4886025119029199*y*shCoefficient(1.0)+.4886025119029199*z*shCoefficient(2.0)-.4886025119029199*x*shCoefficient(3.0);
 #if DIRECTOR_SH >= 2
 c+=1.0925484305920792*x*y*shCoefficient(4.0)-1.0925484305920792*y*z*shCoefficient(5.0)+.31539156525252005*(2.0*zz-xx-yy)*shCoefficient(6.0)-1.0925484305920792*x*z*shCoefficient(7.0)+.5462742152960396*(xx-yy)*shCoefficient(8.0);
 #endif
 #if DIRECTOR_SH >= 3
 c+=-.5900435899266435*y*(3.0*xx-yy)*shCoefficient(9.0)+2.890611442640554*x*y*z*shCoefficient(10.0)-.4570457994644658*y*(4.0*zz-xx-yy)*shCoefficient(11.0)+.3731763325901154*z*(2.0*zz-3.0*xx-3.0*yy)*shCoefficient(12.0)-.4570457994644658*x*(4.0*zz-xx-yy)*shCoefficient(13.0)+1.445305721320277*z*(xx-yy)*shCoefficient(14.0)-.5900435899266435*x*(xx-3.0*yy)*shCoefficient(15.0);
 #endif
 c=clamp(c,0.0,1.0);return mix(pow((c+.055)/1.055,vec3(2.4)),c/12.92,lessThanEqual(c,vec3(.04045)));
}
#endif
varying vec2 gaussian;
varying vec4 color;
void main(){
 vec4 viewCenter=modelViewMatrix*vec4(center,1.0);
 if(viewCenter.z>=-0.01){gl_Position=vec4(2.0,2.0,2.0,1.0);return;}
 mat3 cov=mat3(covariance0.x,covariance0.y,covariance0.z,covariance0.y,covariance1.x,covariance1.y,covariance0.z,covariance1.y,covariance1.z);
 mat3 rotation=mat3(modelViewMatrix);cov=rotation*cov*transpose(rotation);
 float z=-viewCenter.z;
 vec3 jx=vec3(projectionMatrix[0][0]*viewport.x*.5/z,0.0,projectionMatrix[0][0]*viewport.x*.5*viewCenter.x/(z*z));
 vec3 jy=vec3(0.0,projectionMatrix[1][1]*viewport.y*.5/z,projectionMatrix[1][1]*viewport.y*.5*viewCenter.y/(z*z));
 float a=dot(jx,cov*jx)+.3,b=dot(jx,cov*jy),d=dot(jy,cov*jy)+.3;
 float mid=.5*(a+d),delta=length(vec2(.5*(a-d),b));
 vec2 axis=abs(b)>0.0001?normalize(vec2(b,mid+delta-a)):(a>=d?vec2(1,0):vec2(0,1));
 vec2 major=axis*min(2048.0,3.0*sqrt(max(.1,mid+delta))),minor=vec2(-axis.y,axis.x)*min(2048.0,3.0*sqrt(max(.1,mid-delta)));
 vec4 clip=projectionMatrix*viewCenter;
 clip.xy+=(position.x*major+position.y*minor)*2.0/viewport*clip.w;
 gl_Position=clip;gaussian=position.xy*3.0;color=splatColor;
#ifdef DIRECTOR_SH
color.rgb=viewColor(shDirectionMatrix*(center-localCamera));
#endif
}
`;
const fragmentShader=String.raw`
varying vec2 gaussian;varying vec4 color;
void main(){float power=dot(gaussian,gaussian);if(power>9.0)discard;float alpha=min(.99,color.a*exp(-.5*power));if(alpha<.0039)discard;gl_FragColor=vec4(color.rgb,alpha);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}
`;
// Three.js uploads attributes while projecting the scene, before per-object
// onBeforeRender. Prepare here so even the first draw uses the current ordering.
export function installSplatScene(scene){
 if(scene.userData.directorSplatPreparation)return scene;
 scene.userData.directorSplatPreparation=true;const previous=scene.onBeforeRender;
 scene.onBeforeRender=function(renderer,renderScene,camera,...args){previous.call(this,renderer,renderScene,camera,...args);scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);scene.traverseVisible(mesh=>{if(mesh.material?.visible!==false)mesh.userData.prepareSplat?.(renderer,scene,camera);});};return scene;
}
export function buildSplats(data){
 const geometry=new T.InstancedBufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));geometry.setIndex([0,1,2,0,2,3]);
 const covariance0=data.covariance0||new Float32Array(data.count*3),covariance1=data.covariance1||new Float32Array(data.count*3),rotation=new T.Matrix4(),cov=new T.Matrix3();
 for(let i=0;!data.covariance0&&i<data.count;i++){rotation.compose(new T.Vector3(),new T.Quaternion().fromArray(data.rotations,i*4),new T.Vector3().fromArray(data.scales,i*3));const r=new T.Matrix3().setFromMatrix4(rotation);cov.copy(r).multiply(r.clone().transpose());const e=cov.elements;covariance0.set([e[0],e[1],e[2]],i*3);covariance1.set([e[4],e[5],e[8]],i*3);}
 const linearColors=data.colors.slice(),color=new T.Color();for(let i=0;i<data.count;i++){color.fromArray(linearColors,i*4).convertSRGBToLinear();linearColors.set([color.r,color.g,color.b],i*4);}
 const source={center:data.positions,covariance0,covariance1,splatColor:linearColors};if(data.shDegree)source.shIndex=Float32Array.from({length:data.count},(_,i)=>i);for(const [name,array] of Object.entries(source))geometry.setAttribute(name,new T.InstancedBufferAttribute(array.slice(),name==='splatColor'?4:name==='shIndex'?1:3).setUsage(T.DynamicDrawUsage));
 geometry.instanceCount=data.count;geometry.boundingBox=new T.Box3(new T.Vector3(...data.min),new T.Vector3(...data.max));geometry.boundingSphere=geometry.boundingBox.getBoundingSphere(new T.Sphere());
 const material=new T.ShaderMaterial({vertexShader,fragmentShader,uniforms:{viewport:{value:new T.Vector2()}},transparent:true,depthWrite:false,side:T.DoubleSide});
 if(data.shDegree){
  const width=1024,height=Math.ceil(data.count*16/width),pixels=new Float32Array(width*height*4),n=(data.shDegree+1)**2-1;
  for(let i=0;i<data.count;i++)for(let c=0;c<3;c++){pixels[i*64+c]=data.shBase[i*3+c];for(let k=0;k<n;k++)pixels[i*64+(k+1)*4+c]=data.sh[i*n*3+c*n+k];}
  const texture=new T.DataTexture(pixels,width,height,T.RGBAFormat,T.FloatType);texture.needsUpdate=true;
  material.uniforms.shDirectionMatrix={value:new T.Matrix3().fromArray(data.shDirectionMatrix||[1,0,0,0,1,0,0,0,1])};material.defines={DIRECTOR_SH:data.shDegree};material.uniforms.shTexture={value:texture};material.uniforms.shTextureSize={value:new T.Vector2(width,height)};material.uniforms.localCamera={value:new T.Vector3()};material.addEventListener('dispose',()=>texture.dispose());
 }
 const mesh=new T.Mesh(geometry,material);if(data.spzExtensions?.safeOrbit){const orbit=data.spzExtensions.safeOrbit;mesh.userData.importWarnings=['文件建议轨道半径至少 '+orbit.radiusMin.toFixed(2)+' 米，俯仰范围 '+T.MathUtils.radToDeg(orbit.elevationMin).toFixed(1)+'° 至 '+T.MathUtils.radToDeg(orbit.elevationMax).toFixed(1)+'°（构图参考）'];}mesh.frustumCulled=false;mesh.userData.directorSplat=true;mesh.userData.directorOwnedGeometry=true;mesh.userData.directorOwnedMaterials=true;
 const matrix=new T.Matrix4(),last=new T.Matrix4().set(...Array(16).fill(0)),sorter=createSplatSorter(data.count);
 const inverseWorld=new T.Matrix4();
 // 每一帧按相机深度排序，全部高斯都画（不再隔几个画一个）
 mesh.userData.prepareSplat=mesh.onBeforeRender=(renderer,scene,camera)=>{
  renderer.getDrawingBufferSize(material.uniforms.viewport.value);if(data.shDegree)material.uniforms.localCamera.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverseWorld.copy(mesh.matrixWorld).invert());matrix.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld);if(matrix.equals(last))return;last.copy(matrix);

  const entries=Object.entries(source).map(([name,array])=>({array,attribute:geometry.attributes[name]}));
  const order=sorter.sort(data.positions,matrix.elements);let count=0;for(const index of order){for(const {array,attribute} of entries){const size=attribute.itemSize;for(let c=0;c<size;c++)attribute.array[count*size+c]=array[index*size+c];}count++;}geometry.instanceCount=count;for(const name of Object.keys(source))geometry.attributes[name].needsUpdate=true;
 };
 // 质量 = 球谐阶数上限（0 只用基色；1 / 2 再叠一阶 / 二阶；文件本身阶数更低时取文件的）。改的是着色器的宏，重编一次着色器就生效，不重新解码、不重新上传数据
 let shCap=3;
 mesh.userData.getShDegree=()=>Math.min(shCap,data.shDegree||0);
 mesh.userData.setShDegree=value=>{const next=Math.max(0,Math.min(3,Math.floor(Number(value))||0));if(next===shCap)return;shCap=next;const degree=Math.min(shCap,data.shDegree||0);material.defines=degree?{DIRECTOR_SH:degree}:{};material.needsUpdate=true;};
 mesh.userData.splatData=data;mesh.userData.splatSource=source;mesh.userData.invalidateSplat=()=>last.set(...Array(16).fill(0));mesh.userData.splatCenters=data.positions;
 // Pick the volume instead of the screen-facing quad's local positions.
 mesh.raycast=(raycaster,hits)=>{mesh.updateWorldMatrix(true,false);const inverse=mesh.matrixWorld.clone().invert(),ray=raycaster.ray.clone().applyMatrix4(inverse),point=ray.intersectBox(geometry.boundingBox,new T.Vector3());if(point){point.applyMatrix4(mesh.matrixWorld);const distance=point.distanceTo(raycaster.ray.origin);if(distance>=raycaster.near&&distance<=raycaster.far)hits.push({distance,point,object:mesh});}};
 return mesh;
}
export {decodeSplats};
