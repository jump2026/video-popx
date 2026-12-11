import { checkDateRangeButtons } from './date-range-browser-check.ts'
/** Real finance page + HTTP + disposable database; no external requests or payments. */
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

const dir=mkdtempSync('/tmp/popxtv-hell-ui-finance-overview-')
const probe=createServer().listen(0,'0.0.0.0');await once(probe,'listening')
const port=(probe.address() as {port:number}).port;await new Promise<void>(r=>probe.close(()=>r()))
const base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['scripts/hell-fault-server.ts'],{env:{...process.env,DATA_DIR:dir,PORT:String(port),HOST:'0.0.0.0',POINTS_PER_YUAN:'8',OWNER_USERNAME:'ui-test',OIDC_CLIENT_ID:'simulation',OIDC_CLIENT_SECRET:'simulation',OIDC_REDIRECT_URI:base+'/auth/callback'},stdio:['ignore','pipe','pipe']})
for(const stream of [server.stdout,server.stderr])stream?.on('data',x=>appendFileSync(join(dir,'server.log'),x))
let chrome:ReturnType<typeof spawn>|undefined,ws:WebSocket|undefined,id=0
const pending=new Map<number,{resolve:(value:any)=>void,reject:(error:Error)=>void}>(),errors:string[]=[]
const cdp=(method:string,params:object={}):Promise<any>=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws!.send(JSON.stringify({id:n,method,params}))})
async function evaluate(expression:string){const r=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result?.value}
async function waitFor(expression:string){for(let i=0;i<100;i++){if(await evaluate(expression))return;await delay(100)}throw Error('Timed out: '+expression)}
async function loaded(){await waitFor("!!document.querySelector('.fin-card') && document.querySelector('[data-fin-result]').getAttribute('aria-busy')==='false'")}
const cardValues=()=>evaluate("[...document.querySelectorAll('.fin-card')].map(c=>[...c.querySelectorAll('b')].map(b=>b.textContent))")
try{
 let ready=false
 for(let i=0;i<100;i++){if(server.exitCode!==null)throw Error('Fixture server exited; see '+join(dir,'server.log'));try{await fetch(base);ready=true;break}catch{await delay(100)}}
 assert.ok(ready,'Fixture server must be listening')
 const fixture=JSON.parse(readFileSync(join(dir,'fixture.json'),'utf8'))
 const db=new DatabaseSync(join(dir,'popxtv.db')),now=Date.now(),old=now-90*86400000
 db.prepare("UPDATE users SET billing='credits',credits=52716 WHERE sub='ui-test'").run()
 const order=db.prepare("INSERT INTO orders(orderId,outTradeNo,sub,amountYuan,points,status,createdAt,updatedAt,credited,creditedAt) VALUES (?,?,'ui-test',?,?, 'credited',?,?,1,?)")
 order.run('recent','recent',10530,88013,now,now,now);order.run('old','old',100,800,old,old,old)
 const task=db.prepare("INSERT INTO artifacts(id,kind,variant,status,model,createdAt,updatedAt,userId,points,settled,refunded) VALUES (?,'image',1,'done','test',?,?,'ui-test',?,1,0)")
 task.run('recent',now,now,80);task.run('old',old,old,160)
 db.prepare("INSERT INTO llm_spend(id,sub,kind,model,yuan,createdAt) VALUES ('free','ui-test','agent','test',1.25,?),('paid','ui-test','agent','test',2.5,?)").run(now,now)
 db.prepare("INSERT INTO agent_charges(id,sub,sessionId,assistant,model,state,reserved,points,snapshot,spendId,pid,createdAt,updatedAt) VALUES ('paid','ui-test','session','assistant','test','settled',20,20,?,'paid',?,?,?)").run(JSON.stringify({charge:true,pointsPerYuan:8}),process.pid,now,now)
 db.close()
 const profile=join(dir,'chrome')
 chrome=spawn('chromium',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'})
 let chromePort=''
 for(let i=0;i<100;i++){try{chromePort=readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]!;break}catch{await delay(100)}}
 const targets=await(await fetch('http://127.0.0.1:'+chromePort+'/json/list')).json() as any[]
 ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);await once(ws,'open')
 ws.addEventListener('message',e=>{const m=JSON.parse(String(e.data));if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p?.reject(Error(m.error.message)):p?.resolve(m.result)}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text)})
 await cdp('Runtime.enable');await cdp('Page.enable');await cdp('Network.enable')
 await cdp('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false})
 await cdp('Network.setCookie',{name:'pop_sid',value:fixture.cookie,url:base})
 await cdp('Page.navigate',{url:base+'/canvas?film='+fixture.filmId})
 await waitFor("typeof setMemberTab==='function' && !!document.querySelector('#tabMembers')")
 await evaluate("document.querySelector('#welcome.on .go .btn')?.click();document.querySelector('#tabMembers').click()")
 await waitFor("!!document.querySelector('#adminTabContent')")
 await evaluate("setMemberTab('finance')");await loaded()
 /*
  * 10-13 起超管两排：收入 / 成本（生成进货·助手·手续费）/ 毛利（毛利率·累计扣退款）/ 可填项，
  * 余额（已收未交付）/ 充值 / 助手成本。收入 = 用掉的点 × 实付单价：10630 元 ÷ (52716 余额 + 260 已用) 点。
  * 夹具里的图片状态是 'done'（不是 'completed'），所以生成进货是 0 —— 进货口径在 check-finance-profit 里验。
  */
 assert.deepEqual(await cardValues(),[['20.07','52.17'],['3.75','0.00','3.75','0.00'],['16.32','81.3%','48.42'],[],['52,716','10,577.83'],['10,530.00','10,630.00'],['3.75','1.25','2.50']])
 assert.ok(await evaluate("document.querySelector('[data-fin-overview]').textContent.includes('期间助手成本（元）')"))
 assert.equal(await evaluate("document.querySelector('[data-fin-overview]').textContent.includes('创作消耗')"),false)
 assert.equal(await evaluate("document.querySelector('[data-fin-overview]').textContent.includes('期间到账点数')"),false)
 // 第一排三张卡：主数在同一条线，副行也在同一条线
 const rows=await evaluate("[...document.querySelectorAll('.fin-card')].slice(0,3).map(c=>[c.querySelector('b').getBoundingClientRect().y,c.querySelector('.fin-card-secondary b').getBoundingClientRect().y])")
 assert.ok(rows.every((r:number[])=>r[0]===rows[0][0]&&r[1]===rows[0][1]),JSON.stringify(rows))
 // 可填项真存得进去，存完重查一遍
 await evaluate("document.querySelector('[data-fin-fee]').value='0.6';document.querySelector('[data-fin-refund]').value='5';document.querySelector('[data-fin-set-save]').click()");await delay(300);await loaded()
 assert.deepEqual((await cardValues()).slice(1,3),[['3.87','0.00','3.75','0.12'],['16.20','80.7%','43.11']])
 assert.ok(await evaluate("document.querySelector('[data-fin-set-note]').textContent.includes('上次保存')"))
 await evaluate("document.querySelector('[data-fin-fee]').value='0';document.querySelector('[data-fin-refund]').value='0';document.querySelector('[data-fin-set-save]').click()");await delay(300);await loaded()
 writeFileSync(join(dir,'finance-desktop.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
 await evaluate("document.querySelector('[data-fin-field=from]').value='';document.querySelector('[data-fin-field=to]').value='';document.querySelector('[data-fin-search]').click()");await loaded()
 assert.deepEqual(await cardValues(),[['52.17','52.17'],['3.75','0.00','3.75','0.00'],['48.42','92.8%','48.42'],[],['52,716','10,577.83'],['10,630.00','10,630.00'],['3.75','1.25','2.50']])
 await evaluate("document.querySelector('[data-fin-field=user]').value='missing-user';document.querySelector('[data-fin-search]').click()");await loaded()
 assert.deepEqual(await cardValues(),[['0.00','0.00'],['0.00','0.00','0.00','0.00'],['0.00','—','0.00'],[],['0','0.00'],['0.00','0.00'],['0.00','0.00','0.00']])
 await evaluate("document.querySelector('[data-fin-field=user]').value='';document.querySelector('[data-fin-range=\"month\"]').click()");await loaded()
 await checkDateRangeButtons(evaluate,loaded,'data-fin-range','[data-fin-field=from]','[data-fin-field=to]')
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
 await delay(200)
 assert.equal(await evaluate("getComputedStyle(document.querySelector('.fin-cards')).gridTemplateColumns.split(' ').length"),2)
 assert.ok(await evaluate("[...document.querySelectorAll('.fin-card')].every(c=>c.scrollWidth<=c.clientWidth+1)"))
 writeFileSync(join(dir,'finance-mobile.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
 assert.deepEqual(errors,[])
 console.log('PASS: real finance page, RMB precision, paired periods, all-time/date/user filters, cost split, unchanged balance, desktop/mobile layout; '+dir)
}finally{
 ws?.close()
 for(const child of [chrome,server])if(child&&child.exitCode===null){const done=once(child,'exit');child.kill('SIGKILL');await done}
}
