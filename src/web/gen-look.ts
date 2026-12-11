/**
 * 生成中卡面的流动渐变（2026-10-15，服务端那半边和来龙去脉见 domain/gen-look.ts）。
 *
 * 画法：Paper Shaders 的 mesh gradient 片元着色器，**整页只开一个 WebGL2 上下文**（OffscreenCanvas），
 * 每张在跑的卡挨个画一帧，transferToImageBitmap 交给卡上那块 bitmaprenderer 画布 —— GPU 上直接移交，不回读像素。
 * 每卡一个上下文不行：浏览器同时能开的 WebGL 上下文大约 16 个，一张画布十几张卡同时在跑就会有卡黑掉。
 *
 * 性能那几条（用户：「一张画布上会有多个正在运行的卡」）：
 *   · 渲染分辨率很低（长边 ≤ 224，跟着卡在屏幕上的大小走，缩小画布就更小），CSS 放大 —— 渐变是软的，看不出；
 *   · 封顶 30 帧；屏幕外的卡不画；没有在跑的卡整条循环停掉；标签页切走 rAF 自己停；
 *   · 开了「减少动态效果」的只画一帧；
 *   · 着色器一跑起来，原来那套 CSS 色斑（四层 transform + hue-rotate 滤镜）整个 display:none，那份开销一起省掉；
 *   · 浏览器没有 WebGL2 / OffscreenCanvas、或者上下文丢了：退回原来的 CSS 色斑，不出黑卡；
 *   · 认出是软件渲染（没有 GPU / GPU 被拉黑，Chrome 退到 SwiftShader）就不用 —— 无头 Chrome 里量过，20 张卡把主线程心跳拖到 301–631ms（CSS 色斑 17–19ms）；
 *   · 自己量预算：每帧平均超过 10ms 先降一档（长边 112、15 帧），还超就退回 CSS 色斑（glkBudget）。
 *   数和理由在 UI-STANDARD §7.1 ⑨。
 *
 * 后台「模型」页（视频 / 图片两档）里的编辑器也在这儿：滑杆改的是草稿，预览卡用草稿画，保存才落库。
 */

export const GEN_LOOK_CSS = String.raw`
  /* 卡面上那块画布：盖满整块、压在三行字下面（.n-pgt 是 z-index 1） */
  .n-ph.gen .n-gl{position:absolute;inset:0;width:100%;height:100%;display:none;pointer-events:none;
    opacity:calc(1 - var(--glk-dim,0))}
  .n-ph.gen.gl-on .n-gl{display:block}
  /* 着色器接手之后，CSS 色斑和色相动画整个停掉（不停的话两套一起跑，白花一份） */
  .n-ph.gen.gl-on .n-mesh{display:none}
  .n-ph.gen.gl-on{animation:none}
  /* 盖在旧画面上那一档：照旧压到 .62，旧图要透出来（见 canvas.ts 的 genOv） */
  .n-ph.gen.ov .n-gl{opacity:calc(.62 * (1 - var(--glk-dim,0)))}

  /* ---------- 后台「模型」页里的编辑器 ---------- */
  #members .glk{margin:0 0 16px;padding:14px 16px 16px;border:1px solid var(--c363636);border-radius:12px;background:var(--c1f1f1f)}
  #members .glk-hd{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:12px}
  #members .glk-hd b{font-size:14px;font-weight:600}
  #members .glk-sub{font-size:12px;color:var(--c919191)}
  #members .glk-sp{flex:1}
  #members .glk-dirty{font-size:12px;color:#ffc46b}
  #members .glk-en{display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer}
  #members .glk-en input{margin:0;padding:0;width:14px;height:14px}
  #members .glk-bd{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
  #members .glk-pv{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}
  #members .glk-cap{font-size:11px;color:var(--c919191);margin-top:6px;text-align:center}
  #members .glk-c{position:relative;border-radius:10px;border:1px solid var(--c363636);overflow:hidden}
  #members .glk-c.w{width:320px;max-width:100%;height:180px}
  #members .glk-c.t{width:112px;height:199px}
  #members .glk-c.t .n-pct{font-size:20px}
  /* 「重抽」那一档底下垫一张假的旧画面（斜条纹），看盖上去之后旧图还透不透得出来 */
  #members .glk-old{position:absolute;inset:0;background:repeating-linear-gradient(135deg,#5b6b7a 0 18px,#3a4652 18px 36px)}
  #members .glk-c .n-ph.gen.ov{border-radius:0}
  #members .glk-fm{display:flex;flex-direction:column;gap:8px}
  #members .glk-row{display:grid;grid-template-columns:110px minmax(0,1fr) 52px;align-items:center;gap:8px;font-size:12px;color:var(--c919191)}
  #members .glk-row input[type=range]{width:100%;margin:0;padding:0;border:0;background:transparent;accent-color:var(--accent)}
  #members .glk-v{font-variant-numeric:tabular-nums;color:var(--cfff);text-align:right}
  #members .glk-cols{grid-column:2 / 4;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
  #members .glk-sw{position:relative;width:28px;height:28px;border-radius:8px;border:1px solid var(--cffffff33);cursor:pointer;overflow:hidden}
  #members .glk-sw input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;padding:0;border:0}
  #members .glk-x{position:absolute;right:-1px;top:-1px;width:14px;height:14px;padding:0;border:0;border-radius:0 7px 0 6px;
    background:#000000b3;color:#fff;font-size:10px;line-height:14px;display:none;cursor:pointer}
  #members .glk-sw:hover .glk-x{display:block}
  #members .glk-add{width:28px;height:28px;padding:0;border-radius:8px;font-size:16px;line-height:1}
  #members .glk-imp{grid-column:2 / 4;display:flex;gap:6px}
  #members .glk-imp input{flex:1;min-width:0;height:28px;box-sizing:border-box;font-size:12px}
  #members .glk-note{font-size:11px;line-height:1.6;color:var(--c919191);margin-top:4px}
  @media(max-width:900px){#members .glk-bd{grid-template-columns:minmax(0,1fr)}#members .glk-pv>div{max-width:100%}#members .glk-fm{min-width:0}}
`

