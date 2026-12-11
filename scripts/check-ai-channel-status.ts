/** 渠道、地址与 Key 尾号回归：仅 /tmp、假凭据、禁止网络，不启动应用。 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'

const dir = mkdtempSync('/tmp/popxtv-ai-channel-')
for (const name of Object.keys(process.env)) {
  if (/^(DATA_DIR|POPX_|LLM_|OIDC_|ANTHROPIC_)/.test(name)) delete process.env[name]
}
process.env.DATA_DIR = dir
process.env.LLM_AGENT_GROUP = 'default'
const originalFetch = globalThis.fetch
globalThis.fetch = async () => { throw Error('渠道摘要禁止网络访问') }
const { aiChannelStatus } = await import('../src/domain/ai-channel-status.ts')
const credentials = await import('../src/credentials.ts')
const source = await import('../src/source/config.ts')
const sourceKey = 'mock-source-private-SECRET-SRC123'
const llmKey = 'mock-llm-private-SECRET-LLM456'
const mediaKey = 'mock-media-private-SECRET-MED789'
const self = { status: 'active', keyId: 'mock', instanceId: 'mock', scopes: [], expiresAt: null,
  sourceVersion: 'mock', workspace: { id: 'mock', label: 'mock' }, balance: { points: 0 } }
const masked = (tail: string) => '••••••' + tail
try {
  assert.deepEqual(aiChannelStatus(), [
    { kind: 'llm', channel: 'popxtv', configured: false, maskedKey: '', baseUrl: '' },
    { kind: 'generation', channel: 'popxtv', configured: false, maskedKey: '', baseUrl: '' },
  ])
  assert.deepEqual(readdirSync(dir), [], '读取摘要不生成配置或加密密钥')

  process.env.POPX_SOURCE_SKEY = sourceKey
  process.env.POPX_SOURCE_BASE_URL = 'https://source.example.invalid'
  process.env.LLM_BASE_URL = 'https://llm.example.invalid/v1'
  process.env.POPX_API_BASE = 'https://media.example.invalid'
  process.env.POPX_LLM_CHANNEL = 'popxtv'
  process.env.POPX_MEDIA_CHANNEL = 'popxtv'
  process.env.LLM_API_KEY = llmKey
  process.env.POPX_GENERATION_API_KEY = mediaKey
  assert.deepEqual(aiChannelStatus().map((c) => c.maskedKey), [masked('SRC123'), masked('SRC123')], '源站渠道不显示闲置自定义 Key')
  assert.deepEqual(aiChannelStatus().map((c) => c.baseUrl), ['https://source.example.invalid', 'https://source.example.invalid'])

  process.env.POPX_LLM_CHANNEL = 'custom'
  assert.deepEqual(aiChannelStatus().map((c) => [c.channel, c.maskedKey]), [
    ['custom', masked('LLM456')], ['popxtv', masked('SRC123')],
  ], '混合渠道独立显示')
  assert.deepEqual(aiChannelStatus().map((c) => c.baseUrl), ['https://llm.example.invalid/v1', 'https://source.example.invalid'], '地址跟随所选渠道')
  process.env.POPX_MEDIA_CHANNEL = 'custom'
  assert.deepEqual(aiChannelStatus().map((c) => c.maskedKey), [masked('LLM456'), masked('MED789')])
  assert.deepEqual(aiChannelStatus().map((c) => c.baseUrl), ['https://llm.example.invalid/v1', 'https://media.example.invalid'])
  process.env.LLM_BASE_URL = 'https://mock-user:mock-password@llm.example.invalid/v1?api_key=mock-query-secret#mock-fragment'
  assert.equal(aiChannelStatus()[0]!.baseUrl, 'https://llm.example.invalid/v1', '不返回 URL 内嵌账号、密码、查询参数或片段')
  for (const fragment of [llmKey, encodeURIComponent(llmKey), encodeURIComponent(encodeURIComponent(llmKey))]) {
    process.env.LLM_BASE_URL = 'https://llm.example.invalid/' + fragment + '/v1'
    const status = aiChannelStatus()[0]!
    assert.ok(status.baseUrl.includes('[Key 已隐藏]') && !status.baseUrl.includes(llmKey), '路径内凭据脱敏')
  }
  for (const bad of ['not-a-url', 'file:///tmp/private-config', 'javascript:alert(1)']) {
    process.env.LLM_BASE_URL = bad
    assert.equal(aiChannelStatus()[0]!.baseUrl, '', '非法或非 HTTP 地址不下发')
  }
  process.env.LLM_BASE_URL = 'https://llm.example.invalid/v1'
  delete process.env.LLM_API_KEY
  process.env.LLM_DEFAULT_API_KEY = 'mock-group-private-GRP123'
  assert.equal(aiChannelStatus()[0]!.maskedKey, masked('GRP123'), '大模型尾号跟随实际默认路由分组')
  delete process.env.LLM_DEFAULT_API_KEY
  assert.equal(aiChannelStatus()[0]!.configured, false, '自定义缺 Key 不回退源站')
  process.env.LLM_API_KEY = 'A1!xyz'
  assert.equal(aiChannelStatus()[0]!.maskedKey, '••••••', '短 Key 不能完整暴露')
  delete process.env.LLM_API_KEY
  delete process.env.POPX_SOURCE_SKEY
  delete process.env.POPX_GENERATION_API_KEY
  delete process.env.LLM_BASE_URL
  delete process.env.POPX_API_BASE

  source.saveConnection('https://source.example.invalid', sourceKey, self)
  credentials.saveCustom('llm', { key: llmKey, baseUrl: 'https://saved-llm.example.invalid/v1' })
  credentials.saveCustom('generation', { key: mediaKey, baseUrl: 'https://saved-media.example.invalid' })
  assert.deepEqual(aiChannelStatus().map((c) => c.maskedKey), [masked('LLM456'), masked('MED789')], '支持加密存盘的配置')
  assert.deepEqual(aiChannelStatus().map((c) => c.baseUrl), ['https://saved-llm.example.invalid/v1', 'https://saved-media.example.invalid'])
  process.env.LLM_API_KEY = 'mock-environment-ENV123'
  process.env.LLM_BASE_URL = 'https://environment-llm.example.invalid/v1'
  assert.equal(aiChannelStatus()[0]!.maskedKey, masked('ENV123'), '环境变量优先于文件')
  assert.equal(aiChannelStatus()[0]!.baseUrl, 'https://environment-llm.example.invalid/v1')
  delete process.env.LLM_API_KEY
  delete process.env.LLM_BASE_URL
  process.env.POPX_MEDIA_CHANNEL = 'popxtv'
  assert.equal(aiChannelStatus()[1]!.maskedKey, masked('SRC123'), '切换渠道后即时读取正确凭据')

  const pem = join(dir, 'private/config-rsa-private.pem')
  renameSync(pem, pem + '.backup')
  assert.ok(aiChannelStatus().every((c) => !c.configured && !c.maskedKey), '解密失败不泄漏、不中途换渠道')
  assert.deepEqual(aiChannelStatus().map((c) => c.channel), ['custom', 'popxtv'])
  assert.equal(readdirSync(join(dir, 'private')).includes('config-rsa-private.pem'), false, '读取失败不自动重新生成私钥')
  renameSync(pem + '.backup', pem)

  // 执行实际 /api/me 路由片段，确认普通登录者拿到的也只有最小脱敏摘要。
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8')
  const from = server.indexOf("    if (path === '/api/me')")
  const to = server.indexOf('\n    /**', from)
  assert.ok(from > 0 && to > from)
  const result = await vm.runInNewContext('(async () => {' + server.slice(from, to) + '})()', {
    path: '/api/me', me: { sub: 'mock-member', role: 'member', credits: 0 }, res: {}, viaToken: false,
    permOf: () => ({ super: false, admin: false, pages: [], scope: '', scopeIds: [] }),
    onboardingStatus: () => ({}), config: { mode: 'multi' },
    artifacts: { spendByUser: () => 0, spentSince: () => 0 }, startOfToday: () => 0,
    SKILL_VERSION: 'mock', canSpend: () => ({ ok: true }), aiChannelStatus,
    json: (_res: unknown, data: unknown) => data,
  })
  assert.deepEqual(result.aiChannels, aiChannelStatus())
  const serialized = JSON.stringify(result.aiChannels)
  for (const secret of [sourceKey, llmKey, mediaKey]) assert.ok(!serialized.includes(secret), '响应不含完整凭据')
  assert.ok(!/Authorization|\.json|private|SECRET|mock-password|mock-query-secret|mock-fragment/.test(serialized), '摘要不含请求头、秘密或配置路径')
  assert.ok(!server.slice(from, to).includes('apiKey:'), '路由不直接下发 Key')
  console.log('✓ 渠道摘要：源站 / 自定义 / 混合、实际地址、URL 脱敏、默认路由、环境覆盖、加密配置、末六位及 /api/me 通过；零网络')
} finally {
  globalThis.fetch = originalFetch
  rmSync(dir, { recursive: true, force: true })
}
