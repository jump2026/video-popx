/**
 * 3D 模型的「验收图」：服务端直接读 GLB，渲一张 2×2 的白模四视图（左上正面、右上侧面、左下背面、右下 3/4 俯视），
 * 正交投影、四格同一个比例尺 —— 比例、背面、左右是不是对得上，一张图就看得出来。
 *
 * 为什么要它：AI（莎莎、用户自带的 AI）看不了 GLB，Tripo 只回一张正面的预览图。只看正面验收，
 * 背面糊了、侧面薄成纸片、多出一只手，它都会说「没问题」。专家验 3D 资产第一件事就是转一圈看，这里替它转好。
 * 为什么在服务端、不用浏览器：MCP 和 CLI 那一路没有浏览器；画布上的查看器是给人看的，另一回事。
 *
 * 只画几何（平面着色的白模），不画贴图：验收要看的是形，贴图有 Tripo 那张预览图。
 * 只认 GLB（不压缩的那种 —— 我们下单不开 compress）；FBX / OBJ / 压缩过的 GLB 返回 null，调用方就不附这张图。
 * 带骨骼的上面四格按绑定姿势画；有动作的往下每段动作一行，CPU 上蒙皮、按那一刻的骨骼姿势画 ——
 * 手臂穿进身体、脚陷进地里、根运动没去掉，AI 只看四视图是看不出来的（10-27 莎莎没看动作就说「无穿模」）。
 *
 * 不引依赖：解 GLB、光栅化、编 PNG 都在这一个文件里（z-buffer 三角形填充 + zlib 压 PNG），5 万面四格 1 秒以内。
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { crc32, deflateSync } from 'node:zlib'
import { paths } from '../config.ts'
import { IDENT, mul, trs, type Mat } from './model3d.ts'

const execFileAsync = promisify(execFile)

const CELL = 512
const SIZE = CELL * 2
const BG = [238, 238, 238]
const CLAY = [214, 209, 201]
/** 光从镜头左上方打过来（相机坐标），平面着色 + 环境光，白模看得出起伏 */
const LIGHT = (() => { const v = [-0.45, 0.6, 0.66]; const l = Math.hypot(v[0]!, v[1]!, v[2]!); return v.map((x) => x / l) })()

const COMPONENT: Record<number, { size: number; read: (dv: DataView, o: number) => number }> = {
  5121: { size: 1, read: (dv, o) => dv.getUint8(o) },
  5123: { size: 2, read: (dv, o) => dv.getUint16(o, true) },
  5125: { size: 4, read: (dv, o) => dv.getUint32(o, true) },
  5126: { size: 4, read: (dv, o) => dv.getFloat32(o, true) },
}
const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }

interface Glb {
  doc: any
  /** 读一个访问器，每个元素一行；同一个访问器只解一次 */
  read: (ai: number) => number[][] | null
}

function parseGlb(bytes: Uint8Array): Glb | null {
  if (bytes.byteLength < 20) return null
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (dv.getUint32(0, true) !== 0x46546c67 || dv.getUint32(16, true) !== 0x4e4f534a) return null
  const jsonLen = dv.getUint32(12, true)
  let doc: any
  try { doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen))) } catch { return null }
  if (doc.extensionsUsed?.some((e: string) => /draco|meshopt/i.test(e))) return null
  let binOff = 20 + jsonLen
  binOff += (4 - (binOff % 4)) % 4
  if (binOff + 8 > bytes.byteLength || dv.getUint32(binOff + 4, true) !== 0x004e4942) return null
  const bin = new DataView(bytes.buffer, bytes.byteOffset + binOff + 8, dv.getUint32(binOff, true))
  const cache = new Map<number, number[][] | null>()
  const read = (ai: number): number[][] | null => {
    if (cache.has(ai)) return cache.get(ai)!
    const a = doc.accessors?.[ai]
    let out: number[][] | null = null
    if (a && !a.sparse && a.bufferView !== undefined) {
      const bv = doc.bufferViews?.[a.bufferView]
      const c = COMPONENT[a.componentType]
      const w = WIDTH[a.type]
      if (bv && c && w) {
        const stride = bv.byteStride || c.size * w
        const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0)
        // 归一化的整数（权重常见）按 glTF 规定换回 0–1
        const norm = a.normalized ? (a.componentType === 5121 ? 255 : a.componentType === 5123 ? 65535 : 1) : 1
        out = new Array(a.count)
        for (let i = 0; i < a.count; i++) {
          const row: number[] = new Array(w)
          for (let k = 0; k < w; k++) row[k] = c.read(bin, base + i * stride + k * c.size) / norm
          out[i] = row
        }
      }
    }
    cache.set(ai, out)
    return out
  }
  return { doc, read }
}

