/**
 * 打光编辑器里那颗光台（200×200）。
 *
 * 走 Three.js ——
 * 项目里本来就自托管了一份（/director/three.module.js，导演台在用），不引新依赖。
 *
 * **场景的主体是素材图那张牌，不是球。** 这一点第一版做反了：
 * 把球当成了被打光的主体、把光源画成一块白牌。真结构是：
 *
 *   · 一颗半透明的深色网格球，是「光台」 —— 圆心在画布正中，半径 83/200；
 *   · 球心摆着素材图那张牌，那才是被打光的主体；
 *   · 球面上一颗直径 12 的**黑点**标着主光源的位置；
 *   · 从黑点往牌上打一束半透明的白光锥；
 *   · 轮廓光开着时，球的另一侧多一团高光。
 *
 * 相机两档（透视 / 正面）。透视那档的方位角和仰角是**反推的**
 * （黑点在「顶部」落在 (100,17)、「底部」(100,182)、「前方」(27,131)、「右侧」(168,135)），
 * 所以标在这儿，别当成实测值引用。
 */
let T = null

/** 六个预设方向在世界坐标里的单位向量。+Z 朝相机那一侧＝主体的「正面」 */
const DIRS = {
  left: [-1, 0, 0], top: [0, 1, 0], right: [1, 0, 0],
  front: [0, 0, 1], bottom: [0, -1, 0], back: [0, 0, -1],
}
/*
 * 透视那档的机位。数是**反推**的 ——
 * 标在这儿，别当实测值引用。
 *
 * 反推过程：黑点落点「顶部」(100,17)、「底部」(100,182)、「前方」(27,131)、「右侧」(168,135)。
 * 上下对称（83 / 82）说明没有横滚；而前方和右侧都落在中线**下方** 31–35，
 * 说明相机是从斜上方往下看的。顶部那颗离圆心 83 = r·cos(仰角)，
 * 于是球的屏幕半径 r = 83/cos25° ≈ 91.6（正好对上亮区宽 183）。
 * 水平方向 sin 分量反解出方位角约 50°。
 */
const AZ = 50 * Math.PI / 180, EL = 25 * Math.PI / 180
// 球廓半径占画布的比例，以及让 Three 的相机得到同一个结果的距离（视场 26°）
const RAD = 0.458, DIST = 1 / (RAD * 2 * Math.tan(13 * Math.PI / 180))

/**
 * 方位切换的缓动。
 *
 * 2026-09-16 用户指出「点击方位镜头的动画……没到位」—— 点一颗方位，
 * 光源该是**转过去**的，不是瞬移。所以这儿留一份 `cur`（当前显示用的方向），
 * 每帧往目标方向收 28%（约 200ms 到位，按 .15s ease-out 的手感调的），到得足够近就贴上去停下。
 * 拖拽时不走缓动（手指在哪光就在哪，插值会变成橡皮筋）。
 */
function ease(cur, want, k) {
  const out = [cur[0] + (want[0] - cur[0]) * k, cur[1] + (want[1] - cur[1]) * k, cur[2] + (want[2] - cur[2]) * k]
  const l = Math.hypot(out[0], out[1], out[2]) || 1
  return [out[0] / l, out[1] / l, out[2] / l]
}
const near = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 0.004

/** 当前光源方向的单位向量：拖过就用拖出来的，没拖过就用预设那六个之一 */
function lightVec(state) {
  if (state.vec) {
    const l = Math.hypot(state.vec[0], state.vec[1], state.vec[2]) || 1
    return [state.vec[0] / l, state.vec[1] / l, state.vec[2] / l]
  }
  return DIRS[state.dir] || DIRS.front
}
/** 把一次拖拽换成球面上的一个方向。拖了就不再是六个预设里的任何一个 */
function dragVec(state, dx, dy) {
  const v = lightVec(state)
  const az = Math.atan2(v[0], v[2]) + dx * 0.012
  const el = Math.max(-1.35, Math.min(1.35, Math.asin(Math.max(-1, Math.min(1, v[1]))) - dy * 0.012))
  state.vec = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)]
  return state.vec
}

