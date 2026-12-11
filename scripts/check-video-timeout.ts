/** 仅使用 /tmp 数据库；不监听、不联网、不读取 .env、不启动应用。 */
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-video-timeout-'))
process.env.DATA_DIR = dir
const configured = process.env.VIDEO_TIMEOUT_FIXTURE === '1'
if (!configured) process.env.VIDEO_GENERATION_TIMEOUT_MINUTES = '60'
const nativeFetch = globalThis.fetch
let requests = 0
globalThis.fetch = async () => { requests++; throw new Error('超时巡检不得发起网络请求') }
const {db, films, nodes, artifacts} = await import('../src/db/index.ts')
const {expireStale, giveUpOf} = await import('../src/domain/run.ts')
const {failCard} = await import('../src/domain/failure.ts')
const {config} = await import('../src/config.ts')
const nativeNow = Date.now
const now = nativeNow()
Date.now = () => now
try {
  if (configured) {
    assert.equal(giveUpOf('video').ms, config.videoGenerationTimeoutMinutes * 60000)
    assert.equal(giveUpOf('video').label, config.videoGenerationTimeoutMinutes + ' 分钟')
    const film = films.create({title: '环境配置实际巡检'})
    const node = nodes.create(film.id, {type: 'video', name: 'configured'})
    const a = artifacts.create({filmId: film.id, nodeId: node.id, kind: 'video', model: 'fixture', prompt: 'fixture', params: {aiChannel: 'popxtv'}})
    artifacts.patch(a.id, {status: 'running', jobId: 'pj_configured'})
    db.prepare('UPDATE artifacts SET createdAt=? WHERE id=?').run(now - config.videoGenerationTimeoutMinutes * 60000 + 1, a.id)
    assert.equal(expireStale(film.id), 0, '未到配置时限不得提前标记超时')
    assert.equal(artifacts.get(a.id)!.status, 'running')
    db.prepare('UPDATE artifacts SET createdAt=? WHERE id=?').run(now - config.videoGenerationTimeoutMinutes * 60000 - 1, a.id)
    assert.equal(expireStale(film.id), 1)
    assert.equal(artifacts.get(a.id)!.status, 'failed')
    assert.match(artifacts.get(a.id)!.error!, new RegExp('超过 ' + config.videoGenerationTimeoutMinutes + ' 分钟上限'))
    assert.equal(requests, 0)
    console.log('CONFIG:' + config.videoGenerationTimeoutMinutes)
  } else {
  assert.deepEqual(giveUpOf('video'), {ms: 60 * 60000, label: '60 分钟'})
  assert.equal(giveUpOf('image').ms, 15 * 60000)
  assert.equal(giveUpOf('audio').ms, 24 * 60 * 60000)
  const film = films.create({title: '视频等待超时回归'})
  const fixture = (name: string, kind: 'video' | 'image' | 'audio', minutes: number, source: boolean) => {
    const node = nodes.create(film.id, {type: kind, name})
    const jobId = (source ? 'pj_' : 'fixture_') + name
    const params = source ? {aiChannel: 'popxtv', sourceRequestId: 'req_fixture', sourceBillingState: 'reserved'} : {}
    const a = artifacts.create({filmId: film.id, nodeId: node.id, kind, model: 'fixture', prompt: 'fixture', params})
    artifacts.patch(a.id, {status: 'running', jobId})
    db.prepare('UPDATE artifacts SET createdAt=? WHERE id=?').run(now - minutes * 60000, a.id)
    nodes.update(node.id, {data: {run: {status: 'running', artifactId: a.id, jobId, points: null, message: null, at: now}}})
    return artifacts.get(a.id)!
  }
  const young = fixture('young', 'video', 59, true)
  const boundary = fixture('boundary', 'video', 60, true)
  const over = fixture('over', 'video', 61, true)
  const historical = fixture('historical', 'video', 300, true)
  const custom = fixture('custom', 'video', 61, false)
  const prefix = fixture('prefix', 'video', 61, true)
  artifacts.mergeParams(prefix.id, {aiChannel: 'custom'})
  const audio = fixture('audio', 'audio', 61, false)
  const image = fixture('image', 'image', 16, false)
  const beforeParams = JSON.stringify(historical.params)
  assert.equal(expireStale(film.id), 5)
  for (const a of [young, boundary, audio]) assert.equal(artifacts.get(a.id)!.status, 'running')
  for (const a of [over, historical, prefix]) {
    const expired = artifacts.get(a.id)!
    assert.equal(expired.status, 'failed')
    assert.equal(expired.jobId, a.jobId)
    assert.match(expired.error!, /本地等待超过 60 分钟上限/)
    assert.match(expired.error!, /本地超时不代表源站已取消或退款/)
    assert.doesNotMatch(expired.error!, /没有扣你的钱|已退回|直接重跑/)
    assert.equal(failCard(expired).retry, 'never')
    const run = nodes.get(a.nodeId!)!.data.run as {status: string; jobId: string}
    assert.equal(run.status, 'failed')
    assert.equal(run.jobId, a.jobId)
  }
  assert.equal(JSON.stringify(artifacts.get(historical.id)!.params), beforeParams, '源站账务和请求编号原样保留')
  assert.equal(artifacts.get(historical.id)!.refunded, false)
  assert.match(artifacts.get(custom.id)!.error!, /超过 60 分钟上限/)
  assert.match(artifacts.get(image.id)!.error!, /超过 15 分钟上限/)
  assert.equal(db.prepare('SELECT count(*) n FROM credit_ledger').get()!.n, 0)
  assert.equal(expireStale(film.id), 0, '重复巡检幂等')
  assert.equal(requests, 0, '不取消、不重发、不触发源站退款')
  for (const raw of [undefined, '', '90', ' 120 ', '1', '1440', '0', '-1', '1.5', 'Infinity', 'invalid', '1441']) {
    const env: NodeJS.ProcessEnv = {...process.env, DATA_DIR: join(dir, 'config-' + (raw ?? 'unset')), VIDEO_TIMEOUT_FIXTURE: '1'}
    if (raw === undefined) delete env.VIDEO_GENERATION_TIMEOUT_MINUTES
    else env.VIDEO_GENERATION_TIMEOUT_MINUTES = raw
    const value = Number(raw)
    const expected = raw?.trim() && /^\d+$/.test(raw.trim()) && value >= 1 && value <= 1440 ? value : 60
    const stdout = execFileSync(process.execPath, [import.meta.filename], {env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']})
    assert.ok(stdout.trim().split('\n').includes('CONFIG:' + expected), '环境配置及实际巡检：' + String(raw))
  }
  console.log('PASS 视频60分钟边界、300分钟历史任务、图片15分钟/音频24小时不变、源站任务号与账务保留、禁止自动重试、无网络和本地账务变动；仅/tmp')
  console.log('PASS 环境配置1/90/120/1440分钟、缺省及无效值回退、短于图片15分钟的实际超时处理')
  }
} finally {
  Date.now = nativeNow
  globalThis.fetch = nativeFetch
  db.close()
  rmSync(dir, {recursive: true, force: true})
}
