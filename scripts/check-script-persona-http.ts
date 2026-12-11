/**
 * 剧本创作 / 导演分镜的「选择剧本模型」= 后台助手那一批（2026-10-08 用户拍板），走 HTTP 验一遍。
 *
 * 那天定的三句：剧本和导演都和自由创作一样用莎莎那一批；付费规则也一样；以后后台改了模型也走统一规则。
 * 这份验的是接口那一层：下拉清单就是助手清单、建会话 / 切换都认助手 id、进门规矩（认证锁、付费要先充值）
 * 和自由创作同一道、切换时把窗口实测值清掉、老线路的会话退回默认那位。
 *
 * 只在快照上跑（会起一个预演服务、建用户、建会话）：
 *   node scripts/snap-db.ts /tmp/scp-stage
 *   POPX_OPEN_STORAGE_CLIENT_SECRET= DATA_DIR=/tmp/scp-stage node --env-file-if-exists=.env scripts/check-script-persona-http.ts
 * 存储密钥置空：.env 里那份不会覆盖已经存在（哪怕是空）的变量，快照里写的东西就不会归档上云。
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

/* 快照里可能有一条没跑完的 Agent 会话（snap-db.ts 会提示），预演一起就会接着往中转发真请求 —— 先标成空闲 */
db.prepare("UPDATE agent_sessions SET status = 'idle' WHERE status <> 'idle'").run()

const list = agentList()
assert.ok(list.length >= 2, '快照里的助手不到两位，这份检查没法验切换')
const free = list.find((a) => !modelBilling.get(a.model).chargeEnabled && !a.certified)
const paid = list.find((a) => modelBilling.get(a.model).chargeEnabled && !a.certified)
const locked = list.find((a) => a.certified)
assert.ok(free, '要有一位免费、不限认证的助手')
console.log('助手：', list.map((a) => `${a.name}(${a.id.slice(0, 8)}${modelBilling.get(a.model).chargeEnabled ? ' 收费' : ''}${a.certified ? ' 认证' : ''})`).join(' / '))

const owner = users.list().find((u) => u.role === 'owner')!
const ownerCookie = 'pop_sid=' + sessions.create(owner.sub)
/* 一个没充值、没认证的新号 —— 付费助手和认证助手它都该进不去 */
const newbie = users.upsert({ sub: 'script-persona-newbie', username: 'script-persona-newbie', name: '新号', picture: '' }, '')
const newbieCookie = 'pop_sid=' + sessions.create(newbie.sub)
const ownerFilm = films.list({ sub: owner.sub })[0]!
const newbieFilm = films.create({ title: '选择剧本模型检查', ownerSub: newbie.sub })