/**
 * 拿不到 WebGL 时的退路。**退的是画法，不是那一格** ——
 * 收掉整列会让面板矮一截，几何跟着环境变；
 * 而且一块空白比一颗糙点的球更像「加载失败」。
 * 投影和 3D 那档用同一组机位参数，所以两种画法里黑点落在同一个位置。
 */
function flatScene(canvas, state) {
  const ctx = canvas.getContext('2d')
  // 和 Three 那档同一组基向量：right = (cosAZ,0,-sinAZ)，up = right × forward
  const fwd = [Math.sin(AZ) * Math.cos(EL), Math.sin(EL), Math.cos(AZ) * Math.cos(EL)]
  const right = [Math.cos(AZ), 0, -Math.sin(AZ)]
  // up = fwd × right（**顺序不能反**：反了 up[1] 是负的，
  // 于是「顶部」那颗黑点会画到球底下去，第一版就是这么错的）
  const up = [
    fwd[1] * right[2] - fwd[2] * right[1],
    fwd[2] * right[0] - fwd[0] * right[2],
    fwd[0] * right[1] - fwd[1] * right[0],
  ]
  const project = (v, cx, cy, R) => state.view === 'front'
    ? [cx + v[0] * R, cy - v[1] * R]
    : [cx + (v[0] * right[0] + v[1] * right[1] + v[2] * right[2]) * R,
       cy - (v[0] * up[0] + v[1] * up[1] + v[2] * up[2]) * R]
  const img = new Image()
  let ready = false
  if (state.image) { img.onload = () => { ready = true; draw() }; img.src = state.image }
  let cur = lightVec(state)
  let raf = 0
  const draw = () => {
    raf = 0
    const w = canvas.width, h = canvas.height, cx = w / 2, cy = h / 2, R = w * RAD
    const want = lightVec(state)
    cur = state.dragging || near(cur, want) ? want : ease(cur, want, 0.28)
    const v = cur
    if (v !== want && !raf) raf = requestAnimationFrame(draw)
    const [lx, ly] = project(v, cx, cy, R)
    ctx.clearRect(0, 0, w, h)
    // 光台：一颗实心暗球 + 很淡的经纬线（不是线框图）
    ctx.fillStyle = 'rgba(43,43,43,.62)'
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 1
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke()
    const flat = state.view === 'front' ? 1 : Math.sin(EL)
    for (let i = 1; i < 6; i++) {
      const y = -1 + i / 3
      if (Math.abs(y) >= 1) continue
      const rr = Math.sqrt(1 - y * y)
      ctx.beginPath(); ctx.ellipse(cx, cy - y * R * Math.cos(EL), rr * R, rr * R * flat, 0, 0, Math.PI * 2); ctx.stroke()
    }
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 8 - AZ
      ctx.beginPath(); ctx.ellipse(cx, cy, Math.abs(Math.sin(a)) * R, R, 0, 0, Math.PI * 2); ctx.stroke()
    }
    // 轮廓光：主体背面那团高光。软边 —— 硬边的圆看着像贴了张纸
    if (state.rim) {
      const [rx, ry] = project([-v[0], -v[1], -v[2]], cx, cy, R * 0.96)
      const rg = ctx.createRadialGradient(rx, ry, 0, rx, ry, R * 0.26)
      rg.addColorStop(0, state.color || '#ffffff'); rg.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(rx, ry, R * 0.26, 0, Math.PI * 2); ctx.fill()
    }
    // 主体那张牌
    const pw = R * 0.87, ph = ready ? Math.min(R * 0.6, pw * img.height / img.width) : R * 0.55
    if (ready) ctx.drawImage(img, cx - pw / 2, cy - ph / 2, pw, ph)
    else { ctx.fillStyle = 'rgba(190,190,190,.85)'; ctx.fillRect(cx - pw / 2, cy - ph / 2, pw, ph) }
    // 光锥画在牌**之后** —— 那束光是压在素材图上的（半透明体积），
    // 画在牌之前的话，光从侧面来时整束锥体会被牌子盖掉，屏幕上只剩一颗孤零零的黑点
    const nx = -(cy - ly), ny = (cx - lx), nl = Math.hypot(nx, ny) || 1
    const g = ctx.createLinearGradient(lx, ly, cx, cy)
    g.addColorStop(0, state.color || '#ffffff'); g.addColorStop(1, 'rgba(255,255,255,0)')
    // 选了颜色就抬一档，否则蓝光在屏幕上还是一团白雾（和 3D 那档同一条理由）
    const baseA = 0.3 + (Math.max(10, Math.min(100, state.brightness)) - 10) / 90 * 0.45
    ctx.globalAlpha = state.color ? Math.min(0.95, baseA + 0.2) : baseA
    ctx.beginPath(); ctx.moveTo(lx, ly)
    ctx.lineTo(cx + nx / nl * R * 0.34, cy + ny / nl * R * 0.34)
    ctx.lineTo(cx - nx / nl * R * 0.34, cy - ny / nl * R * 0.34)
    ctx.closePath(); ctx.fillStyle = g; ctx.fill()
    ctx.globalAlpha = 1
    // 主光源位置：直径 12/200，球半径 83
    ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(lx, ly, w * 0.03, 0, Math.PI * 2); ctx.fill()
  }
  draw()
  return { update: draw, drag(dx, dy) { const r = dragVec(state, dx, dy); draw(); return r }, dispose() {} }
}

