import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'

/**
 * Stage 2 regression for the director command protocol.
 *
 * This intentionally exercises both layers:
 *   - applyDirectorCommands: every supported local command and deep isolation;
 *   - graph/applyOps + HTTP: sibling data preservation, atomic rollback and
 *     optimistic revision behavior under concurrent requests.
 */

const dir = mkdtempSync(`${tmpdir()}/popx-director-stage2-`)
process.env.DATA_DIR = dir
process.env.HOST = '127.0.0.1'
process.env.PORT = String(27000 + Math.floor(Math.random() * 1000))
delete process.env.LLM_API_KEY

const { applyDirectorCommands } = await import('../src/domain/director-commands.ts')
const { users, sessions, films, nodes } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')

const sceneFixture = () => ({
  version: 1,
  sceneId: 'stage2-scene',
  revision: 0,
  duration: 8,
  ratio: '16:9',
  environment: {
    sky: '#102030',
    ground: true,
    grid: true,
    groundHeight: 0.25,
    groundOpacity: 0.85,
    gridSnap: 0.5,
    panoramaRotation: 12,
  },
  paths: [{
    id: 'path-main',
    name: '主运动路径',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    points: [
      { position: [0, 0, 0], mode: 'vertex' },
      { position: [0, 0, 4], mode: 'vertex' },
    ],
  }],
  shots: [{ id: 'shot-1', cameraId: 'cam-main', url: 'uploads/reference.png' }],
  appliedDrafts: ['draft-stage2'],
  objects: [
    {
      id: 'group-main', kind: 'group', name: '主组',
      position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
    },
    {
      id: 'cam-main', kind: 'camera', name: '主机位',
      position: [0, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1],
      target: [0, 1, 0], fov: 50, keys: [],
    },
    {
      id: 'cam-alt', kind: 'camera', name: '备用机位',
      position: [3, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1],
      target: [0, 1, 0], fov: 55, keys: [],
    },
    {
      id: 'actor-main', kind: 'character', name: '主角', parent: 'group-main',
      position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], track: true,
      keys: [{ id: 'key-1', time: 0, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pose: 'idle' }],
      motionClips: [{ id: 'clip-1', motion: 'walk', start: 0, end: 1, speed: 1 }],
    },
    {
      id: 'actor-alt', kind: 'character', name: '配角',
      position: [2, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], track: true,
      keys: [], motionClips: [],
    },
    {
      id: 'prop-main', kind: 'prop', name: '道具',
      position: [1, 0, 1], rotation: [0, 0, 0], scale: [1, 1, 1],
      asset: 'uploads/prop.glb',
    },
  ],
})

const rootSubtrees = ['environment', 'paths', 'shots', 'appliedDrafts'] as const
const clone = <T>(value: T): T => structuredClone(value)
const objectById = (s: any, id: string) => s.objects.find((o: any) => o.id === id)
const without = (value: any, fields: string[]) => {
  const copy = clone(value)
  for (const field of fields) delete copy[field]
  return copy
}

function assertRootSubtreesUnchanged(before: any, after: any): void {
  for (const key of rootSubtrees) {
    assert.deepEqual(after[key], before[key], `非目标场景字段 ${key} 被局部命令修改`)
  }
}

function assertOtherObjectsUnchanged(before: any, after: any, targetId?: string): void {
  for (const prior of before.objects) {
    if (prior.id === targetId) continue
    assert.deepEqual(objectById(after, prior.id), prior, `非目标对象 ${prior.id} 被局部命令修改`)
  }
}

function assertRevision(before: any, after: any): void {
  assert.equal(after.revision, before.revision + 1)
  assert.equal(after.sceneId, before.sceneId, '局部修改不得重写稳定 sceneId')
}

let scene: any = sceneFixture()

// addObject: all original objects and all scene-level subtrees remain intact.
{
  const before = clone(scene)
  scene = applyDirectorCommands(scene, {
    baseRevision: before.revision,
    commands: [{ type: 'addObject', object: {
      id: 'prop-new', kind: 'prop', name: '新增道具',
      position: [4, 0, 2], rotation: [0, 0, 0], scale: [1, 1, 1],
      asset: 'uploads/new-prop.glb', color: '#abcdef',
    } }],
  })
  assertRevision(before, scene)
  assertRootSubtreesUnchanged(before, scene)
  assertOtherObjectsUnchanged(before, scene)
  assert.equal(objectById(scene, 'prop-new').name, '新增道具')
}

