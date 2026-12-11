/**
 * 画布 Agent「别让人看着像 bug」那三件（2026-10-19）：
 *
 *   一、软失败判定：被退回、没改动、能自纠（未执行 + 可修正）才算软；硬失败、待确认都不算
 *   二、列表 / 对象被包成 JSON 字符串：照 schema 解析回来；schema 允许字符串的格不动；解析不了抛清楚是哪一格
 *   三、跑卡认第二张画布上的卡（原来只看默认画布，报「不在这部片里」），分组展开也按那组所在的画布
 *
 * 不联网、临时库、不花钱。
 *
 *   node scripts/check-agent-soft-fail.ts
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-softfail-`)
const { softFailOf, failedOf, coerceJsonStrings, AGENT_TOOLS } = await import('../src/domain/agent.ts')
const { expandRunTargets } = await import('../src/domain/run.ts')
const { films, nodes, canvases } = await import('../src/db/index.ts')

// 一
assert.equal(softFailOf({ 出错了: 'items 至少给一张', 未执行: true, 可修正: true }), true)
assert.equal(softFailOf({ 出错了: '这一轮里并排调了不同的工具…', 未执行: true, 可修正: true }), true)
assert.equal(softFailOf({ 出错了: '生成失败', 未执行: true }), false, '没写可修正的不算软')
assert.equal(softFailOf({ 出错了: '上游拒了' }), false)
assert.equal(softFailOf({ 还没跑: '确认卡已经摆在用户面前' }), false, '待确认不是失败')
assert.equal(failedOf({ 出错了: 'x', 未执行: true, 可修正: true }), true, '软失败仍是失败，模型那一侧照常看到错')

// 二
const updateCards = AGENT_TOOLS.find((t) => t.name === 'update_cards')!
const a1: Record<string, unknown> = { items: '[{"id":"n1","prompt":"改一下"}]' }
coerceJsonStrings(updateCards, a1)
assert.ok(Array.isArray(a1.items) && (a1.items as { id: string }[])[0]!.id === 'n1', '10-19 现场那种：items 包成字符串 → 解析回数组')
const a2: Record<string, unknown> = { items: '[{"id": 坏的}]' }
assert.throws(() => coerceJsonStrings(updateCards, a2), /items 要传数组，你传成了一段字符串，而且它不是合法 JSON/)
const a3: Record<string, unknown> = { items: [{ id: 'n1' }] }
coerceJsonStrings(updateCards, a3)
assert.ok(Array.isArray(a3.items), '本来就是数组的不动')
const withString = AGENT_TOOLS.find((t) => {
  const props = (t.parameters as { properties?: Record<string, { type?: unknown }> }).properties ?? {}
  return Object.values(props).some((p) => p.type === 'string')
})!
const strKey = Object.entries((withString.parameters as { properties: Record<string, { type?: unknown }> }).properties).find(([, p]) => p.type === 'string')![0]
const a4: Record<string, unknown> = { [strKey]: '["这本来就是一段字"]' }
coerceJsonStrings(withString, a4)
assert.equal(a4[strKey], '["这本来就是一段字"]', `schema 是字符串的格（${withString.name}.${strKey}）不动`)

// 三
const film = films.create({ title: '两张画布', ownerSub: null })
const c1 = canvases.defaultId(film.id)
const c2 = canvases.create(film.id, '画布 2').id
assert.notEqual(c1, c2)
const v2 = nodes.create(film.id, { type: 'video', name: '第二张画布上的视频卡', canvasId: c2 })
const g2 = nodes.create(film.id, { type: 'group', name: '第二张画布上的组', canvasId: c2 })
const kid = nodes.create(film.id, { type: 'image', name: '组里的图', canvasId: c2, parentId: g2.id })
assert.deepEqual(expandRunTargets(film.id, [v2.id]).ids, [v2.id], '点名第二张画布上的卡：认得')
assert.deepEqual(expandRunTargets(film.id, [g2.id]).ids, [kid.id], '第二张画布上的组：按那张画布展开')
assert.throws(() => expandRunTargets(film.id, ['不存在的']), /不在这部片里/)
const other = films.create({ title: '别的片', ownerSub: null })
const foreign = nodes.create(other.id, { type: 'video', name: '别的片的卡' })
assert.throws(() => expandRunTargets(film.id, [foreign.id]), /不在这部片里/, '别的片的卡照旧拦')

console.log('✓ 软失败判定 / 字符串包着的列表解析回来 / 跑卡认第二张画布上的卡和组')
