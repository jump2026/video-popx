/** Chromium over a pipe: file fixtures only, no application or HTTP listener. */
import { spawn } from 'node:child_process'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Readable, Writable } from 'node:stream'

export async function offlineBrowser(fixtures: {name:string;html:string}[], widths=[1440,390]) {
 const dir=mkdtempSync('/tmp/popxtv-i18n-offline-')
 const browser=spawn('chromium',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND','--remote-debugging-pipe','--user-data-dir='+join(dir,'profile')],{stdio:['ignore','ignore','ignore','pipe','pipe']})
 const input=browser.stdio[3] as Writable, output=browser.stdio[4] as Readable
 let nextId=0,buffer=''
 const pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>()
 const send=(method:string,params:Record<string,unknown>={},sessionId?:string):Promise<any>=>new Promise((resolve,reject)=>{
  const id=++nextId,timer=setTimeout(()=>{pending.delete(id);reject(Error('Chromium command timed out: '+method))},20000)
  pending.set(id,{resolve,reject,timer});input.write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0')
 })
 const fail=(error:Error)=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(error)}pending.clear()}
 browser.on('error',fail);browser.on('exit',()=>fail(Error('Chromium exited')))
 output.setEncoding('utf8');output.on('data',(chunk:string)=>{
  buffer+=chunk;let end:number
  while((end=buffer.indexOf('\0'))>=0){const raw=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!raw)continue;const message=JSON.parse(raw),p=pending.get(message.id);if(!p)continue;clearTimeout(p.timer);pending.delete(message.id);if(message.error)p.reject(Error(message.error.message));else p.resolve(message.result)}
 })
 let passed=false
 try{
  await send('Browser.getVersion')
  for(const fixture of fixtures){
   const path=join(dir,fixture.name+'.html');writeFileSync(path,fixture.html)
   for(const width of widths){
    const {targetId}=await send('Target.createTarget',{url:'about:blank'})
    const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true})
    // Block all network even if a fixture accidentally omits its fetch mock.
    await send('Network.enable',{},sessionId)
    await send('Network.setBlockedURLs',{urls:['http://*','https://*','ws://*','wss://*']},sessionId)
    await send('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:width<768},sessionId)
    await send('Page.navigate',{url:pathToFileURL(path).href},sessionId)
    const evaluated=await send('Runtime.evaluate',{expression:"new Promise(resolve=>{const until=Date.now()+12000;const poll=()=>{const value=document.getElementById('i18nResult')?.textContent;if(value&&value!=='pending')resolve({value,width:innerWidth});else if(Date.now()>until)resolve({value:'timed out',width:innerWidth});else setTimeout(poll,25)};poll()})",awaitPromise:true,returnByValue:true},sessionId)
    const value=evaluated.result?.value
    if(value?.value!=='PASS'||value.width!==width)throw Error(fixture.name+' / '+width+': '+JSON.stringify(value)+'\nFixtures: '+dir)
    if(process.env.I18N_KEEP_FIXTURES==='1'){
     const screenshot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},sessionId)
     writeFileSync(join(dir,fixture.name+'-'+width+'.png'),Buffer.from(screenshot.data,'base64'))
    }
    await send('Target.closeTarget',{targetId});console.log('✓ Chromium offline '+fixture.name+' / '+width+'px')
   }
  }
  passed=true
 }finally{
  fail(Error('Fixture complete'));input.destroy();output.destroy();browser.kill()
  if(passed&&process.env.I18N_KEEP_FIXTURES!=='1')rmSync(dir,{recursive:true,force:true})
  else console.log('离线页面与截图：'+dir)
 }
}
