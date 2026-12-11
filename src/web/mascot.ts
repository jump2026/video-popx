/**
 * 莎莎的脸：一颗会看你的球（顶栏 Agent 键里一颗，开面板飞到输入框上方那一行，都是 36px）。
 *
 * **浏览器全局在文件底部自己声明**（`declare const window …`），不拉 DOM lib：
 * 全工程 tsconfig 的 lib 是 ES2023、没有 dom（别的前端代码都躲在 String.raw 模板串里，tsc 看不见）。
 * 试过 `/// <reference lib="dom" />`，它不是「只给这个文件」—— lib 引用合并进全局，
 * 服务端 src/gateway/storage.ts 里 fetch 的 Buffer 正文当场跟 DOM 的 BodyInit 打架。
 * 所以这儿只声明用到的那几个名字，类型给到够用为止。
 *
 * **移植自 jeremy-prt/bloub（MIT，本机 /root/jeremy-prt-bloub），用户 2026-09-23 指定。**
 * 那个工程是一颗 SVG 机器人头像：一个填色实体 + 两颗白色胶囊眼，14 个形态互相 morph。
 * 它是 Vue 3 + Vite；我们不引 Vue，只搬 `src/bot/` 那层
 * 无框架、无时钟的引擎（`sample(t)` 是时间的纯函数），渲染层用原生 SVG DOM 重写。
 *
 * **搬的时候一个数都没改**（bloub 的 CLAUDE.md 第一条：这些常数是测量值，不是设置）：
 *   眼睛在球面上 15.46° 半开、0.186×0.412、静止朝向 yaw 28.49 / pitch 28.62 / roll −13，
 *   眨眼 0.18s、间隔 1.9–4.6s、18% 双眨，呼吸 ±0.5%，漂移 ±0.006，视线追随 0.24s，
 *   三点 x = −0.557 / −0.013 / 0.532、r 0.165、脉冲 ×1.25，通知点 −42° / r 0.15 / pop 1.14 …
 *   形状轮廓（egg / hexagon / triangle）是 64 点径向剖面，从他们 profiles.ts 原样抄。
 *
 * 2026-09-23 第二轮（用户要「用他们的配置方式进我们的助手管理页」）把剩下的也搬齐了：
 *   · 14 个形态全在（补了 alert / exclaim / play / burst / comet，orbit 的六道彩环也补回来）；
 *     swirl 没搬 —— 那是 bloub 进设置页的界面过场，不在他们的形态目录里。
 *   · 装饰层：3D 椭圆弧（前后两半、背后那半被身体挡住）+ 色轮渐变、爆裂粒子（带景深雾）、彗星丝带（decor.ts）；
 *   · 8 种造型（skins.ts，解析构造的，不是量的）+ 造型之间 0.45s 的 morph，只在 baseBody 形态上生效；
 *   · 12 色色板（skins.ts 原样）；
 *   · 眼睛贴形修正表（eyefit.ts）：造型不是圆时眼睛会被边缘啃掉，bloub 预先解一张位移表、运行时只插值。
 *     他们在模块加载时整张建；我们按造型懒建（第一次用到哪个造型才解它那一行），
 *     因为顶栏那颗球默认是圆，没必要让每次打开画布都先解 8 份。
 *   · 每个形态的 duration / minDuration（最短多久才不会被剪断：orbit 2.5、burst 2.4、comet 2.4、alert 2）。
 * 36px 下彩环线宽 0.05R ≈ 0.6px，发丝一样细，但看得见 —— 上一版以「20px 下看不见」为由没搬，那时是 20px。
 *
 * 这个文件不是 String.raw 模板串，是普通 TS：编译后的 JS 文本由 page.ts 拼进 CANVAS_JS 前面
 * （同 BILLING_JS 那条路），所以**这里能随便写反引号**，而 canvas.ts / page.ts 那边调它只能用它挂到
 * window 上的名字（`PopMascot`）。
 *
 * 状态怎么映射到我们的 Agent：**每位助手在后台助手页各配一套**（用户 2026-09-23 拍板），
 * 十三个时机各挑一个形态、待机 / 出文字 / 完成 / 失败 / 停下再挑表情。时机表和默认值是文件末尾的 MASCOT_TRIGGERS
 * （默认 = 这之前写死在 canvas.ts 里的那套映射，一个没改），后台助手页和画布都读它、都用 mascotConfig 解析，
 * 免得两边各记一份默认、哪天改了一边。工具归到哪个时机仍在 canvas.ts（那是 Agent 的事，不是球的事）。
 */

const TAU = Math.PI * 2
const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const r2 = (v: number) => Math.round(v * 100) / 100
const deg = (d: number) => (d * Math.PI) / 180

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
const easeOutQuint = (t: number) => 1 - (1 - t) ** 5

/** 周期噪声：在 period 上无缝循环，给视线漂移用 */
function loopNoise(t: number, period: number, seed = 0): number {
  const p = (t / period) * TAU
  return 0.55 * Math.sin(p + seed) + 0.3 * Math.sin(2 * p + seed * 1.7 + 1.1) + 0.15 * Math.sin(3 * p + seed * 2.3 + 2.4)
}

/** mulberry32：确定性随机，同一个种子每次同一串 */
function createRng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------------------------------------------------------------- 轮廓（径向剖面，64 点）

const N = 64
const ANGLES = Array.from({ length: N }, (_, i) => (i / N) * TAU)
const COS = ANGLES.map(Math.cos)
const SIN = ANGLES.map(Math.sin)

/** 三副轮廓（bloub profiles.ts 原样） */
const PROFILES: Record<string, number[]> = {
  egg: [0.8369,0.8424,0.8497,0.8585,0.8674,0.8775,0.8878,0.8983,0.9089,0.9185,0.9288,0.9374,0.9445,0.9504,0.9543,0.9559,0.9555,0.9519,0.9466,0.9389,0.9302,0.9193,0.9085,0.8969,0.8852,0.8734,0.8625,0.8513,0.8411,0.8325,0.8243,0.8179,0.8137,0.8112,0.8102,0.8128,0.8178,0.8262,0.8374,0.8518,0.8702,0.8922,0.9169,0.9446,0.9741,1.0023,1.0267,1.0433,1.0481,1.0393,1.0216,0.9970,0.9697,0.9418,0.9169,0.8949,0.8760,0.8604,0.8490,0.8394,0.8337,0.8314,0.8305,0.8326],
  hexagon: [0.9210,0.9282,0.9441,0.9706,0.9984,1.0059,0.9896,0.9562,0.9290,0.9124,0.9047,0.9058,0.9157,0.9349,0.9642,0.9873,0.9882,0.9665,0.9336,0.9105,0.8968,0.8918,0.8955,0.9080,0.9293,0.9611,0.9820,0.9812,0.9590,0.9282,0.9089,0.8978,0.8964,0.9026,0.9189,0.9439,0.9778,0.9990,0.9964,0.9713,0.9439,0.9274,0.9196,0.9206,0.9308,0.9502,0.9799,1.0121,1.0226,1.0071,0.9752,0.9510,0.9366,0.9316,0.9351,0.9485,0.9711,1.0026,1.0213,1.0155,0.9863,0.9547,0.9347,0.9232],
  triangle: [0.7819,0.8211,0.8747,0.9440,1.0223,1.0960,1.1401,1.1340,1.0808,1.0047,0.9265,0.8603,0.8104,0.7730,0.7450,0.7273,0.7151,0.7118,0.7148,0.7245,0.7427,0.7680,0.8037,0.8518,0.9148,0.9876,1.0583,1.1073,1.1109,1.0667,0.9940,0.9164,0.8482,0.7948,0.7555,0.7261,0.7056,0.6925,0.6859,0.6869,0.6938,0.7084,0.7305,0.7615,0.8040,0.8595,0.9311,1.0092,1.0791,1.1171,1.1054,1.0501,0.9779,0.9050,0.8450,0.7990,0.7656,0.7413,0.7258,0.7160,0.7146,0.7204,0.7330,0.7528],
}

interface Silhouette { radii: number[]; rot: number; cx: number; cy: number; sx: number; sy: number }
interface Pt { x: number; y: number }

const circle = (radius: number, pose: Partial<Silhouette> = {}): Silhouette =>
  ({ radii: new Array(N).fill(radius), rot: 0, cx: 0, cy: 0, sx: 1, sy: 1, ...pose })
const profile = (name: string, pose: Partial<Silhouette> = {}): Silhouette =>
  ({ radii: [...PROFILES[name]!], rot: 0, cx: 0, cy: 0, sx: 1, sy: 1, ...pose })

function blendSil(a: Silhouette, b: Silhouette, t: number): Silhouette {
  const radii = new Array<number>(N)
  for (let i = 0; i < N; i++) radii[i] = lerp(a.radii[i] ?? 1, b.radii[i] ?? 1, t)
  let dRot = b.rot - a.rot
  while (dRot > Math.PI) dRot -= TAU
  while (dRot < -Math.PI) dRot += TAU
  return { radii, rot: a.rot + dRot * t, cx: lerp(a.cx, b.cx, t), cy: lerp(a.cy, b.cy, t), sx: lerp(a.sx, b.sx, t), sy: lerp(a.sy, b.sy, t) }
}

function toPoints(s: Silhouette, scale: number, out: Pt[]): Pt[] {
  const cr = Math.cos(s.rot), sr = Math.sin(s.rot)
  for (let i = 0; i < N; i++) {
    const r = s.radii[i] ?? 1
    const x = r * COS[i]!, y = r * SIN[i]!
    const rx = x * cr - y * sr, ry = x * sr + y * cr
    const p = out[i] ?? { x: 0, y: 0 }
    p.x = (rx * s.sx + s.cx) * scale
    p.y = (ry * s.sy + s.cy) * scale
    out[i] = p
  }
  out.length = N
  return out
}

/** 闭合 Catmull-Rom → 三次曲线 path */
function closedPath(pts: Pt[], tension = 1 / 6): string {
  const n = pts.length
  const f = pts[0]!
  let d = `M${r2(f.x)} ${r2(f.y)}`
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n]!, p1 = pts[i]!, p2 = pts[(i + 1) % n]!, p3 = pts[(i + 2) % n]!
    d += `C${r2(p1.x + (p2.x - p0.x) * tension)} ${r2(p1.y + (p2.y - p0.y) * tension)} ${r2(p2.x - (p3.x - p1.x) * tension)} ${r2(p2.y - (p3.y - p1.y) * tension)} ${r2(p2.x)} ${r2(p2.y)}`
  }
  return d + 'Z'
}

/** 某方向上的轮廓半径（把贴在球面上的东西按真实边缘收回来） */
function radiusAtAngle(radii: number[], angle: number): number {
  const t = ((((angle / TAU) % 1) + 1) % 1) * N
  const i = Math.floor(t)
  return lerp(radii[i % N] ?? 1, radii[(i + 1) % N] ?? 1, t - i)
}

