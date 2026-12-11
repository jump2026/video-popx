/**
 * 3D 卡的查看器和本地出图（/director/model3d-viewer.js，画布按需 import）。
 *
 * 为什么单独一个模块、不写进 canvas.ts：那个文件整份是一个模板串，Three.js 这一大段放进去
 * 每个反引号、每个 ${ 都要避着写；音频编辑器（audio-editor.js）也是这么拆出去的。
 *
 * 三条规矩：
 *   1. **整页同一时刻最多一个 WebGL 上下文。** 画布上卡面一律是静态预览图，不是 WebGL ——
 *      一屏几十张卡各开一个，Chrome 一页大约 16 个上下文就开始丢最老的（2026-10-16 冻屏那次
 *      是每张卡各建一个 video，同一种病）。查看器开着时用它那一个，出图时临时建一个、用完就释放。
 *   2. **朝前的那一面对着镜头。** Tripo 出的模型前向是 +X（文档：export_orientation 默认 +x），
 *      所以默认按 +X 朝前、先绕竖轴转 −90°（导演台收上传角色也一律转这一刀，−90°）。不对就在查看器里点「转向」，转到对为止，记在卡上（data.front）。
 *   3. **加载一份、到处用。** 同一个地址只下一次（GLB 可能几十 MB），查看和出图共用这一份几何。
 *   4. **查看器里模型的原点就是世界原点**，不按包围盒挪：地面网格铺在脚底、原点那枚小坐标轴就是它进引擎时的轴心。
 *      10-27 之前按包围盒中心对中，原地动作看着像「从别处开始播」、带根运动的走出画面，轴心在哪也看不出来（10-27 有一次就是这样）。
 *      出图（renderModelViews）照旧按包围盒对中 —— 那几张是拿去当参考图的，要主体居中。
 */
import * as THREE from './three.module.js'
import { GLTFLoader } from './GLTFLoader.js'
import { OrbitControls } from './OrbitControls.js'
import { RoomEnvironment } from './RoomEnvironment.js'

const loaded = new Map()

/** 下载并解析一份模型。onProgress 收 0–1 */
function loadModel(url, format, onProgress) {
  const key = url
  if (loaded.has(key)) return loaded.get(key)
  const fmt = String(format || '').toLowerCase()
  const p = (async () => {
    if (fmt === 'fbx' || fmt === 'obj' || fmt === 'stl') {
      const mod = fmt === 'fbx' ? await import('/director/addons/loaders/FBXLoader.js')
        : fmt === 'obj' ? await import('/director/addons/loaders/OBJLoader.js')
          : await import('/director/addons/loaders/STLLoader.js')
      const Loader = mod.FBXLoader || mod.OBJLoader || mod.STLLoader
      const out = await new Loader().loadAsync(url, (e) => e.total && onProgress && onProgress(e.loaded / e.total))
      if (out && out.isBufferGeometry) {
        const mesh = new THREE.Mesh(out, new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.7 }))
        return { scene: mesh, animations: [] }
      }
      return { scene: out, animations: out.animations || [] }
    }
    if (fmt && fmt !== 'glb' && fmt !== 'gltf') throw new Error('这个格式（' + fmt.toUpperCase() + '）画布上看不了，只能下载')
    const gltf = await new GLTFLoader().loadAsync(url, (e) => e.total && onProgress && onProgress(e.loaded / e.total))
    return { scene: gltf.scene, animations: gltf.animations || [] }
  })()
  loaded.set(key, p)
  p.catch(() => loaded.delete(key))
  return p
}

/**
 * 包一层：朝向扶正。出图时包围盒中心挪到原点（主体居中）；查看器里 keepOrigin，模型原点留在世界原点（规矩 4）。
 * 返回包好的组、半径、尺寸、（查看器用的）包围盒
 */
function frame(src, front, keepOrigin) {
  const root = new THREE.Group()
  const model = src.clone ? cloneDeep(src) : src
  model.rotation.y = FRONT_YAW[front] ?? FRONT_YAW['+x']
  root.add(model)
  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(root)
  const center = box.getCenter(new THREE.Vector3())
  if (!keepOrigin) {
    model.position.sub(center)
    root.updateMatrixWorld(true)
  }
  const sphere = new THREE.Box3().setFromObject(root).getBoundingSphere(new THREE.Sphere())
  return { root, model, radius: Math.max(sphere.radius, 1e-3), size: box.getSize(new THREE.Vector3()), box: new THREE.Box3().setFromObject(root) }
}

