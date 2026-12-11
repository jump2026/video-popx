/**
 * 国际可信产出（2026-10-19，domain/trusted.ts）：官方人像指南里「信任模型产出」那条路的离线检查。
 *
 *   一、按内容认：登记过的文件、它的原样拷贝都认；改一个字节就不认；只对国际模型认（GW 是别的账号）。
 *   二、下单体：可信文件送上游原链接、`asset://` 原样送、国际下单带 return_last_frame、model 填白名单接入点；
 *       **配了 AK/SK 也绝不拿可信文件去建素材**（fetch 被换成只认下单那一个地址，别的请求一律当失败）。
 *   三、查任务：官方尾帧链接和可信标记带出来。
 *   四、剪辑「截末帧」：源片有官方尾帧就原样拷它（字节一致、仍可信），首帧照旧 ffmpeg 抽。
 *
 * 不联网、不碰真库（DATA_DIR 指临时目录）、不花钱。别带 .env 跑：带了存储变量会真往云上传（归档）。
 *
 *   node scripts/check-trusted-inputs.ts
 */
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

const dir = mkdtempSync(`${tmpdir()}/popx-trusted-`)
process.env.DATA_DIR = dir
process.env.BYTEPLUS_ARK_API_KEY = 'test-key'
process.env.BYTEPLUS_ACCESS_KEY_ID = 'test-ak'
process.env.BYTEPLUS_SECRET_ACCESS_KEY = 'test-sk'
process.env.BYTEPLUS_SEEDANCE_ENDPOINTS = 'dreamina-seedance-2-0-mini-260615=ep-20260101000000-test1'

