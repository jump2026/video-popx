/**
 * 证明顶栏那个 `?tier=` 真的走到了生成请求里，而且不写回节点参数。
 *
 * 用 dry-run + 独立测试库：不下单、不扣点、不碰生产数据。
 * 跑法：node scripts/probe-tier.ts
 */
import { rmSync } from 'node:fs'

process.env.DATA_DIR = './data/.tierprobe'
rmSync('./data/.tierprobe', { recursive: true, force: true })

const { films, shots, nodes } = await import('../src/db/index.ts')
const { runNode } = await import('../src/domain/run.ts')

const film = films.create({ title: '档位探针', logline: '只为验证参数优先级' })
const shot = shots.create(film.id, { plotDescription: '测试镜头', durationSeconds: 5 })
const node = nodes.create(film.id, { type: 'video', name: '测试视频' })
nodes.update(node.id, { refKind: 'shot', refId: shot.id, params: { tier: 'draft' } })

console.log(`节点自己的档位: draft（草稿模型 ${film.draftVideoModel} / 成片模型 ${film.finalVideoModel}）\n`)

for (const override of [null, 'draft', 'final'] as const) {
  const notes: string[] = []
  const r = await runNode(node.id, {
    dryRun: true,
    tier: override,
    onEvent: (e) => {
      if (e.type === 'note') notes.push(e.message)
    },
  })
  console.log(`覆盖 = ${override ?? '不传'}  → ${r.status}${r.message ? ' / ' + r.message : ''}`)
  for (const n of notes) console.log(`   ${n}`)
  const after = nodes.get(node.id)!
  console.log(`   跑完之后节点参数里的 tier = ${JSON.stringify(after.params.tier)}\n`)
}

rmSync('./data/.tierprobe', { recursive: true, force: true })