// modifyObject: only explicitly named fields on the target may change.
{
  const before = clone(scene)
  scene = applyDirectorCommands(scene, {
    baseRevision: before.revision,
    commands: [{ type: 'modifyObject', target: 'prop-new', changes: {
      name: '新增道具改名', position: [4, 0, 3], color: '#fedcba',
    } }],
  })
  assertRevision(before, scene)
  assertRootSubtreesUnchanged(before, scene)
  assertOtherObjectsUnchanged(before, scene, 'prop-new')
  assert.deepEqual(without(objectById(scene, 'prop-new'), ['name', 'position', 'color']), without(objectById(before, 'prop-new'), ['name', 'position', 'color']))
  assert.equal(objectById(scene, 'prop-new').color, '#fedcba')
}

// addKeyframe: prior keys and every object other than actor-main are untouched.
{
  const before = clone(scene)
  scene = applyDirectorCommands(scene, {
    baseRevision: before.revision,
    commands: [{ type: 'addKeyframe', target: 'actor-main', keyframe: {
      id: 'key-2', time: 2, position: [0, 0, 0], rotation: [0, 15, 0], scale: [1, 1, 1], pose: 'wave',
    } }],
  })
  assertRevision(before, scene)
  assertRootSubtreesUnchanged(before, scene)
  assertOtherObjectsUnchanged(before, scene, 'actor-main')
  assert.deepEqual(objectById(scene, 'actor-main').keys.filter((k: any) => k.id !== 'key-2'), objectById(before, 'actor-main').keys)
  assert.equal(objectById(scene, 'actor-main').keys.at(-1).id, 'key-2')
}

// modifyKeyframe: only one keyframe's allowed fields change.
{
  const before = clone(scene)
  scene = applyDirectorCommands(scene, {
    baseRevision: before.revision,
    commands: [{ type: 'modifyKeyframe', target: 'actor-main', keyframeId: 'key-2', changes: {
      time: 2.5, pose: 'run', joints: { leftArm: 20 },
    } }],
  })
  assertRevision(before, scene)
  assertRootSubtreesUnchanged(before, scene)
  assertOtherObjectsUnchanged(before, scene, 'actor-main')
  const beforeActor = objectById(before, 'actor-main'), afterActor = objectById(scene, 'actor-main')
  assert.deepEqual(afterActor.keys.filter((k: any) => k.id !== 'key-2'), beforeActor.keys.filter((k: any) => k.id !== 'key-2'))
  assert.deepEqual(without(afterActor, ['keys']), without(beforeActor, ['keys']))
  assert.deepEqual(objectById(scene, 'actor-main').keys.find((k: any) => k.id === 'key-2').joints, { leftArm: 20 })
}

// removeKeyframe: only the selected key is removed; stable key-1 remains.
{
  const before = clone(scene)
  scene = applyDirectorCommands(scene, {
    baseRevision: before.revision,
    commands: [{ type: 'removeKeyframe', target: 'actor-main', keyframeId: 'key-2' }],
  })
  assertRevision(before, scene)
  assertRootSubtreesUnchanged(before, scene)
  assertOtherObjectsUnchanged(before, scene, 'actor-main')
  assert.deepEqual(objectById(scene, 'actor-main').keys, [{ id: 'key-1', time: 0, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pose: 'idle' }])
}

// addMotionClip, modifyMotionClip and removeMotionClip.
{
  const before = clone(scene)
  scene = applyDirectorCommands(scene, {
    baseRevision: before.revision,
    commands: [{ type: 'addMotionClip', target: 'actor-main', clip: { id: 'clip-2', motion: 'run', start: 2, end: 4, speed: 1 } }],
  })
  assertRevision(before, scene)
  assertRootSubtreesUnchanged(before, scene)
  assertOtherObjectsUnchanged(before, scene, 'actor-main')
  assert.deepEqual(objectById(scene, 'actor-main').motionClips.filter((c: any) => c.id !== 'clip-2'), objectById(before, 'actor-main').motionClips)

  const modifiedBefore = clone(scene)
  scene = applyDirectorCommands(scene, {
    baseRevision: modifiedBefore.revision,
    commands: [{ type: 'modifyMotionClip', target: 'actor-main', clipId: 'clip-2', changes: { end: 5, speed: 1.25 } }],
  })
  assertRevision(modifiedBefore, scene)
  assertRootSubtreesUnchanged(modifiedBefore, scene)
  assertOtherObjectsUnchanged(modifiedBefore, scene, 'actor-main')
  assert.deepEqual(objectById(scene, 'actor-main').motionClips.filter((c: any) => c.id !== 'clip-2'), objectById(modifiedBefore, 'actor-main').motionClips.filter((c: any) => c.id !== 'clip-2'))
  assert.deepEqual(without(objectById(scene, 'actor-main'), ['motionClips']), without(objectById(modifiedBefore, 'actor-main'), ['motionClips']))

  const removedBefore = clone(scene)
  scene = applyDirectorCommands(scene, {
    baseRevision: removedBefore.revision,
    commands: [{ type: 'removeMotionClip', target: 'actor-main', clipId: 'clip-2' }],
  })
  assertRevision(removedBefore, scene)
  assertRootSubtreesUnchanged(removedBefore, scene)
  assertOtherObjectsUnchanged(removedBefore, scene, 'actor-main')
  assert.deepEqual(objectById(scene, 'actor-main').motionClips, [{ id: 'clip-1', motion: 'walk', start: 0, end: 1, speed: 1 }])
}

