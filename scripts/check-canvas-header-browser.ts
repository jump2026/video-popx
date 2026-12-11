/** Real Chromium rendering on a disposable server; injected failure events, no generation. */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir = mkdtempSync('/tmp/popxtv-hell-ui-')
const port = Number(process.env.HEADER_UI_PORT || 3299)
const base = `http://127.0.0.1:${port}`
let server!: ReturnType<typeof spawn>, chrome!: ReturnType<typeof spawn>, ws!: WebSocket
const findings: any[] = [], requests: any[] = []
let phase = 'canvas-header', id = 0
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
  await cdp('Network.enable'); await cdp('Runtime.enable'); await cdp('Page.enable'); await cdp('Emulation.setFocusEmulationEnabled',{enabled:true}); await cdp('Page.bringToFront')
  await cdp('Network.setCookie', { name: 'pop_sid', value: fixture.cookie, url: base })
  await cdp('Page.navigate', { url: `${base}/canvas?film=${fixture.filmId}` })
  for (let i = 0; i < 80; i++) { if (await evaluate(`typeof window.agtOpen === 'function'`)) break; await delay(100) }
  await delay(500)
  await evaluate(`document.querySelector('#welcome.on .go .btn')?.click()` )
  await delay(200)
  await evaluate(`agtToggle()` )
  const request = async (path: string, method='GET', body?: unknown) => {
    const r = await fetch(base+'/api'+path,{method,headers:{cookie:'pop_sid='+fixture.cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
    const d = await r.json() as any; assert.ok(r.ok,JSON.stringify(d));return d
  }
  await evaluate("if(agtOn())agtToggle()")
  writeFileSync(join(dir,'before.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
  await evaluate("var e=document.querySelector('#projectTitle'); e.focus(); e.value='跨界抗巨'; e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))")
  await delay(500)
  assert.equal((await request('/films/'+fixture.filmId)).film.title,'跨界抗巨')
  assert.equal(await evaluate("document.querySelector('#dlg').open"),false)
  await evaluate("var e=document.querySelector('#projectTitle'); e.focus();e.value='不应保存';e.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  assert.equal(await evaluate("document.querySelector('#projectTitle').value"),'跨界抗巨')
  await evaluate("var e=document.querySelector('#projectTitle'); e.focus();e.value='';e.blur()")
  assert.equal(await evaluate("document.querySelector('#projectTitle').value"),'跨界抗巨')
  await evaluate("var e=document.querySelector('#projectTitle'); e.focus();e.value='编辑中不被轮询覆盖';render()")
  assert.equal(await evaluate("document.querySelector('#projectTitle').value"),'编辑中不被轮询覆盖')
  await evaluate("document.querySelector('#projectTitle').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  await evaluate("window.headerFetch=window.fetch;window.fetch=(u,o)=>String(u).includes('/api/films/')&&o?.method==='PATCH'?Promise.resolve(new Response(JSON.stringify({error:'模拟保存失败'}),{status:400})):headerFetch(u,o);var e=document.querySelector('#projectTitle');e.focus();e.value='失败不保存';e.blur()")
  await delay(300)
  assert.equal(await evaluate("document.querySelector('#projectTitle').value"),'跨界抗巨')
  await evaluate('window.fetch=headerFetch')
  await evaluate("document.querySelector('#cvBtn').click();document.querySelector('.cv-more').click()")
  assert.equal(await evaluate("document.querySelector('.cv-actions [data-action=delete]').disabled"),true)
  const geometry=await evaluate("JSON.stringify(['.pl-mark','#projectTitle','#cvBtn','#cvPop','.cv-actions'].map(s=>{var e=document.querySelector(s),r=e.getBoundingClientRect();return {selector:s,x:r.x,y:r.y,width:r.width,height:r.height}}))")
  console.log('geometry',geometry)
  writeFileSync(join(dir,'header-menu.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
  await evaluate("document.querySelector('.cv-actions [data-action=rename]').click();var e=document.querySelector('.cv-row input');e.value='主画布';e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))")
  await delay(300)
  assert.equal((await request('/films/'+fixture.filmId+'/canvases')).canvases[0].name,'主画布')
  await evaluate("document.querySelector('#cvAdd').click();document.querySelector('.cv-row input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  assert.equal(await evaluate("document.querySelectorAll('.cv-row').length"),1)
  await evaluate("document.querySelector('.cv-more').click();document.querySelector('.cv-actions [data-action=copy]').click()")
  await delay(600)
  const canvases=(await request('/films/'+fixture.filmId+'/canvases')).canvases
  assert.equal(canvases.length,2)
  assert.equal(canvases[1].name,'主画布 - 副本')
  assert.equal(await evaluate('canvasId'),canvases[1].id)
  await evaluate("document.querySelector('#cvBtn').click();document.querySelector('.cv-more').click();window.headerOpen=window.open;window.open=(u)=>{window.openedCanvas=u};document.querySelector('.cv-actions [data-action=open]').click()")
  assert.equal(new URL(await evaluate('openedCanvas')).searchParams.get('canvas'),canvases[0].id)
  await evaluate('window.open=headerOpen;cvOpen(false)')
  await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.pl-orbit')).animationName"),'none')
  await cdp('Emulation.setEmulatedMedia',{features:[]})
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.pl-orbit')).animationName"),'pl-orbit-breathe')
  await delay(500)
  await evaluate("document.querySelectorAll('#toasts>*').forEach(e=>e.remove()); document.documentElement.classList.add('light')")
  writeFileSync(join(dir,'header-light.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
  await delay(300)
  await evaluate("document.documentElement.classList.remove('light')")
  await delay(300)
  writeFileSync(join(dir,'header-dark.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
  await cdp('Page.navigate',{url:base+'/canvas?film='+fixture.filmId+'&canvas='+canvases[0].id})
  for(let i=0;i<80;i++){try{if(await evaluate('typeof data!=="undefined"&&data?.film?.id==='+JSON.stringify(fixture.filmId)))break}catch{}await delay(100)}
  assert.equal(await evaluate('canvasId'),canvases[0].id)
  assert.equal(await evaluate('projectTitle.value'),'跨界抗巨')
  await evaluate('if(agtOn())agtToggle()')
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
  await delay(300)
  assert.ok(await evaluate("document.querySelector('#cvBtn').getBoundingClientRect().right<innerWidth"))
  writeFileSync(join(dir,'header-mobile.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
  assert.equal(findings.length,0)
  console.log('PASS inline project rename, persistence, cancel, blank, polling, failed save, canvas menu, rename/copy/open, reduced motion, light/dark/mobile; no generation')
} catch (error) { findings.push({ phase, fatal: String(error) }); console.error(String(error)); process.exitCode = 1 }
finally {
  writeFileSync(join(dir, 'browser-results.json'), JSON.stringify({ findings, requests }, null, 2))
  ws?.close(); chrome?.kill('SIGTERM'); await stopServer()
  console.log(`COMPLETE ${dir}`)
}
