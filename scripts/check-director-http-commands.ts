import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'

const dir = mkdtempSync(`${tmpdir()}/popx-director-http-`)
process.env.DATA_DIR = dir
process.env.HOST = '127.0.0.1'
process.env.PORT = String(26000 + Math.floor(Math.random() * 1000))
delete process.env.LLM_API_KEY

const { users, sessions, films, nodes } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')

users.upsert({ sub: 'director-http-test', username: 'director-http-test', name: 'HTTP 测试', picture: '' }, '')
const sid = sessions.create('director-http-test')
const film = films.create({ title: 'HTTP 导演命令验证', ownerSub: 'director-http-test' })
const scene = {
  version: 1,
  sceneId: 'http-stage1',
  revision: 0,
  duration: 6,
  ratio: '16:9',
  environment: { sky: '#060608', ground: true, grid: true },
  objects: [
    { id: 'cam', kind: 'camera', name: '机位', position: [0, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] },
    { id: 'actor', kind: 'character', name: '角色', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], track: true, keys: [], motionClips: [] },
  ],
}
applyOps(film.id, [{ op: 'addNode', node: { id: 'director-http', type: 'director', name: 'HTTP 导演台', data: { directorScene: scene } } }])
const canvas = nodes.get('director-http')!.canvasId
const base = `http://127.0.0.1:${process.env.PORT}`
const server = spawn(process.execPath, ['src/server.ts'], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
// Keep the child pipes drained so a future startup/error log cannot block the test.
server.stdout.resume()
server.stderr.resume()

try {
  let ready = false
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base)).status) { ready = true; break } } catch { /* wait for the local server */ }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.ok(ready, '本地 HTTP 导演命令测试服务未启动')
  const headers = { cookie: `pop_sid=${sid}`, 'content-type': 'application/json' }
  const post = (body: unknown) => fetch(`${base}/api/films/${film.id}/graph`, {
    method: 'POST', headers, body: JSON.stringify({ ...(body as object), canvasId: canvas }),
  })
  let response = await post({ ops: [{ op: 'updateNode', id: 'director-http', patch: { data: { directorCommands: {
    baseRevision: 0,
    commands: [{ type: 'addMotionClip', target: 'actor', clip: { id: 'walk-1', motion: 'walk', start: 1, end: 4, speed: 1 } }],
  } } } }] })
  assert.equal(response.status, 200, await response.clone().text())
  let result = await response.json() as any
  let node = result.graph.nodes.find((item: any) => item.id === 'director-http')
  assert.equal(node.data.directorScene.revision, 1)
  assert.equal(node.data.directorScene.objects.find((item: any) => item.id === 'actor').motionClips[0].motion, 'walk')

  response = await post({ ops: [{ op: 'updateNode', id: 'director-http', patch: { data: { directorCommands: {
    baseRevision: 1,
    commands: [{ type: 'modifyMotionClip', target: 'actor', clipId: 'walk-1', changes: { start: 0.5, end: 4.5, speed: 1.25 } }],
  } } } }] })
  assert.equal(response.status, 200, await response.clone().text())
  result = await response.json() as any
  node = result.graph.nodes.find((item: any) => item.id === 'director-http')
  assert.equal(node.data.directorScene.revision, 2)
  const modifiedClip = node.data.directorScene.objects.find((item: any) => item.id === 'actor').motionClips[0]
  assert.deepEqual({ start: modifiedClip.start, end: modifiedClip.end, speed: modifiedClip.speed }, { start: 0.5, end: 4.5, speed: 1.25 })

  response = await post({ ops: [{ op: 'updateNode', id: 'director-http', patch: { data: { directorCommands: {
    baseRevision: 2,
    commands: [{ type: 'modifyShot', target: 'cam', changes: { fov: 38 } }],
  } } } }] })
  assert.equal(response.status, 200, await response.clone().text())
  result = await response.json() as any
  node = result.graph.nodes.find((item: any) => item.id === 'director-http')
  assert.equal(node.data.directorScene.revision, 3)
  assert.equal(node.data.directorScene.objects.find((item: any) => item.id === 'cam').fov, 38)

  response = await post({ ops: [{ op: 'updateNode', id: 'director-http', patch: { data: { directorCommands: {
    baseRevision: 0,
    commands: [{ type: 'modifyShot', target: 'cam', changes: { fov: 60 } }],
  } } } }] })
  assert.equal(response.status, 400)
  assert.match(await response.text(), /场景修订冲突|其他操作/)
  const afterStale: any = nodes.get('director-http')!.data.directorScene
  assert.equal(afterStale.revision, 3)
  assert.equal(afterStale.objects.find((item: any) => item.id === 'cam').fov, 38)
  assert.deepEqual(afterStale.objects.find((item: any) => item.id === 'actor').motionClips[0], {
    id: 'walk-1', motion: 'walk', start: 0.5, end: 4.5, speed: 1.25,
  })

  const beforeAtomic = structuredClone(afterStale)
  response = await post({ ops: [{ op: 'updateNode', id: 'director-http', patch: { data: { directorCommands: {
    baseRevision: 3,
    commands: [
      { type: 'modifyShot', target: 'cam', changes: { fov: 44 } },
      { type: 'addMotionClip', target: 'actor', clip: { id: 'overlap', motion: 'run', start: 2, end: 5, speed: 1 } },
    ],
  } } } }] })
  assert.equal(response.status, 400)
  assert.match(await response.text(), /不能重叠/)
  const afterAtomic: any = nodes.get('director-http')!.data.directorScene
  assert.deepEqual(afterAtomic, beforeAtomic)

  response = await post({ ops: [{ op: 'updateNode', id: 'director-http', patch: { data: { directorCommands: {
    baseRevision: 3,
    commands: [{ type: 'removeMotionClip', target: 'actor', clipId: 'walk-1' }],
  } } } }] })
  assert.equal(response.status, 200, await response.clone().text())
  result = await response.json() as any
  node = result.graph.nodes.find((item: any) => item.id === 'director-http')
  assert.equal(node.data.directorScene.revision, 4)
  assert.deepEqual(node.data.directorScene.objects.find((item: any) => item.id === 'actor').motionClips, [])
  assert.equal(node.data.directorScene.objects.find((item: any) => item.id === 'cam').fov, 38)
  console.log(`PASS: HTTP director command add/modify/remove, stale revision and atomic overlap rejection; ${dir}`)
} finally {
  server.kill()
}
