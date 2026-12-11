/** Real page scripts + local API fixtures. No listeners, database, provider calls, or real sessions. */
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
import { SETUP_JS } from '../src/web/setup.ts'
import { injectI18n } from '../src/i18n/inject.ts'
import { HOME_PAGE, LIBRARY_PAGE, PROJECT_PAGE } from '../src/web/home.ts'
import { SOURCE_ADMIN_PAGE } from '../src/web/source-admin.ts'
import { ACCOUNT_PAGE } from '../src/web/account.ts'
import { ACCOUNT_PANEL_JS } from '../src/web/account-panel.ts'
import { offlineBrowser } from './lib/offline-browser.ts'

const prelude=String.raw`
window.fixtureErrors=[];window.fixtureCalls=[];
addEventListener('error',e=>fixtureErrors.push(e.message));addEventListener('unhandledrejection',e=>fixtureErrors.push(String(e.reason)));
const check=(ok,label)=>{if(!ok)throw Error(label)},tick=()=>new Promise(r=>setTimeout(r,40));
window.fetch=async function(input,init){
 const path=String(input),method=init&&init.method||'GET';fixtureCalls.push({path,method});
 if(method!=='GET')throw Error('Unexpected write: '+path);
 let value;
 if(path==='/api/me')value={sub:'offline-member',name:'用户名字 Do not translate',role:'member',admin:{super:false,pages:[]},standalone:true,aiChannels:[{kind:'llm',channel:'custom',configured:true,maskedKey:'••••••ABC123',baseUrl:'https://models.example.invalid/v1'}]};
 else if(path==='/api/source/status')value={configured:true,baseUrl:'https://source.example.invalid/<img src=x>',lastVerified:1793831700000};
 else if(path==='/api/library')value={items:[],py:''};
 else if(path==='/api/agent-grants'||path==='/api/films'||path==='/api/shares'||path.startsWith('/api/shares?')||path==='/api/folders')value=[];
 else throw Error('Unexpected read: '+path);
 return {ok:true,status:200,json:async()=>structuredClone(value),text:async()=>JSON.stringify(value)};
};
`
function fixture(name:string,html:string,locale:'en'|'zh-CN',checks:string){
 const runner='<pre id="i18nResult" hidden>pending</pre><script>(async()=>{try{await tick();'+checks+'check(!fixtureErrors.length,fixtureErrors.join(";"));document.getElementById("i18nResult").textContent="PASS"}catch(e){document.getElementById("i18nResult").textContent="FAIL: "+e.stack}})();</script>'
 return {name:name+'-'+locale,html:injectI18n(html.replace('</head>','<script>'+prelude+'</script></head>').replace('</body>',runner+'</body>'),locale)}
}
const setupSource=readFileSync(new URL('../src/setup/index.ts',import.meta.url),'utf8')
const setupStart=setupSource.indexOf('function serveSetupPage(')
const setupRender=stripTypeScriptTypes(setupSource.slice(setupStart,setupSource.indexOf('// POST /setup/single',setupStart)))
function setupPage(locale:'en'|'zh-CN') {
 let html=''
 const res={writeHead(){},end(value:string){html=value}}
 runInNewContext(setupRender+';serveSetupPage({},res)',{res,configEncryptionStatus:()=>({managedBy:'local-file'}),resolveRequestLocale:()=>locale,injectI18n:(value:string)=>value,SETUP_JS,MIN_PASSWORD_LENGTH:4,PASSWORD_PATTERN:'[A-Z].*',PASSWORD_RULE:'ASCII test rule'})
 return html
}
const fixtures=[]
for(const locale of ['zh-CN','en'] as const){
 const en=locale==='en'
 fixtures.push(fixture('setup',setupPage(locale),locale,`
 check(document.querySelector('[name="passwordConfirm"]').labels.length>0,'confirmation field has a label');
 check(document.body.textContent.includes(${JSON.stringify(en?'Configuration encryption':'配置文件加密')}),'encryption guidance translated');
 const language=document.getElementById('setupLanguage'),username=document.querySelector('[name="username"]');
 const target=${JSON.stringify(en?'zh-CN':'en')};
 username.value='offline_draft';language.value=target;await language.onchange();
 check(!fixtureCalls.length,'filled install form does not write a language preference');check(username.value==='offline_draft','filled form preserved');
 check(document.getElementById('setupLanguageError').textContent===popT('account:unsaved'),'filled form explains why switching was stopped');
 username.value='';let release;window.fetch=async(path,options)=>{check(path==='/api/me/locale'&&options.method==='PUT','only language preference is written');return new Promise(r=>release=r)};
 language.value=target;const pending=language.onchange();await tick();username.value='typed_while_saving';username.dispatchEvent(new Event('input',{bubbles:true}));release({ok:true});await pending;
 check(username.value==='typed_while_saving'&&!language.disabled,'in-flight language save preserves new input');
 check(document.getElementById('setupLanguageError').textContent===popT('account:unsaved'),'new input stops reload');
 check(!fixtureCalls.some(c=>c.path.startsWith('/setup/')),'no installation performed');
 check(document.documentElement.scrollWidth<=innerWidth+1,'install layout fits');
 `))
 fixtures.push(fixture('source-status',SOURCE_ADMIN_PAGE,locale,`
 check(document.title===${JSON.stringify(en?'Source connection · PopxTV':'源站连接 · PopxTV')},'localized document title');
 const status=document.querySelector('.status-text');check(status.textContent.includes(${JSON.stringify(en?'Connected':'已连接')}),'loaded connection status survives DOMContentLoaded');
 check(status.textContent.includes('https://source.example.invalid/<img src=x>'),'dynamic URL preserved');check(!status.querySelector('img'),'URL is text, not executable markup');
 popApply();check(status.textContent.includes('https://source.example.invalid/'),'repeat apply preserves dynamic status');
 check(document.getElementById('skey').placeholder===popT('sourceAdmin:skeyPlaceholder'),'localized placeholder');
 check(fixtureCalls.every(c=>c.method==='GET'),'no writes');check(document.documentElement.scrollWidth<=innerWidth+1,'source layout fits');
 `))
 fixtures.push(fixture('external-account',ACCOUNT_PAGE,locale,`
 check(document.title===${JSON.stringify(en?'Advanced settings · PopxTV':'高级配置 · PopxTV')},'localized account title');
 const line=document.getElementById('one2').textContent;check(line.includes('/connect.md')&&!line.includes(popT('external:preparing')),'connection URL is not replaced by a loading marker');
 check(document.getElementById('who').textContent==='用户名字 Do not translate','account name preserved');check(document.getElementById('nums').textContent.includes('ABC123'),'masked key preserved');
 popApply();check(document.getElementById('one2').textContent===line,'repeat apply preserves instruction');
 check(!fixtureCalls.some(c=>c.path.includes('tokens')||c.method!=='GET'),'no token creation or write');check(document.documentElement.scrollWidth<=innerWidth+1,'account layout fits');
 `))
 for(const [name,html] of [['home',HOME_PAGE],['projects',PROJECT_PAGE],['library',LIBRARY_PAGE]] as const){
  fixtures.push(fixture(name,html,locale,`
  check(document.documentElement.lang===${JSON.stringify(locale)},'document language');
  check(document.querySelector('a[href="/project"]'),'project link retained');
  check(document.body.textContent.includes(${JSON.stringify(en?'Library':'资源库')}),'shared navigation localized');
  check(document.body.textContent.includes('用户名字 Do not translate'),'user name preserved');
  check(!fixtureCalls.some(c=>c.method!=='GET'),'no write or generation');
  check(document.documentElement.scrollWidth<=innerWidth+1,'page layout fits');
  `))
 }
 const switchHtml='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="topMenuBox"><span data-lang-error></span></div><input id="draft"><script>'+ACCOUNT_PANEL_JS+'</script></body></html>'
 fixtures.push(fixture('switch-guards',switchHtml,locale,`
 let writes=0,release;const original=fetch;
 window.fetch=async(p,o)=>{check(p==='/api/me/locale'&&o.method==='PUT','only locale preference can be written');writes++;return new Promise(r=>release=r)};
 const target=${JSON.stringify(en?'zh-CN':'en')};
 const promise=apSwitchLang(target);await tick();check(writes===1,'one locale request');
 document.getElementById('draft').value='保留正在编辑的内容';document.getElementById('draft').dispatchEvent(new Event('input',{bubbles:true}));
 release({ok:true});await promise;
 check(document.getElementById('draft').value==='保留正在编辑的内容','typing while saving cannot be discarded by reload');
 check(document.querySelector('[data-lang-error]').textContent===popT('account:unsaved'),'continued editing blocks reload');
 window.fetch=async()=>({ok:false});await apSwitchLang(target);
 check(document.querySelector('[data-lang-error]').textContent===popT('account:switchFailed'),'failed save stays on page');
 check(document.getElementById('draft').value==='保留正在编辑的内容','failure preserves draft');
 window.fetch=original;
 `))
}
await offlineBrowser(fixtures)
