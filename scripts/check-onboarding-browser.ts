/** Chromium 离线页面验收；只打开 /tmp HTML，不监听端口，不启动应用。 */
import assert from 'node:assert/strict'
import { injectI18n } from '../src/i18n/inject.ts'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { HOME_PAGE } from '../src/web/home.ts'
import { PAGE } from '../src/web/page.ts'
import { ONBOARDING_CSS, ONBOARDING_JS } from '../src/web/onboarding.ts'

const dir = mkdtempSync(join(tmpdir(),'popxtv-onboarding-browser-'))
for (const k of Object.keys(process.env)) if (/^(DATA_DIR|POPX_|LLM_|OIDC_|QWEN_|BYTEPLUS_|OPENGW_)/.test(k)) delete process.env[k]
process.env.DATA_DIR = join(dir,'data')
mkdirSync(process.env.DATA_DIR)
const { handleSetup } = await import('../src/setup/index.ts')
const { db } = await import('../src/db/index.ts')
const missing = {canConfigure:true,showQuickStart:true,channels:{llm:{channel:'popxtv',configured:false,needsAttention:false},generation:{channel:'popxtv',configured:false,needsAttention:false}}}
const me = {sub:'mock-browser-owner',name:'创作者',role:'owner',standalone:true,credits:0,spent:0,onboarding:missing,admin:{super:true,pages:[]}}
const fixture = {source:{configured:false,managedBy:'none',state:null},encryption:{mode:'unconfigured',ready:false,managedBy:'none',plaintext:1,legacy:0,fingerprint:null,keyFile:null,error:''},defaultSourceBaseUrl:'https://example.invalid',items:['llm','generation'].map(kind=>({kind,label:kind==='llm'?'大模型':'图片 / 视频 / 音频',protocol:kind==='llm'?'OpenAI 兼容接口':'PopX 生成网关协议',channel:'popxtv',channelSource:'default',custom:{keySource:'none',baseUrlSource:'default',baseUrl:'https://custom.example.invalid'+(kind==='llm'?'/v1':''),defaultBaseUrl:'https://custom.example.invalid',keyEnvs:[],baseUrlEnv:''}}))}