type Pose = Map<number, { translation?: number[]; rotation?: number[]; scale?: number[] }>

/** 第 clip 段动作在 t 秒时每个节点的 TRS（只给有轨的节点）。线性插值，旋转走归一化线性插值（验收图够用） */
function sampleClip(g: Glb, clip: number, t: number): Pose {
  const pose: Pose = new Map()
  const a = g.doc.animations?.[clip]
  if (!a) return pose
  for (const ch of a.channels ?? []) {
    const path = ch.target?.path
    if (typeof ch.target?.node !== 'number' || (path !== 'translation' && path !== 'rotation' && path !== 'scale')) continue
    const sm = a.samplers?.[ch.sampler]
    const times = sm ? g.read(sm.input)?.map((r) => r[0]!) : null
    const vals = sm ? g.read(sm.output) : null
    if (!times?.length || !vals) continue
    const cubic = sm.interpolation === 'CUBICSPLINE'
    const at = (k: number) => vals[cubic ? k * 3 + 1 : k]!
    const n = times.length
    let v: number[]
    if (t <= times[0]!) v = at(0)
    else if (t >= times[n - 1]!) v = at(n - 1)
    else {
      let lo = 0, hi = n - 1
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m]! <= t) lo = m; else hi = m }
      const f = (t - times[lo]!) / Math.max(1e-9, times[hi]! - times[lo]!)
      const p = at(lo), q = at(hi)
      if (sm.interpolation === 'STEP') v = p
      else if (path === 'rotation') {
        const dot = p[0]! * q[0]! + p[1]! * q[1]! + p[2]! * q[2]! + p[3]! * q[3]!
        const sg = dot < 0 ? -1 : 1
        const r = p.map((x, k) => x * (1 - f) + q[k]! * sg * f)
        const l = Math.hypot(...r) || 1
        v = r.map((x) => x / l)
      } else v = p.map((x, k) => x * (1 - f) + q[k]! * f)
    }
    const cur = pose.get(ch.target.node) ?? {}
    cur[path as 'translation'] = v
    pose.set(ch.target.node, cur)
  }
  return pose
}

/**
 * 解出所有三角形的世界坐标（节点变换乘进去），平铺成 [x,y,z, x,y,z, x,y,z, …]。
 * 带了 pose 就按那一刻的骨骼姿势蒙皮（CPU 上做线性蒙皮，和引擎、three.js 是同一个公式）；没带就是绑定姿势。
 */
