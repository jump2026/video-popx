/**
 * 发布到 TV Show（2026-10-13 用户拍板的新流程）：挑视频 / 封面 / 标题 / 模板开关，管理员代发，调整后通过，
 * 「已上架的不改，要么撤掉要么上新」。临时数据目录 + 真起服务走 HTTP，不碰真库、不花钱（视频是假文件，HLS 转不出来没关系）。
 *
 *   node --env-file-if-exists=.env scripts/check-share-publish.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

const dir = mkdtempSync('/tmp/popx-sharepub-'); process.env.DATA_DIR = dir
const { users, films, nodes, artifacts, sessions, admins, shares } = await import('../src/db/index.ts')

for (const sub of ['p-owner', 'p-adm', 'p-rev', 'p-a', 'p-b']) users.upsert({ sub, username: sub, name: sub, picture: '' }, 'p-owner')
admins.set('p-adm', { pages: ['people'], scope: 'users', scopeIds: [] })
admins.set('p-rev', { pages: ['review'], scope: 'users', scopeIds: [] })
const film = films.create({ title: '甲的片', ownerSub: 'p-a', logline: '一句梗概' })
const file = (rel: string) => { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), 'x'); return rel }
const cutRel = file(`films/${film.id}/out/cut-1.mp4`)
const cut = nodes.create(film.id, { type: 'video-clip', name: '第一集成片', x: 100, y: 0, data: { output: cutRel } })
const vid = nodes.create(film.id, { type: 'video', name: '镜头 3', x: 300, y: 0 })
const va = artifacts.create({ filmId: film.id, nodeId: vid.id, kind: 'video', model: 'm', prompt: 'p', params: {}, tier: 'draft' })
artifacts.patch(va.id, { status: 'completed', path: file(`films/${film.id}/v3.mp4`) })
const img = nodes.create(film.id, { type: 'image', name: '定妆', x: 0, y: 0 })
const ia = artifacts.create({ filmId: film.id, nodeId: img.id, kind: 'image', model: 'm', prompt: 'p', params: {} })
artifacts.patch(ia.id, { status: 'completed', path: file(`films/${film.id}/img.png`) })
const upA = file('uploads/p-a/cover.jpg'), upAdm = file('uploads/p-adm/cover.jpg'), upRev = file('uploads/p-rev/cover.jpg')

const sid = Object.fromEntries(['p-owner', 'p-adm', 'p-rev', 'p-a', 'p-b'].map((s) => [s, sessions.create(s)])) as Record<string, string>
const port = String(39000 + Math.floor(Math.random() * 9000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
const req = (who: string, path: string, init: RequestInit = {}) =>
  fetch(base + path, { ...init, headers: { cookie: 'pop_sid=' + sid[who], 'content-type': 'application/json' } })
const pub = (who: string, body: Record<string, unknown>) => req(who, `/api/films/${film.id}/shares`, { method: 'POST', body: JSON.stringify({ title: '甲的作品', ...body }) })
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }

  // 候选：成片、视频卡、图
  const opt = await (await req('p-a', `/api/films/${film.id}/share-options`)).json() as any
  assert.deepEqual([opt.cuts.length, opt.videos.length, opt.images.length], [1, 1, 1], '候选：成片 / 视频卡 / 图各一')
  assert.deepEqual([opt.onBehalf, opt.direct, opt.maxVideos], [false, false, 9], '成员自己发：不是代发、要审核、最多 9 条')
  assert.equal(opt.cuts[0].title, '第一集成片')
  assert.equal((await req('p-b', `/api/films/${film.id}/share-options`)).status, 404, '别的成员打不开')

  // 校验
  assert.equal((await pub('p-a', { videos: [], cover: upA })).status, 400, '至少一条')
  assert.equal((await pub('p-a', { videos: Array.from({ length: 10 }, (_, i) => 'x' + i), cover: upA })).status, 400, '最多 9 条')
  assert.equal((await pub('p-a', { videos: [cutRel, cutRel], cover: upA })).status, 400, '同一条选两次')
  assert.equal((await pub('p-a', { videos: ['films/other/x.mp4'], cover: upA })).status, 400, '不是这部片的视频')
  assert.equal((await pub('p-a', { videos: [cutRel], cover: upAdm })).status, 400, '封面不能拿别人上传的图')
  assert.equal((await pub('p-a', { videos: [cutRel], cover: upA, title: '' })).status, 400, '标题必填')
  // 10-15 发布弹窗：本地上传的视频（只认自己 uploads/ 下、盘上真有的）、社媒链接要是网址、活动要在清单里
  const upVidA = file('uploads/p-a/mine.mp4'), upVidB = file('uploads/p-b/theirs.mp4')
  assert.equal((await pub('p-a', { videos: [upVidB], cover: upA })).status, 400, '别人上传的视频拿不来发')
  assert.equal((await pub('p-a', { videos: ['uploads/p-a/nope.mp4'], cover: upA })).status, 400, '盘上没有的上传视频不认')
  assert.equal((await pub('p-a', { videos: [cutRel], cover: upA, social: 'javascript:alert(1)' })).status, 400, '社媒链接只认 http(s)')
  assert.equal((await pub('p-a', { videos: [cutRel], cover: upA, activity: 'no-such' })).status, 400, '没有这个活动')
  assert.deepEqual(opt.activities, [], '还没办活动：清单是空的')
  const r0 = await pub('p-a', { videos: [upVidA], cover: upA, social: 'https://example.com/p/1' })
  assert.equal(r0.status, 201, '自己刚上传的视频能发')
  const s0 = (await r0.json() as any).share
  assert.ok(s0.videos[0].path.startsWith('shares/' + s0.id + '/') && s0.videos[0].title === 'mine', '上传的视频也拷进 shares/<id>/，标题取文件名')
  const q0 = (await (await req('p-a', '/api/shares')).json() as any[]).find((x) => x.id === s0.id)
  assert.equal(q0.social, 'https://example.com/p/1', '社媒链接存下、墙上作者自己那块带着')
  assert.equal((await req('p-a', `/api/shares/${s0.id}`, { method: 'DELETE' })).status, 200)

  // 成员自己发：待审；两条视频按顺序；模板开时成片跟着进快照
  const r1 = await pub('p-a', { videos: [opt.videos[0].path, cutRel], cover: upA, template: true })
  assert.equal(r1.status, 201)
  const s1 = (await r1.json() as any).share
  assert.equal(s1.status, 'pending', '成员自己发进审核')
  assert.deepEqual(s1.videos.map((v: any) => v.title), ['镜头 3', '第一集成片'], '按所选顺序')
  assert.ok(s1.videos.every((v: any) => v.path.startsWith('shares/' + s1.id + '/')) && s1.cover.startsWith('shares/' + s1.id + '/'), '视频和封面拷进 shares/<id>/')
  const snap = shares.snapshotOf(s1.id)!
  assert.ok(snap.nodes.find((n) => n.id === cut.id)!.data!.output, '选中的成片带进快照（复制过去成片卡不再是空的）')

  // 管理员调整后通过（只有审核页的管理员、作者不在他管理范围里也行）：替掉待审那条，直接上架，记谁审的、调整了什么，不算代发
  const opt2 = await (await req('p-rev', `/api/films/${film.id}/share-options`)).json() as any
  assert.equal(opt2.onBehalf, true)
  const r2 = await pub('p-rev', { videos: [cutRel], cover: upRev, template: true, replaces: s1.id, adjusted: ['封面', '视频', '乱写的'] })
  assert.equal(r2.status, 201)
  const s2 = (await r2.json() as any).share
  assert.deepEqual([s2.status, s2.reviewedBy, s2.publishedBy, s2.reviewNote], ['approved', 'p-rev', null, '管理员调整了：封面、视频'], '调整后通过')
  assert.equal(shares.get(s1.id), null, '原来那条待审的被替掉')
  // 已上架的不能替换
  assert.equal((await pub('p-a', { videos: [cutRel], cover: upA, replaces: s2.id })).status, 409, '已上架的不改：要么撤掉要么上新')

  // 管理员代发：直接上架，记代发人；关掉模板 → 不拍快照，别人复制被拒
  const r3 = await pub('p-adm', { videos: [cutRel], cover: upAdm, template: false })
  const s3 = (await r3.json() as any).share
  assert.deepEqual([r3.status, s3.status, s3.publishedBy, s3.template, s3.nodeCount], [201, 'approved', 'p-adm', false, 0], '代发直接上架；模板关不拍快照')
  assert.equal((await req('p-b', `/api/shares/${s3.id}/copy`, { method: 'POST' })).status, 403, '作者没开放模板就不能复制')
  assert.equal((await req('p-b', `/api/shares/${s2.id}/copy`, { method: 'POST' })).status, 201, '开放了的照常复制')

  // 墙：作者看得见「管理员代发」；一部片可以有好几条作品
  const wall = await (await req('p-a', '/api/shares')).json() as any[]
  const mine3 = wall.find((x) => x.id === s3.id)
  assert.deepEqual([mine3.mine, mine3.publisher, mine3.template, mine3.videos.length], [true, 'p-adm', false, 1], '作者看得到谁代发的')
  assert.equal(wall.filter((x) => x.filmId === film.id).length, 2, '一部片两条作品')
  // 所有者名下的片 / 所有者发的直接上架
  const ownerFilm = films.create({ title: '老板的片', ownerSub: 'p-owner' })
  const oc = file(`films/${ownerFilm.id}/out/c.mp4`)
  nodes.create(ownerFilm.id, { type: 'video-clip', name: '成片', x: 0, y: 0, data: { output: oc } })
  const r4 = await req('p-owner', `/api/films/${ownerFilm.id}/shares`, { method: 'POST', body: JSON.stringify({ title: '老板', videos: [oc], cover: file('uploads/p-owner/c.jpg') }) })
  assert.equal(((await r4.json()) as any).share.status, 'approved')
  console.log('✓ 发布到 TV Show：候选、校验（条数 / 重复 / 外来路径 / 封面 / 标题）、成员待审、顺序、成片进快照、调整后通过替掉待审、已上架不可替换、管理员代发直接上架、模板关不拍快照且不让复制、一部片多条作品')
} finally {
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