/** 胶囊（体育场形），原点居中：眼睛的精确形状 */
function capsulePath(w: number, h: number): string {
  const hw = Math.max(w, 0.01) / 2, hh = Math.max(h, 0.01) / 2, r = Math.min(hw, hh)
  return `M${r2(-hw)} ${r2(-hh + r)}A${r2(r)} ${r2(r)} 0 0 1 ${r2(-hw + r)} ${r2(-hh)}L${r2(hw - r)} ${r2(-hh)}A${r2(r)} ${r2(r)} 0 0 1 ${r2(hw)} ${r2(-hh + r)}L${r2(hw)} ${r2(hh - r)}A${r2(r)} ${r2(r)} 0 0 1 ${r2(hw - r)} ${r2(hh)}L${r2(-hw + r)} ${r2(hh)}A${r2(r)} ${r2(r)} 0 0 1 ${r2(-hw)} ${r2(hh - r)}Z`
}

// ---------------------------------------------------------------- 脸（眼睛在球面上）

/** 半开 15.46°、眼 0.186×0.412、静止朝向 */
const EYE_SPLIT = 15.46
const EYE_W = 0.186
const EYE_H = 0.412
interface Gaze { yaw: number; pitch: number; roll: number }
const REST_GAZE: Gaze = { yaw: 28.49, pitch: 28.62, roll: -13 }

type V3 = [number, number, number]
function spin3(u: V3, v: V3, a: number): [V3, V3] {
  const c = Math.cos(a), s = Math.sin(a)
  return [[u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s], [v[0] * c - u[0] * s, v[1] * c - u[1] * s, v[2] * c - u[2] * s]]
}
interface EyePose { x: number; y: number; a: number; b: number; c: number; d: number; depth: number }
/** 头的正交投影朝向 → 两只眼在屏幕上的位置和切平面基（0 内眼，1 外眼） */
function eyePoses(g: Gaze, scale: number, split: number): [EyePose, EyePose] {
  let f: V3 = [0, 0, 1], right: V3 = [1, 0, 0], down: V3 = [0, 1, 0]
  ;[f, right] = spin3(f, right, deg(g.yaw))
  ;[down, f] = spin3(down, f, deg(g.pitch))
  ;[right, down] = spin3(right, down, deg(g.roll))
  const build = (side: number): EyePose => {
    const [ef, er] = spin3(f, right, deg(split * side))
    return { x: ef[0] * scale, y: ef[1] * scale, a: er[0], b: er[1], c: down[0], d: down[1], depth: ef[2] }
  }
  return [build(-1), build(1)]
}

/** 眨眼日程：预抽好的确定性序列（1.9–4.6s 一次，18% 双眨），0.18s 一眨 */
const BLINKS: number[] = (() => {
  const rng = createRng(0x5eed)
  const out: number[] = []
  let t = 1.4
  while (t < 900) {
    out.push(t)
    t += 1.9 + rng() * 2.7
    if (rng() < 0.18) { out.push(t); t += 0.24 }
  }
  return out
})()
const BLINK_DUR = 0.18
function blinkLid(t: number): number {
  for (const start of BLINKS) {
    if (t < start) break
    const k = (t - start) / BLINK_DUR
    if (k >= 0 && k <= 1) return k < 0.45 ? 1 - k / 0.45 : (k - 0.45) / 0.55
  }
  return 1
}
/** 眨眼是屏幕竖向压扁到 0.35 左右 */
const blinkScale = (lid: number) => 0.06 + 0.94 * clamp(lid)

/** 静止时的活气：视线慢漂、眨眼、微呼吸。纯时间函数 */
function liveliness(t: number, wander: number, blink: boolean) {
  return {
    dYaw: (loopNoise(t, 11.3, 0.4) * 5.5 + loopNoise(t, 3.7, 2.1) * 1.6) * wander,
    dPitch: (loopNoise(t, 9.1, 1.3) * 4.2 + loopNoise(t, 4.3, 0.7) * 1.3) * wander,
    dRoll: loopNoise(t, 13.7, 3.2) * 2.2 * wander,
    lid: blink ? blinkLid(t) : 1,
    driftX: loopNoise(t, 7.9, 1.9) * 0.006,
    driftY: loopNoise(t, 5.3, 0.3) * 0.007,
    breath: 1 + Math.sin((t / 3.4) * TAU) * 0.005,
  }
}

// ---------------------------------------------------------------- 表情（静止脸的替换）

interface EyeCfg { w: number; h: number; open: number; tilt: number }
interface Expression { id: string; gaze: Gaze; split: number; eyes: [EyeCfg, EyeCfg] }
const eyeCfg = (w: number, h: number, tilt = 0, open = 1): EyeCfg => ({ w, h, tilt, open })
const pairCfg = (w: number, h: number, tilt = 0, open = 1): [EyeCfg, EyeCfg] => [eyeCfg(w, h, tilt, open), eyeCfg(w, h, -tilt, open)]

/** bloub expressions.ts 原样（我们只用得着的那几个也全搬，方便以后换） */
const EXPRESSIONS: Record<string, Expression> = {
  neutre: { id: 'neutre', gaze: { ...REST_GAZE }, split: EYE_SPLIT, eyes: [eyeCfg(EYE_W, EYE_H), eyeCfg(EYE_W, EYE_H)] },
  attentif: { id: 'attentif', gaze: { yaw: 4, pitch: 5, roll: -4 }, split: 16, eyes: pairCfg(0.21, 0.44) },
  surpris: { id: 'surpris', gaze: { yaw: 3, pitch: -3, roll: 0 }, split: 19, eyes: pairCfg(0.45, 0.47) },
  excite: { id: 'excite', gaze: { yaw: 6, pitch: -14, roll: 0 }, split: 19.5, eyes: pairCfg(0.4, 0.56, -10) },
  heureux: { id: 'heureux', gaze: { yaw: 5, pitch: 9, roll: 0 }, split: 17, eyes: pairCfg(0.27, 0.17, 14) },
  hilare: { id: 'hilare', gaze: { yaw: 4, pitch: 14, roll: 0 }, split: 18, eyes: pairCfg(0.34, 0.13, 20) },
  colere: { id: 'colere', gaze: { yaw: 3, pitch: 7, roll: 0 }, split: 17, eyes: pairCfg(0.34, 0.15, 30) },
  triste: { id: 'triste', gaze: { yaw: 3, pitch: -13, roll: 0 }, split: 16, eyes: pairCfg(0.22, 0.4, -28) },
  effraye: { id: 'effraye', gaze: { yaw: 2, pitch: -20, roll: 0 }, split: 20.5, eyes: pairCfg(0.4, 0.6) },
  mefiant: { id: 'mefiant', gaze: { yaw: 12, pitch: 6, roll: -6 }, split: 16, eyes: [eyeCfg(0.21, 0.4), eyeCfg(0.22, 0.15)] },
  confus: { id: 'confus', gaze: { yaw: -14, pitch: 3, roll: 8 }, split: 16.5, eyes: [eyeCfg(0.2, 0.44, -18), eyeCfg(0.28, 0.17, 14)] },
  curieux: { id: 'curieux', gaze: { yaw: 16, pitch: -9, roll: -15 }, split: 16.5, eyes: [eyeCfg(0.24, 0.46, -8), eyeCfg(0.2, 0.38, -8)] },
  fier: { id: 'fier', gaze: { yaw: 5, pitch: 17, roll: 0 }, split: 17, eyes: pairCfg(0.3, 0.15, 18) },
  timide: { id: 'timide', gaze: { yaw: -19, pitch: -14, roll: -7 }, split: 14, eyes: pairCfg(0.17, 0.3) },
  blase: { id: 'blase', gaze: { yaw: -22, pitch: 2, roll: 0 }, split: 16, eyes: pairCfg(0.3, 0.12) },
  somnolent: { id: 'somnolent', gaze: { yaw: 6, pitch: -9, roll: -3 }, split: 16, eyes: pairCfg(0.2, 0.42, 0, 0.42) },
}
const lerpEye = (a: EyeCfg, b: EyeCfg, t: number): EyeCfg => ({ w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t), tilt: lerp(a.tilt, b.tilt, t), open: lerp(a.open, b.open, t) })
function blendExpr(a: Expression, b: Expression, t: number): Expression {
  return {
    id: b.id,
    gaze: { yaw: lerp(a.gaze.yaw, b.gaze.yaw, t), pitch: lerp(a.gaze.pitch, b.gaze.pitch, t), roll: lerp(a.gaze.roll, b.gaze.roll, t) },
    split: lerp(a.split, b.split, t),
    eyes: [lerpEye(a.eyes[0], b.eyes[0], t), lerpEye(a.eyes[1], b.eyes[1], t)],
  }
}

// ---------------------------------------------------------------- 造型（skins.ts：解析构造的，不是量的）

/** 射线法：多边形（按 cx,cy 看）在每个采样角上的外缘半径 */
function profileFromPolygon(poly: Pt[], cx: number, cy: number): number[] {
  const radii = new Array<number>(N).fill(0)
  const n = poly.length
  for (let k = 0; k < N; k++) {
    const dx = COS[k]!, dy = SIN[k]!
    let best = 0
    for (let i = 0; i < n; i++) {
      const a = poly[i]!, b = poly[(i + 1) % n]!
      const ex = b.x - a.x, ey = b.y - a.y
      const den = dx * ey - dy * ex
      if (Math.abs(den) < 1e-9) continue
      const px = a.x - cx, py = a.y - cy
      const t = (px * ey - py * ex) / den
      const u = (px * dy - py * dx) / den
      if (t > best && u >= 0 && u <= 1) best = t
    }
    radii[k] = best
  }
  return radii
}

/** 两个圆的凸包（外公切线 + 两段弧） */
function hullOfCircles(x1: number, y1: number, r1: number, x2: number, y2: number, r2v: number, steps = 96): Pt[] {
  const dx = x2 - x1, dy = y2 - y1
  const dist = Math.hypot(dx, dy) || 1e-6
  const baseA = Math.atan2(dy, dx)
  const spread = Math.acos(Math.max(-1, Math.min(1, (r1 - r2v) / dist)))
  const pts: Pt[] = []
  for (let i = 0; i <= steps / 2; i++) {
    const a = baseA + spread + ((TAU - 2 * spread) * i) / (steps / 2)
    pts.push({ x: x1 + Math.cos(a) * r1, y: y1 + Math.sin(a) * r1 })
  }
  for (let i = 0; i <= steps / 2; i++) {
    const a = baseA - spread + (2 * spread * i) / (steps / 2)
    pts.push({ x: x2 + Math.cos(a) * r2v, y: y2 + Math.sin(a) * r2v })
  }
  return pts
}

function superellipseProfile(n: number, sx = 1, sy = 1): number[] {
  return ANGLES.map((_, i) => (Math.abs(COS[i]! / sx) ** n + Math.abs(SIN[i]! / sy) ** n) ** (-1 / n))
}