const prelude = 'window.obErrors=[];window.addEventListener("error",e=>obErrors.push(e.message));window.addEventListener("unhandledrejection",e=>obErrors.push(String(e.reason)));window.mockMe='+JSON.stringify(me)+';window.mockAdmin='+JSON.stringify(fixture)+';window.obRequests=[];window.mockSaveError=false;window.fetch=async function(input,init){const p=String(input);if(!p.startsWith("/api/"))throw Error("禁止外网请求");obRequests.push({path:p,method:init&&init.method||"GET"});let result={};if(p==="/api/me"){if(init&&init.method==="PATCH")mockMe.onboarding.showQuickStart=false;result=mockMe;}else if(p==="/api/admin/credentials")result=mockAdmin;else if(p==="/api/admin/credentials/encryption"){mockAdmin.encryption={mode:"rsa",ready:true,managedBy:"local-file",plaintext:0,legacy:0,fingerprint:"mock-public-fingerprint",keyFile:"/tmp/mock-config-rsa-private.pem",error:""};result=mockAdmin;}else if(p==="/api/source/save"){if(mockSaveError)return {ok:false,status:422,text:async()=>JSON.stringify({error:{code:"invalid_skey",message:"Mock 凭据无效，未保存"}}),json:async()=>({error:{code:"invalid_skey",message:"Mock 凭据无效，未保存"}})};mockAdmin.source={configured:true,managedBy:"file",state:"connected"};for(const c of Object.values(mockMe.onboarding.channels))c.configured=true;}else if(p==="/api/source/verify")result={self:{balancePoints:0}};else if(p==="/api/source/catalog")result={supported:false,reason:"Mock 未开放刷新"};else if(p==="/api/source/storage")result={supported:false,reason:"Mock 未开放归档"};else if(["/api/films","/api/shares"].includes(p))result=[];else throw Error("未允许的测试请求 "+p);return {ok:true,status:200,json:async()=>result,text:async()=>JSON.stringify(result)};};'
const checkPrelude = 'const check=(ok,label)=>{if(!ok)throw Error(label)};const settle=()=>new Promise(r=>setTimeout(r,30));'
function testScript(code:string) {
  return '<pre id="obTestResult" hidden></pre><script>(async()=>{'+checkPrelude+'try{await settle();'+code+'check(obErrors.length===0,obErrors.join(";"));document.getElementById("obTestResult").textContent="PASS"}catch(e){document.getElementById("obTestResult").textContent="FAIL: "+e.stack}})();</script>'
}
function inject(html:string, code:string) {
  return html.replace('</head>','<script>'+prelude+'</script></head>').replace('</body>',testScript(code)+'</body>')
}
const homeChecks = `
check(!document.querySelector('#obHome').hidden,'首页显示快速开始');
check(document.querySelector('#obHome a[href="/canvas?admin=1&tab=keys"]'),'所有者配置入口');
const input=document.querySelector('#homeAgentInput');input.textContent='保留我的创作想法';input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#homeAgentSend').click();await settle();
check(document.querySelector('#obHelp').open,'缺配置给出可操作提示');check(input.textContent==='保留我的创作想法','不丢失草稿');check(!obRequests.some(r=>r.path.includes('/agent/')||r.path==='/api/films'&&r.method==='POST'),'没有建项目或付费请求');
document.querySelector('#obHelp').close();
document.querySelector('#obHome .ob-close').click();await settle();check(document.querySelector('#obHome').hidden,'关闭后立即隐藏');
mockMe.onboarding.showQuickStart=true;mockMe.onboarding.canConfigure=false;obSetState(mockMe.onboarding);check(!document.querySelector('#obHome a[href*="admin=1"]'),'成员不显示后台配置入口');check(document.querySelector('#obHome').textContent.includes('联系实例所有者'),'成员知道应联系谁');
mockMe.onboarding.canConfigure=true;for(const c of Object.values(mockMe.onboarding.channels))c.configured=true;obSetState(mockMe.onboarding);
check(document.querySelectorAll('#obHome a[href*="quickStart="]').length===3,'配置后提供三个真实入口');
check(!document.querySelector('.home-agent-foot').textContent.includes('免费'),'不承诺所有对话免费');
check(document.documentElement.scrollWidth<=innerWidth+1,'首页窄屏没有横向溢出');
mockMe.onboarding.channels.generation.configured=false;obSetState(mockMe.onboarding);
`
const adminSlice = PAGE.slice(PAGE.indexOf('let keyAdmin = null'),PAGE.indexOf('window.srcClear ='))
const adminPatchScript = PAGE.slice(PAGE.indexOf('function adminPatch('),PAGE.indexOf('function renderMembers()'))
const pageStyles = [...PAGE.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m=>m[1]).join('\n')
const adminHtml = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+pageStyles+ONBOARDING_CSS+'body{margin:0;padding:20px}#adminRoot{max-width:960px;margin:auto}</style><script>'+prelude+'</script></head><body><div id="members"><div id="adminRoot"></div></div><script>'+ONBOARDING_JS+'const api=async(p,o)=>{const r=await fetch("/api"+p,o);const j=await r.json();if(!r.ok)throw Error(j.error.message);return j};const esc=obEsc;let memberTab="keys";function toast(){}'+adminPatchScript+'function renderMembers(){adminPatch(document.getElementById("adminRoot"),keyAdminPane())}'+adminSlice+'obSetState(mockMe.onboarding);keyAdmin=mockAdmin;renderMembers();</script>'+testScript(`
check(document.querySelector('#adminRoot').textContent.includes('先连接你需要的渠道'),'首次配置说明');
const link=document.querySelector('a[href="https://example.invalid/account"]');check(link&&link.target==='_blank'&&link.rel.includes('noopener'),'安全源站签发链接');
check(document.querySelector('#obSourceHint').textContent.includes('实例 ID')&&document.querySelector('#obSourceHint').textContent.includes('名称'),'签发前说明源站要填写的字段');
for(const label of ['保留源站默认勾选的四项权限','上传参考素材或使用云存储时，额外勾选','扣费与额度'])check(!document.querySelector('#adminRoot').textContent.includes(label),'源站连接不再显示已移除说明：'+label);
check(!document.querySelector('#adminRoot').textContent.includes('不会扣成负数'),'不作协议未保证的结算承诺');
mockAdmin.source.scopes=['catalog:read','storage:write','mock:future'];mockAdmin.source.balancePoints=123;renderMembers();
check(document.querySelector('[title="catalog:read"]').textContent==='模型清单、客户价、能力','已有权限也显示中文名称');
check(document.querySelector('[title="mock:future"]').textContent==='mock:future','未知权限保留原值');
check(document.querySelector('#adminRoot').textContent.includes('源站余额（上次校验）123 点'),'余额说明校验时间语义，不硬编码截图数值');
check(!document.querySelector('#adminRoot').textContent.includes('配置文件加密'),'安装后不再显示加密配置');
mockAdmin.encryption={mode:'rsa',ready:true,managedBy:'local-file',plaintext:0,legacy:0,fingerprint:'mock-public-fingerprint',keyFile:'/tmp/mock-config-rsa-private.pem',error:''};renderMembers();
check(!document.querySelector('input[type="file"]'),'安装后没有私钥导入控件');
check(!document.querySelector('#adminRoot').textContent.includes('/tmp/mock-config-rsa-private.pem'),'不显示服务器文件路径');
check(!document.querySelector('#adminRoot').textContent.includes('mock-public-fingerprint'),'不显示私钥指纹信息');
check(typeof window.keyEncrypt==='undefined'&&typeof window.keyImportEncryption==='undefined','后台没有加密配置动作');
check(!document.querySelector('#adminRoot').textContent.includes('没配 POPX_SOURCE_CONFIG_KEY，skey 以明文存在'),'不再引导新配置明文落盘');
check(document.querySelector('input[aria-label="源站 skey"]').type==='password','凭据遮挡');
for(const item of mockAdmin.items)item.channel='custom';renderMembers();
check(document.querySelector('#adminRoot').textContent.includes('OpenAI 兼容接口的 Key 与 API 根地址'),'自定义大模型说明协议与地址');
check(document.querySelector('#adminRoot').textContent.includes('普通 OpenAI 接口或供应商 Key 不能直接替代此协议'),'自定义媒体说明网关边界');
check(document.querySelectorAll('input[aria-label$="自定义 API 根地址"]').length===2,'两类自定义地址可访问');
check(document.documentElement.scrollWidth<=innerWidth+1,'自定义渠道窄屏没有横向溢出');
for(const item of mockAdmin.items)item.channel='popxtv';renderMembers();
srcField('skey','mock-browser-input-only');await srcTest();check(!mockMe.onboarding.channels.llm.configured,'测试连接不当成保存');check(document.querySelector('[role="status"] strong').textContent==='连接校验结果','校验与保存明确区分');
mockSaveError=true;await srcSave();check(document.querySelector('[role="status"]').textContent.includes('未保存'),'保存失败持续可见');check(!mockMe.onboarding.channels.llm.configured,'失败不伪装就绪');
mockSaveError=false;await srcSave();check(document.querySelector('[role="status"]').textContent.includes('配置已更新'),'保存后持续反馈');check(document.querySelectorAll('[role="status"] a[href="/canvas"]').length===1,'保存后提供画布入口且不自动新建项目');check(!document.querySelector('input[aria-label="源站 skey"]').value,'保存后清除输入中的凭据');
check(!document.querySelector('.key-admin .ob-card'),'后台配置不再嵌套大幅新手卡片');
check(document.querySelector('[role="status"]').getBoundingClientRect().height<145,'配置反馈保持紧凑');
check(!document.querySelector('.key-connection-details')||!document.querySelector('.key-connection-details').open,'连接详情默认折叠');
const sourceBox=document.querySelector('.key-source').getBoundingClientRect(),feedbackBox=document.querySelector('[role="status"]').getBoundingClientRect(),headBox=document.querySelector('.key-page-head').getBoundingClientRect();
check(Math.abs(sourceBox.left-headBox.left)<1&&Math.abs(sourceBox.width-headBox.width)<1&&Math.abs(sourceBox.width-feedbackBox.width)<1,'标题、反馈、连接卡片宽度与边缘一致');
check(sourceBox.top<310,'连接表单不被顶部说明挤出首屏');
const channelCards=Array.from(document.querySelectorAll('.key-channel-grid .key-card')).map(e=>e.getBoundingClientRect());
check(channelCards.length===2,'两类渠道卡片齐全');
if(innerWidth>720)check(Math.abs(channelCards[0].top-channelCards[1].top)<1&&channelCards[1].left>channelCards[0].right,'桌面渠道并排');
else check(Math.abs(channelCards[0].left-channelCards[1].left)<1&&channelCards[1].top>=channelCards[0].bottom,'手机渠道纵向排列');
const inputs=Array.from(document.querySelectorAll('.key-source-fields input')).map(e=>e.getBoundingClientRect());
check(inputs.length===2,'源站地址和 skey 输入框完整');
if(innerWidth>720)check(Math.abs(inputs[0].top-inputs[1].top)<1,'桌面地址和 skey 并排');else check(inputs[1].top>inputs[0].bottom,'手机地址和 skey 纵向排列');
document.querySelector('[aria-label="关闭配置反馈"]').click();check(!document.querySelector('[role="status"]'),'配置反馈可关闭');
keyFeedback={ok:true,message:'已保存，立即生效',preview:false};mockAdmin.source=Object.assign(mockAdmin.source,{balancePoints:123.45,keyId:'mock-key-id',instanceId:'my-studio-01',workspaceLabel:'测试空间',scopes:['catalog:read','agent:use','media:submit','media:read','storage:read','storage:write'],checkedAt:1793831700000,encrypted:true});renderMembers();
check(!document.querySelector('.key-connection-details').open,'已连接后的详细权限默认收起');
check(!document.querySelector('#adminRoot').textContent.includes('配置文件加密')&&!document.querySelector('input[type="file"]'),'已连接后也不显示加密设置');
check(!obRequests.some(r=>r.path==='/api/admin/credentials/encryption'),'后台不发加密配置请求');
check(!document.querySelector('#adminRoot').textContent.includes('源站暂不支持参考素材'),'不保留过时能力说明');
// 走真实 adminPatch 和每秒目录倒计时，不能用 innerHTML 重建来替代实际页面更新。
srcCatalog={supported:true,running:false,retryAt:Date.now()+3000,sections:{},refresh:{status:'completed',syncedAt:Date.now(),revision:'mock-disclosure-v1',errors:[]}};renderMembers();
const connectionDetails=document.getElementById('keySourceConnectionDetails'),catalogHelp=document.getElementById('keySourceCatalogHelp');
connectionDetails.querySelector('summary').click();catalogHelp.querySelector('summary').click();
check(connectionDetails.open&&catalogHelp.open,'点击可展开两处说明');
const countdownBefore=document.querySelector('[onclick="srcSyncCatalog()"]').textContent,requestsBeforeCountdown=obRequests.length;
srcCatalogCountdown();await new Promise(r=>setTimeout(r,1100));
check(document.querySelector('[onclick="srcSyncCatalog()"]').textContent!==countdownBefore,'实际倒计时触发了页面更新');
check(document.getElementById('keySourceConnectionDetails')===connectionDetails&&document.getElementById('keySourceCatalogHelp')===catalogHelp,'倒计时保留原折叠节点');
check(connectionDetails.open&&catalogHelp.open,'倒计时更新不会自动收起说明');
catalogHelp.querySelector('summary').click();await new Promise(r=>setTimeout(r,1100));
check(!catalogHelp.open&&connectionDetails.open,'手动收起后后续更新仍保持关闭，且不影响另一处说明');
srcCatalog.retryAt=Date.now()-1;srcCatalogCountdown();renderMembers();
check(!catalogHelp.open&&connectionDetails.open,'冷却结束不改变展开状态');
keyFeedback=null;renderMembers();check(document.getElementById('keySourceConnectionDetails')===connectionDetails&&connectionDetails.open,'移除顶部反馈不会重置连接详情');
connectionDetails.querySelector('summary').click();renderMembers();check(!connectionDetails.open,'连接详情也可手动收起并保持');
check(obRequests.length===requestsBeforeCountdown,'折叠与倒计时检查不发起源站或生成请求');
for(const row of document.querySelectorAll('.key-admin .osc-acts'))check(row.scrollWidth<=row.clientWidth+1,'配置按钮行没有内部溢出');
for(const button of document.querySelectorAll('.key-admin .osc-acts button'))check(getComputedStyle(button).whiteSpace==='nowrap','配置按钮文字不被挤成竖排');
check(document.documentElement.scrollWidth<=innerWidth+1,'管理页窄屏没有横向溢出');
`)+'</body></html>'

