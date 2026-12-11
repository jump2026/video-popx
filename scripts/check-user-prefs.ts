/**
 * 「偏好」（对话面板头部那颗，2026-10-09）走一遍：接口校验、开会话吃偏好、快照、给莎莎的那一行、建卡补模型。
 *
 * 只在快照上跑（会起预演服务、建用户、建会话；建卡只落库不下单，一分钱不花）：
 *   node scripts/snap-db.ts /tmp/prefs
 *   POPX_OPEN_STORAGE_CLIENT_SECRET= DATA_DIR=/tmp/prefs node --env-file-if-exists=.env scripts/check-user-prefs.ts
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { resolve } from 'node:path'

const PROD = resolve(import.meta.dirname, '../data')
const DATA = process.env.DATA_DIR ? resolve(process.env.DATA_DIR) : null
if (!DATA || DATA === PROD) throw new Error('只在快照上跑：DATA_DIR=<snap-db.ts 出来的目录>')
if (process.env.POPX_OPEN_STORAGE_CLIENT_SECRET) throw new Error('存储密钥在环境里：前面加 POPX_OPEN_STORAGE_CLIENT_SECRET= 再跑')

const { db, users, films, sessions, agentSessions, agentList, canvases, modelBilling } = await import('../src/db/index.ts')
const { discover } = await import('../src/gateway/client.ts')
const { decorate } = await import('../src/domain/models.ts')
const { sessionPrefs, userPrefs } = await import('../src/domain/user-prefs.ts')
const { sessionState, AGENT_TOOLS, autonomyOf, instructions } = await import('../src/domain/agent.ts')
const { normalizeCardWrites } = await import('../src/domain/card-writes.ts')

db.prepare("UPDATE agent_sessions SET status = 'idle' WHERE status <> 'idle'").run()

const list = agentList()
const second = list[1]!
const free = list.find((a) => !modelBilling.get(a.model).chargeEnabled && !a.certified)!
const locked = list.find((a) => a.certified)
const d = await discover()
const img = decorate('image', d.imageModels).find((m) => !m.certified)!
const vids = decorate('video', d.videoModels).filter((m) => !m.certified && (m.resolutions ?? []).length > 1)
const vid = vids[0]!
const res = String(vid.resolutions![vid.resolutions!.length - 1])
console.log(`助手 ${list.map((a) => a.name).join(' / ')}；图片 ${img.id}；视频 ${vid.id} · ${res}`)

const owner = users.list().find((u) => u.role === 'owner')!
// 快照是真库拷出来的，owner 多半配过偏好；①「没配过」那一项要从空开始（快照用完即弃，清掉不碍事）
db.prepare('DELETE FROM user_prefs WHERE sub = ?').run(owner.sub)
const ownerCookie = 'pop_sid=' + sessions.create(owner.sub)
const newbie = users.upsert({ sub: 'prefs-newbie', username: 'prefs-newbie', name: '新号', picture: '' }, '')
const newbieCookie = 'pop_sid=' + sessions.create(newbie.sub)
const film = films.list({ sub: owner.sub })[0]!
const canvasId = canvases.defaultId(film.id)

const portServer = createServer().listen(0, '127.0.0.1')
await once(portServer, 'listening')
const port = (portServer.address() as { port: number }).port
portServer.close()
const child = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
  env: { ...process.env, DATA_DIR: DATA, HOST: '127.0.0.1', PORT: String(port), POPX_OPEN_STORAGE_CLIENT_SECRET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let log = ''
child.stdout!.on('data', (x) => { log += x })
child.stderr!.on('data', (x) => { log += x })
for (let i = 0; i < 120 && !log.includes('PopxTV →'); i++) await new Promise((r) => setTimeout(r, 500))
assert.ok(log.includes('PopxTV →'), '预演服务没起来：\n' + log.slice(-2000))
const base = 'http://127.0.0.1:' + port
const call = (cookie: string, path: string, method = 'GET', body?: unknown) =>
  fetch(base + '/api' + path, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })

let fail = 0
const ok = (cond: unknown, msg: string) => { if (!cond) { fail++; console.log('✗', msg) } else console.log('✓', msg) }
try {
  // ① 没配过：默认值；specs 里带着
  let r = await call(ownerCookie, '/agent/prefs')
  ok(JSON.stringify(await r.json()) === JSON.stringify({ agent: '', image: '', video: '', resolution: '', auto: true, autonomy: '', locale: '' }), '没配过：全空、自动生成开、自主程度没设')
  const specs = await (await call(ownerCookie, '/node-specs')).json() as { prefs?: unknown }
  ok(specs.prefs && typeof specs.prefs === 'object', 'node-specs 带 prefs')

  // ② 校验：不存在的助手 / 模型、这个模型没有的清晰度都 400
  ok((await call(ownerCookie, '/agent/prefs', 'PUT', { agent: 'nope' })).status === 400, '不存在的助手 400')
  ok((await call(ownerCookie, '/agent/prefs', 'PUT', { image: 'nope-model' })).status === 400, '不存在的图片模型 400')
  ok((await call(ownerCookie, '/agent/prefs', 'PUT', { video: vid.id, resolution: '9999p' })).status === 400, '没有的清晰度 400')
  if (locked) ok((await call(newbieCookie, '/agent/prefs', 'PUT', { agent: locked.id })).status === 402, `新号设认证专属「${locked.name}」402`)

  // ③ 存一份：第二位助手、图片、视频 + 清晰度、手动
  r = await call(ownerCookie, '/agent/prefs', 'PUT', { agent: second.id, image: img.id, video: vid.id, resolution: res, auto: false })
  const saved = await r.json() as Record<string, unknown>
  ok(r.status === 200 && saved.agent === second.id && saved.video === vid.id && saved.resolution === res && saved.auto === false, '存进去了')

  // ④ 开新对话不点名：用偏好那位、手动档、拍快照
  r = await call(ownerCookie, '/agent/sessions', 'POST', { filmId: film.id, canvasId })
  const s1 = await r.json() as { id: string }
  const row1 = agentSessions.get(s1.id)!
  ok(row1.model === second.model && row1.groupName === second.groupName, `不点名 → 「${second.name}」`)
  ok(row1.autoSpend === 0, '偏好关了自动生成 → 新会话手动档')
  const snap = sessionPrefs.get(s1.id)
  ok(snap?.image === img.id && snap?.video === vid.id && snap?.resolution === res, '会话拍了快照')

  // ⑤ 点名了就照点名的
  r = await call(ownerCookie, '/agent/sessions', 'POST', { filmId: film.id, canvasId, agent: free.name })
  ok(agentSessions.get(((await r.json()) as { id: string }).id)!.model === free.model, `点名「${free.name}」压过偏好`)

  // ⑥ 剧本会话不传 scriptModel：用偏好那位；不拍快照（剧本不出图出片）
  r = await call(ownerCookie, '/agent/sessions', 'POST', { filmId: film.id, canvasId, screenplay: 'create' })
  const sp = await r.json() as { id: string }
  ok(agentSessions.get(sp.id)!.model === second.model && !sessionPrefs.get(sp.id), '剧本会话不传 → 偏好那位、不拍快照')

  // ⑦ 改了偏好，已经开着的那条快照不变
  await call(ownerCookie, '/agent/prefs', 'PUT', { agent: '', image: '', video: '', resolution: '', auto: true })
  ok(sessionPrefs.get(s1.id)?.video === vid.id, '改偏好不动已开着的会话')
  r = await call(ownerCookie, '/agent/sessions', 'POST', { filmId: film.id, canvasId })
  const s2 = await r.json() as { id: string }
  ok(!sessionPrefs.get(s2.id) && agentSessions.get(s2.id)!.autoSpend === 1 && agentSessions.get(s2.id)!.model === '', '清空偏好后新会话：默认那位、自动、无快照')

  // ⑧ 偏好里那位他进不去了（新号设了付费的再算）：当没配，不把开会话拦成 402
  // 快照里没有不带认证锁的付费助手（10-09 蒂塔改了免费），就在快照里把第二位临时开成收费 —— 只动快照库
  let paid = list.find((a) => modelBilling.get(a.model).chargeEnabled && !a.certified)
  if (!paid && !second.certified) {
    const pol = modelBilling.get(second.model)
    modelBilling.patch(second.model, true, pol.markup, pol.revision, owner.sub)
    paid = second
  }
  if (paid) {
    userPrefs.set(newbie.sub, { agent: paid.id, image: '', video: '', resolution: '', auto: true, autonomy: '', locale: '' })
    const nf = films.create({ title: '偏好检查', ownerSub: newbie.sub })
    r = await call(newbieCookie, '/agent/sessions', 'POST', { filmId: nf.id, canvasId: canvases.defaultId(nf.id) })
    ok(r.status === 200, `新号偏好是付费的「${paid.name}」→ 照样开得出来（${r.status}），走默认那位`)
  } else console.log('· 没有付费助手，跳过 ⑧')

  // ⑨ 给莎莎的那一行：有快照的会话末尾报偏好；老会话没有
  const ctx1 = { user: owner, session: agentSessions.get(s1.id)! } as never
  const st1 = sessionState(ctx1)
  ok(st1.includes('他的偏好') && st1.includes(img.id) && st1.includes(vid.id + ' · ' + res), '本轮末尾带「他的偏好」')
  ok(!sessionState({ user: owner, session: agentSessions.get(s2.id)! } as never).includes('他的偏好'), '没快照的会话不带')

  // ⑩ 建卡没写模型：补偏好（带清晰度）；写了模型的不碰；改卡不碰
  const ops = [
    { op: 'addNode', node: { type: 'video', name: 'v-blank', params: { prompt: '测试' } } },
    { op: 'addNode', node: { type: 'video', name: 'v-named', params: { prompt: '测试', model: vids[1]?.id ?? vid.id } } },
    { op: 'addNode', node: { type: 'image', name: 'i-blank', params: { prompt: '测试' } } },
  ] as never[]
  const notes = await normalizeCardWrites(film, ops, { prefer: sessionPrefs.get(s1.id) })
  const P = (i: number) => (ops[i] as { node: { params: Record<string, unknown> } }).node.params
  ok(P(0).model === vid.id && P(0).resolution === res, `视频卡没写模型 → ${vid.id} · ${res}`)
  ok(P(1).model === (vids[1]?.id ?? vid.id), '写了模型的不碰')
  ok(P(2).model === img.id, `图片卡没写模型 → ${img.id}`)
  ok(notes.some((n) => n.text.includes('按他的偏好')), '回给她一句「按他的偏好」')
  const tool = AGENT_TOOLS.find((t) => t.name === 'video_cards')!
  ok(JSON.stringify(tool.parameters).includes('他的偏好'), 'video_cards 的 model 说明里写了偏好')

  // ⑪ 自主程度（10-14）：全局的 —— 存进偏好、所有对话立刻按它；没设过退回会话自己那档
  agentSessions.patch(s2.id, { autonomy: 'low' })
  userPrefs.set(owner.sub, { ...userPrefs.get(owner.sub), autonomy: '' })
  ok(autonomyOf({ user: owner, session: agentSessions.get(s2.id)! } as never) === 'low', '没设过全局 → 用会话自己那档')
  r = await call(ownerCookie, '/agent/prefs', 'PUT', { ...userPrefs.get(owner.sub), autonomy: 'high' })
  ok(r.status === 200 && ((await r.json()) as { autonomy?: string }).autonomy === 'high', '偏好存得进自主程度（PUT 回 high）')
  ok(((await (await call(ownerCookie, '/agent/prefs', 'GET')).json()) as { autonomy?: string }).autonomy === 'high', 'GET 读回来是 high')
  ok(autonomyOf({ user: owner, session: agentSessions.get(s2.id)! } as never) === 'high', '全局设了 → 老会话（会话上记的是 low）也按 high')
  ok(instructions({ user: owner, session: agentSessions.get(s1.id)! } as never).includes('当前自主程度是**高**'), '系统规矩里那一句跟着变成「高」')
  r = await call(ownerCookie, '/agent/prefs', 'PUT', { ...userPrefs.get(owner.sub), autonomy: 'max' })
  ok(r.status === 200 && ((await r.json()) as { autonomy?: string }).autonomy === '', '不认的档当没设，不报错')
  userPrefs.set(owner.sub, { ...userPrefs.get(owner.sub), autonomy: '' })
} finally {
  child.kill()
}
if (fail) { console.log(`\n✗ ${fail} 项没过`); process.exit(1) }
console.log('\n✓ 偏好：校验、开会话、快照、给莎莎那一行、建卡补模型、全局自主程度 全过')
