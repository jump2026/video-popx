/** Offline Chromium: actual assistant UI and DOM patcher, intercepted API only, no application listener. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Readable, Writable } from 'node:stream'
import { offlineBrowser } from './lib/offline-browser.ts'
import { PAGE } from '../src/web/page.ts'
import { injectI18n } from '../src/i18n/inject.ts'
import { FINANCE_CONTROLS_JS } from '../src/web/finance-controls.ts'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-admin-agents-browser-'))
const begin = PAGE.indexOf('let agentData = null')
const end = PAGE.indexOf('\nconst MB_COLS =', begin)
assert.ok(begin >= 0 && end > begin, 'use the actual assistant editor')
const editor = PAGE.slice(begin, end)
const patch = PAGE.slice(PAGE.indexOf('function adminPatch('), PAGE.indexOf('function renderMembers()'))
const styles = [...PAGE.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n')
const fixture = {
  channel: 'custom', defaultGroup: 'auto', fromEnv: false, modelsError: '', billing: [], canManageBilling: true,
  groups: [{ name: 'auto', configured: true }, { name: '不应显示的分组', configured: false }],
  personas: [
    { id: 'old-pro', name: '莎莎', groupName: 'auto', model: 'doubao-seed-2.1-pro', wire: '' },
    { id: 'old-turbo', name: '媞米', groupName: 'auto', model: 'doubao-seed-2.1-turbo', wire: '' },
  ],
  models: ['doubao-seed-2.1-pro', 'doubao-seed-2.1-turbo', 'doubao-seed-2-1-pro-260628'].map(id => ({
    id, groups: ['auto'], fresh: true, ratio: null, completionRatio: null,
  })),
}
const prelude = `
window.errors=[];window.addEventListener('error',e=>errors.push(e.message));window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
const check=(ok,label)=>{if(!ok)throw Error(label)};
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=s=>document.querySelector(s),me={admin:{super:true}};
function toast(){};function dragRows(){};
window.confirm=()=>{throw Error('assistant test must not use browser confirm')};
window.alert=()=>{throw Error('unexpected browser alert')};
window.calls=[];window.probeOK=false;
const fixture=${JSON.stringify(fixture)};
window.fetch=async()=>{throw Error('unexpected network request')};
const api=async(path,options)=>{
  calls.push({path,method:options&&options.method||'GET',body:options&&JSON.parse(options.body)});
  await new Promise(r=>setTimeout(r,20));
  if(path==='/admin/agents?refresh=1')return structuredClone(fixture);
  if(path==='/admin/agents'&&options.method==='POST'){
    const next=JSON.parse(options.body).personas;
    check(next.length===3,'unchanged failing assistants do not block adding one');
    check(next[0].model==='doubao-seed-2.1-pro','old model ID is preserved');
    fixture.personas=structuredClone(next);fixture.fromEnv=false;
    return {personas:structuredClone(next),fromEnv:false,validation:'configuration-only'};
  }
  if(path==='/admin/agents/probe'){
    const body=JSON.parse(options.body),p=fixture.personas.find(p=>p.id===body.id);
    check(body.confirmPaid===true,'explicit confirmation is sent');
    p.testFailures=(p.testFailures||[]).filter(f=>f.wire!==body.wire);
    if(!probeOK)p.testFailures.push({groupName:p.groupName,wire:body.wire,label:'测试不通过',failedAt:Date.now(),expiresAt:Date.now()+1800000});
    if(probeOK)p.wire=body.wire;
    return {id:p.id,model:p.model,groupName:p.groupName,wire:body.wire,ok:probeOK,
      why:probeOK?'调了 list_nodes':'HTTP 404：模型或接口不存在，或当前 Key 无权访问。Request id: '+('fixture_request_'.repeat(20)),
      testFailures:structuredClone(p.testFailures),personas:structuredClone(fixture.personas)};
  }
  throw Error('unexpected fixture API '+path);
};
`
const checks = `
const probeCalls=()=>calls.filter(c=>c.path==='/admin/agents/probe');
const finishDialog=async(run,action='cancel')=>{
  const dialog=document.getElementById('adminConfirmDialog');check(dialog&&dialog.open,'themed confirmation is open');
  dialog.querySelector(action==='submit'?'[data-confirm-submit]':'[data-confirm-cancel]').click();
  await run;document.getAnimations().forEach(a=>a.finish());await new Promise(r=>setTimeout(r,0));
};
const card=id=>document.querySelector('[data-agent-id="'+id+'"]');
const testButton=id=>card(id).querySelector('.ag-check button');
const layout=()=>{
  check(document.documentElement.scrollWidth<=innerWidth+1,'page has no horizontal overflow');
  for(const el of document.querySelectorAll('.ag-check,.ag-check-actions,.ag-top'))check(el.scrollWidth<=el.clientWidth+1,'controls wrap without overflow');
  for(const button of document.querySelectorAll('.ag-check button')){const r=button.getBoundingClientRect();check(r.left>=0&&r.right<=innerWidth,'test buttons fit');}
};
check(document.querySelectorAll('[data-agent-id]').length===2,'existing assistants rendered');
check(!document.querySelector('[onclick*="agSave(true)"]'),'no force-save action');
check(document.querySelector('.ag-bar .ag-go').disabled,'unchanged saved config cannot be submitted again');
agGroupPick(0);check(!document.querySelector('.ag-gpop').textContent.includes('不应显示'),'unconfigured credential group hidden');agGroupPick(0);
agDraft[0].name='莎莎（编辑中）';await agRefreshModels();check(agDraft[0].name==='莎莎（编辑中）','refresh keeps unsaved name');
agAdd();const added=agDraft[2].id;
agSet(2,'doubao-seed-2-1-pro-260628');check(agDraft[2].model==='doubao-seed-2-1-pro-260628','select exact model ID');
agSet(2,'not-in-key-directory');check(agDraft[2].model==='doubao-seed-2-1-pro-260628','cannot pick global-only model');
check(testButton(added).disabled,'unsaved model cannot be tested');await agTest(added);check(probeCalls().length===0,'no test before saving');
await agSave();check(probeCalls().length===0,'saving sends no model probe');check(!testButton(added).disabled,'saved assistant can be tested separately');
check(document.querySelector('.ag-msg').textContent.includes('未调用模型'),'save is not shown as a generation test');
let pendingTest=agTest('old-pro');
let dialog=document.getElementById('adminConfirmDialog');
check(dialog.open&&dialog.textContent.includes('可能产生费用')&&dialog.textContent.includes('doubao-seed-2.1-pro'),'model identity and cost are explicit');
check(document.activeElement===dialog.querySelector('[data-confirm-cancel]'),'initial focus is on cancel, not the paid action');
check(probeCalls().length===0,'opening confirmation sends no request');
renderMembers();check(dialog.open,'background render does not dismiss confirmation');
await finishDialog(pendingTest);check(probeCalls().length===0,'cancelling confirmation sends no request');
pendingTest=agTest('old-pro');dialog.dispatchEvent(new Event('cancel',{cancelable:true}));await pendingTest;document.getAnimations().forEach(a=>a.finish());await new Promise(r=>setTimeout(r,0));
check(probeCalls().length===0,'Escape cancellation sends no request');
pendingTest=agTest('old-pro');dialog.querySelector('.admin-dialog__head button').click();await pendingTest;document.getAnimations().forEach(a=>a.finish());await new Promise(r=>setTimeout(r,0));
check(probeCalls().length===0,'close button sends no request');
pendingTest=agTest('old-pro');dialog.dispatchEvent(new PointerEvent('pointerdown',{clientX:0,clientY:0}));dialog.dispatchEvent(new MouseEvent('click',{clientX:0,clientY:0}));await pendingTest;document.getAnimations().forEach(a=>a.finish());await new Promise(r=>setTimeout(r,0));
check(probeCalls().length===0,'backdrop cancellation sends no request');
const beforeName=agDraft[0].name;agDraft[0].name='<img src=x onerror=alert(1)>';
pendingTest=agTest('old-pro');check(!dialog.querySelector('img')&&dialog.textContent.includes('<img src=x'),'assistant name is rendered as plain text');await finishDialog(pendingTest);agDraft[0].name=beforeName;
pendingTest=agTest('old-pro');const beforeModel=agDraft[0].model;agDraft[0].model='changed-while-confirming';await finishDialog(pendingTest,'submit');agDraft[0].model=beforeModel;
check(probeCalls().length===0,'a changed configuration needs a new confirmation');
pendingTest=agTest('old-pro');const duplicate=agTest('old-pro');check(document.querySelectorAll('dialog[open]').length===1,'double click opens only one confirmation');dialog.querySelector('[data-confirm-submit]').click();dialog.querySelector('[data-confirm-submit]').click();await Promise.all([pendingTest,duplicate]);document.getAnimations().forEach(a=>a.finish());await new Promise(r=>setTimeout(r,0));check(probeCalls().length===1,'double-click tests once');
check(card('old-pro').querySelector('[role="status"]').textContent.includes('HTTP 404'),'concrete failure stays on correct assistant');
check(card('old-pro').querySelector('[role="status"]').textContent.includes('fixture_request_'),'request ID is retained');
check(!card('old-turbo').querySelector('[role="status"]').textContent.includes('HTTP 404'),'failure is not attributed to another assistant');
check(card('old-pro').querySelector('.ag-failed').textContent==='测试不通过','failed assistant gets advisory badge');
check(!testButton('old-pro').disabled,'failed test does not disable another explicit test');
layout();
agProtocol('old-pro','chat');check(!card('old-pro').querySelector('[role="status"]').textContent.includes('HTTP 404'),'test result is scoped to selected interface');check(!card('old-pro').querySelector('.ag-failed'),'Responses badge does not mark Chat');agProtocol('old-pro','responses');
agProtocols[added]='chat';probeOK=true;await finishDialog(agTest(added),'submit');
check(probeCalls().length===2&&probeCalls()[1].body.wire==='chat','selected protocol makes one explicit call');
check(agDraft[2].wire==='chat'&&agentData.personas[2].wire==='chat','only successful tested interface is stored');
check(agDraft[0].wire==='','failed old assistant interface is not forged');
agDraft[1].name='媞米（未保存）';await agRefreshModels();check(agDraft[1].name==='媞米（未保存）','refresh after test still retains drafts');
agPick(2);check(document.querySelector('.ag-pop').textContent.includes('报价未知'),'unknown price is not free');agPick(2);
layout();
agentData.modelsError='fixture directory unavailable';agentData.models=[];renderMembers();check(card('old-turbo').querySelector('[role="status"]').textContent.includes('未完整读取'),'directory failure is not presented as proven model absence');agentData.modelsError='';agentData.models=structuredClone(fixture.models);renderMembers();
agentData.fromEnv=true;renderMembers();check(!document.querySelector('.ag-bar .ag-go').disabled,'environment defaults can be materialized without changing model IDs');check(testButton(added).disabled,'default configuration must be saved before testing');
agentData.fromEnv=false;renderMembers();layout();check(errors.length===0,errors.join(';'));
const failed={groupName:'auto',wire:'chat',label:'测试不通过',failedAt:Date.now(),expiresAt:Date.now()+1800000};
const picked=agentData.models.find(m=>m.id==='doubao-seed-2-1-pro-260628');picked.testFailures=[failed];
agProtocols[added]='chat';agPick(2);
const flagged=Array.from(document.querySelectorAll('.ag-o')).find(b=>b.textContent.includes(picked.id));
check(flagged&&flagged.querySelector('.ag-failed')&&!flagged.disabled,'failed model remains selectable in dropdown');
agDraft[2].model='';agSet(2,picked.id);check(agDraft[2].model===picked.id,'selection is not rejected because of badge');
const originalNow=Date.now;Date.now=()=>originalNow()+1800001;renderMembers();check(!document.querySelector('.ag-failed'),'badges expire after 30 minutes');Date.now=originalNow;
picked.testFailures=[{...failed,expiresAt:Date.now()+80}];renderMembers();check(card(added).querySelector('.ag-failed'),'short fixture badge rendered');
await new Promise(r=>setTimeout(r,140));check(!card(added).querySelector('.ag-failed'),'expiry removes badge without reload or changing selection');
check(agDraft[2].model===picked.id,'automatic expiry preserves selection');layout();
testButton('old-pro').focus();window.previewTest=agTest('old-pro');dialog=document.getElementById('adminConfirmDialog');
document.getAnimations().forEach(a=>a.finish());
const bounds=dialog.getBoundingClientRect();check(bounds.left>=0&&bounds.right<=innerWidth&&bounds.top>=0&&bounds.bottom<=innerHeight,'confirmation fits actual viewport');
check(dialog.scrollWidth<=dialog.clientWidth+1,'confirmation has no horizontal overflow');
check(dialog.querySelector('[data-confirm-submit]').textContent==='确认并测试','primary action names the paid operation');
check(probeCalls().length===2,'preview does not submit');
document.getElementById('result').textContent='PASS';
`
const html = injectI18n('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<style>' + styles + 'body{margin:0;padding:20px;height:auto;overflow:auto}#members{display:block!important;position:static!important;overflow:visible!important;max-width:1180px;margin:auto;height:auto!important}#adminRoot{width:100%}</style>' +
  '</head><body><div id="members"><div id="adminRoot"></div></div><pre id="result" hidden>pending</pre><script>' +
  prelude + FINANCE_CONTROLS_JS + patch + 'function renderMembers(){adminPatch(document.getElementById("adminRoot"),agentsPane())}' + editor +
  ';agentData=structuredClone(fixture);agDraft=structuredClone(fixture.personas);renderMembers();' +
  '(async()=>{try{' + checks + '}catch(e){document.getElementById("result").textContent="FAIL: "+e.stack}})();</script></body></html>','zh-CN')
const browser=spawn('chromium',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND','--remote-debugging-pipe','--user-data-dir='+join(dir,'profile')],{stdio:['ignore','ignore','ignore','pipe','pipe']})
const input=browser.stdio[3] as Writable,output=browser.stdio[4] as Readable
let nextId=0,buffer=''
const pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>()
const send=(method:string,params:Record<string,unknown>={},sessionId?:string):Promise<any>=>new Promise((resolve,reject)=>{
 const id=++nextId,timer=setTimeout(()=>{pending.delete(id);reject(Error('Browser command timed out: '+method))},15000)
 pending.set(id,{resolve,reject,timer});input.write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0')
})
output.setEncoding('utf8');output.on('data',(chunk:string)=>{
 buffer+=chunk;let end:number
 while((end=buffer.indexOf('\0'))>=0){const raw=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!raw)continue;const message=JSON.parse(raw),waiter=pending.get(message.id);if(!waiter)continue;clearTimeout(waiter.timer);pending.delete(message.id);if(message.error)waiter.reject(Error(message.error.message));else waiter.resolve(message.result)}
})
const fail=(error:Error)=>{for(const waiter of pending.values()){clearTimeout(waiter.timer);waiter.reject(error)}pending.clear()}
browser.on('error',fail);browser.on('exit',()=>fail(Error('Browser exited')))
try{
 await send('Browser.getVersion')
 for(const theme of ['dark','light'])for(const width of [1440,390]){
  const path=join(dir,'assistants-'+theme+'-'+width+'.html');writeFileSync(path,html.replace('<html ','<html class="'+theme+'" '))
  const {targetId}=await send('Target.createTarget',{url:'about:blank'})
  const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true})
  await send('Runtime.enable',{},sessionId);await send('Page.enable',{},sessionId)
  await send('Page.bringToFront',{},sessionId)
  await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<768},sessionId)
  await send('Page.navigate',{url:pathToFileURL(path).href},sessionId)
  const evaluated=await send('Runtime.evaluate',{expression:"new Promise(resolve=>{const until=Date.now()+10000;const poll=()=>{const value=document.getElementById('result')?.textContent;if(value&&value!=='pending')resolve({value,width:innerWidth});else if(Date.now()>until)resolve({value:'timed out',width:innerWidth});else setTimeout(poll,30)};poll()})",awaitPromise:true,returnByValue:true},sessionId)
  assert.equal(evaluated.result?.value?.value,'PASS',theme+' '+width+'px: '+JSON.stringify(evaluated.result?.value)+'\nArtifacts: '+dir)
  assert.equal(evaluated.result.value.width,width,'verify actual mobile viewport')
  const screenshot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},sessionId)
  writeFileSync(join(dir,'assistants-'+theme+'-'+width+'.png'),Buffer.from(screenshot.data,'base64'))
  const focused=await send('Runtime.evaluate',{expression:"document.activeElement.hasAttribute('data-confirm-cancel')",returnByValue:true},sessionId)
  assert.equal(focused.result.value,true,'safe default focus')
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27,nativeVirtualKeyCode:27},sessionId)
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27,nativeVirtualKeyCode:27},sessionId)
  const cancelled=await send('Runtime.evaluate',{expression:"(async()=>{await previewTest;document.getAnimations().forEach(a=>a.finish());await new Promise(r=>setTimeout(r,30));return {open:document.getElementById('adminConfirmDialog').open,requests:calls.filter(c=>c.path==='/admin/agents/probe').length,restored:document.activeElement===document.querySelector('[data-agent-id=old-pro] .ag-check button')}})()",awaitPromise:true,returnByValue:true},sessionId)
  assert.deepEqual(cancelled.result?.value,{open:false,requests:2,restored:true},'Escape closes without a call and restores focus')
  await send('Target.closeTarget',{targetId})
  console.log('✓ Chromium 助手 '+theme+' / '+width+'px：主题弹窗、取消与 Esc、单次确认、配置变化保护、焦点和布局通过')
 }
}finally{input.destroy();output.destroy();browser.kill()}
console.log('离线页面与截图：' + dir)

// Exercise the actual asynchronous dialog and status renderers in both languages.
const localizedChecks=String.raw`
(async()=>{try{
 const en=document.documentElement.lang==='en';
 agentData=structuredClone(fixture);agDraft=structuredClone(fixture.personas);renderMembers();
 await agRefreshModels();check(document.querySelector('.ag-msg').textContent===popT('admin:probeRefreshed'),'refresh status translated');
 const run=agTest('old-pro'),dialog=document.getElementById('adminConfirmDialog');
 for(const key of ['probeDescription','probeCost','probeNote','probeAssistant','probeModel','probeEndpoint','probeConfirm'])check(dialog.textContent.includes(popT('admin:'+key)),'translated dialog '+key);
 check(dialog.querySelector('[data-confirm-cancel]').textContent===popT('common:cancel'),'cancel translated');
 check(dialog.querySelector('.admin-dialog__head button').getAttribute('aria-label')===popT('common:close'),'close accessible label translated');
 check(dialog.textContent.includes('莎莎')&&dialog.textContent.includes('doubao-seed-2.1-pro'),'assistant and model identities preserved');
 if(en)check(!/[\u3400-\u9fff]/.test(dialog.textContent.replaceAll('莎莎','')),'English dialog has no system Chinese');
 const bounds=dialog.getBoundingClientRect();check(bounds.left>=0&&bounds.right<=innerWidth&&dialog.scrollWidth<=dialog.clientWidth+1,'localized dialog fits viewport');
 check(calls.filter(c=>c.path==='/admin/agents/probe').length===0,'opening dialog never probes');
 dialog.querySelector('[data-confirm-cancel]').click();await run;
 check(calls.filter(c=>c.path==='/admin/agents/probe').length===0,'cancel never probes');
 document.getAnimations().forEach(a=>a.finish());await new Promise(r=>setTimeout(r,0));
 probeOK=true;const confirmed=agTest('old-pro');document.querySelector('[data-confirm-submit]').click();await confirmed;
 check(calls.filter(c=>c.path==='/admin/agents/probe').length===1,'one confirmed fixture request');
 check(document.querySelector('.ag-check-msg').textContent===popT('admin:innerTestPassed')+popT('admin:probeCalledTool',{tool:'list_nodes'}),'successful tool result translated');
 check(document.querySelector('.ag-msg').textContent===popT('admin:probePassedNotice'),'success notice translated');
 check(!errors.length,errors.join(';'));window.localizedPreview=agTest('old-pro');document.getAnimations().forEach(a=>a.finish());check(calls.filter(c=>c.path==='/admin/agents/probe').length===1,'preview adds no model request');document.getElementById('i18nResult').textContent='PASS';
}catch(e){document.getElementById('i18nResult').textContent='FAIL: '+e.stack}})();
`
await offlineBrowser((['zh-CN','en'] as const).map(locale=>({name:'assistant-confirm-'+locale,html:injectI18n('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+styles+'body{margin:0;padding:12px}#adminRoot{max-width:1100px;margin:auto}</style></head><body><div id="members" style="display:block;position:static;height:auto"><div id="adminRoot"></div></div><pre id="i18nResult" hidden>pending</pre><script>'+prelude+FINANCE_CONTROLS_JS+patch+'function renderMembers(){adminPatch(document.getElementById("adminRoot"),agentsPane())}'+editor+localizedChecks+'</script></body></html>',locale)})))
