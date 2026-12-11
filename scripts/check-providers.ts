/**
 * 生成来源注册表回归（docs/PROVIDERS.md）。全程离线：上游是本脚本起的桩，不花钱。
 *
 *   node scripts/check-providers.ts
 *
 * 守的东西：
 *   1. 网关和 provider 都没配 → discover() 照旧抛「还没配置生成服务的 key」
 *   2. 不配 PopX 网关、只配自部署 Qwen → 清单里有 qwen-image-2.1，网关一次都没被请求
 *   3. 下单 / 轮询 / 下载按 provider 分流：Qwen 的单打到 Qwen 桩、带 X-API-Key；任务号前缀认回来
 *   4. 插件 provider（registerProvider / POPX_PROVIDERS）：模型进清单、视频单和轮询都分到它
 *   5. 插件的 authFor 只给自己的源：别的源下载不带它的请求头
 *   6. 加载器：路径写错、导出形状不对都报错，不悄悄跳过
 *   7. 配了网关 key → 网关的模型和 provider 的一起出现（网关照旧是默认来源）
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let failed = 0
const ok = (cond: boolean, what: string, detail = '') => {
  console.log(`${cond ? '✓' : '✗'} ${what}${!cond && detail ? `\n    ${detail}` : ''}`)
  if (!cond) failed++
}

// ---------------------------------------------------------------- 桩：一个端口扮三个上游，按路径分
const hits: { path: string; auth: string; xkey: string }[] = []
const record = (req: IncomingMessage) => hits.push({
  path: req.url ?? '', auth: String(req.headers.authorization ?? ''), xkey: String(req.headers['x-api-key'] ?? ''),
})
const json = (res: import('node:http').ServerResponse, body: unknown) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}
const stub = createServer((req, res) => {
  record(req)
  const p = (req.url ?? '').split('?')[0]!
  // PopX 网关
  if (p === '/gw/v1/images/models') return json(res, { default: 'gw-img', items: [{ id: 'gw-img', label: 'GW', provider: 'popx', parameters: {} }] })
  if (p === '/gw/v1/videos/models') return json(res, { items: [] })
  if (p === '/gw/v1/images/channels') return json(res, { items: [] })
  if (p === '/gw/v1/images/operations') return json(res, { items: [] })
  // 自部署 Qwen
  if (p === '/qwen/api/v1/image/generate') return json(res, { task_id: 't1' })
  if (p === '/qwen/api/v1/image/tasks/t1') return json(res, { status: 'success', output_files: ['a.png'] })
  // 插件 provider 的上游
  if (p === '/plug/file.bin') { res.writeHead(200); return res.end('x') }
  if (p === '/other/file.bin') { res.writeHead(200); return res.end('y') }
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end('{"error":"stub 404"}')
})
/* 每个上游各占一个端口：生产里网关、Qwen、插件是不同主机；同一个端口会被当成同源，验不到分流 */
const handler = stub.listeners('request')[0] as Parameters<typeof createServer>[0]
const stubs = [stub, createServer(handler), createServer(handler), createServer(handler)]
for (const s of stubs) await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
const at = (i: number) => `http://127.0.0.1:${(stubs[i]!.address() as { port: number }).port}`
const STUB = at(0), QWEN = at(1), PLUG = at(2), OTHER = at(3)

const dir = mkdtempSync(join(tmpdir(), 'popxtv-providers-'))
for (const k of Object.keys(process.env)) if (/^(POPX_GENERATION_API_KEY|POPX_API_KEY|POPX_SOURCE_|POPX_MEDIA_CHANNEL|QWEN_IMAGE_|BYTEPLUS_|OPENGW_|POPX_PROVIDERS)/.test(k)) delete process.env[k]
process.env.DATA_DIR = dir
process.env.POPX_MEDIA_CHANNEL = 'custom'
process.env.POPX_API_BASE = STUB + '/gw'

const { discover, createImageJob, createVideoJob, getJob, mediaRequest, resetDiscoveryCache } = await import('../src/gateway/client.ts')
const { registerProvider, unregisterProvider } = await import('../src/gateway/providers.ts')
const { loadProviderPlugins } = await import('../src/gateway/load-providers.ts')

// ================================================================ 1. 什么都没配
{
  console.log('\n— 网关和 provider 都没配')
  let msg = ''
  try { await discover(true) } catch (e) { msg = (e as Error).message }
  ok(/还没配置.*自定义渠道的 key/.test(msg), 'discover() 明确提示自定义渠道缺 key', msg)
}

