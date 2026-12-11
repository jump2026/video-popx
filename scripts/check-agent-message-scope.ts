import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

process.env.DATA_DIR = mkdtempSync(tmpdir() + '/popx-agent-message-scope-')
const { users, films, agentSessions, agentMessages } = await import('../src/db/index.ts')
const { deliveries } = await import('../src/domain/agent-delivery.ts')

users.upsert({ sub: 'u', username: 'u', name: 'u', picture: '' }, 'u')
const a = films.create({ title: 'project-a', ownerSub: 'u' })
const b = films.create({ title: 'project-b', ownerSub: 'u' })
const session = agentSessions.create('u', a.id, 'scope')
const old = agentMessages.add(session.id, 'user', '只属于工程 A')
assert.equal(old.filmId, a.id)

// Switching a session must leave the old project rows intact while making all
// default history/display/fold calls resolve to the new project's rows.
agentSessions.patch(session.id, { filmId: b.id })
const current = agentMessages.add(session.id, 'assistant', '只属于工程 B')
assert.equal(current.filmId, b.id)
assert.deepEqual(agentMessages.list(session.id).map((m) => m.text), ['只属于工程 B'])
assert.deepEqual(agentMessages.list(session.id, a.id).map((m) => m.text), ['只属于工程 A'])

const page = agentMessages.displayPage(session.id, null, 20, 1000)
assert.deepEqual(page.items.map((m) => m.text), ['只属于工程 B'])
agentMessages.fold(session.id, current.seq)
assert.equal(agentMessages.list(session.id).find((m) => m.id === current.id)?.folded, 1)
assert.equal(agentMessages.list(session.id, a.id).find((m) => m.id === old.id)?.folded, 0)

// A request accepted before a project switch must not recover its file refs or
// recovery note into the new project.
const requestId = 'scope-recovery'
deliveries.claim(session.id, requestId, 'message', { text: '工程 A 的未完成指令', fileRefs: ['旧文件.md'], filmId: a.id }, 'check')
assert.equal(
  deliveries.check(session.id, requestId, 'message', { text: '工程 A 的未完成指令', fileRefs: ['旧文件.md'], filmId: b.id }),
  'replay',
)
const pending = deliveries.recoveryInputs(session.id)
assert.deepEqual(pending.fileRefs, [])
deliveries.recover(session.id)
assert.equal(agentMessages.list(session.id).some((m) => m.text.includes('系统恢复')), false)
assert.equal(agentMessages.list(session.id, a.id).some((m) => m.text.includes('工程 A 的未完成指令')), true)
console.log('PASS: agent messages stay isolated when a session switches projects')
