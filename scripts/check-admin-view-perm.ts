/**
 * 后台「看和改分开」（2026-10-13 用户拍板）：给了某一页权限的管理员，看到的和超管一模一样；
 * 「受保护」只把那个人的**项目**对别的管理员藏起来，数据不藏；改东西照旧按管理范围。
 * 真起一个服务（临时数据目录），用 HTTP 验 —— GET 放宽、写不放宽，这件事只有走一遍路由才看得出来。
 *
 *   node --env-file-if-exists=.env scripts/check-admin-view-perm.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'

const dir = mkdtempSync('/tmp/popx-viewperm-'); process.env.DATA_DIR = dir
const { users, films, sessions, admins, protectedUsers, orders, db } = await import('../src/db/index.ts')
const { canViewProjectsOf, canSeeUser, viewProjectScope } = await import('../src/domain/perm.ts')

for (const sub of ['v-owner', 'v-adm', 'v-in', 'v-out', 'v-prot', 'v-mod']) users.upsert({ sub, username: sub, name: sub, picture: '' }, 'v-owner')
admins.set('v-adm', { pages: ['people', 'finance'], scope: 'users', scopeIds: ['v-in', 'v-prot'] })
admins.set('v-mod', { pages: ['models'], scope: 'users', scopeIds: ['v-in'] })
protectedUsers.set('v-prot', true, 'v-owner')
const film = (sub: string) => films.create({ title: sub + ' 的片', ownerSub: sub })
const fIn = film('v-in'), fOut = film('v-out'), fProt = film('v-prot'), fOwner = film('v-owner')
const fOrphan = films.create({ title: '发令牌之前的老片' }) // ownerSub NULL，归超管
orders.create({ orderId: 'v-o1', outTradeNo: 'v-o1', sub: 'v-out', amountYuan: 50, points: 400, status: 'pending', qrUrl: '' })
db.prepare('UPDATE orders SET credited=1,creditedAt=? WHERE orderId=?').run(Date.now(), 'v-o1')

// 判据本身
const adm = users.get('v-adm')!, mod = users.get('v-mod')!
assert.ok(canViewProjectsOf(adm, 'v-out'), '管理范围外的人的项目也看得到')
assert.ok(!canViewProjectsOf(adm, 'v-prot'), '受保护账号的项目对管理员隐藏（哪怕在他的管理范围里）')
assert.equal(users.get('v-owner')!.role, 'owner')
assert.ok(!canViewProjectsOf(adm, 'v-owner'), '超管的项目默认对管理员隐藏（10-14 拍板，不是默认开放）')
assert.ok(!canSeeUser(adm, 'v-out'), '改东西照旧按管理范围')
assert.ok(!canViewProjectsOf(mod, 'v-out') && canViewProjectsOf(mod, 'v-in'), '没有成员 / 回收站页的管理员看项目退回原来的范围')
assert.ok(!(viewProjectScope(adm).subs ?? []).includes('v-prot'))
assert.ok(!(viewProjectScope(adm).subs ?? []).includes('v-owner') && !viewProjectScope(adm).orphans, '列项目的范围里没有超管，也不带无主老片')

const sid = { owner: sessions.create('v-owner'), adm: sessions.create('v-adm'), mod: sessions.create('v-mod') }
const port = String(37000 + Math.floor(Math.random() * 9000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
const req = (who: keyof typeof sid, path: string, init: RequestInit = {}) =>
  fetch(base + path, { ...init, headers: { cookie: 'pop_sid=' + sid[who], 'content-type': 'application/json', ...(init.headers ?? {}) } })
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }

  // 数据：成员名单、某人账单、财务 —— 和超管一样
  const roster = await (await req('adm', '/api/members')).json() as { sub: string }[]
  assert.deepEqual(roster.map((u) => u.sub).sort(), ['v-adm', 'v-in', 'v-mod', 'v-out', 'v-owner', 'v-prot'], '成员名单和超管一样（含受保护、含超管）')
  assert.equal((await req('adm', '/api/members/v-out/billing')).status, 200, '管理范围外的人的账单也看得到')
  const finA = await (await req('adm', '/api/admin/finance?tab=orders')).json() as { overview: Record<string, unknown> }
  const finO = await (await req('owner', '/api/admin/finance?tab=orders')).json() as { overview: Record<string, unknown> }
  assert.deepEqual(finA.overview, finO.overview, '财务顶上那排和超管一模一样（含成本 / 毛利）')
  assert.ok(finA.overview.profit, '管理员也看得到利润')
  assert.equal((await req('adm', '/api/admin/finance/settings', { method: 'PUT', body: JSON.stringify({ feePercent: 1, refundYuan: 0 }) })).status, 403, '可填项只有超管能改')

  // 项目：受保护账号和超管的藏起来，其余和超管一样
  const list = await (await req('adm', '/api/admin/films')).json() as { items: { id: string }[] }
  assert.deepEqual(list.items.map((r) => r.id).sort(), [fIn.id, fOut.id].sort(), '工程页：受保护账号、超管、无主老片都不在，管理范围外的在')
  assert.equal((await req('adm', '/api/films/' + fOwner.id)).status, 404, '超管的片管理员打不开')
  assert.equal((await req('adm', '/api/films/' + fOrphan.id)).status, 404, '无主老片跟着超管藏')
  assert.equal((await req('owner', '/api/films/' + fOwner.id)).status, 200, '超管自己照样打得开')
  const listO = await (await req('owner', '/api/admin/films')).json() as { items: { id: string }[] }
  assert.ok([fOwner.id, fProt.id, fOrphan.id].every((id) => listO.items.some((r) => r.id === id)), '超管的工程页照旧全看')
  // 超管在权限页自己那一行放开（10-15）：管理员看得见超管的片和无主老片；再藏回去又看不见。只有超管能改
  const ownerOpen = (who: keyof typeof sid, open: boolean) => req(who, '/api/admin/owner-projects', { method: 'POST', body: JSON.stringify({ open }) })
  assert.equal(((await (await req('owner', '/api/admin/perms')).json()) as { ownerOpen: boolean }).ownerOpen, false, '默认藏')
  assert.equal((await ownerOpen('adm', true)).status, 403, '管理员改不了')
  assert.equal((await ownerOpen('owner', true)).status, 200)
  assert.equal((await req('adm', '/api/films/' + fOwner.id)).status, 200, '放开后管理员打得开超管的片')
  const listOpen = await (await req('adm', '/api/admin/films')).json() as { items: { id: string }[] }
  assert.ok([fOwner.id, fOrphan.id].every((id) => listOpen.items.some((r) => r.id === id)) && !listOpen.items.some((r) => r.id === fProt.id), '放开后工程页有超管的片和无主老片，受保护的照旧不在')
  assert.equal((await ownerOpen('owner', false)).status, 200)
  assert.equal((await req('adm', '/api/films/' + fOwner.id)).status, 404, '藏回去又打不开')
  assert.equal((await req('adm', '/api/admin/films/' + fProt.id)).status, 404)
  assert.equal((await req('adm', '/api/admin/films/' + fOut.id)).status, 200)
  assert.equal((await req('adm', '/api/films/' + fOut.id)).status, 200, '只读打开管理范围外的片')
  assert.equal((await req('adm', '/api/films/' + fProt.id)).status, 404, '受保护账号的片打不开')
  assert.equal((await req('owner', '/api/films/' + fProt.id)).status, 200, '超管照样打得开')

  // 改：照旧按管理范围
  assert.equal((await req('adm', '/api/films/' + fOut.id, { method: 'PATCH', body: JSON.stringify({ logline: '改' }) })).status, 404, '看得到不等于改得了')
  assert.equal((await req('adm', '/api/films/' + fIn.id, { method: 'PATCH', body: JSON.stringify({ logline: '改' }) })).status, 200, '管理范围里的照样改得了')
  assert.equal((await req('adm', '/api/members/v-out/remark', { method: 'PUT', body: JSON.stringify({ remark: 'x' }) })).status, 403, '备注名是写，照旧按管理范围')

  // 复制工程（10-14「和超管一致」）：有成员页的管理员，看得到的片能复制给任何账号；看不到的（超管、受保护）复制不了
  const copy = (who: keyof typeof sid, id: string, to?: string) => req(who, '/api/films/' + id + '/copy', { method: 'POST', body: JSON.stringify(to ? { to } : {}) })
  const c1 = await copy('adm', fOut.id, 'v-in'); assert.equal(c1.status, 201, '管理范围外的片复制给别人')
  assert.equal(((await c1.json()) as { film: { ownerSub: string } }).film.ownerSub, 'v-in')
  assert.equal((await copy('adm', fOut.id)).status, 201, '复制给自己')
  assert.equal((await copy('adm', fIn.id, 'v-owner')).status, 201, '收件人不限，超管也能收')
  assert.equal((await copy('adm', fOwner.id, 'v-in')).status, 404, '超管的片看不到，复制不了')
  assert.equal((await copy('adm', fProt.id, 'v-in')).status, 404, '受保护账号的片复制不了')
  assert.equal((await copy('mod', fIn.id, 'v-out')).status, 403, '没有成员页的管理员不能复制给别人')
  assert.equal((await copy('owner', fProt.id, 'v-out')).status, 201, '超管照旧')

  // 没给页就进不来
  assert.equal((await req('mod', '/api/admin/films')).status, 403)
  assert.equal((await req('mod', '/api/admin/finance')).status, 403)
  console.log('✓ 后台看和改分开：成员 / 账单 / 财务和超管一样（含受保护）、工程页藏受保护账号和超管的片、只读打开范围外的片、写照旧按范围、复制工程和超管一致（看不到的复制不了）、可填项只给超管')
} finally {
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