function unionOfCirclesProfile(circles: Array<{ x: number; y: number; r: number }>): number[] {
  const out = new Array<number>(N).fill(0)
  for (let i = 0; i < N; i++) {
    const dx = COS[i]!, dy = SIN[i]!
    let best = 0
    for (const c of circles) {
      const b = dx * c.x + dy * c.y
      const disc = b * b - (c.x * c.x + c.y * c.y - c.r * c.r)
      if (disc < 0) continue
      const t = b + Math.sqrt(disc)
      if (t > best) best = t
    }
    out[i] = best
  }
  return out
}

function roundedPolygon(verts: Pt[], rc: number, arcSteps = 10): Pt[] {
  const n = verts.length
  const out: Pt[] = []
  const normal = (a: Pt, b: Pt) => {
    const dx = b.x - a.x, dy = b.y - a.y
    const len = Math.hypot(dx, dy) || 1
    return Math.atan2(-dx / len, dy / len)
  }
  for (let i = 0; i < n; i++) {
    const prev = verts[(i - 1 + n) % n]!, cur = verts[i]!, next = verts[(i + 1) % n]!
    const a0 = normal(prev, cur), a1 = normal(cur, next)
    let d = a1 - a0
    while (d > Math.PI) d -= TAU
    while (d < -Math.PI) d += TAU
    for (let k = 0; k <= arcSteps; k++) {
      const a = a0 + (d * k) / arcSteps
      out.push({ x: cur.x + Math.cos(a) * rc, y: cur.y + Math.sin(a) * rc })
    }
  }
  return out
}

function regularPolygonProfile(sides: number, radius: number, rc: number, rotationDeg = 0): number[] {
  const rot = deg(rotationDeg)
  const verts = Array.from({ length: sides }, (_, i) => {
    const a = rot + (i / sides) * TAU
    return { x: Math.cos(a) * (radius - rc), y: Math.sin(a) * (radius - rc) }
  })
  return profileFromPolygon(roundedPolygon(verts, rc), 0, 0)
}

function polyPath(pts: Pt[], scale = 1): string {
  let d = ''
  for (let i = 0; i < pts.length; i++) d += `${i === 0 ? 'M' : 'L'}${r2(pts[i]!.x * scale)} ${r2(pts[i]!.y * scale)}`
  return d + 'Z'
}

/** 把最大半径拉到 max，让各造型看着一样重 */
function normalize(radii: number[], max = 1): number[] {
  const peak = Math.max(...radii)
  return peak <= 0 ? radii : radii.map((r) => (r * max) / peak)
}

const SHAPES: Array<{ id: string; radii: number[] }> = [
  { id: 'cercle', radii: new Array(N).fill(1) },
  { id: 'galet', radii: normalize(ANGLES.map((a) => 1 + 0.075 * Math.cos(2 * a + 0.5) + 0.035 * Math.cos(3 * a + 2.1)), 1.02) },
  // 1.15 不是 1.02：超椭圆的最大半径在对角线上，按它归一会显得比圆小（bloub 原注）
  { id: 'squircle', radii: normalize(superellipseProfile(4.2), 1.15) },
  { id: 'capsule', radii: profileFromPolygon(hullOfCircles(-0.42, 0, 0.62, 0.42, 0, 0.62), 0, 0) },
  { id: 'triangle', radii: regularPolygonProfile(3, 1.12, 0.34, -90) },
  { id: 'hexagone', radii: regularPolygonProfile(6, 1.04, 0.26, 0) },
  { id: 'nuage', radii: normalize(unionOfCirclesProfile([{ x: -0.44, y: 0.2, r: 0.54 }, { x: 0.46, y: 0.2, r: 0.5 }, { x: 0.02, y: 0.3, r: 0.6 }, { x: -0.24, y: -0.3, r: 0.48 }, { x: 0.3, y: -0.24, r: 0.44 }]), 1.02) },
  { id: 'goutte', radii: normalize(profileFromPolygon(hullOfCircles(0, 0.28, 0.66, 0, -0.96, 0.05), 0, 0), 1.04) },
]
const SHAPE_BY_ID = new Map(SHAPES.map((s) => [s.id, s]))

/** bloub 定制器的 12 色，原样 */
const COLORS: Array<{ id: string; hex: string }> = [
  { id: 'encre', hex: '#0a0a0c' }, { id: 'brun', hex: '#8b5e3c' }, { id: 'rouge', hex: '#e8483f' },
  { id: 'orange', hex: '#f08a24' }, { id: 'ambre', hex: '#f0b429' }, { id: 'vert', hex: '#3ecf8e' },
  { id: 'turquoise', hex: '#2fbfa0' }, { id: 'bleu', hex: '#3b93f0' }, { id: 'violet', hex: '#8b5cf6' },
  { id: 'rose', hex: '#e152b0' }, { id: 'gris', hex: '#a3a3a3' }, { id: 'creme', hex: '#f1efe9' },
]

/** 两色混合：爆裂粒子的景深雾（越深越融进底色） */
/*
 * 眼睛的颜色。bloub 的眼睛是身体上挖的洞，洞里填的是 paper（页面底色）；它的页面是浅色的 #f9f9f9，
 * 所以十二色里每一色都是白眼睛。我们的面板是深色的，照搬 paper 的话黑身体上就成了灰眼睛
 * （用户 2026-09-23 指出）。所以眼睛单独取色：一律用 bloub 那个 #f9f9f9，
 * 只有浅色身体（相对亮度 > 0.6，即我们默认的白球和奶油白）改用深色底，否则白眼睛在白球上就没了。
 * 按这条线，灰色 #a3a3a3 ≈ 0.37、琥珀 ≈ 0.5，都还是白眼睛，跟 bloub 的选择器一致。
 */
const EYE_LIGHT = '#f9f9f9'
function eyeOf(ink: string, paper: string): string {
  const v = parseInt(ink.slice(1), 16)
  if (!/^#[0-9a-fA-F]{6}$/.test(ink)) return paper
  const lin = (c: number) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4) }
  const L = 0.2126 * lin((v >> 16) & 255) + 0.7152 * lin((v >> 8) & 255) + 0.0722 * lin(v & 255)
  return L > 0.6 ? paper : EYE_LIGHT
}

function mixHex(from: string, to: string, t: number): string {
  const parse = (h: string) => { const v = parseInt(h.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255] }
  const a = parse(from), b = parse(to)
  return '#' + a.map((x, i) => Math.round(x + (b[i]! - x) * t).toString(16).padStart(2, '0')).join('')
}

// ---------------------------------------------------------------- 装饰（decor.ts：彩环、粒子、彗星）

