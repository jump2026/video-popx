/**
 * 「这个模型的这一档为什么不能用」—— 一次把三方证据摆到一起，只读、不下单、不花钱。
 *
 * 面板上一档模式不可用只有三个来源，而它们要做的处置是相反的
 * （换模型 / 报上游 / 改连线），可页面上看着都是一行灰字，所以查的时候必须分开问：
 *
 *   1. 网关**声明**里有没有这一档   → 没有就根本不该列（canvas.ts 的 modeAvail 第一刀）
 *   2. 我们的**实测拒绝表**判没判死 → refusedVideoModes，判据在 domain/refusals.ts
 *   3. 历史订单**长什么样**          → 判死是从这些行算出来的，得能翻到原始行
 *
 * 用法：
 *   node scripts/diag-mode.ts            # 全部视频模型
 *   node scripts/diag-mode.ts omni       # 只看 id 里带 omni 的
 *
 * 只开只读连接、只发一个 GET，跑多少遍都不会改任何东西。
 */
import { DatabaseSync } from 'node:sqlite'
import { config } from '../src/config.ts'

const filter = (process.argv[2] || '').toLowerCase()
const DB = (process.env.DATA_DIR || './data') + '/popxtv.db'

/* ---- 1. 历史订单（只读连接，绝不碰 -wal 之外的任何东西） ---- */
const db = new DatabaseSync(DB, { readOnly: true })
type Row = { model: string; status: string; params: string; error: string | null; createdAt: number }
const rows = db
  .prepare(`SELECT model, status, params, error, createdAt FROM artifacts WHERE kind='video' ORDER BY createdAt`)
  .all() as unknown as Row[]

/* ---- 2. 复刻 domain/refusals.ts 的判据 ----
 * 故意不 import src/db：那一份是读写连接、启动时会跑建表和迁移，
 * 拿它查一次活库等于为了看一眼把整套迁移在生产库上又跑一遍。判据只有十来行，抄过来更安全。 */
const OPTIONAL = ['generateAudio', 'watermark', 'webSearch', 'negativePrompt', 'numInferenceSteps', 'seed']
const optionalSent = (p: Record<string, unknown>) => OPTIONAL.filter((f) => p[f] !== undefined && p[f] !== null)
const shapeOf = (p: Record<string, unknown>) =>
  Array.isArray(p.referenceVideos) && p.referenceVideos.length > 0 ? 'withVideo' : 'plain'
const accepted = (s: string) => s === 'completed' || s === 'running'
const refusedRow = (s: string, e: string | null) => s === 'failed' && (e ?? '').includes('unsupported_parameter')

function refusedModes(model: string, shape: string): string[] {
  const bad = new Set<string>(), ok = new Set<string>()
  for (const r of rows) {
    if (r.model !== model) continue
    let p: Record<string, unknown>
    try { p = JSON.parse(r.params) } catch { continue }
    const mode = p.mode
    if (typeof mode !== 'string' || shapeOf(p) !== shape) continue
    if (refusedRow(r.status, r.error)) { if (!optionalSent(p).length) bad.add(mode) }
    else if (accepted(r.status)) ok.add(mode)
  }
  for (const m of ok) bad.delete(m)
  return [...bad]
}

/* ---- 3. 网关声明 ---- */
const base = config.generation.baseUrl
const key = config.generation.configured ? config.generation.apiKey : ''
let declared = new Map<string, { modes: string[]; refImg: number; refVid: number; durations: string[] }>()
if (base && key) {
  try {
    const r = await fetch(`${base}/v1/videos/models`, { headers: { authorization: `Bearer ${key}` } })
    if (!r.ok) console.log(`网关 /v1/videos/models → HTTP ${r.status}，这一栏空着`)
    else {
      const j = (await r.json()) as { items?: { id: string; modes?: string[]; durations?: unknown[]; maxReferenceImages?: number; maxReferenceVideos?: number }[] }
      for (const m of j.items || []) {
        declared.set(m.id, {
          modes: m.modes || [], refImg: m.maxReferenceImages ?? 0, refVid: m.maxReferenceVideos ?? 0,
          // 连**类型**一起记：`seconds of type string` 那个错就是数字/字符串对不上，
          // 只看值看不出来（8 和 "8" 打印出来一模一样）
          durations: (m.durations || []).map((d) => `${JSON.stringify(d)}<${typeof d}>`),
        })
      }
    }
  } catch (e) {
    console.log('网关拉不到：' + (e instanceof Error ? e.message : String(e)))
  }
} else {
  console.log('没有生成网关密钥，声明那一栏空着（用 --env-file-if-exists=.env 带上）')
}

/* ---- 输出 ---- */
const models = [...new Set([...rows.map((r) => r.model), ...declared.keys()])]
  .filter((m) => !filter || m.toLowerCase().includes(filter))
  .sort()

for (const model of models) {
  const d = declared.get(model)
  console.log(`\n━━━ ${model} ━━━`)
  console.log(`  网关声明的档 : ${d ? (d.modes.length ? d.modes.join(', ') : '(空)') : '(不在清单里，可能已下架)'}` +
    (d ? `   参考上限 图${d.refImg} / 视频${d.refVid}` : ''))
  if (d) console.log(`  声明的时长   : ${d.durations.length ? d.durations.join(', ') : '(空 = 不设限，我们送什么就是什么)'}`)
  console.log(`  判死(plain)  : ${JSON.stringify(refusedModes(model, 'plain'))}      ← 面板置灰用的就是这个`)
  console.log(`  判死(带视频) : ${JSON.stringify(refusedModes(model, 'withVideo'))}`)
  const mine = rows.filter((r) => r.model === model)
  if (!mine.length) { console.log('  历史订单     : 一单都没下过'); continue }
  console.log(`  历史订单     : ${mine.length} 单`)
  for (const r of mine.slice(-8)) {
    let p: Record<string, unknown> = {}
    try { p = JSON.parse(r.params) } catch { /* 老行可能不是 JSON，照样把状态打出来 */ }
    const t = new Date(r.createdAt + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ')
    const opt = optionalSent(p)
    console.log(`    ${t} | ${String(p.mode ?? '?').padEnd(16)} | ${shapeOf(p).padEnd(9)} | ${r.status.padEnd(9)}` +
      (opt.length ? ` | 送了 ${opt.join(',')}` : '') +
      (r.error ? `\n        └ ${r.error.replace(/\s+/g, ' ').slice(0, 110)}` : ''))
    // 失败行把整份参数摊开：类型错（送了数字、上游要字符串）这种毛病，
    // 只看 mode 和 error 是看不出来的，得看见每个字段的**值和类型**
    if (true) {
      console.log('        · ' + Object.entries(p)
        .map(([k, v]) => `${k}=${JSON.stringify(v)}<${Array.isArray(v) ? 'array' : typeof v}>`).join('  '))
    }
  }
}
console.log('')
