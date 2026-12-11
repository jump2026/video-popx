/**
 * 脚本卡回归：镜头和资产存在卡上、三步各自闸住、建组只建卡不下单、
 * 编辑存盘的派生格现算、画布 Agent 创建/运行脚本卡硬拦。
 * 会写库，必须由 package script 指向一次性 DATA_DIR。
 */
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'

const dir = process.env.DATA_DIR ?? ''
if (!dir || resolve(dir) === resolve('./data')) {
  throw new Error('必须把 DATA_DIR 指向临时目录，禁止对生产库运行脚本卡回归')
}

const { edges, films, nodes, shots } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const { assertAgentMayCreateNodeType, assertAgentMayRunNode } = await import('../src/domain/agent.ts')
const sc = await import('../src/domain/scriptCard.ts')

const ownerSub = 'script-alignment-user'
const film = films.create({ title: '脚本卡回归', ownerSub })
const script = nodes.create(film.id, { type: 'script', name: '脚本 V2 1', params: { prompt: '女孩在雪夜便利店门口撑伞。' } })
const usage = { inputTokens: 10, outputTokens: 10, cachedTokens: 0, cacheWriteTokens: 0 }
const shot = (n: number, extra: Record<string, unknown> = {}) => ({
  shotNumber: n, durationSeconds: 4, plotDescription: '女孩站在雪夜便利店门口', shotSize: '中景', cameraAngle: '平视',
  cameraMovement: '固定', characterAction: '撑伞', emotion: '平静', sceneTags: '雪夜', lightingAndAtmosphere: '便利店暖光',
  audioEffects: '风雪声', dialogue: '女孩：好冷啊\n[旁白]那是她来这座城市的第一个冬天', characters: ['女孩'], location: '便利店', props: ['透明伞'],
  ...extra,
})

// ① 第一阶段落卡：存卡上，不写片子分镜表，不建任何画布生成卡
sc.landScriptCard(script, {
  title: '雪夜女孩', styleDescription: '电影写实',
  assets: [
    { kind: 'character', name: '女孩', description: '黑发，米色风衣', sourceImageRef: '' },
    { kind: 'location', name: '便利店', description: '街角 24 小时便利店', sourceImageRef: '' },
    { kind: 'prop', name: '透明伞', description: '透明长柄伞', sourceImageRef: '' },
  ],
  shots: [shot(1), shot(2, { plotDescription: '便利店的门自动打开' })],
  model: 'test', usage, points: 0, notes: [],
}, '雪夜故事')
let card = nodes.get(script.id)!
assert.equal(shots.list(film.id).length, 0, '镜头存卡上，不得写进片子分镜表')
assert.equal(card.name, '雪夜女孩', '跑完卡名换成片名')
const rows = sc.cardRows(card)
assert.equal(rows.length, 2)
assert.equal(rows[0].imageGenerationPrompt, '', '第一阶段最终提示词必须为空')
assert.deepEqual(rows[0].characterIds, ['char-1'])
assert.deepEqual(rows[0].sceneAssetIds, ['scene-1'])
assert.deepEqual(rows[0].propAssetIds, ['prop-1'])
assert.deepEqual(rows[0].plotDescriptionEntityRefs.map((r) => r.assetId).sort(), ['char-1', 'scene-1'], '画面描述里的实体按名字回扫')
assert.deepEqual(rows[0].dialogueLines, [
  { text: '好冷啊', characterRef: 'char-1', kind: 'speech' },
  { text: '那是她来这座城市的第一个冬天', characterRef: '', kind: 'voiceover' },
], '对白拆成台词 / 旁白两种并挂到角色')
const girl = sc.cardAssets(card).characters[0]
assert.match(girl.description, /角色四视图/, '资产描述带设定图配方')
assert.match(girl.description, /\[视觉风格：电影写实\]/, '资产描述挂全局风格')
assert.equal(nodes.list(film.id).filter((n) => n.id !== script.id).length, 0, '第一阶段不得建任何画布卡')

// ② 建组闸：没合成提示词不得建分镜组
assert.throws(() => sc.materializeStoryboardCards(card, rows.map((r) => r.id), {}), /合成提示词/)

// ③ 自动拼接（不调模型）写回卡上，状态 synced
await sc.composeCard(card, { mode: 'assemble', sub: ownerSub })
card = nodes.get(script.id)!
assert.ok(sc.cardRows(card).every((r) => r.imageGenerationPrompt.includes('[视觉风格：电影写实]')))
assert.ok(sc.cardRows(card).every((r) => r.imagePromptState === 'synced'))
assert.match(sc.cardRows(card)[0].videoMotionPrompt, /参考图使用规则/)

