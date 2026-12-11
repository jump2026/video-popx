import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { compactModelCatalog } from '../src/domain/agent-model-catalog.ts'

function expand(input: Record<string, any>) {
  const result = structuredClone(input)
  if (!result.共用输入限制) return result
  for (const kind of ['image', 'video']) {
    for (const model of result[kind] ?? []) {
      const ref = model.输入限制?.引用
      if (ref) {
        assert.ok(Object.hasOwn(result.共用输入限制, ref))
        model.输入限制 = result.共用输入限制[ref]
      }
    }
  }
  delete result.共用输入限制
  delete result.限制读取说明
  return result
}

const limits = {
  images: 30, videos: 10, audios: 10, audioOnly: true,
  timedMax: 30, timedTotal: 30, audioDurationMax: 30,
  imageFormats: ['jpg', 'png', 'webp'],
  videoAudioCodecsByFormat: { mp4: ['aac', 'mp3'], mov: ['aac', 'mp3', 'pcm'] },
  videoPixelsMin: 407696, videoPixelsMax: 8295044,
  sources: ['实时目录', '完整输入规范，包含媒体边界和渠道支持说明。'.repeat(20)],
}
const original = {
  image: [{ id: 'image', 输入限制: { images: 1 } }],
  video: Array.from({ length: 19 }, (_, i) => ({
    id: `model-${i}`, 名字: '同名模型', 渠道: `渠道-${i}`,
    分档单价: { '720p': 10 + i, '1080p': 20 + i },
    输入限制: i === 18 ? { ...limits, audioOnly: false, timedMax: 15 } : limits,
    提示词字数上限: null, 提示词字数下限: null, 本片默认: i === 0,
  })),
  note: '实际价格以返回值为准',
}
const before = JSON.stringify(original)
const compact = compactModelCatalog(original)
assert.deepEqual(expand(compact), original, 'Every price, model and limit must be recoverable')
assert.equal(JSON.stringify(original), before, 'Do not mutate discovery/history objects')
assert.ok(JSON.stringify(compact).length < before.length)
assert.equal(JSON.stringify(compactModelCatalog(original)), JSON.stringify(compact), 'Stable replay representation')
assert.deepEqual(compactModelCatalog(compact), compact, 'Already factored results remain unchanged')
const single = { video: [original.video[0]] }
assert.equal(compactModelCatalog(single), single, 'A unique object must not gain indirection')
const small = { video: [{ 输入限制: { images: 1 } }, { 输入限制: { images: 1 } }] }
assert.equal(compactModelCatalog(small), small)
assert.deepEqual(compactModelCatalog({ note: 'none' }), { note: 'none' })
const oversized = { ...original, note: 'x'.repeat(30_001) }
assert.equal(compactModelCatalog(oversized), oversized, 'Do not reference definitions beyond the result truncation limit')
process.env.AGENT_COMPACT_MODEL_CATALOG = '0'
assert.equal(compactModelCatalog(original), original, 'Rollback preserves original contract')
delete process.env.AGENT_COMPACT_MODEL_CATALOG
console.log('PASS: catalog roundtrip, channel differences, unknown limits, deterministic replay, no mutation and rollback')

// Exercise the actual tool through discovery in an isolated DB; never call a
// production provider or mutate a user's project to validate serialization.
const dir = mkdtempSync('/tmp/popxtv-catalog-check-')
process.env.DATA_DIR = dir
process.env.POPX_GENERATION_API_KEY = 'isolated-test'
const nativeFetch = globalThis.fetch
globalThis.fetch = async (input) => {
  const path = new URL(String(input)).pathname
  if (path.endsWith('/videos/models')) return Response.json({ items: [
    'doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-260128',
    'dreamina-seedance-2-0-mini-260615', 'dreamina-seedance-2-5-260628',
    'ark-doubao-seedance-2-5-260628',
  ].map((id, i) => ({ id, label: id, provider: 'test', pointRate: i + 1, modes: [], durations: [5, 10] })) })
  if (/\/(?:images\/models|images\/channels|images\/operations)$/.test(path)) return Response.json({ items: [] })
  throw Error(`Unexpected network request: ${path}`)
}
try {
  const { AGENT_TOOLS } = await import('../src/domain/agent.ts')
  const { users, films, agentSessions, db } = await import('../src/db/index.ts')
  const user = users.upsert({ sub: 'catalog-check', username: 'catalog-check', name: '目录验证', picture: '' }, '')
  const film = films.create({ title: '目录验证', ownerSub: user.sub })
  const session = agentSessions.create(user.sub, film.id, '目录验证')
  const ctx = { user, session, emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }) }
  const tool = AGENT_TOOLS.find(t => t.name === 'list_models')!
  process.env.AGENT_COMPACT_MODEL_CATALOG = '0'
  const full = await tool.run({ kind: 'video' }, ctx) as Record<string, any>
  delete process.env.AGENT_COMPACT_MODEL_CATALOG
  const result = await tool.run({ kind: 'video' }, ctx) as Record<string, any>
  assert.ok(result.共用输入限制, 'Actual list_models must use the compact representation')
  assert.deepEqual(expand(JSON.parse(JSON.stringify(result))), JSON.parse(JSON.stringify(full)),
    'Serialized tool contract preserves all discovery fields (undefined is absent on the wire)')
  assert.ok(!JSON.stringify(result).includes('promptAdvice'), 'Do not restore removed length advice')
  db.close()
  console.log(`PASS: actual list_models discovery output ${JSON.stringify(full).length} → ${JSON.stringify(result).length} characters`)
} finally {
  globalThis.fetch = nativeFetch
  delete process.env.AGENT_COMPACT_MODEL_CATALOG
  rmSync(dir, { recursive: true, force: true })
}