const portServer = createServer().listen(0, '127.0.0.1')
await once(portServer, 'listening')
const port = (portServer.address() as { port: number }).port
portServer.close()
const child = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
  env: { ...process.env, DATA_DIR: DATA, HOST: '127.0.0.1', PORT: String(port), POPX_OPEN_STORAGE_CLIENT_SECRET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let log = ''
child.stdout!.on('data', (d) => { log += d })
child.stderr!.on('data', (d) => { log += d })
const base = 'http://127.0.0.1:' + port
for (let i = 0; i < 120 && !log.includes('PopxTV →'); i++) await new Promise((r) => setTimeout(r, 500))
assert.ok(log.includes('PopxTV →'), '预演服务没起来：\n' + log.slice(-2000))

const call = (cookie: string, path: string, method = 'GET', body?: unknown) =>
  fetch(base + '/api' + path, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
const route = (id: string) => agentSessions.get(id)!
let fail = 0
const ok = (cond: unknown, msg: string) => { if (!cond) { fail++; console.log('✗', msg) } else console.log('✓', msg) }

try {
  // ① 下拉清单就是助手清单（顺序、id、名字、角标），型号和分组不进浏览器
  const specs = await (await call(ownerCookie, '/node-specs')).json() as { scriptModels: Record<string, unknown>[] }
  ok(JSON.stringify(specs.scriptModels.map((m) => [m.key, m.label, m.description])) === JSON.stringify(list.map((a) => [a.id, a.name, a.badge])),
    '下拉清单 = 后台助手清单（id / 名字 / 角标，同一顺序）')
  ok(!JSON.stringify(specs.scriptModels).includes(list[0]!.model), '型号不进浏览器')
  if (locked) {
    const nb = await (await call(newbieCookie, '/node-specs')).json() as { scriptModels: Record<string, unknown>[] }
    ok(nb.scriptModels.find((m) => m.key === locked.id)?.locked === true, `没认证的号看到「${locked.name}」是锁着的`)
  }

  // ② 所有者：剧本会话按助手 id 建，会话落的就是那位的线路；会话列表报回同一个 id
  const pick = paid ?? list[1]!
  let r = await call(ownerCookie, '/agent/sessions', 'POST', { filmId: ownerFilm.id, canvasId: canvases.defaultId(ownerFilm.id), screenplay: 'create', scriptModel: pick.id })
  const sp = await r.json() as { id: string }
  ok(r.status === 200 && route(sp.id).model === pick.model && route(sp.id).groupName === pick.groupName, `剧本会话选「${pick.name}」→ 线路是它的（${r.status}）`)
  const shown = (await (await call(ownerCookie, '/agent/sessions?filmId=' + ownerFilm.id)).json() as { id: string; screenplay?: { scriptModel: string } }[]).find((s) => s.id === sp.id)
  ok(shown?.screenplay?.scriptModel === pick.id, '会话列表里报回的就是这位的 id')

  // ③ 切换：换成免费那位，线路跟着换、窗口实测值清零
  agentSessions.patch(sp.id, { ctxWindow: 1050000, ctxTokens: 400000 })
  r = await call(ownerCookie, '/agent/sessions/' + sp.id, 'PATCH', { scriptModel: free.id })
  ok(r.status === 200 && route(sp.id).model === free.model && route(sp.id).ctxWindow === 0 && route(sp.id).ctxTokens === 0,
    `切到「${free.name}」：线路换了、窗口实测值清零（${r.status}）`)
  r = await call(ownerCookie, '/agent/sessions/' + sp.id, 'PATCH', { scriptModel: 'doubao' })
  ok(r.status === 400, `老 key「doubao」不认（${r.status}）`)

  // ④ 导演分镜同一颗
  r = await call(ownerCookie, '/agent/sessions', 'POST', { filmId: ownerFilm.id, canvasId: canvases.defaultId(ownerFilm.id), director: {}, scriptModel: pick.id })
  const dir = await r.json() as { id: string }
  ok(r.status === 200 && route(dir.id).model === pick.model, `导演会话选「${pick.name}」→ 线路是它的（${r.status}）`)
  const dShown = (await (await call(ownerCookie, '/agent/sessions?filmId=' + ownerFilm.id)).json() as { id: string; director?: { scriptModel: string } }[]).find((s) => s.id === dir.id)
  ok(dShown?.director?.scriptModel === pick.id, '导演会话报回的也是这位的 id')

  // ⑤ 老线路（09-30 那两条）上的会话：退回默认那位，不报错
  db.prepare("UPDATE agent_sessions SET model = 'deepseek-v4-flash', groupName = 'auto' WHERE id = ?").run(sp.id)
  const old = (await (await call(ownerCookie, '/agent/sessions?filmId=' + ownerFilm.id)).json() as { id: string; screenplay?: { scriptModel: string } }[]).find((s) => s.id === sp.id)
  ok(old?.screenplay?.scriptModel === list[0]!.id, `挂在 DeepSeek 老线路上的剧本会话 → 显示成默认那位「${list[0]!.name}」`)

  // ⑥ 没充值的新号：进门规矩和自由创作同一道
  const nbCanvas = canvases.defaultId(newbieFilm.id)
  r = await call(newbieCookie, '/agent/sessions', 'POST', { filmId: newbieFilm.id, canvasId: nbCanvas, screenplay: 'create', scriptModel: free.id })
  const nbs = await r.json() as { id: string }
  ok(r.status === 200, `新号用免费的「${free.name}」开剧本会话（${r.status}）`)
  if (paid) {
    r = await call(newbieCookie, '/agent/sessions', 'POST', { filmId: newbieFilm.id, canvasId: nbCanvas, screenplay: 'create', scriptModel: paid.id })
    ok(r.status === 402, `新号用付费的「${paid.name}」开剧本会话 → 402（${r.status}）`)
    r = await call(newbieCookie, '/agent/sessions/' + nbs.id, 'PATCH', { scriptModel: paid.id })
    ok(r.status === 402 && route(nbs.id).model === free.model, `新号先开免费的、再切付费的「${paid.name}」→ 402，线路没变（${r.status}）`)
  }
  if (locked) {
    r = await call(newbieCookie, '/agent/sessions', 'POST', { filmId: newbieFilm.id, canvasId: nbCanvas, director: {}, scriptModel: locked.id })
    ok(r.status === 402, `新号用认证专属的「${locked.name}」开导演会话 → 402（${r.status}）`)
  }
} finally {
  child.kill()
}
if (fail) { console.log(`\n✗ ${fail} 项没过`); process.exit(1) }
console.log('\n✓ 剧本 / 导演的「选择剧本模型」= 后台助手那一批，进门规矩和自由创作同一道')