// ④ 编辑存盘：改画面描述 → 提示词标「内容已变更」；删资产 → 行里引用摘掉；镜号按位置重排
const edited = sc.cardRows(card).map((r) => ({ ...r }))
edited[1].plotDescription = '透明伞被风吹走'
sc.applyCardEdit(card, { rows: [edited[1], edited[0]] })
card = nodes.get(script.id)!
let after = sc.cardRows(card)
assert.equal(after[0].id, edited[1].id, '拖拽后的顺序落库')
assert.equal(after[0].shotNumber, 1, '镜号按位置重排')
assert.equal(after[0].imagePromptState, 'changed', '内容改了、提示词还是旧的 → 内容已变更')
assert.equal(after[1].imagePromptState, 'synced')
assert.ok(after[0].propAssetIds.includes('prop-1'), '画面描述提到了透明伞就挂上它')
const a0 = sc.cardAssets(card)
sc.applyCardEdit(card, { assets: { ...a0, props: [] } })
card = nodes.get(script.id)!
after = sc.cardRows(card)
assert.ok(after.every((r) => !r.propAssetIds.includes('prop-1')), '删掉的资产从行里摘掉')
assert.equal(after[0].plotDescription, '透明伞被风吹走', '删资产保留分镜中的文字')

// ⑤ 资产组：每个资产一张图片卡、提示词就是描述、连到脚本卡；重复建不叠卡
const g1 = sc.materializeAssetCards(card, ['char-1', 'scene-1'], { aspectRatio: '16:9' })
card = nodes.get(script.id)!
assert.equal(g1.nodeIds.length, 2)
const girlCard = nodes.get(g1.nodeIds[0])!
assert.equal(girlCard.type, 'image')
assert.match(String(girlCard.params.prompt), /角色四视图/)
assert.ok(edges.list(film.id).some((e) => e.sourceId === girlCard.id && e.targetId === script.id), '资产卡连到脚本卡')
assert.equal(sc.cardAssets(card).characters[0].linkedNodeId, girlCard.id)
const g2 = sc.materializeAssetCards(card, ['char-1'], {})
assert.equal(g2.nodeIds[0], girlCard.id, '重复生成复用同一张卡')
assert.equal(nodes.list(film.id).filter((n) => n.type === 'image').length, 2)

// ⑥ 分镜组：只建卡不下单，资产卡连进来当参考图
await sc.composeCard(card, { mode: 'assemble', sub: ownerSub })
card = nodes.get(script.id)!
const board = sc.materializeStoryboardCards(card, sc.cardRows(card).map((r) => r.id), { aspectRatio: '16:9' })
card = nodes.get(script.id)!
assert.equal(board.nodeIds.length, 2)
assert.equal(nodes.get(board.groupId)?.data.storyboardGroupType, 'image', '组能被整组执行认出来')
const withGirl = sc.cardRows(card).find((r) => r.characterIds.includes('char-1'))!
assert.ok(edges.list(film.id).some((e) => e.sourceId === girlCard.id && e.targetId === withGirl.imageNodeId), '资产卡连到用到它的分镜图')
assert.equal(nodes.list(film.id).filter((n) => n.data.run).length, 0, '建组不得触发生成')

// ⑦ 视频组闸：资产没出图不得建（脚本批量生视频仅支持全能参考模式）
assert.throws(() => sc.materializeVideoCards(card, [withGirl.id], {}, {}), /缺少已生成的角色、场景或道具参考图/)

// ⑧ Agent 硬拦照旧
assert.throws(() => assertAgentMayCreateNodeType('script'), /不得|只能/)
assert.throws(() => assertAgentMayCreateNodeType('storyboard'), /退役|不得|禁止/)
assert.throws(() => assertAgentMayRunNode(script), /不允许|手动/)
assert.doesNotThrow(() => assertAgentMayCreateNodeType('image'))
assert.throws(() => applyOps(film.id, [{ op: 'addNode', node: { type: 'storyboard' } }]), /退役/)

console.log('✓ 脚本 NEW：镜头资产存卡上、编辑派生格现算、资产组/分镜组只建卡不下单、视频组缺图拦住、Agent 硬拦全部通过')
