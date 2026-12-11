import { createServerT } from '../src/i18n/server.ts'
/** 离线验证提醒，不加载 .env、不启动应用、不调用上游。 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { MODEL_TEST_FAILURE_MS, recordModelTest, savedModelTestFailures } from '../src/gateway/model-test-status.ts'

const dir = mkdtempSync('/tmp/popxtv-model-test-status-')
process.env.DATA_DIR = dir
const route = { baseUrl: 'https://mock.example.invalid/v1', apiKey: 'mock-private-key-ABC123', groupName: 'mock-group', viaSource: false }
const now = Date.now(), model = 'mock-model'
try {
  assert.deepEqual(savedModelTestFailures(route, model, now), [])
  const path = join(dir, 'model-test-status.json')
  assert.equal(existsSync(path), false, '读取状态不创建文件')
  recordModelTest(route, model, 'responses', false, now)
  let failures = savedModelTestFailures(route, model, now)
  assert.equal(failures.length, 1)
  assert.equal(failures[0]!.label, '测试不通过')
  assert.equal(failures[0]!.expiresAt, now + MODEL_TEST_FAILURE_MS)
  assert.equal(savedModelTestFailures(route, model, now + MODEL_TEST_FAILURE_MS - 1).length, 1)
  assert.equal(savedModelTestFailures(route, model, now + MODEL_TEST_FAILURE_MS).length, 0, '30 分钟到期不再返回标签')
  const disk = readFileSync(path, 'utf8')
  for (const text of [route.apiKey, route.baseUrl, route.groupName, model, 'Authorization']) assert.ok(!disk.includes(text), '存储不含凭据或路由明文')
  assert.equal(statSync(path).mode & 0o777, 0o600)
  const fresh = await import(new URL('../src/gateway/model-test-status.ts?reload-test', import.meta.url).href)
  assert.equal(fresh.savedModelTestFailures(route, model, now).length, 1, '重新加载模块仍保留时间')
  for (const other of [
    { ...route, apiKey: 'mock-another-key' }, { ...route, baseUrl: 'https://another.example.invalid/v1' },
    { ...route, groupName: 'another-group' }, { ...route, viaSource: true },
  ]) assert.deepEqual(savedModelTestFailures(other, model, now), [], '凭据、地址、分组、渠道隔离')
  assert.deepEqual(savedModelTestFailures(route, 'another-model', now), [], '不同模型隔离')
  recordModelTest(route, model, 'chat', true, now + 1)
  assert.equal(savedModelTestFailures(route, model, now + 1).length, 1, 'Chat 成功不清除 Responses 的失败')
  recordModelTest(route, model, 'chat', false, now + 2)
  recordModelTest(route, model, 'responses', true, now + 3)
  failures = savedModelTestFailures(route, model, now + 3)
  assert.deepEqual(failures.map(f => f.wire), ['chat'], '同接口后续成功解除该接口的提示')
  recordModelTest(route, model, 'chat', false, now + 1000)
  assert.equal(savedModelTestFailures(route, model, now + 1000)[0]!.expiresAt, now + 1000 + MODEL_TEST_FAILURE_MS, '新的失败重新计时')
  writeFileSync(path, 'not-json')
  assert.deepEqual(savedModelTestFailures(route, model, now), [], '损坏的提示文件不阻断调用')
  const blockedPath = join(dir, 'not-a-directory')
  writeFileSync(blockedPath, 'fixture')
  process.env.DATA_DIR = blockedPath
  assert.doesNotThrow(() => recordModelTest(route, model, 'responses', false, now), '提示写入失败不影响调用结果')
  // 使用真实的创作页渲染函数：失败标签不替代原有认证权限，也不禁选。
  const canvas = readFileSync(new URL('../src/web/canvas.ts', import.meta.url), 'utf8')
  const screenplay = readFileSync(new URL('../src/web/screenplay.ts', import.meta.url), 'utf8')
  const helper = canvas.slice(canvas.indexOf('let agtTestBadgeTimer = 0'), canvas.indexOf('\nfunction agtWhoBind()'))
  const prefs = canvas.slice(canvas.indexOf('function agtPfOpts('), canvas.indexOf('const agtPfCur ='))
  const popStart = screenplay.indexOf('function scpModelPopHtml()')
  const pop = screenplay.slice(popStart, screenplay.indexOf('\nasync function scpPickModel(', popStart))
  let clock = now
  const testFailure = { label: '测试不通过', failedAt: now, expiresAt: now + MODEL_TEST_FAILURE_MS }
  const ui: any = { window:{popT:createServerT('zh-CN'),popH:createServerT('zh-CN')}, Date: { now: () => clock }, setTimeout: () => 1, clearTimeout() {},
    document: { querySelectorAll: () => [] }, agtNameNow: () => 'mock', agtS: null, agtSvg: () => '', AGT_B: { check: '' },
    esc: (s: unknown) => String(s).replace(/</g, '&lt;'), SCP_I: { check: '' },
    specs: { agentMarks: [{ name: 'mock', locked: false, testFailure }], scriptModels: [{ key: 'mock', label: 'mock', locked: false, testFailure }] },
    scpModels: () => ui.specs.scriptModels, scpModelNow: () => ui.specs.scriptModels[0],
  }
  vm.runInNewContext(helper + '\n' + prefs + '\n' + pop, ui)
  for (const html of [ui.agtWhoHtml(), ui.scpModelPopHtml()]) {
    assert.ok(html.includes('测试不通过'), '自由创作与剧本模型选择器显示提醒')
    assert.ok(!html.includes(' disabled'), '失败标签不禁选助手或剧本模型')
  }
  assert.equal(ui.agtPfOpts('agent')[0].off, false, '偏好选择不因提示禁用')
  clock += MODEL_TEST_FAILURE_MS
  assert.ok(!ui.agtWhoHtml().includes('测试不通过') && !ui.scpModelPopHtml().includes('测试不通过'), '过期提示不再渲染')
  ui.specs.agentMarks[0].locked = true
  assert.ok(ui.agtWhoHtml().includes(' disabled'), '真实认证权限限制保持原样')
  console.log('✓ 测试不通过标签：30 分钟、存盘恢复、Key / 地址 / 渠道 / 分组 / 模型 / 接口隔离、成功清除、零敏感明文、失败不阻断')
} finally { rmSync(dir, { recursive: true, force: true }) }
