/**
 * 两项目资产隔离回归。这个脚本会写库，必须显式指向临时 DATA_DIR。
 * 用法：DATA_DIR=$(mktemp -d) node scripts/check-asset-isolation.ts
 */
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'

const dir = process.env.DATA_DIR ?? ''
if (!dir || resolve(dir) === resolve('./data')) {
  throw new Error('必须把 DATA_DIR 指向临时目录，禁止对生产库运行隔离回归')
}

const { assets, films, nodes, shots } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const { applyStoryboard } = await import('../src/domain/storyboard.ts')
const { detachAssetFromFilm } = await import('../src/domain/assets.ts')

const ownerSub = 'asset-isolation-user'
const filmA = films.create({ title: '隔离项目 A', ownerSub })
const filmB = films.create({ title: '隔离项目 B', ownerSub })
const scopeA = { sub: ownerSub, filmId: filmA.id }
const scopeB = { sub: ownerSub, filmId: filmB.id }

const heroA = assets.create({
  kind: 'character', name: '林夏', description: 'A 的林夏', refImages: ['a-face.png'],
  ownerSub, filmId: filmA.id,
})
assert.equal(assets.byName('林夏', scopeA)?.id, heroA.id)
assert.equal(assets.byName('林夏', scopeB), null, 'A 的私有资产不得在 B 出现')
assert.equal(assets.list(undefined, scopeB).length, 0)

const rejected = applyStoryboard(filmB.id, [{ plotDescription: '林夏入场', characters: ['林夏'] }], { scope: scopeB })
assert.equal(rejected.ok, false, 'B 的分镜不得按同名自动复用 A 的资产')

assets.update(heroA.id, { shared: 1 })
assert.equal(assets.list(undefined, scopeB).length, 0, '发布共享后也不能混进项目默认清单')
assert.equal(assets.shared(undefined, scopeB).some((a) => a.id === heroA.id), true)
assert.throws(() => applyOps(filmB.id, [{
  op: 'addNode',
  node: { type: 'image', name: '绕过导入', refKind: 'asset', refId: heroA.id },
}]), /显式导入/, '共享源资产不能绕过导入直接绑卡')

const heroB = assets.importShared(heroA.id, filmB.id, ownerSub)
assert.notEqual(heroB.id, heroA.id)
assert.equal(heroB.sourceAssetId, heroA.id)
assert.deepEqual(heroB.refImages, ['a-face.png'])
assets.update(heroB.id, { description: 'B 的改版', refImages: ['b-face.png'] })
assert.equal(assets.get(heroA.id)?.description, 'A 的林夏', '项目副本修改不得反向影响来源')
assert.deepEqual(assets.get(heroA.id)?.refImages, ['a-face.png'])
applyOps(filmB.id, [{
  op: 'addNode',
  node: { type: 'image', name: 'B 的林夏', refKind: 'asset', refId: heroB.id },
}])

// 模拟迁移前已经串进 B 的老引用：兼容读取，但两边都不能再改源记录。
const legacy = assets.create({
  kind: 'prop', name: '祖传怀表', description: 'A 的道具', refImages: ['watch-a.png'],
  ownerSub, filmId: filmA.id,
})
nodes.create(filmB.id, { type: 'image', name: legacy.name, refKind: 'asset', refId: legacy.id })
shots.create(filmB.id, { plotDescription: '怀表特写', propIds: [legacy.id] })
assert.match(assets.mutationBlock(legacy.id, filmA.id) ?? '', /其他项目引用/)
assert.match(assets.mutationBlock(legacy.id, filmB.id) ?? '', /当前项目只能解除引用/)

const detached = detachAssetFromFilm(filmB.id, legacy.id)
assert.equal(detached.shots, 1)
assert.equal(detached.cards, 1)
assert.deepEqual(assets.get(legacy.id)?.refImages, ['watch-a.png'], '解除 B 引用绝不能清空 A 参考图')
assert.equal(shots.list(filmB.id).some((s) => s.propIds.includes(legacy.id)), false)
assert.equal(nodes.list(filmB.id).some((n) => n.refKind === 'asset' && n.refId === legacy.id), false)
assert.equal(assets.byName('祖传怀表', scopeB), null)

const sameNameB = assets.create({
  kind: 'prop', name: '祖传怀表', description: 'B 自己的新道具', ownerSub, filmId: filmB.id,
})
assert.notEqual(sameNameB.id, legacy.id, '不同项目允许拥有自己的同名资产')
assert.equal(assets.byName('祖传怀表', scopeB)?.id, sameNameB.id)

console.log('✓ 项目资产默认隔离；共享需显式导入副本；跨项目修改硬拦；纠错只断当前项目引用')
