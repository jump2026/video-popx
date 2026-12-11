/**
 * PopxTV 昵称（2026-10-13）：用户自己改显示名，TV Show、后台、画布一律昵称优先；后台同时看得到原账号名 / 昵称 / 备注。
 * 临时数据目录 + 真起服务走 HTTP，不碰真库、不花钱。
 *
 *   node --env-file-if-exists=.env scripts/check-nickname.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'

const dir = mkdtempSync('/tmp/popx-nick-'); process.env.DATA_DIR = dir
const { users, films, sessions, userRemarks, orders, db } = await import('../src/db/index.ts')
const { financeReport } = await import('../src/domain/finance.ts')

users.upsert({ sub: 'n-owner', username: 'n-owner', name: '老板', picture: '' }, 'n-owner')
users.upsert({ sub: 'n-a', username: 'acct_a', name: 'PopX 甲', picture: '' }, 'n-owner')
// 数据层：显示名换算、重新登录不丢昵称
users.setNickname('n-a', '小甲')
let a = users.get('n-a')!
assert.deepEqual([a.name, a.accountName, a.nickname], ['小甲', 'PopX 甲', '小甲'], 'name 是昵称优先，原名在 accountName')
users.upsert({ sub: 'n-a', username: 'acct_a', name: 'PopX 甲（改过名）', picture: '' }, 'n-owner')
a = users.get('n-a')!
assert.deepEqual([a.name, a.accountName], ['小甲', 'PopX 甲（改过名）'], '重新登录只刷新账号名，昵称留着')
assert.equal(users.list().find((u) => u.sub === 'n-a')!.name, '小甲')
// 直接 JOIN users 拼名字的 SQL（财务）也昵称优先，按昵称也搜得到
orders.create({ orderId: 'n-o', outTradeNo: 'n-o', sub: 'n-a', amountYuan: 10, points: 80, status: 'pending', qrUrl: '' })
db.prepare('UPDATE orders SET credited=1,creditedAt=? WHERE orderId=?').run(Date.now(), 'n-o')
assert.equal(financeReport(new URLSearchParams({ tab: 'orders' })).rows[0]!.name, '小甲', '财务明细的用户名是昵称')
assert.equal(financeReport(new URLSearchParams({ tab: 'orders', user: '小甲' })).total, 1, '财务按昵称搜得到')
assert.equal(financeReport(new URLSearchParams({ tab: 'orders', user: 'PopX 甲' })).total, 1, '按原账号名也搜得到')

films.create({ title: '甲的片', ownerSub: 'n-a' })
userRemarks.set('n-a', '重点客户', 'n-owner')
const sid = { owner: sessions.create('n-owner'), a: sessions.create('n-a') }
const port = String(38000 + Math.floor(Math.random() * 9000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
const req = (who: keyof typeof sid, path: string, init: RequestInit = {}) =>
  fetch(base + path, { ...init, headers: { cookie: 'pop_sid=' + sid[who], 'content-type': 'application/json' } })
const nick = (who: keyof typeof sid, nickname: unknown) => req(who, '/api/me/nickname', { method: 'PUT', body: JSON.stringify({ nickname }) })
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }

  const me = await (await req('a', '/api/me')).json() as Record<string, string>
  assert.deepEqual([me.name, me.nickname, me.accountName], ['小甲', '小甲', 'PopX 甲（改过名）'], '/api/me 带三个名字')

  // 校验
  assert.equal((await nick('a', '一二三四五六七八九十一二三四五六七八九十多')).status, 400, '超过 20 个字')
  assert.equal((await nick('a', 'PopxTV 官方')).status, 400, '普通成员不能带官方 / PopxTV')
  assert.equal((await nick('a', 'popx tv小助手')).status, 400)
  assert.equal((await nick('a', 42)).status, 400, '不是字符串')
  const ok = await (await nick('a', '  阿甲​\n 工作室  ')).json() as Record<string, string>
  assert.equal(ok.nickname, '阿甲 工作室', '零宽字符抹掉、成串空白压成一个、首尾空白去掉')
  assert.equal((await nick('owner', 'PopxTV 官方')).status, 200, '所有者不受保留字限制')

  // 后台：成员名单三个名字 + 备注；工程页所有者是昵称、title 有账号名
  const roster = await (await req('owner', '/api/members')).json() as Record<string, string>[]
  const row = roster.find((u) => u.sub === 'n-a')!
  assert.deepEqual([row.name, row.nickname, row.accountName, row.remark], ['阿甲 工作室', '阿甲 工作室', 'PopX 甲（改过名）', '重点客户'], '成员名单：显示名 / 昵称 / 原账号名 / 备注')
  const list = await (await req('owner', '/api/admin/films')).json() as { items: { owner: { name: string; account: string } }[] }
  assert.deepEqual([list.items[0]!.owner.name, list.items[0]!.owner.account], ['阿甲 工作室', 'PopX 甲（改过名）'], '工程页所有者是昵称，带原账号名')

  // 清掉：退回账号名
  const cleared = await (await nick('a', '')).json() as Record<string, string>
  assert.deepEqual([cleared.name, cleared.nickname], ['PopX 甲（改过名）', ''], '留空退回账号名')
  console.log('✓ 昵称：显示名昵称优先、重新登录不丢、财务 SQL 与搜索、/api/me 与成员名单三个名字、长度 / 保留字 / 零宽字符校验、所有者豁免、清空退回账号名')
} finally {
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