// ================================================================ 2–3. 只配自部署 Qwen
{
  console.log('\n— 不配网关，只配自部署 Qwen')
  process.env.QWEN_IMAGE_BASE = QWEN + '/qwen'
  process.env.QWEN_IMAGE_API_KEY = 'qwen-secret'
  // config.qwenImage.baseUrl 在 import 时就读了；这里重新 import 一份全新的 config 不现实，改用它暴露的对象
  const { config } = await import('../src/config.ts')
  ;(config.qwenImage as { baseUrl: string }).baseUrl = QWEN + '/qwen'
  hits.length = 0
  resetDiscoveryCache()
  const d = await discover(true)
  ok(d.imageModels.some((m) => m.id === 'qwen-image-2.1'), '清单里有 qwen-image-2.1', d.imageModels.map((m) => m.id).join(','))
  ok(!hits.some((h) => h.path.startsWith('/gw/')), '没配网关时一次都没请求网关', hits.map((h) => h.path).join(','))

  const job = await createImageJob({ prompt: 'a cat', model: 'qwen-image-2.1' })
  const create = hits.find((h) => h.path === '/qwen/api/v1/image/generate')
  ok(job.id === 'qwen-t1' && Boolean(create), 'Qwen 的单打到 Qwen，任务号带 qwen- 前缀', job.id)
  ok(create?.xkey === 'qwen-secret' && !create.auth, '带的是 Qwen 自己的 X-API-Key，不带网关的 Bearer')
  const polled = await getJob('images', job.id)
  ok(polled.status === 'completed', '轮询按前缀认回 Qwen', polled.status)
  ok(String(polled.media?.url ?? '').startsWith(QWEN + '/qwen/'), '产物地址是 Qwen 的源')
  delete process.env.QWEN_IMAGE_API_KEY
  ;(config.qwenImage as { baseUrl: string }).baseUrl = ''
}

// ================================================================ 4–5. 插件 provider
{
  console.log('\n— 插件 provider（registerProvider）')
  registerProvider({
    id: 'stub-video',
    catalog: () => ({ videos: [{ id: 'stub-vid', label: 'Stub', provider: 'stub', pointRate: 1, modes: ['text'], durations: [5], aspectRatios: ['16:9'], resolutions: ['720p'] } as never] }),
    ownsVideo: (input) => input.model === 'stub-vid',
    createVideo: async () => ({ id: 'stub-1', status: 'queued', model: 'stub-vid', raw: {} }),
    ownsJob: (kind, id) => kind === 'videos' && id.startsWith('stub-'),
    getJob: async (_k, id) => ({ id, status: 'completed', model: 'stub-vid', media: { url: PLUG + '/plug/file.bin' }, raw: {} }),
    authFor: (target) => (target.startsWith(PLUG + '/') ? { authorization: 'Bearer plug-secret' } : null),
  })
  resetDiscoveryCache()
  const d = await discover(true)
  ok(d.videoModels.some((m) => m.id === 'stub-vid'), '插件的视频模型进了清单', d.videoModels.map((m) => m.id).join(','))
  const job = await createVideoJob({ model: 'stub-vid', prompt: 'x' })
  ok(job.id === 'stub-1', '视频单分到插件')
  ok((await getJob('videos', 'stub-1')).status === 'completed', '轮询分到插件')
  ok((await getJob('videos', 'stub-1')).id === 'stub-1', '插件返回的任务号原样保留')

  hits.length = 0
  await mediaRequest(PLUG + '/plug/file.bin')
  await mediaRequest(OTHER + '/other/file.bin')
  ok(hits.find((h) => h.path === '/plug/file.bin')?.auth === 'Bearer plug-secret', '下载自己的源带上插件的请求头')
  ok(hits.find((h) => h.path === '/other/file.bin')?.auth === '', '别的源下载不带插件的请求头')
  unregisterProvider('stub-video')
}

// ================================================================ 6. 加载器
{
  console.log('\n— POPX_PROVIDERS 加载器')
  const good = join(dir, 'good-provider.mjs')
  writeFileSync(good, `export default { id: 'file-plugin', ownsJob: (k, id) => id.startsWith('fp-'), getJob: async (k, id) => ({ id, status: 'completed' }) }\n`)
  const bad = join(dir, 'bad-provider.mjs')
  writeFileSync(bad, `export default { id: 'no-methods' }\n`)
  const ids = await loadProviderPlugins(good)
  ok(ids.join() === 'file-plugin', '从文件加载并注册', ids.join())
  ok((await getJob('images', 'fp-1')).status === 'completed', '文件插件接得住轮询')
  unregisterProvider('file-plugin')
  process.env.POPX_MEDIA_CHANNEL = 'popxtv'
  const gated = await loadProviderPlugins(join(dir, 'missing.mjs'))
  ok(gated.length === 0, 'PopxTV 渠道不执行插件模块（缺文件也不加载）')
  process.env.POPX_MEDIA_CHANNEL = 'custom'
  let e1 = '', e2 = ''
  try { await loadProviderPlugins(join(dir, 'missing.mjs')) } catch (e) { e1 = (e as Error).message }
  try { await loadProviderPlugins(bad) } catch (e) { e2 = (e as Error).message }
  ok(/加载不了/.test(e1), '路径写错 → 报错，点名是哪个文件', e1.slice(0, 120))
  ok(/不是有效的 provider/.test(e2), '导出形状不对 → 报错', e2.slice(0, 120))
}

// ================================================================ 7. 配了网关
{
  console.log('\n— 配了网关 key')
  process.env.POPX_GENERATION_API_KEY = 'gw-secret'
  hits.length = 0
  resetDiscoveryCache()
  const d = await discover(true)
  ok(d.imageModels.some((m) => m.id === 'gw-img'), '网关的模型照旧出现')
  ok(hits.some((h) => h.path === '/gw/v1/images/models' && h.auth === 'Bearer gw-secret'), '网关请求带网关自己的 Bearer')
  delete process.env.POPX_GENERATION_API_KEY
}

for (const s of stubs) s.close()
rmSync(dir, { recursive: true, force: true })
console.log(failed ? `\n✗ ${failed} 条没过` : '\n✓ 生成来源注册表回归全部通过')
process.exit(failed ? 1 : 0)
