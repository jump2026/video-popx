/** Fault boundaries with a disposable database; no media or network calls. */
// 「提交后断连」要等过上游才抛：第一次 await 之前就抛、库没动的，09-29 起算预检失败（agent-delivery.ts 的 earlyOutcome）
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
const dir = mkdtempSync('/tmp/popxtv-delivery-')
process.env.DATA_DIR = dir
const { deliveries } = await import('../src/domain/agent-delivery.ts')
const { users, films, agentSessions, agentMessages, db } = await import('../src/db/index.ts')
users.upsert({ sub: 'delivery-test', username: 'test', name: 'test', picture: '' }, 'delivery-test')
const film = films.create({ title: '模拟', ownerSub: 'delivery-test' })
const sid = agentSessions.create('delivery-test', film.id).id
try {
  const payload = { text: '中途改成雨夜', skillIds: ['builtin-film-director'], fileRefs: ['story.md'] }
  assert.equal(deliveries.claim(sid, 'a', 'message', payload, 'v1'), 'new')
  assert.equal(deliveries.claim(sid, 'a', 'message', payload, 'v2'), 'replay')
  assert.equal(deliveries.check(sid, 'a', 'message', { text: '晴天' }), 'conflict')
  assert.equal(deliveries.recover(sid), 1, 'Acceptance before history write preserves input')
  assert.equal(deliveries.recover(sid), 0, 'Recovery itself is idempotent')
  assert.equal(agentMessages.list(sid).filter(m => m.role === 'user' && m.text === payload.text).length, 1)
  assert.ok(agentMessages.list(sid).some(m => m.text.includes('story.md')))
  deliveries.claim(sid, 'steer', 'interject', payload, 'v1')
  deliveries.recordUser(sid, 'steer', payload.text)
  deliveries.recordUser(sid, 'steer', payload.text)
  const before = agentMessages.list(sid).filter(m => m.role === 'user').length
  deliveries.recover(sid)
  assert.equal(agentMessages.list(sid).filter(m => m.role === 'user').length, before)
  let calls = 0
  const execute = async () => { calls++; return { mockJobId: 'simulated-only' } }
  const args = { tool: 'fake_generate', args: { n: 1 } }
  const result = await deliveries.tool(sid, 'tool-1', args, execute)
  assert.deepEqual(await deliveries.tool(sid, 'tool-1', args, execute), result)
  assert.equal(calls, 1)
  await assert.rejects(deliveries.tool(sid, 'tool-1', {}, execute), /冲突/)
  await assert.rejects(deliveries.tool(sid, 'unknown', args, async () => { calls++; await new Promise((r) => setTimeout(r, 1)); throw Error('Connection lost after submission') }))
  await assert.rejects(deliveries.tool(sid, 'unknown', args, execute), /禁止重复执行/)
  assert.equal(calls, 2)
  await assert.rejects(deliveries.tool(sid, 'scope:call1', args, async () => { await new Promise((r) => setTimeout(r, 1)); throw Error('unknown') }))
  await assert.rejects(deliveries.tool(sid, 'scope:call2', args, execute), /禁止换调用ID重试/)
  assert.equal(calls, 2)
  // Two legitimately concurrent paid/read tools must both start, while the
  // watchdog stays in tool phase until the last one finishes.
  const deferred = () => {
    let resolve!: () => void
    const promise = new Promise<void>(r => { resolve = r })
    return { promise, resolve }
  }
  const phases: boolean[] = []
  deliveries.onToolPhase = (_, active) => { phases.push(active) }
  const firstGate = deferred(), secondGate = deferred()
  let parallelCalls = 0
  const first = deliveries.tool(sid, 'parallel:first', args, async () => {
    parallelCalls++; await firstGate.promise; return { group: 1 }
  })
  const second = deliveries.tool(sid, 'parallel:second', args, async () => {
    parallelCalls++; await secondGate.promise; return { group: 2 }
  })
  assert.equal(parallelCalls, 2, 'Healthy concurrent calls must both enter execution')
  await assert.rejects(deliveries.tool(sid, 'parallel:first', args, execute), /禁止重复执行/)
  firstGate.resolve(); await first
  assert.deepEqual(phases, [true], 'One completed sibling must not end tool phase')
  secondGate.resolve(); await second
  assert.deepEqual(phases, [true, false])
  assert.deepEqual(await deliveries.tool(sid, 'parallel:second', args, execute), { group: 2 })
  assert.equal(calls, 2, 'A completed receipt replays without charging/executing again')

  // Once one sibling fails ambiguously, remaining active work can finish but
  // cannot hide that failure from subsequent calls in the same request.
  const survivorGate = deferred()
  const survivor = deliveries.tool(sid, 'mixed:survivor', args, async () => {
    await survivorGate.promise; return { ok: true }
  })
  await assert.rejects(deliveries.tool(sid, 'mixed:failed', args, async () => { await new Promise((r) => setTimeout(r, 1)); throw Error('lost reply') }), /结果未确认/)
  await assert.rejects(deliveries.tool(sid, 'mixed:later', args, execute), /禁止换调用ID重试/)
  survivorGate.resolve(); await survivor
  await assert.rejects(deliveries.tool(sid, 'mixed:later', args, execute), /禁止换调用ID重试/)
  assert.deepEqual(phases, [true, false, true, false])
  // Persisted orphan from a prior process must never be accepted as live work.
  db.prepare('INSERT INTO agent_tool_delivery VALUES (?,?,?,?,?,?)').run(sid, 'restart:old', 'hash', 'started', null, Date.now())
  await assert.rejects(deliveries.tool(sid, 'restart:new', args, execute), /禁止换调用ID重试/)
  const otherSid = agentSessions.create('delivery-test', film.id).id
  await deliveries.tool(otherSid, 'restart:new', args, execute)
  assert.equal(calls, 3, 'Unknown receipts block only their own session/request')
  deliveries.onToolPhase = null
  const approval = deliveries.approve(sid, args, 'v1')
  assert.equal(deliveries.approval(sid, approval, args, 'v1'), true)
  assert.equal(deliveries.approval(sid, approval, args, 'v2'), false)
  assert.equal(deliveries.approval(sid, approval, {}, 'v1'), false)
  assert.equal(deliveries.approvals(sid).length, 1)
  assert.equal(deliveries.claim(sid, 'confirm:' + approval, 'confirm', args, 'v1'), 'new')
  assert.equal(deliveries.claim(sid, 'confirm:' + approval, 'confirm', args, 'v1'), 'replay')
  assert.equal(deliveries.approvals(sid).length, 0)
  console.log('✓ 持久指令、并行执行与相位、回执重放、同ID去重、异常/重启遗留拦截、会话隔离；真实生成 0')
} finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