// modifyShot: only camera fields explicitly requested are changed.
{
  const before = clone(scene)
  scene = applyDirectorCommands(scene, {
    baseRevision: before.revision,
    commands: [{ type: 'modifyShot', target: 'cam-main', changes: { fov: 42, position: [0, 1.5, 5] } }],
  })
  assertRevision(before, scene)
  assertRootSubtreesUnchanged(before, scene)
  assertOtherObjectsUnchanged(before, scene, 'cam-main')
  assert.deepEqual(without(objectById(scene, 'cam-main'), ['fov', 'position']), without(objectById(before, 'cam-main'), ['fov', 'position']))
  assert.equal(objectById(scene, 'cam-main').fov, 42)
}

// Existing authored IDs are never regenerated while a batch is applied.
assert.equal(scene.sceneId, 'stage2-scene')
assert.equal(objectById(scene, 'actor-main').keys[0].id, 'key-1')
assert.equal(objectById(scene, 'actor-main').motionClips[0].id, 'clip-1')

// removeObject: all remaining objects and scene-level subtrees survive intact.
{
  const before = clone(scene)
  scene = applyDirectorCommands(scene, {
    baseRevision: before.revision,
    commands: [{ type: 'removeObject', target: 'prop-new' }],
  })
  assertRevision(before, scene)
  assertRootSubtreesUnchanged(before, scene)
  assertOtherObjectsUnchanged(before, scene, 'prop-new')
  assert.equal(objectById(scene, 'prop-new'), undefined)
}

// Atomic pure execution: an invalid second command cannot leak the first one.
{
  const before = clone(scene)
  assert.throws(() => applyDirectorCommands(scene, {
    baseRevision: scene.revision,
    commands: [
      { type: 'modifyShot', target: 'cam-main', changes: { fov: 38 } },
      { type: 'addMotionClip', target: 'actor-main', clip: { id: 'overlap', motion: 'wave', start: 0.5, end: 2, speed: 1 } },
    ],
  }), /不能重叠/)
  assert.deepEqual(scene, before, '失败批次不能泄漏已执行的前置命令')
}

// ---------------------------------------------------------------------------
// Graph persistence and HTTP optimistic concurrency.

const sub = 'director-stage2-test'
users.upsert({ sub, username: sub, name: '阶段 2 导演台测试', picture: '' }, '')
const sid = sessions.create(sub)
const film = films.create({ title: '阶段 2 导演命令验证', ownerSub: sub })
const directorId = 'director-stage2'
applyOps(film.id, [{ op: 'addNode', node: {
  id: directorId,
  type: 'director',
  name: '阶段 2 导演台',
  data: {
    directorScene: sceneFixture(),
    directorPreview: { camera: 'cam-main', frame: 12 },
    customSibling: { retained: true, nested: ['a', 'b'] },
  },
} }])
const canvas = nodes.get(directorId)!.canvasId
const initialNode = nodes.get(directorId)!
const initialData: any = clone(initialNode.data)
assert.equal(initialData.directorScene.revision, 0)

const firstBatch = {
  baseRevision: 0,
  commands: [{ type: 'modifyShot', target: 'cam-main', changes: { fov: 44 } }],
  explanation: '阶段 2 保留字段检查',
}
applyOps(film.id, [{ op: 'updateNode', id: directorId, patch: { data: { directorCommands: firstBatch } } }], { canvasId: canvas })
const firstSaved: any = nodes.get(directorId)!.data
assert.equal(firstSaved.directorScene.revision, 1)
assert.equal(firstSaved.directorScene.objects.find((o: any) => o.id === 'cam-main').fov, 44)
assert.deepEqual(firstSaved.directorScene.environment, initialData.directorScene.environment)
assert.deepEqual(firstSaved.directorScene.paths, initialData.directorScene.paths)
assert.deepEqual(firstSaved.directorScene.shots, initialData.directorScene.shots)
assert.deepEqual(firstSaved.directorScene.appliedDrafts, initialData.directorScene.appliedDrafts)
assert.deepEqual(firstSaved.directorPreview, initialData.directorPreview, 'directorPreview 兄弟字段被局部命令覆盖')
assert.deepEqual(firstSaved.customSibling, initialData.customSibling, '自定义 data 兄弟字段被局部命令覆盖')
assert.equal(Object.hasOwn(firstSaved, 'directorCommands'), false, 'directorCommands 不得落库')
assert.equal(Object.hasOwn(firstSaved, 'directorExpectedRevision'), false, 'directorExpectedRevision 不得落库')
assert.equal(firstSaved.directorRevision, 1)