export const GEN_LOOK_JS = String.raw`
/* ================================================================ 生成中卡面：Paper Shaders mesh gradient（gen-look.ts） */
const GLK = { cfg: null, loading: null, draft: {}, gl: null, off: null, loc: null, raf: 0, last: 0, dead: false, cols: new WeakMap(),
  /* 30 帧封顶、渲染长边上限；太慢时降一档（见 glkBudget） */
  frameMs: 33, maxSide: 224, cost: [], slowed: false }
/**
 * 每帧预算：整条循环（画所有卡 + 交出去）平均超过这么多毫秒就是太慢 —— 一帧 33ms 里留给页面别的事的余量没了。
 * 2026-10-15 在无头 Chrome 的 SwiftShader（CPU 软件渲染）上量过：20 张卡主线程心跳平均 408ms（CSS 色斑是 18ms），
 * 整页卡死。真 GPU 上这点活不算什么，但没有 GPU / GPU 被拉黑的机器 Chrome 就是退到 SwiftShader，所以要自己量着办
 */
const GLK_BUDGET_MS = 10
const glkStill = matchMedia('(prefers-reduced-motion: reduce)')

function glkLoad() {
  if (GLK.cfg) return Promise.resolve(GLK.cfg)
  if (!GLK.loading) {
    GLK.loading = fetch('/api/gen-look').then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((j) => { GLK.cfg = j; GLK.loading = null; return j })
  }
  return GLK.loading
}

/** 共享的那一个上下文。建不起来（没有 WebGL2 / OffscreenCanvas、着色器编不过）就记死，卡面一律退回 CSS 色斑 */
function glkInit() {
  if (GLK.gl || GLK.dead) return GLK.gl
  try {
    if (typeof OffscreenCanvas !== 'function') throw new Error('没有 OffscreenCanvas')
    const off = new OffscreenCanvas(16, 16)
    const gl = off.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power' })
    if (!gl || typeof off.transferToImageBitmap !== 'function') throw new Error('没有 WebGL2')
    /* 软件渲染（没有 GPU、或者 GPU 被浏览器拉黑）直接不用：CPU 上跑这个着色器会把整页卡死（见 GLK_BUDGET_MS 那段的实测）。
       测试要在无头浏览器里跑着色器时，localStorage 里放 popxtv.glk.soft=1 放行 */
    const dbg = gl.getExtension('WEBGL_debug_renderer_info')
    const ren = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '')
    let soft = false
    try { soft = localStorage.getItem('popxtv.glk.soft') === '1' } catch (e) { soft = false }
    if (!soft && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(ren)) throw new Error('这台机器是软件渲染（' + ren + '）')
    const sh = (type, src) => {
      const s = gl.createShader(type)
      gl.shaderSource(s, src); gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || '着色器编不过')
      return s
    }
    const prog = gl.createProgram()
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, GLK.cfg.vertex))
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, GLK.cfg.fragment))
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || '着色器连不上')
    gl.useProgram(prog)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    const loc = {}
    for (const n of ['u_resolution', 'u_scale', 'u_rotation', 'u_offsetX', 'u_offsetY', 'u_time', 'u_colors', 'u_colorsCount',
      'u_distortion', 'u_swirl', 'u_grainMixer', 'u_grainOverlay']) loc[n] = gl.getUniformLocation(prog, n)
    off.addEventListener('webglcontextlost', (e) => { e.preventDefault(); glkDie('上下文丢了') })
    GLK.off = off; GLK.gl = gl; GLK.loc = loc
  } catch (err) { glkDie(err && err.message) }
  return GLK.gl
}
function glkDie(why) {
  if (!GLK.dead) console.warn('[gen-look] 生成中卡面退回 CSS 色斑：' + (why || ''))
  GLK.dead = true; GLK.gl = null
  for (const el of document.querySelectorAll('.gl-on')) el.classList.remove('gl-on')
}

/** 颜色 → 着色器要的 vec4[10]（0–1，带透明度）。同一份参数对象只算一次 */
function glkCols(look) {
  let a = GLK.cols.get(look)
  if (a) return a
  a = new Float32Array(4 * ((GLK.cfg && GLK.cfg.maxColors) || 10))
  look.colors.forEach((c, i) => {
    let h = String(c).replace('#', '')
    if (h.length < 5) h = h.split('').map((x) => x + x).join('')
    if (h.length === 6) h += 'ff'
    for (let k = 0; k < 4; k++) a[i * 4 + k] = parseInt(h.slice(k * 2, k * 2 + 2), 16) / 255
  })
  GLK.cols.set(look, a)
  return a
}

/** 画一帧、交出去。尺寸跟上一张一样时不重设（同画幅的卡挨着画，基本不重新分配缓冲） */
function glkDraw(look, w, h, t) {
  const gl = GLK.gl, off = GLK.off, L = GLK.loc
  if (off.width !== w || off.height !== h) { off.width = w; off.height = h }
  gl.viewport(0, 0, w, h)
  gl.uniform2f(L.u_resolution, w, h)
  gl.uniform1f(L.u_scale, look.scale); gl.uniform1f(L.u_rotation, look.rotation)
  gl.uniform1f(L.u_offsetX, look.offsetX); gl.uniform1f(L.u_offsetY, look.offsetY)
  gl.uniform4fv(L.u_colors, glkCols(look)); gl.uniform1f(L.u_colorsCount, look.colors.length)
  gl.uniform1f(L.u_distortion, look.distortion); gl.uniform1f(L.u_swirl, look.swirl)
  gl.uniform1f(L.u_grainMixer, look.grainMixer); gl.uniform1f(L.u_grainOverlay, look.grainOverlay)
  gl.uniform1f(L.u_time, t)
  gl.drawArrays(gl.TRIANGLES, 0, 6)
  return off.transferToImageBitmap()
}

/** 每张卡错开一段起点（按产物 id），一画布的卡不会整齐划一地一起流 */
function glkSeed(s) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return (Math.abs(h) % 4000) / 100
}

/** 这一类卡此刻是不是由着色器在画（canvas.ts 重画卡面时据此直接带上 gl-on，省掉 CSS 色斑闪一帧） */
window.glkLive = (kind) => Boolean(GLK.gl && !GLK.dead && GLK.cfg && GLK.cfg.looks[kind] && GLK.cfg.looks[kind].enabled)

/** 幂等点火：canvas.ts 的 genTick（每次重画）和后台编辑器都调。没有要画的就不点 */
window.glkKick = () => {
  if (GLK.raf || GLK.dead || !document.querySelector('canvas.n-gl')) return
  GLK.raf = requestAnimationFrame(glkTick)
}

function glkTick(now) {
  GLK.raf = 0
  const els = document.querySelectorAll('canvas.n-gl')
  if (!els.length || GLK.dead) return
  if (!GLK.cfg) { glkLoad().then((c) => (c ? glkKick() : glkDie('读不到 /api/gen-look'))); return }
  const again = () => { GLK.raf = requestAnimationFrame(glkTick) }
  if (now - GLK.last < GLK.frameMs) return again()
  const dt = GLK.last ? Math.min(0.1, (now - GLK.last) / 1000) : 0
  GLK.last = now
  if (!glkInit()) return
  const vw = innerWidth, vh = innerHeight, still = glkStill.matches, t0 = performance.now()
  let drew = 0
  for (const c of els) {
    const ph = c.parentElement, kind = c.dataset.gk
    const look = (c.dataset.prev && GLK.draft[kind]) || (GLK.cfg.looks && GLK.cfg.looks[kind])
    if (!look || !look.enabled) { if (ph.classList.contains('gl-on')) ph.classList.remove('gl-on'); continue }
    if (still && c._drawn === look) continue
    // 量卡面那块（ph），不量画布：画布在画上第一帧之前是 display:none，量出来是 0×0，会被当成屏幕外永远不画
    const r = ph.getBoundingClientRect()
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > vh || r.left > vw) continue
    const k = Math.min(1, GLK.maxSide / Math.max(r.width, r.height))
    const w = Math.max(8, Math.round(r.width * k)), h = Math.max(8, Math.round(r.height * k))
    if (c._t === undefined) c._t = glkSeed((ph.dataset && ph.dataset.art) || '')
    c._t += dt * look.speed
    let bmp
    try { bmp = glkDraw(look, w, h, c._t) } catch (err) { return glkDie(err && err.message) }
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
    const ctx = c._br || (c._br = c.getContext('bitmaprenderer'))
    if (!ctx) return glkDie('没有 bitmaprenderer')
    ctx.transferFromImageBitmap(bmp)
    if (c._dim !== look.dim) { c._dim = look.dim; c.style.setProperty('--glk-dim', String(look.dim)) }
    if (!ph.classList.contains('gl-on')) ph.classList.add('gl-on')
    c._drawn = look
    drew++
  }
  if (drew && !glkBudget(performance.now() - t0)) return
  again()
}

/**
 * 量着办：最近 10 帧（画了东西的帧）平均耗时超预算，先降一档（长边 112、15 帧），还超就整个退回 CSS 色斑。
 * 返回 false = 已经退回了，循环别再排
 */
function glkBudget(ms) {
  GLK.cost.push(ms)
  if (GLK.cost.length < 10) return true
  const avg = GLK.cost.reduce((a, b) => a + b, 0) / GLK.cost.length
  GLK.cost = []
  if (avg <= GLK_BUDGET_MS) return true
  if (!GLK.slowed) {
    GLK.slowed = true; GLK.maxSide = 112; GLK.frameMs = 66
    console.info('[gen-look] 每帧 ' + avg.toFixed(1) + 'ms 超预算，降到长边 112、15 帧')
    return true
  }
  glkDie('降档之后每帧还要 ' + avg.toFixed(1) + 'ms')
  return false
}

/* ---------------------------------------------------------- 后台「模型」页的编辑器 */
const GLK_LABEL = { distortion: ((window.popH?window.popH("admin:innerDistortion"):"扭曲")), swirl: ((window.popH?window.popH("admin:innerSwirl"):"漩涡")), grainMixer: ((window.popH?window.popH("admin:innerGrainMixer"):"颗粒混合")), grainOverlay: ((window.popH?window.popH("admin:innerGrainOverlay"):"颗粒叠加")), speed: ((window.popH?window.popH("admin:innerSpeed"):"速度")),
  scale: ((window.popH?window.popH("admin:innerScale"):"缩放")), rotation: ((window.popH?window.popH("admin:innerRotation"):"旋转")), offsetX: ((window.popH?window.popH("admin:innerOffsetX"):"水平偏移")), offsetY: ((window.popH?window.popH("admin:innerOffsetY"):"垂直偏移")), dim: ((window.popH?window.popH("admin:innerDim"):"压暗")) }
/** 取色器只认 #rrggbb：三位的展开，带透明度的去掉透明度那两位 */
const glkHex6 = (c) => { let h = String(c).replace('#', ''); if (h.length < 5) h = h.split('').map((x) => x + x).join(''); return '#' + h.slice(0, 6).toLowerCase() }
const glkEsc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const glkLook = (kind) => GLK.draft[kind] || (GLK.cfg && GLK.cfg.looks[kind])
const glkDirty = (kind) => Boolean(GLK.draft[kind]) && JSON.stringify(GLK.draft[kind]) !== JSON.stringify(GLK.cfg.looks[kind])

/** 卡面那块：画布 + 三行字，跟画布上的生成中卡同一套类名（预览就是真卡的样子） */
function glkCard(kind, cls, cap, ov) {
  const txt = kind === 'video' ? ((window.popH?window.popH("admin:innerVideoProgress"):"视频生成中，请耐心等待…")) : ((window.popH?window.popH("admin:innerImageProgress"):"图片生成中…"))
  const inner = '<canvas class="n-gl" data-gk="' + kind + '" data-prev="1"></canvas>' +
    ("<div class=\"n-pgt\"><div class=\"n-pct\">37%</div><div class=\"n-eta\">" + (window.popH?window.popH("admin:innerEtaPreview"):"约还需 2–3 分钟") + "</div><div class=\"n-msg\">") + txt + '</div></div>'
  return '<div><div class="glk-c ' + cls + '">' + (ov ? '<div class="glk-old"></div><div class="n-ph gen ov" data-art="glk-' + cls + '-ov">' + inner + '</div>'
    : '<div class="n-ph gen" style="width:100%;height:100%" data-art="glk-' + cls + '">' + inner + '</div>') +
    '</div><div class="glk-cap">' + cap + '</div></div>'
}

/** modelsPane 调：视频 / 图片那两档上头挂这一块。配置还没拉到就先占个位，拉到了自己换上 */
window.glkEditor = (kind) => {
  if (!GLK.cfg) {
    glkLoad().then(() => { const el = document.getElementById('glk'); if (el) el.outerHTML = glkEditor(kind) })
    return ("<div class=\"glk\" id=\"glk\"><div class=\"glk-note\">" + (window.popH?window.popH("admin:innerAnimationLoading"):"正在读生成中动画的配置…") + "</div></div>")
  }
  const L = glkLook(kind), R = GLK.cfg.ranges, max = GLK.cfg.maxColors
  const row = (k) => '<label class="glk-row"><span>' + GLK_LABEL[k] + '</span><input type="range" data-glk="' + k + '" min="' + R[k][0] + '" max="' + R[k][1] +
    '" step="' + R[k][2] + '" value="' + L[k] + '"><span class="glk-v" id="glkv-' + k + '">' + L[k] + '</span></label>'
  setTimeout(() => window.glkKick && glkKick())
  return '<div class="glk" id="glk" data-kind="' + kind + '">' +
    ("<div class=\"glk-hd\"><b>" + (window.popH?window.popH("admin:innerAnimationTitle"):"生成中动画") + "</b><span class=\"glk-sub\">") + (kind === 'video' ? ((window.popH?window.popH("admin:innerVideoCards"):"视频卡")) : ((window.popH?window.popH("admin:innerImageCards"):"图片卡"))) + ((window.popH?window.popH("admin:innerAnimationLayer"):"在跑的时候卡面上那层") + "</span>") +
      '<span class="glk-sp"></span>' + (glkDirty(kind) ? ("<span class=\"glk-dirty\">" + (window.popH?window.popH("admin:innerUnsaved"):"未保存") + "</span>") : '') +
      '<label class="glk-en"><input type="checkbox" data-glk="enabled"' + (L.enabled ? ' checked' : '') + (">" + (window.popH?window.popH("admin:innerEnabled"):"启用") + "</label>") +
      (("<button data-glk-act=\"reset\" title=\"" + (window.popH?window.popH("admin:innerResetHint"):"回到默认参数（还要再按保存）") + "\">") + (window.popH?window.popH("workflow:restoreDefaults"):"恢复默认") + "</button>") +
      '<button class="primary" data-glk-act="save"' + (glkDirty(kind) ? '' : ' disabled') + (">" + (window.popH?window.popH("workbench:save"):"保存") + "</button></div>") +
    '<div class="glk-bd"><div><div class="glk-pv">' +
      glkCard(kind, 'w', ((window.popH?window.popH("admin:innerLandscape"):"横版 16:9")), false) + glkCard(kind, 't', ((window.popH?window.popH("admin:innerPortrait"):"竖版 9:16")), false) + glkCard(kind, 'w', ((window.popH?window.popH("admin:innerRegenerateOverlay"):"重抽（盖在旧画面上）")), true) +
      '</div>' + (GLK.dead ? ("<div class=\"glk-note\">" + (window.popH?window.popH("admin:innerWebglFallback"):"这台浏览器跑不了 WebGL2，预览和卡面都退回原来的 CSS 色斑。") + "</div>") : '') +
      '<div class="glk-note">' + (L.enabled ? '' : ((window.popH?window.popH("admin:innerDisabledPrefix"):"已关闭：")) + (kind === 'video' ? ((window.popH?window.popH("admin:innerVideo"):"视频")) : ((window.popH?window.popH("admin:innerImage"):"图片"))) + ((window.popH?window.popH("admin:innerCssFallback"):"卡在跑时用原来的 CSS 色斑。"))) +
      ((window.popH?window.popH("admin:innerPreviewHelp"):"预览用的就是画布上那套画法；保存后新打开的画布页生效，已经开着的页面刷新一下。") + "</div></div>") +
    '<div class="glk-fm">' +
      ("<div class=\"glk-row\"><span>" + (window.popH?window.popH("nodes:color"):"颜色") + "</span><div class=\"glk-cols\">") + L.colors.map((c, i) =>
        '<label class="glk-sw" style="background:' + glkEsc(c) + '" title="' + glkEsc(c) + '"><input type="color" data-glk-col="' + i + '" value="' + glkHex6(c) + '">' +
        (L.colors.length > 1 ? '<button class="glk-x" data-glk-del="' + i + ("\" title=\"" + (window.popH?window.popH("admin:innerRemoveColor"):"去掉这个颜色") + "\">×</button>") : '') + '</label>').join('') +
        (L.colors.length < max ? '<button class="glk-add" data-glk-act="add" title="' + window.popH('admin:innerAddColor',{count:max}) + '">＋</button>' : '') + '</div></div>' +
      Object.keys(GLK_LABEL).map(row).join('') +
      ("<div class=\"glk-row\"><span>" + (window.popH?window.popH("admin:innerImport"):"导入") + "</span><div class=\"glk-imp\"><input id=\"glkUrl\" placeholder=\"" + (window.popH?window.popH("admin:innerShaderLink"):"粘贴 shaders.paper.design 的 Mesh Gradient 链接") + "\"><button data-glk-act=\"import\">" + (window.popH?window.popH("admin:innerImport"):"导入") + "</button></div></div>") +
      ("<div class=\"glk-note\">" + (window.popH?window.popH("admin:innerDimHelp"):"「压暗」是我们加的：浅色渐变上白字看不清时往上调。其余各项和 shaders.paper.design 上的同名滑杆一样。") + "</div>") +
    '</div></div></div>'
}

function glkRedraw() {
  const el = document.getElementById('glk')
  if (el) el.outerHTML = glkEditor(el.dataset.kind)
}
function glkEdit(kind, fn) {
  const d = GLK.draft[kind] = JSON.parse(JSON.stringify(glkLook(kind)))
  fn(d)
  return d
}
/** 从 shaders.paper.design 的链接里取参数：#colors=e0eaff,241d9a&distortion=0.8&… */
function glkParseUrl(s) {
  let u
  try { u = new URL(String(s).trim()) } catch (e) { return null }
  const q = new URLSearchParams(u.hash.replace(/^#/, '') || u.search.replace(/^\?/, ''))
  const out = {}
  if (q.get('colors')) out.colors = q.get('colors').split(',').map((c) => '#' + c.replace('#', '').trim()).filter((c) => /^#[0-9a-f]{3,8}$/i.test(c))
  for (const k of Object.keys(GLK_LABEL)) if (q.has(k) && Number.isFinite(Number(q.get(k)))) out[k] = Number(q.get(k))
  return Object.keys(out).length ? out : null
}

document.addEventListener('input', (e) => {
  const box = e.target.closest && e.target.closest('#glk')
  if (!box) return
  const kind = box.dataset.kind, t = e.target
  if (t.dataset.glk && t.type === 'range') {
    const k = t.dataset.glk, v = Number(t.value)
    glkEdit(kind, (d) => { d[k] = v })
    const lab = document.getElementById('glkv-' + k); if (lab) lab.textContent = String(v)
    glkMarkDirty(box, kind)
  } else if (t.dataset.glkCol !== undefined) {
    const i = Number(t.dataset.glkCol)
    glkEdit(kind, (d) => { d.colors[i] = t.value })
    t.parentElement.style.background = t.value
    glkMarkDirty(box, kind)
  }
})
document.addEventListener('change', (e) => {
  const box = e.target.closest && e.target.closest('#glk')
  if (!box || e.target.dataset.glk !== 'enabled') return
  glkEdit(box.dataset.kind, (d) => { d.enabled = e.target.checked })
  glkRedraw()
})
/** 只改头上那两样（「未保存」、保存钮能不能按），不整块重画 —— 拖滑杆的时候重画会把滑杆从手里抢走 */
function glkMarkDirty(box, kind) {
  const dirty = glkDirty(kind), btn = box.querySelector('[data-glk-act="save"]')
  if (btn) btn.disabled = !dirty
  let tag = box.querySelector('.glk-dirty')
  if (dirty && !tag) box.querySelector('.glk-sp').insertAdjacentHTML('afterend', ("<span class=\"glk-dirty\">" + (window.popH?window.popH("admin:innerUnsaved"):"未保存") + "</span>"))
  if (!dirty && tag) tag.remove()
  glkKick()
}
document.addEventListener('click', async (e) => {
  const box = e.target.closest && e.target.closest('#glk')
  if (!box) return
  const kind = box.dataset.kind
  const del = e.target.closest('[data-glk-del]')
  if (del) { e.preventDefault(); glkEdit(kind, (d) => { d.colors.splice(Number(del.dataset.glkDel), 1) }); return glkRedraw() }
  const b = e.target.closest('[data-glk-act]')
  if (!b) return
  const act = b.dataset.glkAct
  if (act === 'add') { glkEdit(kind, (d) => { d.colors.push(d.colors[d.colors.length - 1] || '#ffffff') }); return glkRedraw() }
  if (act === 'reset') { glkEdit(kind, (d) => Object.assign(d, JSON.parse(JSON.stringify(GLK.cfg.defaults)))); return glkRedraw() }
  if (act === 'import') {
    const got = glkParseUrl(document.getElementById('glkUrl').value)
    if (!got) return typeof toast === 'function' && toast(((window.popH?window.popH("admin:innerInvalidShaderLink"):"这条链接里没读到参数（要 shaders.paper.design 上复制下来的那种）")), true)
    glkEdit(kind, (d) => Object.assign(d, got))
    return glkRedraw()
  }
  if (act === 'save') {
    b.disabled = true
    try {
      const r = await fetch('/api/admin/gen-look', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, look: GLK.draft[kind] }) })
      const j = await r.json().catch(() => null)
      if (!r.ok) throw new Error((j && j.error) || window.popT('admin:innerAnimationSaveError',{status:r.status}))
      GLK.cfg = j; delete GLK.draft[kind]
      glkRedraw()
      if (typeof toast === 'function') toast(window.popT('admin:innerAnimationSaved',{kind:window.popT(kind==='video'?'workbench:video':'workbench:image')}))
    } catch (err) { b.disabled = false; if (typeof toast === 'function') toast(window.popErrorMessage ? window.popErrorMessage(err) : err.message, true) }
  }
})
`