/** 彩环不是纯色：整圈色相轮、亮度恒定，沿线渐变。量的：S 45–62%、L 50–67% */
function wheel(hue: number, s = 0.55, l = 0.62): string {
  const h = ((hue % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  const hex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

interface ArcSeed { a: number; k: number; tilt: number; speed: number; phase: number; sweep: number; hue: number; hueSpan: number; width: number; cx: number; cy: number }
interface ArcSpec { id: string; seed: ArcSeed; t: number; opacity: number }
interface ArcRender { id: string; front: string; back: string; width: number; opacity: number; grad: { x1: number; y1: number; x2: number; y2: number; stops: string[] } }

/** 3D 倾斜圆的正交投影；z<0 那半画在身体后面，被身体挡住 —— 靠这个才读得出是「环绕」不是平面画 */
function arcRender(seed: ArcSeed, t: number, scale: number, id: string, opacity = 1): ArcRender {
  const spin = seed.phase + t * seed.speed * TAU
  const cu = Math.cos(seed.tilt), su = Math.sin(seed.tilt)
  const kz = Math.sqrt(Math.max(0, 1 - seed.k * seed.k))
  const M = 64
  const span = seed.sweep * TAU
  let front = '', back = ''
  let prev: boolean | null = null
  for (let i = 0; i <= M; i++) {
    const th = spin + (i / M) * span
    const ct = Math.cos(th), st = Math.sin(th)
    const x = seed.a * (ct * cu + st * -su * seed.k) + seed.cx
    const y = seed.a * (ct * su + st * cu * seed.k) + seed.cy
    const z = seed.a * st * kz
    const behind = z < 0
    const cmd = behind !== prev ? 'M' : 'L'
    const seg = `${cmd}${r2(x * scale)} ${r2(y * scale)}`
    if (behind) back += seg
    else front += seg
    prev = behind
  }
  const gx = Math.cos(seed.tilt) * seed.a * scale, gy = Math.sin(seed.tilt) * seed.a * scale
  return {
    id, front, back, width: seed.width * scale, opacity,
    grad: { x1: r2(seed.cx * scale - gx), y1: r2(seed.cy * scale - gy), x2: r2(seed.cx * scale + gx), y2: r2(seed.cy * scale + gy), stops: [wheel(seed.hue), wheel(seed.hue + seed.hueSpan * 0.5), wheel(seed.hue + seed.hueSpan)] },
  }
}

/** 6 道环：半长轴 1.30–1.40、扁率 ≤0.45、线宽 ~0.055、约 3.3 圈/秒 */
const RING_RNG = createRng(0xa11ce)
const RINGS: ArcSeed[] = Array.from({ length: 6 }, (_, i) => ({
  a: 1.3 + RING_RNG() * 0.1, k: 0.05 + RING_RNG() * 0.4, tilt: (i / 6) * Math.PI + RING_RNG() * 0.5,
  speed: 3 + RING_RNG() * 0.7, phase: RING_RNG() * TAU, sweep: 0.6 + RING_RNG() * 0.25,
  hue: (i * 360) / 6 + RING_RNG() * 30, hueSpan: 60 + RING_RNG() * 60, width: 0.05 + RING_RNG() * 0.012, cx: 0, cy: 0.1,
}))
/** 播放态扫过三角的那束嵌套弧 */
const SWOOSH: ArcSeed[] = Array.from({ length: 4 }, (_, i) => ({
  a: 0.78 + i * 0.2, k: 0.05 + i * 0.02, tilt: -0.62 + i * 0.05, speed: 0.3, phase: 0.06 * i,
  sweep: 0.4, hue: 95 + i * 62, hueSpan: 100, width: 0.05, cx: 0, cy: -0.12,
}))

/** 5 颗粒子，每 0.2s 生一颗、活 0.55s，螺旋着被核吸进去（半径每帧 ×0.75，角度 +100°/s） */
const P_RNG = createRng(0xbeef)
const PARTICLES = Array.from({ length: 5 }, (_, i) => ({ birth: i * 0.2, angle: P_RNG() * TAU, rho: 0.58 + P_RNG() * 0.18 }))
function particles(t: number): Dot[] {
  const out: Dot[] = []
  for (const p of PARTICLES) {
    const u = t - p.birth
    if (u < 0 || u > 0.62) continue
    const rho = p.rho * Math.pow(0.75, u * 10)
    const a = p.angle + deg(u * 100)
    out.push({ x: Math.cos(a) * rho, y: Math.sin(a) * rho, r: 0.04 + 0.028 * clamp(u / 0.55), depth: clamp(1 - rho / 0.8), opacity: clamp(u / 0.06) * clamp((0.62 - u) / 0.08) })
  }
  return out
}

/** 彗星：点不动，是尾巴绕着它转。椭圆 a 0.85 / b 0.15、长轴 +34°、4 条丝带、约 210°/s */
const COMET_RNG = createRng(0xc0e7)
const COMET_RIBBONS: ArcSeed[] = Array.from({ length: 4 }, (_, i) => {
  const d = i - 1.5
  return {
    a: 0.85 * (1 + d * 0.03), k: (0.15 / 0.85) * (1 + d * 0.16), tilt: deg(34) + d * 0.035,
    speed: 210 / 360, phase: -i * 0.045 + COMET_RNG() * 0.012, sweep: 0.34,
    hue: i * 85 + COMET_RNG() * 20, hueSpan: 80, width: 0.095, cx: 0, cy: 0,
  }
})
const COMET_DOT = 0.129

// ---------------------------------------------------------------- 状态（形态）

/** depth：景深雾（0 融进底色、1 是球色）；d：非圆形状（「!」的点是水滴），给了就不用 r 画 */
interface Dot { x: number; y: number; r: number; opacity: number; depth?: number; d?: string; rot?: number }
interface Pose {
  sil: Silhouette; offX: number; offY: number; gaze: Gaze; split: number
  eyes: [EyeCfg, EyeCfg]; eyeAlpha: number; bodyAlpha: number; dots: Dot[]; arcs: ArcSpec[]
  notif: { x: number; y: number; r: number; notch: number } | null
  /** true = 装饰画在身体后面（爆裂粒子） */
  dotsBehind: boolean
}
/**
 * duration：整段播完要多久；minDuration：再短就会被剪断（「!」回不来、身体还散着），
 * 是从 pose 里的常数读出来的，不是挑的。没有 = 循环态，多长都行。
 * baseBody：身体是「静止球」，可被造型替换；baseFace：脸是静止脸，可被表情替换（只有 idle）。
 */
interface StateDef { id: string; duration: number; minDuration?: number; morph: number; blinkIn: boolean; baseBody: boolean; baseFace: boolean; pose(t: number): Pose }

function base(over: Partial<Pose> = {}): Pose {
  return { sil: circle(1), offX: 0, offY: 0, gaze: { ...REST_GAZE }, split: EYE_SPLIT, eyes: pairCfg(EYE_W, EYE_H), eyeAlpha: 1, bodyAlpha: 1, dots: [], arcs: [], notif: null, dotsBehind: false, ...over }
}

/** 三点：x −0.557 / −0.013 / +0.532，r 0.165，脉冲峰 ×1.25 */
const DOT_X = [-0.557, -0.013, 0.532]
const DOT_R = 0.165
const DOT_PEAK = 1.25
function dotPulse(t: number, i: number): number {
  const p = ((((t - i * 0.5) / 1.5) % 1) + 1) % 1
  return clamp((p < 0.5 ? 0.5 - 0.5 * Math.cos(p * TAU) : 0) * 2)
}
/** 通知点：贴在圆周 −42°，r 0.15，pop 到 1.14；缺口边距 0.054 */
const NOTIF_ANGLE = -42, NOTIF_DIST = 1.003, NOTIF_R = 0.15, NOTIF_POP = 1.14, NOTIF_MARGIN = 0.054
/** 三角形不自转：中心绕原点画半径 0.213 的圆（量的） */
const TRI_ORBIT = 0.213
const spinningTriangle = (rot: number): Silhouette => profile('triangle', { rot, cx: -TRI_ORBIT * Math.sin(rot), cy: TRI_ORBIT * Math.cos(rot) })

/** 「!」竖直那一杠：两圆凸包，上 (0,−0.505) r 0.132、下 (0,0.130) r 0.075，上粗下细 1.76 倍 */
const BAR_UPRIGHT_CY = -0.1875
const BAR_UPRIGHT = profileFromPolygon(hullOfCircles(0, -0.505, 0.132, 0, 0.13, 0.075), 0, BAR_UPRIGHT_CY)
/** 「!」斜体那一杠：纯胶囊，宽 0.269、长 0.776 */
const BAR_ITALIC = profileFromPolygon(hullOfCircles(0, -0.2535, 0.1345, 0, 0.2535, 0.1345), 0, 0)
/** 斜体「!」的点是水滴：圆头 r 0.118 朝杠、尖头朝外，长 0.300 */
const TEAR = polyPath(hullOfCircles(0, 0, 0.118, 0, 0.172, 0.012))

const STATES: StateDef[] = [
  { id: 'idle', duration: 2.4, morph: 0.45, blinkIn: false, baseBody: true, baseFace: true, pose: () => base() },
  {
    id: 'thinking', duration: 2.6, morph: 0.4, blinkIn: true, baseBody: false, baseFace: false,
    pose: (t) => {
      const mid = dotPulse(t, 1)
      const emerge = 0.3 + 0.7 * easeOutCubic(clamp(t / 0.3))
      return base({
        sil: circle(DOT_R * (1 + (DOT_PEAK - 1) * mid), { cx: DOT_X[1]! }),
        eyeAlpha: 0,
        dots: [0, 2].map((i) => { const k = dotPulse(t, i); return { x: DOT_X[i]! * emerge, y: 0, r: DOT_R * (1 + (DOT_PEAK - 1) * k), opacity: 0.55 + 0.45 * k } }),
      })
    },
  },
  {
    id: 'wink', duration: 1.6, morph: 0.3, blinkIn: true, baseBody: true, baseFace: false,
    pose: () => base({ gaze: { yaw: -5.37, pitch: 4.55, roll: 6.7 }, split: 16.25, eyes: [eyeCfg(0.236, 0.464), eyeCfg(0.447, 0.089)] }),
  },
  {
    id: 'wide', duration: 1.8, morph: 0.55, blinkIn: true, baseBody: true, baseFace: false,
    pose: () => base({ gaze: { yaw: 6.92, pitch: -21.96, roll: 11.6 }, split: 18.43, eyes: pairCfg(0.356, 0.875) }),
  },
  {
    // 「!」在 1.6 + 0.4 回到原位
    id: 'alert', duration: 2.4, minDuration: 2, morph: 0.45, blinkIn: false, baseBody: false, baseFace: false,
    pose: (t) => {
      const p = clamp(t / 1.5)
      const travel = easeInOutCubic(p) * 0.82 - 0.087
      const back = t > 1.6 ? clamp((t - 1.6) / 0.4) : 0
      const x = travel * (1 - back) + 0.1 * back
      const buzz = Math.sin(t * 2.5 * TAU) * 0.005
      const tilt = deg(17.7)
      return base({
        sil: { radii: [...BAR_ITALIC], rot: tilt, cx: x, cy: -0.325 - buzz, sx: 1, sy: 1 },
        eyeAlpha: 0,
        dots: [{ x: x - Math.sin(tilt) * 0.58, y: -0.325 + Math.cos(tilt) * 0.58 + buzz * 2.8, r: 0.118, d: TEAR, rot: 17.7, opacity: 1 }],
      })
    },
  },
  {
    id: 'notify', duration: 2.2, morph: 0.5, blinkIn: true, baseBody: true, baseFace: false,
    pose: (t) => {
      const p = clamp(t / 0.45)
      const pop = 1 + (NOTIF_POP - 1) * Math.sin(p * Math.PI) * (1 - p * 0.35)
      const r = NOTIF_R * (p < 1 ? pop : 1)
      const a = deg(NOTIF_ANGLE)
      return base({ gaze: { yaw: -21.94, pitch: -5.82, roll: -12.2 }, split: 18.89, eyes: pairCfg(0.505, 0.498), notif: { x: Math.cos(a) * NOTIF_DIST, y: Math.sin(a) * NOTIF_DIST, r, notch: r + NOTIF_MARGIN } })
    },
  },
  {
    id: 'exclaim', duration: 2, morph: 0.45, blinkIn: false, baseBody: false, baseFace: false,
    pose: () => base({ sil: { radii: [...BAR_UPRIGHT], rot: 0, cx: 0, cy: BAR_UPRIGHT_CY, sx: 1, sy: 1 }, eyeAlpha: 0, dots: [{ x: -0.012, y: 0.526, r: 0.113, opacity: 1 }] }),
  },
  {
    id: 'sleep', duration: 2.4, morph: 0.5, blinkIn: false, baseBody: false, baseFace: false,
    pose: (t) => base({ sil: circle(0.1585, { cy: 0.11 + Math.sin(t * (TAU / 0.6)) * 0.19 }), eyeAlpha: 0 }),
  },
  {
    id: 'egg', duration: 1.8, morph: 0.4, blinkIn: true, baseBody: false, baseFace: false,
    pose: () => base({ sil: profile('egg'), gaze: { yaw: 19.97, pitch: 26.01, roll: -17.1 }, split: 11.07, eyes: pairCfg(0.164, 0.385) }),
  },
  {
    id: 'hexagon', duration: 1.6, morph: 0.4, blinkIn: true, baseBody: false, baseFace: false,
    pose: () => base({ sil: profile('hexagon'), gaze: { yaw: 23.11, pitch: 24.42, roll: -13.3 }, split: 13.37, eyes: pairCfg(0.177, 0.411) }),
  },
  {
    id: 'play', duration: 2, morph: 0.5, blinkIn: true, baseBody: false, baseFace: false,
    pose: (t) => {
      const fade = clamp(t / 0.35) * clamp((2.2 - t) / 0.5)
      return base({
        sil: spinningTriangle(0), gaze: { yaw: 12, pitch: -8, roll: -6 }, split: 15, eyes: pairCfg(0.18, 0.34),
        arcs: SWOOSH.map((s, i) => ({ id: `sw${i}`, seed: { ...s, cx: 0.45 - t * 0.42 }, t, opacity: fade })),
      })
    },
  },
  {
    // 身体在 1.6 + 0.9 才从三角松回球
    id: 'orbit', duration: 3.4, minDuration: 2.5, morph: 0.6, blinkIn: false, baseBody: false, baseFace: false,
    pose: (t) => {
      const ramp = easeInOutCubic(clamp(t / 0.35))
      const rot = -TAU * 1.25 * t * ramp
      const back = easeInOutCubic(clamp((t - 1.6) / 0.9))
      const tri = spinningTriangle(rot)
      const ball = circle(1, { rot })
      const fade = clamp(t / 0.8) * clamp((3.6 - t) / 0.9)
      return base({
        sil: { radii: tri.radii.map((r, i) => r + (ball.radii[i]! - r) * back), rot, cx: tri.cx * (1 - back), cy: tri.cy * (1 - back), sx: 1, sy: 1 },
        gaze: { yaw: REST_GAZE.yaw + Math.sin(t * 6.5) * 65 * (1 - back), pitch: -4 + back * 32, roll: -13 },
        eyes: pairCfg(0.18, 0.34 + back * 0.07),
        arcs: RINGS.map((s, i) => ({ id: `rg${i}`, seed: s, t, opacity: fade * clamp((t - i * 0.13) / 0.3) })),
      })
    },
  },
  {
    // 身体在 1.7 + 0.7 重组
    id: 'burst', duration: 2.6, minDuration: 2.4, morph: 0.4, blinkIn: false, baseBody: false, baseFace: false,
    pose: (t) => {
      const collapse = 1 - 0.834 * easeOutQuint(clamp(t / 0.7))
      const regrow = easeOutQuint(clamp((t - 1.7) / 0.7))
      return base({ sil: circle(collapse + (1 - collapse) * regrow), eyeAlpha: clamp((t - 1.85) / 0.4), dots: particles(t), dotsBehind: true })
    },
  },
  {
    id: 'comet', duration: 2.4, minDuration: 2.4, morph: 0.45, blinkIn: false, baseBody: false, baseFace: false,
    pose: (t) => {
      const collapse = 1 - (1 - COMET_DOT) * easeOutQuint(clamp(t / 0.55))
      const regrow = easeOutQuint(clamp((t - 1.85) / 0.6))
      const fade = clamp((t - 0.15) / 0.25) * clamp((1.95 - t) / 0.3)
      return base({
        sil: circle(collapse + (1 - collapse) * regrow, { cy: Math.sin(clamp(t / 1.7) * Math.PI) * 0.035 }),
        eyeAlpha: clamp((t - 2) / 0.35),
        arcs: COMET_RIBBONS.map((s, i) => ({ id: `cm${i}`, seed: s, t, opacity: fade })),
      })
    },
  },
]
const STATE_BY_ID = new Map(STATES.map((s) => [s.id, s]))

/** 每个形态最好认的那一刻（局部时间）：格子里的静帧就停在这儿（bloub POSES 原样） */
const POSES: Record<string, number> = { idle: 1, thinking: 1.1, wink: 0.8, wide: 0.8, alert: 0.75, notify: 0.9, exclaim: 0.8, sleep: 0.45, egg: 0.8, hexagon: 0.8, play: 0.9, orbit: 1.2, burst: 0.45, comet: 1.15 }

function blendPose(a: Pose, b: Pose, t: number): Pose {
  const out = 1 - t
  return {
    sil: blendSil(a.sil, b.sil, t), offX: lerp(a.offX, b.offX, t), offY: lerp(a.offY, b.offY, t),
    gaze: { yaw: lerp(a.gaze.yaw, b.gaze.yaw, t), pitch: lerp(a.gaze.pitch, b.gaze.pitch, t), roll: lerp(a.gaze.roll, b.gaze.roll, t) },
    split: lerp(a.split, b.split, t),
    eyes: [lerpEye(a.eyes[0], b.eyes[0], t), lerpEye(a.eyes[1], b.eyes[1], t)],
    eyeAlpha: lerp(a.eyeAlpha, b.eyeAlpha, t), bodyAlpha: lerp(a.bodyAlpha, b.bodyAlpha, t),
    dots: [...a.dots.map((d) => ({ ...d, opacity: d.opacity * out })), ...b.dots.map((d) => ({ ...d, opacity: d.opacity * t }))],
    arcs: [...a.arcs.map((r) => ({ ...r, id: `a${r.id}`, opacity: r.opacity * out })), ...b.arcs.map((r) => ({ ...r, id: `b${r.id}`, opacity: r.opacity * t }))],
    notif: t < 0.5 ? a.notif : b.notif,
    dotsBehind: t < 0.5 ? a.dotsBehind : b.dotsBehind,
  }
}

// ---------------------------------------------------------------- 眼睛贴形（eyefit.ts）
/*
 * 眼睛活在球面上，radiusAtAngle 按真实轮廓把**中心**收回来；但眼睛有大小，窄的造型（胶囊、三角、云、水滴）
 * 会把它推到贴边，mask 就从外面把眼睛啃开一个口。bloub 的解法是**预先**解一张位移表，运行时只在表项之间插值：
 * 他们试过七版逐帧求解，全都抖（视线漂移、鼠标、表情 morph 每帧都在动，逐帧解就每帧都变）。
 * 这儿的数（漂移上界、12 个方向、8 次二分、每态 3 个时刻、四角漂移）都照抄。
 */
const FIT_R = 100
const DERIVE_YAW = 5.5 + 1.6, DERIVE_PITCH = 4.2 + 1.3
const FLOTTEMENT = Math.hypot(0.006, 0.007) * FIT_R
interface Visage { gaze: Gaze; split: number; eyes: [EyeCfg, EyeCfg] }
interface Empreinte { x: number; y: number; ax: number; ay: number; r: number; m: [number, number, number, number] }
interface Epreuve { empreintes: Empreinte[]; reference: Empreinte[]; contour: Pt[]; calContour: Pt[] }
interface Off { x: number; y: number }
const NUL: Off = { x: 0, y: 0 }

function empreintes(v: Visage, sil: Silhouette, radii: number[]): Empreinte[] {
  const out: Empreinte[] = []
  const poses = eyePoses(v.gaze, FIT_R, v.split)
  for (let i = 0; i < 2; i++) {
    const e = poses[i]!
    if (e.depth <= 0.02) continue
    const cfg = v.eyes[i]!
    const phi = deg(cfg.tilt), cp = Math.cos(phi), sp = Math.sin(phi)
    const ax = e.a * cp + e.c * sp, ay = e.b * cp + e.d * sp
    const cx = -e.a * sp + e.c * cp, cy = -e.b * sp + e.d * cp
    const hw = Math.max(cfg.w * FIT_R, 0.01) / 2, hh = Math.max(cfg.h * FIT_R, 0.01) / 2
    const r = Math.min(hw, hh)
    const long = hh > hw
    const demi = long ? hh - r : hw - r
    const fit = radiusAtAngle(radii, Math.atan2(e.y, e.x) - sil.rot)
    out.push({ x: e.x * fit, y: e.y * fit, ax: (long ? cx : ax) * demi, ay: (long ? cy : ay) * demi, r, m: [ax, ay, cx, cy] })
  }
  return out
}
function approche(pts: Pt[], x0: number, y0: number, x1: number, y1: number) {
  const sx = x1 - x0, sy = y1 - y0, len2 = sx * sx + sy * sy
  let best = Infinity, vx = 0, vy = 0
  for (const p of pts) {
    let t = len2 > 0 ? ((p.x - x0) * sx + (p.y - y0) * sy) / len2 : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const ex = x0 + t * sx - p.x, ey = y0 + t * sy - p.y
    const d2 = ex * ex + ey * ey
    if (d2 < best) { best = d2; vx = ex; vy = ey }
  }
  const d = Math.sqrt(best)
  return { d, ux: d > 1e-9 ? vx / d : 0, uy: d > 1e-9 ? vy / d : 0 }
}
function pire(pts: Pt[], emps: Empreinte[], tx: number, ty: number): number {
  let marge = Infinity
  for (const e of emps) {
    const x = e.x + tx, y = e.y + ty
    const a = approche(pts, x - e.ax, y - e.ay, x + e.ax, y + e.ay)
    const [m0, m1, m2, m3] = e.m
    const rayon = e.r * Math.hypot(m0 * a.ux + m1 * a.uy, m2 * a.ux + m3 * a.uy) + FLOTTEMENT
    marge = Math.min(marge, a.d - rayon)
  }
  return marge
}
function resous(eps: Epreuve[]): Off {
  if (!eps.length) return NUL
  const marge = (tx: number, ty: number) => { let m = Infinity; for (const ep of eps) m = Math.min(m, pire(ep.contour, ep.empreintes, tx, ty)); return m }
  // 要达到的余量 = 同一张脸在原始（圆）轮廓上本来就有的余量
  let requis = Infinity
  for (const ep of eps) requis = Math.min(requis, pire(ep.calContour, ep.reference, 0, 0))
  let mx = 0, my = 0
  const emps = eps[0]!.empreintes
  for (const e of emps) { mx -= e.x / emps.length; my -= e.y / emps.length }
  const course = Math.max(0.35 * FIT_R, Math.hypot(mx, my) * 1.25)
  requis = Math.min(requis, marge(mx, my))
  const depart = marge(0, 0)
  if (depart >= requis && depart >= 0) return NUL
  const cible = Math.max(requis, 0)
  let bx = 0, by = 0, bn = Infinity, sx = 0, sy = 0, secours = depart
  for (let d = 0; d < 12; d++) {
    const a = (d / 12) * TAU, ux = Math.cos(a), uy = Math.sin(a)
    if (marge(ux * course, uy * course) < cible) {
      for (const k of [0.3, 0.6, 1]) { const m = marge(ux * course * k, uy * course * k); if (m > secours) { secours = m; sx = ux * course * k; sy = uy * course * k } }
      continue
    }
    let lo = 0, hi = course
    for (let i = 0; i < 8; i++) { const mid = (lo + hi) / 2; if (marge(ux * mid, uy * mid) >= cible) hi = mid; else lo = mid }
    if (hi < bn) { bn = hi; bx = ux * hi; by = uy * hi }
  }
  const x = bn === Infinity ? sx : bx, y = bn === Infinity ? sy : by
  return { x: +(x / FIT_R).toFixed(6), y: +(y / FIT_R).toFixed(6) }
}
function decalagePour(def: StateDef, radii: number[], expr: Expression | null): Off {
  const sig = (p: Pose) => JSON.stringify([p.gaze, p.split, p.eyes, p.sil.rot, p.sil.cx, p.sil.cy, p.sil.sx, p.sil.sy])
  const dates = sig(def.pose(0)) === sig(def.pose(def.duration)) ? [0] : [0, def.duration / 2, def.duration]
  const eps: Epreuve[] = []
  for (const t of dates) {
    const pose = def.pose(t)
    const contour = toPoints({ ...pose.sil, radii }, FIT_R, [])
    const calContour = toPoints(pose.sil, FIT_R, [])
    const v: Visage = def.baseFace && expr ? { gaze: expr.gaze, split: expr.split, eyes: expr.eyes } : { gaze: pose.gaze, split: pose.split, eyes: pose.eyes }
    for (const dy of [-DERIVE_YAW, DERIVE_YAW]) for (const dp of [-DERIVE_PITCH, DERIVE_PITCH]) {
      const c: Visage = { ...v, gaze: { yaw: v.gaze.yaw + dy, pitch: v.gaze.pitch + dp, roll: v.gaze.roll } }
      eps.push({ empreintes: empreintes(c, pose.sil, radii), reference: empreintes(c, pose.sil, pose.sil.radii), contour, calContour })
    }
  }
  return resous(eps)
}
/** 按造型懒建：key 是 radii 数组本身（同一个造型永远是同一个数组） */
const DECALAGES = new Map<number[], Map<string, Off>>()
function decalageDesYeux(radii: number[] | null, state: string, expr: string | null): Off {
  if (!radii) return NUL
  let par = DECALAGES.get(radii)
  if (!par) {
    par = new Map()
    for (const def of STATES) {
      if (!def.baseBody) continue
      for (const e of def.baseFace ? [null, ...Object.values(EXPRESSIONS)] : [null]) par.set(`${def.id}|${e?.id ?? ''}`, decalagePour(def, radii, e))
    }
    DECALAGES.set(radii, par)
  }
  return par.get(`${state}|${expr ?? ''}`) ?? par.get(`${state}|`) ?? NUL
}

// ---------------------------------------------------------------- 引擎（无时钟）

/** 外部视线：yaw/pitch 绝对朝向，mix 是外部占多少，wander 是剩多少自动漂移 */
interface Look { yaw: number; pitch: number; mix: number; wander: number }
const NO_LOOK: Look = { yaw: 0, pitch: 0, mix: 0, wander: 1 }
const lerpLook = (a: Look, b: Look, t: number): Look => ({ yaw: lerp(a.yaw, b.yaw, t), pitch: lerp(a.pitch, b.pitch, t), mix: lerp(a.mix, b.mix, t), wander: lerp(a.wander, b.wander, t) })
const lerpOff = (a: Off, b: Off, t: number): Off => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) })

