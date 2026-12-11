/**
 * Regression for bounded Agent media lookup.
 *
 * list_media is read-only, but its result is copied into the next model input.
 * A 200-row library previously produced a ~29 KB function output and inflated
 * every subsequent turn. Verify filtering/pagination happen before
 * serialization and that the result remains bounded for a large library.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const dir = mkdtempSync(`${tmpdir()}/popxtv-agent-media-list-`)
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-test'
process.env.LLM_DEFAULT_API_KEY = 'local-test'

try {
  const { AGENT_TOOLS } = await import('../src/domain/agent.ts')
  const { users, films, agentSessions, mediaAssets, db } = await import('../src/db/index.ts')
  const tool = AGENT_TOOLS.find((t) => t.name === 'list_media')!
  assert.ok(tool, 'list_media must remain available')

  const user = users.upsert({ sub: 'media-list-test', username: 'media-list-test', name: '素材查询回归', picture: '' }, '')
  const film = films.create({ title: '素材查询回归', ownerSub: user.sub })
  const session = agentSessions.create(user.sub, film.id, '素材查询', 'gpt-5.6-sol', 'default')
  const ctx = { user, session, emit: () => {}, gate: () => ({ ok: true }), signal: new AbortController().signal }

  for (let i = 0; i < 120; i++) {
    mediaAssets.create({ kind: 'video', name: `参考舞 ${i}`, path: `uploads/video-${i}.mp4`, ownerSub: user.sub })
  }
  for (let i = 0; i < 80; i++) {
    mediaAssets.create({ kind: 'image', name: `定妆图 ${i}`, path: `uploads/image-${i}.png`, ownerSub: user.sub })
  }

  const all = await tool.run({ folderId: null, kind: null, query: null, limit: null, offset: null }, ctx as any) as Record<string, any>
  assert.equal(all.共计, 200)
  assert.equal(all.已返回, 50)
  assert.equal(all.是否截断, true)
  assert.equal(all.素材.length, 50)
  assert.ok(JSON.stringify(all).length < 20_000, 'bounded media result must stay below 20 KB')

  const videos = await tool.run({ folderId: null, kind: 'video', query: null, limit: 50, offset: 0 }, ctx as any) as Record<string, any>
  assert.equal(videos.共计, 120)
  assert.equal(videos.已返回, 50)
  assert.ok(videos.素材.every((m: any) => m.类型 === 'video'))

  const rare = await tool.run({ folderId: null, kind: 'video', query: '参考舞 119', limit: 50, offset: 0 }, ctx as any) as Record<string, any>
  assert.equal(rare.共计, 1)
  assert.equal(rare.已返回, 1)
  assert.equal(rare.是否截断, false)
  assert.equal(rare.素材[0].名字, '参考舞 119')

  const page = await tool.run({ folderId: null, kind: 'video', query: null, limit: 20, offset: 100 }, ctx as any) as Record<string, any>
  assert.equal(page.共计, 120)
  assert.equal(page.已返回, 20)
  assert.equal(page.素材.length, 20)
  console.log(`PASS: list_media filters/paginates before replay (all=${all.素材.length}/${all.共计}, bytes=${JSON.stringify(all).length})`)
  db.close()
} finally {
  rmSync(dir, { recursive: true, force: true })
}
