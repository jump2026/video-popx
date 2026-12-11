import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:net'
const probe = createServer(); await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r)); const port = (probe.address() as any).port; await new Promise<void>((r) => probe.close(() => r()))
const dir = mkdtempSync('/tmp/popxtv-hell-ui-'), skill = join(dir, 'installed'), project = join(dir, 'project'); mkdirSync(skill); mkdirSync(project)
const base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['--env-file-if-exists=.env', 'scripts/hell-fault-server.ts'], { env: { ...process.env, DATA_DIR: dir, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore' })
async function run(args: string[]) { const p = spawn(process.execPath, args, { cwd: project, env: { ...process.env, POPXTV_CONFIG_DIR: join(dir, 'config') }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', (x) => { out += x }); p.stderr.on('data', (x) => { out += x }); return new Promise<{ code: number | null; out: string }>((r) => p.on('exit', (code) => r({ code, out }))) }
try {
 for (let i = 0; i < 100; i++) { try { if ((await fetch(base)).ok) break } catch {} await new Promise((r) => setTimeout(r, 100)) }
 const fixture = JSON.parse(readFileSync(join(dir, 'fixture.json'), 'utf8'))
 const issued = await fetch(base + '/api/tokens', { method: 'POST', headers: { cookie: 'pop_sid=' + fixture.cookie } }); const { token } = await issued.json() as any
 assert.ok(token)
 const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' }
 const bootstrap = await fetch(base + '/skill.install.md', { headers }); assert.equal(bootstrap.status, 200); writeFileSync(join(skill, 'SKILL.md'), await bootstrap.text())
 const script = await fetch(base + '/cli/install.mjs'); assert.equal(script.status, 200); const installer = join(dir, 'installer.mjs'); writeFileSync(installer, await script.text())
 const installed = await run([installer, '--skill-dir', skill]); assert.equal(installed.code, 0, installed.out)
 const cli = join(skill, 'scripts/popxtv.mjs')
 const d = await run([cli, 'doctor']); assert.equal(d.code, 0, d.out); assert.ok(d.out.includes('"updateRequired":false'))
 const bind = await run([cli, 'project', 'use', fixture.filmId]); assert.equal(bind.code, 0, bind.out)
 const enable = await run([cli, 'guidance', 'enable', 'film-director']); assert.equal(enable.code, 0, enable.out)
 const gs = await run([cli, 'guidance', 'show', '--task', 'video']); assert.equal(gs.code, 0, gs.out); assert.ok(gs.out.includes('HELL GRIND'))
 const graph = await fetch(base + '/api/films/' + fixture.filmId + '/graph', { method: 'POST', headers, body: JSON.stringify({ ops: [{ op: 'addNode', node: { id: 'remote-test-image', type: 'image', name: '模拟', params: { prompt: '只报价不生成' } } }] }) }); assert.ok(graph.ok, await graph.text())
 const q = await run([cli, 'batch', 'remote-test-image']); assert.equal(q.code, 0, q.out); assert.ok(q.out.includes('quote'))
 assert.ok(!existsSync(join(project, '.popxtv/jobs.json')), 'Quote-only must not create an authorized generation queue')
 const missing = await fetch(base + '/api/films/' + fixture.filmId + '/batch-quote', { method: 'POST', headers, body: JSON.stringify({ nodeIds: ['missing'] }) }); assert.equal(missing.status, 404)
 const unauthorized = await fetch(base + '/api/films/' + fixture.filmId + '/batch-quote', { method: 'POST', body: '{}' }); assert.equal(unauthorized.status, 401)
 assert.ok(!readFileSync(join(skill, 'SKILL.md'), 'utf8').includes(token))
 console.log(JSON.stringify({ passed: true, realHTTPInstall: true, versionMatches: true, hellRead: true, quoteOnly: true, authChecked: true, realGenerations: 0 }))
} finally { server.kill('SIGKILL'); await new Promise<void>((r) => server.exitCode !== null || server.signalCode ? r() : server.once('exit', () => r())); rmSync(dir, { recursive: true, force: true }) }