interface RenderedEye { d: string; matrix: string; alpha: number }
interface RenderedDot { x: number; y: number; r: number; opacity: number; depth?: number; d?: string; rot?: number }
interface Frame {
  bodyPath: string; bodyAlpha: number; eyes: RenderedEye[]; dots: RenderedDot[]; dotsBehind: boolean; arcs: ArcRender[]
  notif: { x: number; y: number; r: number } | null; notch: { x: number; y: number; r: number } | null
}

const SHAPE_MORPH = 0.45
const LOOK_MORPH = 0.24

class Engine {
  private cur: string
  private prev: string | null = null
  private departFige: Pose | null = null
  private tCur = 0
  private tPrev = 0
  private blinkAt = -10
  private pts: Pt[] = []
  private expr: Expression | null
  private exprPrev: Expression | null = null
  private exprAt = -10
  private look: Look = NO_LOOK
  private lookPrev: Look = NO_LOOK
  private lookAt = -10
  private lookMorph = LOOK_MORPH
  /** 造型：null = 圆（不替换身体） */
  private shape: number[] | null = null
  private shapePrev: number[] | null = null
  private shapeAt = -10

  // 不用 `readonly scale` 参数属性：那是 TS 的语法糖，Node 的原生类型剥离（strip 模式）不认
  readonly scale: number
  constructor(scale: number, initial = 'idle', expression: Expression | null = null) {
    this.scale = scale
    this.cur = STATE_BY_ID.has(initial) ? initial : 'idle'
    this.expr = expression
  }
  get state() { return this.cur }

