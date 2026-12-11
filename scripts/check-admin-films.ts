/**
 * 后台「工程」页的服务端（domain/admin-films.ts）和「最后活动」的写入点（db/index.ts touchFilmActivity）。
 * 临时数据目录，不碰真库、不联网、不花钱。
 *
 *   node --env-file-if-exists=.env scripts/check-admin-films.ts
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-admin-films-`)
const { users, films, nodes, artifacts, agentSessions, agentMessages, groups, db } = await import('../src/db/index.ts')
const { adminFilmList, adminFilmDetail } = await import('../src/domain/admin-films.ts')

const a = users.upsert({ sub: 'a', username: 'a', name: '甲', picture: '' }, '')
const b = users.upsert({ sub: 'b', username: 'b', name: '乙', picture: '' }, '')
const fa = films.create({ title: '甲的片', ownerSub: a.sub })
const fb = films.create({ title: '乙的片', ownerSub: b.sub })
const old = films.create({ title: '老片', ownerSub: a.sub })
const act = (id: string) => db.prepare('SELECT lastActivityAt AS at, lastActivityKind AS k, updatedAt FROM films WHERE id = ?').get(id) as { at: number; k: string; updatedAt: number }

// 写入点
assert.equal(act(fa.id).k, 'created', '新建就记一笔')
const n = nodes.create(fa.id, { type: 'image', name: '图' })
assert.equal(act(fa.id).k, 'canvas', '建卡算改画布')
const before = act(fa.id)
films.setCover(fa.id, 'x.png')
assert.equal(act(fa.id).updatedAt, before.updatedAt, '补封面不刷 updatedAt')
db.prepare('UPDATE films SET lastActivityKind = ? WHERE id = ?').run('agent', fa.id)
nodes.update(n.id, { data: { ...n.data, run: { status: 'running', at: Date.now() } } })
assert.equal(act(fa.id).k, 'agent', '生成过程改 data.run 不算改画布')
const s = agentSessions.create(a.sub, fa.id, '对话', '', '')
agentMessages.add(s.id, 'user', '你好')
assert.equal(act(fa.id).k, 'agent', '助手消息记成助手对话')
const art = artifacts.create({ filmId: fa.id, nodeId: n.id, kind: 'video', model: 'H3', prompt: 'p', params: {} })
assert.equal(act(fa.id).k, 'video', '生成下单记成出视频')
artifacts.patch(art.id, { status: 'running' })
// 失败归因：一条审核拦截、一条超时（措辞是库里真出现过的）
const bad = db.prepare("INSERT INTO artifacts(id,filmId,nodeId,kind,variant,status,model,createdAt,updatedAt,userId,points,settled,refunded,error) VALUES (?,?,?,?,1,'failed','H3',?,?,?,0,0,0,?)")
bad.run('fail-mod', fa.id, n.id, 'video', Date.now(), Date.now(), a.sub, 'The prompt contains content that violates our content policy (prompt sensitive)')
bad.run('fail-to', fa.id, n.id, 'image', Date.now(), Date.now(), a.sub, '上游图片服务请求超时')
// 老片：8 天没动
db.prepare('UPDATE films SET lastActivityAt = ? WHERE id = ?').run(Date.now() - 8 * 86400000, old.id)
// 消耗（10-14 起整部片累计，不只近 7 天）：一单 8 天前的生成 50 点（另一单退了 30 点不算）+ 一发 8 天前的助手 3.5 点
const eightDays = Date.now() - 8 * 86400000
bad.run('old-paid', fa.id, n.id, 'image', eightDays, eightDays, a.sub, null)
db.prepare("UPDATE artifacts SET status = 'completed', points = 50, error = NULL WHERE id = 'old-paid'").run()
bad.run('old-refunded', fa.id, n.id, 'image', eightDays, eightDays, a.sub, null)
db.prepare("UPDATE artifacts SET status = 'completed', points = 30, refunded = 1, error = NULL WHERE id = 'old-refunded'").run()
db.prepare("INSERT INTO llm_spend(id,sub,kind,ref,model,points,createdAt) VALUES ('sp-old',?,'agent',?,'m',3.5,?)").run(a.sub, 'x', eightDays)
db.prepare("INSERT INTO llm_attribution(spendId,filmId) VALUES ('sp-old',?)").run(fa.id)
// 助手跑挂一轮：server.ts storedAssistant 落的那种（assistant + 「［系统］…」包成的 user 项）；普通回复和被打断的标记不算
const failText = '模型线路连续超时，已经替你等了约 10 分钟，先停在这里；稍后可以接着这条会话继续'
agentMessages.add(s.id, 'assistant', failText, [{ role: 'user', content: [{ type: 'input_text', text: '［系统］' + failText }] }])
agentMessages.add(s.id, 'assistant', '好的', [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '好的' }] }])
agentMessages.add(s.id, 'tool', '', [{ role: 'user', content: [{ type: 'input_text', text: '［系统］上一项任务被用户手动停止，没有做完。' }] }])

// 在跑：助手会话 running、生成 running
agentSessions.patch(s.id, { status: 'running' } as never)
const cover = () => null
const all = adminFilmList({}, {}, cover)
assert.equal(all.total, 3)
assert.deepEqual(all.counts, { all: 3, running: 1, today: 2, stale: 1 })
const row = all.items.find((r) => r.id === fa.id)!
assert.deepEqual(row.running, { agents: 1, gens: 1 }, '在跑的助手和生成都数上')
assert.equal(row.nodes, 1)
assert.equal('progress' in row, false, '进度那栏撤了（10-14）')
assert.deepEqual(row.spend, { total: 53.5, gen: 50, agent: 3.5 }, '消耗是整部片累计：素材（退掉的不算）+ 助手，8 天前的也算')
assert.equal(row.health.tasks7, 3)
assert.equal(row.health.failed7, 2, 'failed7 只数生成')
assert.equal(row.health.agentFailed7, 1, '助手跑挂按 storedAssistant 的标记数，普通回复和打断标记不算')
assert.deepEqual(row.health.kinds, {
  video: { n: 1, top: [{ t: '审核', n: 1 }] }, image: { n: 1, top: [{ t: '超时', n: 1 }] }, agent: { n: 1, top: [{ t: '线路超时', n: 1 }] },
}, '按图片 / 视频 / 助手分开，各带原因')
assert.deepEqual(row.health.top.map((x) => x.t).sort(), ['审核', '超时'], '列表 title 里的失败原因短标签')
assert.equal(adminFilmList({}, { sort: 'failed' }, cover).items[0]!.id, fa.id, '按失败排，算上助手那次')
assert.equal(adminFilmList({}, { sort: 'spend' }, cover).items[0]!.id, fa.id, '按消耗排')
assert.deepEqual(adminFilmList({}, { sort: 'spend7' }, cover).items.map((r) => r.id), adminFilmList({}, { sort: 'spend' }, cover).items.map((r) => r.id), '老链接的 spend7 照样认')
assert.equal(row.owner?.name, '甲')
assert.equal(all.items[0]!.id, fa.id, '默认按最后活动，最新的在前')
assert.equal(adminFilmList({}, { status: 'running' }, cover).items.length, 1)
assert.equal(adminFilmList({}, { status: 'stale' }, cover).items[0]!.id, old.id)
assert.equal(adminFilmList({}, { q: '乙' }, cover).items[0]!.id, fb.id, '按所有者名字搜')
assert.equal(adminFilmList({}, { owner: b.sub }, cover).total, 1)
const asc = adminFilmList({}, { sort: 'name', dir: 'asc' }, cover).items.map((r) => r.id)
const desc = adminFilmList({}, { sort: 'name', dir: 'desc' }, cover).items.map((r) => r.id)
assert.deepEqual(asc, [...desc].reverse(), '名称两个方向互为倒序')
assert.equal(adminFilmList({ subs: [b.sub] }, {}, cover).total, 1, '管理员只看得到他管得着的人')
assert.equal(adminFilmList({}, { size: 10, page: 9 }, cover).page, 1, '页码越界收回来')

// 成员分组继承（10-13）：按片主所在的组筛，芯片数是片数，范围内没片的组不上
const kol = groups.create('KOL', '#f2a93a'), empty = groups.create('空组', '')
groups.addMembers(kol.id, [b.sub])
const byGroup = adminFilmList({}, { group: kol.id }, cover)
assert.deepEqual(byGroup.items.map((r) => r.id), [fb.id], '按分组筛只剩组里那个人的片')
assert.deepEqual(byGroup.items[0]!.groups, [kol.id])
assert.equal(byGroup.counts.all, 1, '状态芯片的数跟着分组走')
assert.deepEqual(adminFilmList({}, {}, cover).groups, [{ id: kol.id, name: 'KOL', color: '#f2a93a', n: 1 }], '没片的组不上芯片')
assert.equal(adminFilmList({}, {}, cover).groupAll, 3)
assert.equal(adminFilmList({}, { status: 'stale' }, cover).groups[0]!.n, 0, '分组的数跟着状态芯片走')
assert.ok(!adminFilmList({}, {}, cover).groups.some((g) => g.id === empty.id))
assert.deepEqual(adminFilmDetail(films.get(fb.id)!).groups, [{ id: kol.id, name: 'KOL', color: '#f2a93a' }], '详情带片主的分组')

// 详情
const d = adminFilmDetail(films.get(fa.id)!)
assert.equal(d.running.agents.length, 1)
assert.equal(d.running.gens[0]!.node, '图')
assert.equal(d.sessions[0]!.mode, 'omni')
assert.ok(d.events.some((e) => e.text.startsWith('视频生成中')) && d.events.some((e) => e.text.startsWith('改画布')) && d.events.some((e) => e.text.startsWith('助手对话')))
assert.equal(d.canvases.length, 1)
assert.equal(d.health.tasks7, 3)
assert.equal(d.health.agentFailed7, 1)
assert.deepEqual(d.failures.reasons.map((x) => x.kind + ' · ' + x.head).sort(), ['助手 · 线路超时', '图片 · 生成服务响应超时', '视频 · 提示词未通过审核'], '详情：失败按类型 × 原因分（readFailure 的 head），助手那次也在')
assert.ok(d.failures.recent.length === 2 && d.failures.recent.every((x) => x.detail.includes('原文') && x.detail.includes('计费')), '最近失败带可复制给 AI 的整块详情')
assert.ok(d.events.some((e) => e.text.startsWith('视频失败（提示词未通过审核）')), '最近活动里的失败也写原因')
assert.equal(d.videoAvgPoints, null, '还没有完成的视频就不给均价')

// 封面缩略图：?w= 往上取档（原来 128 不在白名单 → 发原图，头一页 43 张 141 MB）
const { thumbWidth } = await import('../src/thumb.ts')
assert.deepEqual(['96', '128', '256', '300', '600', '1024', '1025', 'x'].map(thumbWidth), [256, 256, 256, 512, 1024, 1024, null, null])

console.log('✓ 工程页服务端：最后活动写入点（建卡 / 消息 / 生成；补封面和生成状态不算）、计数、筛选、排序、管理员范围、分组继承、整部片消耗、失败按类型（含助手）、详情')
