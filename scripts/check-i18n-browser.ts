/** Authenticated development-instance UI check. Caller owns temporary session and preference cleanup. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import type { Readable, Writable } from 'node:stream'
const base=process.env.I18N_BROWSER_URL, cookie=process.env.I18N_BROWSER_SESSION
if(!base||!cookie)throw Error('Set I18N_BROWSER_URL and a temporary I18N_BROWSER_SESSION (never printed).')
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('Development loopback URL required')
const dir=mkdtempSync('/tmp/popxtv-i18n-browser-')
const browser=spawn('chromium',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--no-proxy-server','--remote-debugging-pipe','--user-data-dir='+dir+'/profile'],{stdio:['ignore','ignore','ignore','pipe','pipe']})
const input=browser.stdio[3] as Writable,output=browser.stdio[4] as Readable
let nextId=0,buffer=''
const pending=new Map<number,{resolve:(value:any)=>void,reject:(error:Error)=>void,timer:ReturnType<typeof setTimeout>}>()
const requests: {method:string,path:string}[]=[],errors:string[]=[]
const send=(method:string,params:Record<string,unknown>={},sessionId?:string):Promise<any>=>new Promise((resolve,reject)=>{
 const id=++nextId,timer=setTimeout(()=>{pending.delete(id);reject(Error('Browser command timed out: '+method))},20000)
 pending.set(id,{resolve,reject,timer});input.write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0')
})
output.setEncoding('utf8');output.on('data',(chunk:string)=>{
 buffer+=chunk;let end:number
 while((end=buffer.indexOf('\0'))>=0){
  const raw=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!raw)continue
  const m=JSON.parse(raw)
  if(m.method==='Fetch.requestPaused'){
   const u=new URL(m.params.request.url),method=m.params.request.method
   const local=u.origin===base,allowed=local&&(method==='GET'||method==='HEAD'||(method==='PUT'&&u.pathname==='/api/me/locale'))
   requests.push({method,path:local?u.pathname:'[external blocked]'})
   void send(allowed?'Fetch.continueRequest':'Fetch.failRequest',allowed?{requestId:m.params.requestId}:{requestId:m.params.requestId,errorReason:'BlockedByClient'},m.sessionId).catch(()=>{})
  }
  if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text)
  const p=pending.get(m.id);if(!p)continue;pending.delete(m.id);clearTimeout(p.timer)
  if(m.error)p.reject(Error(m.error.message));else p.resolve(m.result)
 }
})
const fail=(e:Error)=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(e)}pending.clear()}
browser.on('error',fail);browser.on('exit',()=>fail(Error('Browser exited')))
let sessionId:string
async function evaluate(expression:string, statements=false){
 const r=await send('Runtime.evaluate',{expression:'(async()=>{'+(statements?'':'return ')+expression+'})()',awaitPromise:true,returnByValue:true},sessionId)
 if(r.exceptionDetails)throw Error('Browser evaluation failed: '+r.exceptionDetails.text)
 return r.result?.value
}
async function waitFor(expression:string){
 const deadline=Date.now()+15000
 while(Date.now()<deadline){
  try{if(await evaluate(expression))return}catch(e){if(!/navigated|context.*destroyed|Cannot find context/i.test(String(e)))throw e}
  await new Promise(resolve=>setTimeout(resolve,80))
 }
 throw Error('Timed out waiting for '+expression)
}
async function navigating(expression:string){
 try{await evaluate(expression,true)}catch(e){if(!/navigated|context.*destroyed|Cannot find context/i.test(String(e)))throw e}
}

async function navigate(path:string){
 await send('Page.navigate',{url:base+path},sessionId)
 await waitFor("document.readyState==='complete'&&typeof window.popT==='function'")
}
try{
 await send('Browser.getVersion')
 const target=await send('Target.createTarget',{url:'about:blank'})
 sessionId=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId
 await send('Runtime.enable',{},sessionId);await send('Page.enable',{},sessionId);await send('Network.enable',{},sessionId)
 await send('Fetch.enable',{patterns:[{urlPattern:'*'}]},sessionId)
 await send('Network.setCookie',{name:'pop_sid',value:cookie,url:base,httpOnly:true,sameSite:'Lax'},sessionId)
 // Real authenticated API, not a mock user. All generation/model writes are blocked above.
 await navigate('/')
 await waitFor("document.querySelector('#topMenuBox .ap-row')")
 assert.equal(await evaluate("(await (await fetch('/api/me')).json()).role"),'owner')
 for(const theme of ['dark','light'])for(const width of [1440,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:width<768},sessionId)
  for(const locale of ['en','zh-CN']){
   await evaluate("fetch('/api/me/locale',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({locale:'"+locale+"'})}).then(r=>{if(!r.ok)throw Error('locale save failed')})")
   for(const path of ['/','/project','/library']){
    await navigate(path)
    await waitFor("document.querySelector('#topMenuBox .ap-row')")
    await evaluate("document.documentElement.classList.toggle('light',"+(theme==='light')+")")
    assert.equal(await evaluate('document.documentElement.lang'),locale)
    const label=await evaluate("document.querySelector('aside nav a[href=\"/project\"] span').textContent")
    assert.equal(label,locale==='en'?'Projects':'项目')
    assert.equal(await evaluate("document.querySelectorAll('aside .recent .mr-all').length"),1,'View All survives translation')
    await evaluate('apHover(1);apOpenLang()',true)
    await waitFor("getComputedStyle(document.querySelector('#topMenuBox')).opacity==='1'")
    assert.equal(await evaluate("document.querySelector('.ap-lng-hd span').textContent"),locale==='en'?'Choose a language':'切换语言')
    assert.equal(await evaluate("document.querySelectorAll('.ap-lng-btn:not(.off)').length"),2)
    const fits=await evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    if(!fits){
      console.log('Overflow details:',path,locale,width,await evaluate("JSON.stringify({vw:innerWidth,sw:document.documentElement.scrollWidth,elements:Array.from(document.querySelectorAll('body *')).filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&(r.right>innerWidth+1||r.left< -1)}).slice(0,12).map(el=>({tag:el.tagName,id:el.id,cls:el.className,left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right}))})"))
      const shot=await send('Page.captureScreenshot',{format:'png'},sessionId);writeFileSync(dir+'/overflow.png',Buffer.from(shot.data,'base64'));console.log('Overflow screenshot:',dir+'/overflow.png')
    }
    assert.ok(fits,'no horizontal overflow')
    if(path==='/project')assert.equal(await evaluate('document.title'),locale==='en'?'Projects · PopxTV':'项目 · PopxTV')
    if(path==='/'){
     assert.equal(await evaluate("document.querySelector('.home-agent-title').textContent"),locale==='en'?'Chat with PopxTV about your creative ideas':'和 PopxTV 聊聊创作想法')
     const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},sessionId)
     writeFileSync(dir+'/'+theme+'-'+width+'-'+locale+'.png',Buffer.from(shot.data,'base64'))
    }
    await evaluate('apCloseLang();editNickname()',true)
    assert.equal(await evaluate("document.querySelector('#apNickOk').textContent"),locale==='en'?'Save':'保存')
    await evaluate("document.querySelector('#apNick').close()")
   }
  }
  console.log('✓ Authenticated UI: '+theme+' '+width+'px, zh/en home, projects, library, menu, nickname and layout')
 }
 // A failed preference write must stay on the same page and display an error.
 await evaluate("apHover(1);apOpenLang();window.__savedFetch=window.fetch;window.fetch=async()=>new Response('{}',{status:500});await apSwitchLang('en');window.fetch=window.__savedFetch",true)
 assert.ok(await evaluate("document.querySelector('[data-lang-error]').textContent.length>0"))
 // Real click-path language switch retains the current path and query.
 await navigate('/project?folder=')
 await waitFor("document.querySelector('#topMenuBox .ap-row')")
 await navigating("apHover(1);apOpenLang();document.querySelector('.ap-lng-btn[onclick*=\"en\"]').click()")
 await waitFor("document.documentElement.lang==='en'&&document.readyState==='complete'")
 assert.equal(await evaluate('location.pathname+location.search'),'/project?folder=')
 // An unsent home draft must survive switching without creating a project or sending a message.
 await navigate('/')
 await waitFor("document.querySelector('#homeAgentInput')&&typeof window.popBeforeLocaleChange==='function'")
 await evaluate("document.querySelector('#homeAgentInput').textContent='i18n unsent draft verification';document.querySelector('#homeAgentInput').dispatchEvent(new Event('input'))",true)
 await navigating("apHover(1);apOpenLang();document.querySelector('.ap-lng-btn[onclick*=\"zh-CN\"]').click()")
 await waitFor("document.documentElement.lang==='zh-CN'&&document.querySelector('#homeAgentInput')?.textContent==='i18n unsent draft verification'")
 await evaluate("document.querySelector('#homeAgentInput').textContent='';document.querySelector('#homeAgentInput').dispatchEvent(new Event('input'))",true)
 // Anonymous login page and return target survive a switch.
 await send('Network.deleteCookies',{name:'pop_sid',url:base},sessionId)
 await navigate('/login?returnTo=%2Fproject%3Ffolder%3D')
 await navigating("void switchLang('en')")
 await waitFor("document.documentElement.lang==='en'&&document.readyState==='complete'")
 assert.equal(await evaluate("document.querySelector('label[for=username]').textContent"),'Username')
 await navigating("void switchLang('zh-CN')")
 await waitFor("document.documentElement.lang==='zh-CN'&&document.readyState==='complete'")
 assert.equal(await evaluate("new URLSearchParams(location.search).get('returnTo')"),'/project?folder=')
 assert.equal(errors.length,0,'no uncaught runtime exceptions')
 console.log('✓ Preference failure handling, actual menu switch, unsent draft, anonymous login and returnTo preserved')
 console.log('Browser screenshots: '+dir)
}finally{
 for(const p of pending.values())clearTimeout(p.timer)
 input.destroy();output.destroy();browser.kill()
}