// ---------------------------------------------------------------- 骨骼与根运动

/** 根骨骼：父节点不是骨骼的第一根（Tripo 绑出来是 Hips） */
function rootBoneOf(model) {
  let root = null
  model.traverse((o) => { if (!root && o.isBone && !(o.parent && o.parent.isBone)) root = o })
  return root
}

/**
 * 这段动作带不带根运动：根骨骼（或它下面那一两层，盆骨 / Hips）的位移轨首尾在水平面上差多远（世界坐标）。
 * 原地的动作（待命、开了原地的走路）首尾几乎重合；带根运动的走路 2.4 秒能走出一个多身高。
 * 门槛取模型高度的一成：待命的重心晃动远小于它，最慢的走路一个循环也远大于它。
 *
 * 为什么不只看最上面那根：Tripo 的骨骼命名不止一套。tripo 命名最上面就是 Hips；
 * 有一副（78 根）最上面是不动的 BoneRoot（两帧 STEP），位移全在它下面的 Hip 上 ——
 * 只看 BoneRoot，这段 1.4 米的根运动就被判成「原地」（10-27 预演上撞到的）。所以往下看两层，取走得最远的那根
 */
function rootMotionOf(clip, model, height) {
  const top = rootBoneOf(model)
  if (!top) return null
  const cands = [top]
  for (const c of top.children) if (c.isBone) { cands.push(c); for (const g of c.children) if (g.isBone) cands.push(g) }
  let best = null
  for (const bone of cands) {
    const track = clip.tracks.find((t) => t.name === bone.name + '.position')
    if (!track || track.times.length < 2 || !bone.parent) continue
    const v = track.values, n = track.times.length
    const pm = bone.parent.matrixWorld
    const a = new THREE.Vector3(v[0], v[1], v[2]).applyMatrix4(pm)
    const b = new THREE.Vector3(v[n * 3 - 3], v[n * 3 - 2], v[n * 3 - 1]).applyMatrix4(pm)
    const dx = b.x - a.x, dz = b.z - a.z
    const dist = Math.hypot(dx, dz)
    if (!best || dist > best.dist) best = { bone, dx, dz, dist, pm: pm.clone() }
  }
  return best && best.dist > height * 0.1 ? best : null
}

/**
 * 去掉根运动的那一版：根骨骼的水平位移减掉「首尾连线」那一截（按时间线性分摊），每一步的左右晃、上下起伏都留着 ——
 * 和引擎里把根运动烘掉是一回事。只改这一份副本，原片不动
 */
function inPlaceClip(clip, rm) {
  const c = clip.clone()
  const track = c.tracks.find((t) => t.name === rm.bone.name + '.position')
  const v = track.values, times = track.times, n = times.length
  const inv = rm.pm.clone().invert()
  const t0 = times[0], span = Math.max(1e-6, times[n - 1] - t0)
  const w = new THREE.Vector3()
  for (let i = 0; i < n; i++) {
    const f = (times[i] - t0) / span
    w.set(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]).applyMatrix4(rm.pm)
    w.x -= rm.dx * f
    w.z -= rm.dz * f
    w.applyMatrix4(inv)
    v[i * 3] = w.x; v[i * 3 + 1] = w.y; v[i * 3 + 2] = w.z
  }
  return c
}

/** 地面一格多大：取模型高度四分之一附近的整数档（1.8 米的人一格 0.5 米，1 米的一格 0.25 米） */
function gridStep(h) {
  const raw = Math.max(1e-4, h / 4)
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const k = raw / p
  return (k < 1.5 ? 1 : k < 3.5 ? 2.5 : k < 7.5 ? 5 : 10) * p
}
const fmtLen = (m) => (m >= 0.995 ? (Math.round(m * 100) / 100) + ' m' : m >= 0.01 ? Math.round(m * 1000) / 10 + ' cm' : Math.round(m * 10000) / 10 + ' mm')

/** 哪个轴朝前 → 绕竖轴转多少能让它面朝镜头（+Z）。默认 +x：Tripo 出的和导演台收上传角色都按这个算 */
const FRONT_YAW = { '+x': -Math.PI / 2, '+z': 0, '-x': Math.PI / 2, '-z': Math.PI }
const FRONT_NEXT = { '+x': '-z', '-z': '-x', '-x': '+z', '+z': '+x' }