const sent: { url: string; body: Record<string, unknown> | null }[] = []
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
  sent.push({ url, body })
  if (url.endsWith('/api/v3/contents/generations/tasks') && init?.method === 'POST') {
    return new Response(JSON.stringify({ id: 'cgt-test-1' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  // 素材接口（国际，签名）：建组给个 id，查素材回空 —— 只为走到「入库前的规格检查」那一步
  if (url.includes('?Action=CreateAssetGroup')) return new Response(JSON.stringify({ Result: { Id: 'group-test' } }), { status: 200 })
  if (url.includes('?Action=ListAssets')) return new Response(JSON.stringify({ Result: { Items: [] } }), { status: 200 })
  if (url.includes('/api/v3/contents/generations/tasks/cgt-test-1')) {
    return new Response(JSON.stringify({
      id: 'cgt-test-1', model: 'ep-20260101000000-test1', status: 'succeeded', created_at: 1, updated_at: 30,
      // 不带 duration：算点数要去网关拉模型清单，这里不联网
      content: { video_url: 'https://up.example/v.mp4', last_frame_url: 'https://up.example/last.png' }, resolution: '480p',
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  throw new Error(`检查里不该有这个请求：${init?.method ?? 'GET'} ${url}`)
}) as typeof fetch

const { registerTrusted, trustedInput, officialLastFrameOf, isIntlModel } = await import('../src/domain/trusted.ts')
const { createDirectVideoJob, getDirectJob } = await import('../src/gateway/direct-seedance.ts')
const { artifacts, films, nodes } = await import('../src/db/index.ts')
const { editFrame } = await import('../src/domain/edit.ts')

const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
const MINI = 'intl-seedance-2-0-mini-260615'
const outDir = join(dir, 'outputs')
mkdirSync(outDir, { recursive: true })

// 一、按内容认
const img = join(outDir, 'shot-last.png')
writeFileSync(img, randomBytes(4096))
await registerTrusted(img, { kind: 'seedance-last-frame', upstreamUrl: 'https://up.example/last.png' })
assert.equal(isIntlModel(MINI), true)
assert.equal(await trustedInput(img, 'gw-seedance-2-5-260628'), null, 'GW 是别的账号，不认')
assert.equal(await trustedInput(img, 'dreamina-seedance-2-0-mini-260615'), null, '网关那条也不认')
const t = await trustedInput(img, MINI)
assert.ok(t && t.url === 'https://up.example/last.png' && !t.stale && t.kind === 'seedance-last-frame', '登记过的：认，送上游原链接')
const copy = join(dir, 'copy.png')
copyFileSync(img, copy)
assert.ok(await trustedInput(copy, MINI), '原样拷贝：照样认（按内容不按路径）')
const touched = join(dir, 'touched.png')
const bytes = readFileSync(img); bytes[100] ^= 1; writeFileSync(touched, bytes)
assert.equal(await trustedInput(touched, MINI), null, '改了一个字节：不认')
assert.equal(await trustedInput(join(dir, 'missing.png'), MINI), null, '文件不在：不认，不抛')

// 二、下单体
const vid = join(outDir, 'shot.mp4')
writeFileSync(vid, randomBytes(8192))
await registerTrusted(vid, { kind: 'seedance-video', upstreamUrl: 'https://up.example/v.mp4' })
const ASSET = 'asset://asset-20261019000000-abcde'
const job = await createDirectVideoJob({
  model: MINI, prompt: '图片1 的人走进图片2 的场景', durationSeconds: 5, resolution: '480p',
  referenceImages: [copy, ASSET], referenceVideos: [vid],
  trusted: { [copy]: (await trustedInput(copy, MINI))!.url, [vid]: (await trustedInput(vid, MINI))!.url },
} as Parameters<typeof createDirectVideoJob>[0])
assert.equal(job.id, 'intl-v-cgt-test-1')
assert.equal(sent.length, 1, `只发了下单那一个请求（没去建素材、没传存储）：${sent.map((s) => s.url).join(' | ')}`)
const body = sent[0]!.body!
assert.equal(body.model, 'ep-20260101000000-test1', '填白名单接入点')
assert.equal(body.return_last_frame, true, '国际下单要官方尾帧')
const content = body.content as { type: string; image_url?: { url: string }; video_url?: { url: string }; role?: string }[]
assert.deepEqual(content.filter((c) => c.type === 'image_url').map((c) => [c.image_url!.url, c.role]),
  [['https://up.example/last.png', 'reference_image'], [ASSET, 'reference_image']], '可信图送原链接、asset:// 原样，顺序不变（图片1 / 图片2）')
assert.deepEqual(content.filter((c) => c.type === 'video_url').map((c) => c.video_url!.url), ['https://up.example/v.mp4'], '可信视频送原链接，不入库、不转码')

// 二点五、入不了库的参考视频：下单前停下、说清原因，一个出片请求都不发（10-19 晚用户：不许退回会报错的外链）
const tooShort = join(outDir, 'too-short.mp4')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=854x480:rate=24:duration=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', tooShort])
const before = sent.filter((s) => s.url.endsWith('/api/v3/contents/generations/tasks')).length
await assert.rejects(
  createDirectVideoJob({ model: MINI, prompt: '接着往下', durationSeconds: 5, referenceVideos: [tooShort] } as Parameters<typeof createDirectVideoJob>[0]),
  (e: { status?: number; message?: string }) => e.status === 424 && /参考视频进不了素材库：时长 1\.0 秒/.test(e.message ?? ''),
  '1 秒的参考视频：424、说清时长，不退回外链')
assert.equal(sent.filter((s) => s.url.endsWith('/api/v3/contents/generations/tasks')).length, before, '没发出片请求')
// 参考音频同理（10-19 深夜起也只走素材库）
const shortAudio = join(outDir, 'too-short.mp3')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'libmp3lame', shortAudio])
await assert.rejects(
  createDirectVideoJob({ model: MINI, prompt: '配这段声音', durationSeconds: 5, referenceImages: [copy], referenceAudios: [shortAudio], trusted: { [copy]: 'https://up.example/last.png' } } as Parameters<typeof createDirectVideoJob>[0]),
  (e: { status?: number; message?: string }) => e.status === 424 && /参考音频进不了素材库：时长 1\.0 秒/.test(e.message ?? ''),
  '1 秒的参考音频：424，不发外链')
assert.equal(sent.filter((s) => s.url.endsWith('/api/v3/contents/generations/tasks')).length, before, '还是没发出片请求')

// 三、查任务
const done = await getDirectJob('intl-v-cgt-test-1')
assert.equal(done.status, 'completed')
assert.equal(done.model, MINI, '回包 model 是接入点 ID 也认得回来')
assert.equal(done.media?.lastFrameUrl, 'https://up.example/last.png', '官方尾帧链接带出来')
assert.deepEqual(done.trust, { provider: 'intl', kind: 'seedance-video' })

// 四、剪辑截末帧
const film = films.create({ title: '可信检查', ownerSub: null })
const realVid = join(outDir, 'real.mp4')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=24:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', realVid])
const official = join(outDir, 'real-last.png')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:size=320x240', '-frames:v', '1', official])
const node = nodes.create(film.id, { type: 'video', name: '上一镜', params: { tier: 'draft' } })
const a = artifacts.create({ filmId: film.id, nodeId: node.id, kind: 'video', tier: 'draft', model: MINI, prompt: 'x', params: {}, userId: null })
artifacts.patch(a.id, { status: 'completed', path: relative(dir, realVid), points: 0, error: null })
assert.equal(await officialLastFrameOf(realVid), null, '还没登记：没有官方尾帧')
await registerTrusted(realVid, { kind: 'seedance-video', artifactId: a.id })
artifacts.mergeParams(a.id, { officialLastFrame: { path: relative(dir, official), from: 'upstream:last_frame' } })
await registerTrusted(official, { kind: 'seedance-last-frame', artifactId: a.id })
assert.equal(await officialLastFrameOf(realVid), official)

const landed = await editFrame({ nodeId: node.id, at: ['first', 'last'] }, null)
const [first, last] = landed.nodes
assert.ok(first && /\.jpg$/.test(first.path), '首帧照旧 ffmpeg 抽')
assert.ok(last && /\.png$/.test(last.path), '末帧是官方那张（png）')
const lastFile = join(dir, last.path)
assert.equal(sha(lastFile), sha(official), '末帧字节和官方尾帧一模一样')
assert.ok(await trustedInput(lastFile, MINI), '拷出来的末帧仍可信')
assert.ok(landed.notes.some((n) => n.includes('官方尾帧')), '回包说清用的是官方尾帧')
const lastArt = artifacts.forNode(last.id)[0]!
assert.equal(lastArt.params.officialLastFrame, true)
assert.equal(lastArt.params.from, 'edit:frame')

console.log(`✓ 可信产出：按内容认 / 下单体（${content.length} 段内容，1 个请求）/ 查任务 / 截末帧拷官方那张`)