function posedTriangles(g: Glb, pose?: Pose): { tris: Float32Array } | null {
  const { doc, read } = g
  const globals = new Map<number, Mat>()
  const visitT = (ni: number, parent: Mat, depth: number) => {
    const n = doc.nodes?.[ni]
    if (!n || depth > 64) return
    const ov = pose?.get(ni)
    const m = mul(parent, trs(ov ? { ...n, matrix: undefined, ...ov } : n))
    globals.set(ni, m)
    for (const c of n.children ?? []) visitT(c, m, depth + 1)
  }
  const roots: number[] = doc.scenes?.[doc.scene ?? 0]?.nodes ?? (doc.nodes ?? []).map((_: unknown, i: number) => i)
  for (const r of roots) visitT(r, IDENT, 0)

  const tris: number[] = []
  for (const [ni, m] of globals) {
    const n = doc.nodes[ni]
    if (typeof n.mesh !== 'number') continue
    const skin = typeof n.skin === 'number' ? doc.skins?.[n.skin] : null
    let jointMats: Mat[] | null = null
    if (skin && Array.isArray(skin.joints)) {
      const ibm = typeof skin.inverseBindMatrices === 'number' ? read(skin.inverseBindMatrices) : null
      jointMats = skin.joints.map((j: number, k: number) => mul(globals.get(j) ?? IDENT, ibm?.[k] ?? IDENT))
    }
    for (const p of doc.meshes?.[n.mesh]?.primitives ?? []) {
      if ((p.mode ?? 4) !== 4 || p.attributes?.POSITION === undefined) continue
      const pos = read(p.attributes.POSITION)
      if (!pos) continue
      const idx = p.indices !== undefined ? read(p.indices)?.map((r) => r[0]!) : pos.map((_, i) => i)
      if (!idx) continue
      const J = jointMats && p.attributes.JOINTS_0 !== undefined ? read(p.attributes.JOINTS_0) : null
      const W = jointMats && p.attributes.WEIGHTS_0 !== undefined ? read(p.attributes.WEIGHTS_0) : null
      const wp = pos.map(([x, y, z], vi) => {
        // 蒙皮网格：节点自己的变换按 glTF 规定不用，顶点 = Σ 权重 × (骨骼全局 × 逆绑定) × 顶点
        if (J && W && jointMats) {
          let ox = 0, oy = 0, oz = 0, wsum = 0
          const jr = J[vi]!, wr = W[vi]!
          for (let k = 0; k < jr.length; k++) {
            const w = wr[k]!
            if (!w) continue
            const jm = jointMats[jr[k]!]
            if (!jm) continue
            ox += w * (jm[0]! * x! + jm[4]! * y! + jm[8]! * z! + jm[12]!)
            oy += w * (jm[1]! * x! + jm[5]! * y! + jm[9]! * z! + jm[13]!)
            oz += w * (jm[2]! * x! + jm[6]! * y! + jm[10]! * z! + jm[14]!)
            wsum += w
          }
          return wsum > 0 ? [ox / wsum, oy / wsum, oz / wsum] : [x!, y!, z!]
        }
        const world = skin ? IDENT : m
        return [
          world[0]! * x! + world[4]! * y! + world[8]! * z! + world[12]!,
          world[1]! * x! + world[5]! * y! + world[9]! * z! + world[13]!,
          world[2]! * x! + world[6]! * y! + world[10]! * z! + world[14]!,
        ]
      })
      for (let i = 0; i + 2 < idx.length; i += 3) {
        const a = wp[idx[i]!], b = wp[idx[i + 1]!], d = wp[idx[i + 2]!]
        if (a && b && d) tris.push(a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, d[0]!, d[1]!, d[2]!)
      }
    }
  }
  return tris.length ? { tris: new Float32Array(tris) } : null
}

/** 绕 Y 转 yaw 度、再绕 X 转 pitch 度（相机在 +Z 看 −Z） */
function rotator(yawDeg: number, pitchDeg: number) {
  const y = (yawDeg * Math.PI) / 180, p = (pitchDeg * Math.PI) / 180
  const cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(p), sp = Math.sin(p)
  return (x: number, yy: number, z: number): [number, number, number] => {
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy
    return [x1, yy * cp - z1 * sp, yy * sp + z1 * cp]
  }
}

/** 哪个轴朝前 → 先绕 Y 转多少，让它面朝镜头。跟画布查看器（model3d-viewer.js 的 FRONT_YAW）同一张表 */
const FRONT_YAW: Record<string, number> = { '+x': -90, '+z': 0, '-x': 90, '-z': 180 }

/** 四格：正面 / 左侧（模型自己的左手边）/ 背面 / 3/4 俯视 */
const VIEWS = [
  { yaw: 0, pitch: 0, col: 0, row: 0 },
  { yaw: -90, pitch: 0, col: 1, row: 0 },
  { yaw: 180, pitch: 0, col: 0, row: 1 },
  { yaw: -40, pitch: 18, col: 1, row: 1 },
]