/** 带骨骼的要用 SkeletonUtils 克隆，不然克隆体和原件共用一副骨架、动起来串台 */
let skeletonClone = null
function cloneDeep(obj) {
  let skinned = false
  obj.traverse((o) => { if (o.isSkinnedMesh) skinned = true })
  if (!skinned || !skeletonClone) return obj.clone(true)
  return skeletonClone(obj)
}
async function ensureSkeletonUtils() {
  if (skeletonClone) return
  const m = await import('./SkeletonUtils.js')
  skeletonClone = m.clone
}

function studio(renderer, light) {
  const scene = new THREE.Scene()
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  pmrem.dispose()
  // 环境光只照得亮 PBR 材质；FBX / OBJ 常带的老式材质要真灯
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, light ? 1.1 : 0.9))
  const key = new THREE.DirectionalLight(0xffffff, 1.4)
  key.position.set(3, 5, 4)
  scene.add(key)
  return scene
}

function makeRenderer(canvas, alpha) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: Boolean(alpha), preserveDrawingBuffer: true })
  r.outputColorSpace = THREE.SRGBColorSpace
  r.toneMapping = THREE.ACESFilmicToneMapping
  r.toneMappingExposure = 1
  r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  return r
}

/** 机位：yaw 0 = 正面，90 = 模型的左侧（它面朝 +Z、左手在 +X），pitch 是仰角 */
function place(camera, radius, yaw, pitch, fov) {
  const d = radius / Math.sin(THREE.MathUtils.degToRad(fov) / 2) * 1.08
  const y = THREE.MathUtils.degToRad(yaw), p = THREE.MathUtils.degToRad(pitch)
  camera.position.set(Math.sin(y) * Math.cos(p) * d, Math.sin(p) * d, Math.cos(y) * Math.cos(p) * d)
  camera.near = d / 100
  camera.far = d * 20
  camera.lookAt(0, 0, 0)
  camera.updateProjectionMatrix()
}

/** 三种看法：原贴图 / 白模 / 白模加线框。原材质记在 userData 上，来回切不丢 */
function setLook(root, look) {
  root.traverse((o) => {
    if (!o.isMesh) return
    if (!o.userData.m3orig) o.userData.m3orig = o.material
    if (look === 'tex') { o.material = o.userData.m3orig; return }
    if (!o.userData.m3clay) {
      o.userData.m3clay = new THREE.MeshStandardMaterial({ color: 0xd9d9d9, roughness: 0.78, metalness: 0 })
      o.userData.m3wire = new THREE.MeshStandardMaterial({ color: 0xd9d9d9, roughness: 0.78, metalness: 0, wireframe: true })
    }
    o.material = look === 'wire' ? o.userData.m3wire : o.userData.m3clay
  })
}

const toBlob = (canvas) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('截不出图'))), 'image/png'))

// ---------------------------------------------------------------- 本地出图

/**
 * 按几个机位各渲一张 PNG（「出图」那几条：三视图 / 四视图 / 环绕）。**不花钱**，全在浏览器里。
 * 背景是浅灰实色、不透明：这几张是拿去当参考图的，图像模型对透明底的处理各家不一样，实色最稳。
 * 默认方图（出图那几档）；卡面预览传 width / height 按卡的比例渲，放进卡里正好铺满、两侧不露边。
 */
