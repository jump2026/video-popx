// 机位预设运镜（环绕 / 半弧 / 推近 / 拉远 / 升降 / 横移 / 螺旋上升）的几何。
// 纯函数，不碰 three：输入机位起点和注视点，交回路径点、关键帧、插值方式。
//
// 规则（d = 机位到注视点的距离，o = 机位 − 注视点）：
//   每种都是 2 秒；环绕 / 螺旋上升 4 段每段绕 Y 转 −90°，半弧 3 段每段 −60°，这三种 catmullRom、点是对称手柄；
//   推近 / 拉远 两点直线，终点 = 注视点 + 0.65o / 1.35o；升降 y + 0.35d；横移朝机位左手边水平挪 0.35d；
//   螺旋上升 = 环绕 + y 线性抬 0.35d。这四种 linear、点是 vertex。
//   「追加」接在上一段末尾再加 2 秒、从上一段终点按同规则算，整条轨的插值换成这一段的。
export const CAMERA_MOVE_SECONDS = 2
export const CAMERA_MOVES = ['环绕', '半弧', '推近', '拉远', '升降', '横移', '螺旋上升']

const sub = (a, b) => a.map((v, i) => v - b[i])
const add = (a, b) => a.map((v, i) => v + b[i])
const mul = (a, k) => a.map((v) => v * k)
const len = (a) => Math.hypot(...a)
// 绕 Y 轴转 θ（和 three 的 Vector3.applyAxisAngle((0,1,0), θ) 同一个方向约定）
const rotY = ([x, y, z], t) => [x * Math.cos(t) + z * Math.sin(t), y, -x * Math.sin(t) + z * Math.cos(t)]

/**
 * @param {string} name 七种之一
 * @param {number[]} position 机位起点（世界坐标）
 * @param {number[]} target 注视点
 * @returns {{ points: number[][], times: number[], interpolation: 'catmullRom'|'linear', mode: 'symmetric'|'vertex' }}
 *   points 是世界坐标的路径点，times 是相对这一段开头的秒数（0 … 2）
 */
export function cameraMovePoints(name, position, target) {
  const o = sub(position, target), d = len(o), T = CAMERA_MOVE_SECONDS
  const orbit = (steps, total, rise = 0) => Array.from({ length: steps + 1 }, (_, i) => {
    const p = add(target, rotY(o, (total * i) / steps))
    return rise ? add(p, [0, (rise * i) / steps, 0]) : p
  })
  const line = (end) => ({ points: [position, end], times: [0, T], interpolation: 'linear', mode: 'vertex' })
  const even = (n) => Array.from({ length: n }, (_, i) => +((T * i) / (n - 1)).toFixed(3))
  switch (name) {
    case '环绕': return { points: orbit(4, -2 * Math.PI), times: even(5), interpolation: 'catmullRom', mode: 'symmetric' }
    case '半弧': return { points: orbit(3, -Math.PI), times: even(4), interpolation: 'catmullRom', mode: 'symmetric' }
    case '螺旋上升': return { points: orbit(4, -2 * Math.PI, 0.35 * d), times: even(5), interpolation: 'catmullRom', mode: 'symmetric' }
    case '推近': return line(add(target, mul(o, 0.65)))
    case '拉远': return line(add(target, mul(o, 1.35)))
    case '升降': return line(add(position, [0, 0.35 * d, 0]))
    case '横移': {
      // 机位看向注视点的水平朝向 f；左手边 = (f.z, 0, −f.x)（three 右手系，相机 right = (−f.z, 0, f.x)）
      const f = sub(target, position), h = Math.hypot(f[0], f[2]) || 1
      const left = [f[2] / h, 0, -f[0] / h]
      return line(add(position, mul(left, 0.35 * d)))
    }
    default: throw Error('没有这种运镜：' + name)
  }
}
