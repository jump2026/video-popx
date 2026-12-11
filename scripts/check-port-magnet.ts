/** Grouped video connector regression: real pointer input, isolated DB, no media generation. */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir = mkdtempSync('/tmp/popxtv-hell-ui-')
const port = Number(process.env.HELL_UI_PORT || 3198)
const base = `http://127.0.0.1:${port}`
let server!: ReturnType<typeof spawn>, chrome!: ReturnType<typeof spawn>, ws!: WebSocket
const findings: any[] = []
let id = 0
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>()
async function startServer() {
  server = spawn(process.execPath, ['--env-file-if-exists=.env', 'scripts/hell-fault-server.ts'], {
    env: { ...process.env, DATA_DIR: dir, HOST: '0.0.0.0', PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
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
    if (m.method === 'Runtime.exceptionThrown') findings.push({ browserError: m.params.exceptionDetails.text })
  })
  await cdp('Network.enable'); await cdp('Runtime.enable'); await cdp('Page.enable')
  await cdp('Network.setCookie', { name: 'pop_sid', value: fixture.cookie, url: base })
  await cdp('Page.navigate', { url: `${base}/canvas?film=${fixture.filmId}` })
  for (let i = 0; i < 80; i++) { if (await evaluate(`typeof window.agtOpen === 'function'`)) break; await delay(100) }
  await delay(500)
  await evaluate(`document.querySelector('#welcome.on .go .btn')?.click()` )
  await delay(200)
  await evaluate("(async()=>{await doOps([{op:'addNode',node:{id:'mag-video',type:'video',name:'test',x:200,y:200,params:{prompt:'mock'}}},{op:'addNode',node:{id:'mag-image',type:'image',name:'image',x:200,y:700,params:{prompt:'mock'}}}]);cam={x:60,y:70,k:0.7};applyCam()})()")

  await cdp('Page.bringToFront')
  for(const grouped of [false,true]) {
    if(grouped) await evaluate("groupSel(G().nodes.filter(n=>n.id.startsWith('mag-')),'normal')")
    if(grouped) assert.ok(await evaluate("nodeById('mag-video').parentId"))
    for(const scale of [0.7,1]) {
    await evaluate('cam.k='+scale+';applyCam()')
    await delay(300)
    const p=await evaluate("(()=>{const p=document.querySelector('[data-id=mag-video] .p-out'),r=p.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()")
    await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:100,y:100})
    await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x+8,y:p.y+6})
    await delay(150)
    const result=await evaluate("(()=>{const p=document.querySelector('[data-id=mag-video] .p-out');return {inside:wrap().contains(p),states:[!!linking,!!mlink,!!pan,!!drag,!!marquee,!!resz,!!placing],mx:p.style.getPropertyValue('--mx'),target:document.elementFromPoint("+(p.x+8)+","+(p.y+6)+")?.outerHTML.slice(0,250),z:p.parentElement.style.zIndex}})()")
    assert.equal(result.mx,'8px', 'Card magnet must survive overlay refresh')
    await evaluate('syncOverlays()')
    assert.equal(await evaluate("document.querySelector('[data-id=mag-video] .p-out').style.getPropertyValue('--mx')"),'8px')
    await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:100,y:100})
    await delay(100)
    assert.equal(await evaluate("document.querySelector('[data-id=mag-video] .p-out').style.getPropertyValue('--mx')"),'')
    console.log(JSON.stringify({grouped,scale,passed:true}))
    }
  }
  assert.deepEqual(findings, [])
} finally {ws?.close();chrome?.kill();await stopServer()}