try {
  let setupHtml=''
  const res = {writeHead(){},end(v:string){setupHtml=v}}
  await handleSetup({path:'/setup',method:'GET',req:{headers:{}},res} as any)
  const setupChecks = `
check(document.querySelector('#setupEncryptionMode').value==='auto','新安装默认自动配置加密');
check(!document.querySelector('.container').textContent.includes('/config-rsa-private.pem'),'安装页面不显示服务器私钥路径');
document.querySelector('#setupEncryptionMode').value='import';document.querySelector('#setupEncryptionMode').dispatchEvent(new Event('change'));check(!document.querySelector('#setupEncryptionImport').hidden,'支持选择私钥导入');
document.querySelector('#setupEncryptionMode').value='auto';document.querySelector('#setupEncryptionMode').dispatchEvent(new Event('change'));
document.querySelector('[data-mode="single"]').click();check(document.querySelector('[data-mode="single"]').getAttribute('aria-pressed')==='true','模式键盘可访问');
document.querySelector('[name="username"]').value='mock_owner';document.querySelector('[name="password"]').value='A1!a';document.querySelector('[name="passwordConfirm"]').value='A1!a';check(document.querySelector('#singleForm').checkValidity(),'四位密码仍有效');
for(const input of document.querySelectorAll('form input'))check(document.querySelector('label[for="'+input.id+'"]'),'表单控件有标签');
let requests=0,resolve;window.fetch=async()=>{requests++;return new Promise(r=>resolve=r)};
document.querySelector('#setupEncryptionMode').value='import';document.querySelector('#singleForm').dispatchEvent(new Event('submit',{cancelable:true}));await settle();check(requests===0,'缺私钥文件不发安装请求');check(document.querySelector('#singleError').textContent.includes('请选择'),'安装页说明私钥文件缺失');document.querySelector('#setupEncryptionMode').value='auto';
document.querySelector('#singleForm').dispatchEvent(new Event('submit',{cancelable:true}));document.querySelector('#singleForm').dispatchEvent(new Event('submit',{cancelable:true}));await settle();check(requests===1,'安装只提交一次');check(document.querySelector('#singleForm button').disabled,'安装中给出忙碌状态');
resolve({ok:false,json:async()=>({error:'Mock 安装校验失败'})});await settle();check(!document.querySelector('#singleForm button').disabled,'失败后可继续修改');check(document.querySelector('#singleError').textContent==='Mock 安装校验失败','安装错误持续可见');
check(document.documentElement.scrollWidth<=innerWidth+1,'安装页窄屏没有横向溢出');
`
  setupHtml = '<html><head><script>'+prelude+'</script></head><body>'+setupHtml+testScript(setupChecks)+'</body></html>'
  for (const [name,html] of [['home',inject(HOME_PAGE,homeChecks)],['channels',adminHtml],['setup',setupHtml]] as const) {
    const path=join(dir,name+'.html');writeFileSync(path,name==='setup'?html:injectI18n(html,'zh-CN'))
    for(const width of [1440,390]) {
      const output=execFileSync('chromium',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir='+join(dir,'profile-'+name+'-'+width),'--window-size='+width+',1100','--virtual-time-budget=4000','--screenshot='+join(dir,name+'-'+width+'.png'),'--dump-dom',pathToFileURL(path).href],{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000,maxBuffer:5*1024*1024})
      const result=/<pre id="obTestResult"[^>]*>([\s\S]*?)<\/pre>/.exec(output)?.[1]
      assert.equal(result,'PASS',name+' '+width+'px: '+result)
      console.log('✓ Chromium '+name+' '+width+'px：交互、错误、权限与布局通过')
    }
  }
  if(process.env.ONBOARDING_KEEP_SCREENSHOTS==='1')console.log('截图与离线页面：'+dir)
} finally {
  db.close()
  if(process.env.ONBOARDING_KEEP_SCREENSHOTS!=='1')rmSync(dir,{recursive:true,force:true})
}
