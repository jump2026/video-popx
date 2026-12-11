/** Real Chromium rendering on a disposable server; injected failure events, no generation. */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { failCardOf } from '../src/domain/failure.ts'
import { jobErrorMessage } from '../src/gateway/client.ts'
const dir = mkdtempSync('/tmp/popxtv-hell-ui-')
const port = Number(process.env.AGENT_FAILURE_UI_PORT || 3298)
const base = `http://127.0.0.1:${port}`
let server!: ReturnType<typeof spawn>, chrome!: ReturnType<typeof spawn>, ws!: WebSocket
const findings: any[] = [], requests: any[] = []
let phase = 'skills-capsule', id = 0
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>()
async function startServer() {
  server = spawn(process.execPath, ['--env-file-if-exists=.env', 'scripts/hell-fault-server.ts'], {
    env: { ...process.env, DATA_DIR: dir, HOST: '0.0.0.0', PORT: String(port), HELL_EMPTY_SKILL: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  server.stdout?.on('data', (x) => appendFileSync(join(dir, 'server.log'), x))
  server.stderr?.on('data', (x) => appendFileSync(join(dir, 'server.log'), x))
  for (let i = 0; i < 60; i++) {
    if (server.exitCode != null) throw new Error('Fixture server failed')
    try { await fetch(base); return } catch { await delay(100) }
  }
  throw new Error('Server not ready')
}
async function stopServer() {
  if (server?.exitCode == null) { const done = new Promise((r) => server.once('exit', r)); server.kill('SIGKILL'); await done }
}
function cdp(method: string, params: any = {}): Promise<any> {
  const n = ++id
  return new Promise((resolve, reject) => { pending.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params })) })
}
async function evaluate(expression: string) {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result?.value
}
console.log(`RESULT_DIR=${dir}`)
try {
  await startServer()
  const fixture = JSON.parse(readFileSync(join(dir, 'fixture.json'), 'utf8'))
  const profile = join(dir, 'chromium')
  chrome = spawn('chromium', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' })
  let chromePort = ''
  for (let i = 0; i < 60; i++) {
    try { chromePort = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]!; break } catch { await delay(100) }
  }
  const targets = await (await fetch(`http://127.0.0.1:${chromePort}/json/list`)).json() as any[]
  ws = new WebSocket(targets.find((x) => x.type === 'page').webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r, { once: true }))
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(String(e.data))
    if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p?.reject(new Error(m.error.message)) : p?.resolve(m.result) }
    if (m.method === 'Network.requestWillBeSent' && m.params.request.url.includes('/api/agent/'))
      requests.push({ at: Date.now(), phase, method: m.params.request.method, url: m.params.request.url, body: m.params.request.postData })
    if (m.method === 'Runtime.exceptionThrown') findings.push({ phase, browserError: m.params.exceptionDetails.text })
  })
  await cdp('Network.enable'); await cdp('Runtime.enable'); await cdp('Page.enable')
  await cdp('Network.setCookie', { name: 'pop_sid', value: fixture.cookie, url: base })
  await cdp('Page.navigate', { url: `${base}/canvas?film=${fixture.filmId}` })
  for (let i = 0; i < 80; i++) { if (await evaluate(`typeof window.agtOpen === 'function'`)) break; await delay(100) }
  await delay(500)
  await evaluate(`document.querySelector('#welcome.on .go .btn')?.click()` )
  await delay(200)
  await evaluate(`agtToggle()` )
  await evaluate('agtLS(AGT_SETUP, "1")')
  await evaluate('agtOpen(' + JSON.stringify(fixture.sessions[0].id) + ')')
  await evaluate("agtMsgs = [{k:'u',text:'把 X 改为橙色'}]; agtEvent({type:'tool',tool:'apply_ops'}); agtEvent({type:'result',tool:'apply_ops',failed:true,message:'画布修改未保存，尚未提交生成'}); agtDraw()")
  await delay(200)
  const live = await evaluate("document.querySelector('#agt .a-log').innerText")
  assert.match(live, /画布修改未保存，尚未提交生成/)
  assert.doesNotMatch(live, /已完成画布改动|调用ID|台账/)
  writeFileSync(join(dir, 'failure-live.png'), Buffer.from((await cdp('Page.captureScreenshot', {format:'png'})).data, 'base64'))
  const rows = [{role:'user',text:'把 X 改为橙色'}, {role:'tool',text:'apply_ops（未完成）'}, {role:'tool',text:'run_node（出错：禁止换调用ID重试）'}]
  await evaluate('agtMsgs = agtReplay(' + JSON.stringify(rows) + '); agtDraw()')
  await delay(200)
  const replay = await evaluate("document.querySelector('#agt .a-log').innerText")
  assert.match(replay, /画布改动未完成/)
  assert.match(replay, /素材生成未完成/)
  assert.doesNotMatch(replay, /已完成画布改动|已完成素材生成|调用ID|台账/)
  assert.equal(await evaluate('agtMsgs.filter(m => m.err).length'), 2)
  writeFileSync(join(dir, 'failure-replay.png'), Buffer.from((await cdp('Page.captureScreenshot', {format:'png'})).data, 'base64'))
  const storyboardFailure = '分镜表未写入：资产名“主舞B·麻花辣耳机”不存在；库里是“主舞B·麻花辫耳机”。'
  await evaluate('agtMsgs = [{k:"u",text:"写分镜"}]; agtEvent({type:"tool",tool:"write_storyboard"}); agtEvent(' + JSON.stringify({type:'result',tool:'write_storyboard',failed:true,message:storyboardFailure}) + '); agtDraw()')
  assert.ok((await evaluate("document.querySelector('#agt .a-log').innerText")).includes(storyboardFailure))
  await evaluate('agtMsgs = agtReplay(' + JSON.stringify([{role:'user',text:'写分镜'}, {role:'tool',text:'write_storyboard（未完成）',failureMessage:storyboardFailure}]) + '); agtDraw()')
  assert.ok((await evaluate("document.querySelector('#agt .a-log').innerText")).includes(storyboardFailure))
  assert.equal(await evaluate('agtMsgs.filter(m => m.err).length'), 1)
  writeFileSync(join(dir, 'storyboard-failure-replay.png'), Buffer.from((await cdp('Page.captureScreenshot', {format:'png'})).data, 'base64'))
  const rejection = jobErrorMessage({ error: 'preupload video_url to asset library failed: ' + 'metadata '.repeat(70)
    + 'The request failed because the input video may be related to copyright restrictions.' } as any)
  const failureCard = failCardOf(rejection)
  await evaluate('data.nodeFails = {...data.nodeFails, "failure-fixture": ' + JSON.stringify(failureCard)
    + '}; failDlg({id:"failure-fixture"})')
  assert.equal(await evaluate('document.querySelector("#dlgT").textContent'), '参考视频未通过审核')
  assert.match(await evaluate('document.querySelector("#dlgB").innerText'), /参考视频素材未通过上游版权审核/)
  await evaluate('document.querySelector("#dlgB details").open = true')
  assert.match(await evaluate('document.querySelector("#dlgB").innerText'), /copyright restrictions/)
  writeFileSync(join(dir, 'generation-failure-detail.png'), Buffer.from((await cdp('Page.captureScreenshot', {format:'png'})).data, 'base64'))
  assert.equal(findings.length, 0)
  console.log('PASS: real Chromium live failure + historical replay + generation copyright detail; no paid generation')
} catch (error) { findings.push({ phase, fatal: String(error) }); console.error(String(error)); process.exitCode = 1 }
finally {
  writeFileSync(join(dir, 'browser-results.json'), JSON.stringify({ findings, requests }, null, 2))
  ws?.close(); chrome?.kill('SIGTERM'); await stopServer()
  console.log(`COMPLETE ${dir}`)
}