export async function createLightScene(canvas, state) {
  if (!T) T = await import('/director/three.module.js')
  let renderer
  try { renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true }) }
  catch { return flatScene(canvas, state) }
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1))
  renderer.setSize(200, 200, false)
  const scene = new T.Scene()

  const persp = new T.PerspectiveCamera(26, 1, 0.1, 100)
  persp.position.set(Math.sin(AZ) * Math.cos(EL) * DIST, Math.sin(EL) * DIST, Math.cos(AZ) * Math.cos(EL) * DIST)
  persp.lookAt(0, 0, 0)
  const front = new T.PerspectiveCamera(26, 1, 0.1, 100)
  front.position.set(0, 0, DIST)
  front.lookAt(0, 0, 0)

  // 光台：半透明球体 + 经纬线。球体本身压得很暗，靠网格勾出形状
  /* 球体：**一颗实心的暗球**，网格很淡、只在球面上隐隐约约 ——
     不是一张线框图。所以这儿用不透明度 0.62 的暗灰球压住底，
     网格降到 0.07；再加一圈略亮的边（fresnel 那种感觉用一个稍大的透明球壳凑）。 */
  const shell = new T.Mesh(
    new T.SphereGeometry(1, 64, 44),
    new T.MeshBasicMaterial({ color: 0x2b2b2b, transparent: true, opacity: 0.62, depthWrite: true }),
  )
  scene.add(shell)
  const halo = new T.Mesh(
    new T.SphereGeometry(1.012, 48, 32),
    new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.05, side: T.BackSide, depthWrite: false }),
  )
  scene.add(halo)
  const gridMat = new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07 })
  const ring = (radius, y, axis) => {
    const pts = []
    for (let i = 0; i <= 64; i++) {
      const a = i / 64 * Math.PI * 2
      pts.push(axis === 'y'
        ? new T.Vector3(Math.cos(a) * radius, y, Math.sin(a) * radius)
        : new T.Vector3(0, Math.cos(a), Math.sin(a)))
    }
    return new T.Line(new T.BufferGeometry().setFromPoints(pts), gridMat)
  }
  for (let i = 1; i < 6; i++) {
    const y = -1 + i / 3
    if (Math.abs(y) >= 1) continue
    scene.add(ring(Math.sqrt(1 - y * y), y, 'y'))
  }
  scene.add(ring(1, 0, 'y'))
  for (let i = 0; i < 8; i++) {
    const m = ring(1, 0, 'x'); m.rotation.y = i * Math.PI / 8; scene.add(m)
  }

  // 主体：素材图那张牌，摆在球心，面朝 +Z
  const plane = new T.Mesh(
    new T.PlaneGeometry(0.96, 0.6),
    new T.MeshBasicMaterial({ color: 0xbebebe, transparent: true, side: T.DoubleSide }),
  )
  scene.add(plane)
  if (state.image) {
    new T.TextureLoader().load(state.image, (tex) => {
      // 牌子按素材图的比例来，最宽 0.96；竖图就按高 0.6 反推宽度
      const a = (tex.image && tex.image.width / tex.image.height) || 1.6
      plane.geometry.dispose()
      plane.geometry = a >= 1.6 ? new T.PlaneGeometry(0.96, 0.96 / a) : new T.PlaneGeometry(0.6 * a, 0.6)
      plane.material.map = tex; plane.material.color.set(0xffffff); plane.material.needsUpdate = true
      schedule()
    }, undefined, () => {})
  }

  // 主光源那颗黑点：直径 12/200，球半径 83 → 半径约 0.072
  const dot = new T.Mesh(new T.SphereGeometry(0.072, 20, 14), new T.MeshBasicMaterial({ color: 0x000000 }))
  scene.add(dot)
  // 光锥：锥尖在黑点上、底面盖住主体
  const cone = new T.Mesh(
    new T.ConeGeometry(0.34, 1, 28, 1, true),
    new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, side: T.DoubleSide, depthWrite: false }),
  )
  cone.renderOrder = 2
  scene.add(cone)
  // 轮廓光：主体背面那团高光
  const rim = new T.Mesh(
    new T.SphereGeometry(0.2, 20, 14),
    new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }),
  )
  rim.renderOrder = 1
  scene.add(rim)

  const v = new T.Vector3()
  let raf = 0
  let cur = lightVec(state)
  const draw = () => {
    raf = 0
    const want = lightVec(state)
    // 拖拽时直接贴上去；点方位钮时缓动过去（转过去，不是瞬移）
    cur = state.dragging || near(cur, want) ? want : ease(cur, want, 0.28)
    const lv = cur
    if (lv !== want) schedule()
    v.set(lv[0], lv[1], lv[2])
    dot.position.copy(v)
    const col = state.color || '#ffffff'
    cone.material.color.set(col); dot.material.color.set(0x000000)
    /* 不透明度按亮度走，但**选了颜色就整体抬一档** —— 原来上限 0.32，
       蓝光打出来在屏幕上还是一团白雾，用户一眼就看出��「颜色没变化」。 */
    const base = 0.16 + (Math.max(10, Math.min(100, state.brightness)) - 10) / 90 * 0.3
    cone.material.opacity = state.color ? Math.min(0.85, base + 0.22) : base
    // 锥体：从黑点指向球心，长度取到球心，所以底面正好盖住主体那张牌
    const h = 0.92
    cone.scale.set(1, h, 1)
    cone.position.copy(v).multiplyScalar(1 - h / 2)
    cone.quaternion.setFromUnitVectors(new T.Vector3(0, -1, 0), v.clone().negate())
    rim.material.opacity = state.rim ? 0.55 : 0
    rim.material.color.set(col)
    rim.position.copy(v).multiplyScalar(-0.96)
    renderer.render(scene, state.view === 'front' ? front : persp)
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(draw) }
  schedule()

  return {
    update: schedule,
    drag(dx, dy) { const r = dragVec(state, dx, dy); schedule(); return r },
    dispose() {
      if (raf) cancelAnimationFrame(raf)
      scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose() })
      renderer.dispose()
    },
  }
}
