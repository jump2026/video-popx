/** Real Chromium + real HTTP/DB/recovery; only model responses are deterministic fixtures. */
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir = mkdtempSync('/tmp/popxtv-hell-ui-')
const port = Number(process.env.HELL_UI_PORT || 3198)
const base = `http://127.0.0.1:${port}`
let server!: ReturnType<typeof spawn>, chrome!: ReturnType<typeof spawn>, ws!: WebSocket
const findings: any[] = [], requests: any[] = [], samples: any[] = []
let phase = 'setup', id = 0, sampling = false
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>()
async function startServer() {
  server = spawn(process.execPath, ['--env-file-if-exists=.env', 'scripts/hell-fault-server.ts'], {
    env: { ...process.env, DATA_DIR: dir, HOST: '0.0.0.0', PORT: String(port), ...(process.env.FINANCE_OPS_TEST?{BILLING_FAKE_PAY:'1'}:{}) }, stdio: ['ignore', 'pipe', 'pipe'],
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
async function snapshot() {
  if (sampling) return
  sampling = true
  try {
    const s = await evaluate(`(() => {
      const visible = e => { const r = e.getBoundingClientRect();
        if (!r.width || !r.height || r.bottom <= 0 || r.right <= 0 || r.left >= innerWidth || r.top >= innerHeight) return false;
        const top = document.elementFromPoint(Math.min(innerWidth-1,r.left+r.width/2), Math.min(innerHeight-1,r.top+r.height/2));
        return !!top && (top === e || e.contains(top)); };
      const status = [...document.querySelectorAll('#agtLive:not([hidden])')].filter(visible);
      return { id: typeof agtS === 'undefined' ? null : agtS?.id, running: typeof agtRun !== 'undefined' && !!agtRun,
        status: status.map(e => ({ text: e.textContent, animation: getComputedStyle(e).animationName })),
        liveVisible: !!document.querySelector('#agtLive:not([hidden])'),
        settled: typeof agtRun !== 'undefined' && !!(agtRun?.liveDone || agtRun?.signal.aborted),
        streaming: typeof agtMsgs !== 'undefined' && agtMsgs.some(m => m.st),
        skillVisible: document.querySelector('#agt')?.textContent.includes('HELL GRIND') || false };
    })()` )
    samples.push({ at: Date.now(), phase, ...s })
  } catch {} finally { sampling = false }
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
async function send(session: string, text: string) {
  const draft = process.env.HELL_FAST_ACTIONS
    ? text.includes(':skill-add') ? '启用 HELL GRIND' : text.includes(':tidy') ? '整理画布' : text
    : text
  await evaluate(`(async () => { await agtOpen(${JSON.stringify(session)}); agtLS(AGT_SETUP, '1');
    if (${JSON.stringify(text)}.includes(':skill-add')) {
      if (agtS.guidanceSkills?.length) throw new Error('Skill must start disabled');
      agtTogglePop('skill'); await agtSkLoad(true);
      const row = document.querySelector('#agtSkBd .row[data-id=builtin-film-director]');
      if (!row) throw new Error('HELL GRIND missing from skill picker');
      row.click();
      if (!agtSkChips.some(c => c.id === 'builtin-film-director')) throw new Error('Skill chip not added');
    }
    agtSetVal(${JSON.stringify(draft)}); agtSend(); })()` )
  await delay(250)
}
console.log(`RESULT_DIR=${dir}`)
let timer: ReturnType<typeof setInterval> | undefined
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
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
    (() => {
      const original = window.fetch;
      window.fetch = async (input, options) => {
        if (!/\\/(message|confirm)$/.test(String(input))) return original(input, options);
        const controller = new AbortController();
        const signal = options?.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
        window.__hellBreakStream = () => controller.abort(new TypeError('Injected transport disconnect'));
        return original(input, { ...options, signal });
      };
    })();
  ` })
  await cdp('Network.setCookie', { name: 'pop_sid', value: fixture.cookie, url: base })
  await cdp('Page.navigate', { url: `${base}/canvas?film=${fixture.filmId}` })
  for (let i = 0; i < 80; i++) { if (await evaluate(`typeof window.agtOpen === 'function'`)) break; await delay(100) }
  await delay(500)
  await evaluate(`document.querySelector('#welcome.on .go .btn')?.click()` )
  await delay(200)
  await evaluate(`agtToggle()` )
  timer = setInterval(() => { void snapshot() }, 100)
  for (const actor of ((process.env.HELL_RELEASE_ONLY || process.env.BILLING_ONLY) ? [] : fixture.sessions)) {
    const other = fixture.sessions.find((s: any) => s.id !== actor.id)
    for (const scenario of (process.env.HELL_SCENARIOS || 'normal,switch,offline,restart,steer,reload-running').split(',')) {
      phase = actor.name + ':' + scenario
      console.log(phase + ' 开始')
      const from = samples.length, reqFrom = requests.length, t = Date.now()
      await send(actor.id, `${phase}：按当前 HELL GRIND 检查画布，素材和视频均模拟。`)
      await delay(800)
      if (scenario === 'switch') {
        await evaluate(`agtOpen(${JSON.stringify(other.id)})`); await delay(2200)
        await evaluate(`agtOpen(${JSON.stringify(actor.id)})`)
      } else if (scenario === 'hold-history') {
        await evaluate(`agtMsgs.unshift({ k: 'a', text: '历史内容 '.repeat(1500) }); agtLogDraw();
          document.querySelector('#agt .a-log').scrollTop = 0;
          document.querySelector('#agt .a-log').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));`)
      } else if (scenario === 'stop') {
        await evaluate('agtStop()')
      } else if (scenario === 'offline') {
        await cdp('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
        // Chromium offline alone may leave an already-open localhost stream alive.
        await evaluate('window.__hellBreakStream()')
        await delay(3000)
        await cdp('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
      } else if (scenario === 'restart') {
        await stopServer(); await delay(1800); await startServer()
      } else if (scenario === 'steer') {
        await evaluate(`agtSetVal('中途改剧情：男孩改成老奶奶，保留 HELL GRIND。请重新检查当前画布。'); agtSend()` )
      } else if (scenario === 'safe-refresh') {
        await evaluate("agtSetVal('刷新后保留的剧情草稿'); const tag=agtTagIns('@story.md','story.md',AGT_I.book,'文件'); tag.dataset.file='story.md'; agtSkChips=[{id:'builtin-film-director',name:'HELL GRIND',kind:'guidance'}]; agtPendQ=[{text:'等待用户确认后发送',refs:[],files:['story.md'],pasted:[],sk:[{id:'builtin-film-director',name:'HELL GRIND',kind:'guidance'}]}]; agtQDraw()")
        await evaluate("document.getElementById('agtIn').insertAdjacentHTML('beforeend',agtTagHtml('@参考卡','参考卡',AGT_I.layer,'','refresh-node-ref',true)); const mediaTag=agtTagIns('@上传参考','上传参考',AGT_I.layer,''); mediaTag.dataset.mid='mock-upload'; mediaTag.dataset.path='mock-upload.png'; mediaTag.dataset.kind='image'")
        await evaluate('agtQPark.set(' + JSON.stringify(other.id) + ', [{text:"另一条会话的待发送消息",refs:[],files:[],pasted:[],sk:[]}])')
        await evaluate("(async()=>{const f=window.fetch;window.fetch=async(i,o)=>String(i)==='/api/release'?Response.json({version:'test-new-version',draining:false,refreshSafe:true}):f(i,o);await canvasReleasePoll();document.querySelector('#canvas-release-notice button').click()})()")
        await delay(1800)
        const restored = await evaluate("({id:agtS?.id,draft:agtVal(),files:agtFileRefs(),refs:agtTagRefs(),pasted:agtPasteRefs(),skills:agtSkChips.map(s=>s.id),queue:agtPendQ,parked:[...agtQPark.values()],running:!!agtRun})")
        assert.equal(restored.id, actor.id)
        assert.ok(restored.draft.includes('刷新后保留的剧情草稿'))
        assert.deepEqual(restored.files, ['story.md'])
        assert.deepEqual(restored.refs, ['refresh-node-ref'])
        assert.equal(restored.pasted[0].id, 'mock-upload')
        assert.equal(restored.pasted[0].path, 'mock-upload.png')
        assert.deepEqual(restored.skills, ['builtin-film-director'])
        assert.equal(restored.queue.length, 1)
        assert.equal(restored.parked.length, 1)
        assert.equal(restored.running, true, 'Original AI task is still running after update')
      } else if (scenario === 'reload-running') {
        await cdp('Page.reload'); await delay(1500)
        await evaluate(`(async () => { if (!agtOn()) await agtToggle(); await agtOpen(${JSON.stringify(actor.id)}); })()` )
      } else if (scenario === 'normal') {
        await delay(1500)
        const shot = await cdp('Page.captureScreenshot', { format: 'png' })
        writeFileSync(join(dir, actor.name + '-streaming.png'), Buffer.from(shot.data, 'base64'))
      }
      const done = await pollDone(actor.id, fixture.cookie)
      if (scenario === 'hold-history') await evaluate(`document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))`)
      await delay(2800)
      const own = samples.slice(from).filter((s) => s.id === actor.id && s.running && !s.settled)
      const missing = own.filter((s) => !s.status.some((x: any) => x.animation !== 'none'))
      const result = { phase, ms: Date.now() - t, status: done.session.status,
        userMessages: done.messages.filter((m: any) => m.role === 'user').map((m: any) => m.text),
        skill: done.session.guidanceSkills?.map((s: any) => s.name), workingSamples: own.length,
        noShimmerSamples: missing.length, streamingNoShimmerSamples: missing.filter((s) => s.streaming).length,
        posts: requests.slice(reqFrom).filter((r) => r.method === 'POST').map((r) => r.url.split('/').at(-1)),
        finalPage: await evaluate(`({ id: agtS?.id, running: !!agtRun, liveHidden: document.querySelector('#agtLive')?.hidden, text: document.querySelector('#agt .a-log')?.innerText })`) }
      findings.push(result)
      console.log(`${phase} ${result.status} · 无流光采样 ${missing.length}/${own.length}`)
      writeFileSync(join(dir, 'browser-results.json'), JSON.stringify({ findings, samples, requests }, null, 2))
      assert.equal(missing.length, 0, phase + ': active status must shimmer')
      assert.equal(result.finalPage.running, false, phase + ': client must finish')
      assert.equal(result.finalPage.liveHidden, true, phase + ': terminal status must stop animating')
      if (scenario === 'safe-refresh') {
        assert.equal(result.posts.filter(p => p === 'message').length, 1, 'Refresh must not replay or flush queue')
        assert.equal(await evaluate('agtPendQ.length'), 1)
      }
    }
  }
  if (process.env.HELL_RELEASE_ONLY) {
    phase = 'release-drain'
    await evaluate('agtOpen(' + JSON.stringify(fixture.sessions[0].id) + ')')
    const reqStart = requests.length
    await evaluate("fetch('/api/admin/release', {method:'POST',headers:{'x-release-id':'browser-release-test'}})")
    await evaluate("agtSkChips=[{id:'builtin-film-director',name:'HELL GRIND',kind:'guidance'}]; agtFire('发布期间保留这句剧情')")
    await delay(1200)
    const kept = await evaluate("({running:!!agtRun,queue:agtPendQ.map(q=>({text:q.text,skills:q.sk.map(s=>s.id)}))})")
    assert.equal(kept.running, false)
    assert.equal(kept.queue.length, 1)
    assert.equal(kept.queue[0].text, '发布期间保留这句剧情')
    assert.deepEqual(kept.queue[0].skills, ['builtin-film-director'])
    assert.equal(requests.slice(reqStart).filter(r => r.method === 'POST' && r.url.endsWith('/message')).length, 1)
    await evaluate('canvasReleasePoll()')
    assert.ok((await evaluate("document.getElementById('canvas-release-notice').textContent")).includes('当前任务继续完成'))
    await evaluate("fetch('/api/admin/release', {method:'DELETE',headers:{'x-release-id':'browser-release-test'}})")
    phase = 'release-notice'
    const beforeNotice = requests.length
    await evaluate("(async()=>{ const f=window.fetch; window.fetch=async(i,o)=>String(i)==='/api/release'?Response.json({version:'simulated-new-release',draining:false,refreshSafe:true}):f(i,o); await canvasReleasePoll(); })()")
    assert.ok((await evaluate("document.getElementById('canvas-release-notice').textContent")).includes('新版本已就绪'))
    assert.equal(requests.slice(beforeNotice).filter(r=>r.method==='POST').length, 0)
    const shot = await cdp('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(dir, 'release-notice.png'), Buffer.from(shot.data, 'base64'))
    findings.push({ phase, rejectedMessagePreserved: kept, noticeCreatesTasks: false })
    console.log('发布模拟：正文和Skill保留，POST仅1次，版本提示不触发任务')
  }
  if (process.env.HELL_SCENARIOS === 'safe-refresh') {
    const modelCalls = readFileSync(join(dir, 'requests.jsonl'), 'utf8').trim().split('\n').map(s => JSON.parse(s)).filter(r => r.main)
    assert.equal(modelCalls.length, fixture.sessions.length * 2, 'Refresh cannot interrupt inference or start replacement inference')
    assert.equal(new Set(modelCalls.map(r => r.pid)).size, 1)
  }
  if (process.env.BILLING_ONLY) {
    phase='billing'
    await cdp('Page.navigate',{url:base+'/shop'})
    await delay(1800)
    assert.ok(await evaluate("document.querySelector('#billingBody')?.textContent.includes('我的账单')"))
    await evaluate("document.querySelector('[data-tab=orders]').click()")
    await delay(400)
    assert.ok(await evaluate("document.querySelector('[data-result]').textContent.includes('暂无充值订单')"))
    await evaluate("document.querySelector('[data-from]').value='2099-01-01';document.querySelector('[data-to]').value='2099-01-02';document.querySelector('[data-search]').click()")
    await delay(400)
    assert.ok(await evaluate("document.querySelector('[data-result]').textContent.includes('暂无')"))
    const billingStore=new DatabaseSync(join(dir,'popxtv.db'))
    const billingInsert=billingStore.prepare("INSERT INTO artifacts(id,kind,variant,status,model,createdAt,updatedAt,userId,points,settled,refunded) VALUES (?,'image',1,'done','mock-billing',?,?,'ui-test',2,1,0)")
    for(let i=0;i<55;i++){const at=Date.now()-(i%7)*86400000;billingInsert.run('billing-ui-'+i,at,at)}
    billingStore.close()
    await evaluate("document.querySelector('[data-tab=usage]').click();document.querySelector('[data-range=all]').click()")
    await delay(400)
    assert.ok(await evaluate("document.querySelector('.bill-chart')&&document.querySelector('[data-page]').textContent.includes('55')"))
    await evaluate("document.querySelector('[data-next]').click()")
    await delay(400)
    assert.equal(await evaluate("document.querySelectorAll('[data-result] tbody tr').length"),5)
    assert.equal(await evaluate("fetch('/api/billing?format=csv&tab=usage').then(r=>r.text()).then(s=>s.split('\\r\\n').length)"),56)
    await evaluate("document.querySelector('[data-range=month]').click()")
    await delay(400)
    assert.ok(await evaluate("document.querySelector('[data-from]').value.endsWith('-01')"))
    await evaluate("billingMount(document.querySelector('#billingBody'),'/members/ui-test/billing',true)")
    assert.ok(await evaluate("document.querySelector('#billingBody').textContent.includes('平台承担的成本')"))
    // Render the member purchase UI without submitting a payment.
    await evaluate("me.creditsMode='credits';me.pay={...me.pay,ready:true,minYuan:1,maxYuan:10000,pointsPerYuan:8};render()")
    await evaluate("document.querySelector('[data-buy]').click()")
    await delay(500)
    assert.equal(await evaluate("Number(document.getElementById('cAmt').max)"),10000)
    assert.equal(await evaluate("document.querySelector('#cGo').textContent"),'确认充值 ¥50')
    await evaluate("document.querySelector('#cAmt').value='3000';document.querySelector('#cAmt').dispatchEvent(new Event('input'))")
    await delay(400)
    assert.equal(await evaluate("document.querySelector('#cGo').textContent"),'确认充值 ¥3000')
    if(process.env.BILLING_BONUS_TEST){
      assert.equal(await evaluate("document.querySelector('[data-buy=\"3000\"]').closest('.pack').querySelector('.pt b').textContent"),'25440')
      assert.ok(await evaluate("document.querySelector('[data-buy=\"3000\"]').closest('.pack').querySelector('.yuan').textContent.includes('3000')"))
      assert.ok(await evaluate("document.querySelector('[data-buy=\"3000\"]').closest('.pack').querySelector('.shop-pack-bonus').textContent.includes('1440')"))
      assert.ok(await evaluate("document.querySelector('#cBreakdown').textContent.includes('赠送 1440')"))
    }

    await evaluate("document.querySelector('[data-buy=\"100\"]').closest('.pack').querySelector('.pt').click()")
    assert.equal(await evaluate("document.querySelector('.pack[aria-selected=true] [data-buy]').dataset.buy"),'100')
    await evaluate("document.querySelector('[data-buy=\"300\"]').closest('.pack').querySelector('.amt').click()")
    assert.equal(await evaluate("document.querySelector('.pack[aria-selected=true] [data-buy]').dataset.buy"),'300')
    assert.equal(await evaluate("document.querySelectorAll('.pack[aria-selected=true]').length"),1)
    await evaluate("document.querySelector('#cAmt').value='150';document.querySelector('#cAmt').dispatchEvent(new Event('input'))")
    assert.equal(await evaluate("document.querySelectorAll('.pack[aria-selected=true]').length"),0)
    await evaluate("lockButtons(true);document.querySelector('[data-buy=\"100\"]').closest('.pack').click()")
    assert.equal(await evaluate("document.querySelector('#cAmt').value"),'150')
    await evaluate("lockButtons(false);document.querySelector('[data-buy=\"3000\"]').closest('.pack').click()")
    await delay(400)
    const shot=await cdp('Page.captureScreenshot',{format:'png'})
    writeFileSync(join(dir,'billing.png'),Buffer.from(shot.data,'base64'))
    await evaluate("document.querySelector('#billingBody').scrollIntoView()")
    writeFileSync(join(dir,'billing-detail.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
    await evaluate("window.scrollTo(0,0)")
    await delay(500)
    assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"))
    writeFileSync(join(dir,'billing-mobile.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
    await evaluate("document.querySelector('#billingBody').scrollIntoView()")
    writeFileSync(join(dir,'billing-mobile-detail.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
    await cdp('Emulation.clearDeviceMetricsOverride')
    // Recovery must query the known order and never submit another order.
    await evaluate("window.billingOriginalApi=api;window.billingRecoveryReads=0;api=async function(path,options){if(path==='/topup/mock-recovery'){window.billingRecoveryReads++;return {status:'pending',credited:false}}return window.billingOriginalApi(path,options)};paymentIdentity={amount:3000,requestId:'mock-recovery-request',orderId:'mock-recovery'};restorePayment()")
    await delay(100)
    assert.equal(await evaluate("window.billingRecoveryReads"),1)
    await evaluate("window.dispatchEvent(new Event('focus'))")
    await delay(100)
    assert.equal(await evaluate("window.billingRecoveryReads"),2)
    assert.ok(await evaluate("document.querySelector('#cGo').disabled&&document.querySelector('#cAmt').disabled"))
    await evaluate("orderWatcher.stop();api=window.billingOriginalApi;paymentIdentity=null;lockButtons(false)")
    assert.equal(requests.filter(r=>r.url.endsWith('/topup')&&r.method==='POST').length,0)
    console.log('账单浏览器：55条分页/导出、日期/趋势、管理员分析、3000元报价、390px布局、支付恢复与切回查询通过；未下支付单')
  }
  if(process.env.FINANCE_ONLY){
    phase='finance'
    const financeStore=new DatabaseSync(join(dir,'popxtv.db'))
    const insertOrder=financeStore.prepare("INSERT INTO orders(orderId,outTradeNo,sub,amountYuan,points,status,createdAt,updatedAt,credited,creditedAt) VALUES (?,?,'ui-test',300,2448,'credited',?,?,1,?)")
    for(let i=0;i<65;i++){const at=Date.now()-i;insertOrder.run('finance-ui-'+i,'trade-ui-'+i,at,at,at)}
    financeStore.prepare("INSERT INTO topup_requests VALUES ('ui-test','unknown-ui',300,'started',NULL,?)").run(Date.now()-300000)
    financeStore.prepare("INSERT INTO llm_spend(id,sub,kind,model,yuan,inputTokens,outputTokens,cachedTokens,createdAt) VALUES ('ai-finance-ui','ui-test','agent','mock-ai',1.25,100,20,50,?)").run(Date.now())
    financeStore.close()
    await cdp('Page.navigate',{url:base+'/canvas?film='+fixture.filmId})
    await delay(1600)
    await evaluate("document.querySelector('#tabMembers').click()")
    await delay(1000)
    await evaluate("setMemberTab('finance')")
    await delay(500)
    assert.ok(await evaluate("document.querySelector('#financeBody').textContent.includes('财务中心')"))
    assert.ok(await evaluate("document.querySelector('[data-fin-page]').textContent.includes('65')"))
    await evaluate("document.querySelector('[data-fin-size]').value='20';document.querySelector('[data-fin-size]').dispatchEvent(new Event('change'))")
    await delay(300)
    assert.equal(await evaluate("document.querySelectorAll('[data-fin-result] tbody tr').length"),20)
    await evaluate("document.querySelector('[data-fin-next]').click()")
    await delay(300)
    assert.ok(await evaluate("document.querySelector('[data-fin-page]').textContent.includes('第 2 / 4')"))
    await evaluate("document.querySelector('[data-fin-record]').click()")
    assert.ok(await evaluate("!document.querySelector('[data-fin-detail]').hidden"))
    await evaluate("document.querySelector('[data-fin-close]').click();document.querySelector('[data-fin-user]').click()")
    await delay(300)
    assert.ok(await evaluate("document.querySelector('[data-fin-scope]').textContent.includes('用户财务')"))
    await evaluate("document.querySelector('[data-fin-back]').click()")
    await delay(300)
    assert.ok(await evaluate("document.querySelector('[data-fin-page]').textContent.includes('第 2 / 4')"))
    await evaluate("document.querySelector('[data-fin-tab=usage]').click()")
    await delay(300)
    assert.ok(await evaluate("document.querySelector('[data-fin-models]').textContent.includes('mock-billing')"))
    await evaluate("document.querySelector('[data-fin-tab=ai]').click()")
    await delay(300)
    assert.ok(await evaluate("document.querySelector('[data-fin-summary]').textContent.includes('1.25')"))
    await evaluate("document.querySelector('[data-fin-tab=exceptions]').click()")
    await delay(300)
    assert.ok(await evaluate("document.querySelector('[data-fin-result]').textContent.includes('结果待核对')"))
    await evaluate("document.querySelector('[data-fin-tab=orders]').click()")
    await delay(300)
    assert.equal(await evaluate("fetch('/api/admin/finance?tab=orders&format=csv').then(r=>r.text()).then(s=>s.split('\\r\\n').length)"),66)
    writeFileSync(join(dir,'finance.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
    if(process.env.FINANCE_OPS_TEST){
      await evaluate("window.originalAnchorClick=HTMLAnchorElement.prototype.click;window.topupLink=null;HTMLAnchorElement.prototype.click=function(){window.topupLink={href:this.getAttribute('href'),target:this.target,rel:this.rel}};document.querySelector('#dlg').close();topUp();HTMLAnchorElement.prototype.click=window.originalAnchorClick")
      assert.equal(await evaluate("document.querySelector('#dlg').open"),false)
      assert.deepEqual(await evaluate("window.topupLink"),{href:'/shop',target:'_blank',rel:'noopener'})
      await evaluate("topUp('测试余额不足')")
      assert.equal(await evaluate("document.querySelector('#dlg').open"),true)
      await evaluate("document.querySelector('#dlg').close()")
      assert.equal(await evaluate("pts(12.6)"),'13');assert.equal(await evaluate("pts(12.4)"),'12')
      await evaluate("document.querySelector('[data-fin-field=from]')._fcButton.click()")
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.fc-pop')).borderRadius"),'12px')
      assert.ok(await evaluate("document.querySelectorAll('[data-fc-day]').length>=28"))
      writeFileSync(join(dir,'finance-calendar.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
      await evaluate("document.querySelector('[data-fc-day]').click()")
      assert.equal(await evaluate("document.querySelector('.fc-pop')===null"),true)
      await evaluate("document.querySelector('[data-fin-field=status]')._fcButton.click()")
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.fc-pop'),'::-webkit-scrollbar').width"),'10px')
      writeFileSync(join(dir,'finance-select.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
      await evaluate("document.querySelector('.fc-option').click()")
      await evaluate("document.querySelector('[data-fin-promotion]').click()")
      await delay(300)
      assert.ok(await evaluate("document.querySelectorAll('[data-promo-min]').length===3"))
      await evaluate("document.querySelector('[data-promo-amount]').value='3000';document.querySelector('[data-promo-preview]').click()")
      await delay(300)
      assert.ok(await evaluate("document.querySelector('[data-promo-result]').textContent.includes('25,440')"))
      await evaluate("document.querySelector('[data-promo-save]').click()")
      await delay(300)
      assert.ok(await evaluate("document.querySelector('[data-promo-result]').textContent.includes('已保存')"))
      writeFileSync(join(dir,'finance-promotion.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
      await evaluate("document.querySelector('[data-fin-reconcile]').click()")
      await delay(300)
      assert.ok(await evaluate("document.querySelector('[data-fin-ops]').textContent.includes('不支持现金退款')"))
      await evaluate("document.querySelector('[data-reconcile-run]').click()")
      await delay(500)
      await evaluate("document.querySelector('[data-reconcile-refresh]').click()")
      await delay(300)
      assert.ok(await evaluate("document.querySelector('[data-reconcile-log]').textContent.includes('优惠配置')"))
      writeFileSync(join(dir,'finance-reconcile.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
      await evaluate("document.querySelector('[data-ops-close]').click()")
    }

    await evaluate("document.querySelector('[data-fin-field=user]').value='no-such-user';document.querySelector('[data-fin-search]').click()")
    await delay(300)
    assert.ok(await evaluate("document.querySelector('[data-fin-result]').textContent.includes('没有符合条件')"))
    assert.ok(await evaluate("document.querySelector('[data-fin-export]').disabled"))
    assert.equal(requests.filter(r=>r.url.endsWith('/topup')&&r.method==='POST').length,0)
    console.log('财务浏览器：65订单、20条分页、详情返回保留页码、用户下钻、模型占比、AI成本、异常、CSV全量及空态通过；零支付')
  }
  phase = 'reload'
  await cdp('Page.reload')
  await delay(1500)
  findings.push({ phase, restored: await evaluate(`({ skill: document.querySelector('#agt')?.textContent.includes('HELL GRIND'), running: typeof agtRun !== 'undefined' && !!agtRun })`) })
} catch (error) { findings.push({ phase, fatal: String(error) }); console.error(String(error)); process.exitCode = 1 }
finally {
  clearInterval(timer)
  writeFileSync(join(dir, 'browser-results.json'), JSON.stringify({ findings, samples, requests }, null, 2))
  ws?.close(); chrome?.kill('SIGTERM'); await stopServer()
  console.log(`COMPLETE ${dir}`)
}
