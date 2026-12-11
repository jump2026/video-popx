/** Context estimates remain token-aware but cannot create a local reservation. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const dir = mkdtempSync(`${tmpdir()}/popxtv-agent-billing-estimate-`)
process.env.DATA_DIR = dir
process.env.POPX_LLM_CHANNEL = 'custom'
process.env.LLM_API_KEY = 'offline-key'
process.env.POINTS_PER_YUAN = '10'
process.env.LLM_AGENT_FIXED_INPUT_TOKENS = '0'

const { db, users, films } = await import('../src/db/index.ts')
const { billedConverse, billedRespond } = await import('../src/domain/agent-billing.ts')
const { estimateContextTokens, agentFixedInputTokens } = await import('../src/domain/agent-compaction.ts')
delete process.env.LLM_AGENT_FIXED_INPUT_TOKENS
assert.equal(agentFixedInputTokens(), 8_000, 'default route overhead reserve remains conservative')
process.env.LLM_AGENT_FIXED_INPUT_TOKENS = '0'
assert.equal(agentFixedInputTokens(), 0, 'route overhead reserve can be disabled explicitly')

const p = {
  model: 'estimate-test', modelRatio: 1, completionRatio: 1, cacheRatio: 1,
  createCacheRatio: 1, billingExpr: null, groupRatio: 1, groupName: 'auto', quotaPerUnit: 500_000,
  yuanPerUnit: 7.3, contextWindow: 128_000, fetchedAt: Date.now(),
}
const usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0 }
const result = {
  text: '完成', output: [], calls: [], usage, unbilled: true, pricing: p,
  yuan: 0, points: 0, timing: { latencyMs: 0, attempts: 1, routeGroup: 'auto' },
}
// A legacy markup cannot enable local reservations.
const policies = [{ modelId: p.model, chargeEnabled: true, markup: 1.25, revision: 1, updatedAt: 0, updatedBy: 'test' }]

users.upsert({ sub: 'estimate-user', username: 'estimate-user', name: '估算回归', picture: '' }, '')
users.addCredits('estimate-user', 100)
const film = films.create({ title: '估算回归', ownerSub: 'estimate-user' })
const session = (await import('../src/db/index.ts')).agentSessions.create('estimate-user', film.id, '估算', p.model, 'auto')
const ctx = { sub: 'estimate-user', sessionId: session.id, filmId: film.id, assistant: '估算', policies }
const pricing = async () => p
const converse = async () => result

try {
  const input = {
    model: p.model, groupName: 'auto',
    instructions: '请把这个中文任务记住。'.repeat(700),
    input: [{ role: 'user', content: '中文历史内容'.repeat(3000) }],
    tools: [], maxOutputTokens: 500,
  }
  const expectedTokens = estimateContextTokens({ instructions: input.instructions, input: input.input, tools: input.tools }) + agentFixedInputTokens()
  const utf8Bytes = Buffer.byteLength(JSON.stringify({ instructions: input.instructions, input: input.input, tools: input.tools }), 'utf8')
  assert.ok(expectedTokens < utf8Bytes * 0.75, `token estimate should not follow UTF-8 bytes (${expectedTokens} vs ${utf8Bytes})`)
  await billedConverse(ctx, input, 'cjk-estimate', { pricing, converse })
  const cjkCharge = db.prepare('SELECT reserved FROM agent_charges WHERE id=?').get('cjk-estimate') as { reserved: number }
  assert.equal(cjkCharge.reserved, 0)

  await billedRespond(ctx, {
    model: p.model, groupName: 'auto', text: '看图',
    images: [{ bytes: new Uint8Array([1]), mime: 'image/png' }], maxOutputTokens: 500,
  }, 'image-estimate', { pricing, respond: async () => ({ ...result, pricing: p }) })
  const imageCharge = db.prepare('SELECT reserved FROM agent_charges WHERE id=?').get('image-estimate') as { reserved: number }
  const imageInput = { instructions: undefined, input: [{ role: 'user', content: '看图', imageEstimateTokens: 4096 }], tools: undefined }
  const imageTokens = estimateContextTokens(imageInput) + 4096
  assert.equal(imageCharge.reserved, 0)
  assert.equal(users.get('estimate-user')!.credits, 100)
  console.log(`PASS: token context estimates stay independent of billing (CJK ${expectedTokens} vs UTF-8 ${utf8Bytes}, image ${imageTokens}); no reservation`)
} finally {
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
