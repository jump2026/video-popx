/** Real Chromium + HTTP/SQLite check for the two official director Skills. */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const dir = mkdtempSync('/tmp/popxtv-hell-ui-director-skills-')
const port = Number(process.env.DIRECTOR_SKILLS_UI_PORT || 3199)
const base = `http://127.0.0.1:${port}`
let server: ReturnType<typeof spawn> | undefined
let chrome: ReturnType<typeof spawn> | undefined
let ws: WebSocket | undefined
let seq = 0
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()

function cdp(method: string, params: any = {}): Promise<any> {
  const id = ++seq
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws!.send(JSON.stringify({ id, method, params }))
  })
}
async function evaluate(expression: string): Promise<any> {
  const out = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text)
  return out.result?.value
}
async function waitFor(fn: () => Promise<boolean>, ms = 20_000, label = 'browser state') {
  const started = Date.now()
  while (Date.now() - started < ms) {
    if (await fn()) return
    await delay(100)
  }
  throw new Error('timeout waiting for ' + label)
}
async function startServer() {
  server = spawn(process.execPath, ['--env-file-if-exists=.env', 'scripts/hell-fault-server.ts'], {
    env: { ...process.env, DATA_DIR: dir, HOST: '0.0.0.0', PORT: String(port), HELL_EMPTY_SKILL: '1' },
    stdio: 'ignore',
  })
  for (let i = 0; i < 100; i++) {
    try { await fetch(base); return } catch { await delay(100) }
  }
  throw new Error('fixture server did not start')
}
async function stop() {
  ws?.close()
  chrome?.kill('SIGTERM')
  if (server && server.exitCode == null) {
    server.kill('SIGKILL')
    await new Promise<void>((resolve) => server!.once('exit', () => resolve()))
  }
}

try {
  await startServer()
  const fixture = JSON.parse(readFileSync(join(dir, 'fixture.json'), 'utf8')) as { cookie: string; sessions: { id: string }[]; filmId: string }
  const targetSession = fixture.sessions[1]!
  const profile = join(dir, 'chromium')
  chrome = spawn('chromium', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' })
  let debugPort = ''
  for (let i = 0; i < 100; i++) {
    try { debugPort = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]!; break } catch { await delay(100) }
  }
  assert.ok(debugPort, 'Chromium remote debugging did not start')
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json() as any[]
  ws = new WebSocket(targets.find((x) => x.type === 'page').webSocketDebuggerUrl)
  await new Promise<void>((resolve) => ws!.addEventListener('open', () => resolve(), { once: true }))
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (!message.id) return
    const p = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) p?.reject(new Error(message.error.message))
    else p?.resolve(message.result)
  })
  await cdp('Runtime.enable')
  await cdp('Page.enable')
  await cdp('Network.setCookie', { name: 'pop_sid', value: fixture.cookie, url: base })
  await cdp('Page.navigate', { url: `${base}/canvas?film=${fixture.filmId}` })
  await waitFor(async () => Boolean(await evaluate('typeof window.agtOpen === "function"')), 20_000, 'canvas')
  await evaluate('agtToggle()')
  await delay(500)
  await evaluate('agtLS(AGT_SETUP, "1"); agtOpen(' + JSON.stringify(targetSession.id) + ')')
  await waitFor(async () => Boolean(await evaluate('agtS && agtS.id === ' + JSON.stringify(targetSession.id))), 20_000, 'session open')
  await evaluate("agtTogglePop('skill'); agtSkLoad(true)")
  await waitFor(async () => Number(await evaluate('document.querySelectorAll("#agtSkBd .row").length')) > 0, 20_000, 'skill rows')
  const rows = await evaluate('[...document.querySelectorAll("#agtSkBd .row")].map(x=>({id:x.dataset.id,name:x.querySelector("b")?.textContent||x.textContent}))')
  assert.deepEqual(rows.filter((x: any) => x.id.startsWith('builtin-')).slice(0, 2).map((x: any) => x.name), ['HELL GRIND', 'CULLY HILL BOYS'])
  await evaluate("document.querySelector('#agtSkBd .row[data-id=builtin-film-director]').click()")
  await waitFor(async () => Number(await evaluate('agtSkChips.length')) === 1, 20_000, 'HELL pending chip')
  await evaluate("agtTogglePop('skill'); agtSkLoad(true)")
  await evaluate("document.querySelector('#agtSkBd .row[data-id=builtin-cully-hill-boys-director]').click()")
  await waitFor(async () => Number(await evaluate('agtSkChips.length')) === 2, 20_000, 'Cully pending chip')
  assert.deepEqual(await evaluate('agtSkChips.map(x=>x.id)'), ['builtin-film-director', 'builtin-cully-hill-boys-director'])
  await evaluate("agtSetVal('按三个朋友的城市动作喜剧方法检查追逐镜头，不生成素材'); agtSend()")
  await waitFor(async () => Number(await evaluate('(agtS.guidanceSkills||[]).length')) === 2, 20_000, 'session director enable')
  await waitFor(async () => (await evaluate('agtRun')) === null, 30_000)
  await delay(300)
  const state = await (await fetch(`${base}/api/agent/sessions/${targetSession.id}`, { headers: { cookie: `pop_sid=${fixture.cookie}` } })).json() as any
  assert.deepEqual(state.session.guidanceSkills.map((x: any) => x.id), ['builtin-film-director', 'builtin-cully-hill-boys-director'])
  await cdp('Page.reload')
  await delay(1_000)
  await evaluate('agtOpen(' + JSON.stringify(targetSession.id) + ')')
  assert.deepEqual(await evaluate('(agtS.guidanceSkills||[]).map(x=>x.id)'), ['builtin-film-director', 'builtin-cully-hill-boys-director'])
  const requestLog = readFileSync(join(dir, 'requests.jsonl'), 'utf8')
  assert.match(requestLog, /官方指导型 Skill/)
  assert.match(requestLog, /群像动作喜剧/)
  console.log('PASS: canvas lists HELL GRIND then CULLY HILL BOYS; both persist, enter the model request, and survive reload')
  console.log(`RESULT_DIR=${dir}`)
} catch (error) {
  console.error(String(error))
  process.exitCode = 1
} finally {
  await stop()
}
