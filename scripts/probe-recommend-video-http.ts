/**
 * 推荐视频模型走真路由：POST /api/models/recommend-video（令牌 / 会话）和 /mcp 的 recommend_video_models、search_models recommend-video。
 * **要联网**（读真网关的模型目录，不下单、一分钱不花），所以不进 check-agent-all；打分规则的纯函数闸是 check-agent-recommend-video。
 *
 * 全新的临时库：停用一个模型、把另一个标成「仅认证用户」，再分别以普通成员和所有者去调 —— 验用户 10-14 那两条约束：
 * 只在后台开着的模型里挑（停用的哪儿都不出现）、遵循认证用户策略（成员那边仅认证的排除，所有者照常）。
 *
 *   node --env-file-if-exists=.env scripts/probe-recommend-video-http.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createServer as netServer } from 'node:net'
import { once } from 'node:events'

const dir = mkdtempSync('/tmp/popx-recommend-')
process.env.DATA_DIR = dir
const { users, sessions, agentGrants, db } = await import('../src/db/index.ts')
const { MCP_SCOPES } = await import('../src/mcp/scopes.ts')
const { discover } = await import('../src/gateway/client.ts')
users.upsert({ sub: 'rec-owner', username: 'recowner', name: '所有者', picture: '' }, 'recowner')
users.upsert({ sub: 'rec-member', username: 'recmember', name: '成员', picture: '' }, 'recowner')
db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())
const d = await discover()
const ids = d.videoModels.map((m) => m.id)
const HIDE = ids.find((x) => /H3-Max-Official-480P/.test(x)) ?? ids[0]!
const CERT = ids.find((x) => /ark-doubao-seedance-2-5/.test(x)) ?? ids[1]!
db.prepare("INSERT INTO model_prefs (scene, modelId, hidden, updatedAt) VALUES ('video', ?, 1, ?)").run(HIDE, Date.now())
db.prepare("INSERT INTO model_prefs (scene, modelId, certified, updatedAt) VALUES ('video', ?, 1, ?)").run(CERT, Date.now())
const ownerCookie = 'pop_sid=' + sessions.create('rec-owner')
const memberCookie = 'pop_sid=' + sessions.create('rec-member')
const memberGrant = agentGrants.create('rec-member', '测试AI', [...MCP_SCOPES])
db.close()

const port = await new Promise<number>((ok) => { const s = netServer().listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)) }) })
const server = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
  env: { ...process.env, DATA_DIR: dir, HOST: '127.0.0.1', PORT: String(port), POPX_OPEN_STORAGE_BASE_URL: '', POPX_OPEN_STORAGE_CLIENT_ID: '', POPX_OPEN_STORAGE_CLIENT_SECRET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let log = ''
server.stdout.on('data', (x) => { log += x }); server.stderr.on('data', (x) => { log += x })
const base = `http://127.0.0.1:${port}`
const ask = { task: '同一个女主角转身奔跑，和前一镜定妆图保持一致', needs: ['image-reference'], qualityPriorities: ['identity-continuity'], durationSeconds: 10, aspectRatio: '16:9', candidateLimit: 5 }
type Rec = { candidates: { modelKey: string }[]; exclusions: { modelKey: string; reason: string }[]; evidenceSummary: { supportModelCount: number; eligibleCount: number } }
const keysOf = (r: Rec) => [...r.candidates.map((c) => c.modelKey), ...r.exclusions.map((x) => x.modelKey)]
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((ok) => setTimeout(ok, 150)) } }
  const post = async (cookie: string, body: unknown) => fetch(base + '/api/models/recommend-video', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })

  // HTTP：成员（非认证）
  let r = await post(memberCookie, ask)
  assert.equal(r.status, 200, await r.clone().text())
  const asMember = await r.json() as Rec
  assert.ok(!keysOf(asMember).includes(HIDE), `停用的 ${HIDE} 哪儿都不出现`)
  assert.ok(asMember.exclusions.some((x) => x.modelKey === CERT && x.reason === 'certified-only'), `成员：仅认证的 ${CERT} 排除`)
  assert.ok(!asMember.candidates.some((c) => c.modelKey === CERT))
  assert.equal(asMember.evidenceSummary.supportModelCount, d.videoModels.length - 1 - 0, '清单数 = 网关数 − 停用的那条')
  // HTTP：所有者（天生认证）
  const asOwner = await (await post(ownerCookie, ask)).json() as Rec
  assert.ok(!asOwner.exclusions.some((x) => x.modelKey === CERT && x.reason === 'certified-only'), '所有者：仅认证的照常参与')
  assert.ok(!keysOf(asOwner).includes(HIDE), '所有者那边停用的也不出现（后台开着才算）')
  // 入参错 → 400
  assert.equal((await post(memberCookie, { needs: ['fly'] })).status, 400, '没 task / 不认识的能力回 400')

  // MCP：成员的 AI
  const rpc = async (name: string, args: unknown) => {
    const t = await (await fetch(base + '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + memberGrant.secret, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).text()
    const res = JSON.parse(t).result
    return { isError: res.isError === true, data: res.structuredContent as Rec, text: res.content[0].text as string }
  }
  const m1 = await rpc('recommend_video_models', ask)
  assert.ok(!m1.isError, m1.text)
  assert.deepEqual(m1.data.candidates.map((c) => c.modelKey), asMember.candidates.map((c) => c.modelKey), 'MCP 和 HTTP 同一份结果')
  const m2 = await rpc('search_models', { action: 'recommend-video', ...ask })
  assert.deepEqual(m2.data.candidates.map((c) => c.modelKey), asMember.candidates.map((c) => c.modelKey), 'search_models 的 recommend-video 那一档同一份')
  const m3 = await rpc('recommend_video_models', { needs: ['image-reference'] })
  assert.ok(m3.isError, '缺 task 被 schema / 路由拒')
  console.log(`✓ 推荐视频模型真路由：网关 ${d.videoModels.length} 个视频模型；停用的 ${HIDE} 哪儿都不出现；`
    + `成员那边仅认证的 ${CERT} 排除、所有者照常；MCP 两种调法和 HTTP 同一份（候选 ${asMember.candidates.map((c) => c.modelKey).join(' / ')}）`)
} catch (err) {
  console.error(log.slice(-2000)); throw err
} finally {
  server.kill()
}