/** 一格：把三角形按 rot 转好、以 center 为格子中心、按 scale 缩放，z-buffer 填进 img（宽 imgW）里 [ox, oy] 起的 cell×cell 那块 */
function drawCell(img: Uint8Array, imgW: number, tris: Float32Array, ox: number, oy: number, cell: number,
  rot: (x: number, y: number, z: number) => [number, number, number], center: number[], scale: number) {
  const depth = new Float32Array(cell * cell).fill(-Infinity)
  for (let t = 0; t < tris.length; t += 9) {
    const p = [0, 3, 6].map((o) => rot(tris[t + o]! - center[0]!, tris[t + o + 1]! - center[1]!, tris[t + o + 2]! - center[2]!))
    const [a, b, d] = p as [[number, number, number], [number, number, number], [number, number, number]]
    // 平面着色：面法线（两面都画，背对镜头的翻过来）
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const nl = Math.hypot(nx, ny, nz)
    if (!nl) continue
    nx /= nl; ny /= nl; nz /= nl
    if (nz < 0) { nx = -nx; ny = -ny; nz = -nz }
    const shade = 0.3 + 0.7 * Math.max(0, nx * LIGHT[0]! + ny * LIGHT[1]! + nz * LIGHT[2]!)
    const col = CLAY.map((x) => Math.min(255, Math.round(x * shade)))
    // 屏幕坐标（每格中心是原点，y 朝上）
    const sx = p.map((q) => cell / 2 + q[0] * scale), sy = p.map((q) => cell / 2 - q[1] * scale), sz = p.map((q) => q[2])
    const minX = Math.max(0, Math.floor(Math.min(...sx))), maxX = Math.min(cell - 1, Math.ceil(Math.max(...sx)))
    const minY = Math.max(0, Math.floor(Math.min(...sy))), maxY = Math.min(cell - 1, Math.ceil(Math.max(...sy)))
    const area = (sx[1]! - sx[0]!) * (sy[2]! - sy[0]!) - (sx[2]! - sx[0]!) * (sy[1]! - sy[0]!)
    if (!area) continue
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5
        const w0 = ((sx[1]! - px) * (sy[2]! - py) - (sx[2]! - px) * (sy[1]! - py)) / area
        const w1 = ((sx[2]! - px) * (sy[0]! - py) - (sx[0]! - px) * (sy[2]! - py)) / area
        const w2 = 1 - w0 - w1
        if (w0 < 0 || w1 < 0 || w2 < 0) continue
        const z = w0 * sz[0]! + w1 * sz[1]! + w2 * sz[2]!
        const di = y * cell + x
        if (z <= depth[di]!) continue
        depth[di] = z
        img.set(col, ((oy + y) * imgW + ox + x) * 3)
      }
    }
  }
}

/** 动作那几行：每段一行，四列是这段的 0 / ¼ / ½ / ¾ 时刻，3/4 正面看（手臂穿没穿进身体、脚落没落地，正面偏一点最清楚） */
export const SHEET_CLIP_PHASES = [0, 0.25, 0.5, 0.75]
const CLIP_CELL = SIZE / SHEET_CLIP_PHASES.length
/** 验收图最多画几段动作（Tripo 一次最多 5 段） */
const MAX_CLIP_ROWS = 5

/**
 * 渲验收图，返回 PNG 字节。不是能渲的 GLB 返回 null。
 *   上面 2×2：绑定姿势的白模四视图（左上正面、右上侧面、左下背面、右下 3/4 俯视），四格同一比例尺；
 *   带动作的往下每段动作一行（按文件里的顺序），四列是 0 / ¼ / ½ / ¾ 时刻，3/4 正面，同一比例尺、按根骨骼对中。
 */
