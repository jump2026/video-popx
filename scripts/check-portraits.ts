/**
 * 官方人像素材库（2026-10-19，domain/portraits.ts）的离线检查：
 *
 *   一、谁看得见：数字人谁都看得见；真人素材只给认证用户；停用、到期的不列
 *   二、放到画布：一条素材一张素材卡，卡上是预览、data 里记素材行 id（不记素材 ID）
 *   三、下单前认回来：预览对得上 → asset://；卡上的图被换过 / 停用 / 撤下 / 到期 / 没认证 → 拦下、说清
 *   四、出片闸：非国际模型拦；提示词里写了素材 ID 拦；国际下单体里预览换成 asset://（不入库、不传存储）
 *
 * 不联网（fetch 换成假的）、不碰真库、不花钱。
 *
 *   node scripts/check-portraits.ts
 */
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(`${tmpdir()}/popx-portraits-`)
process.env.DATA_DIR = dir
process.env.BYTEPLUS_ARK_API_KEY = 'test-key'
process.env.BYTEPLUS_SEEDANCE_ENDPOINTS = 'dreamina-seedance-2-0-mini-260615=ep-20260101000000-test1'

const sent: Record<string, unknown>[] = []
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (url.endsWith('/api/v3/contents/generations/tasks') && init?.method === 'POST') {
    sent.push(JSON.parse(String(init.body)))
    return new Response(JSON.stringify({ id: 'cgt-portrait-1' }), { status: 200 })
  }
  throw new Error(`检查里不该有这个请求：${url}`)
}) as typeof fetch

const { films, nodes, portraits } = await import('../src/db/index.ts')
const P = await import('../src/domain/portraits.ts')
const { produceVideo } = await import('../src/pipeline/generate.ts')
const { createDirectVideoJob } = await import('../src/gateway/direct-seedance.ts')
import type { User } from '../src/db/index.ts'

mkdirSync(join(dir, 'portraits'), { recursive: true })
const png = (name: string) => {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:size=480x640', '-frames:v', '1', join(dir, 'portraits', name)])
  return `portraits/${name}`
}
const owner = { sub: 'owner', role: 'owner' } as User
const stranger = { sub: 'nobody', role: 'member' } as User

// 一、谁看得见
const preset = portraits.save({ id: 'p-preset', kind: 'preset', name: '林夏', tags: ['女', '都市'], description: '', enabled: true, sort: 0, expiresAt: null, createdBy: 'owner',
  assets: [{ assetId: 'asset-20261019120000-abcde', mediaType: 'image', label: '正脸', previewPath: png('a.png'), durationSeconds: null }] })
const real = portraits.save({ id: 'p-real', kind: 'authorized', name: '真人甲', tags: [], description: '', enabled: true, sort: 0, expiresAt: Date.now() + 86_400_000, createdBy: 'owner',
  assets: [{ assetId: 'asset-20261019120001-fghij', mediaType: 'image', label: '', previewPath: png('b.png'), durationSeconds: null }] })
portraits.save({ id: 'p-off', kind: 'preset', name: '停用的', tags: [], description: '', enabled: false, sort: 0, expiresAt: null, createdBy: 'owner',
  assets: [{ assetId: 'asset-20261019120002-klmno', mediaType: 'image', label: '', previewPath: png('c.png'), durationSeconds: null }] })
assert.deepEqual(P.visiblePortraits(owner).map((p) => p.id).sort(), ['p-preset', 'p-real'], '认证用户：两类都看得见，停用的不列')
assert.deepEqual(P.visiblePortraits(stranger).map((p) => p.id), ['p-preset'], '没认证：只有数字人')
assert.equal(JSON.stringify(P.portraitView(preset)).includes('asset-2026'), false, '给用户看的样子不带素材 ID')
assert.ok(P.ASSET_ID_RE.test('asset-20261019120000-abcde') && !P.ASSET_ID_RE.test('asset-2026-abc'))

// 二、放到画布
const film = films.create({ title: '人像检查', ownerSub: 'owner' })
const made = P.placePortrait(film.id, 'p-preset', owner)
assert.equal(made.length, 1)
const card = nodes.get(made[0]!.id)!
assert.equal(card.type, 'upload')
assert.equal(card.params.path, preset.assets[0]!.previewPath, '卡上是预览')
assert.equal(card.data.portraitAssetId, preset.assets[0]!.id, 'data 记素材行 id')
assert.throws(() => P.placePortrait(film.id, 'p-real', stranger), /看不见/, '没认证放不了真人素材')

// 三、下单前认回来
const prev = join(dir, preset.assets[0]!.previewPath)
const ok = P.resolvePortraitAsset(preset.assets[0]!.id, prev, 'owner')
assert.equal(ok.uri, 'asset://asset-20261019120000-abcde')
assert.throws(() => P.resolvePortraitAsset(preset.assets[0]!.id, join(dir, 'portraits/b.png'), 'owner'), /被换过/)
assert.throws(() => P.resolvePortraitAsset(real.assets[0]!.id, join(dir, real.assets[0]!.previewPath), 'nobody'), /认证用户/)
portraits.save({ ...real, expiresAt: Date.now() - 1000, assets: real.assets })
assert.throws(() => P.resolvePortraitAsset(real.assets[0]!.id, join(dir, real.assets[0]!.previewPath), 'owner'), /到期/)
assert.throws(() => P.resolvePortraitAsset('nope', prev, 'owner'), /撤下/)

// 四、出片闸 + 下单体
const base = { tier: 'draft' as const, prompt: '{{Node 林夏}} 向镜头挥手', tag: '检查', durationSeconds: 5, refImages: [prev], portraits: { [prev]: ok.uri } }
await assert.rejects(produceVideo({ ...base, model: 'dreamina-seedance-2-0-mini-260615' } as never), /只能用国际档/, '网关那条拦')
await assert.rejects(produceVideo({ ...base, model: 'gw-seedance-2-5-260628' } as never), /只能用国际档/, 'GW（另一个账号）也拦')
await assert.rejects(produceVideo({ ...base, model: 'intl-seedance-2-0-mini-260615', prompt: '用 asset-20261019120000-abcde 那个人' } as never), /别写素材 ID/)
await createDirectVideoJob({ model: 'intl-seedance-2-0-mini-260615', prompt: '图1 向镜头挥手', durationSeconds: 5, referenceImages: [prev], trusted: { [prev]: ok.uri } } as never)
const imgs = (sent[0]!.content as { type: string; image_url?: { url: string } }[]).filter((c) => c.type === 'image_url').map((c) => c.image_url!.url)
assert.deepEqual(imgs, ['asset://asset-20261019120000-abcde'], '预览换成 asset://，没传存储')

console.log('✓ 人像素材库：谁看得见 / 放到画布 / 下单前认回来（5 种拦法）/ 非国际和素材 ID 拦 / 下单体换成 asset://')
