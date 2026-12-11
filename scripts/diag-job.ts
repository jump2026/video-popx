/**
 * 「这一单到底扣没扣钱」—— 只发 GET，不下单、不花钱。
 *
 * 存在的理由是 `chargedPoints()` 那条四选一的回退链：
 *   billing.chargedPoints ?? pricing.chargedPoints ?? billing.reservedPoints ?? pricing.reservedPoints ?? points
 * 前两个是**真扣**，后两个是**预扣/冻结**（失败之后通常会解冻）。
 * 落进 `artifacts.points` 那一列的时候这个区别就没了 —— 都是一个数字。
 * 于是「这张卡花了 42 点」和「这张卡冻过 42 点、后来解了」在库里长得一模一样，
 * 而这两句话对用户的意思是相反的。要分开只能回头问网关的原文。
 *
 * 用法：
 *   node --env-file-if-exists=.env scripts/diag-job.ts <nodeId 或 jobId 前缀>
 */
import { DatabaseSync } from 'node:sqlite'
import { config } from '../src/config.ts'

const q = process.argv[2] || ''
const db = new DatabaseSync((process.env.DATA_DIR || './data') + '/popxtv.db', { readOnly: true })
type Row = { jobId: string; model: string; status: string; points: number | null; createdAt: number; error: string | null }
const rows = db.prepare(
  `SELECT jobId, model, status, points, createdAt, error FROM artifacts
    WHERE kind='video' AND jobId IS NOT NULL AND (nodeId LIKE ? OR jobId LIKE ?) ORDER BY createdAt`,
).all(`${q}%`, `${q}%`) as unknown as Row[]

if (!rows.length) { console.log(`没有匹配「${q}」且拿到过 jobId 的视频单`); process.exit(0) }

const base = config.generation.baseUrl
if (!config.generation.configured) { console.log('缺生成网关密钥，加 --env-file-if-exists=.env'); process.exit(1) }
const key = config.generation.apiKey

for (const r of rows) {
  const t = new Date(r.createdAt + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ')
  console.log(`\n━━━ ${t}  ${r.model}  ${r.status}  库里记 ${r.points ?? '—'} 点`)
  console.log(`    jobId ${r.jobId}`)
  try {
    const res = await fetch(`${base}/v1/videos/jobs/${r.jobId}`, { headers: { authorization: `Bearer ${key}` } })
    if (!res.ok) { console.log(`    网关 HTTP ${res.status}：${(await res.text()).slice(0, 200)}`); continue }
    const j = (await res.json()) as Record<string, unknown>
    console.log(`    status   : ${String(j.status)}`)
    console.log(`    billing  : ${JSON.stringify(j.billing ?? null)}`)
    console.log(`    pricing  : ${JSON.stringify(j.pricing ?? null)}`)
    if (j.points !== undefined) console.log(`    points   : ${JSON.stringify(j.points)}`)
    if (j.error) console.log(`    error    : ${JSON.stringify(j.error).slice(0, 240)}`)
  } catch (e) {
    console.log('    拉不到：' + (e instanceof Error ? e.message : String(e)))
  }
}
console.log('')
