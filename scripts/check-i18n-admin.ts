/** Actual admin renderers, isolated local fixtures, no application or provider requests. */
import { PAGE } from '../src/web/page.ts'
import { injectI18n } from '../src/i18n/inject.ts'
import { offlineBrowser } from './lib/offline-browser.ts'

const script = PAGE.slice(PAGE.indexOf('let keyAdmin = null'), PAGE.indexOf('let portraitAdmin = null'))
const css = [...PAGE.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m=>m[1]).join('\n')
const prelude = String.raw`
const errors=[];addEventListener('error',e=>errors.push(e.message));addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
const check=(ok,label)=>{if(!ok)throw Error(label)};
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const obState={channels:{llm:{configured:true},generation:{configured:true}}};
const api=async()=>{throw Error('Unexpected API request')},toast=()=>{},obNeeds=()=>false;
function renderMembers(){};let memberTab='keys';
window.confirm=()=>false;
window.fetch=async()=>{throw Error('Unexpected network request')};
`
const checks = String.raw`
keyAdmin={source:{configured:true,state:'connected',managedBy:'file',encrypted:true,baseUrl:'https://source.example.invalid',workspaceLabel:'用户空间 <img>',balancePoints:123,scopes:['catalog:read','future:scope']},defaultSourceBaseUrl:'https://source.example.invalid',items:['llm','generation'].map(kind=>({kind,channel:kind==='llm'?'custom':'popxtv',channelSource:'file',custom:{keySource:'file',baseUrlSource:'file',baseUrl:'https://models.example.invalid/v1',masked:'••••••ABC123',keyEnvs:[]}}))};
srcCatalog={supported:true,sections:{video:{stale:true}},refresh:{status:'partial',syncedAt:1793831700000,revision:'fixture-revision',errors:[{section:'video',code:'channel_unavailable',requestId:'req_fixture',message:'源站安全原始原因 <img>'}]}};
const root=document.getElementById('root');root.innerHTML=keyAdminPane();
check(root.textContent.includes(popT('admin:channelsTitle')),'channel heading translated');
check(root.textContent.includes(popT('admin:customModelHint')),'custom protocol guidance translated');
check([...root.querySelectorAll('input')].some(input=>input.value.includes('ABC123'))&&root.textContent.includes('req_fixture'),'masked key and request ID preserved');
check(root.textContent.includes('用户空间 <img>')&&root.textContent.includes('源站安全原始原因 <img>')&&!root.querySelector('img'),'original safe details escaped');
check(root.querySelector('[title="future:scope"]').textContent==='future:scope','unknown scope preserved');
const buttons=root.querySelectorAll('.key-choice');check(buttons.length===4,'two channel choices per media family');
check([...buttons].some(b=>b.getAttribute('onclick').includes("'custom'")&&b.getAttribute('aria-pressed')==='true'),'custom machine channel unchanged');
check(root.querySelector('#keySourceBase').value==='https://source.example.invalid','base URL unchanged');
check(!root.textContent.includes('private.pem'),'no secret file paths');
const srcBefore=JSON.stringify(srcCatalog);popApply(root);check(JSON.stringify(srcCatalog)===srcBefore,'translation never changes catalog data');
storageAdmin={revision:'fixture-storage',connection:{configured:true,state:'connected',workspaceLabel:'用户空间 <img>'},status:{sourceVersion:'2026.fixture',archiveEnabled:true,supported:true,readable:true},usage:{objectCount:2,totalBytes:2048,limitBytes:4096,readyBytes:1024},local:{total:1,queue:0,offset:0,hasMore:false,states:[{state:'ready',count:1}],items:[{key:'用户文件 <img>',objectId:'obj_fixture',state:'ready',size:1024,localAvailable:false}]}};
storageObjectsPage={items:[{id:'obj_fixture',key:'用户文件 <img>',origin:'client',state:'ready',size:1024}],hasMore:false};
storagePlan={total:1,upload:1,bytes:1024,truncated:true,files:[{path:'用户文件 <img>',action:'upload'}]};
root.innerHTML=storageAdminPane();
for(const key of ['workflow:storageConnection','workflow:storageUsage','workflow:fileArchives','workflow:sourceObjects','workflow:storageMigration','admin:storageCliHelp'])check(root.textContent.includes(popT(key)),'translated storage text '+key);
check(root.textContent.includes(popT('admin:storageMappingDetail',{count:1,queue:0})),'mapping count parameterized');
check(root.textContent.includes('用户空间 <img>')&&root.textContent.includes('用户文件 <img>')&&!root.querySelector('img'),'storage names unchanged and escaped');
check(root.textContent.includes('2026.fixture')&&root.textContent.includes('obj_fixture'),'protocol and object IDs preserved');
const before=JSON.stringify(storageAdmin);await storageAction('restore',0);await storageAction('pull',0);check(JSON.stringify(storageAdmin)===before,'cancelled actions do not write or generate');
check(!errors.length,errors.join(';'));
check(document.documentElement.scrollWidth<=innerWidth+1,'admin layout fits viewport');
`
const fixtures = (['zh-CN','en'] as const).map(locale=>({name:'admin-channels-storage-'+locale,html:injectI18n('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'body{margin:0;padding:12px;box-sizing:border-box}#root{max-width:1100px;margin:auto}</style></head><body><div id="root"></div><pre id="i18nResult" hidden>pending</pre><script>'+prelude+script+';(async()=>{try{'+checks+'document.getElementById("i18nResult").textContent="PASS"}catch(e){document.getElementById("i18nResult").textContent="FAIL: "+e.stack}})();</script></body></html>',locale)}))
await offlineBrowser(fixtures)
