/**
 * 打组 / 挪组 / 副本 / 做片自动归组（2026-10-11）。隔离库、断网、不花钱。
 *
 * 守的是：
 * 1. moveNodes 挪组框，成员按同一位移跟着走；点名了的成员以点名为准；撤销一步退回（graph.ts）。
 * 2. 上传卡没带 natRatio 的，写卡时服务端量好补上（card-writes.ts / nat-ratio.ts）；竖图打组框包得住。
 * 3. groupNodesByName：不给排法老行为（宫格，脚本卡那几组靠它）；row / col；beside 摆到参照卡哪一侧、碰到别的卡往外让。
 * 4. 画布 Agent：group_nodes 默认 4 张以内一行、回包有「框内」；copy_cards 带比例和上游连线、摘运行记录；
 *    做片会话里 image_cards 建的锚点自动进「<故事名>·锚点」、摆在剧本卡上方；edit_frames 抽的尾帧跟着源视频进组。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const dir = mkdtempSync('/tmp/popxtv-group-layout-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-only'
mkdirSync(join(dir, 'uploads', 't'), { recursive: true })
const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args])
ff(['-f', 'lavfi', '-i', 'color=c=red:s=300x600', '-frames:v', '1', join(dir, 'uploads', 't', 'tall.png')])
ff(['-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=1', '-pix_fmt', 'yuv420p', join(dir, 'uploads', 't', 'clip.mp4')])
const originalFetch = globalThis.fetch
globalThis.fetch = async () => new Response('offline', { status: 503 })
const { users, films, canvases, nodes, edges, agentSessions, agentMessages, agentFiles, db } = await import('../src/db/index.ts')
const { applyOps, groupNodesByName, groupCheck } = await import('../src/domain/graph.ts')
const { boxOf } = await import('../src/domain/groups.ts')
const { normalizeCardWrites } = await import('../src/domain/card-writes.ts')
const { AGENT_TOOLS } = await import('../src/domain/agent.ts')
const tool = (name: string) => AGENT_TOOLS.find((t) => t.name === name)!
const user = users.upsert({ sub: 'grp', username: 'grp', name: 'test', picture: '' }, '')
const film = films.create({ title: '样片', ownerSub: user.sub })
const cid = canvases.defaultId(film.id)
const card = (name: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
  nodes.create(film.id, { type: 'text', name, canvasId: cid, x, y, params: { text: name }, ...extra })
const pos = (id: string) => { const n = nodes.get(id)!; return [Math.round(n.x), Math.round(n.y)] }
try {
  /* 1. 挪组框带着成员 */
  const a = card('A', 0, 0), b = card('B', 500, 0)
  const g = groupNodesByName(film.id, '第一幕', [a.id, b.id], { layout: 'row' })
  const before = { g: pos(g.id), a: pos(a.id), b: pos(b.id) }
  const undo = applyOps(film.id, [{ op: 'moveNodes', moves: [{ id: g.id, x: before.g[0] + 1000, y: before.g[1] - 2000 }] }])
  assert.deepEqual(pos(a.id), [before.a[0] + 1000, before.a[1] - 2000], 'Members follow the frame')
  assert.deepEqual(pos(b.id), [before.b[0] + 1000, before.b[1] - 2000])
  applyOps(film.id, undo)
  assert.deepEqual([pos(g.id), pos(a.id), pos(b.id)], [before.g, before.a, before.b], 'One undo restores frame and members')
  applyOps(film.id, [{ op: 'moveNodes', moves: [{ id: g.id, x: before.g[0] + 10, y: before.g[1] }, { id: a.id, x: 7, y: 7 }] }])
  assert.deepEqual(pos(a.id), [7, 7], 'An explicitly listed member keeps its listed position (canvas drag sends members too)')
  assert.deepEqual(pos(b.id), [before.b[0] + 10, before.b[1]])

  /* 2. 上传卡写卡时补真实比例 */
  const ops: any[] = [{ op: 'addNode', node: { type: 'upload', name: '竖图', params: { path: 'uploads/t/tall.png' } } }]
  await normalizeCardWrites(film, ops)
  assert.equal(ops[0].node.data?.natRatio, 0.5, 'Server measures the upload aspect ratio')
  applyOps(film.id, ops, { canvasId: cid })
  const tall = nodes.get(ops[0].node.id)!
  const tg = groupNodesByName(film.id, '竖图组', [tall.id], { layout: 'row' })
  assert.deepEqual(groupCheck(film.id, tg.id), { inside: 1, total: 1, overlaps: 0, outside: [] }, 'A portrait upload fits inside its frame')

  /* 3. 排法 / beside */
  const sp = nodes.create(film.id, { type: 'screenplay', name: '样片', canvasId: cid, x: 0, y: 3000, params: {}, data: {} })
  const blocker = card('挡路', 0, 2600)
  const c1 = card('C1', 5000, 5000), c2 = card('C2', 5400, 5000), c3 = card('C3', 5800, 5000)
  const legacy = groupNodesByName(film.id, '老脚本组', [c1.id, c2.id, c3.id])
  assert.equal(legacy.layout, 'grid', 'No layout given keeps the old grid default (script-card groups)')
  const placed = groupNodesByName(film.id, '老脚本组', [c1.id, c2.id, c3.id], { layout: 'row', beside: { id: sp.id, side: 'above' } })
  const f = nodes.get(placed.id)!
  assert.equal(new Set([c1, c2, c3].map((n) => Math.round(nodes.get(n.id)!.y))).size, 1, 'row = one line')
  assert.ok(f.y + (f.h ?? 0) <= sp.y, 'Frame sits above the script card')
  const bl = nodes.get(blocker.id)!
  assert.ok(f.y + (f.h ?? 0) <= bl.y || f.y >= bl.y + 300, 'Frame steps around the card in the way')
  assert.deepEqual(groupCheck(film.id, placed.id).outside, [], 'Existing group moved as a whole, members inside')

  /* 4. 画布 Agent 那几件 */
  const session = agentSessions.create(user.sub, film.id, 'grp', 'gpt-5.6-sol', 'auto')
  const ctx = { user, session, emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }), turnTexts: [] as string[] }
  const run = async (name: string, args: unknown) => tool(name).run(args as never, ctx as never) as Promise<any>
  const d1 = card('D1', 9000, 0), d2 = card('D2', 9400, 0), d3 = card('D3', 9800, 0)
  const grouped = await run('group_nodes', { name: '三张', nodeIds: [d1.id, d2.id, d3.id], layout: null, besideNodeId: null, side: null })
  assert.equal(grouped.排法, '水平一行', 'Agent default: ≤4 cards in one row')
  assert.match(grouped.框内, /^3\/3/)

  const src = nodes.create(film.id, { type: 'upload', name: '蒂塔', canvasId: cid, x: 0, y: 8000, params: { path: 'uploads/t/tall.png' }, data: { natRatio: 0.5, run: { status: 'done' } } })
  const copied = await run('copy_cards', { nodeIds: [src.id], group: '重拍｜参考', layout: null, besideNodeId: sp.id, side: 'below' })
  const copy = nodes.get(copied.副本[0].id)!
  assert.equal(copy.data.natRatio, 0.5, 'The copy keeps the real aspect ratio')
  assert.equal(copy.data.run, undefined, 'Run state is not copied')
  assert.equal((copy.params as any).path, 'uploads/t/tall.png')
  assert.match(copied.组.框内, /^1\/1/)
  assert.ok(copy.y > sp.y, 'Copies grouped below the script card')
  /* 上下游一起复制：下游副本的提示词改指上游的副本（原来指着原名、入边却从副本进来，整批回滚） */
  const up = nodes.create(film.id, { type: 'image', name: '底图', canvasId: cid, x: 0, y: 9000, params: { prompt: 'x' } })
  const down = nodes.create(film.id, { type: 'image', name: '变体', canvasId: cid, x: 400, y: 9000, params: { prompt: '照{{Node "底图"}}换成雪天，参照{{Node ' + up.id + '}}的构图' } })
  edges.create(film.id, { sourceId: up.id, sourceHandle: 'out', targetId: down.id, targetHandle: 'in', canvasId: cid } as never)
  const chain = await run('copy_cards', { nodeIds: [up.id, down.id], group: null, layout: null, besideNodeId: null, side: null })
  const downCopy = nodes.get(chain.副本.find((m: any) => m.来自 === '变体').id)!
  const upCopy = chain.副本.find((m: any) => m.来自 === '底图').id
  assert.equal(downCopy.params.prompt, '照{{Node "底图 - 副本"}}换成雪天，参照{{Node ' + upCopy + '}}的构图', 'Mentions follow the copied upstream')

  /* 做片会话：image_cards 建锚点自动进「样片·锚点」、摆在剧本卡上方（断网时出图模型挑不到也照样建卡） */
  agentMessages.add(session.id, 'user', '@样片 开始做\n\n［他在这句话里 @ 到的节点］样片 ' + sp.id)
  agentMessages.add(session.id, 'assistant', '', [{ type: 'function_call', call_id: 'k', name: 'Skill', arguments: JSON.stringify({ name: 'popxtv/video-production' }) }])
  agentFiles.write(film.id, 'anchors/样片.md', '# 锚点集')
  const built = await run('image_cards', { items: [{ name: 'C01｜无七', prompt: '四视图', aspectRatio: '3:4', refs: [] }, { name: 'SC01｜石沟', prompt: '场景', aspectRatio: '16:9', refs: [] }], group: null })
  assert.equal(built.归组?.组, '样片·锚点', JSON.stringify(built.归组))
  assert.equal(built.归组.摆在, '剧本卡上方')
  const ag = nodes.get(built.归组.组id)!
  assert.ok(ag.y + (ag.h ?? 0) <= sp.y)

  /* 抽出来的尾帧跟着源视频进它的组 */
  const v = nodes.create(film.id, { type: 'upload', name: '分镜1', canvasId: cid, x: 20000, y: 0, params: { path: 'uploads/t/clip.mp4' } })
  const vg = groupNodesByName(film.id, '样片·分镜视频', [v.id])
  const framed = await run('edit_frames', { nodeId: v.id, first: null, last: true, atSeconds: null })
  assert.equal(framed.归组?.组id, vg.id, JSON.stringify(framed).slice(0, 300))
  assert.equal(nodes.get(framed.新节点[0].id)!.parentId, vg.id)

  /* 5. 组框的几条规矩（2026-10-31，用户的 AI 建的组：框盖住组外的卡、父框空着、子组甩在框外） */
  const B = (id: string) => boxOf(nodes.get(id)!, '16:9')
  const hit = (a: any, b: any) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const holds = (o: any, i: any) => i.x >= o.x - 1 && i.y >= o.y - 1 && i.x + i.w <= o.x + o.w + 1 && i.y + i.h <= o.y + o.h + 1
  const outsiders = (gid: string) => {
    const all = nodes.list(film.id), mine = new Set([gid]); let grew = true
    while (grew) { grew = false; for (const n of all) if (n.parentId && mine.has(n.parentId) && !mine.has(n.id)) { mine.add(n.id); grew = true } }
    const up = new Set<string>(); for (let p = nodes.get(gid)!.parentId; p; p = nodes.get(p)?.parentId ?? null) up.add(p)
    return all.filter((n) => !mine.has(n.id) && !up.has(n.id) && hit(B(gid), B(n.id))).map((n) => n.name)
  }
  // 5a. 带 parentId、不给坐标的新卡排进组里，不落到右缘外面把框拉过去
  const far = card('远处的卡', 60000, 30000)
  const e1 = card('E1', 0, 30000), e2 = card('E2', 400, 30000)
  const eg = groupNodesByName(film.id, '进组', [e1.id, e2.id], { layout: 'row' })
  applyOps(film.id, [{ op: 'addNode', node: { type: 'text', name: 'E3', params: { text: 'E3' }, parentId: eg.id } }], { canvasId: cid })
  const e3 = nodes.list(film.id).find((n) => n.name === 'E3')!
  assert.equal(e3.parentId, eg.id)
  assert.deepEqual(groupCheck(film.id, eg.id), { inside: 3, total: 3, overlaps: 0, outside: [] }, 'A new card with parentId lands inside its group')
  assert.ok(B(eg.id).w < 2500, 'Frame stays compact: ' + JSON.stringify(B(eg.id)))
  assert.ok(!hit(B(eg.id), B(far.id)))
  // 5b. 排好之后框压着组外的卡：整组让开，那张卡不动
  const f1 = card('F1', 0, 40000), f2 = card('F2', 3000, 40000)
  const wall = card('挡在旁边', 420, 40080)
  const fg = groupNodesByName(film.id, '让开', [f1.id, f2.id], { layout: 'row' })
  assert.deepEqual(pos(wall.id), [420, 40080], 'The outsider card is never moved')
  assert.deepEqual(outsiders(fg.id), [], 'Frame covers no outsider after settling')
  assert.deepEqual(groupCheck(film.id, fg.id).outside, [])
  // 5c. 组套组：子组建在父组里，父框包住子框；往子组里加卡，父框跟着长；不盖组外的卡
  const p1 = card('P1', 0, 50000), q1 = card('Q1', 0, 50600), q2 = card('Q2', 400, 50600)
  const pg = groupNodesByName(film.id, 'Boss·甲', [p1.id], { layout: 'row' })
  const qg = groupNodesByName(film.id, '甲·定妆', [q1.id, q2.id], { layout: 'row', parentId: pg.id })
  assert.equal(nodes.get(qg.id)!.parentId, pg.id)
  assert.ok(holds(B(pg.id), B(qg.id)), 'Parent frame holds the child group')
  applyOps(film.id, [{ op: 'addNode', node: { type: 'text', name: 'Q3', params: { text: 'Q3' }, parentId: qg.id } }], { canvasId: cid })
  const q3 = nodes.list(film.id).find((n) => n.name === 'Q3')!
  assert.ok(holds(B(qg.id), B(q3.id)), 'Child frame holds the new card')
  assert.ok(holds(B(pg.id), B(qg.id)), 'Parent frame grows with the child (ancestors refit)')
  assert.deepEqual(outsiders(pg.id), [])
  // 5d. 挪父组：子组和子组里的卡一起走
  const q1at = pos(q1.id), pgAt = pos(pg.id)
  applyOps(film.id, [{ op: 'moveNodes', moves: [{ id: pg.id, x: pgAt[0] + 500, y: pgAt[1] + 700 }] }])
  assert.deepEqual(pos(q1.id), [q1at[0] + 500, q1at[1] + 700], 'Grandchildren follow the parent frame')
  // 5e. 按 id 认老组、同名再建是并进去
  const again = groupNodesByName(film.id, '', [p1.id], { groupId: pg.id })
  assert.equal(again.id, pg.id)
  assert.equal(groupNodesByName(film.id, '进组', [far.id]).id, eg.id, 'Same name merges into the existing group')
  // 只给 groupId、不给卡 = 照排法把老组重排一遍（父组里只剩子组时也行）
  const relaid = groupNodesByName(film.id, '', [], { groupId: pg.id, layout: 'col' })
  assert.equal(relaid.layout, 'col')
  assert.ok(holds(B(pg.id), B(qg.id)) && holds(B(pg.id), B(p1.id)))
  assert.deepEqual(outsiders(pg.id), [])
  console.log('PASS: group move carries members; uploads get real ratios; layouts and beside placement; group_nodes / copy_cards / production auto-grouping / tail frames join the source group; new cards land inside their group, frames never cover outsiders, nested frames refit upward and move together')
} finally {
  globalThis.fetch = originalFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
