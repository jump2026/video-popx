/** Offline regression: legacy tool rules cannot change provider prices or charge members. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'

process.env.DATA_DIR = mkdtempSync('/tmp/popxtv-toolprice-')
const { artifacts, canvasToolPrefs, db, films, nodes } = await import('../src/db/index.ts')
const { billableTool, toolPriceRule } = await import('../src/domain/canvas-tools.ts')
const {
  MAX_FLAT, MAX_MULTIPLIER, clampPriceValue, isPriceMode, ruleFromSnapshot, snapshotRule,
  toolOfNode, toolOfOperation, toolOfPlaybook, toolPrice,
} = await import('../src/domain/tool-pricing.ts')
const { toolCharged, toolStamp } = await import('../src/pipeline/generate.ts')
const { quoteOne } = await import('../src/domain/quote.ts')
import type { Discovery } from '../src/gateway/client.ts'

/** 一颗假模型，5 秒 × 10 点/秒 = 50 点。不联网，这道闸要验的不是网关报价对不对 */
const discovery = {
  imageModels: [], imageModelDefault: undefined, channels: [], imageOperations: [],
  fetchedAt: Date.now(), seedanceFixes: [],
  videoModels: [{
    id: 'gate-video', pointRate: 10, durations: [5], resolutions: ['720p'],
    defaults: { durationSeconds: 5, resolution: '720p' },
  }],
} as unknown as Discovery

const ask = (tool?: string) => quoteOne(
  { type: 'video', model: 'gate-video', params: { durationSeconds: 5, resolution: '720p' }, tool },
  discovery,
)

/** 造一张已经盖过章的产物行，拿它验结算那一侧 */
const film = films.create({ title: '耗点闸', ownerSub: 'toolprice-gate' })
const node = nodes.create(film.id, { type: 'video', name: '闸', x: 0, y: 0, params: {} })
const stamped = (tool: string) => artifacts.create({
  filmId: film.id, nodeId: node.id, kind: 'video', model: 'gate-video', prompt: '闸',
  params: { ...toolStamp(tool) },
})

try {
  for (const rule of [null, { mode: '', value: 3 }, { mode: 'x', value: 2 }, { mode: 'x', value: 0.5 }, { mode: 'x', value: 0 }, { mode: 'flat', value: 7 }] as const) {
    assert.equal(toolPrice(rule, 50), 50)
    assert.equal(toolPrice(rule, null), null)
    assert.equal(toolPrice(rule, Number.NaN), null)
    assert.equal(toolPrice(rule, 0), 0)
  }
  assert.equal(toolPrice({ mode: 'x', value: 1.1 }, 12), 12)
  assert.equal(clampPriceValue('x', 200), MAX_MULTIPLIER)
  assert.equal(clampPriceValue('flat', 1e9), MAX_FLAT)
  assert.equal(clampPriceValue('x', -5), 0)
  assert.equal(clampPriceValue('x', 'abc'), 0)
  assert.equal(clampPriceValue('x', 1.23456), 1.235)
  assert.ok(isPriceMode('') && isPriceMode('x') && isPriceMode('flat'))
  assert.ok(!isPriceMode('X') && !isPriceMode('percent') && !isPriceMode(null))
  const plain = ask()
  assert.equal(plain.points, 50)
  for (const pref of [{ priceMode: 'x', priceValue: 2 }, { priceMode: 'flat', priceValue: 7 }] as const) {
    canvasToolPrefs.patch('image', 'light', pref)
    assert.equal(toolPriceRule('light'), null, 'Old persisted markups cannot be used by new calls')
    assert.deepEqual(ask('light'), plain, 'A provider quote cannot be marked up')
    const artifact = stamped('light')
    assert.deepEqual(artifact.params, { tool: 'light' })
    assert.equal(toolCharged(artifact, 50), 50)
    assert.equal(toolCharged(artifact, null), null)
    assert.equal(artifacts.get(artifact.id)!.upstreamPoints, null)
    assert.equal(canvasToolPrefs.list().find(p => p.grp === 'image' && p.toolId === 'light')?.priceValue, pref.priceValue, 'Historical pricing settings must not be erased')
  }
  assert.equal(billableTool('imgdl'), null)
  assert.equal(toolPriceRule('imgdl'), null)

  /* ⑩b 抄下来那份自己也得经得起脏数据：手改 params 也不能越过上下限 */
  assert.deepEqual(ruleFromSnapshot({ mode: 'x', value: 999 }), { mode: 'x', value: MAX_MULTIPLIER })
  assert.equal(ruleFromSnapshot({ mode: '', value: 3 }), null, '空档位的快照该读作「按上游」')
  assert.equal(ruleFromSnapshot(null), null)
  assert.equal(ruleFromSnapshot('x2'), null, '存量行里 params.toolPrice 不是对象，不许炸')
  assert.equal(snapshotRule(null), null)

  /*
   * ⑪ **认工具身份只有这一张表。** dispatch（下单盖章）和报价两条路共用它 ——
   * 各写一份的话，报价和实扣会在某一天悄悄分家，而那种错要等用户投诉才看得见。
   * 顺带保证映射出来的每个 id 都真配得着价：映射到一个 `local` 的 id 上，
   * 后台那一格根本不给控件，配了也永远不生效。
   */
  assert.equal(toolOfNode({ type: 'image', data: { playbook: 'cinematic-lighting' } }), 'light')
  assert.equal(toolOfNode({ type: 'image', data: { playbook: 'whatever-new' } }), 'grid', '认不出的玩法该落到玩法总入口')
  assert.equal(toolOfNode({ type: 'image', data: {} }), null, '普通图片卡不在条上，按上游收')
  assert.equal(toolOfNode({ type: 'video', params: { segSrc: 'x' } }), 'retake')
  assert.equal(toolOfNode({ type: 'video', params: {} }), null)
  assert.equal(toolOfNode({ type: 'breakdown' }), 'breakdown')
  assert.equal(toolOfNode({ type: 'script' }), 'regen')
  assert.equal(toolOfNode({ type: 'text' }), null)
  assert.equal(toolOfOperation('layer-separation'), 'layers')
  assert.equal(toolOfOperation('brand-new-op'), 'hd', '上游新加的操作只可能从高清那个浮层里按出来')
  for (const id of ['light', 'angle', 'pano', 'tone', 'grid', 'retake', 'breakdown', 'regen', 'hd', 'element', 'layers', 'video-hd']) {
    assert.ok(billableTool(id), '映射表指向「' + id + '」，可它配不着价')
  }
  assert.equal(toolOfPlaybook(''), null)
  assert.equal(toolOfPlaybook(undefined), null)

  console.log('PASS: provider tool prices unchanged, unknown stays null, legacy markups retained but inactive, operation/playbook mappings preserved')
} finally { db.close();rmSync(process.env.DATA_DIR!, { recursive: true, force: true }) }
