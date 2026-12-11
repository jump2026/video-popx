import { SMART_CUT_CONFIG } from '../domain/smart-cut-config.ts'
import {DIRECTOR_PHYSICS_SOURCE} from './director-physics-source.ts'
import {DIRECTOR_OUTLINE_SOURCE} from './director-outline-source.ts'
import {DIRECTOR_PMX_PARSER_SOURCE} from '../domain/director-pmx-parser.ts'
import { readFileSync, existsSync } from 'node:fs'
export function directorBinary(name: string): Buffer | undefined {
 if(/^smart-cut-(fade|fadeblack|fadewhite)\.webp$/.test(name))return readFileSync(new URL('../../assets/smart-cut/'+name.slice(10),import.meta.url))
 if(name==='depth-ort-wasm-simd-threaded.jsep.wasm'){
  return readFileSync(new URL('../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm',import.meta.url))
 }
 if(name==='ort-wasm-simd-threaded.jsep.wasm'){
  const file=new URL('../../node_modules/onnxruntime-web/dist/'+name,import.meta.url);return existsSync(file)?readFileSync(file):undefined
 }
 const allowed=['internal','nosimd_internal','module_internal'].flatMap(n=>['wasm/vision_wasm_'+n+'.wasm','wasm/vision_wasm_'+n+'.js'])
 const character=/^characters\/(male|female|muscular|slim|teen|child|broad|chibi)\.glb$/.test(name)
 const file=name==='ammo.wasm.wasm'?'../../assets/director/physics/ammo.wasm.wasm':character?'../../assets/director/'+name:['pose_landmarker_lite.task','face_landmarker.task','hand_landmarker.task'].includes(name)?'../../assets/director/'+name:allowed.includes(name)?'../../node_modules/@mediapipe/tasks-vision/'+name:undefined
 if(!file)return undefined
 const url=new URL(file,import.meta.url);return existsSync(url)?readFileSync(url):undefined
}
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const editor = read('./director-client.js')
export const DIRECTOR_ASSETS = new Map([
  ['smart-cut-config.js','export const config = '+JSON.stringify(SMART_CUT_CONFIG)],
  ...['smart-cut.css','smart-cut-ui.js','smart-cut-timeline.js','smart-cut-media.js','smart-cut-wave-worker.js','smart-cut-timeline-data.js','smart-cut-stems.js','smart-cut-overlay.js','smart-cut-shape.js'].map(name=>[name,read('./'+name)]),
  ...['video-depth-client.js','video-depth-worker.js','video-depth-core.js','image-depth-client.js','image-depth-worker.js','light-scene.js'].map(name=>[name,read('./'+name)]),
  ['depth-ort.mjs',read('../../node_modules/onnxruntime-web/dist/ort.all.min.mjs')],
  ['depth-ort-wasm-simd-threaded.jsep.mjs',read('../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs')],
  // 3D 卡的查看器 / 本地出图（canvas.ts 按需 import）。环境贴图用 three 自带的 RoomEnvironment，跟导演台同一份 three.module.js
  ['model3d-viewer.js',read('./model3d-viewer.js')],
  ['RoomEnvironment.js',read('../../node_modules/three/examples/jsm/environments/RoomEnvironment.js').replaceAll("from 'three'","from './three.module.js'")],
  ['audio-edit-core.js',read('./audio-edit-core.js')],
  ['audio-editor.js',read('./audio-editor.js')],
  ['audio-smart-worker.js',read('./audio-smart-worker.js')],
  ['transformers.js',read('../../node_modules/@huggingface/transformers/dist/transformers.min.js')],
  ['ort-wasm-simd-threaded.jsep.mjs',read('../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs')],
  ['audio-edit-worker.js',read('./audio-edit-worker.js')],
  ['mp3-encoder.js',read('../../node_modules/@mediabunny/mp3-encoder/dist/bundles/mediabunny-mp3-encoder.min.mjs').replace(/from\s*["']mediabunny["']/g,"from './mediabunny.js'")],
  ['media-separation.js',read('./media-separation.js')],
  ['media-separation-worker.js',read('./media-separation-worker.js')],
  ['mediabunny.js',read('../../node_modules/mediabunny/dist/bundles/mediabunny.min.mjs')],
  ['editor.js', editor],
  ['director-identity.js',read('./director-identity.js')],
  ['director-morph-weights.js',read('./director-morph-weights.js')],
  ...['director-props.js','director-clips.js','director-clip-editor.js','director-clip-time.js'].map(name=>[name,read('./'+name)]),
  ['director-splat-compositor.js',read('./director-splat-compositor.js')],
  ['director-splat.js',read('./director-splat.js')],
  ['director-splat-sort.js',read('./director-splat-sort.js')],
  ['director-splat-sh.js',read('./director-splat-sh.js')],
  ['director-import.js',read('./director-import.js')],
  ...['loaders/OBJLoader.js','loaders/MTLLoader.js','loaders/FBXLoader.js','loaders/STLLoader.js','loaders/ColladaLoader.js','loaders/TGALoader.js','curves/NURBSCurve.js','curves/NURBSUtils.js','libs/fflate.module.js','exporters/GLTFExporter.js'].map(name=>['addons/'+name,read('../../node_modules/three/examples/jsm/'+name).replaceAll("from 'three'","from '/director/three.module.js'")]),
  ['director-gaussian-ground.js',read('./director-gaussian-ground.js')],
  ['director-generation.js',read('./director-generation.js')],
  ['director-edit.js',read('./director-edit.js')],
  ['director-timeline.js',read('./director-timeline.js')],
  ['director-path.js',read('./director-path.js')],
  ['director-camera-moves.js',read('./director-camera-moves.js')],
  ['director-camera.js',read('./director-camera.js')],
  ['director-groups.js',read('./director-groups.js')],
  ['director-animation.js',read('./director-animation.js')],
  ['director-spz-extensions.js',read('./director-spz-extensions.js')],
  ['director-spz4.js',read('./director-spz4.js').replace("from 'fzstd'","from './fzstd.js'")],
  ['fzstd.js','/*'+read('../../node_modules/fzstd/LICENSE')+'*/\n'+read('../../node_modules/fzstd/esm/index.mjs')],
  ['director-splat-packed.js',read('./director-splat-packed.js')],
  ['director-splat-ply.js',read('./director-splat-ply.js')],
  ['director-splat-data.js',read('./director-splat-data.js')],
  ['director-panorama.js',read('./director-panorama.js')],
  ['director-tooltip.js',read('./director-tooltip.js')],
  ['director-axis.js',read('./director-axis.js')],
  ['OutlineEffect.js',DIRECTOR_OUTLINE_SOURCE],
  ['director-qdef.js',read('./director-qdef.js')],
  ['director-sdef.js',read('./director-sdef.js')],
  ['director-pmx-constraints.js',read('./director-pmx-constraints.js')],
  ['stdlib/animation/MMDPhysics.js',DIRECTOR_PHYSICS_SOURCE],
  ['director-soft-shape.js',read('./director-soft-shape.js')],
  ['director-soft-body.js',read('./director-soft-body.js')],
  ['director-physics.js',read('./director-physics.js')],
  ['ammo.js',read('../../assets/director/physics/ammo.mjs')],
  ...['loaders/MMDLoader.js','loaders/TGALoader.js','libs/mmdparser.js','animation/MMDAnimationHelper.js','animation/CCDIKSolver.js','_polyfill/CapsuleGeometry.js'].map(name=>['stdlib/'+name,read('../../node_modules/three-stdlib/'+name).replaceAll('from "three"','from "/director/three.module.js"').replace('params.skinning = geometry.bones.length > 0 ? true : false;', '').replace('params.morphTargets = geometry.morphTargets.length > 0 ? true : false;', '')]),
  ['director-retarget.js',read('./director-retarget.js')],
  ['director-orientation.js',read('./director-orientation.js')],
  ['director-pmx.js',read('./director-pmx.js')],
  ['director-pmx-material.js',read('./director-pmx-material.js')],
  ['mmdparser.js',DIRECTOR_PMX_PARSER_SOURCE],
  ['director-rtc.js',read('./director-rtc.js')],
  ['director-mocap-data.js',read('./director-mocap-data.js')],
  ['director-mocap.js',read('./director-mocap.js')],
  ['director-motion-capture.js',read('./director-motion-capture.js')],
  ['vision_bundle.js',read('../../node_modules/@mediapipe/tasks-vision/vision_bundle.mjs')],
  ['phone.html',read('./director-phone.html')],
  ['director-phone-client.js',read('./director-phone-client.js')],
  ['director-pose.js', read('./director-pose.js')],
  ['director-mannequin.js',read('./director-mannequin.js')],
  ['director-body-dimensions.js',read('./director-body-dimensions.js')],
  ['director-video.js',read('./director-video.js')],
  ['director-reference-poses.js',read('./director-reference-poses.js')],
  ['director-reference.js',read('./director-reference.js')],
  ['director-characters.js',read('./director-characters.js')],
  ['director-models.js', read('./director-models.js')],
  ['SkeletonUtils.js', read('../../node_modules/three/examples/jsm/utils/SkeletonUtils.js').replaceAll("from 'three'", "from './three.module.js'")],
  ['GLTFLoader.js', read('../../node_modules/three/examples/jsm/loaders/GLTFLoader.js').replaceAll("from 'three'", "from './three.module.js'").replace('../utils/BufferGeometryUtils.js', './BufferGeometryUtils.js')],
  ['BufferGeometryUtils.js', read('../../node_modules/three/examples/jsm/utils/BufferGeometryUtils.js').replaceAll("from 'three'", "from './three.module.js'")],
  ['editor.css', read('./director.css')],
  ['three.module.js', read('../../node_modules/three/build/three.module.js')],
  ['three.core.js', read('../../node_modules/three/build/three.core.js')],
  ...['OrbitControls', 'TransformControls'].map(n => [n + '.js', read('../../node_modules/three/examples/jsm/controls/' + n + '.js').replaceAll("from 'three'", "from './three.module.js'")]),
] as [string, string][])