  setExpression(e: Expression | null, now: number) {
    if (e === this.expr) return
    this.exprPrev = this.expr; this.expr = e; this.exprAt = now
  }
  private exprK(now: number) { return this.exprPrev ? easeOutQuint(clamp((now - this.exprAt) / SHAPE_MORPH)) : 1 }
  private exprAtTime(now: number): Expression | null {
    const to = this.expr, from = this.exprPrev
    if (!to || !from) return to
    const k = this.exprK(now)
    return k >= 1 ? to : blendExpr(from, to, k)
  }
  /** 换造型；`instant` 给静帧用（格子里不该停在 morph 半路） */
  setShape(radii: number[] | null, now: number, instant = false) {
    if (radii === this.shape) return
    this.shapePrev = instant ? radii : this.shapeAtTime(now)
    this.shape = radii
    this.shapeAt = instant ? -10 : now
  }
  private shapeK(now: number) { return easeOutQuint(clamp((now - this.shapeAt) / SHAPE_MORPH)) }
  private shapeAtTime(now: number): number[] | null {
    const to = this.shape, from = this.shapePrev
    const k = this.shapeK(now)
    if (k >= 1 || from === to) return to
    const a = from ?? PROFILES.circle ?? new Array(N).fill(1), b = to ?? new Array(N).fill(1)
    return a.map((r, i) => lerp(r, b[i]!, k))
  }
  /** 视线从**当前值**出发（不是上一目标）：每次鼠标动都会调，从旧目标出发会先倒退一格再追 */
  setLook(look: Look | null, now: number, morph = LOOK_MORPH) {
    if (look && !Number.isFinite(look.yaw + look.pitch + look.mix + look.wander)) return
    this.lookPrev = this.lookAtTime(now)
    this.look = look ?? NO_LOOK
    this.lookAt = now
    this.lookMorph = morph
  }
  private lookAtTime(now: number): Look {
    const k = (now - this.lookAt) / this.lookMorph
    return k >= 1 ? this.look : lerpLook(this.lookPrev, this.look, easeOutQuint(clamp(k)))
  }
  private posed(def: StateDef, t: number, expr: Expression | null, shape: number[] | null): Pose {
    let pose = def.pose(t)
    if (def.baseBody && shape) pose = { ...pose, sil: { ...pose.sil, radii: shape } }
    if (def.baseFace && expr) pose = { ...pose, gaze: expr.gaze, split: expr.split, eyes: expr.eyes }
    return pose
  }
  private origine(now: number, expr: Expression | null, shape: number[] | null): Pose | null {
    if (this.departFige) return this.departFige
    if (!this.prev) return null
    return this.posed(STATE_BY_ID.get(this.prev)!, Math.max(0, now - this.tPrev), expr, shape)
  }
  private poseComposee(now: number): Pose {
    const def = STATE_BY_ID.get(this.cur)!
    const expr = this.exprAtTime(now), shape = this.shapeAtTime(now)
    const pose = this.posed(def, Math.max(0, now - this.tCur), expr, shape)
    const since = now - this.tCur
    if (since >= def.morph) return pose
    const o = this.origine(now, expr, shape)
    return o ? blendPose(o, pose, easeOutQuint(clamp(since / def.morph))) : pose
  }
  /** 换形态。正在过渡时来了新的，就从**当前合成帧**出发（否则跳 30 多像素） */
  setState(id: string, now: number) {
    if (id === this.cur || !STATE_BY_ID.has(id)) return
    const morph = STATE_BY_ID.get(this.cur)!.morph
    const midFade = this.prev !== null && now - this.tCur < morph
    this.departFige = midFade ? this.poseComposee(now) : null
    this.prev = this.cur; this.tPrev = this.tCur; this.cur = id; this.tCur = now
    if (STATE_BY_ID.get(id)!.blinkIn) this.blinkAt = now
  }
  /** 贴形位移：先沿表情轴插、再沿造型轴插、最后沿形态过渡插（都在表项之间，不逐帧求解） */
  private decalage(state: string, now: number): Off {
    const e = this.expr?.id ?? null, ep = this.exprPrev?.id ?? null
    const ek = this.exprK(now), sk = this.shapeK(now)
    const par = (radii: number[] | null) => ek >= 1 ? decalageDesYeux(radii, state, e) : lerpOff(decalageDesYeux(radii, state, ep), decalageDesYeux(radii, state, e), ek)
    return sk >= 1 ? par(this.shape) : lerpOff(par(this.shapePrev), par(this.shape), sk)
  }

  sample(now: number): Frame {
    const R = this.scale
    const def = STATE_BY_ID.get(this.cur)!
    const expr = this.exprAtTime(now), shape = this.shapeAtTime(now)
    let pose = this.posed(def, Math.max(0, now - this.tCur), expr, shape)
    const since = now - this.tCur
    const o = since < def.morph ? this.origine(now, expr, shape) : null
    const mk = easeOutQuint(clamp(since / def.morph))
    if (o) pose = blendPose(o, pose, mk)
    let dec = this.decalage(this.cur, now)
    if (o && this.prev && !this.departFige) dec = lerpOff(this.decalage(this.prev, now), dec, mk)

    const alive = pose.eyeAlpha > 0.01
    const look = this.lookAtTime(now)
    const life = liveliness(now, alive ? look.wander : 0, alive)
    const gaze: Gaze = {
      yaw: lerp(pose.gaze.yaw, look.yaw, look.mix) + life.dYaw,
      pitch: lerp(pose.gaze.pitch, look.pitch, look.mix) + life.dPitch,
      roll: pose.gaze.roll + life.dRoll,
    }
    const forced = clamp((now - this.blinkAt) / 0.2)
    const lid = Math.min(life.lid, forced < 1 ? Math.abs(forced * 2 - 1) : 1)
    const offX = pose.offX + life.driftX, offY = pose.offY + life.driftY

    const sil: Silhouette = { ...pose.sil, cx: pose.sil.cx + offX, cy: pose.sil.cy + offY, sy: pose.sil.sy * life.breath }
    const bodyPath = closedPath(toPoints(sil, R, this.pts))
    const bodyRadius = (x: number, y: number) => radiusAtAngle(pose.sil.radii, Math.atan2(y, x) - pose.sil.rot)

    const eyes: RenderedEye[] = []
    if (alive) {
      const poses = eyePoses(gaze, R, pose.split)
      for (let i = 0; i < 2; i++) {
        const e = poses[i]!
        if (e.depth <= 0.02) continue
        const cfg = pose.eyes[i]!
        const fit = bodyRadius(e.x, e.y)
        const phi = deg(cfg.tilt), cp = Math.cos(phi), sp = Math.sin(phi)
        const ax = e.a * cp + e.c * sp, ay = e.b * cp + e.d * sp
        const cx2 = -e.a * sp + e.c * cp, cy2 = -e.b * sp + e.d * cp
        const k = blinkScale(Math.min(lid, cfg.open))
        eyes.push({
          d: capsulePath(cfg.w * R, cfg.h * R),
          matrix: `matrix(${r2(ax)},${r2(ay * k)},${r2(cx2)},${r2(cy2 * k)},${r2(e.x * fit + (offX + dec.x) * R)},${r2(e.y * fit + (offY + dec.y) * R)})`,
          alpha: pose.eyeAlpha * clamp(e.depth / 0.12),
        })
      }
    }
    const dots = pose.dots.filter((p) => p.opacity > 0.01 && p.r > 0.0005).map((p) => ({ ...p, x: (p.x + offX) * R, y: (p.y + offY) * R, r: p.r * R }))
    const arcs = pose.arcs.filter((a) => a.opacity > 0.01).map((a) => arcRender(a.seed, a.t, R, a.id, a.opacity))
    const nFit = pose.notif ? bodyRadius(pose.notif.x, pose.notif.y) : 1
    const nx = pose.notif ? (pose.notif.x * nFit + offX) * R : 0
    const ny = pose.notif ? (pose.notif.y * nFit + offY) * R : 0
    return {
      bodyPath, bodyAlpha: pose.bodyAlpha, eyes, dots, dotsBehind: pose.dotsBehind, arcs,
      notif: pose.notif ? { x: nx, y: ny, r: pose.notif.r * R } : null,
      notch: pose.notif ? { x: nx, y: ny, r: pose.notif.notch * R } : null,
    }
  }
}

// ---------------------------------------------------------------- 渲染（原生 SVG）

const RAYON = 100
const DEMI_VIEWBOX = 158
/** 通知点的蓝，像素上量的 */
const NOTIF_BLUE = '#2496e8'
/** 视线跟鼠标：yaw ±16 / pitch ±13 是 bloub 选的（视频里没有追鼠标），中心高度 +10 */
const YAW_MAX = 16, PITCH_MAX = 13, PITCH_CENTER = 10

