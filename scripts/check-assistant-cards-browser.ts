/** Real analytics page + HTTP + disposable database; no external requests or payments. */
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

const dir=mkdtempSync('/tmp/popxtv-hell-ui-assistant-cards-')
const probe=createServer().listen(0,'0.0.0.0');await once(probe,'listening')
const port=(probe.address() as {port:number}).port;await new Promise<void>(r=>probe.close(()=>r()))
const base='http://127.0.0.1:'+port
const server=spawn(process.execPath,['scripts/hell-fault-server.ts'],{env:{...process.env,DATA_DIR:dir,PORT:String(port),HOST:'0.0.0.0',POINTS_PER_YUAN:'8',ASSISTANT_CARD_TEST:'1',LLM_API_KEY:'simulation',LLM_DEFAULT_API_KEY:'simulation',OWNER_USERNAME:'ui-test',OIDC_CLIENT_ID:'simulation',OIDC_CLIENT_SECRET:'simulation',OIDC_REDIRECT_URI:base+'/auth/callback'},stdio:['ignore','pipe','pipe']})
for(const stream of [server.stdout,server.stderr])stream?.on('data',x=>appendFileSync(join(dir,'server.log'),x))
let chrome:ReturnType<typeof spawn>|undefined,ws:WebSocket|undefined,id=0
const pending=new Map<number,{resolve:(value:any)=>void,reject:(error:Error)=>void}>(),errors:string[]=[]
const cdp=(method:string,params:object={}):Promise<any>=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws!.send(JSON.stringify({id:n,method,params}))})
async function evaluate(expression:string){const r=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result?.value}
async function waitFor(expression:string){for(let i=0;i<100;i++){if(await evaluate(expression))return;await delay(100)}throw Error('Timed out: '+expression)}
try{
 let ready=false
 for(let i=0;i<100;i++){if(server.exitCode!==null)throw Error('Fixture server exited; see '+join(dir,'server.log'));try{await fetch(base);ready=true;break}catch{await delay(100)}}
 assert.ok(ready,'Fixture server must be listening')
 const fixture=JSON.parse(readFileSync(join(dir,'fixture.json'),'utf8'))
 const db=new DatabaseSync(join(dir,'popxtv.db'))
 db.prepare("INSERT INTO model_billing(modelId,chargeEnabled,markup,updatedAt,updatedBy,revision) VALUES ('old-model',1,1.8,?,'fixture',2),('grok-4.6',1,1.5,?,'fixture',1)").run(Date.now(),Date.now());db.close()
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
 await evaluate("setMemberTab('agents')")
 await waitFor("document.querySelectorAll('[data-agent-id]').length===3")
 await evaluate("document.querySelector('#welcome.on .go .btn')?.click()")
 await waitFor("!document.querySelector('#welcome.on')")
 const order=()=>evaluate("[...document.querySelectorAll('[data-agent-id]')].map(e=>e.dataset.agentId)")
 assert.deepEqual(await order(),['shasha','timi','peiji'])
 assert.equal(await evaluate("document.querySelectorAll('[data-agent-billing]').length"),3)
 assert.ok(await evaluate("[...document.querySelectorAll('[data-agent-id]')].every(e=>e.matches('.mdl-r')&&e.querySelectorAll('[role=switch]').length===1)"),'same card and switch system as models/tools')
 assert.equal(await evaluate("document.querySelector('[data-agent-billing=old-model]')"),null)
 await evaluate("document.querySelector('[data-agent-id=timi] [role=switch]').click()")
 await waitFor("document.querySelector('[data-agent-id=timi] [role=switch]').getAttribute('aria-checked')==='false'&&!document.querySelector('[data-agent-id=timi] [role=switch]').disabled")
 const stateDb=new DatabaseSync(join(dir,'popxtv.db'),{readOnly:true})
 assert.equal(stateDb.prepare("SELECT chargeEnabled FROM model_billing WHERE modelId='grok-4.6'").get()!.chargeEnabled,0)
 assert.equal(stateDb.prepare("SELECT markup FROM model_billing WHERE modelId='grok-4.6'").get()!.markup,1.5)
 assert.equal(stateDb.prepare("SELECT chargeEnabled FROM model_billing WHERE modelId='old-model'").get()!.chargeEnabled,1,'historical policy retained without extra switch')
 const drag=await evaluate("(()=>{const es=[...document.querySelectorAll('[data-agent-id]')],a=es[0].querySelector('.ag-grip').getBoundingClientRect(),b=es[2].querySelector('.ag-grip').getBoundingClientRect();return {x:a.x+5,y:a.y+8,to:b.y+8}})()")
 await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:drag.x,y:drag.y})
 await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:drag.x,y:drag.y,button:'left',clickCount:1})
 for(let i=1;i<=8;i++)await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:drag.x,y:drag.y+(drag.to-drag.y)*i/8,button:'left',buttons:1})
 await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:drag.x,y:drag.to,button:'left',clickCount:1})
 assert.deepEqual(await order(),['timi','peiji','shasha'],'pointer drag changes order')
 await evaluate("document.querySelector('.ag-go').click()")
 await waitFor("!agBusy&&!agDirty()")
 assert.deepEqual(stateDb.prepare('SELECT id FROM agent_personas ORDER BY slot').all().map(r=>r.id),['timi','peiji','shasha'],'saved order persists in database')
 assert.ok(!readFileSync(join(dir,'server.log'),'utf8').includes('probe failed'))
 await evaluate("loadAgentCfg()")
 await waitFor("document.querySelectorAll('[data-agent-id]').length===3&&!agDirty()")
 assert.deepEqual(await order(),['timi','peiji','shasha'],'order survives reload')
 await evaluate("document.querySelector('[data-agent-id=shasha] .ag-grip').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}))")
 assert.deepEqual(await order(),['timi','shasha','peiji'],'keyboard sorting supported')
 await evaluate("document.querySelector('.ag-go').click()")
 await waitFor("!agBusy&&!agDirty()")
 await evaluate("document.querySelector('[data-agent-id=peiji] .ag-pk').click()")
 assert.ok(await evaluate("!!document.querySelector('.ag-pop')"),'model picker still works')
 await evaluate("agOpen=-1;renderMembers();document.querySelector('[data-agent-id=peiji] .ag-gr').click()")
 assert.ok(await evaluate("!!document.querySelector('.ag-gpop')"),'group picker still works')
 await evaluate("agGroupOpen=-1;renderMembers()")
 await evaluate("agDraft[0].model='unsaved-model';renderMembers()")
 assert.ok(await evaluate("document.querySelector('[data-agent-id=timi] [role=switch]').disabled"),'unsaved model cannot change live billing')
 await evaluate("agDraft[0].model='grok-4.6';agentData.canManageBilling=false;renderMembers()")
 assert.ok(await evaluate("[...document.querySelectorAll('[role=switch]')].every(b=>b.disabled)"),'non-super-admin switches read only')
 await evaluate("agentData.canManageBilling=true;renderMembers();document.querySelector('[data-agent-id=shasha] [role=switch]').click()")
 await waitFor("document.querySelector('[data-agent-id=shasha] [role=switch]').getAttribute('aria-checked')==='true'&&!document.querySelector('[data-agent-id=shasha] [role=switch]').disabled")

 writeFileSync(join(dir,'assistant-cards-desktop.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
 await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false})
 await delay(200)
 assert.ok(await evaluate("[...document.querySelectorAll('[data-agent-id]')].every(e=>e.scrollWidth<=e.clientWidth+1)"),'cards fit mobile')
 writeFileSync(join(dir,'assistant-cards-mobile.png'),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))
 assert.equal(stateDb.prepare('SELECT COUNT(*) n FROM llm_spend').get()!.n,0,'reordering does not call paid probes')
 stateDb.close()
 assert.deepEqual(errors,[])
 console.log('PASS: 3 assistant cards/3 switches, stale policy omitted, billing write preserves markup, pointer/keyboard sort saved and reloaded, selectors and mobile; '+dir)
}finally{
 ws?.close()
 for(const child of [chrome,server])if(child&&child.exitCode===null){const done=once(child,'exit');child.kill('SIGKILL');await done}
}
