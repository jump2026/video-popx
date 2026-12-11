/**
 * 产物落盘路径的撞名闸。
 *
 * 起因（2026-08-19）：画布 Agent 建的节点 id 是它自己编的、按内容命名的，
 * 同一批建的还共享前缀（`white-shot5-start` / `white-shot8-end`…）。
 * 而 `destFor` 当时取 nodeId **前 8 位**当文件名标签、靠 variant 分版本，
 * 可 variant 是按 nodeId 分作用域各从 v1 数起的 —— 于是八段完全不同的提示词
 * 算出同一个路径，`run_nodes` 并发 3 一起 writeFile，最后落地的那张赢。
 * 表现是「不同提示词的素材卡回来一模一样的图」，钱一张不少地花了。
 *
 * 这个脚本拿**真库里所有产物行**跑一遍现在的 `destFor`，看还有没有
 * 「归属不同却算出同一个路径」的。`tsc` 拦不住这种事（类型全对），
 * 只有拿真数据打一遍才看得见。
 *
 *   node scripts/check-dest.ts            # 默认 data/popxtv.db
 *   node scripts/check-dest.ts /tmp/x.db
 *
 * 注意它读的是**历史行**：历史行的 path 早就写死在库里了，这里重算只是拿它们
 * 当一批形状足够刁钻的真实输入 —— 尤其是那批 Agent 编的 id，人是想不出来的。
 */
import { DatabaseSync } from 'node:sqlite'
import { destFor } from '../src/pipeline/generate.ts'
import type { Artifact } from '../src/domain/types.ts'

const dbPath = process.argv[2] ?? 'data/popxtv.db'
const db = new DatabaseSync(dbPath, { readOnly: true })

const rows = db.prepare('SELECT * FROM artifacts').all() as unknown as Artifact[]

/** 谁的产物。同一归属重算出同一个路径是正常的（就是同一条），跨归属才是事故 */
const owner = (a: Artifact) => `${a.assetId ?? ''}|${a.shotId ?? ''}|${a.nodeId ?? ''}`

const byPath = new Map<string, Artifact[]>()
for (const a of rows) {
  // 资产产物不进影片目录，filmId 可能为空；destFor 里 assetId 分支先返回，安全
  if (!a.assetId && !a.filmId) continue
  const d = destFor(a)
  const key = `${d.dir}/${d.name}`
  byPath.set(key, [...(byPath.get(key) ?? []), a])
}

const clashes: { path: string; rows: Artifact[] }[] = []
for (const [path, list] of byPath) {
  if (new Set(list.map(owner)).size > 1) clashes.push({ path, rows: list })
}

console.log(`拿 ${rows.length} 条产物行重算了 ${byPath.size} 个落盘路径`)

if (clashes.length) {
  console.error(`\n✗ ${clashes.length} 组撞名 —— 归属不同却写同一个文件：\n`)
  for (const c of clashes.slice(0, 20)) {
    console.error(`  ${c.path}`)
    for (const a of c.rows) console.error(`    ← ${owner(a)}  ${a.id}`)
  }
  process.exit(1)
}

console.log('✓ 没有两条归属不同的产物算到同一个路径上')
