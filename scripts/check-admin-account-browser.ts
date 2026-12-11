/** 后台原生账户页回归：离线 Chromium、拦截所有请求，不启动应用、不读取运行数据。 */
import assert from 'node:assert/strict'
import { injectI18n } from '../src/i18n/inject.ts'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Readable, Writable } from 'node:stream'
import { PAGE } from '../src/web/page.ts'
import { ADMIN_ACCOUNT_JS } from '../src/web/admin-account.ts'
import { ACCOUNT_PANEL_JS } from '../src/web/account-panel.ts'
import { BILLING_JS } from '../src/web/billing.ts'

const dir = mkdtempSync('/tmp/popxtv-admin-account-')
const patch = PAGE.slice(PAGE.indexOf('function adminPatch('), PAGE.indexOf('function renderMembers()'))
const render = PAGE.match(/function renderMembers\(\) \{[\s\S]*?\n\}/)![0]
const tabs = PAGE.match(/window\.setMemberTab = \(t\) => \{[\s\S]*?\n\}/)![0]
const css = [...PAGE.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n')
const prelude = String.raw`
window.errors=[];addEventListener('error',e=>errors.push(e.message));addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
const check=(ok,label)=>{if(!ok)throw Error(label)},tick=()=>new Promise(r=>setTimeout(r,30));
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=s=>document.querySelector(s);
let memberList=[],shareQueue=[],memberTab='account',trashList=[],keyAdmin={},dragBusy=false,modelData={};
let me={name:'示例账户',role:'owner',standalone:true,admin:{super:true,pages:['models','tools','agents','styles','trash']},aiChannels:[
 {kind:'llm',channel:'custom',configured:true,maskedKey:'••••••ABC123',baseUrl:'https://models.example.invalid/long-openai-compatible-route/v1'},
 {kind:'generation',channel:'popxtv',configured:true,maskedKey:'••••••XYZ789',baseUrl:'https://source.example.invalid'}]};
const storageAdminPane=()=>'<p>云存储</p>',modelsPane=()=>'<p>模型</p>';
let grants=[{id:'grant/fixture',client:'外部 AI 示例 <img src=x>',lastUsedAt:0}],confirmOK=false,defer=false;
window.calls=[];window.pending=[];window.copies=[];
window.confirm=()=>confirmOK;
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async t=>copies.push(t)}});
window.fetch=async()=>{throw Error('unexpected network request')};
const report={balance:0,topups:{yuan:0},daily:[],dailyModels:[],models:[],llm:[],choices:{models:[],projects:[]},counts:{orders:0,usage:1,ledger:0},orders:[],ledger:[],usage:[{createdAt:1793865600000,project:'示例项目',model:'示例图片模型',kind:'image',status:'done',statusLabel:'已完成',billingLabel:'源站已结算，实收 2 点'}]};
const api=async(path,opts)=>{
 calls.push({path,method:opts&&opts.method||'GET'});
 if(defer&&(path==='/me'||path==='/agent-grants'))await new Promise(r=>pending.push(r));
 if(path==='/me')return structuredClone(me);
 if(path==='/agent-grants')return structuredClone(grants);
 if(path==='/agent-grants/grant%2Ffixture'&&opts.method==='DELETE'){grants=[];return {ok:true}}
 if(path.startsWith('/billing?'))return structuredClone(report);
 throw Error('unexpected API '+path);
};
`
// 使用真实账单组件；分析组件有独立浏览器回归，此处隔离以专测挂载与页签状态。
const analysisStub = String.raw`
async function usageAnalysisMount(box){box._setAnalysisDates=()=>{};box._expandAnalysis=()=>{};}
`
const checks = String.raw`
const ownApi=()=>calls.every(c=>c.path==='/me'||c.path.startsWith('/agent-grants')||c.path.startsWith('/billing?'));
const layout=()=>{document.getAnimations().forEach(a=>a.finish());check(document.documentElement.scrollWidth<=innerWidth+1,'no page overflow');for(const el of document.querySelectorAll('.aa-channel,.aa-guide'))check(el.scrollWidth<=el.clientWidth+1,'long URLs fit');};
renderMembers();await tick();
check(document.querySelectorAll('.admin-nav a').length===0,'admin navigation stays inside the page');
check(!document.querySelector('iframe'),'native content rather than an embedded page');
const accountTab=[...document.querySelectorAll('.admin-nav button')].find(b=>b.textContent===popT('external:advanced'));
const billingTab=[...document.querySelectorAll('.admin-nav button')].find(b=>b.textContent===popT('workflow:accountLedger'));
check(accountTab&&billingTab&&accountTab.classList.contains('on'),'account tab is selected');
check(document.querySelectorAll('.aa-channel').length===2,'current channels remain in advanced settings');
check(document.querySelector('.aa-channels').textContent.includes('ABC123'),'masked key retained in settings');
check(!document.querySelector('[data-aa-grants] img'),'grant labels escaped');
const menu=apPanelHtml(me,{});check(!/ABC123|XYZ789|ap-channels|模型费用由所选渠道/.test(menu),'avatar menu has no channel or billing summary');
const safe=adminAccountChannels([{kind:'llm',channel:'custom',configured:true,maskedKey:'<img src=x>',baseUrl:'<svg onload=alert(1)>'}]);check(!safe.includes('<img')&&!safe.includes('<svg'),'channel fields escaped');
const before=calls.length,box=$('#accountSettingsBody'),guide=$('[data-aa-guide]'),copy=$('[data-aa-copy]');
renderMembers();renderMembers();check($('#accountSettingsBody')===box&&$('[data-aa-guide]')===guide&&calls.length===before,'polling preserves the mounted panel without rereading grants');
copy.click();await tick();check(copies.length===1&&copies[0].includes('/connect.md'),'copy works after polling');
$('[data-aa-revoke]').click();await tick();check(!calls.some(c=>c.method==='DELETE'),'cancelled revocation sends no request');
confirmOK=true;$('[data-aa-revoke]').click();await tick();check(calls.filter(c=>c.method==='DELETE').length===1&&!$('[data-aa-revoke]'),'confirmed revocation updates only this account');
billingTab.click();await tick();check(memberTab==='accountBilling'&&!!$('#accountBillingBody'),'billing switches in place');
const date=$('#accountBillingBody [data-from]');date.value='2026-11-01';$('#accountBillingBody [data-tab=usage]').click();await tick();
check($('#accountBillingBody').textContent.includes('源站已结算，实收 2 点'),'actual billing component displays channel receipt');
check($('#accountBillingBody [data-page]').textContent===popT('billing:pageSummary',{page:1,count:1}),'pagination translated without changing record count');
check($('#accountBillingBody').textContent.includes(popT('workflow:billingDisclaimer')),'channel billing policy translated');
const billing=$('#accountBillingBody');renderMembers();renderMembers();check($('#accountBillingBody')===billing&&$('#accountBillingBody [data-from]')===date&&date.value==='2026-11-01','polling preserves bill filters and selected usage tab');
check(ownApi(),'personal billing never calls global finance endpoints');
defer=true;setMemberTab('account');await tick();check(pending.length===2,'fixture holds two account reads');setMemberTab('accountBilling');defer=false;for(const resolve of pending.splice(0))resolve();await tick();check(!$('#accountSettingsBody')&&!!$('#accountBillingBody'),'late account responses cannot replace a different tab');
me={...me,role:'member',standalone:false,admin:{super:false,pages:['models']}};setMemberTab('account');await tick();
check(![...document.querySelectorAll('.admin-nav button')].some(b=>b.textContent===popT('admin:channelsTitle')||b.textContent===popT('admin:cloudStorage')),'personal settings do not grant owner configuration access');
me={...me,role:'owner',standalone:true,admin:{super:true,pages:['models','tools','agents','styles','trash']}};
if(new URLSearchParams(location.search).get('panel')==='billing'){setMemberTab('accountBilling');await tick();$('#accountBillingBody [data-tab=usage]').click();await tick();}else{setMemberTab('accountBilling');await tick();setMemberTab('account');await tick();}
check(ownApi()&&!calls.some(c=>c.path.includes('tokens')),'no provider call, token creation or paid request');
check(!errors.length,'no browser errors: '+errors.join(';'));layout();
if(window.__POPXTV_I18N__.locale==='en')for(const tab of document.querySelectorAll('.admin-nav button'))check(tab.scrollWidth<=tab.clientWidth+1,'English tab text is not clipped: '+tab.textContent);
const selected=document.querySelector('.admin-nav button.on').getBoundingClientRect(),nav=document.querySelector('.admin-nav').getBoundingClientRect();check(selected.left>=nav.left-1&&selected.right<=nav.right+1,'active tab remains visible on mobile');
document.getElementById('result').textContent='PASS';
`

// 用调试管道设置真实视口；仅 --window-size 会被部分 Chromium 限制到至少 500px。
const browser = spawn('chromium', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--disable-background-networking',
  '--disable-component-update', '--disable-sync', '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
  '--remote-debugging-pipe', '--user-data-dir=' + join(dir, 'profile'),
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
const input = browser.stdio[3] as Writable, output = browser.stdio[4] as Readable
let nextId = 0, buffer = ''
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()
const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> => new Promise((resolve, reject) => {
  const id = ++nextId
  const timer = setTimeout(() => { pending.delete(id); reject(new Error('Browser command timed out: ' + method)) }, 15000)
  pending.set(id, { resolve, reject, timer })
  input.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0')
})
output.setEncoding('utf8')
output.on('data', (chunk: string) => {
  buffer += chunk
  let end: number
  while ((end = buffer.indexOf('\0')) >= 0) {
    const raw = buffer.slice(0, end); buffer = buffer.slice(end + 1)
    if (!raw) continue
    const message = JSON.parse(raw), waiter = pending.get(message.id)
    if (!waiter) continue
    clearTimeout(waiter.timer); pending.delete(message.id)
    if (message.error) waiter.reject(new Error(message.error.message))
    else waiter.resolve(message.result)
  }
})
const fail = (error: Error) => { for (const waiter of pending.values()) { clearTimeout(waiter.timer); waiter.reject(error) }; pending.clear() }
browser.on('error', fail)
browser.on('exit', () => fail(new Error('Browser exited')))
try {
 await send('Browser.getVersion')
 for (const locale of ['zh-CN','en'] as const) for (const [theme, width] of [['dark', 1440], ['light', 390]] as const) {
  const html = '<!doctype html><html class="' + theme + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css +
    'body{margin:0;height:100vh;overflow:hidden}#members{display:block!important;position:absolute;inset:0}</style></head><body><div id="members"></div><pre id="result" hidden>pending</pre><script>' +
    prelude + BILLING_JS + analysisStub + ACCOUNT_PANEL_JS + ADMIN_ACCOUNT_JS + patch + render + tabs +
    ';(async()=>{try{' + checks + '}catch(e){document.getElementById("result").textContent="FAIL: "+e.stack}})();</script></body></html>'
  const path = join(dir, locale + '-' + theme + '.html')
  writeFileSync(path, injectI18n(html,locale))
  for (const panel of ['account', 'billing']) {
    const url = pathToFileURL(path)
    url.searchParams.set('panel', panel)
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    await send('Emulation.setDeviceMetricsOverride', { width, height: 1100, deviceScaleFactor: 1, mobile: width < 768 }, sessionId)
    await send('Page.navigate', { url: url.href }, sessionId)
    const evaluated = await send('Runtime.evaluate', {
      expression: "new Promise(resolve=>{const until=Date.now()+10000;const poll=()=>{const value=document.getElementById('result')?.textContent;if(value&&value!=='pending')resolve({value,width:innerWidth});else if(Date.now()>until)resolve({value:'timed out',width:innerWidth});else setTimeout(poll,30)};poll()})",
      awaitPromise: true, returnByValue: true,
    }, sessionId)
    assert.equal(evaluated.result?.value?.value, 'PASS', locale + ' ' + theme + ' ' + panel + ': ' + JSON.stringify(evaluated.result?.value) + '\nArtifacts: ' + dir)
    assert.equal(evaluated.result.value.width, width, '实际浏览器视口必须等于验收宽度')
    const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId)
    writeFileSync(join(dir, locale + '-' + theme + '-' + panel + '.png'), Buffer.from(screenshot.data, 'base64'))
    await send('Target.closeTarget', { targetId })
    console.log('✓ 原生后台 ' + locale + ' ' + panel + ' / ' + width + 'px：无跳转、权限、脱敏、复制撤销、刷新保留和过期响应通过')
  }
 }
} finally { input.destroy(); output.destroy(); browser.kill() }
console.log('离线页面与截图：' + dir)
