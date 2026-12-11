/** Real Chromium + real HTTP/DB/recovery; only model responses are deterministic fixtures. */
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir = mkdtempSync('/tmp/popxtv-hell-ui-')
const port = Number(process.env.HELL_UI_PORT || 3197)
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
async function pollDone(session: string, cookie: string, timeout = 35000) {
  const t = Date.now()
  while (Date.now() - t < timeout) {
    const r = await fetch(`${base}/api/agent/sessions/${session}`, { headers: { cookie: `pop_sid=${cookie}` } })
    const d = await r.json() as any
    if (d.session?.status !== 'running') return d
    await delay(250)
  }
  throw new Error('Session completion timeout')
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
  const actor = fixture.sessions[0], other = fixture.sessions[1]
  await evaluate('agtLS(AGT_SETUP, "1")')
  await evaluate('agtOpen(' + JSON.stringify(actor.id) + ')')
  await evaluate("agtTogglePop('skill'); agtSkLoad(true)")
  await evaluate("document.querySelector('#agtSkBd .row[data-id=builtin-film-director]').click()")
  const position = async (selector: string) => evaluate('(() => { const e=document.querySelector(' + JSON.stringify(selector) + '), input=document.querySelector("#agtIn"), log=document.querySelector("#agt .a-log");if(!e)throw Error("missing skill capsule");const r=e.getBoundingClientRect(), i=input.getBoundingClientRect(), l=log.getBoundingClientRect();return {foot:!!e.closest(".a-foot"),top:r.top,bottom:r.bottom,inputTop:i.top,logBottom:l.bottom,count:document.querySelectorAll(' + JSON.stringify(selector) + ').length};})()')
  const pendingPosition = await position('#agtCtx .a-chip.sk')
  assert.ok(pendingPosition.foot && pendingPosition.bottom <= pendingPosition.inputTop && pendingPosition.top >= pendingPosition.logBottom)
  // 第一次发送会先弹「确认 Agent 设置」（agtSend 里那道），这条测的不是它，先确认掉（10-15：漏了这句，这道闸一直卡在这儿）
  await evaluate("agtLS(agtSetupKey(), '1'); agtSetVal('检查当前画布，不生成任何素材'); agtSend()")
  await delay(700)
  const runningPosition = await position('#agtGuides')
  assert.ok(runningPosition.foot && runningPosition.bottom <= runningPosition.inputTop && runningPosition.top >= runningPosition.logBottom)
  assert.equal(runningPosition.count, 1)
  assert.equal(await evaluate('agtSkChips.length'), 0)
  await pollDone(actor.id, fixture.cookie)
  await delay(1000)
  const donePosition = await position('#agtGuides')
  assert.ok(donePosition.foot)
  await evaluate("agtMsgs.unshift({k:'a',text:'历史消息 '.repeat(2000)});agtLogDraw();document.querySelector('#agt .a-log').scrollTop=0")
  const scrolledPosition = await position('#agtGuides')
  assert.equal(scrolledPosition.top, donePosition.top)
  await cdp('Page.reload');await delay(1700)
  await evaluate('agtOpen(' + JSON.stringify(actor.id) + ')')
  assert.ok((await position('#agtGuides')).foot)
  await evaluate('agtOpen(' + JSON.stringify(other.id) + ')')
  assert.equal(await evaluate('document.querySelectorAll("#agtGuides").length'), 0)
  await evaluate('agtOpen(' + JSON.stringify(actor.id) + ')')
  assert.ok((await position('#agtGuides')).foot)
  await evaluate("agtSetVal('移除后也要保留的草稿')")
  await evaluate("agtGuideOff('builtin-film-director')")
  assert.equal(await evaluate('document.querySelectorAll("#agtGuides").length'), 0)
  assert.equal(await evaluate('agtVal()'), '移除后也要保留的草稿')
  await evaluate('agtOpen(' + JSON.stringify(other.id) + ')')
  await evaluate('agtOpen(' + JSON.stringify(actor.id) + ')')
  assert.equal(await evaluate('document.querySelectorAll("#agtGuides").length'), 0)
  // Failed persistence restores the capsule and keeps draft text.
  await evaluate("agtS.guidanceSkills=[{id:'builtin-film-director',name:'HELL GRIND'}];agtDraw();window.savedGuideFetch=window.fetch;window.fetch=async(p,...args)=>{if(args[0]?.method==='PATCH')return new Response(JSON.stringify({error:'模拟保存失败'}),{status:400,headers:{'content-type':'application/json'}});return savedGuideFetch(p,...args)};agtSetVal('失败恢复草稿');agtGuideOff('builtin-film-director')")
  await delay(200)
  assert.ok((await position('#agtGuides')).foot)
  assert.equal(await evaluate('agtVal()'), '失败恢复草稿')
  await evaluate('window.fetch=savedGuideFetch')
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
  await delay(400)
  const narrow = await position('#agtGuides')
  assert.ok(narrow.foot && narrow.bottom <= narrow.inputTop)
  writeFileSync(join(dir,'skills-narrow.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
  await cdp('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false})
  await delay(400)
  writeFileSync(join(dir,'skills-desktop.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
  // 10-15 起文字型 Skill 也常驻会话（用户：「没关就是默认都在」）：挂 MiniMax 那条发一句 → 右上角那排出现、跑完还在、刷新还在；
  // 再挂一位导演 → 打头报个数 2；点那条的 × → 只剩导演，历史里留「已关闭 Skill」
  phase = 'text-skill-capsule'
  const MM = 'builtin-minimax-3d-animation-short-generator'
  /* MiniMax H3 那几条官方 Skill 的文件不随本仓分发（许可只允许部分地区）；没上架就往这个临时库塞一条同 id 的文字型顶上，验的是胶囊逻辑 */
  {
    process.env.DATA_DIR = dir
    const { skills } = await import('../src/db/index.ts')
    if (!skills.get(MM)) skills.create({ id: MM, slug: 'minimax-3d-animation-short-generator', ownerSub: null, kind: 'text', graph: [], guidance: null, visibility: 'public', builtin: 1,
      name: 'MiniMax H3 · 测试用', blurb: '', scenario: '', needs: '', yields: '', category: '通用技能', output: 'video', prompt: '# 测试用\n照这条 Skill 做。', params: {}, cover: '' } as never)
  }
  await evaluate('agtOpen(' + JSON.stringify(actor.id) + ')')
  await delay(300)
  await evaluate("agtTogglePop('skill'); agtSkLoad(true)")
  await evaluate("document.querySelector('#agtSkBd .row[data-id=" + MM + "]').click()")
  await evaluate("agtSetVal('按这条做一支短片，先别生成'); agtSend()")
  await delay(500)
  assert.equal(await evaluate('document.querySelectorAll("#agtGuides .a-guide.tx").length'), 1, '发出去就在右上角（服务端还没登记时靠本地待登记那份）')
  await pollDone(actor.id, fixture.cookie)
  await delay(1000)
  const txName = await evaluate('(document.querySelector("#agtGuides .a-guide.tx .open span")||{}).textContent')
  assert.ok(String(txName).includes('MiniMax H3'), '跑完一轮还在：' + txName)
  assert.equal(await evaluate('agtSkChips.length'), 0, '输入框上的芯片清了（挪到右上角）')
  await cdp('Page.reload'); await delay(1700)
  await evaluate('agtOpen(' + JSON.stringify(actor.id) + ')')
  await delay(500)
  assert.equal(await evaluate('document.querySelectorAll("#agtGuides .a-guide.tx").length'), 1, '刷新之后还在（服务端记着）')
  await evaluate("agtTogglePop('skill'); agtSkLoad(true)")
  await evaluate("document.querySelector('#agtSkBd .row[data-id=builtin-film-director]').click()")
  await evaluate("agtSetVal('再加一位导演'); agtSend()")
  await pollDone(actor.id, fixture.cookie)
  await delay(1000)
  assert.equal(await evaluate('(document.querySelector("#agtGuides .a-guides-n")||{}).textContent'), '2', '两条：打头报个数')
  writeFileSync(join(dir, 'skills-text-capsule.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  await evaluate('document.querySelector("#agtGuides .a-guide.tx .off").click()')
  await delay(800)
  assert.equal(await evaluate('document.querySelectorAll("#agtGuides .a-guide.tx").length'), 0, '点 × 关掉')
  assert.equal(await evaluate('document.querySelectorAll("#agtGuides .a-guide").length'), 1, '导演还在')
  const afterOff = await (await fetch(`${base}/api/agent/sessions/${actor.id}`, { headers: { cookie: `pop_sid=${fixture.cookie}` } })).json() as any
  assert.deepEqual((afterOff.session?.guidanceSkills || []).map((x: any) => x.id), ['builtin-film-director'], '服务端也只剩导演')
  await evaluate("agtGuideOff('builtin-film-director')")
  await delay(500)
  console.log('PASS: pending/send/running/finished/scroll/reload/session switch/removal/failure rollback/narrow screen; capsule stays above composer; text skills persist (send/finish/reload/count/close); no paid model calls')
} catch (error) { findings.push({ phase, fatal: String(error) }); console.error(String(error)); process.exitCode = 1 }
finally {
  writeFileSync(join(dir, 'browser-results.json'), JSON.stringify({ findings, requests }, null, 2))
  ws?.close(); chrome?.kill('SIGTERM'); await stopServer()
  console.log(`COMPLETE ${dir}`)
}
