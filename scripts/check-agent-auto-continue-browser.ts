/** Real Chromium rendering on a disposable server; injected failure events, no generation. */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir = mkdtempSync('/tmp/popxtv-hell-ui-')
const port = Number(process.env.AGENT_AUTO_CONTINUE_UI_PORT || 3308)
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
  /* 跑动中那一行（含「正在同步任务进度…」）09-23 起画在输入框上方脸旁的 #agtLive（用户定的），消息区里不画了 ——
     所以下面两处都读消息区 + #agtLive 两块的字。这条闸 09-19 写的时候还在消息区，10-11 才发现一直红着 */
  phase = 'quiet-recovery'
  const recovered = await evaluate(`(async()=>{
    const native = window.fetch;
    const snapshot = await (await native('/api/agent/sessions/'+agtS.id)).json();
    const controller = new AbortController(); agtRun = controller;
    agtS.status = 'running';
    let calls=0; const seen=[];
    window.fetch = async (url, opt) => {
      if (!String(url).includes('/api/agent/sessions/')) return native(url,opt);
      if (opt?.method && opt.method !== 'GET') throw Error('Recovery attempted a write');
      calls++; seen.push(document.querySelector('#agt .a-log').innerText + ' ' + (document.querySelector('#agtLive')?.innerText || ''));
      if(calls===1)throw Error('temporary offline');
      if(calls===2)return Response.json({}, {status:429});
      return Response.json({...snapshot, session:{...snapshot.session,status:calls===3?'running':'idle'}});
    };
    try { const r=await agtRecover(controller); return {calls,seen,status:r.status,errors:agtMsgs.filter(m=>m.k==='e').length}; }
    finally { window.fetch=native; agtRun=null; }
  })()`)
  assert.equal(recovered.calls,4)
  assert.equal(recovered.status,'idle')
  assert.equal(recovered.errors,0)
  assert.doesNotMatch(recovered.seen.join(' '), /连接暂时中断|连接已恢复|断开连接|重新打开画布|发「继续」/)
  assert.match(recovered.seen.join(' '), /同步任务进度|继续处理任务/)
  phase = 'terminal-error'
  const terminal = await evaluate(`(async()=>{
    const native=window.fetch, snapshot=await(await native('/api/agent/sessions/'+agtS.id)).json();
    let posts=0,gets=0;const statuses=[];
    const observer=new MutationObserver(()=>statuses.push(document.querySelector('#agt .a-log').innerText + ' ' + (document.querySelector('#agtLive')?.innerText || '')));
    observer.observe(document.querySelector('#agt'),{subtree:true,childList:true,characterData:true});
    window.fetch=async(url,opt)=>{
      if(String(url).includes('/api/agent/sessions/')&&String(url).endsWith('/message')){
        posts++;
        return new Response(JSON.stringify({type:'error',message:'测试：余额不足，未执行'})+'\\n', {headers:{'content-type':'application/x-ndjson'}});
      }
      if(String(url).includes('/api/agent/sessions/')){gets++;return Response.json({...snapshot,session:{...snapshot.session,status:'error'}});}
      return native(url,opt);
    };
    try {await agtGo({text:'终态验证'},false,null);return {posts,gets,statuses,log:document.querySelector('#agt .a-log').innerText};}
    finally{observer.disconnect();window.fetch=native;}
  })()`)
  assert.equal(terminal.posts,1)
  assert.equal(terminal.gets,1,'Only final refresh, no recovery polling after an explicit error')
  assert.doesNotMatch(terminal.statuses.join(' '), /同步任务进度|继续处理任务|连接暂时中断/)
  assert.match(terminal.log,/余额不足/)
  phase='stop-during-recovery'
  const stopped=await evaluate(`(async()=>{
    const native=window.fetch;const controller=new AbortController();agtRun=controller;agtS.status='running';let calls=0;
    window.fetch=async()=>{calls++;controller.abort();throw Error('aborted')};
    try {const r=await agtRecover(controller);return {calls,result:r};}finally{window.fetch=native;agtRun=null;agtS.status='idle';}
  })()`)
  assert.equal(stopped.calls,1);assert.equal(stopped.result,null)
  writeFileSync(join(dir,'auto-continue-browser.json'),JSON.stringify({recovered,terminal,stopped},null,2))
  writeFileSync(join(dir,'auto-continue.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
  assert.equal(findings.length,0)
  console.log('PASS: Chromium quiet reconnect/429 recovery; no POST replay; explicit errors terminal; stop cancels recovery')
} catch (error) { findings.push({ phase, fatal: String(error) }); console.error(String(error)); process.exitCode = 1 }
finally {
  writeFileSync(join(dir, 'browser-results.json'), JSON.stringify({ findings, requests }, null, 2))
  ws?.close(); chrome?.kill('SIGTERM'); await stopServer()
  console.log(`COMPLETE ${dir}`)
}
