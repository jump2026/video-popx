/** Isolated quote -> submission -> upstream receipt -> ledger regression; no paid calls. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import vm from 'node:vm'
import type { VideoModel } from '../src/gateway/types.ts'
const child = process.argv.includes('--http')
const dir = child ? process.env.DATA_DIR! : mkdtempSync('/tmp/popx-video-pricing-')
process.env.DATA_DIR = dir
process.env.POPX_API_BASE = 'https://fixture.invalid'
process.env.POPX_GENERATION_API_KEY = 'fixture'
process.env.POPX_OPEN_STORAGE_CLIENT_ID = ''
process.env.POPX_OPEN_STORAGE_CLIENT_SECRET = ''
process.env.PORT = '3329'
process.env.HOST = '0.0.0.0'
process.env.OIDC_CLIENT_ID = 'fixture'
process.env.OIDC_CLIENT_SECRET = 'fixture'
process.env.OIDC_REDIRECT_URI = 'http://127.0.0.1:3329/auth/callback'
const model: VideoModel = { id: 'pricing-fixture', label: '报价验证', provider: 'fixture',
  billingType: 'per_second', pointRate: 17,
  pointRates: { withoutVideoInput: { '480p': 8, '720p': 17, '1080p': 31 }, withVideoInput: { '480p': 5, '720p': 11, '1080p': 19 } },
  modes: ['text', 'references', 'first_frame', 'extend'], durations: [5, 15, 30], aspectRatios: ['16:9'],
  resolutions: ['480p', '720p', '1080p'], maxReferenceImages: 9, maxReferenceVideos: 3, maxReferenceAudios: 3,
  defaults: { resolution: '480p', durationSeconds: 30 }, capabilities: {} }
const native = globalThis.fetch
let charged = 150, generationPosts = 0
let submittedVideo = false
const bytes = () => readFileSync(join(dir, 'sample.mp4'))
globalThis.fetch = async (input, init) => {
  const u = new URL(String(input))
  if (u.hostname === '127.0.0.1') return native(input, init)
  assert.equal(u.hostname, 'fixture.invalid', 'external network blocked')
  if (u.pathname === '/v1/videos/models') return Response.json({ items: [model] })
  if (/\/(models|channels|operations)$/.test(u.pathname)) return Response.json({ items: [] })
  if (init?.method === 'POST') {
    assert.equal(u.pathname, '/v1/videos/jobs')
    generationPosts++
    submittedVideo = (init.body as FormData).getAll('referenceVideos[]').length > 0
    return Response.json({ jobId: 'mock-' + generationPosts, status: 'pending' })
  }
  if (u.pathname.endsWith('/video')) return new Response(bytes(), { headers: { 'content-type': 'video/mp4' } })
  return Response.json({ jobId: u.pathname.split('/').at(-1), status: 'completed', model: model.id,
    billing: { chargedPoints: charged, reservedPoints: 240, provisional: false }, points: 240,
    media: { url: u.pathname + '/video' } })
}
if (child) {
  await import('../src/server.ts')
} else {
  let server: ReturnType<typeof spawn> | undefined
  const keepAlive = setInterval(() => {}, 1000)
  const { db, films, nodes, edges, artifacts, users, sessions } = await import('../src/db/index.ts')
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=854x480:d=2', '-c:v', 'libx264', '-threads', '1', join(dir, 'sample.mp4')])
    const { quoteOne } = await import('../src/domain/quote.ts')
    const { quoteNode, videoReferencePresence } = await import('../src/domain/run.ts')
    const { discover } = await import('../src/gateway/client.ts')
    const { produceVideo, collectOne } = await import('../src/pipeline/generate.ts')
    const d = await discover()
    for (const modeType of ['mixed2video', 'videoEdit2video', 'image2video', 'video2video']) {
      for (const [resolution, withRef, withoutRef] of [['480p', 150, 240], ['720p', 330, 510], ['1080p', 570, 930]] as const) {
        const ask = { type: 'video' as const, model: model.id, params: { modeType, resolution, durationSeconds: 30 } }
        assert.equal(quoteOne({ ...ask, hasVideoInput: true }, d).points, withRef)
        assert.equal(quoteOne({ ...ask, hasVideoInput: false }, d).points, withoutRef)
        assert.equal(quoteOne(ask, d).points, withoutRef, 'mode name cannot invent reference discount')
      }
    }
    const fixed = { ...model, billingType: 'fixed' as const, pointRate: null, fixedPoints: 200,
      fixedPointRates: { withVideoInput: { '480p': 100 }, withoutVideoInput: { '480p': 200 } } }
    assert.equal(quoteOne({ type: 'video', model: model.id, hasVideoInput: true, params: { resolution: '480p', durationSeconds: 30 } }, { ...d, videoModels: [fixed] }).points, 100)
    assert.equal(quoteOne({ type: 'video', model: model.id, hasVideoInput: true, params: { modeType: 'longVideo', resolution: '480p', durationSeconds: 60 } }, d).points, 390,
      'only first segment has reference-video discount')
    users.upsert({ sub: 'buyer', username: 'buyer', name: 'buyer', picture: '' }, 'buyer')
    users.setBilling('buyer', 'credits'); users.addCredits('buyer', 2000)
    const film = films.create({ title: '报价与实扣', ownerSub: 'buyer' })
    const target = nodes.create(film.id, { type: 'video', name: 'S02', params: { model: model.id, modeType: 'mixed2video', resolution: '480p', durationSeconds: 30 } })
    const upload = nodes.create(film.id, { type: 'upload', name: 'depth.mp4', params: { path: 'sample.mp4' } })
    assert.equal(videoReferencePresence(target), false)
    assert.equal(await quoteNode(target), 240)
    for (const path of ['image.png', 'sound.mp3']) {
      const source = nodes.create(film.id, { type: 'upload', name: path, params: { path } })
      const nonVideo = edges.create(film.id, { sourceId: source.id, targetId: target.id })
      assert.equal(videoReferencePresence(target), false, 'images/audio cannot select video rate')
      db.prepare('DELETE FROM edges WHERE id=?').run(nonVideo.id)
    }
    const clip = nodes.create(film.id, { type: 'video-clip', name: '剪辑', data: { output: 'sample.mp4' } })
    const clipEdge = edges.create(film.id, { sourceId: clip.id, targetId: target.id })
    assert.equal(await quoteNode(target), 150, 'edited video follows same reference rate')
    db.prepare('DELETE FROM edges WHERE id=?').run(clipEdge.id)
    const edge = edges.create(film.id, { sourceId: upload.id, targetId: target.id })
    assert.equal(videoReferencePresence(target), true)
    assert.equal(await quoteNode(target), 150)
    db.prepare('DELETE FROM edges WHERE id=?').run(edge.id)
    const unfinished = nodes.create(film.id, { type: 'video', name: '待生成参考' })
    edges.create(film.id, { sourceId: unfinished.id, targetId: target.id })
    assert.equal(videoReferencePresence(target), undefined)
    assert.equal(await quoteNode(target), 240)
    const depth = artifacts.create({ nodeId: unfinished.id, filmId: film.id, kind: 'video', tier: 'draft', model: 'depth', prompt: '', params: {} })
    artifacts.patch(depth.id, { status: 'completed', path: 'sample.mp4' })
    assert.equal(await quoteNode(target), 150, 'finished depth output switches to video-reference price')

    // Actual DOM quote cache function, including link changes and source completion.
    const { CANVAS_JS } = await import('../src/web/canvas.ts')
    let input: any[] = []
    const keyFn = CANVAS_JS.slice(CANVAS_JS.indexOf('function quoteKey('), CANVAS_JS.indexOf('\nfunction quoteParams('))
    const key = vm.runInNewContext('(' + keyFn.trim() + ')', {
      picUps: () => [], specOf: () => ({ params: [] }), G: () => ({ edges: input.map(n => ({ targetId: target.id, sourceId: n.id })) }),
      nodeById: (id: string) => input.find(n => n.id === id), mentKindKey: () => 'video', mediaPath: (n: any) => n.path,
    })
    const empty = key(target, model)
    input = [{ id: 'depth', path: null }]; const pending = key(target, model)
    input[0].path = 'sample.mp4'; const ready = key(target, model)
    assert.notEqual(empty, pending); assert.notEqual(pending, ready)
    input = []; assert.equal(key(target, model), empty)

    // Real generation pipeline, mocked upstream: submitted files and estimate match.
    const made = await produceVideo({ filmId: film.id, nodeId: target.id, model: model.id, tier: 'draft', prompt: '测试运动',
      durationSeconds: 30, aspectRatio: '16:9', resolution: '480p', wantAudio: null, refVideos: [join(dir, 'sample.mp4')], tag: 'mock' }, { userId: 'buyer' })
    assert.equal(submittedVideo, true); assert.equal(generationPosts, 1)
    assert.equal(made.params.billingPoints, 150); assert.equal(made.points, 150)
    assert.equal(db.prepare('SELECT delta FROM credit_ledger WHERE ref=?').get(made.id)!.delta, -150)

    // Upstream actual charge wins over both quote and reservation, including zero.
    for (const actual of [150, 300, 0]) {
      charged = actual
      const n = nodes.create(film.id, { type: 'video', name: '结算 ' + actual })
      const a = artifacts.create({ nodeId: n.id, filmId: film.id, kind: 'video', tier: 'draft', model: model.id,
        prompt: '', params: { billingPoints: 240 }, userId: 'buyer' })
      artifacts.patch(a.id, { status: 'running', jobId: 'settle-' + actual })
      nodes.update(n.id, { data: { run: { status: 'running', artifactId: a.id, jobId: 'settle-' + actual } } })
      const before = users.get('buyer')!.credits
      const result = await collectOne(a.id)
      assert.equal(result.points, actual)
      assert.equal((nodes.get(n.id)!.data.run as any).points, actual)
      assert.equal(users.get('buyer')!.credits, before - actual)
      await collectOne(a.id)
      assert.equal(users.get('buyer')!.credits, before - actual, 'collection replay must not debit twice')
      const ledger = db.prepare('SELECT delta FROM credit_ledger WHERE ref=?').all(a.id)
      assert.equal(ledger.length, actual ? 1 : 0)
    }

    const cookie = sessions.create('buyer')
    server = spawn(process.execPath, ['scripts/check-video-pricing.ts', '--http'], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    let logs = ''; server.stdout?.on('data', x => { logs += x }); server.stderr?.on('data', x => { logs += x })
    for (let i = 0; i < 100; i++) {
      if (server.exitCode != null) throw Error(logs)
      try { await native('http://127.0.0.1:3329'); break } catch { await delay(100) }
    }
    const httpQuote = async (extra: object = {}) => {
      const r = await native('http://127.0.0.1:3329/api/quote/nodes', { method: 'POST',
        headers: { cookie: 'pop_sid=' + cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ film: film.id, asks: [{ nodeId: target.id, type: 'video', model: model.id, params: target.params, ...extra }] }) })
      assert.equal(r.status, 200); return (await r.json() as any).quotes[0].points
    }
    assert.equal(await httpQuote({ hasVideoInput: false }), 150, 'server derives input presence, not request flag')
    db.prepare('DELETE FROM edges WHERE targetId=?').run(target.id)
    assert.equal(await httpQuote({ hasVideoInput: true }), 240, 'spoofed flag cannot claim discount')
    assert.equal(await httpQuote({ nodeId: 'missing', hasVideoInput: true }), 240)
    console.log('PASS video pricing: modes/resolutions/fixed/long, real graph & HTTP, browser cache, actual multipart, actual charges 150/300/0, ledger and replay; no paid calls')
  } finally {
    if (server && server.exitCode == null) { const stopped = new Promise(r => server!.once('exit', r)); server.kill('SIGTERM'); await stopped }
    clearInterval(keepAlive); globalThis.fetch = native; db.close(); rmSync(dir, { recursive: true, force: true })
  }
}
