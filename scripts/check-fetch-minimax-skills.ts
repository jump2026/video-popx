/** 纯假 fetch + /tmp；不联网、不监听、不读取 .env、不启动应用。 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DIRS, fetchMinimaxSkills } from './fetch-minimax-skills.ts'
import { createHash } from 'node:crypto'

const dir = mkdtempSync('/tmp/popxtv-minimax-fetch-')
const paths = DIRS.flatMap(d => ['SKILL.md', 'meta.yaml', 'references/example.md'].map(f => 'skills/' + d + '/' + f))
const entries = [...paths, 'skills/' + DIRS[0] + '/agents/ignored.md', 'skills/' + DIRS[0] + '/references/..']
const content = '# Mock skill'
const sha = createHash('sha1').update('blob ' + Buffer.byteLength(content) + '\0').update(content).digest('hex')
const tree = { tree: entries.map(path => ({ path, type: 'blob', sha })) }
const networkError = () => new TypeError('fetch failed: Authorization: Basic mock-private', { cause: { code: 'ECONNRESET' } })
const originalFetch = globalThis.fetch
globalThis.fetch = async () => { throw new Error('测试禁止访问真实网络') }
const response = (url: string) => url.includes('/git/blobs/') ? Response.json({ encoding: 'base64', sha, content: Buffer.from(content).toString('base64') })
  : url.includes('api.github.com') ? Response.json(tree)
  : new Response(url.includes('huggingface.co') ? 'Mock license' : '# Mock skill')
const opts = (name: string) => {
  const out = join(dir, name, 'minimax-h3')
  mkdirSync(out, { recursive: true }); writeFileSync(join(out, 'original'), 'keep existing')
  const delays: number[] = [], warnings: string[] = []
  return { out, delays, warnings, sleep: async (ms: number) => { delays.push(ms) }, warn: (s: string) => { warnings.push(s) } }
}
const unchanged = (out: string) => {
  assert.equal(readFileSync(join(out, 'original'), 'utf8'), 'keep existing')
  assert.deepEqual(readdirSync(join(out, '..')), ['minimax-h3'], '临时下载目录必须清理')
}
try {
  const normal = opts('normal'), calls: string[] = []
  let treeFailed = false, bodyFailed = false
  const result = await fetchMinimaxSkills({ ...normal, fetch: async input => {
    const url = String(input); calls.push(url)
    if (url.includes('api.github.com') && !treeFailed) { treeFailed = true; throw networkError() }
    if (url.includes('raw.githubusercontent.com') && !bodyFailed) {
      bodyFailed = true
      return new Response(new ReadableStream({ start(controller) { controller.error(networkError()) } }))
    }
    return response(url)
  } })
  assert.equal(result.files, paths.length, '只下载9条Skill的正文、meta、references')
  assert.deepEqual(normal.delays, [1000, 1000], '请求失败和响应体中断均重试')
  assert.equal(calls.filter(url => url.includes('api.github.com')).length, 2)
  assert.equal(calls.filter(url => url.includes('raw.githubusercontent.com')).length, paths.length + 1)
  assert(!existsSync(join(normal.out, 'original')), '完整下载后淘汰旧目录')
  for (const path of paths) assert.equal(readFileSync(join(normal.out, ...path.split('/').slice(1)), 'utf8'), '# Mock skill')
  assert.equal(readFileSync(join(normal.out, 'LICENSE'), 'utf8'), 'Mock license')
  assert(readFileSync(join(normal.out, 'NOTICE'), 'utf8').includes('a107547fa669c509b8e6363fe18378d46ab3066c'), '保留固定提交和许可说明')
  assert(!normal.warnings.join('\n').includes('mock-private'))
  assert.deepEqual(readdirSync(join(normal.out, '..')), ['minimax-h3'])
  assert(existsSync(join(normal.out, '.download-manifest.json')), '成功后保存固定提交和文件哈希清单')
  let cachedCalls = 0
  const cached = await fetchMinimaxSkills({ ...normal, fetch: async () => { cachedCalls++; throw new Error('完整缓存不应联网') } })
  assert.equal(cached.cached, true)
  assert.equal(cachedCalls, 0, '重复执行完整本地校验后零网络、零API配额')
  assert.equal(cached.files, paths.length)
  writeFileSync(join(normal.out, DIRS[0]!, 'SKILL.md'), 'tampered local file')
  const repairs: string[] = []
  await fetchMinimaxSkills({ ...normal, fetch: async input => { repairs.push(String(input)); return response(String(input)) } })
  assert.equal(repairs.filter(url => url.includes('raw.githubusercontent.com')).length, 1, '仅补损坏文件，不重复下载全部正文')
  assert.equal(readFileSync(join(normal.out, DIRS[0]!, 'SKILL.md'), 'utf8'), content)
  rmSync(join(normal.out, '.download-manifest.json'))
  let legacyCalls = 0
  const legacy = await fetchMinimaxSkills({ ...normal, fetch: async input => {
    legacyCalls++; assert(String(input).includes('/git/trees/'), '旧安装只取一次官方文件树验证')
    return response(String(input))
  } })
  assert.equal(legacy.cached, true)
  assert.equal(legacyCalls, 1, '旧安装哈希验证通过后不取正文和许可证')
  let forcedRaw = 0
  await fetchMinimaxSkills({ ...normal, force: true, fetch: async input => {
    const url = String(input); if (url.includes('raw.githubusercontent.com')) forcedRaw++
    return response(url)
  } })
  assert.equal(forcedRaw, paths.length, '只有显式force才重新下载完整正文')

  const broken = opts('broken')
  let requests = 0, secondFileAttempts = 0, blobAttempts = 0
  await assert.rejects(fetchMinimaxSkills({ ...broken, fetch: async input => {
    const url = String(input); requests++
    if (url.includes('/git/blobs/')) { blobAttempts++; throw networkError() }
    if (url.includes('raw.githubusercontent.com') && url.endsWith('/meta.yaml')) { secondFileAttempts++; throw networkError() }
    return response(url)
  } }), error => error instanceof Error && error.message.includes('api.github.com') && error.message.includes('ECONNRESET') && !error.message.includes('mock-private'))
  assert.equal(secondFileAttempts, 3, '连接重置最多3次')
  assert.equal(blobAttempts, 3)
  assert.equal(requests, 8)
  unchanged(broken.out)
  const fallback = opts('fallback'); let rawAttempts = 0, apiCalls = 0
  await fetchMinimaxSkills({ ...fallback, fetch: async input => {
    const url = String(input)
    if (url.includes('raw.githubusercontent.com')) { rawAttempts++; throw networkError() }
    if (url.includes('/git/blobs/')) apiCalls++
    return response(url)
  } })
  assert.equal(rawAttempts, 3, '首个正文域名失败后不在每个文件上重复等待')
  assert.equal(apiCalls, paths.length, '同一固定提交的官方Blob API完成后续下载')
  assert(existsSync(join(fallback.out, DIRS[0]!, 'SKILL.md')))
  const badHash = opts('bad-hash')
  await assert.rejects(fetchMinimaxSkills({ ...badHash, githubApi: true, fetch: async input => String(input).includes('/git/blobs/')
    ? Response.json({ encoding: 'base64', sha, content: Buffer.from('tampered').toString('base64') }) : response(String(input)) }), /哈希不一致/)
  unchanged(badHash.out)

  for (const status of [403, 404]) {
    const denied = opts('http-' + status)
    let attempts = 0
    await assert.rejects(fetchMinimaxSkills({ ...denied, fetch: async () => { attempts++; return new Response('', { status }) } }), new RegExp('HTTP ' + status))
    assert.equal(attempts, 1, '权限和不存在错误不盲目重试')
    unchanged(denied.out)
  }
  const rate = opts('primary-rate')
  let rateCalls = 0
  await assert.rejects(fetchMinimaxSkills({ ...rate, fetch: async () => {
    rateCalls++
    return Response.json({ message: 'API rate limit exceeded for 192.0.2.1 Authorization: mock-private' }, {
      status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600) },
    })
  } }), error => error instanceof Error && error.message.includes('GitHub API 已限流') && error.message.includes('北京时间')
    && !error.message.includes('192.0.2.1') && !error.message.includes('mock-private'))
  assert.equal(rateCalls, 1, 'GitHub配额耗尽立即停止，不盲目重试')
  assert.deepEqual(rate.delays, [])
  unchanged(rate.out)
  const secondary = opts('secondary-rate')
  await assert.rejects(fetchMinimaxSkills({ ...secondary, fetch: async () => Response.json({ message: 'You have exceeded a secondary rate limit.' }, { status: 403 }) }), /GitHub API 已限流/)
  unchanged(secondary.out)
  const forbidden = opts('unknown-forbidden')
  await assert.rejects(fetchMinimaxSkills({ ...forbidden, fetch: async () => Response.json({ message: 'not accessible' }, { status: 403 }) }), /HTTP 403，未确认是限流/)
  unchanged(forbidden.out)
  const limited = opts('limited'); let limitedOnce = false
  await fetchMinimaxSkills({ ...limited, fetch: async input => {
    if (!limitedOnce) { limitedOnce = true; return new Response('', { status: 429, headers: { 'retry-after': '2' } }) }
    return response(String(input))
  } })
  assert.deepEqual(limited.delays, [2000], '遵守短Retry-After')
  const longLimit = opts('long-limit')
  await assert.rejects(fetchMinimaxSkills({ ...longLimit, fetch: async () => new Response('', { status: 429, headers: { 'retry-after': '60' } }) }), /HTTP 429/)
  assert.deepEqual(longLimit.delays, [], '长冷却留给用户处理，不提前重试')
  unchanged(longLimit.out)
  for (const badTree of [{ tree: [], truncated: true }, { tree: [] }, { tree: {} }, null]) {
    const bad = opts('bad-tree-' + Math.random())
    await assert.rejects(fetchMinimaxSkills({ ...bad, fetch: async () => Response.json(badTree) }), /文件树|缺少 Skill/)
    unchanged(bad.out)
  }
  const malformed = opts('malformed')
  await assert.rejects(fetchMinimaxSkills({ ...malformed, fetch: async () => new Response('<html>proxy error</html>') }), /不是有效 JSON/)
  unchanged(malformed.out)
  const noLicense = opts('no-license')
  await fetchMinimaxSkills({ ...noLicense, fetch: async input => String(input).includes('huggingface.co')
    ? new Response('', { status: 403 }) : response(String(input)) })
  assert(!existsSync(join(noLicense.out, 'LICENSE')))
  assert(noLicense.warnings.some(s => s.includes('许可证未下载')), '许可证仍按原行为明确警告，不伪称已下载')
  assert(existsSync(join(noLicense.out, DIRS[0]!, 'SKILL.md')))
  let licenseOnly = 0
  await fetchMinimaxSkills({ ...noLicense, requireLicense: true, fetch: async input => {
    licenseOnly++
    assert(String(input).includes('huggingface.co'), '完整安装缺许可时只补许可')
    return new Response('Mock license')
  } })
  assert.equal(licenseOnly, 1)
  assert.equal(readFileSync(join(noLicense.out, 'LICENSE'), 'utf8'), 'Mock license')
  rmSync(join(noLicense.out, 'NOTICE'))
  await fetchMinimaxSkills({ ...noLicense, requireLicense: true, fetch: async () => { throw new Error('完整安装不应联网') } })
  assert(readFileSync(join(noLicense.out, 'NOTICE'), 'utf8').includes('原文见同目录 LICENSE'), '署名缺失可离线恢复')
  rmSync(join(noLicense.out, 'LICENSE'))
  await assert.rejects(fetchMinimaxSkills({ ...noLicense, requireLicense: true, fetch: async () => new Response('', { status: 403 }) }), /HTTP 403/)
  const strict = opts('strict-license')
  await assert.rejects(fetchMinimaxSkills({ ...strict, requireLicense: true, fetch: async input => String(input).includes('huggingface.co')
    ? new Response('', { status: 403 }) : response(String(input)) }), /HTTP 403/)
  unchanged(strict.out)
  const empty = opts('empty-license')
  await assert.rejects(fetchMinimaxSkills({ ...empty, requireLicense: true, fetch: async input => String(input).includes('huggingface.co')
    ? new Response(' ') : response(String(input)) }), /许可证内容为空/)
  unchanged(empty.out)
  console.log('PASS: MiniMax Skill 下载：零网络复用、旧安装单次校验、按需补损坏文件、force、403限流/权限区分、恢复时间、连接/响应体重试、官方Blob API、哈希校验与旧目录保护；仅/tmp和假fetch')
} finally {
  globalThis.fetch = originalFetch
  rmSync(dir, { recursive: true, force: true })
}
