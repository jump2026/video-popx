/**
 * 莎莎起手就被退回 + 上下文压缩太勤（2026-10-11）。隔离库、断网、不花钱。
 *
 * 1. 引号里写的是已连进来那张卡的 id（{{Node "f48ee284-…"}}）：补成真名，不再整批退回；没连进来的照旧退回。
 * 2. video_cards 一次最多 10 条（原来 5）。
 * 3. 提示词没按骨架写：退回里直接附上 prompt-video.md §10.1 的骨架。
 * 4. 压缩判据：有中转实测就以实测为准，估算按「真实 ÷ 估算」的比例折算；
 *    真实 5 万、新增按原尺子估 10 万（实际约 5.7 万）不该过 15.4 万那条线。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
const dir = mkdtempSync('/tmp/popxtv-friction-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-only'
const originalFetch = globalThis.fetch
globalThis.fetch = async () => new Response('offline', { status: 503 })
const { users, films, canvases, nodes, edges, agentSessions, agentMessages, db } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const { repairUnambiguousNodeMentionNames } = await import('../src/domain/mentions.ts')
const { AGENT_TOOLS } = await import('../src/domain/agent.ts')
const { compactionProfile, contextLoad, estimateRatio, noteEstimateRatio } = await import('../src/domain/agent-compaction.ts')
const user = users.upsert({ sub: 'fr', username: 'fr', name: 't', picture: '' }, '')
const film = films.create({ title: 'fr', ownerSub: user.sub })
const cid = canvases.defaultId(film.id)
try {
  /* 1. 引号里的 id */
  const slots = [{ no: 1, id: 'aaaaaaaa-1111-4222-8333-444444444444', name: 'C01｜无七 定妆锚点 - 副本', label: 'x' }]
  const fixed = repairUnambiguousNodeMentionNames('无七{{Node "aaaaaaaa-1111-4222-8333-444444444444"}}站在沟口', slots as never)
  assert.equal(fixed.prompt, '无七{{Node "C01｜无七 定妆锚点 - 副本"}}站在沟口')
  assert.equal(fixed.repairs.length, 1)
  const anchor = nodes.create(film.id, { type: 'image', name: 'C01｜无七', canvasId: cid, params: { prompt: '四视图' } })
  const vid = '99999999-1111-4222-8333-444444444444'
  const repairs: string[] = []
  applyOps(film.id, [
    { op: 'addNode', node: { id: vid, type: 'video', name: '分镜01', params: { prompt: `【人物】无七{{Node "${anchor.id}"}}：只借长相` } } },
    { op: 'addEdge', edge: { sourceId: anchor.id, targetId: vid, sourceHandle: 'out', targetHandle: 'in' } },
  ], { checkMentions: true, repairMentionNames: true, canvasId: cid, onMentionRepair: (m) => repairs.push(m) })
  assert.match(String(nodes.get(vid)!.params.prompt), /\{\{Node "C01｜无七"\}\}/, 'Quoted id rewritten to the real name')
  assert.equal(repairs.length, 1, 'The repair is reported back')
  const lone = nodes.create(film.id, { type: 'image', name: '没连的', canvasId: cid, params: { prompt: 'x' } })
  assert.throws(() => applyOps(film.id, [
    { op: 'addNode', node: { type: 'video', name: '分镜02', params: { prompt: `【人物】{{Node "${lone.id}"}}` } } },
  ], { checkMentions: true, repairMentionNames: true, canvasId: cid }), /指不着/, 'An id that is not wired is still rejected')

  /* 2 + 3. video_cards 上限；一张参考都不挂先提醒、原样再发才建；提示词没分区不再退回 */
  const session = agentSessions.create(user.sub, film.id, 'fr', 'gpt-5.6-sol', 'auto')
  const ctx = { user, session, emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }), turnTexts: [] as string[] }
  const vc = async (n: number, prompt: string) => {
    try { return JSON.stringify(await AGENT_TOOLS.find((t) => t.name === 'video_cards')!.run({ model: null, resolution: null, group: null,
      items: Array.from({ length: n }, (_, i) => ({ name: '分镜' + (i + 1), prompt, seconds: 8, refs: [], firstFrame: null })) } as never, ctx as never)) }
    catch (e) { return String((e as Error).message) }
  }
  assert.match(await vc(11, '【人物】x'), /一次最多 10 条/)
  assert.doesNotMatch(await vc(6, '【人物】x'), /一次最多/, 'Six cards are within the limit now')
  const bare = await vc(1, '无七站在沟口')
  assert.match(bare, /一张参考都没挂/, 'No reference at all → reminder first, nothing built')
  assert.match(bare, /〔无参考提醒 [0-9a-f]{12}〕/)
  assert.equal(nodes.list(film.id).filter((n) => n.name === '分镜1').length, 0)
  /* 「原样再发」：这条会话的工具记录里见过同一枚记号就照建；换了提示词不算 */
  agentMessages.add(session.id, 'tool', 'video_cards → ' + JSON.stringify({ 出错了: bare, 未执行: true, 可修正: true }))
  assert.match(await vc(1, '无七站在沟口'), /"建了"/, 'Same call resent after the reminder → built (no sections required either)')
  assert.match(await vc(1, '无七站在沟口，回头'), /一张参考都没挂/, 'A changed prompt is a new call')
  const anchorRef = nodes.create(film.id, { type: 'image', name: 'C09｜参考', canvasId: cid, params: { prompt: 'x' } })
  assert.match(JSON.stringify(await AGENT_TOOLS.find((t) => t.name === 'video_cards')!.run({ model: null, resolution: null, group: null,
    items: [{ name: '分镜Y', prompt: '无七站在沟口', seconds: 8, refs: [anchorRef.id], firstFrame: null }] } as never, ctx as never)), /"建了"/, 'Any reference skips the reminder')

  /* 2b. image_cards 认偏好（10-11 审计：原来不过补默认那一步，一律落片子默认）；写了 model 照写 */
  const { sessionPrefs } = await import('../src/domain/user-prefs.ts')
  sessionPrefs.snapshot(session.id, { image: 'img-pref-x', video: '', resolution: '' } as never)
  const ic = async (model: string | null) => (await AGENT_TOOLS.find((t) => t.name === 'image_cards')!.run({ group: null, model,
    items: [{ name: 'C09｜偏好测试', prompt: '四视图', aspectRatio: '3:4', refs: [] }] } as never, ctx as never)) as any
  const byPref = await ic(null)
  assert.equal(nodes.get(byPref.卡[0].id)!.params.model, 'img-pref-x', 'Null model falls back to the session preference')
  const named = await ic('img-named-y')
  assert.equal(nodes.get(named.卡[0].id)!.params.model, 'img-named-y', 'A named model is kept')

  /* 2c. firstFrame：尾帧承接一律全能参考，尾帧排第一张参考图（续镜锚点同时进 reference_nodes）。update_cards 补尾帧走同一条；上传的图也收 */
  const tail = nodes.create(film.id, { type: 'image', name: '分镜1 · 末帧', canvasId: cid, params: { at: 'last' } })
  const upl = nodes.create(film.id, { type: 'upload', name: '他给的开场', canvasId: cid, params: { path: 'uploads/x.png' } })
  const vk = async (first: string, refs: string[]) => JSON.parse(await (async () => { try { return JSON.stringify(await AGENT_TOOLS.find((t) => t.name === 'video_cards')!.run({ model: null, resolution: null, group: null,
    items: [{ name: '分镜X', prompt: '【人物】x', seconds: 8, refs, firstFrame: first }] } as never, ctx as never)) } catch (e) { return JSON.stringify({ err: String((e as Error).message) }) } })())
  const solo = await vk(tail.id, [])
  assert.equal(nodes.get(solo.卡[0].id)!.params.modeType, 'mixed2video', 'Tail frame alone is still omni-reference, not a literal first frame')
  const mixed = await vk(tail.id, [anchor.id])
  assert.equal(nodes.get(mixed.卡[0].id)!.params.modeType, 'mixed2video')
  const fromUpload = await vk(upl.id, [])
  assert.ok(!fromUpload.err, 'An uploaded picture is accepted as firstFrame: ' + fromUpload.err)
  const plainVid = (await vk(null as never, [anchor.id])).卡[0].id
  const noFirst = await vk(null as never, [upl.id])
  const uc = async (id: string, first: string) => AGENT_TOOLS.find((t) => t.name === 'update_cards')!.run({ items: [{ id, prompt: null, model: null, aspectRatio: null,
    seconds: null, resolution: null, sound: null, firstFrame: first, refs: null }] } as never, ctx as never)
  await uc(noFirst.卡[0].id, tail.id)
  assert.equal(nodes.get(noFirst.卡[0].id)!.params.modeType, 'mixed2video', 'update_cards: adding a tail frame keeps omni-reference')
  assert.equal(edges.incoming(noFirst.卡[0].id).sort((a, b) => a.createdAt - b.createdAt)[0]!.sourceId, tail.id, 'Tail frame is the first reference')
  await uc(plainVid, tail.id)
  assert.equal(nodes.get(plainVid)!.params.modeType, 'mixed2video', 'update_cards: card with an anchor stays omni-reference')

  /* 2d. 有音色的说话人没连音色：照建（规矩留在编排里） */
  const wuqi = nodes.create(film.id, { type: 'image', name: 'C01｜无七', canvasId: cid, params: { prompt: 'x' } })
  nodes.create(film.id, { type: 'audio', name: 'C01·音色', canvasId: cid, params: { text: 'x' } })
  assert.match(JSON.stringify(await AGENT_TOOLS.find((t) => t.name === 'video_cards')!.run({ model: null, resolution: null, group: null,
    items: [{ name: '分镜V', prompt: '无七{{Node "C01｜无七"}}冷冷地说：{滚开}', seconds: 8, refs: [wuqi.id], firstFrame: null }] } as never, ctx as never)), /"建了"/)

  /* 2e. run_node 会顺带补跑没出货的上游：报价和每日上限要算上它们；上游是脚本卡就退回（10-11 审计） */
  const { upstreamToRun } = await import('../src/domain/run.ts')
  const upA = nodes.create(film.id, { type: 'image', name: '上游图', canvasId: cid, params: { prompt: 'x' } })
  const upB = nodes.create(film.id, { type: 'image', name: '上上游图', canvasId: cid, params: { prompt: 'x' } })
  const downV = nodes.create(film.id, { type: 'video', name: '下游片', canvasId: cid, params: { prompt: 'x' } })
  edges.create(film.id, { sourceId: upB.id, sourceHandle: 'out', targetId: upA.id, targetHandle: 'in', canvasId: cid } as never)
  edges.create(film.id, { sourceId: upA.id, sourceHandle: 'out', targetId: downV.id, targetHandle: 'in', canvasId: cid } as never)
  assert.deepEqual(upstreamToRun(nodes.get(downV.id)!).map((n) => n.name).sort(), ['上上游图', '上游图'], 'Transitive empty upstreams are listed')
  const runNodeTool = AGENT_TOOLS.find((t) => t.name === 'run_node')!
  const q = await runNodeTool.quote!({ nodeId: downV.id } as never, ctx as never) as { label: string }
  assert.match(q.label, /会先补跑/, 'The confirmation names the upstream cards')
  const sc = nodes.create(film.id, { type: 'script', name: '剧本拆解', canvasId: cid, params: {} })
  const downI = nodes.create(film.id, { type: 'image', name: '吃脚本的图', canvasId: cid, params: { prompt: 'x' } })
  edges.create(film.id, { sourceId: sc.id, sourceHandle: 'out', targetId: downI.id, targetHandle: 'in', canvasId: cid } as never)
  await assert.rejects(runNodeTool.quote!({ nodeId: downI.id } as never, ctx as never), /脚本卡，画布 Agent 不跑/)

  /* 2f. write_storyboard 少传几镜：会删掉绑了卡 / 出过产物的镜，必须列进 dropShots（10-11 审计） */
  const wsb = AGENT_TOOLS.find((t) => t.name === 'write_storyboard')!
  const shot = (n: number) => JSON.stringify({ shotNumber: n, plotDescription: '第' + n + '镜', characters: [], props: [] })
  const sbFilm = films.create({ title: 'sb', ownerSub: user.sub })
  const sbSession = agentSessions.create(user.sub, sbFilm.id, 'sb', 'gpt-5.6-sol', 'auto')
  const sbCtx = { ...ctx, session: sbSession }
  await wsb.run({ shots: [shot(1), shot(2), shot(3)], dropShots: null } as never, sbCtx as never)
  const { shots: shotsDb } = await import('../src/db/index.ts')
  const third = shotsDb.list(sbFilm.id)[2]!
  nodes.create(sbFilm.id, { type: 'image', name: '第3镜卡', canvasId: canvases.defaultId(sbFilm.id), refKind: 'shot', refId: third.id, params: {} } as never)
  const cut = await wsb.run({ shots: [shot(1), shot(2)], dropShots: null } as never, sbCtx as never) as any
  assert.match(String(cut.出错了), /第 3 镜会被删掉/, 'Dropping a shot that has a card needs the user')
  assert.equal(shotsDb.list(sbFilm.id).length, 3, 'Nothing written')
  const ok = await wsb.run({ shots: [shot(1), shot(2)], dropShots: [3] } as never, sbCtx as never) as any
  assert.ok(!ok.出错了, String(ok.出错了))
  assert.equal(shotsDb.list(sbFilm.id).length, 2)

  /* 4. 压缩判据 */
  const threshold = compactionProfile('doubao-seed-2-1-pro-260628', 256000, 'auto').trigger
  assert.equal(threshold, 153600)
  // 量过比例之前按默认 0.7 折算：实测 5 万 + 增量 2 万（折 1.4 万）与整发估算 18 万（折 12.6 万）取大 —— 不再是原尺子的 18 万
  assert.equal(contextLoad({ ctxTokens: 50_000, unmeasured: 20_000, currentEstimate: 180_000, ratio: null }), 126_000)
  // 实测过时（只有 1）而整发估算很大时照样算得出来（check-agent-compaction-loop 那一项）
  assert.ok(contextLoad({ ctxTokens: 1, unmeasured: 0, currentEstimate: 60_000, ratio: null }) > 10_000)
  noteEstimateRatio('doubao-x', 74_000, 42_000)
  const r = estimateRatio('doubao-x')!
  assert.ok(r > 0.55 && r < 0.6, String(r))
  const load = contextLoad({ ctxTokens: 50_000, unmeasured: 100_000, currentEstimate: 0, ratio: r })
  assert.ok(load < threshold, `50k measured + 100k raw estimate (≈57k real) stays under the line: ${load}`)
  assert.ok(contextLoad({ ctxTokens: 120_000, unmeasured: 100_000, currentEstimate: 0, ratio: r }) >= threshold, 'A genuinely large context still compacts')
  assert.equal(contextLoad({ ctxTokens: 0, unmeasured: 0, currentEstimate: 100_000, ratio: null }), 70_000, 'Unmeasured sessions use the default ratio')
  noteEstimateRatio('doubao-x', 1_000, 900)   // 太小的一发不记
  assert.equal(estimateRatio('doubao-x'), r)
  console.log('PASS: quoted ids repaired; video_cards up to 10; no-reference reminder then build on resend; removed gates build; compaction follows measured tokens')
} finally {
  globalThis.fetch = originalFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
