// 导演台分组的解散规则，浏览器和服务端 directorCommands 共用这一份。
//
// 删成员 / 打开场景时剩不到 2 个成员的组整个丢掉，解组 / 解散时分组身上的动画一起删。分组是一个 kind=group 的对象：成员写 parent 指过去，
// 位置 / 旋转 / 缩放（和它们的关键帧）是相对分组的。所以「丢掉分组」= 把成员按分组自己的变换（不带分组的动画）
// 换算回分组所在的那一层，再删掉分组对象和它身上的关键帧 / 曲线。
//
// 矩阵照 three.js 的约定自己算（列主序、欧拉 XYZ、角度制），服务端不用加载 three；和浏览器里 matrixWorld.decompose 的结果一致。

const D2R = Math.PI / 180
const round = v => Math.round(v * 1e6) / 1e6

function quat([x, y, z]) {
  const c1 = Math.cos(x * D2R / 2), c2 = Math.cos(y * D2R / 2), c3 = Math.cos(z * D2R / 2)
  const s1 = Math.sin(x * D2R / 2), s2 = Math.sin(y * D2R / 2), s3 = Math.sin(z * D2R / 2)
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3]
}
function composeQ(p, [x, y, z, w], s) {
  const x2 = x + x, y2 = y + y, z2 = z + z
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2
  return [(1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    p[0], p[1], p[2], 1]
}
const compose = (p, r, s) => composeQ(p, quat(r), s)
function multiply(a, b) {
  const m = new Array(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) m[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
  return m
}
// 同 three 的 Matrix4.decompose → Euler.setFromQuaternion：带切变（分组非等比缩放 + 成员转过）时两边给的旋转也一样
function decompose(m) {
  let sx = Math.hypot(m[0], m[1], m[2])
  const sy = Math.hypot(m[4], m[5], m[6]), sz = Math.hypot(m[8], m[9], m[10])
  const det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2])
  if (det < 0) sx = -sx
  const a11 = m[0] / sx, a21 = m[1] / sx, a31 = m[2] / sx, a12 = m[4] / sy, a22 = m[5] / sy, a32 = m[6] / sy, a13 = m[8] / sz, a23 = m[9] / sz, a33 = m[10] / sz
  const trace = a11 + a22 + a33
  let q
  if (trace > 0) { const k = .5 / Math.sqrt(trace + 1); q = [(a32 - a23) * k, (a13 - a31) * k, (a21 - a12) * k, .25 / k] }
  else if (a11 > a22 && a11 > a33) { const k = 2 * Math.sqrt(1 + a11 - a22 - a33); q = [.25 * k, (a12 + a21) / k, (a13 + a31) / k, (a32 - a23) / k] }
  else if (a22 > a33) { const k = 2 * Math.sqrt(1 + a22 - a11 - a33); q = [(a12 + a21) / k, .25 * k, (a23 + a32) / k, (a13 - a31) / k] }
  else { const k = 2 * Math.sqrt(1 + a33 - a11 - a22); q = [(a13 + a31) / k, (a23 + a32) / k, .25 * k, (a21 - a12) / k] }
  const r = composeQ([0, 0, 0], q, [1, 1, 1]), m11 = r[0], m12 = r[4], m13 = r[8], m22 = r[5], m23 = r[9], m32 = r[6], m33 = r[10]
  const y = Math.asin(Math.max(-1, Math.min(1, m13)))
  const [x, z] = Math.abs(m13) < .9999999 ? [Math.atan2(-m23, m33), Math.atan2(-m12, m11)] : [Math.atan2(m32, m22), 0]
  return { position: [m[12], m[13], m[14]].map(round), rotation: [x, y, z].map(v => round(v / D2R)), scale: [sx, sy, sz].map(round) }
}
const point = (m, p) => [0, 1, 2].map(i => round(m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]))

/** 对象自己那一层的变换（缩放 = scale × uniformScale，和浏览器 renderFrame 一样） */
export function objectMatrix(o) {
  const k = o.uniformScale ?? 1
  return compose(o.position || [0, 0, 0], o.rotation || [0, 0, 0], (o.scale || [1, 1, 1]).map(v => v * k))
}

/** 分组 id → 直属成员个数 */
export function groupMemberCounts(objects) {
  const counts = new Map(objects.filter(o => o.kind === 'group').map(o => [o.id, 0]))
  for (const o of objects) if (counts.has(o.parent)) counts.set(o.parent, counts.get(o.parent) + 1)
  return counts
}

/** 新分组的名字：「分组」+（现有分组个数 + 1），不去重（解组后再打组可能得到第二个「分组2」） */
export function nextGroupName(objects) {
  return '分组' + (objects.filter(o => o.kind === 'group').length + 1)
}

/**
 * 解散一个分组：成员按分组的（静态）变换换算到分组所在那一层，parent 改成分组的 parent；
 * 成员自己的关键帧同样换算；分组对象连同它的关键帧 / 曲线删掉。返回新的 objects 数组（成员对象原地改）。
 */
export function dissolveGroup(objects, id) {
  const g = objects.find(o => o.id === id && o.kind === 'group')
  if (!g) return objects
  const G = objectMatrix(g)
  for (const o of objects) {
    if (o.parent !== id) continue
    if (o.kind === 'empty') o.position = point(G, o.position)
    else {
      const d = decompose(multiply(G, objectMatrix(o))), k = o.uniformScale ?? 1, scale0 = o.scale || [1, 1, 1]
      o.position = d.position; o.rotation = d.rotation; o.scale = d.scale.map(v => round(v / k))
      for (const key of o.keys || []) {
        if (!Array.isArray(key.position) || !Array.isArray(key.rotation)) continue
        const ks = key.uniformScale ?? k, base = Array.isArray(key.scale) ? key.scale : null
        const kd = decompose(multiply(G, compose(key.position, key.rotation, (base || scale0).map(v => v * ks))))
        key.position = kd.position; key.rotation = kd.rotation
        if (base) key.scale = kd.scale.map(v => round(v / ks))
      }
    }
    if (g.parent) o.parent = g.parent
    else delete o.parent
  }
  return objects.filter(o => o.id !== id)
}

/**
 * 把直属成员不到 2 个的分组全部解散（解散一个可能让外层分组也不够 2 个，所以一直做到没有为止）。返回 {objects, dissolved}。
 */
export function dissolveSmallGroups(objects) {
  const dissolved = []
  for (;;) {
    const id = [...groupMemberCounts(objects)].find(([, n]) => n < 2)?.[0]
    if (!id) return { objects, dissolved }
    objects = dissolveGroup(objects, id)
    dissolved.push(id)
  }
}

/** 对象在世界里的（静态）位置 / 旋转 / 缩放：把所有上层分组的变换乘上去；缩放已除掉对象自己的 uniformScale（和存档字段同口径） */
export function worldTransform(objects, o) {
  let m = objectMatrix(o), p = objects.find(x => x.id === o.parent), guard = 0
  while (p && guard++ < 64) { m = multiply(objectMatrix(p), m); p = objects.find(x => x.id === p.parent) }
  const d = decompose(m), k = o.uniformScale ?? 1
  return { position: d.position, rotation: d.rotation, scale: d.scale.map(v => round(v / k)) }
}