export interface MascotOptions {
  size: number
  /** 球的颜色（十六进制） */
  ink: string
  /** 眼睛 / 缺口露出来的底色（我们的面板底） */
  paper: string
  expression?: string
  follow?: boolean
  /** 造型 id（MASCOT_SHAPES），默认圆 */
  shape?: string
  /** 起始形态 */
  state?: string
  /** 给了就是静帧：停在这个局部时刻、不起 rAF（后台格子用，几十颗一起画不能每颗一个动画循环） */
  frozenAt?: number
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  return e
}
/** 圆写成 path：点池里圆和水滴混着出现，统一成 path 就不用按类型重建 */
const circlePath = (r: number) => `M${r2(-r)} 0a${r2(r)} ${r2(r)} 0 1 0 ${r2(2 * r)} 0a${r2(r)} ${r2(r)} 0 1 0 ${r2(-2 * r)} 0Z`
/** 池子：让 g 下面正好有 n 个 tag 子节点 */
function pool(g: MinimalEl, n: number, tag: string): MinimalEl[] {
  while (g.childNodes.length > n) g.lastChild!.remove()
  while (g.childNodes.length < n) g.appendChild(el(tag))
  const out: MinimalEl[] = []
  for (let i = 0; i < n; i++) out.push(g.childNodes[i]!)
  return out
}

/**
 * 一个实例 = 一颗球。`mount(parent)` 挂 svg，`setState / setExpression / setInk / setShape` 改，`destroy` 拆。
 * 鼠标跟随监听挂 window 上，一个页面只该有一颗在 follow（多颗各自听一遍是浪费，也没意义）。
 * 层序照 bloub 的 Bot.vue：弧背面 → （粒子在后时）点 → 身体 → 点 → 通知点 → 弧正面。
 */
export class Mascot {
  readonly svg: SVGSVGElement
  private engine: Engine
  private uid: string
  private paperBody: SVGPathElement
  private maskBody: SVGPathElement
  private maskEyes: SVGPathElement[] = []
  private maskNotch: SVGCircleElement
  private eyeFill: SVGRectElement
  private eyeMaskEyes: SVGPathElement[] = []
  private clipBody: SVGPathElement
  private inkRect: SVGRectElement
  private bodyG: SVGGElement
  private gradsG: SVGGElement
  private arcsBack: SVGGElement
  private arcsFront: SVGGElement
  private dotsBack: SVGGElement
  private dotsFront: SVGGElement
  private notifC: SVGCircleElement
  private raf = 0
  private last = 0
  private clock = 0
  private frame: Frame
  private pointer: { x: number; y: number } | null = null
  private aiming = false
  private opts: MascotOptions
  private onMove = (e: PointerEvent) => { if (e.pointerType !== 'touch') this.pointer = { x: e.clientX, y: e.clientY } }
  private onLeave = () => { this.pointer = null }
  /** 短暂表情（开心 / 皱眉）到点自动收回 */
  private moodUntil = 0
  private moodBack: string | null = null

  constructor(opts: MascotOptions) {
    this.opts = opts
    this.engine = new Engine(RAYON, opts.state ?? 'idle', EXPRESSIONS[opts.expression ?? 'neutre'] ?? null)
    this.engine.setShape(SHAPE_BY_ID.get(opts.shape ?? '')?.radii ?? null, 0, true)
    const VB = DEMI_VIEWBOX
    const uid = this.uid = Math.random().toString(36).slice(2, 8)
    const svg = el('svg', { width: opts.size, height: opts.size, viewBox: `${-VB} ${-VB} ${VB * 2} ${VB * 2}`, role: 'img', 'aria-label': '莎莎' }) as SVGSVGElement
    const defs = el('defs')
    const mask = el('mask', { id: `pm-${uid}`, maskUnits: 'userSpaceOnUse', x: -VB, y: -VB, width: VB * 2, height: VB * 2 })
    this.maskBody = el('path', { fill: '#fff' }) as SVGPathElement
    mask.appendChild(this.maskBody)
    for (let i = 0; i < 2; i++) { const p = el('path', { fill: '#000' }) as SVGPathElement; this.maskEyes.push(p); mask.appendChild(p) }
    this.maskNotch = el('circle', { fill: '#000', r: 0 }) as SVGCircleElement
    mask.appendChild(this.maskNotch)
    defs.appendChild(mask)
    // 眼睛那两个洞里填的颜色：只画在「眼睛 ∩ 身体」里（眼睛贴边时照样被轮廓啃掉）
    const eyeMask = el('mask', { id: `pe-${uid}`, maskUnits: 'userSpaceOnUse', x: -VB, y: -VB, width: VB * 2, height: VB * 2 })
    for (let i = 0; i < 2; i++) { const p = el('path', { fill: '#fff' }) as SVGPathElement; this.eyeMaskEyes.push(p); eyeMask.appendChild(p) }
    defs.appendChild(eyeMask)
    const clip = el('clipPath', { id: `pc-${uid}` })
    this.clipBody = el('path') as SVGPathElement
    clip.appendChild(this.clipBody)
    defs.appendChild(clip)
    this.gradsG = el('g') as SVGGElement
    defs.appendChild(this.gradsG)
    svg.appendChild(defs)
    this.arcsBack = el('g', { fill: 'none', 'stroke-linecap': 'round' }) as SVGGElement
    svg.appendChild(this.arcsBack)
    this.dotsBack = el('g') as SVGGElement
    svg.appendChild(this.dotsBack)
    /*
     * 底：跟 bloub 一样先垫一层 paper（= 页面底色），挡住背后那半圈彩环和粒子。
     * 眼睛颜色**不能**直接填在这层：它跟身体一样大，身体边缘抗锯齿那半个像素会把它透出来，
     * 白眼睛就成了一圈白边（用户 2026-09-23 第二次截图指出）。所以白色单独一层、只画在眼睛里。
     */
    this.bodyG = el('g') as SVGGElement
    this.paperBody = el('path', { fill: opts.paper }) as SVGPathElement
    this.bodyG.appendChild(this.paperBody)
    const eg = el('g', { mask: `url(#pe-${uid})`, 'clip-path': `url(#pc-${uid})` })
    this.eyeFill = el('rect', { x: -VB, y: -VB, width: VB * 2, height: VB * 2, fill: eyeOf(opts.ink, opts.paper) }) as SVGRectElement
    eg.appendChild(this.eyeFill)
    this.bodyG.appendChild(eg)
    const g = el('g', { mask: `url(#pm-${uid})` })
    this.inkRect = el('rect', { x: -VB, y: -VB, width: VB * 2, height: VB * 2, fill: opts.ink }) as SVGRectElement
    g.appendChild(this.inkRect)
    this.bodyG.appendChild(g)
    svg.appendChild(this.bodyG)
    this.dotsFront = el('g') as SVGGElement
    svg.appendChild(this.dotsFront)
    this.notifC = el('circle', { fill: NOTIF_BLUE, r: 0 }) as SVGCircleElement
    svg.appendChild(this.notifC)
    this.arcsFront = el('g', { fill: 'none', 'stroke-linecap': 'round' }) as SVGGElement
    svg.appendChild(this.arcsFront)
    this.svg = svg
    if (opts.frozenAt !== undefined) this.clock = opts.frozenAt
    this.frame = this.engine.sample(this.clock)
    this.draw(this.frame)
  }

  private get frozen() { return this.opts.frozenAt !== undefined }
  mount(parent: Element) {
    parent.appendChild(this.svg)
    if (this.frozen) return
    if (!this.raf) this.raf = requestAnimationFrame(this.tick)
    if (this.opts.follow) { window.addEventListener('pointermove', this.onMove); document.addEventListener('pointerleave', this.onLeave) }
  }
  destroy() {
    cancelAnimationFrame(this.raf); this.raf = 0
    window.removeEventListener('pointermove', this.onMove); document.removeEventListener('pointerleave', this.onLeave)
    this.svg.remove()
  }
  /** 静帧改了参数要重画一次（活的那颗下一帧自己会画） */
  private redraw() { if (this.frozen) { this.frame = this.engine.sample(this.clock); this.draw(this.frame) } }
  /** 换形态；`holdSec` 给了就是短暂表情，到点回 `back`（默认 idle） */
  setState(id: string, holdSec = 0, back = 'idle') {
    this.engine.setState(id, this.clock)
    if (holdSec > 0) { this.moodUntil = this.clock + holdSec; this.moodBack = back } else { this.moodUntil = 0; this.moodBack = null }
    this.redraw()
  }
  /** 把一个形态完整播一遍再回 `back`：时长取 max(duration, minDuration)，剪短了「!」回不来、身体还散着 */
  play(id: string, back = 'idle') {
    const def = STATE_BY_ID.get(id)
    if (!def) return
    if (id === this.engine.state) this.engine.setState(id === 'idle' ? 'wink' : 'idle', this.clock)
    this.setState(id, Math.max(def.duration, def.minDuration ?? 0), back)
  }
  get state() { return this.engine.state }
  setExpression(id: string) { this.engine.setExpression(EXPRESSIONS[id] ?? null, this.clock); this.redraw() }
  setShape(id: string) { this.engine.setShape(SHAPE_BY_ID.get(id)?.radii ?? null, this.clock, this.frozen); this.redraw() }
  setInk(hex: string) { this.opts.ink = hex; this.inkRect.setAttribute('fill', hex); this.eyeFill.setAttribute('fill', eyeOf(hex, this.opts.paper)); this.draw(this.frame) }
  setPaper(hex: string) { this.opts.paper = hex; this.paperBody.setAttribute('fill', hex); this.eyeFill.setAttribute('fill', eyeOf(this.opts.ink, hex)); this.draw(this.frame) }
  setSize(px: number) { this.opts.size = px; this.svg.setAttribute('width', String(px)); this.svg.setAttribute('height', String(px)) }

  private aim() {
    if (!STATE_BY_ID.get(this.engine.state)?.baseFace) { if (this.aiming) { this.engine.setLook(null, this.clock); this.aiming = false } return }
    const box = this.svg.getBoundingClientRect()
    if (!box.width || !box.height) return
    const hw = Math.max(1, window.innerWidth / 2), hh = Math.max(1, window.innerHeight / 2)
    const p = this.pointer
    this.engine.setLook({
      yaw: p ? clamp((p.x - (box.left + box.width / 2)) / hw, -1, 1) * YAW_MAX : 0,
      pitch: PITCH_CENTER - (p ? clamp((p.y - (box.top + box.height / 2)) / hh, -1, 1) * PITCH_MAX : 0),
      mix: 1,
      wander: p ? 0 : 1,
    }, this.clock)
    this.aiming = true
  }

  private tick = (ms: number) => {
    this.raf = requestAnimationFrame(this.tick)
    const dt = this.last ? Math.min((ms - this.last) / 1000, 0.064) : 0
    this.last = ms
    this.clock += dt
    if (this.moodUntil && this.clock >= this.moodUntil) { this.engine.setState(this.moodBack ?? 'idle', this.clock); this.moodUntil = 0; this.moodBack = null }
    if (this.opts.follow) this.aim()
    this.frame = this.engine.sample(this.clock)
    this.draw(this.frame)
  }

