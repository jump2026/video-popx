/** Stage 10: real Agent tool dispatch, project boundaries, and safe chat recovery. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'

const dir = mkdtempSync('/tmp/popxtv-director-pipeline-agent-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-test'
process.env.LLM_DEFAULT_API_KEY = 'local-test'
process.env.POINT_COST_YUAN = '0.01'
const { AGENT_TOOLS, instructions, runAgent } = await import('../src/domain/agent.ts')
const { directorPipelines } = await import('../src/domain/director-pipeline.ts')
const { films, canvases, nodes, users, agentSessions, agentMessages, db } = await import('../src/db/index.ts')
const nativeFetch = globalThis.fetch

try {
  users.upsert({ sub: 'pipeline-agent-user', username: 'pipeline-agent-user', name: '测试', picture: '' }, '')
  const user = users.get('pipeline-agent-user')!
  const film = films.create({ title: '参考视频预演', ownerSub: user.sub })
  const canvasId = canvases.defaultId(film.id)
  const canvasB = canvases.create(film.id, '另一张画布')
  const filmB = films.create({ title: '另一工程', ownerSub: user.sub })
  const scene = {
    version: 1, sceneId: 'scene_agent', revision: 0, duration: 2, ratio: '16:9',
    environment: { ground: true, grid: true, sky: '#060608' },
    objects: [{ id: 'camera', kind: 'camera', name: '主机位', position: [0, 1.5, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] }],
  }
  const node = nodes.create(film.id, { type: 'director', name: '目标导演台', canvasId, data: { directorScene: scene } })
  const otherCanvasNode = nodes.create(film.id, { type: 'director', canvasId: canvasB.id, data: { directorScene: scene } })
  const otherFilmNode = nodes.create(filmB.id, { type: 'director', data: { directorScene: scene } })
  const textNode = nodes.create(film.id, { type: 'text', canvasId, params: { text: '不可作为导演台' } })
  const makePipeline = (target: typeof node, requestId: string) => directorPipelines.create({
    ownerSub: user.sub, filmId: target.filmId, canvasId: target.canvasId, nodeId: target.id,
    scene, requestId, referenceVideoId: 'ref_agent_fixture', intent: '按照参考视频做白模运镜',
  }).pipeline
  const pipeline = makePipeline(node, 'pipeline-agent-a')
  const otherCanvasPipeline = makePipeline(otherCanvasNode, 'pipeline-agent-b')
  const otherFilmPipeline = makePipeline(otherFilmNode, 'pipeline-agent-c')
  // Give the fixture a title so the Agent does not launch an asynchronous
  // model-backed title probe while this deterministic check is shutting down.
  const session = agentSessions.create(user.sub, film.id, '导演台任务测试')
  const ctx = { user, session, signal: new AbortController().signal, gate: () => ({ ok: true }), emit: () => {} }
  const tool = AGENT_TOOLS.find(t => t.name === 'director_pipeline')!
  const base = { action: 'status', nodeId: node.id, jobId: null, requestId: null, sourceNodeId: null, referenceVideoId: null, intent: null, expectedRevision: null, captureMotion: false, format: null }

  const listed = JSON.stringify(await tool.run(base, ctx))
  assert.ok(listed.includes(pipeline.id), 'Current director task must be recoverable from chat')
  assert.ok(!listed.includes(otherCanvasPipeline.id) && !listed.includes(otherFilmPipeline.id), 'Status must not leak another canvas or project')
  assert.ok(!listed.includes('ownerSub') && !listed.includes('requestHash'), 'Agent receives only public task fields')
  for (const target of [otherCanvasNode, otherFilmNode, textNode]) {
    await assert.rejects(tool.run({ ...base, nodeId: target.id }, ctx), /不属于当前工程画布/)
  }
  for (const job of [otherCanvasPipeline, otherFilmPipeline]) {
    await assert.rejects(tool.run({ ...base, jobId: job.id }, ctx), /不存在|不属于/)
  }
  await assert.rejects(tool.run({ ...base, action: 'start', sourceNodeId: otherCanvasNode.id }, ctx), /参考视频节点不属于当前工程画布/)
  assert.match(instructions(ctx), /优先走 director_pipeline/)
  assert.match(instructions(ctx), /不能把运动代理当成骨骼动捕/)

  // Exercise the actual runAgent dispatch guard, rather than only the helper predicate.
  let requestCount = 0
  let unsafeResume = false
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/pricing')) return Response.json({ data: ['doubao-seed-2.1-pro', 'gpt-5.6-sol'].map(model_name => ({ model_name, model_ratio: 1, completion_ratio: 1 })), group_ratio: { auto: 1, default: 1 } })
    if (url.pathname.endsWith('/status')) return Response.json({ data: { quota_per_unit: 1, price: 1 } })
    assert.ok(url.pathname.endsWith('/responses'), `Unexpected network call ${url.pathname}`)
    const body = JSON.parse(String(init?.body))
    assert.ok(body.tools.some((definition: any) => definition.name === 'director_pipeline'), 'Pipeline must be offered directly for this user intent and recovery')
    requestCount++
    const output = requestCount % 2
      ? [{ type: 'function_call', call_id: `pipeline-chat-${requestCount}`, name: 'director_pipeline', arguments: JSON.stringify({ ...base, action: unsafeResume ? 'cancel' : 'status', jobId: pipeline.id }) }]
      : [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: unsafeResume ? '任务保留，当前恢复阶段只查询状态。' : '任务已登记，目前等待执行。' }] }]
    return Response.json({ status: 'completed', output, usage: { input_tokens: 100, output_tokens: 20 } })
  }
  await runAgent(ctx, '查询导演台白模动画任务的当前状态')
  assert.equal(requestCount, 2)
  assert.ok(agentMessages.list(session.id).some(m => m.role === 'tool' && m.text.startsWith('director_pipeline')))
  const before = directorPipelines.get(pipeline.id, user.sub)
  unsafeResume = true
  await runAgent(ctx, '', { resume: true })
  assert.equal(requestCount, 4)
  assert.deepEqual(directorPipelines.get(pipeline.id, user.sub), before, 'A forged cancel during automatic chat recovery must not mutate the persistent task')
  assert.ok(agentMessages.list(session.id).some(m => m.items.includes('恢复阶段画布只读')))
  console.log('PASS director Agent discovery, actual status dispatch, project/canvas/type scope, public fields and recovery action guard')
} finally {
  globalThis.fetch = nativeFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
