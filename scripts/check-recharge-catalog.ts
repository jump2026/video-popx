/** Real HTTP + SQLite + Chromium. Disposable upstream simulation; never creates real payments. */
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync,readFileSync,writeFileSync,appendFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
const dir=mkdtempSync('/tmp/popxtv-hell-ui-recharge-')
const probe=createServer().listen(0,'0.0.0.0');await once(probe,'listening');const port=(probe.address() as any).port;await new Promise<void>(r=>probe.close(()=>r()))
const base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['scripts/hell-fault-server.ts'],{env:{...process.env,RECHARGE_CATALOG_TEST:'1',TOPUP_CATALOG_ROLLOUT:'',BILLING_FAKE_PAY:'1',DATA_DIR:dir,PORT:String(port),HOST:'0.0.0.0',OWNER_USERNAME:'ui-test',OIDC_CLIENT_ID:'simulation',OIDC_CLIENT_SECRET:'simulation',OIDC_REDIRECT_URI:base+'/auth/callback'},stdio:['ignore','pipe','pipe']})
for(const out of [server.stdout,server.stderr])out?.on('data',d=>appendFileSync(dir+'/server.log',d))
let chrome:ReturnType<typeof spawn>|undefined,ws:WebSocket|undefined,store:DatabaseSync|undefined,seq=0
const pending=new Map<number,{resolve:(v:any)=>void,reject:(e:Error)=>void}>(),errors:string[]=[]
const cdp=(method:string,params:object={}):Promise<any>=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws!.send(JSON.stringify({id,method,params}))})
async function evaluate(expression:string){const r=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result?.value}
async function waitFor(expression:string){for(let i=0;i<100;i++){if(await evaluate(expression))return;await delay(100)}throw Error('Timed out: '+expression)}
try{
 let ready=false;for(let i=0;i<100;i++){if(server.exitCode!==null)throw Error('Fixture exited: '+dir);try{await fetch(base);ready=true;break}catch{await delay(100)}}assert.ok(ready)
 const fixture=JSON.parse(readFileSync(dir+'/fixture.json','utf8'))
 store=new DatabaseSync(dir+'/popxtv.db');store.prepare("UPDATE users SET billing='credits',credits=0 WHERE sub='ui-test'").run()
 const headers={cookie:'pop_sid='+fixture.cookie,'content-type':'application/json'}
 const request=(path:string,body?:unknown,method=body?'POST':'GET')=>fetch(base+path,{headers,method,...(body?{body:JSON.stringify(body)}:{})})
 const me=await(await request('/api/me')).json() as any;assert.equal(me.pay.catalog.experience.points,90);assert.equal(me.pay.customMinYuan,19.9)
 const revision=me.pay.policyRevision
 for(const [amount,points] of [[19.9,120],[50,301],[99,660],[200,1333],[299,2100],[500,3511],[999,7400],[2000,14814]])assert.equal((await(await request('/api/topup-quote?kind=custom&amount='+amount)).json() as any).points,points)
 assert.equal((await request('/api/topup-quote?kind=custom&amount=9.9')).status,400)
 assert.equal((await request('/api/topup-quote?amount=99.999')).status,400)
 assert.equal((await request('/api/topup',{amount:99.999,requestId:'invalid-decimals',policyRevision:revision})).status,400)
 assert.equal((await request('/api/topup',{amount:9.9,kind:'custom',requestId:'custom-bypass-id',policyRevision:revision})).status,400)
 assert.equal((await request('/api/topup',{amount:99,requestId:'stale-revision-id',policyRevision:revision-1})).status,409)
 assert.equal((await request('/api/topup',{amount:99,requestId:'missing-revision-id'})).status,409)
 const bodies=[0,1].map(i=>({amount:9.9,kind:'pack',requestId:'experience-race-'+i,policyRevision:revision}))
 const race=await Promise.all(bodies.map(b=>request('/api/topup',b)));assert.deepEqual(race.map(r=>r.status).sort(),[200,409])
 const winner=race.findIndex(r=>r.status===200),first=await race[winner]!.json() as any;assert.equal(first.points,90)
 assert.equal((await(await request('/api/topup',bodies[winner])).json() as any).orderId,first.orderId)
 // A confirmed failure releases the pending hold but never consumes eligibility.
 writeFileSync(dir+'/pay-states.json',JSON.stringify({[first.orderId]:'failed'}))
 const failed=await(await request('/api/topup/'+first.orderId)).json() as any;assert.equal(failed.starterUsed,false);assert.equal(failed.status,'failed')
 const retryBody={amount:9.9,kind:'pack',requestId:'experience-retry',policyRevision:revision}
 const retry=await(await request('/api/topup',retryBody)).json() as any;assert.equal(retry.points,90)
 writeFileSync(dir+'/pay-states.json',JSON.stringify({[first.orderId]:'failed',[retry.orderId]:'credited'}))
 await Promise.all([request('/api/topup/'+retry.orderId),request('/api/topup/'+retry.orderId)])
 assert.equal(store.prepare("SELECT credits FROM users WHERE sub='ui-test'").get()!.credits,90)
 assert.equal(store.prepare("SELECT count(*) n FROM credit_ledger WHERE kind='topup'").get()!.n,1)
 assert.equal((await(await request('/api/topup',retryBody)).json() as any).orderId,retry.orderId,'Replay survives eligibility change')
 assert.equal((await request('/api/topup',{...retryBody,requestId:'second-experience'})).status,400)
 // Legacy starter purchases do not consume the newly announced experience campaign.
 store.prepare("INSERT INTO users(sub,username,name,billing,createdAt,lastLoginAt) VALUES ('legacy','legacy','legacy','credits',?,?)").run(Date.now(),Date.now())
 store.prepare("INSERT INTO sessions VALUES ('legacy-cookie','legacy',?,?)").run(Date.now(),Date.now()+600000)
 store.prepare("INSERT INTO orders(orderId,outTradeNo,sub,amountYuan,points,status,createdAt,updatedAt,credited,creditedAt) VALUES ('old','old','legacy',50,488.75,'credited',?,?,1,?)").run(Date.now(),Date.now(),Date.now())
 store.prepare('INSERT INTO order_pricing VALUES (?,?,?)').run('old',JSON.stringify({starter:true,points:488.75}),Date.now())
 const legacy=await(await fetch(base+'/api/me',{headers:{cookie:'pop_sid=legacy-cookie'}})).json() as any;assert.equal(legacy.pay.starterUsed,false)
 // Admin updates use exact integers and do not disturb an existing order's quote.
 const p=await(await request('/api/admin/finance/promotion')).json() as any
 assert.equal(p.settings.catalog.tiers.length,4)
 const bad=structuredClone(p.settings);bad.catalog.tiers[1].points=1
 assert.equal((await request('/api/admin/finance/promotion',{revision,requestId:'invalid-catalog-policy',enabled:false,rules:[],settings:bad},'PUT')).status,400)
 const order99=await(await request('/api/topup',{amount:99,policyRevision:revision,requestId:'snapshot-order-99'})).json() as any
 const update={revision,requestId:'valid-catalog-policy',enabled:false,rules:[],settings:p.settings}
 assert.equal((await request('/api/admin/finance/promotion',update,'PUT')).status,200)
 assert.equal((await request('/api/admin/finance/promotion',update,'PUT')).status,200)
 assert.equal((await(await request('/api/topup',{amount:99,policyRevision:revision,requestId:'snapshot-order-99'})).json() as any).points,660)
 assert.equal(store.prepare('SELECT points FROM orders WHERE orderId=?').get(order99.orderId)!.points,660)
 // Browser: the real /shop page, authentication, quote endpoint and payment state machine.
 const profile=dir+'/chrome';chrome=spawn('chromium',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'})
 let chromePort='';for(let i=0;i<100;i++){try{chromePort=readFileSync(profile+'/DevToolsActivePort','utf8').split('\n')[0]!;break}catch{await delay(100)}}
 const targets=await(await fetch('http://127.0.0.1:'+chromePort+'/json/list')).json() as any[]
 ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);await once(ws,'open')
 ws.addEventListener('message',e=>{const m=JSON.parse(String(e.data));if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p?.reject(Error(m.error.message)):p?.resolve(m.result)}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text)})
 await cdp('Runtime.enable');await cdp('Page.enable');await cdp('Network.enable');await cdp('Emulation.setFocusEmulationEnabled',{enabled:true});await cdp('Emulation.setDeviceMetricsOverride',{width:1600,height:1100,deviceScaleFactor:1,mobile:false})
 await cdp('Network.setCookie',{name:'pop_sid',value:'legacy-cookie',url:base});await cdp('Page.navigate',{url:base+'/shop'})
 await waitFor("document.querySelectorAll('.rc-card').length===6")
 assert.equal(await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()"),'#50d7f5')
 assert.equal(await evaluate("getComputedStyle(document.querySelector('.tbtn .dot')).backgroundColor"),'rgb(80, 215, 245)')
 assert.ok(await evaluate("[...document.querySelectorAll('.brand-mark stop')].every(s=>getComputedStyle(s).stopColor==='rgb(80, 215, 245)')"))
 assert.ok(await evaluate("!getComputedStyle(document.querySelector('.newproj')).backgroundImage.includes('179, 75, 232')"))

 assert.ok(await evaluate("!document.querySelector('.rc-experience button').disabled"))
 assert.equal(await evaluate("document.querySelector('.rc-selected [data-buy]').dataset.buy"),'99')
 const selectedStyle=await evaluate("(()=>{const card=document.querySelector('.rc-selected');return [getComputedStyle(card).backgroundImage,getComputedStyle(card).borderColor,getComputedStyle(card.querySelector('.rc-action')).backgroundColor]})()")
 for(const amount of [19.9,299,999,9.9,99]){
  await evaluate("document.querySelector('[data-buy=\""+amount+"\"]').closest('.rc-card').click()")
  assert.equal(await evaluate("document.querySelectorAll('.rc-selected').length"),1)
  assert.equal(await evaluate("document.querySelector('.rc-selected [data-buy]').dataset.buy"),String(amount))
  await waitFor("getComputedStyle(document.querySelector('.rc-selected')).borderColor==="+JSON.stringify(selectedStyle[1]))
  assert.deepEqual(await evaluate("(()=>{const card=document.querySelector('.rc-selected');return [getComputedStyle(card).backgroundImage,getComputedStyle(card).borderColor,getComputedStyle(card.querySelector('.rc-action')).backgroundColor]})()"),selectedStyle)
  assert.equal(await evaluate("document.querySelectorAll('[data-buy][aria-pressed=true]').length"),1)
  assert.equal(await evaluate("document.querySelector('#rcConfirm').open"),false,'Selecting the card does not start checkout')
 }
 await evaluate("document.querySelector('[data-buy=\"299\"]').closest('.rc-card').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))")
 assert.equal(await evaluate("document.querySelector('.rc-selected [data-buy]').dataset.buy"),'299')
 await evaluate("document.querySelector('#cAmt').focus()")

 assert.ok(await evaluate("document.querySelector('.rc-custom').classList.contains('rc-selected') && !document.querySelector('[data-buy=\"99\"]').closest('.rc-card').classList.contains('rc-selected')"))

 await evaluate("document.querySelector('#cAmt').value='200';document.querySelector('#cAmt').dispatchEvent(new Event('input'))")
 await waitFor("document.querySelector('#cPts').textContent==='1,333'")
 await evaluate("document.querySelector('#cGo').click()")
 await waitFor("document.querySelector('#rcConfirm').open")
 assert.equal(await evaluate("document.querySelector('#rcPoints').textContent"),'1,333 点')
 await evaluate("document.querySelector('#rcPay').focus()")
 assert.deepEqual(await evaluate("(()=>{const s=getComputedStyle(document.querySelector('#rcPay'));return [s.backgroundColor,s.outlineColor]})()"),['rgb(80, 215, 245)','rgb(80, 215, 245)'])
 assert.equal(await evaluate("getComputedStyle(document.querySelector('#rcConfirm')).getPropertyValue('--accent').trim()"),'#50d7f5')
 writeFileSync(dir+'/shop-confirm.png',Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))

 await evaluate("document.querySelector('.rc-close').click();document.querySelector('#cAmt').value='280';document.querySelector('#cAmt').dispatchEvent(new Event('input'))")
 await waitFor("!!document.querySelector('.rc-upgrade')");await evaluate("document.querySelector('.rc-upgrade').click()")
 await waitFor("document.querySelector('#cPts').textContent==='2,100'")
 assert.equal(await evaluate("document.querySelector('#cAmt').value"),'299')
 await evaluate("document.querySelector('#cAmt').value='9.9';document.querySelector('#cAmt').dispatchEvent(new Event('input'))")
 assert.ok(await evaluate("document.querySelector('#cGo').disabled && document.querySelector('#cAmt').getAttribute('aria-invalid')==='true'"))
 await evaluate("document.querySelector('#cAmt').value='200';document.querySelector('#cAmt').dispatchEvent(new Event('input'))")
 await waitFor("document.querySelector('#cPts').textContent==='1,333'")
 writeFileSync(dir+'/shop-desktop.png',Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
 await evaluate("document.querySelector('.rc-experience button').click()")
 await waitFor("document.querySelector('#rcConfirm').open")
 await evaluate("document.querySelector('#rcPay').click()")
 // 2026-09-21 起：确认弹窗原地换成付款弹层（同页二维码），不再跳收银台链接、不再锁整页
 await waitFor("document.querySelector('#payDlg')?.open && !document.querySelector('#rcConfirm').open")
 await waitFor("(()=>{const i=document.querySelector('#payQr');return i.complete&&i.naturalWidth>0})()")
 assert.equal(await evaluate("document.querySelector('#payAmount').textContent"),'¥9.90')
 assert.match(await evaluate("document.querySelector('#payTimer').textContent"),/^请在 (29|30):\d\d 内完成支付$/)
 assert.equal(await evaluate("document.querySelector('#payLink').getAttribute('href')"),'https://simulation.invalid/checkout')
 assert.equal(await evaluate("getComputedStyle(document.querySelector('#payDone')).display"),'none','The finish button only appears once the order is settled')
 assert.equal(await evaluate("document.querySelector('#payTitle').textContent"),'超值体验')
 assert.ok(await evaluate("!document.querySelector('[data-buy=\"99\"]').disabled && !document.querySelector('#cAmt').disabled"),'Cards stay usable while the QR dialog is open')
 const browserOrder=String(store.prepare("SELECT orderId FROM orders WHERE sub='legacy' AND credited=0").get()!.orderId)
 const qr=await request('/api/topup/'+browserOrder+'/qr.svg');assert.equal(qr.status,404,'QR is per-user: the owner cannot fetch another account\'s code')
 const qrOwn=await fetch(base+'/api/topup/'+browserOrder+'/qr.svg',{headers:{cookie:'pop_sid=legacy-cookie'}});assert.equal(qrOwn.status,200);assert.match(qrOwn.headers.get('content-type')||'',/image\/svg\+xml/)
 writeFileSync(dir+'/shop-pay.png',Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
 // 关掉弹层：单还在、页面不锁、底下留一条能续付的
 await evaluate("document.querySelector('#payDlg .rc-close').click()")
 await waitFor("!document.querySelector('#payDlg').open && !!document.querySelector('#order.rc-pend #pendResume')")
 assert.ok(await evaluate("!document.querySelector('.rc-experience button').disabled && !document.querySelector('[data-buy=\"99\"]').disabled"),'Closing the QR dialog does not lock the page')
 assert.match(await evaluate("document.querySelector('#pendTimer').textContent"),/^剩余 (29|30):\d\d$/)
 await evaluate("document.querySelector('#pendResume').click()")
 await waitFor("document.querySelector('#payDlg').open")
 await evaluate("document.querySelector('#payDlg .rc-close').click()")
 // 刷新回来只 GET：那一条「待支付」画回来，弹层不自动弹
 await cdp('Page.reload');await waitFor("!!document.querySelector('#order.rc-pend #pendResume')")
 assert.ok(await evaluate("!document.querySelector('#payDlg')?.open"))
 assert.ok(await evaluate("!document.querySelector('.rc-experience button').disabled"),'A pending order never locks the cards after reload')
 // 弹层开着的时候到账：弹层换成到账态
 await evaluate("document.querySelector('#pendResume').click()");await waitFor("document.querySelector('#payDlg').open")
 writeFileSync(dir+'/pay-states.json',JSON.stringify({[first.orderId]:'failed',[retry.orderId]:'credited',[browserOrder]:'credited'}))
 await evaluate("window.dispatchEvent(new Event('focus'))")
 await waitFor("document.querySelector('#payDlg').classList.contains('rc-pay-ok') && !document.querySelector('#payDone').hidden")
 assert.match(await evaluate("document.querySelector('#payState').textContent"),/^已到账 \+90 点 · 当前余额 90 点$/)
 writeFileSync(dir+'/shop-paid.png',Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
 await evaluate("document.querySelector('#payDone').click()")
 await waitFor("!document.querySelector('#payDlg').open && !document.querySelector('#order.rc-pend')")
 await waitFor("document.querySelector('.rc-experience button').textContent==='已购买'")
 assert.equal(await evaluate("document.querySelector('#rcBalance').textContent"),'90')
 assert.equal((await fetch(base+'/api/topup/'+browserOrder+'/qr.svg',{headers:{cookie:'pop_sid=legacy-cookie'}})).status,410,'A credited order has no code to scan')
 await evaluate("document.querySelector('.rc-experience').click()")
 assert.ok(await evaluate("!document.querySelector('.rc-experience').classList.contains('rc-selected')"),'Purchased experience cannot be selected')

 assert.equal(store.prepare("SELECT count(*) n FROM credit_ledger WHERE sub='legacy' AND kind='topup'").get()!.n,1)
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await delay(250)
 assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth && [...document.querySelectorAll('.rc-card')].every(c=>c.scrollWidth<=c.clientWidth+1)"))
 writeFileSync(dir+'/shop-mobile.png',Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
 // Owner can edit and preview the exact catalog through the real finance panel.
 await cdp('Network.setCookie',{name:'pop_sid',value:fixture.cookie,url:base})
 await cdp('Emulation.setDeviceMetricsOverride',{width:1600,height:1100,deviceScaleFactor:1,mobile:false})
 await cdp('Page.navigate',{url:base+'/canvas?film='+fixture.filmId})
 await waitFor("typeof setMemberTab==='function' && !!document.querySelector('#tabMembers')")
 await evaluate("document.querySelector('#welcome.on .go .btn')?.click();document.querySelector('#tabMembers').click()")
 await waitFor("!!document.querySelector('#adminTabContent')")
 await evaluate("setMemberTab('finance')")
 await waitFor("!!document.querySelector('[data-fin-promotion]')")
 await evaluate("document.querySelector('[data-fin-promotion]').click()")
 await waitFor("document.querySelectorAll('[data-tier]').length===4 && document.querySelector('[data-fin-ops]').getAttribute('aria-busy')==='false'")
 assert.equal(await evaluate("document.querySelector('[data-exp-points]').value"),'90')
 await evaluate("document.querySelector('[data-preview]').click()")
 await waitFor("document.querySelector('[data-result]').textContent.includes('1,333')")
 await evaluate("document.querySelector('[data-save]').click()")
 await waitFor("document.querySelector('[data-result]').textContent.includes('已保存')")
 writeFileSync(dir+'/admin-catalog.png',Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
 assert.deepEqual(errors,[])
 console.log('PASS: exact catalog quotes, invalid input, stale quote, concurrent experience hold, failed release, replay after credit, campaign isolation, admin validation, ledger idempotency, real shop interactions/reload/payment recovery, desktop/mobile, exclusive selection styling across all tiers/custom/keyboard, cyan shell/dialog/focus palette. Real payments: 0. Evidence: '+dir)
}finally{store?.close();ws?.close();for(const child of [chrome,server])if(child&&child.exitCode===null){const done=once(child,'exit');child.kill('SIGKILL');await done}}
