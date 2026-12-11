/**
 * TV Show 详情页 10-15 改版那两件：
 * 「查看制作过程」（快照摊成只读预览工程、谁都写不进、在里面「复制项目」走模板复制）和「精选推荐」（后台设 / 取消 / 挪）。
 * 临时数据目录 + 真起服务走 HTTP，不碰真库、不花钱。
 *
 *   node --env-file-if-exists=.env scripts/check-tvshow-preview.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

const dir = mkdtempSync('/tmp/popx-tvpreview-'); process.env.DATA_DIR = dir
const { users, films, nodes, artifacts, sessions, admins } = await import('../src/db/index.ts')

for (const sub of ['t-owner', 't-rev', 't-a', 't-b']) users.upsert({ sub, username: sub, name: sub, picture: '' }, 't-owner')
admins.set('t-rev', { pages: ['review'], scope: 'users', scopeIds: [] })
const file = (rel: string) => { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), 'x'); return rel }
const film = films.create({ title: '甲的片', ownerSub: 't-a', logline: '一句梗概' })
const vid = nodes.create(film.id, { type: 'video', name: '镜头 1', x: 300, y: 0 })
const va = artifacts.create({ filmId: film.id, nodeId: vid.id, kind: 'video', model: 'm', prompt: 'p', params: {}, tier: 'draft' })
artifacts.patch(va.id, { status: 'completed', path: file(`films/${film.id}/v1.mp4`) })
const img = nodes.create(film.id, { type: 'image', name: '定妆', x: 0, y: 0 })
const ia = artifacts.create({ filmId: film.id, nodeId: img.id, kind: 'image', model: 'm', prompt: 'p', params: {} })
const imgRel = file(`films/${film.id}/img.png`)
artifacts.patch(ia.id, { status: 'completed', path: imgRel })
const upA = file('uploads/t-a/cover.jpg'), upOwner = file('uploads/t-owner/cover.jpg')

const sid = Object.fromEntries(['t-owner', 't-rev', 't-a', 't-b'].map((s) => [s, sessions.create(s)])) as Record<string, string>
const port = String(39000 + Math.floor(Math.random() * 9000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
const req = (who: string, path: string, init: RequestInit = {}) =>
  fetch(base + path, { ...init, headers: { cookie: 'pop_sid=' + sid[who], 'content-type': 'application/json' } })
const post = (who: string, path: string, body: unknown = {}) => req(who, path, { method: 'POST', body: JSON.stringify(body) })
const vidPath = `films/${film.id}/v1.mp4`
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }

  // 三条作品：所有者代发的开放模板（直接上架）、关了模板的、作者自己发的（待审）
  const pub = async (who: string, body: Record<string, unknown>) => (await (await post(who, `/api/films/${film.id}/shares`, { videos: [vidPath], ...body })).json() as any).share
  const open = await pub('t-owner', { title: '甲的作品', cover: upOwner, template: true })
  const closed = await pub('t-owner', { title: '不开放的', cover: upOwner, template: false })
  const pending = await pub('t-a', { title: '待审的', cover: upA, template: true })
  assert.deepEqual([open.status, closed.status, pending.status], ['approved', 'approved', 'pending'])

  // ── 查看制作过程
  const p1 = await post('t-b', `/api/shares/${open.id}/preview`)
  assert.equal(p1.status, 200, '登录的人都能开预览')
  const pv = (await p1.json() as any).filmId as string
  assert.equal((await (await post('t-owner', `/api/shares/${open.id}/preview`)).json() as any).filmId, pv, '再开一次是同一部，不重摊')
  assert.equal((await post('t-b', `/api/shares/${closed.id}/preview`)).status, 403, '关了模板没有画布可看')
  assert.equal((await post('t-b', `/api/shares/${pending.id}/preview`)).status, 403, '没过审的别人看不了')
  assert.equal((await post('t-a', `/api/shares/${pending.id}/preview`)).status, 200, '作者自己能看待审的')

  const d = await (await req('t-b', `/api/films/${pv}`)).json() as any
  assert.equal(d.shareView, true, '只读打开（分享链接那一套）')
  assert.equal(d.film.title, '甲的作品', '预览用作品标题，不加副本')
  assert.equal(d.owner?.name, 't-a', '只读牌写作品作者，不写系统号')
  assert.equal(d.graph.nodes.length, 2)
  assert.equal((await (await req('t-owner', `/api/films/${pv}`)).json() as any).shareView, true, '所有者打开也是只读、没有解锁')
  const pvImg = Object.keys(d.madeBy).find((p) => p.endsWith('.png'))!
  assert.ok(pvImg.startsWith('shares/' + open.id + '/'), '预览里的图指 shares/，不重拷')
  assert.equal((await req('t-b', '/media/' + pvImg)).status, 200, '看的人能看图')

  for (const who of ['t-b', 't-owner']) {
    assert.equal((await post(who, `/api/films/${pv}/graph`, { ops: [] })).status, 404, who + ' 写不进预览工程')
    assert.equal((await req(who, `/api/films/${pv}`, { method: 'PATCH', body: JSON.stringify({ title: '改掉' }) })).status, 404, who + ' 改不了片名')
  }
  const listB = await (await req('t-b', '/api/films')).json() as any
  assert.ok(!(Array.isArray(listB) ? listB : listB.films ?? []).some((f: any) => f.id === pv), '预览工程不进看的人的项目列表')

  // 在预览里「复制项目」= 用这个模板：落到自己名下、名字「原名- 副本」、计数 +1
  const c = await post('t-b', `/api/films/${pv}/copy`)
  assert.equal(c.status, 201)
  const cj = await c.json() as any
  assert.equal(cj.film.title, '甲的作品- 副本', '副本名：连字符前没有空格')
  assert.equal(cj.film.ownerSub, 't-b')
  assert.equal(cj.copies, 1)
  const cd = await (await req('t-b', `/api/films/${cj.film.id}`)).json() as any
  assert.ok(!cd.shareView && cd.graph.nodes.length === 2, '副本是自己的、能改')
  assert.equal((await (await post('t-b', `/api/shares/${open.id}/copy`)).json() as any).copies, 2, '详情页那条复制也计数')

  // ── 精选推荐
  assert.equal((await post('t-b', `/api/shares/${open.id}/feature`, { on: true })).status, 403, '普通成员设不了精选')
  assert.equal((await post('t-rev', `/api/shares/${pending.id}/feature`, { on: true })).status, 409, '待审的设不了精选')
  assert.equal((await (await post('t-rev', `/api/shares/${open.id}/feature`, { on: true })).json() as any).featured, 0)
  assert.equal((await (await post('t-rev', `/api/shares/${closed.id}/feature`, { on: true })).json() as any).featured, 1, '后设的排后面')
  assert.equal((await (await post('t-rev', `/api/shares/${closed.id}/feature`, { move: -1 })).json() as any).featured, 0, '往前挪一位')
  const wall = await (await req('t-b', '/api/shares')).json() as any[]
  const rank = (id: string) => wall.find((s) => s.id === id)?.featured
  assert.deepEqual([rank(closed.id), rank(open.id)], [0, 1], '墙上每条带名次')
  await post('t-rev', `/api/shares/${closed.id}/feature`, { on: false })
  assert.equal((await (await req('t-b', '/api/shares')).json() as any[]).find((s) => s.id === closed.id).featured, null, '取消精选')

  // 审核台：所有者自己发的已上架作品也列出来（要能设精选）；自己的待审照旧不进
  const q = await (await req('t-owner', '/api/shares?queue=1')).json() as any[]
  assert.ok(q.some((s) => s.id === open.id), '自己发的已上架作品在审核台')
  assert.ok(q.some((s) => s.id === pending.id), '别人待审的在审核台')

  // ── 同一次发布只出一条（10-15：生产上一次发布出了 4 条）
  const before = (await (await req('t-a', `/api/films/${film.id}/share`)).json() as any).shares.length
  // 直接 fetch：req() 会用它自己的 headers 盖掉传进来的，幂等键就发不出去了
  const keyed = (key: string) => fetch(base + `/api/films/${film.id}/shares`, { method: 'POST', headers: { cookie: 'pop_sid=' + sid['t-a'], 'content-type': 'application/json', 'idempotency-key': key },
    body: JSON.stringify({ videos: [vidPath], cover: upA, title: '连点的', template: true }) })
  const [k1, k2] = await Promise.all([keyed('same-key-1'), keyed('same-key-1')])
  const [j1, j2] = [await k1.json() as any, await k2.json() as any]
  assert.equal(j1.share.id, j2.share.id, '同一个键同时两发：同一条')
  const k3 = await (await keyed('same-key-1')).json() as any
  assert.ok(k3.share.id === j1.share.id && k3.replayed, '发完再带同一个键：回原来那条')
  const k4 = await (await keyed('other-key-2')).json() as any
  assert.notEqual(k4.share.id, j1.share.id, '换一个键是有意再发一条')
  const after = (await (await req('t-a', `/api/films/${film.id}/share`)).json() as any).shares.length
  assert.equal(after - before, 2, '三发同键 + 一发别的键 = 两条')

  // ── 审核台删驳回的（10-15）：被驳回的审核员能删；待审的删不了（该审）
  assert.equal((await post('t-rev', `/api/shares/${k4.share.id}/review`, { action: 'reject', note: '测' })).status, 200)
  assert.equal((await req('t-rev', `/api/shares/${j1.share.id}`, { method: 'DELETE' })).status, 403, '待审的审核员删不了')
  assert.equal((await req('t-b', `/api/shares/${k4.share.id}`, { method: 'DELETE' })).status, 403, '普通成员删不了别人驳回的')
  assert.equal((await req('t-rev', `/api/shares/${k4.share.id}`, { method: 'DELETE' })).status, 200, '审核员删掉被驳回的')
  assert.equal((await req('t-a', '/api/shares')).ok && (await (await req('t-a', '/api/shares')).json() as any[]).some((s) => s.id === k4.share.id), false, '作者那边也没了')

  const html = await (await req('t-b', '/detail/' + open.id)).text()
  assert.ok(html.includes('精选推荐') && html.includes('查看制作过程'), '详情页新版')
  console.log('✓ TV Show 查看制作过程（预览工程只读、所有者也写不进、复制走模板、副本名「原名- 副本」）+ 精选推荐（权限、排序、挪位、取消）+ 审核台列出自己已上架的 + 同一次发布只出一条（同时两发 / 重发 / 换键）+ 审核员删驳回的')
} finally {
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