export async function renderModelViews(opts) {
  await ensureSkeletonUtils()
  const w = opts.width || opts.size || 1024
  const h = opts.height || opts.size || 1024
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const renderer = makeRenderer(canvas, false)
  renderer.setPixelRatio(1)
  renderer.setSize(w, h, false)
  try {
    const src = await loadModel(opts.url, opts.format)
    const scene = studio(renderer, true)
    scene.background = new THREE.Color(opts.background || 0xececec)
    const f = frame(src.scene, opts.front)
    scene.add(f.root)
    /*
     * pose：动作卡的卡面摆一个动作中间的姿势（不然动作卡和绑骨卡长得一模一样，10-27 用户说「每张卡看着都一样」）。
     * 挑第一段带位移的（走 / 跑），没有就第一段；取三成处 —— 走路正好迈开腿。根运动先去掉，人留在画面中间
     */
    if (opts.pose && src.animations.length) {
      const clips = src.animations
      const pick = clips.find((c) => /walk|run|march/i.test(c.name)) || clips[0]
      const rm = rootMotionOf(pick, f.model, f.size.y)
      const clip = rm ? inPlaceClip(pick, rm) : pick
      const mixer = new THREE.AnimationMixer(f.model)
      mixer.clipAction(clip).play()
      mixer.setTime(clip.duration * 0.3)
      f.root.updateMatrixWorld(true)
      // 按摆好的姿势重新取景：绑定姿势是 T 字、手臂张开，按它取景放下手臂的人就缩在中间一小条
      const pb = new THREE.Box3().setFromObject(f.root, true)
      f.model.position.sub(pb.getCenter(new THREE.Vector3()))
      f.root.updateMatrixWorld(true)
      f.radius = Math.max(pb.getBoundingSphere(new THREE.Sphere()).radius, 1e-3)
    }
    const fov = 24
    const camera = new THREE.PerspectiveCamera(fov, w / h, 0.01, 1000)
    const out = []
    for (const v of opts.views) {
      place(camera, f.radius, v.yaw, v.pitch || 0, fov)
      renderer.render(scene, camera)
      out.push({ label: v.label, blob: await toBlob(canvas) })
    }
    return out
  } finally {
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

// ---------------------------------------------------------------- 查看器

const CSS = [
  '#m3v{position:fixed;inset:0;z-index:900;display:flex;flex-direction:column;background:#0f0f10;color:var(--text,#f7f7f7);',
  'font-size:13px;user-select:none}',
  '#m3v.m3v-light{background:#e9e9e9;color:#1a1a1a}',
  '#m3v .m3v-top{flex:none;display:flex;align-items:center;gap:12px;height:56px;padding:0 16px 0 20px}',
  '#m3v .m3v-name{font-size:14px;max-width:40vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '#m3v .m3v-meta{color:#919191;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '#m3v .m3v-sp{flex:1}',
  '#m3v .m3v-x{width:32px;height:32px;border:0;border-radius:8px;background:transparent;color:inherit;font-size:20px;cursor:pointer}',
  '#m3v .m3v-x:hover{background:rgba(255,255,255,.1)}',
  '#m3v .m3v-stage{position:relative;flex:1;min-height:0}',
  '#m3v .m3v-cv{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}',
  '#m3v .m3v-cv:active{cursor:grabbing}',
  '#m3v .m3v-msg{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:#919191;text-align:center;max-width:70vw;line-height:1.6}',
  '#m3v .m3v-bar{position:absolute;left:50%;bottom:24px;transform:translateX(-50%);display:flex;align-items:center;gap:4px;height:46px;',
  'box-sizing:border-box;padding:4px;border-radius:14px;background:var(--float,#262626);border:1px solid var(--line,#363636);',
  'box-shadow:0 4px 10px rgba(0,0,0,.25),0 2px 4px rgba(0,0,0,.3);max-width:calc(100vw - 16px);overflow-x:auto;scrollbar-width:none;color:#f7f7f7}',
  '#m3v .m3v-bar button,#m3v .m3v-bar select{flex:none;height:36px;padding:0 10px;border:0;border-radius:8px;background:transparent;',
  'color:#fff;font:inherit;cursor:pointer;white-space:nowrap;transition:background .15s cubic-bezier(.4,0,.2,1)}',
  '#m3v .m3v-bar button:hover:not([disabled]),#m3v .m3v-bar select:hover{background:rgba(255,255,255,.1)}',
  '#m3v .m3v-bar button.on{background:rgba(255,255,255,.14)}',
  '#m3v .m3v-bar button[disabled]{opacity:.3;cursor:not-allowed}',
  '#m3v .m3v-bar .m3v-sep{flex:none;width:1px;height:24px;background:var(--line,#363636);margin:0 4px}',
  '#m3v .m3v-bar select{appearance:none;padding-right:22px;background:transparent url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2710%27 height=%276%27%3E%3Cpath d=%27M1 1l4 4 4-4%27 fill=%27none%27 stroke=%27%23aaa%27/%3E%3C/svg%3E") no-repeat right 8px center}',
  '#m3v .m3v-bar select option{background:#262626;color:#f7f7f7}',
  /* 时间条：拖着看任意一帧（拖的时候自动暂停）。数字等宽，跑起来不抖 */
  '#m3v .m3v-bar .m3v-scrub{flex:none;width:140px;height:36px;margin:0 2px;accent-color:#f7f7f7;cursor:pointer}',
  '#m3v .m3v-bar .m3v-tm{flex:none;min-width:86px;color:#a3a3a3;font-variant-numeric:tabular-nums;font-size:12px;text-align:right;padding-right:4px}',
  '#m3v .m3v-hint{position:absolute;right:20px;bottom:34px;color:#7a7a7a;font-size:12px;pointer-events:none;text-align:right;line-height:1.6}',
  /* 骨骼模式下悬停关节露名字 */
  '#m3v .m3v-tip{position:absolute;pointer-events:none;padding:3px 8px;border-radius:6px;background:rgba(0,0,0,.78);color:#fff;font-size:12px;',
  'font-family:ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;transform:translate(10px,-50%)}',
  '@media (max-width:720px){#m3v .m3v-hint{display:none}#m3v .m3v-bar{bottom:12px}#m3v .m3v-bar .m3v-scrub{width:96px}}',
].join('')

let open = null

/**
 * 打开全屏查看器。opts：
 *   url / format / front / name / meta（标题条右边那一行字）
 *   clipLabels       动作名 → 中文（idle → 待命），下拉里印「待命 idle · 15.4 s」
 *   onUseView(blob)  「用这个角度」：这个角度的一张图从此就是这张卡喂给下游的那张
 *   onSnap(blob)     「截一张」：当前角度存成一张素材卡
 *   downloadUrl      「下载」
 * 返回 close()。再开一个会先关掉上一个（规矩 1）。
 */
export async function openModelViewer(opts) {
  if (open) open()
  if (!document.getElementById('m3v-css')) {
    const st = document.createElement('style')
    st.id = 'm3v-css'
    document.head.appendChild(st)
  }
  document.getElementById('m3v-css').textContent = CSS
  const el = document.createElement('div')
  el.id = 'm3v'
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-label', '查看 3D 模型')
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  el.innerHTML =
    '<div class="m3v-top"><span class="m3v-name">' + esc(opts.name || '3D') + '</span>' +
    '<span class="m3v-meta">' + esc(opts.meta || '') + '</span><span class="m3v-sp"></span>' +
    (("<button class=\"m3v-x\" title=\"" + (window.popH?window.popH("workflow:closeEsc"):"关闭（Esc）") + "\" aria-label=\"") + (window.popH?window.popH("workbench:close"):"关闭") + "\">×</button></div>") +
    '<div class="m3v-stage"><canvas class="m3v-cv"></canvas><div class="m3v-msg">正在加载模型…</div><div class="m3v-tip" hidden></div>' +
    '<div class="m3v-bar" hidden>' +
      ("<button data-look=\"tex\" class=\"on\" title=\"原贴图\">" + (window.popH?window.popH("nodes:texture"):"贴图") + "</button>") +
      '<button data-look="clay" title="去掉贴图看形状">白模</button>' +
      '<button data-look="wire" title="看拓扑">线框</button>' +
      '<button data-k="bones" title="看骨骼：模型半透明，骨骼和关节点画在最上面；鼠标停在关节上看它叫什么" hidden>骨骼</button>' +
      '<span class="m3v-sep" data-anim-sep hidden></span>' +
      ("<select data-anim title=\"" + (window.popH?window.popH("nodes:animation"):"动作") + "\" hidden></select>") +
      '<button data-k="play" title="播放 / 暂停（空格）" hidden>暂停</button>' +
      '<input class="m3v-scrub" data-k="scrub" type="range" min="0" max="1000" value="0" title="拖着看任意一帧" hidden>' +
      '<span class="m3v-tm" hidden></span>' +
      ("<button data-k=\"inplace\" class=\"on\" title=\"\" hidden>" + (window.popH?window.popH("nodes:inPlace"):"原地") + "</button>") +
      '<span class="m3v-sep"></span>' +
      ("<button data-k=\"bg\" title=\"换背景\">" + (window.popH?window.popH("nodes:background"):"背景") + "</button>") +
      ("<button data-k=\"reset\" title=\"回到正面\">" + (window.popH?window.popH("workflow:front"):"正面") + "</button>") +
      (opts.onFront ? '<button data-k="turn" title="正面不对就点它：模型绕竖轴转 90°，记在这张卡上，出图也按它算">转向</button>' : '') +
      (opts.onUseView || opts.onSnap ? '<span class="m3v-sep"></span>' : '') +
      (opts.onUseView ? '<button data-k="use" title="这个角度的一张图，从此就是这张卡连给下游图片 / 视频卡的那张参考图">用这个角度</button>' : '') +
      (opts.onSnap ? '<button data-k="snap" title="把当前角度存成一张素材卡，放在这张卡右边。不花点数">截一张</button>' : '') +
      (opts.downloadUrl ? ("<span class=\"m3v-sep\"></span><button data-k=\"dl\" title=\"下载模型文件\">" + (window.popH?window.popH("workbench:download"):"下载") + "</button>") : '') +
    '</div><div class="m3v-hint"></div></div>'
  document.body.appendChild(el)

  const canvas = el.querySelector('.m3v-cv')
  const msg = el.querySelector('.m3v-msg')
  const bar = el.querySelector('.m3v-bar')
  const tip = el.querySelector('.m3v-tip')
  const hint = el.querySelector('.m3v-hint')
  const scrub = bar.querySelector('[data-k="scrub"]')
  const tm = bar.querySelector('.m3v-tm')
  const ipBtn = bar.querySelector('[data-k="inplace"]')
  const playBtn = bar.querySelector('[data-k="play"]')
  const renderer = makeRenderer(canvas, false)
  let scene = studio(renderer, false)
  const dark = new THREE.Color(0x161617), light = new THREE.Color(0xe9e9e9)
  scene.background = dark
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000)
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  let mixer = null, playing = true, f = null, raf = 0, closed = false, front = opts.front || '+x'
  let clips = [], cur = -1, action = null, inPlace = true, bone = null, look = 'tex'
  let ground = null, axes = null, bones = null
  const clock = new THREE.Clock()

  const resize = () => {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(resize)
  ro.observe(canvas)
  const fmtT = (t) => t.toFixed(2)
  const showTime = () => {
    if (!action) return
    const d = action.getClip().duration || 1
    const t = ((action.time % d) + d) % d
    if (document.activeElement !== scrub) scrub.value = String(Math.round((t / d) * 1000))
    tm.textContent = fmtT(t) + ' / ' + fmtT(d) + ' s'
  }
  const tick = () => {
    if (closed) return
    raf = requestAnimationFrame(tick)
    const dt = clock.getDelta()
    if (mixer && playing) mixer.update(dt)
    if (bones) bones.update()
    if (action) showTime()
    controls.update()
    renderer.render(scene, camera)
  }
  /** 回正面：看包围盒中心（不是原点 —— 原点多半在脚底） */
  const reset = () => {
    if (!f) return
    const c = f.box.getCenter(new THREE.Vector3())
    place(camera, f.radius, 0, 8, camera.fov)
    camera.position.add(c)
    controls.target.copy(c)
    controls.update()
  }

  const close = () => {
    if (closed) return
    closed = true
    cancelAnimationFrame(raf)
    ro.disconnect()
    controls.dispose()
    document.removeEventListener('keydown', onKey, true)
    renderer.dispose()
    renderer.forceContextLoss()
    el.remove()
    if (open === close) open = null
  }
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close() }
    else if (e.key === ' ' && action && document.activeElement?.tagName !== 'SELECT') { e.preventDefault(); e.stopPropagation(); togglePlay() }
  }
  document.addEventListener('keydown', onKey, true)
  el.querySelector('.m3v-x').addEventListener('click', close)
  open = close

  /** 当前角度另渲一张方图（1024），不受查看器窗口比例影响；地面网格、坐标轴、骨骼不进图 */
  const shot = async () => {
    const size = 1024
    const c = document.createElement('canvas')
    c.width = size
    c.height = size
    const r = makeRenderer(c, false)
    r.setPixelRatio(1)
    r.setSize(size, size, false)
    try {
      const s2 = studio(r, true)
      s2.background = new THREE.Color(0xececec)
      const cam = camera.clone()
      cam.aspect = 1
      cam.updateProjectionMatrix()
      if (bones) setLook(f.root, look)
      s2.add(f.root)
      r.render(s2, cam)
      return await toBlob(c)
    } finally {
      if (bones) f.root.traverse((o) => { if (o.isMesh) o.material = xray })
      scene.add(f.root)
      r.dispose()
      r.forceContextLoss()
    }
  }

  // ---- 地面、轴心
  const addGround = () => {
    if (ground) scene.remove(ground)
    if (axes) scene.remove(axes)
    const h = Math.max(f.size.y, 1e-3)
    const step = gridStep(h)
    const half = Math.ceil((f.radius * 3) / step) * step
    const isLight = scene.background === light
    ground = new THREE.GridHelper(half * 2, Math.round((half * 2) / step), isLight ? 0x9a9a9a : 0x4a4a4a, isLight ? 0xc4c4c4 : 0x2c2c2c)
    ground.position.y = f.box.min.y
    ground.material.transparent = true
    ground.material.opacity = 0.9
    scene.add(ground)
    // 轴心（模型原点 = 进引擎时的那个点）：红 X、绿 Y、蓝 Z，画在最上面，挡不住也看得见
    axes = new THREE.AxesHelper(h * 0.12)
    axes.material.depthTest = false
    axes.renderOrder = 998
    scene.add(axes)
    const above = f.box.min.y < -h * 0.02 ? '，轴心在模型中间（不在脚底）' : ''
    hint.innerHTML = '地面一格 ' + fmtLen(step) + ' · 高 ' + fmtLen(h) + esc(above) + '<br>拖动旋转 · 右键平移 · 滚轮缩放'
  }

  // ---- 骨骼：半透明的身体 + 骨骼连线 + 关节点（悬停露名字）
  const boneList = () => {
    const out = new Set()
    f.model.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) for (const b of o.skeleton.bones) out.add(b) })
    return [...out]
  }
  const xray = new THREE.MeshStandardMaterial({ color: 0xd9d9d9, roughness: 0.8, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false })
  const showBones = (on) => {
    if (bones) { scene.remove(bones.group); bones = null }
    if (!on) { setLook(f.root, look); return }
    f.root.traverse((o) => { if (o.isMesh) { if (!o.userData.m3orig) o.userData.m3orig = o.material; o.material = xray } })
    const list = boneList()
    const group = new THREE.Group()
    const helper = new THREE.SkeletonHelper(f.model)
    helper.material.depthTest = false
    helper.material.transparent = true
    helper.renderOrder = 999
    group.add(helper)
    const geo = new THREE.BufferGeometry()
    const pos = new Float32Array(list.length * 3)
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffb020, size: 7, sizeAttenuation: false, depthTest: false, transparent: true }))
    pts.renderOrder = 1000
    pts.frustumCulled = false
    group.add(pts)
    scene.add(group)
    const v = new THREE.Vector3()
    bones = {
      group, list, pts,
      update() {
        for (let i = 0; i < list.length; i++) { list[i].getWorldPosition(v); pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z }
        geo.attributes.position.needsUpdate = true
        geo.computeBoundingSphere()
      },
    }
    bones.update()
  }
  const ray = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  canvas.addEventListener('pointermove', (e) => {
    if (!bones || e.buttons) { tip.hidden = true; return }
    const r = canvas.getBoundingClientRect()
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(ndc, camera)
    // 屏幕上 8 像素以内算碰到：按相机到目标的距离换成世界长度
    ray.params.Points.threshold = camera.position.distanceTo(controls.target) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 2 * 8 / r.height
    const hit = ray.intersectObject(bones.pts)[0]
    if (!hit) { tip.hidden = true; return }
    const b = bones.list[hit.index]
    tip.textContent = b.name || '（没名字）'
    tip.style.left = (e.clientX - r.left) + 'px'
    tip.style.top = (e.clientY - r.top) + 'px'
    tip.hidden = false
  })
  canvas.addEventListener('pointerleave', () => { tip.hidden = true })

  // ---- 动作：每段一个下拉项；带根运动的露「原地」，默认开
  const clipName = (c) => {
    const k = String(c.name || '')
    const zh = (opts.clipLabels || {})[k] || (opts.clipLabels || {})[k.replace(/^preset:/, '')]
    return (zh ? zh + ' ' + k : k || '动作') + ' · ' + c.duration.toFixed(1) + ' s'
  }
  const play = (i) => {
    cur = i
    const c = clips[i]
    if (action) action.stop()
    action = mixer.clipAction(c.rm && inPlace ? c.fixed : c.clip)
    action.play()
    if (!playing) { action.paused = false; mixer.update(0); action.paused = true }
    ipBtn.hidden = !c.rm
    ipBtn.classList.toggle('on', inPlace)
    ipBtn.title = c.rm ? '这段带根运动：动作自己会往前走 ' + fmtLen(c.rm.dist) + '。开着 = 原地看动作本身（进游戏、进导演台都是原地播、位移交给控制器 / 走位）；关掉看它本来往哪走' : ''
    showTime()
  }
  const togglePlay = () => {
    playing = !playing
    if (action) action.paused = !playing
    playBtn.textContent = playing ? '暂停' : '播放'
  }
  const seek = (frac) => {
    if (!action) return
    if (playing) togglePlay()
    action.time = action.getClip().duration * frac
    mixer.update(0)
    showTime()
  }

  bar.addEventListener('click', async (e) => {
    const b = e.target.closest('button')
    if (!b || b.disabled) return
    if (b.dataset.look) {
      look = b.dataset.look
      for (const x of bar.querySelectorAll('[data-look]')) x.classList.toggle('on', x === b)
      const bb = bar.querySelector('[data-k="bones"]')
      if (bones) { bb.classList.remove('on'); showBones(false) }
      setLook(f.root, look)
      return
    }
    const k = b.dataset.k
    if (k === 'bg') {
      const isLight = scene.background === light
      scene.background = isLight ? dark : light
      el.classList.toggle('m3v-light', !isLight)
      addGround()
    } else if (k === 'reset') reset()
    else if (k === 'turn') {
      front = FRONT_NEXT[front] || '+x'
      f.model.rotation.y = FRONT_YAW[front]
      f.root.updateMatrixWorld(true)
      f.box = new THREE.Box3().setFromObject(f.root)
      reset()
      opts.onFront(front)
    }
    else if (k === 'bones') { const on = !bones; b.classList.toggle('on', on); showBones(on) }
    else if (k === 'play') togglePlay()
    else if (k === 'inplace') {
      inPlace = !inPlace
      const t = action ? action.time : 0
      play(cur)
      if (action) { action.time = t; mixer.update(0) }
    }
    else if (k === 'dl') { const a = document.createElement('a'); a.href = opts.downloadUrl; a.click() }
    else if (k === 'use' || k === 'snap') {
      b.disabled = true
      const was = b.textContent
      b.textContent = k === 'use' ? '正在存…' : '正在截…'
      try {
        const blob = await shot()
        await (k === 'use' ? opts.onUseView(blob) : opts.onSnap(blob))
      } catch (err) {
        msg.hidden = false
        msg.textContent = (err && err.message) || String(err)
        setTimeout(() => { msg.hidden = true }, 4000)
      } finally {
        b.disabled = false
        b.textContent = was
      }
    }
  })
  bar.querySelector('[data-anim]').addEventListener('change', (e) => play(Number(e.target.value)))
  scrub.addEventListener('input', () => seek(Number(scrub.value) / 1000))

  try {
    await ensureSkeletonUtils()
    const src = await loadModel(opts.url, opts.format, (p) => { msg.textContent = '正在加载模型… ' + Math.round(p * 100) + '%' })
    if (closed) return close
    f = frame(src.scene, front, true)
    scene.add(f.root)
    addGround()
    bone = rootBoneOf(f.model)
    if (bone) {
      const bb = bar.querySelector('[data-k="bones"]')
      bb.hidden = false
      bb.textContent = '骨骼 ' + boneList().length
    }
    if (src.animations.length) {
      mixer = new THREE.AnimationMixer(f.model)
      clips = src.animations.map((clip) => {
        const rm = rootMotionOf(clip, f.model, f.size.y)
        return { clip, rm, fixed: rm ? inPlaceClip(clip, rm) : null, duration: clip.duration }
      })
      const sel = bar.querySelector('[data-anim]')
      sel.innerHTML = clips.map((c, i) => '<option value="' + i + '">' + esc(clipName(c.clip)) + '</option>').join('')
      for (const x of [sel, playBtn, scrub, tm, bar.querySelector('[data-anim-sep]')]) x.hidden = false
      play(0)
    }
    msg.hidden = true
    bar.hidden = false
    resize()
    reset()
    tick()
  } catch (err) {
    msg.textContent = '打不开这个模型：' + ((err && err.message) || String(err))
  }
  return close
}
