import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { remotePackage, remoteBootstrap } from '../src/web/remote-package.ts'
const dir = mkdtempSync(join(tmpdir(), 'popxtv-remote-')), skill = join(dir, 'skill'), cwd = join(dir, 'project')
mkdirSync(skill); mkdirSync(cwd)
let version = 'fixture-v1', corrupt = false, allDone = 0, active = 0, peak = 0, submits = 0
let ns: any[] = [], es: any[] = [], calls: string[] = [], authErrors = 0, lostResponse = false, rateLimited = false, quoted = 0
const token = 'fixture-private-token'
const server = createServer(async (req, res) => {
  const path = new URL(req.url!, base).pathname
  const send = (data: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
  if (path.startsWith('/api/') && req.headers.authorization !== 'Bearer ' + token) { authErrors++; return send({ error: 'unauthorized' }, 401) }
  if (path === '/cli/package.json') { const p = remotePackage(base, version); if (corrupt) p.files[0]!.sha256 = 'bad'; return send(p) }
  if (path === '/api/me') return send({ sub: 'fixture-user', skillVersion: version })
  if (path === '/api/uploads') { let bytes = 0; for await (const chunk of req) bytes += chunk.length; return send({ path: 'fixture-upload', bytes }) }
  if (path === '/api/export') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end('fixture-bytes') }
  if (path.startsWith('/api/skills/')) return send({ skill: { id: 'builtin-film-director', slug: 'film-director', name: 'HELL GRIND', kind: 'guidance', guidance: { revision: 3, modules: [{ id: 'core', tasks: ['always'], prompt: '核心规则' }, { id: 'image', tasks: ['image'], prompt: '图片规则' }, { id: 'video', tasks: ['video'], prompt: '视频规则' }] } } })
  if (path === '/api/films/film') return send({ film: { id: 'film' }, canvases: [{ id: 'canvas' }], graph: { nodes: ns, edges: es } })
  // 报价那一步 09-25 去掉了：CLI 再来问价就是回退
  if (path.endsWith('/batch-quote')) { quoted++; return send({ total: ns.length, quotes: ns.map((n) => ({ id: n.id, points: 1 })) }) }
  if (path.endsWith('/script-storyboard')) {
    let raw = ''; for await (const chunk of req) raw += chunk
    const b = JSON.parse(raw), script = ns.find((n) => n.id === path.split('/')[5])
    const made = (b.rowIds as string[]).map((rowId) => {
      const row = script.data.rows.find((r: any) => r.id === rowId)
      if (!row.imageNodeId) { row.imageNodeId = 'sb-' + rowId; ns.push({ id: row.imageNodeId, type: 'image', name: '分镜' + rowId, data: {}, params: { prompt: row.imageGenerationPrompt } }); es.push({ sourceId: script.id, targetId: row.imageNodeId }) }
      return row.imageNodeId
    })
    return send({ nodeIds: made, groupId: 'sb-group' })
  }
  if (path.endsWith('/run')) {
    if (rateLimited) { rateLimited = false; res.setHeader('retry-after', '1'); return send({ error: 'rate limit' }, 429) }
    const id = path.split('/')[5], n = ns.find((n) => n.id === id)
    if (!n) return send({ error: 'missing' }, 404)
    assert.ok(req.headers['idempotency-key']); calls.push(id!); submits++; active++; peak = Math.max(peak, active)
    n.data = { run: { status: 'running', at: Date.now() } }
    setTimeout(() => { active--; allDone++; n.data.run.status = 'done'; n.data.run.artifactId = 'fake-' + id; n.data.run.points = 2 }, 150)
    if (lostResponse) { lostResponse = false; req.socket.destroy(); return }
    return send({ accepted: true }, 202)
  }
  return send({ error: 'not found' }, 404)
})
let base = ''
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + (server.address() as any).port
const env = { ...process.env, POPXTV_CONFIG_DIR: join(dir, 'config') }
function start(argv: string[]) { const p = spawn(process.execPath, argv, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', (x) => { out += x }); p.stderr.on('data', (x) => { out += x }); const done = new Promise<{ code: number | null; out: string }>((r) => p.once('exit', (code) => r({ code, out }))); return { p, done, output: () => out } }
const cli = (...args: string[]) => start([join(skill, 'scripts/popxtv.mjs'), ...args]).done
const reset = (n = 6) => { ns = Array.from({ length: n }, (_, i) => ({ id: 'n' + i, type: 'image', name: '模拟' + i, data: {}, params: { prompt: 'mock' } })); es = []; peak = 0; calls = [] }
try {
 writeFileSync(join(skill, 'SKILL.md'), remoteBootstrap(base, token, version))
 const install = await start([resolve('src/remote/install.mjs').replace(resolve(cwd), ''), '--skill-dir', skill]).done
 assert.equal(install.code, 0, install.out)
 assert.ok(!readFileSync(join(skill, 'SKILL.md'), 'utf8').includes(token))
 const manifest = JSON.parse(readFileSync(join(skill, 'manifest.json'), 'utf8'))
 assert.ok(manifest.files.length > 20)
 const entryBytes = statSync(join(skill, 'SKILL.md')).size
 const profile = JSON.parse(readFileSync(join(skill, 'connection.json'), 'utf8')).profile
 assert.equal(statSync(profile).mode & 0o777, 0o600)
 reset()
 assert.equal((await cli('project', 'use', 'film', '--canvas', 'canvas')).code, 0)
 assert.equal((await cli('guidance', 'enable', 'film-director')).code, 0)
 const gs = await cli('guidance', 'show', '--task', 'video')
 assert.ok(gs.out.includes('核心规则') && gs.out.includes('视频规则') && !gs.out.includes('图片规则'))
 const doctor = await cli('doctor'); assert.ok(doctor.out.includes('HELL GRIND'))
 const compactDoctor = await cli('doctor', '--task', 'video'); assert.ok(compactDoctor.out.includes('视频规则') && !compactDoctor.out.includes('图片规则'))
 writeFileSync(join(cwd, 'fixture.bin'), 'fixture-bytes')
 const upload = await cli('upload', join(cwd, 'fixture.bin')); assert.equal(upload.code, 0, upload.out); assert.ok(upload.out.includes('fixture-upload'))
 const download = await cli('download', '/api/export', '--output', join(cwd, 'download.bin')); assert.equal(download.code, 0, download.out)
 assert.equal(readFileSync(join(cwd, 'download.bin'), 'utf8'), 'fixture-bytes')
 writeFileSync(join(skill, 'user-note.txt'), '保留')
 const projectBefore = readFileSync(join(cwd, '.popxtv/project.json'), 'utf8')
 version = 'fixture-v2'
 assert.equal((await cli('update')).code, 0)
 assert.equal(readFileSync(join(cwd, '.popxtv/project.json'), 'utf8'), projectBefore)
 assert.ok(existsSync(join(skill, 'user-note.txt')))
 corrupt = true; const bad = await cli('update'); assert.notEqual(bad.code, 0); corrupt = false
 assert.equal(JSON.parse(readFileSync(join(skill, 'manifest.json'), 'utf8')).version, version)
 const peaks: Record<string, number> = {}
 for (const mode of ['1', '3', '5', 'all']) {
   reset(); const result = await cli('batch', ...ns.map((n) => n.id), '--concurrency', mode, '--yes')
   assert.equal(result.code, 0, result.out); assert.equal(calls.length, 6); assert.equal(new Set(calls).size, 6)
   assert.equal(peak, mode === 'all' ? 6 : Number(mode)); peaks[mode] = peak
 }
 reset(2); es = [{ sourceId: 'n0', targetId: 'n1' }]
 assert.equal((await cli('batch', 'n0', 'n1', '--concurrency', 'all', '--yes')).code, 0)
 assert.equal(peak, 1)
 // 不带 --yes 直接提交，出完回报实扣点数
 reset(2)
 const direct = await cli('batch', 'n0', 'n1'); assert.equal(direct.code, 0, direct.out); assert.equal(calls.length, 2)
 assert.ok(direct.out.includes('"points":2') && direct.out.includes('"event":"finished","jobId"') && direct.out.includes('"points":4'), direct.out)
 // 脚本卡：建分镜组 → 逐张跑；没点名行时已经出过图的那镜不重跑
 reset(0)
 ns.push({ id: 'sc', type: 'script', name: '脚本', data: { rows: [{ id: 'r1', imageGenerationPrompt: 'a' }, { id: 'r2', imageGenerationPrompt: 'b', imageNodeId: 'old' }] }, params: {} })
 ns.push({ id: 'old', type: 'image', name: '旧图', data: { run: { status: 'done', at: 1, points: 2 } }, params: {} })
 const shown = await cli('script', 'show', 'sc'); assert.equal(shown.code, 0, shown.out); assert.ok(shown.out.includes('"rows"'))
 const sb = await cli('script', 'storyboard', 'sc'); assert.equal(sb.code, 0, sb.out)
 assert.deepEqual(calls, ['sb-r1'], 'storyboard runs only the row without an image'); assert.ok(sb.out.includes('"skipped":["old"]'), sb.out)
 writeFileSync(join(cwd, 'rows.json'), JSON.stringify({ rowIds: ['r2'] }))
 calls = []; const named = await cli('script', 'storyboard', 'sc', '--input-file', join(cwd, 'rows.json')); assert.equal(named.code, 0, named.out)
 assert.deepEqual(calls, ['old'], 'a named row is an explicit rerun')
 assert.notEqual((await cli('script', 'storyboard', 'n-missing')).code, 0)
 reset(1); rateLimited = true
 const afterLimit = await cli('batch', 'n0', '--yes'); assert.equal(afterLimit.code, 0, afterLimit.out); assert.equal(calls.length, 1, '429 waits then submits only one actual order')
 reset(3); lostResponse = true
 const processRun = start([join(skill, 'scripts/popxtv.mjs'), 'batch', 'n0', 'n1', 'n2', '--yes'])
 for (let i = 0; i < 100 && !processRun.output().includes('submission'); i++) await new Promise((r) => setTimeout(r, 20))
 processRun.p.kill('SIGKILL'); await processRun.done
 const ids = JSON.parse(readFileSync(join(cwd, '.popxtv/jobs.json'), 'utf8')); const jobId = ids.at(-1)
 await new Promise((r) => setTimeout(r, 200))
 const before = submits, resumed = await cli('resume', jobId)
 assert.equal(resumed.code, 0, resumed.out); assert.equal(submits, before, 'Resume must not resubmit any accepted/ambiguous task')
 assert.ok(resumed.out.includes('finished'))
 assert.equal(authErrors, 0)
 assert.equal(quoted, 0, 'CLI must not ask for a quote before submitting')
 assert.ok(!install.out.includes(token) && !resumed.out.includes(token))
 console.log(JSON.stringify({ passed: true, entryBytes, files: manifest.files.length, concurrency: peaks, dependencyPeak: 1, upgradePreservedState: true, corruptPackageRejected: true, crashResumeNoDuplicates: true, noQuoteStep: true, scriptStoryboard: true, fakeCompleted: allDone, realGenerations: 0 }))
} finally { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }) }
