import assert from 'node:assert/strict'
process.env.LLM_MODEL_MAX_OUTPUT='tiny-check=512,small-check=1024'
process.env.LLM_MODEL_WINDOWS='tiny-check=4096,small-check=8192'
process.env.LLM_BASE_URL='http://window-group-test.invalid/v1'
process.env.LLM_API_KEY='window-auto-key'
process.env.LLM_DEFAULT_API_KEY='window-default-key'
process.env.LLM_AGENT_GROUP='auto'
// Retired overrides must not restore the old global ceiling or change the requested 60%.
process.env.AGENT_COMPACT_CEILING='100000'
process.env.AGENT_COMPACT_AT='0.8'

/* Seed relay declarations for the same model under two credentials.  The
 * values intentionally differ: a model-only cache would let whichever group
 * was queried last silently control the other persona's compaction window. */
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  if (url.endsWith('/api/pricing')) {
    const auth = String(init?.headers && (init.headers as Record<string, string>).Authorization || '')
    const isDefault = auth.includes('window-default-key')
    return new Response(JSON.stringify({
      data: [
        { model_name: 'group-model', model_ratio: 1, completion_ratio: 1, tags: isDefault ? '32K' : '12K' },
        { model_name: 'gpt-6-astra', model_ratio: 1, completion_ratio: 1, tags: isDefault ? '200K' : '2M' },
      ],
      group_ratio: { auto: 1, default: 1 },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (url.endsWith('/api/status')) {
    return new Response(JSON.stringify({ data: { quota_per_unit: 1, price: 1 } }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  }
  throw new Error(`unexpected fetch ${url}`)
}) as typeof fetch

const {compactionProfile}=await import('../src/domain/agent-compaction.ts')
const {pricing,resolveWindow,resolveMaxOutput}=await import('../src/gateway/llm.ts')
for (const [model, cap] of [['tiny-check',512],['small-check',1024]] as const) {
  const p=compactionProfile(model)
  assert.equal(p.modelMaxOutput,cap)
  assert.ok(p.maxOutput<=cap,`${model} main output exceeds cap`)
  assert.ok(p.summaryMaxOutput<=cap,`${model} summary output exceeds cap`)
  assert.ok(p.summaryChars > 0)
  assert.ok(p.summaryChars * 1.7 <= p.summaryMaxOutput - Math.floor(p.summaryMaxOutput * 0.5) + 1)
  assert.ok(p.dumpChars * 1.7 <= p.basis - p.summaryMaxOutput)
  assert.ok(p.trigger <= p.basis)
}
for (const [model,window,trigger] of [
  ['doubao-seed-2-1-pro-260628',256_000,153_600],
  ['grok-4.6',500_000,300_000],
  ['gpt-6-astra',1_050_000,630_000],
] as const) {
  const p=compactionProfile(model)
  assert.equal(p.window,window)
  assert.equal(p.windowSource,'spec')
  assert.equal(p.trigger,trigger)
  assert.equal(p.triggerWhy,'ratio')
  assert.equal(p.guessed,false)
}
assert.deepEqual(resolveMaxOutput('doubao-seed-2-1-pro-260628'),{max:256_000,source:'spec'})
assert.deepEqual(resolveMaxOutput('gpt-6-astra'),{max:128_000,source:'spec'})
const normal=compactionProfile('gpt-6-astra',1_000_000)
assert.equal(normal.trigger,600_000)
assert.equal(normal.triggerWhy,'ratio')
assert.equal(compactionProfile('gpt-6-astra',2_000_000).window,1_050_000,'Old session capacity cannot exceed current model specification')
const unknown=compactionProfile('not-a-published-model')
assert.equal(unknown.window,null)
assert.equal(unknown.guessed,true)
assert.equal(unknown.trigger,76_800,'Unknown windows retain explicitly estimated fallback')
const live=compactionProfile('gpt-5.6-sol',20_000)
assert.equal(live.basis,20_000)
assert.ok(live.maxOutput <= 5_000)
assert.ok(live.trigger < 20_000)
assert.equal(live.triggerWhy,'headroom')

await pricing('group-model', true, 'auto')
await pricing('group-model', true, 'default')
assert.equal(resolveWindow('group-model', 'auto').window, 12_000)
assert.equal(resolveWindow('group-model', 'default').window, 32_000)
assert.equal(compactionProfile('group-model', null, 'auto').basis, 12_000)
assert.equal(compactionProfile('group-model', null, 'default').basis, 32_000)
assert.equal(compactionProfile('group-model', null, 'auto').trigger,6_600,'Small window reserves output and tools')
assert.equal(compactionProfile('group-model', null, 'default').trigger,17_600)
const large=await pricing('gpt-6-astra',true,'auto')
const restricted=await pricing('gpt-6-astra',true,'default')
assert.equal(large.contextWindow,1_050_000,'Oversized relay declaration is limited to official capacity')
assert.equal(restricted.contextWindow,200_000,'Smaller route capacity is respected')
assert.equal(compactionProfile('gpt-6-astra',null,'auto').trigger,630_000)
assert.equal(compactionProfile('gpt-6-astra',null,'default').trigger,120_000)
console.log('PASS: official specifications, 60% thresholds, small-window headroom, unknown fallback, and group-scoped route limits')
