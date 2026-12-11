/**
 * 回归：HTTP 建片／改片的默认清晰度（imageQuality / resolution）要跟画布 Agent 的 set_film 存得一模一样。
 *
 * 2026-09-26 外部接入方实测：POST /api/films、PATCH /api/films/:id 传了这两格，读回来仍是 2K / 1080p。
 * 修法是让 HTTP 照 Agent 的口径收（去空白、非空才写、不校验），Agent 本身不动。
 * 所以这里同一组输入各走一遍 HTTP 和 Agent，比的是**两边落库的值相等**，不是「HTTP 存对了」。
 *
 * 临时 DATA_DIR、临时用户、真起一次服务；不碰生产库，不打网关（没带模型字段，checkModels 不联网）。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-film-quality-'))
process.env.DATA_DIR = dir
process.env.HOST = '127.0.0.1'
process.env.PORT = String(20000 + Math.floor(Math.random() * 10000))
process.env.LLM_API_KEY = 'local-test'
process.env.LLM_DEFAULT_API_KEY = 'local-test'

const { AGENT_TOOLS } = await import('../src/domain/agent.ts')
const { users, sessions, films, agentSessions } = await import('../src/db/index.ts')

const user = users.upsert({ sub: 'film-quality-test', username: 'film-quality-test', name: '清晰度回归', picture: '' }, 'film-quality-test')
const sid = sessions.create(user.sub)
const base = 'http://127.0.0.1:' + process.env.PORT
const server = spawn('node', ['src/server.ts'], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
server.stdout.on('data', (c) => (log += c))
server.stderr.on('data', (c) => (log += c))

const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, {
    method,
    headers: { cookie: 'pop_sid=' + sid, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  return { status: r.status, json: text ? JSON.parse(text) : null }
}
const pick = (f: { imageQuality: string; resolution: string }) => ({ imageQuality: f.imageQuality, resolution: f.resolution })

const tool = AGENT_TOOLS.find((t) => t.name === 'set_film')!
const agentUpdate = async (filmId: string, a: Record<string, unknown>) => {
  const session = agentSessions.create(user.sub, filmId, '清晰度回归', 'gpt-5.6-sol', 'default')
  const ctx = { user, session, emit: () => {}, gate: () => ({ ok: true }), signal: new AbortController().signal }
  const args = {
    title: null, logline: null, aspectRatio: null, imageQuality: null, resolution: null,
    imageModel: null, draftVideoModel: null, finalVideoModel: null, styleAsset: null, ...a,
  }
  await tool.run(args, ctx as any)
  return pick(films.get(filmId)!)
}

try {
  for (let i = 0; i < 100; i++) {
    try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) }
  }

  // 1. 建片时带上，读回来就是这两个值（修之前是 2K / 1080p）
  const made = await call('POST', '/api/films', { title: '清晰度回归 A', imageQuality: '1K', resolution: '768p' })
  assert.equal(made.status, 201, JSON.stringify(made.json))
  const got = await call('GET', '/api/films/' + made.json.id)
  const filmOf = got.json.film ?? got.json
  assert.deepEqual(pick(filmOf), { imageQuality: '1K', resolution: '768p' })

  // 2. 不带就是默认，跟改之前一样
  const plain = await call('POST', '/api/films', { title: '清晰度回归 B' })
  assert.equal(plain.status, 201)
  assert.deepEqual(pick(plain.json), { imageQuality: '2K', resolution: '1080p' })

  // 3. 同一串 PATCH 输入，HTTP 和 Agent 各走一遍，落库的值必须相等
  const cases: Array<Record<string, unknown>> = [
    { imageQuality: '4K', resolution: '720p' },
    { imageQuality: ' 3K ', resolution: ' 1080p ' },   // 去首尾空白
    { imageQuality: '', resolution: '' },               // 空串 = 不动
    { imageQuality: '512' },                            // 只改一格，另一格不动
    { resolution: '544p' },
    { imageQuality: 'high' },                           // Agent 不校验取值，HTTP 也不单独收紧
  ]
  const httpFilm = (await call('POST', '/api/films', { title: '清晰度回归 HTTP' })).json
  const agentFilm = films.create({ title: '清晰度回归 Agent', ownerSub: user.sub })
  for (const c of cases) {
    const h = await call('PATCH', '/api/films/' + httpFilm.id, c)
    assert.equal(h.status, 200, JSON.stringify(h.json))
    const viaAgent = Object.values(c).some((v) => typeof v === 'string' && v.trim())
      ? await agentUpdate(agentFilm.id, c)
      : pick(films.get(agentFilm.id)!) // 全空时 Agent 会报「一个要改的字段都没给」，库里本来就不动
    assert.deepEqual(pick(h.json), viaAgent, '输入 ' + JSON.stringify(c) + ' 时 HTTP 和 Agent 存得不一样')
  }
  assert.deepEqual(pick(films.get(httpFilm.id)!), { imageQuality: 'high', resolution: '544p' })

  // 4. PATCH 其余字段不受影响
  const t = await call('PATCH', '/api/films/' + httpFilm.id, { title: '清晰度回归 HTTP 改名' })
  assert.equal(t.json.title, '清晰度回归 HTTP 改名')
  assert.deepEqual(pick(t.json), { imageQuality: 'high', resolution: '544p' })

  console.log('PASS 建片带清晰度、默认值、6 组 PATCH 输入 HTTP 与画布 Agent 落库一致、改名不动清晰度。' + dir)
} catch (err) {
  console.error(log.slice(-2000))
  throw err
} finally {
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