  private drawDots(g: MinimalEl, dots: RenderedDot[]) {
    const { ink, paper } = this.opts
    pool(g, dots.length, 'path').forEach((p, i) => {
      const d = dots[i]!
      p.setAttribute('fill', d.depth === undefined ? ink : mixHex(paper, ink, d.depth))
      p.setAttribute('opacity', String(r2(d.opacity)))
      if (d.d) { p.setAttribute('d', d.d); p.setAttribute('transform', `translate(${r2(d.x)} ${r2(d.y)}) rotate(${d.rot ?? 0}) scale(${RAYON})`) }
      else { p.setAttribute('d', circlePath(d.r)); p.setAttribute('transform', `translate(${r2(d.x)} ${r2(d.y)})`) }
    })
  }

  private draw(f: Frame) {
    this.bodyG.setAttribute('opacity', String(f.bodyAlpha))
    this.paperBody.setAttribute('d', f.bodyPath)
    this.maskBody.setAttribute('d', f.bodyPath)
    this.clipBody.setAttribute('d', f.bodyPath)
    for (let i = 0; i < 2; i++) {
      const e = f.eyes[i]
      for (const p of [this.maskEyes[i]!, this.eyeMaskEyes[i]!]) {
        if (e) { p.setAttribute('d', e.d); p.setAttribute('transform', e.matrix); p.setAttribute('opacity', String(e.alpha)) }
        else p.setAttribute('opacity', '0')
      }
    }
    if (f.notch) { this.maskNotch.setAttribute('cx', String(f.notch.x)); this.maskNotch.setAttribute('cy', String(f.notch.y)); this.maskNotch.setAttribute('r', String(f.notch.r)) }
    else this.maskNotch.setAttribute('r', '0')
    if (f.notif) { this.notifC.setAttribute('cx', String(f.notif.x)); this.notifC.setAttribute('cy', String(f.notif.y)); this.notifC.setAttribute('r', String(f.notif.r)) }
    else this.notifC.setAttribute('r', '0')
    this.drawDots(this.dotsBack, f.dotsBehind ? f.dots : [])
    this.drawDots(this.dotsFront, f.dotsBehind ? [] : f.dots)
    // 弧：每道一个渐变（userSpaceOnUse，沿长轴三站色）+ 背面一条 + 正面一条
    const grads = pool(this.gradsG, f.arcs.length, 'linearGradient')
    const back = pool(this.arcsBack, f.arcs.length, 'path'), front = pool(this.arcsFront, f.arcs.length, 'path')
    f.arcs.forEach((a, i) => {
      const gr = grads[i]!, gid = `pm-${this.uid}-g${i}`
      gr.setAttribute('id', gid); gr.setAttribute('gradientUnits', 'userSpaceOnUse')
      gr.setAttribute('x1', String(a.grad.x1)); gr.setAttribute('y1', String(a.grad.y1)); gr.setAttribute('x2', String(a.grad.x2)); gr.setAttribute('y2', String(a.grad.y2))
      pool(gr, 3, 'stop').forEach((s, k) => { s.setAttribute('offset', String(k / 2)); s.setAttribute('stop-color', a.grad.stops[k]!) })
      for (const [p, d] of [[back[i]!, a.back], [front[i]!, a.front]] as const) {
        p.setAttribute('d', d); p.setAttribute('stroke', `url(#${gid})`)
        p.setAttribute('stroke-width', String(r2(a.width))); p.setAttribute('opacity', String(r2(a.opacity)))
      }
    })
  }
}

export const MASCOT_STATES = STATES.map((s) => s.id)
export const MASCOT_EXPRESSIONS = Object.keys(EXPRESSIONS)
export const MASCOT_SHAPES = SHAPES.map((s) => s.id)
export const MASCOT_COLORS = COLORS.map((c) => ({ ...c }))
export const MASCOT_POSES = { ...POSES }
export const MASCOT_STATE_INFO: Record<string, { duration: number; minDuration: number }> = Object.fromEntries(STATES.map((s) => [s.id, { duration: s.duration, minDuration: s.minDuration ?? 0 }]))
/** 界面上的中文名（后台助手页用）。bloub 的原名是法语 / 英语，id 不改 */
export const MASCOT_LABELS: { states: Record<string, string>; expressions: Record<string, string>; shapes: Record<string, string>; colors: Record<string, string> } = {
  states: { idle: '静止', thinking: '思考', wink: '眨眼', wide: '睁大眼睛', alert: '警示', notify: '通知', exclaim: '感叹号', sleep: '休眠', egg: '蛋形', hexagon: '六边形', play: '播放', orbit: '轨道', burst: '爆散', comet: '彗星' },
  expressions: { neutre: '平静', attentif: '专注', surpris: '惊讶', excite: '兴奋', heureux: '开心', hilare: '大笑', colere: '生气', triste: '难过', effraye: '害怕', mefiant: '怀疑', confus: '困惑', curieux: '好奇', fier: '得意', timide: '羞怯', blase: '无趣', somnolent: '困倦' },
  shapes: { cercle: '圆', galet: '鹅卵石', squircle: '圆角方', capsule: '胶囊', triangle: '三角', hexagone: '六边形', nuage: '云朵', goutte: '水滴' },
  colors: { encre: '墨黑', brun: '棕色', rouge: '红色', orange: '橙色', ambre: '琥珀色', vert: '绿色', turquoise: '青绿色', bleu: '蓝色', violet: '紫色', rose: '粉色', gris: '灰色', creme: '奶油白' },
}

/**
 * 十三个时机（用户 2026-09-23 选的粒度是十个；同日又要「思考 / 出文字 / 失败 / 完成 / 停下」这些 Agent 自己的状态，补了思考、出文字、停下三个，
 * 标签改成他的叫法：开跑→开始、跑完→完成、出错→失败。要你确认花钱那一下跟「问你」共用一个，都是停下来等人）。state / expr 是默认值 = 这之前画布上写死的那套：
 * 开跑转一圈彩环、读东西三点、生成通知点、改画布六边形、剪辑蛋形、问你睁大眼、跑完开心脸 1.6s、出错生气脸 2s、
 * 飞行那一下眨眼。face = 这个时机还能挑表情（只有落回静止球的那三个有脸可换）。
 * ms = 完成 / 失败 / 停下那张脸停多久，改形态不改它。
 * 新加三个的默认：思考 = 三点（之前 status 不动球，开始之后接的「读东西」也是三点，所以看着跟以前一样）；
 * 出文字 = 静止球 + 专注脸（以前打字时球停在上一个工具的形态上，没有专门的样子）；停下 = 静止球平静脸（= 以前按停止的样子）。
 */
export const MASCOT_TRIGGERS: Array<{ id: string; label: string; hint: string; state: string; expr?: string; face?: boolean; ms?: number }> = [
  { id: 'idle', label: '待机', hint: '没在干活', state: 'idle', expr: 'neutre', face: true },
  { id: 'start', label: '开始', hint: '刚发出消息', state: 'orbit' },
  { id: 'think', label: '思考', hint: '模型在想下一步', state: 'thinking' },
  { id: 'read', label: '读东西', hint: '调用读取类工具', state: 'thinking' },
  { id: 'gen', label: '生成', hint: '调用出图 / 出视频工具', state: 'notify' },
  { id: 'edit', label: '改画布', hint: '调用改节点 / 连线工具', state: 'hexagon' },
  { id: 'cut', label: '剪辑', hint: '调用剪辑工具', state: 'egg' },
  { id: 'talk', label: '出文字', hint: '开始打字回复', state: 'idle', expr: 'attentif', face: true },
  { id: 'ask', label: '问你', hint: '等你回答或确认花钱', state: 'wide' },
  { id: 'done', label: '完成', hint: '任务做完', state: 'idle', expr: 'heureux', face: true, ms: 1600 },
  { id: 'error', label: '失败', hint: '报错', state: 'idle', expr: 'colere', face: true, ms: 2000 },
  { id: 'stop', label: '停下', hint: '你按了停止', state: 'idle', expr: 'neutre', face: true, ms: 1200 },
  { id: 'fly', label: '飞行', hint: '打开对话框时飞过去', state: 'wink' },
]

/**
 * 后台存的那串 JSON（{ shape, moods: { 时机: { state, expr } } }）→ 补齐默认、丢掉不认识的名字。
 * 服务端只校形状不懂语义，所以「不认识」在这儿兜：目录以后改名，老记录退回默认而不是把球弄坏。
 */
export function mascotConfig(raw: unknown): { shape: string; moods: Record<string, { state: string; expr: string }> } {
  let src: { shape?: unknown; moods?: Record<string, { state?: unknown; expr?: unknown }> } = {}
  try { src = (typeof raw === 'string' ? (raw ? JSON.parse(raw) : {}) : raw) || {} } catch { src = {} }
  const shape = typeof src.shape === 'string' && SHAPE_BY_ID.has(src.shape) ? src.shape : 'cercle'
  const moods: Record<string, { state: string; expr: string }> = {}
  for (const t of MASCOT_TRIGGERS) {
    const m = (src.moods && src.moods[t.id]) || {}
    const state = typeof m.state === 'string' && STATE_BY_ID.has(m.state) ? m.state : t.state
    const expr = t.face && typeof m.expr === 'string' && EXPRESSIONS[m.expr] ? m.expr : (t.expr ?? '')
    moods[t.id] = { state, expr }
  }
  return { shape, moods }
}

/* ---------------------------------------------------------------- 浏览器全局（只声明，不引 DOM lib，理由在文件头）
 * `declare` 是纯类型语句，Node 的类型剥离会整段抹掉，浏览器里不留一个字。
 * 类型故意只给到这份文件用到的那几个成员 —— 不是 DOM 的全貌，别拿去别处复用。 */
interface MinimalEl {
  setAttribute(name: string, value: string): void
  getAttribute(name: string): string | null
  appendChild(child: MinimalEl): MinimalEl
  remove(): void
  readonly childNodes: { readonly length: number; [i: number]: MinimalEl }
  readonly lastChild: MinimalEl | null
  readonly parentElement: MinimalEl | null
  getBoundingClientRect(): { left: number; top: number; width: number; height: number }
  contains(other: MinimalEl): boolean
}
type SVGSVGElement = MinimalEl
type SVGPathElement = MinimalEl
type SVGCircleElement = MinimalEl
type SVGRectElement = MinimalEl
type SVGGElement = MinimalEl
type Element = MinimalEl
type SVGElementTagNameMap = Record<string, MinimalEl>
interface PointerEvent { pointerType: string; clientX: number; clientY: number }
declare const document: {
  createElementNS(ns: string, tag: string): MinimalEl
  addEventListener(type: string, fn: (e: PointerEvent) => void): void
  removeEventListener(type: string, fn: (e: PointerEvent) => void): void
}
declare const window: {
  innerWidth: number
  innerHeight: number
  addEventListener(type: string, fn: (e: PointerEvent) => void): void
  removeEventListener(type: string, fn: (e: PointerEvent) => void): void
}
declare function requestAnimationFrame(fn: (ms: number) => void): number
declare function cancelAnimationFrame(id: number): void
