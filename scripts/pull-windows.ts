#!/usr/bin/env node
/*
 * 抓一份**公开的上下文窗口规格**，生成 `src/gateway/model-windows.ts`。
 *
 * 为什么要有这份表（2026-09-02 用户问「为何圆圈的百分比又被改成了文本」之后量出来的）：
 * 界面上那颗上下文余量环只在**知道窗口**时画，而中转的价目表只给一半模型标了窗口 ——
 * 当天数的：112 个新代模型里，中转标了 50 个，我们自己那张手抄表 4 个，**剩下 58 个没有**。
 * 换个底座（那天是 grok-4.6）就掉进没标的那一半，环退成绝对数「40.2k」。
 * 比环更贵的是压缩：窗口不明时压缩退到 128K 兜底、60% 触发，
 * 也就是 grok-4.6 那样的模型**76.8k 就压一次**，而它公开规格是 500K。
 *
 * 用户拍的板是「按市面上公开的该模型对应的上下文去，没有参数的（就空着）」。
 * 所以这份表抄的是公开规格，不是猜测 —— 猜测那一档仍然只喂压缩、不喂环。
 *
 * 为什么是生成的文件、不是运行时去抓：
 * 1. 容器在中国大陆，openrouter.ai 通不通不由我们说了算。生成物**零运行时依赖**，
 *    抓不到只是这次不更新，不会让线上少一颗环。
 * 2. 上游改数的频率是「月」，我们重启的频率是「天」—— 没必要每次启动都去问。
 *
 * 用法：
 *   node --env-file-if-exists=.env scripts/pull-windows.ts        # 抓 + 写文件
 *   node --env-file-if-exists=.env scripts/pull-windows.ts --dry  # 只打印差异，不写
 *
 * 两条口径，别改反了：
 * · 同一个名字被多家转（`x/gemini-3.5-flash` 和 `y/gemini-3.5-flash`）时取**最小**的那个数。
 *   报大了的后果是压缩压得太晚、请求超模型上限直接失败；报小了只是早压一点。
 * · 中转 `tags` 里标了的**永远压过这份表**（`llm.ts` 的 knownWindow 里排的序）——
 *   服务这一发请求的是中转，它说 gpt-5.6-sol 是 372K，那 openrouter 写 1050000 也没用。
 */
import { writeFile } from 'node:fs/promises'
import { relayModels, windowFromTags } from '../src/gateway/llm.ts'

const SRC = 'https://openrouter.ai/api/v1/models'
const OUT = new URL('../src/gateway/model-windows.ts', import.meta.url)
const dry = process.argv.includes('--dry')

/** 和 llm.ts 里那个 normModel 必须一模一样，改一个就得改另一个 */
const norm = (id: string) =>
  id.trim().toLowerCase().split('/').pop()!.replace(/[._]/g, '-').replace(/-latest$/, '')

const res = await fetch(SRC, { signal: AbortSignal.timeout(30_000) })
if (!res.ok) throw new Error(`抓不到 ${SRC}：${res.status}`)
const body = (await res.json()) as {
  data?: { id: string; context_length?: number; top_provider?: { max_completion_tokens?: number } }[]
}
const rows = body.data ?? []
if (rows.length < 50) throw new Error(`只回了 ${rows.length} 行，看着不像整份清单，不敢拿它覆盖`)

const win = new Map<string, number>()
/*
 * **第二张表：这个模型一发最多能吐多少 token**（`top_provider.max_completion_tokens`）。
 *
 * 为什么也要抓（2026-09-11）：窗口管的是「什么时候该压」，这一栏管的是「压缩那一发本身能不能成」。
 * 我们给摘要固定要 16000 输出 token，而 438 个模型里 **33 个的上限不到 8192、9 个不到 4096**
 * （当天实拉的分布：<4k 9 个、4k–8k 24 个、8k–16k 14 个）。
 * 上限 4096 的模型碰上「写 3000 个汉字的摘要」= 每次都截断 → 压缩每次都失败 →
 * 冷却五分钟再试一次 → 这条会话**从此再没压缩过**，一路涨到撞窗口报错。
 * 后台换个底座就可能换进这一档，而症状（「压缩刚完又压」）跟模型强弱毫无关系。
 *
 * 同名多家转仍取**最小**，口径和窗口那栏一致：报大了会 400 / 截断，报小了只是摘要短一点。
 */
