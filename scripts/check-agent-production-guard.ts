/**
 * 做片编排的建卡关卡**已撤**（2026-10-11 夜）：每镜静帧、续镜标记、规划核对、承接方式、firstFrame 只认尾帧、提示词分区、音色 ——
 * 服务端这几样都不拦，用户定撤掉这些硬拦、交给编排文字。
 * 这条闸现在守的是「它们真的不拦了」，以及做片判据本身（productionMode / productionStage / parseBoard / mergeHints / 卡名判据）——
 * 编排按阶段送子规则、自动归组、日报都还靠这些判据。
 * 视频卡都挂一张锚点：一张参考都不挂会撞上「无参考先提醒」（那一道在 check-agent-friction.ts 里验）。
 * 隔离库、断网（网关请求一律 503）。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
const dir = mkdtempSync('/tmp/popxtv-prod-guard-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-only'
const originalFetch = globalThis.fetch
globalThis.fetch = async () => new Response('offline', { status: 503 })
const { users, films, canvases, nodes, edges, agentSessions, agentMessages, agentFiles, db } = await import('../src/db/index.ts')
const { AGENT_TOOLS } = await import('../src/domain/agent.ts')
const { askedForStills, continuationRecorded, isShotCardName, isShotStillName, mergeHints, parseBoard, productionMode, productionStage } = await import('../src/domain/agent-production-guard.ts')
const tool = (name: string) => AGENT_TOOLS.find((t) => t.name === name)!
const GUARD = /每镜一张静帧|续镜标记|规划核对还没写全|承接方式|不是前镜抽出来的尾帧|没按分镜视频提示词的骨架写|音色锚点却没连|认不出是谁说的/
const user = users.upsert({ sub: 'guard-test', username: 'guard-test', name: 'test', picture: '' }, '')
const film = films.create({ title: 'guard-test', ownerSub: user.sub })
const canvas = canvases.defaultId(film.id)
const call = (name: string, args: unknown) => ({ type: 'function_call', call_id: 'c' + Math.random(), name, arguments: JSON.stringify(args) })
const session = (opts: { production: boolean; said?: string; asked?: { q: string; a: string } }) => {
  const s = agentSessions.create(user.sub, film.id, 'guard', 'gpt-5.6-sol', 'auto')
  agentMessages.add(s.id, 'user', opts.said ?? '@样片 开始制作前2集\n\n［他在这句话里 @ 到的节点］分镜01｜S01墓地首帧 x')
  if (opts.production) agentMessages.add(s.id, 'assistant', '', [call('Skill', { name: 'popxtv/video-production' })])
  if (opts.asked) {
    agentMessages.add(s.id, 'assistant', '', [call('ask_human', { question: opts.asked.q, options: ['要', '不用'] })])
    agentMessages.add(s.id, 'user', opts.asked.q + '：' + opts.asked.a)
  }
  return { user, session: s, emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }), turnTexts: [] as string[] }
}
const outcome = async (name: string, args: unknown, ctx: unknown) => {
  try { return JSON.stringify(await tool(name).run(args as never, ctx as never)) } catch (e) { return String((e as Error).message) }
}
const stills = { items: [{ name: '分镜01｜鲁铁踹无七过红绳', prompt: '黄昏石沟', aspectRatio: '16:9', refs: [] }], group: null, model: null }
try {
  /* 卡名判据（自动归组、日报还在用） */
  for (const n of ['分镜01｜古堡苏醒', '镜头3', '第3镜·对峙', 'S02 / 5秒', 'Shot02首帧·推门', '雨夜静帧']) assert.ok(isShotStillName(n), n)
  for (const n of ['C01｜无七', 'SC01｜石沟', 'C02-S1｜湿发', '分镜3·尾帧', 'SC01·柜台站位', '分镜02 · 末帧']) assert.ok(!isShotStillName(n), n)
  for (const n of ['分镜01｜接上', '第1集·分镜3', 'S03', '镜头2']) assert.ok(isShotCardName(n), n)
  for (const n of ['产品展示 10 秒', '分镜3·尾段', 'C01｜无七']) assert.ok(!isShotCardName(n), n)
  assert.ok(askedForStills(session({ production: true, said: '先给每镜出一张静帧我看看，再转视频' }).session.id))
  assert.ok(!askedForStills(session({ production: true, asked: { q: '要不要先给每镜出一张静帧给你过目？', a: '不用，直接出视频' } }).session.id))

  /* 1. 装了编排、用户没要静帧：每镜静帧照建（服务端不拦，「不出每镜静帧」靠编排文字） */
  const prod = session({ production: true })
  assert.match(await outcome('image_cards', stills, prod), /"建了"/)
  assert.doesNotMatch(await outcome('apply_ops', { ops: [{ op: 'addNode', node: { type: 'image', name: '分镜05｜抠核心', params: { prompt: 'x' } } }] }, prod), GUARD)

  /* 2. 分镜文件没续镜标记、没规划核对、总表没记承接方式、firstFrame 是生成的图、提示词没分区、有台词没连音色 —— 全部照建 */
  const anchor = nodes.create(film.id, { type: 'image', name: 'C01｜无七', canvasId: canvas, params: { prompt: '四视图' } })
  nodes.create(film.id, { type: 'audio', name: 'C01·音色', canvasId: canvas, params: { text: 'x' } })
  const video = (firstFrame: string | null, model = 'MiniMax-H3-Official-768P', prompt = '无七{{Node "C01｜无七"}}站在沟口说：{走}') => ({ model, resolution: null, group: null,
    items: [{ name: '分镜02｜接上', prompt, seconds: 8, refs: [anchor.id], firstFrame }] })
  agentFiles.write(film.id, 'story_boards/样片/board_01.md', '# 游标: 0/2\n#### S01 / 5秒 / 闪前\n- 首帧node_key：\n#### S02 / 5秒 / 踹过红绳\n- 首帧node_key：\n')
  const vctx = session({ production: true })
  const built = await outcome('video_cards', video(null), vctx)
  assert.match(built, /"建了"/, 'Unmarked board, no audit, no sections, unvoiced speaker: built — ' + built.slice(0, 200))
  const gen = nodes.create(film.id, { type: 'image', name: '分镜01｜静帧', canvasId: canvas, params: { prompt: 'x' } })
  assert.match(await outcome('video_cards', video(gen.id), vctx), /"建了"/, 'A generated picture as firstFrame: built')
  const boardBody = '# 游标: 0/2\n## 版本 v1\n### 分镜1\n- 引用锚点：C01、SC01\n- 预估时长：6 秒\n- 续镜标记：无\n### 分镜2\n- 引用锚点：C01、SC01\n- 预估时长：5 秒\n- 续镜标记：分镜1\n'
  agentFiles.write(film.id, 'story_boards/样片/board_01.md', boardBody)
  assert.match(await outcome('video_cards', video(null, 'ark-doubao-seedance-2-5-260628'), vctx), /"建了"/, 'Seedance 2.5 continuation without a recorded method: built')
  agentFiles.write(film.id, 'story_boards/样片/index.md', '# 总表\n- 承接方式：〔尾帧承接 ／ 视频续写 ／ 待用户确认〕\n')
  assert.equal(continuationRecorded(film.id, 'story_boards/样片/board_01.md'), false, 'Template placeholder is not a decision')
  const src = nodes.create(film.id, { type: 'video', name: '分镜1', canvasId: canvas, params: {} })
  const tail = nodes.create(film.id, { type: 'image', name: '分镜1 · 末帧', canvasId: canvas, params: { at: 'last' } })
  edges.create(film.id, { sourceId: src.id, sourceHandle: 'out', targetId: tail.id, targetHandle: 'in', canvasId: canvas } as never)
  assert.match(await outcome('video_cards', video(tail.id), vctx), /"建了"/)

  /* 7. 合并提醒、分镜解析 */
  const shots = parseBoard('b.md', '## 版本 v1\n### 分镜1\n- 续镜标记：无\n## 版本 v2\n### 分镜1\n- 预估时长：6 秒\n- 续镜标记：无\n### 分镜2\n- 预估时长：5 秒\n- 续镜标记：分镜1\n### 分镜3\n- 预估时长：12 秒\n- 续镜标记：无\n')
  assert.equal(shots.length, 3, 'Only the latest version section counts')
  assert.deepEqual(shots.map((s) => s.continued), [false, true, false])
  assert.equal(mergeHints(shots, 15).length, 1, '6+5 fits in 15; 5+12 does not')
  assert.equal(mergeHints(shots, null).length, 0)
  const audit = '\n## 规划核对\n- 回读：board_01.md\n- 分镜数：board_01.md 2 条\n- 逐字：无差异\n- 时长：齐全\n- 反碎化：无可并\n'
    + '- 制作清单：未指定总时长，不设\n- 锚点对账：无差异\n- 续镜闭合：分镜2 接分镜1\n- 结论：通过\n'
  agentFiles.write(film.id, 'story_boards/样片/board_01.md', boardBody + audit)

  /* 8. 按画布状态判「在做片」：编排上线以后写过分镜文件的片，没装编排的会话也算；阶段跟着文件走 */
  const fresh = session({ production: false })
  assert.equal(productionMode(fresh.session.id, film.id), true, 'A board written after the playbook launch puts the film in production')
  assert.equal(productionStage(film.id, 0), 'generate')
  agentFiles.write(film.id, 'story_boards/样片/board_01.md', boardBody)
  assert.equal(productionStage(film.id, 0), 'audit')
  /* 还没分镜时按文件细分：没总表 → draft，有总表没锚点集 → anchors，有锚点集 → planning */
  const early = films.create({ title: 'early', ownerSub: user.sub })
  agentFiles.write(early.id, 'story_boards/雨夜/board_01.md', '# 草稿\n')
  assert.equal(productionStage(early.id, 0), 'draft')
  agentFiles.write(early.id, 'story_boards/雨夜/index.md', '# 总表\n')
  assert.equal(productionStage(early.id, 0), 'anchors')
  agentFiles.write(early.id, 'anchors/雨夜.md', '| 代称 |\n')
  assert.equal(productionStage(early.id, 0), 'planning')
  console.log('PASS: production gates removed (stills / board / audit / continuation / first frame / sections / voice all build); production judgements still hold')
} finally {
  globalThis.fetch = originalFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