export function renderModelSheet(glb: Uint8Array, front = '+x'): Buffer | null {
  const g = parseGlb(glb)
  const bind = g ? posedTriangles(g) : null
  if (!g || !bind) return null
  const tris = bind.tris
  // 包围盒中心挪到原点；四格共用一个比例尺（包围盒的外接球），大小一眼可比
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < tris.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, tris[i + k]!); hi[k] = Math.max(hi[k]!, tris[i + k]!) }
  const c = lo.map((v, k) => (v + hi[k]!) / 2)
  const r = Math.max(1e-6, Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2)

  const clips = Math.min(MAX_CLIP_ROWS, (g.doc.animations ?? []).length)
  const H = SIZE + clips * CLIP_CELL
  const img = new Uint8Array(SIZE * H * 3)
  for (let i = 0; i < SIZE * H; i++) img.set(BG, i * 3)
  const base = FRONT_YAW[front] ?? FRONT_YAW['+x']!

  for (const v of VIEWS) drawCell(img, SIZE, tris, v.col * CELL, v.row * CELL, CELL, rotator(base + v.yaw, v.pitch), c, (CELL / 2) * 0.9 / r)

  // 动作格按最长的那一边定比例尺（不按外接球）：小格子里人要尽量大，手臂、脚才看得清；留两成给摆臂、抬腿
  const clipScale = (CLIP_CELL * 0.8) / Math.max(1e-6, ...hi.map((v, k) => v - lo[k]!))
  for (let ci = 0; ci < clips; ci++) {
    const a = g.doc.animations[ci]
    const dur = Math.max(0, ...(a.samplers ?? []).map((sm: any) => Number(g.doc.accessors?.[sm.input]?.max?.[0]) || 0))
    SHEET_CLIP_PHASES.forEach((ph, col) => {
      const posed = posedTriangles(g, sampleClip(g, ci, dur * ph))
      if (!posed) return
      /*
       * 竖直方向按绑定姿势的包围盒对中（看得出跳起来、蹲下去）；水平按这一帧自己的包围盒对中（根运动走远了也在格子里）。
       * 不按根骨骼对：Tripo 有一套骨骼最上面那根（BoneRoot）是不动的，位移全在下面的 Hip 上（10-27 有一副就是这样）
       */
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
      for (let i = 0; i < posed.tris.length; i += 3) {
        const x = posed.tris[i]!, z = posed.tris[i + 2]!
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z
      }
      const center = [(x0 + x1) / 2, c[1]!, (z0 + z1) / 2]
      drawCell(img, SIZE, posed.tris, col * CLIP_CELL, SIZE + ci * CLIP_CELL, CLIP_CELL, rotator(base - 30, 6), center, clipScale)
    })
  }

  // 格子之间一道细线，分得开
  const line = [210, 210, 210]
  for (let i = 0; i < SIZE; i++) {
    img.set(line, (CELL * SIZE + i) * 3)
    img.set(line, (i * SIZE + CELL) * 3)
  }
  for (let ci = 0; ci < clips; ci++) {
    const y0 = SIZE + ci * CLIP_CELL
    for (let x = 0; x < SIZE; x++) img.set(line, (y0 * SIZE + x) * 3)
    for (let col = 1; col < SHEET_CLIP_PHASES.length; col++) for (let y = y0; y < y0 + CLIP_CELL; y++) img.set(line, (y * SIZE + col * CLIP_CELL) * 3)
  }
  return encodePng(img, SIZE, H)
}

/** 验收图怎么读（三个入口、读卡附图时的说明都用这一句，别各写各的） */
export function sheetCaption(clipNames: string[] = []): string {
  const head = '白模四视图：左上正面 / 右上侧面 / 左下背面 / 右下 3/4 俯视，同一比例尺'
  if (!clipNames.length) return head
  return head + '；下面每段动作一行（' + clipNames.slice(0, MAX_CLIP_ROWS).join('、') + '），四列是 0 / ¼ / ½ / ¾ 时刻、3/4 正面'
}

function encodePng(rgb: Uint8Array, w: number, h: number): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1)
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0)
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))])
}

/** 同一个文件同时只渲一次：几个读者同时要（莎莎读卡 + 用户的 AI 看结果），等同一个 */
const pending = new Map<string, Promise<string | null>>()

/**
 * 一个模型文件的验收图，缓存在 data/cache 里（键 = 版式版本 + 路径 + 大小 + 修改时间 + 朝向），同一个文件只渲一次。
 * 版式改了就把 v2 往上加，旧缓存自然作废（10-27 加动作行时 v1 → v2）。
 * 渲不了（不是 GLB、压缩过）返回 null。路径由调用方从卡的 params.path 解出来（写卡时过过模型闸）。
 *
 * **在子进程里渲**：5 万面四格要 3 秒左右的 CPU，放在服务进程里就是整站 3 秒不应答（同一个事件循环）。
 */
export async function modelSheetFile(absModel: string, front = '+x'): Promise<string | null> {
  if (!/\.glb$/i.test(absModel) || !existsSync(absModel)) return null
  const st = statSync(absModel)
  const key = createHash('sha1').update(`v2|${absModel}|${st.size}|${st.mtimeMs}|${front}`).digest('hex').slice(0, 20)
  const out = resolve(paths.cache(), `m3sheet-${key}.png`)
  if (existsSync(out)) return out
  const hit = pending.get(out)
  if (hit) return hit
  const job = (async () => {
    await mkdir(paths.cache(), { recursive: true })
    try {
      await execFileAsync(process.execPath, [fileURLToPath(import.meta.url), absModel, out, front], { timeout: 120_000 })
    } catch {
      return null
    }
    return existsSync(out) ? out : null
  })().finally(() => pending.delete(out))
  pending.set(out, job)
  return job
}

// 子进程入口：node model3d-render.ts <模型> <输出 png> <朝前的轴>。渲不了就不写文件、退出码 2
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , src, dst, front] = process.argv
  const png = renderModelSheet(new Uint8Array(await readFile(src!)), front || '+x')
  if (!png) process.exit(2)
  await writeFile(dst!, png)
}