const out = new Map<string, number>()
for (const r of rows) {
  const k = norm(r.id)
  const w = Math.floor(Number(r.context_length ?? 0))
  if (w > 0) {
    // 同名多家转：取最小的那个 —— 理由见文件头
    win.set(k, Math.min(win.get(k) ?? Number.MAX_SAFE_INTEGER, w))
  }
  const o = Math.floor(Number(r.top_provider?.max_completion_tokens ?? 0))
  if (o > 0) out.set(k, Math.min(out.get(k) ?? Number.MAX_SAFE_INTEGER, o))
}

/* 交叉验证：中转自己标过窗口的那些，两边对不对得上。
   对不上不阻断（多数是 1000000 / 1048576 这种十进制与二进制的差），只打出来给人看一眼 */
let same = 0
const off: string[] = []
try {
  for (const m of await relayModels()) {
    const a = windowFromTags(m.tags)
    const b = win.get(norm(m.id))
    if (!a || !b) continue
    if (a === b) same++
    else if (Math.abs(a - b) / Math.max(a, b) > 0.06) off.push(`${m.id}: 中转 ${a} / 公开 ${b}`)
  }
  console.log(`交叉验证：两边都有数的里，一致 ${same} 条，差得超过 6% 的 ${off.length} 条`)
  for (const s of off) console.log('  ', s)
} catch (e) {
  console.log('（拿不到中转清单，跳过交叉验证：' + (e as Error).message + '）')
}

const keys = [...win.keys()].sort()
const outKeys = [...out.keys()].sort()
const lit = (k: string) => (/^[a-z][\w-]*$/.test(k) ? `'${k}'` : JSON.stringify(k))
const day = new Date().toISOString().slice(0, 10)
const text = `/*
 * **生成的文件，别手改** —— 改 \`scripts/pull-windows.ts\` 然后重跑它。
 *
 * 各家公开的规格，抓自 openrouter.ai/api/v1/models，${day}：
 * 上下文窗口 ${keys.length} 条、单发输出上限 ${outKeys.length} 条。
 * 键是规范化后的名字：小写、去掉厂商前缀、\`.\` 和 \`_\` 换成 \`-\`、去掉 \`-latest\`。
 *
 * 这是**公布过的规格**，不是猜测 —— 所以它喂界面上那颗上下文环。
 * 猜测那一档是 \`LLM_CONTEXT_WINDOW_FALLBACK\`，只喂自动压缩，见 domain/agent.ts。
 * 查表顺序在 \`llm.ts\` 的 \`knownWindow\`：中转标的 ＞ 环境变量 ＞ 手抄表 ＞ 这份。
 */
export const PUBLIC_WINDOWS: Record<string, number> = {
${keys.map((k) => `  ${lit(k)}: ${win.get(k)},`).join('\n')}
}

/*
 * **一发最多吐多少 token**（openrouter 的 \`top_provider.max_completion_tokens\`）。
 *
 * 窗口说的是「装得下多少」，这一栏说的是「一次能写出多少」，两件事 ——
 * 同一个模型两栏差一个量级是常态（claude-haiku-4-5：窗口 200000、输出 64000）。
 * 用处见 \`llm.ts\` 的 \`resolveMaxOutput\`：主回合和**压缩摘要那一发**的
 * \`max_output_tokens\` 都得先被它压一道，否则上限 4096 的模型每次压缩都截断。
 */
export const PUBLIC_MAX_OUTPUT: Record<string, number> = {
${outKeys.map((k) => `  ${lit(k)}: ${out.get(k)},`).join('\n')}
}
`
if (dry) {
  console.log(`--dry：会写 窗口 ${keys.length} 条 / 输出上限 ${outKeys.length} 条到 src/gateway/model-windows.ts，没写`)
} else {
  await writeFile(OUT, text)
  console.log(`✓ 写好 src/gateway/model-windows.ts：窗口 ${keys.length} 条、输出上限 ${outKeys.length} 条`)
}