// A failing graph batch rolls back the complete node data, including the
// attempted camera change and the attempted motion clip.
const beforeFailed = clone(nodes.get(directorId)!.data)
assert.throws(() => applyOps(film.id, [{ op: 'updateNode', id: directorId, patch: { data: { directorCommands: {
  baseRevision: 1,
  commands: [
    { type: 'modifyShot', target: 'cam-main', changes: { fov: 35 } },
    { type: 'addMotionClip', target: 'actor-main', clip: { id: 'bad-overlap', motion: 'run', start: 0.5, end: 2, speed: 1 } },
  ],
} } } }], { canvasId: canvas }), /不能重叠/)
assert.deepEqual(nodes.get(directorId)!.data, beforeFailed, 'graph 失败批次没有原子回滚')

const port = Number(process.env.PORT)
const base = `http://127.0.0.1:${port}`
const server = spawn(process.execPath, ['src/server.ts'], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
server.stdout.resume()
server.stderr.resume()

try {
  let ready = false
  for (let i = 0; i < 100; i++) {
    try {
      const response = await fetch(base)
      if (response.status) { ready = true; break }
    } catch { /* wait for local server */ }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.ok(ready, '阶段 2 HTTP 测试服务未启动')

  const headers = { cookie: `pop_sid=${sid}`, 'content-type': 'application/json' }
  const post = (body: unknown) => fetch(`${base}/api/films/${film.id}/graph`, {
    method: 'POST', headers, body: JSON.stringify({ ...(body as object), canvasId: canvas }),
  })

  const editValidation = await fetch(`${base}/api/director-edits`, {
    method: 'POST', headers,
    body: JSON.stringify({ nodeId: directorId, requestId: 'stage2-edit-check', prompt: '只改镜头', scope: 'invalid' }),
  })
  assert.equal(editValidation.status, 400, await editValidation.text())

  // Complete scene saves also consume the expected revision and must strip
  // the transport-only directorExpectedRevision field before persistence.
  const completeScene = clone(firstSaved.directorScene)
  completeScene.revision = 2
  const complete = await post({ ops: [{ op: 'updateNode', id: directorId, patch: { data: {
    directorScene: completeScene,
    directorExpectedRevision: 1,
  } } }] })
  assert.equal(complete.status, 200, await complete.clone().text())
  const completeSaved: any = nodes.get(directorId)!.data
  assert.equal(completeSaved.directorScene.revision, 2)
  assert.equal(completeSaved.directorRevision, 2)
  assert.equal(Object.hasOwn(completeSaved, 'directorExpectedRevision'), false, 'directorExpectedRevision 不得落库')
  assert.deepEqual(completeSaved.directorPreview, initialData.directorPreview)
  assert.deepEqual(completeSaved.customSibling, initialData.customSibling)

  const concurrent = [35, 60].map((fov) => post({ ops: [{ op: 'updateNode', id: directorId, patch: { data: { directorCommands: {
    baseRevision: 2,
    commands: [{ type: 'modifyShot', target: 'cam-main', changes: { fov } }],
  } } } }] }))
  const responses = await Promise.all(concurrent)
  const statuses = responses.map((response) => response.status).sort((a, b) => a - b)
  assert.deepEqual(statuses, [200, 400], '同一 baseRevision 的并发请求必须只有一个成功')
  const concurrentNode: any = nodes.get(directorId)!.data.directorScene
  assert.equal(concurrentNode.revision, 3)
  assert.ok([35, 60].includes(concurrentNode.objects.find((o: any) => o.id === 'cam-main').fov))
  assert.deepEqual(nodes.get(directorId)!.data.directorPreview, initialData.directorPreview)
  assert.deepEqual(nodes.get(directorId)!.data.customSibling, initialData.customSibling)

  // The stale response cannot alter the winning request's scene.
  const stale = await post({ ops: [{ op: 'updateNode', id: directorId, patch: { data: { directorCommands: {
    baseRevision: 2,
    commands: [{ type: 'modifyShot', target: 'cam-main', changes: { fov: 70 } }],
  } } } }] })
  assert.equal(stale.status, 400)
  assert.equal((nodes.get(directorId)!.data.directorScene as any).revision, 3)

  console.log(`PASS: Stage 2 director command isolation, all command types, stable IDs, atomic rollback and concurrent revision guard; ${dir}`)
} finally {
  server.kill()
}
