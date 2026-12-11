/**
 * 退避期那条附属行，在真 Chromium 里验三件事（不发任何生成请求）：
 *   1. `type:'wait'` **不覆盖**主文案 —— 2026-08-19 用户否掉的就是覆盖这件事；
 *   2. 它不被截断（被吃掉的正好是逃生门那半句）；
 *   3. 下一个真事件一来它就散，不会跟着挂到下一步头上。
 * 顺带验没有当前步时整条丢掉 —— 不为一句「在重试」凭空造一步。
 *
 * 2026-09-23 起跑动中那一行连同这句附属语都画在输入框上方、脸右边的 #agtLive（用户定的「只显示下面那个」），
 * 消息区里不画了；附属句也从「另起一行」变成同一行里主文案后面、暗一档、不跑流光。
 * 这条闸 09-19 写的时候还在消息区，10-11 才发现一直红着 —— 现在全部改成在 #agtLive 里验。
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir = mkdtempSync('/tmp/popxtv-hell-ui-wait-')  /* 前缀是 hell-fault-server.ts 的保命闸要的：它只肯往这个前缀的目录里建库 */
const port = Number(process.env.AGENT_WAIT_UI_PORT || 3301)
const base = `http://127.0.0.1:${port}`
let server!: ReturnType<typeof spawn>, chrome!: ReturnType<typeof spawn>, ws!: WebSocket
const findings: any[] = []
let id = 0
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
    if (m.method === 'Runtime.exceptionThrown') findings.push({ browserError: m.params.exceptionDetails.text })
  })
  await cdp('Network.enable'); await cdp('Runtime.enable'); await cdp('Page.enable')
  await cdp('Network.setCookie', { name: 'pop_sid', value: fixture.cookie, url: base })
  await cdp('Page.navigate', { url: `${base}/canvas?film=${fixture.filmId}` })
  for (let i = 0; i < 80; i++) { if (await evaluate(`typeof window.agtOpen === 'function'`)) break; await delay(100) }
  await delay(500)
  await evaluate(`document.querySelector('#welcome.on .go .btn')?.click()`)
  await delay(200)
  await evaluate('agtToggle()')
  await evaluate('agtLS(AGT_SETUP, "1")')
  await evaluate('agtOpen(' + JSON.stringify(fixture.sessions[0].id) + ')')

  const STEP = '正在分析执行结果…（第 3 步）'
  const WAIT = '正在继续处理当前步骤…'
  await evaluate(`agtRun = new AbortController(); agtMsgs = [{k:'u',text:'把片子做完'}]; agtDraw(); agtEvent({type:'status',message:${JSON.stringify(STEP)}})`)
  await delay(150)
  await evaluate(`agtEvent({type:'wait',message:${JSON.stringify(WAIT)}})`)
  await delay(200)

  const LIVE = "document.querySelector('#agtLive').innerText"
  const live = await evaluate(LIVE)
  assert.match(live, /正在分析执行结果/)       // 主文案还在 —— 这是这道闸的全部要点
  assert.match(live, /正在继续处理当前步骤/)
  const rows = await evaluate("agtMsgs.filter(m => m.k === 't').length")
  assert.equal(rows, 1, '没有多长出一行')
  assert.doesNotMatch(await evaluate("document.querySelector('#agt .a-log').innerText"), /正在分析执行结果/, '消息区不重复画跑动中那一行')

  /* 几何：附属句跟主文案同一行、在它后面，而且自己不被截断 */
  const geo = await evaluate(`(() => {
    const box = document.querySelector('#agtLive')
    const b = box.querySelector('b').getBoundingClientRect()
    const w = box.querySelector('.a-wait')
    const r = w.getBoundingClientRect()
    return { sameRow: Math.abs((r.top + r.bottom) / 2 - (b.top + b.bottom) / 2) < 4, after: r.left >= b.right - 1,
      clipped: w.scrollWidth > w.clientWidth + 1 || r.right > box.getBoundingClientRect().right + 1, mainW: Math.round(b.width) }
  })()`)
  assert.ok(geo.sameRow && geo.after, '附属句在主文案后面、同一行：' + JSON.stringify(geo))
  assert.equal(geo.clipped, false, '附属句不能被截断 —— 被吃掉的正好是逃生门那半句')
  assert.ok(geo.mainW > 0, '主文案没被附属句挤没')
  writeFileSync(join(dir, 'wait-line.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'))

  /* 下一个真事件一来就散 */
  await evaluate(`agtEvent({type:'tool',tool:'apply_ops'})`)
  await delay(150)
  const after = await evaluate(LIVE)
  assert.doesNotMatch(after, /正在继续处理当前步骤/)
  assert.equal(await evaluate('agtMsgs.filter(m => m.wait).length'), 0)

  /* 没有当前步时整条丢掉 */
  await evaluate(`agtMsgs = [{k:'u',text:'再来一次'}]; agtDraw(); agtEvent({type:'wait',message:${JSON.stringify(WAIT)}})`)
  await delay(150)
  assert.equal(await evaluate("agtMsgs.filter(m => m.k === 't').length"), 0, '不为一句「在重试」凭空造一步')

  // A streamed progress sentence may precede a long tool-argument stream. The
  // sentence must not erase all visible signs that this turn is still running.
  await evaluate(`agtRun = new AbortController(); agtMsgs = [{k:'u',text:'准备7张视频卡和中文提示词'}];
    agtEvent({type:'status',message:'正在思考与组织回复…'});
    agtEvent({type:'delta',message:'开始准备视频卡。'}); agtLogDraw()`)
  const activeSelector = '#agtLive b'
  assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(activeSelector)}).length`), 1)
  assert.match(await evaluate(LIVE), /正在回复/)
  assert.equal(await evaluate('agtMsgs.filter(m => m.k === "t").length'), 0, 'Fallback is display-only, not a synthetic tool')
  const animation = await evaluate(`getComputedStyle(document.querySelector('#agtLive b')).animationName`)
  assert.notEqual(animation, 'none', 'Execution text must retain the existing shimmer animation')
  await delay(1000)
  assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(activeSelector)}).length`), 1, 'Silence while building arguments retains the indicator')
  const beforeTime = await evaluate(`document.querySelector('#agtLive b').getAnimations()[0].currentTime`)
  for (let i = 0; i < 5; i++) {
    await evaluate(`agtEvent({type:'delta',message:'。'}); agtLogDraw()`)
    await delay(80)
  }
  const afterTime = await evaluate(`document.querySelector('#agtLive b').getAnimations()[0].currentTime`)
  assert.ok(afterTime > beforeTime + 200, 'Repeated streaming redraws must advance, not freeze, the shimmer')
  writeFileSync(join(dir, 'stream-executing.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  await evaluate(`agtEvent({type:'text',message:'开始准备视频卡。'}); agtEvent({type:'tool',tool:'apply_ops'})`)
  assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(activeSelector)}).length`), 1, 'Tool execution must not duplicate the fallback')
  assert.match(await evaluate(LIVE), /正在执行/, 'The running tool row takes over the live text')
  assert.equal(await evaluate("document.querySelectorAll('#agt .a-log .tl.run').length"), 0, 'Nothing running is drawn in the log')
  await evaluate(`agtEvent({type:'result',tool:'apply_ops',failed:true,message:'画布修改未保存，尚未提交生成'})`)
  assert.notEqual(await evaluate(LIVE), '', 'A recoverable tool result does not imply the turn stopped')
  await evaluate(`agtEvent({type:'status',message:'正在分析执行结果…'}); agtEvent({type:'delta',message:'补上素材连线。'}); agtLogDraw()`)
  assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(activeSelector)}).length`), 1)
  assert.equal(await evaluate('document.querySelector("#agtLive").closest(".a-task")'), null, 'Active status stays outside collapsed/error steps')
  for (const terminal of ['done', 'error', 'ask', 'confirm']) {
    await evaluate(`agtRun.liveDone = false; agtMsgs = [{k:'u',text:'任务'},{k:'a',text:'处理中'}];
      agtEvent({type:${JSON.stringify(terminal)},message:'结束',ask:{question:'继续吗？',blocking:true},confirm:{label:'确认',points:1}})`)
    assert.equal(await evaluate(LIVE), '', terminal + ' clears execution indicator')
  }
  await evaluate('agtRun = null; agtLogDraw()')

  assert.equal(findings.length, 0)
  console.log(`PASS: 退避附属行与持续执行状态；流式/静默/修正期间流光持续，工具不重复，结束/错误/待确认清除；动画 ${Math.round(beforeTime)}→${Math.round(afterTime)}ms`)
} catch (error) { findings.push({ fatal: String(error) }); console.error(String(error)); process.exitCode = 1 }
finally {
  writeFileSync(join(dir, 'browser-results.json'), JSON.stringify({ findings }, null, 2))
  ws?.close(); chrome?.kill('SIGTERM')
  if (server?.exitCode == null) { const done = new Promise((r) => server.once('exit', r)); server.kill('SIGKILL'); await done }
  console.log(`COMPLETE ${dir}`)
}
