/**
 * 生成中卡面的动画（2026-10-15 用户：「改这个」—— 指着 shaders.paper.design 的 Mesh Gradient，
 * 「参数和预览效果做在模型管理后台，可以配置图片、视频卡采用哪些参数和预览」，还说「我们一张画布上会有多个正在运行的卡，注意性能」）。
 *
 * 画法是 Paper Shaders（Apache-2.0，npm 包 @paper-design/shaders）的 mesh gradient 片元着色器，
 * 前端用**一个共享的 WebGL2 上下文**挨张画（web/gen-look.ts），不是每张卡一个 —— 浏览器同时能开的 WebGL 上下文大约 16 个，
 * 一张画布上十几张卡同时在跑，每卡一个上下文就会有卡黑掉。
 *
 * 这里管两件事：每类卡（图片 / 视频）用哪组参数（存一张小表，后台「模型」页改），和发给前端的着色器源码。
 * 不进 db/index.ts 的迁移：建表幂等、只有这个模块用（同 film-access.ts）。
 */
import { meshGradientFragmentShader, meshGradientMeta } from '@paper-design/shaders'
import { db } from '../db/index.ts'

db.exec('CREATE TABLE IF NOT EXISTS gen_look(kind TEXT PRIMARY KEY, params TEXT NOT NULL, updatedAt INTEGER NOT NULL, updatedBy TEXT NOT NULL)')

export type GenLookKind = 'image' | 'video'
export const GEN_LOOK_KINDS: GenLookKind[] = ['image', 'video']

export interface GenLook {
  /** 关掉 = 这类卡退回原来那套 CSS 色斑 */
  enabled: boolean
  colors: string[]
  distortion: number
  swirl: number
  grainMixer: number
  grainOverlay: number
  speed: number
  scale: number
  rotation: number
  offsetX: number
  offsetY: number
  /** 压暗（我们自己加的，不是 Paper 的参数）：亮色渐变上白字读不清时往上调 */
  dim: number
}

/** 用户给的那条链接就是 Paper 的 Default 预设，两类卡先都用它 */
export const GEN_LOOK_DEFAULT: GenLook = {
  enabled: true,
  colors: ['#e0eaff', '#241d9a', '#f75092', '#9f50d3'],
  distortion: 0.8, swirl: 0.1, grainMixer: 0, grainOverlay: 0,
  speed: 1, scale: 1, rotation: 0, offsetX: 0, offsetY: 0, dim: 0,
}

/** 每个数的范围（后台滑杆和服务端校验同一份）。照 shaders.paper.design 那页的滑杆范围 */
export const GEN_LOOK_RANGE: Record<Exclude<keyof GenLook, 'enabled' | 'colors'>, [number, number, number]> = {
  distortion: [0, 1, 0.01],
  swirl: [0, 1, 0.01],
  grainMixer: [0, 1, 0.01],
  grainOverlay: [0, 1, 0.01],
  speed: [0, 2, 0.01],
  scale: [0.01, 4, 0.01],
  rotation: [0, 360, 1],
  offsetX: [-1, 1, 0.01],
  offsetY: [-1, 1, 0.01],
  dim: [0, 0.8, 0.01],
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

/** 校验 + 夹到范围里。坏值不报错，退回默认（后台发错一格不该把整张卡弄黑） */
export function cleanGenLook(raw: unknown): GenLook {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const colors = Array.isArray(b.colors)
    ? b.colors.map((c) => String(c).trim()).map((c) => (c.startsWith('#') ? c : '#' + c)).filter((c) => HEX.test(c)).slice(0, meshGradientMeta.maxColorCount)
    : []
  const out: GenLook = { ...GEN_LOOK_DEFAULT, enabled: b.enabled !== false, colors: colors.length ? colors : GEN_LOOK_DEFAULT.colors }
  for (const k of Object.keys(GEN_LOOK_RANGE) as (keyof typeof GEN_LOOK_RANGE)[]) {
    const [lo, hi] = GEN_LOOK_RANGE[k]
    const v = Number(b[k])
    out[k] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : GEN_LOOK_DEFAULT[k]
  }
  return out
}

export const genLook = {
  get(kind: GenLookKind): GenLook {
    const row = db.prepare('SELECT params FROM gen_look WHERE kind=?').get(kind) as { params: string } | undefined
    if (!row) return { ...GEN_LOOK_DEFAULT }
    try { return cleanGenLook(JSON.parse(row.params)) } catch { return { ...GEN_LOOK_DEFAULT } }
  },
  all(): Record<GenLookKind, GenLook> {
    return { image: genLook.get('image'), video: genLook.get('video') }
  },
  set(kind: GenLookKind, raw: unknown, by: string): GenLook {
    const v = cleanGenLook(raw)
    db.prepare('INSERT INTO gen_look VALUES(?,?,?,?) ON CONFLICT(kind) DO UPDATE SET params=excluded.params,updatedAt=excluded.updatedAt,updatedBy=excluded.updatedBy')
      .run(kind, JSON.stringify(v), Date.now(), by)
    return v
  },
}

/**
 * 顶点着色器是我们自己写的：Paper 的那份在包的 exports 外面（取不到），而 mesh gradient 只用到其中的 v_objectUV。
 * 下面是同一套换算在「world 0、原点居中」这一种情况下的展开 —— 短边（contain）/ 长边（cover）当 1，
 * 再按偏移、缩放、旋转摆。fit 固定 contain（Paper Mesh Gradient 的默认）。
 */
const VERTEX = `#version 300 es
precision mediump float;
layout(location = 0) in vec4 a_position;
uniform vec2 u_resolution;
uniform float u_scale;
uniform float u_rotation;
uniform float u_offsetX;
uniform float u_offsetY;
out vec2 v_objectUV;
void main() {
  gl_Position = a_position;
  float box = min(u_resolution.x, u_resolution.y);
  vec2 uv = a_position.xy * .5 * (u_resolution / box) + vec2(-u_offsetX, u_offsetY);
  uv /= u_scale;
  float r = u_rotation * 3.14159265358979 / 180.;
  v_objectUV = mat2(cos(r), sin(r), -sin(r), cos(r)) * uv;
}`

/** 发给前端的整份：两个着色器、两类卡的参数、范围和默认值（后台滑杆要用） */
export function genLookPayload() {
  // Apache-2.0 要求转发时带上出处：插在 #version 那一行后面（GLSL 里 #version 必须是第一行）
  const frag = meshGradientFragmentShader.replace(/^(#version[^\n]*\n)/,
    '$1// Mesh Gradient from Paper Shaders, https://github.com/paper-design/shaders (Apache-2.0)\n')
  return {
    vertex: VERTEX, fragment: frag, maxColors: meshGradientMeta.maxColorCount,
    looks: genLook.all(), defaults: GEN_LOOK_DEFAULT, ranges: GEN_LOOK_RANGE,
  }
}
