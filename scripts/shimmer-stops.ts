/**
 * 文字流光那道渐变的 stop 是**算出来的**，这份是算式。
 *
 * 出处：`src/web/canvas.ts` 里 #wflow 那段。
 * 连线上的流光每段挂一道 linearGradient，alpha 从段尾的 0 连续升到段头的 .9 ——
 * 也就是「连续、头亮尾淡、没有台阶」。这份把同一个形状换算到文字上。
 *
 * 为什么不是手挑的几个色：手挑必然挑成对称的（人对称着看好看），
 * 而对称三角在峰上留一道折 —— 那正是 2026-08-25 用户报连线流光
 * 「像 2~3 段不同透明度拼起来的」的同一个病。smoothstep 两端导数为 0，折才没有。
 *
 * 改了数就重跑这份，把输出的那行贴回 `src/web/canvas.ts` 的 `.wk-shim`。
 *
 * **输出的是 `color-mix`，不是写死的十二个 hex**（2026-09-04）。
 * 理由是流光这套语言这一轮铺到了第三、第四处（生成中的卡面、分镜表的「合成中」徽标），
 * 而那两处的底色不是 Agent 抽屉那身灰：卡面是紫底白字、徽标是蓝底蓝字。
 * 写死 hex 就得按底色抄三份渐变，抄三份下次只会有一份被调 ——
 * 跟 meshLayers() 那儿是同一条理由。
 * 改成两头取 `var(--shim-a)` / `var(--shim-b)`、中间按同一套权重 `color-mix`，
 * 形状（smoothstep、头 6% 尾 24%）一处定义，配色各站自己给两个端点。
 *
 *   node scripts/shimmer-stops.ts
 */

/** 平滑阶跃：两端导数为 0，所以拼接处不会留折 */
const ss = (t: number) => t * t * (3 - 2 * t)

/*
 * 两个端点不再写死颜色，交给用它的那一处给：
 *   --shim-a 静止态的字色（Agent 抽屉是 --c919191）
 *   --shim-b 亮带顶（Agent 抽屉是 --cf7f7f7）
 * v 是「离 a 多远」，正好是 color-mix 里 b 的百分比。
 * v=0 / v=1 直接写 var()，省掉两头那几个没意义的 color-mix。
 */
const mix = (v: number) =>
  v <= 0 ? 'var(--shim-a)'
    : v >= 1 ? 'var(--shim-b)'
      : `color-mix(in srgb,var(--shim-b) ${(v * 100).toFixed(2)}%,var(--shim-a))`

/*
 * 行进方向：background-position 从 120% 走到 -20%，亮带在字上从左扫到右，
 * 所以「头」是 f 大的那一侧、「尾」是 f 小的那一侧。
 * 头 6% / 尾 24%（1:4）—— 逼近「几乎全是尾巴」的彗星。
 */
const HEAD_F = 0.60
const HEAD_W = 0.06
const TAIL_W = 0.24
const TAIL_N = 6               // 尾巴采 6 段：linear 插值和真曲线的最大偏差 < 3/255，肉眼分不出
const HEAD_N = 3

const pts: Array<[string, number]> = [['0%', 0], [((HEAD_F - TAIL_W) * 100).toFixed(0) + '%', 0]]
for (let i = 1; i <= TAIL_N; i++) {
  const v = i / TAIL_N
  pts.push([((HEAD_F - TAIL_W + TAIL_W * v) * 100).toFixed(0) + '%', ss(v)])
}
for (let i = 1; i <= HEAD_N; i++) {
  const u = i / HEAD_N
  pts.push([((HEAD_F + HEAD_W * u) * 100).toFixed(0) + '%', 1 - ss(u)])
}
pts.push(['100%', 0])

const seen = new Set<string>()
const uniq = pts.filter(([p]) => !seen.has(p) && seen.add(p))
console.log('linear-gradient(90deg,' + uniq.map(([p, v]) => mix(v) + ' ' + p).join(',') + ')')
console.log('\n采样表（v = 亮度权重）:')
for (const [p, v] of uniq) console.log('  ' + p.padStart(5) + '  ' + v.toFixed(3) + '  ' + mix(v))
