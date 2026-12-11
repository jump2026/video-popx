/**
 * 「这部片里哪几张视频卡是坏的、坏在哪」—— 只读，不下单、不花钱。
 *
 * 和 `diag-mode.ts` 是一对：那份按**模型**问「这一档能不能用」，
 * 这份按**片子**问「我这张卡怎么了」。分开是因为两个问题的答案来源不同 ——
 * 前者要问网关的声明，后者只要数库里的历史。
 *
 * 按 nodeId 归并：一张卡点三次重跑会留下三条产物行，
 * 不归并的话「几张卡坏了」会被数成「几单失败」，那是两个数。
 *
 * 用法：
 *   node scripts/diag-film.ts 露琪亚          # 片名模糊匹配
 *   node scripts/diag-film.ts 露琪亚 omni     # 再按模型筛
 */
import { DatabaseSync } from 'node:sqlite'

const [titleQ = '', modelQ = ''] = process.argv.slice(2)
const db = new DatabaseSync((process.env.DATA_DIR || './data') + '/popxtv.db', { readOnly: true })

const films = db.prepare(`SELECT id, title FROM films`).all() as unknown as { id: string; title: string }[]
const hits = films.filter((f) => !titleQ || (f.title || '').includes(titleQ))
if (!hits.length) {
  console.log(`没有片名含「${titleQ}」的工程。现有：\n  ` + films.map((f) => f.title).join('\n  '))
  process.exit(0)
}

type Row = {
  id: string; nodeId: string | null; model: string; status: string; params: string
  error: string | null; jobId: string | null; points: number | null; createdAt: number
}

for (const film of hits) {
  const rows = db.prepare(
    `SELECT id, nodeId, model, status, params, error, jobId, points, createdAt
       FROM artifacts WHERE filmId = ? AND kind = 'video' ORDER BY createdAt`,
  ).all(film.id) as unknown as Row[]
  const use = rows.filter((r) => !modelQ || r.model.toLowerCase().includes(modelQ.toLowerCase()))
  console.log(`\n══ ${film.title}  (${film.id})`)
  console.log(`   视频产物 ${rows.length} 条${modelQ ? `，其中 ${modelQ} 相关 ${use.length} 条` : ''}`)

  // 按节点归并：卡是节点，不是产物行
  const byNode = new Map<string, Row[]>()
  for (const r of use) {
    const k = r.nodeId ?? '(没绑节点)'
    if (!byNode.has(k)) byNode.set(k, [])
    byNode.get(k)!.push(r)
  }
  for (const [nodeId, list] of byNode) {
    const node = nodeId === '(没绑节点)'
      ? null
      : (db.prepare(`SELECT name, type FROM nodes WHERE id = ?`).get(nodeId) as unknown as { name: string; type: string } | undefined)
    const last = list[list.length - 1]!
    let p: Record<string, unknown> = {}
    try { p = JSON.parse(last.params) } catch { /* 老行 */ }
    console.log(`\n  ── ${node ? `「${node.name}」` : nodeId}  ${nodeId}`)
    console.log(`     ${list.length} 单｜最后一单：${last.model} / ${String(p.mode ?? '?')} / ${last.status}` +
      `｜jobId ${last.jobId ? last.jobId : '无'}｜扣点 ${last.points ?? '未结算'}`)
    // 有没有一单是成功的：决定「这张卡是坏的」还是「这张卡出过东西」
    const okOne = list.find((r) => r.status === 'completed')
    console.log(`     成功过：${okOne ? '有（' + new Date(okOne.createdAt + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ') + '）' : '没有'}`)
    // 逐单摊开。归并是为了数清「几张卡」，但「这张卡怎么坏的」必须看每一单 ——
    // 有没有 jobId、扣没扣点，同一张卡上的不同单可以完全不一样
    for (const r of list) {
      let q: Record<string, unknown> = {}
      try { q = JSON.parse(r.params) } catch { /* 老行 */ }
      const t = new Date(r.createdAt + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ')
      console.log(`       ${t} | ${r.model.padEnd(18)} | ${String(q.mode ?? '?').padEnd(12)} | ${r.status.padEnd(9)}` +
        ` | jobId ${r.jobId ?? '无'} | 点 ${r.points ?? '—'}` +
        (r.error ? `\n           └ ${r.error.replace(/\s+/g, ' ').slice(0, 110)}` : ''))
    }
  }
}
console.log('')
