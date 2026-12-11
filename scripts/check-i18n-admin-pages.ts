/** Exercise real admin tab bodies and forms with real static catalogs, offline. */
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { PAGE } from '../src/web/page.ts'
import { injectI18n } from '../src/i18n/inject.ts'
import { offlineBrowser } from './lib/offline-browser.ts'
const functions=new Set(['toolsPane','cvtRow','cvtPrice','portraitAdminPane','portraitEditor','officialStylesPane','officialStyleCategoryLabel','officialStyleEditor','officialStyleContentEditor','agentsPane','agRow','agWinTxt','agTestControl','agTestWire','agFailure','agFailureBadge','agGroupPop','agPop','agOpts','agModelAllowed','permsPane','pmRows','permPanel','trashPane','trashFilterBar','trashOwner','ago'])
const variables=new Set(['PT_KIND','AG_WIN_FROM','AG_COMPACT_WHY','agNum','agShape','agDirty','agValid'])
// Compile candidate boundaries without executing page code or adding a parser dependency.
const scripts=[...PAGE.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]).join('\n')
function expressionEnd(source:string,start:number,ends:RegExp){
 for(let end=start;end<source.length;end++)if(ends.test(source[end])){try{new Function('return ('+source.slice(start,end+1)+')');return end+1}catch{}}
 throw Error('Could not extract fixture expression')
}
let renderers=''
for(const name of functions){const start=scripts.indexOf('function '+name+'(');if(start<0)throw Error('Missing renderer '+name);renderers+=scripts.slice(start,expressionEnd(scripts,start,/[}]/))+'\n'}
for(const name of variables){const match=new RegExp('(?:const|let|var) '+name+'\\s*=').exec(scripts);if(!match)throw Error('Missing variable '+name);const start=match.index+match[0].length;let end=start;for(;end<scripts.length;end++)if(/[;\n]/.test(scripts[end])){try{new Function('return ('+scripts.slice(start,end)+')');break}catch{}}renderers+='const '+name+'='+scripts.slice(start,end)+';\n'}
let catalogs=''
for(const [path,names] of [['src/domain/canvas-tools.ts',['CANVAS_TOOL_GROUPS','CANVAS_TOOLS']],['src/domain/perm.ts',['ADMIN_PAGES']]] as const){
 const source=readFileSync(path,'utf8')
 for(const name of names){const start=source.indexOf('=',source.indexOf('export const '+name))+1;const open=source.slice(start).trimStart()[0];const end=source.indexOf('\n'+(open==='['?']':'}'),start)+2;if(start<1||end<2)throw Error('Missing catalog '+name);catalogs+=stripTypeScriptTypes('const '+name+'='+source.slice(start,end)+';')+'\n'}
}
const css=[...PAGE.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m=>m[1]).join('\n')
const prelude=String.raw`
const errors=[];addEventListener('error',e=>errors.push(e.message));addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
const check=(ok,label)=>{if(!ok)throw Error(label)};
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const root=document.getElementById('root'),me={sub:'owner_fixture',name:'用户原文',admin:{super:true}};
const memberList=[{sub:'user_fixture',name:'用户原文',role:'member',picture:''}];
const media=()=> 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',api=()=>{throw Error('Unexpected API request')};
window.fetch=async()=>{throw Error('Unexpected network request')};
const checkEnglish=()=>{if(document.documentElement.lang!=='en')return;const clean=s=>s.replaceAll('用户原文','').replaceAll('官方标题原文','');const text=clean(root.textContent);check(!/[\u3400-\u9fff]/.test(text),'untranslated body: '+text.match(/.{0,20}[\u3400-\u9fff].{0,35}/g));for(const e of root.querySelectorAll('[title],[placeholder],[aria-label],[alt],[data-ph]'))for(const a of ['title','placeholder','aria-label','alt','data-ph'])check(!/[\u3400-\u9fff]/.test(clean(e.getAttribute(a)||'')),'untranslated '+a+': '+e.getAttribute(a))};
const snapshots={};function show(html){root.innerHTML=html;checkEnglish()}
let toolData,toolGroup='image',portraitAdmin,portraitDraft=null,portraitBusy=false,officialStyleData,officialStylePick='',officialStyleDraft=null,officialStyleDirty=false,officialStyleBusy=false;
let agentData,agDraft,agOpen=-1,agGroupOpen=-1,agQ='',agBusy=false,agMsg='',agBad=false,agTests={},agProtocols={},agAll=false;
const agScheduleExpiry=()=>{};
let permData,pmQuery='',pmForm=null,trashList,trashView='users',trashUser='',trashQuery='',trashFrom='',trashTo='';
`
const checks=String.raw`
toolData={groups:CANVAS_TOOL_GROUPS,tools:Object.fromEntries(Object.entries(CANVAS_TOOLS).map(([g,items])=>[g,items.map(t=>({...t,labelAuto:t.label,tipAuto:t.tip,labelSet:false,tipSet:false,tag:'',priceMode:'upstream'}))]))};
for(const g of CANVAS_TOOL_GROUPS){toolGroup=g.key;show(toolsPane());check(root.querySelectorAll('[data-t]').length===CANVAS_TOOLS[g.key].length,'all real tools rendered')}
const custom=toolData.tools.image[0];custom.labelSet=true;custom.label='用户原文';custom.tipSet=true;custom.tip='用户原文';toolGroup='image';show(toolsPane());check(root.textContent.includes('用户原文'),'custom tool labels retained');snapshots.tools=root.innerHTML;
portraitDraft={id:'portrait_fixture',kind:'authorized',name:'用户原文',tags:'用户原文',description:'用户原文',expiresAt:'2026-12-31',enabled:true,assets:[{assetId:'asset_fixture',mediaType:'image',label:'用户原文',preview:''}]};portraitAdmin={items:[{...portraitDraft,assets:portraitDraft.assets}]};show(portraitAdminPane());check(root.querySelector('input[value="asset_fixture"]'),'portrait asset ID retained');snapshots.portraits=root.innerHTML;
officialStyleDraft={id:'style_fixture',name:'官方标题原文',category:'人物',tags:'用户原文',description:'用户原文',prompt:'用户原文',enabled:true,coverPath:'cover_fixture',content:{model:'model_fixture',promptKind:'original',originalText:'用户原文',source:{url:'',author:'用户原文',platform:'',likes:null},images:[{path:'cover_fixture',prompt:'用户原文',promptKind:'original'}]}};
officialStyleData={items:[officialStyleDraft]};show(officialStylesPane());const cat=root.querySelector('[onchange*="category"]');check(cat.value==='人物'&&cat.options[0].value==='人物','category machine values unchanged');check(root.querySelector('[onchange*="promptKind"]').value==='original','prompt provenance enum unchanged');snapshots.styles=root.innerHTML;
agDraft=[{id:'assistant_fixture',name:'用户原文',model:'model_fixture',groupName:'fixture',wire:'responses'}];agentData={channel:'custom',personas:structuredClone(agDraft),models:[{id:'model_fixture',groups:['fixture'],window:128000,windowSource:'spec',compactAt:76800,compactWhy:'ratio',maxOutput:8192,ratio:1,fresh:true}],groups:[{name:'fixture',configured:true}]};show(agentsPane());snapshots.assistants=root.innerHTML;
agOpen=0;show(agentsPane());check(root.querySelector('[onclick*="agSet"]'),'model picker opens');agOpen=-1;agGroupOpen=0;show(agentsPane());agGroupOpen=-1;
agTests.assistant_fixture={ok:false,model:'model_fixture',groupName:'fixture',wire:'responses',why:'fixture_error'};show(agentsPane());
permData={admins:[],groups:[],pages:ADMIN_PAGES};show(permsPane());pmForm={sub:'user_fixture',pages:['models'],scope:'all',ids:[]};show(permsPane());check(root.querySelector('[onchange*="pmSetScope"]'),'permission scope form rendered');pmForm.scope='groups';show(permsPane());snapshots.permissions=root.innerHTML;
trashList=[{id:'film_fixture',title:'用户原文',ownerSub:'user_fixture',owner:{name:'用户原文'},deletedByName:'Fixture admin',deletedAt:Date.now()-120000,createdAt:1,cover:null,shots:3,spend:{points:2}}];show(trashPane());trashView='projects';show(trashPane());check(root.textContent.includes('用户原文'),'deleted project title retained');check(root.querySelector('[onclick*="purgeFilm"]'),'super-admin controls preserved');snapshots.trash=root.innerHTML;
me.admin.super=false;show(trashPane());check(!root.querySelector('[onclick*="purgeFilm"]'),'regular admin cannot purge');show(permsPane());
check(!errors.length,errors.join(';'));root.innerHTML=snapshots[snapshotKind];check(document.documentElement.scrollWidth<=innerWidth+1,'inner-page layout fits viewport');
`
const fixtures=(['zh-CN','en'] as const).flatMap(locale=>['tools','portraits','styles','assistants','permissions','trash'].map(snapshotKind=>({name:'admin-'+snapshotKind+'-'+locale,html:injectI18n('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'body{margin:0;padding:12px}#members{display:block;position:static}#root{max-width:1100px;margin:auto}</style></head><body><div id="members"><div id="root"></div></div><pre id="i18nResult" hidden>pending</pre><script>'+'const snapshotKind='+JSON.stringify(snapshotKind)+';'+prelude+catalogs+renderers+';try{'+checks+'document.getElementById("i18nResult").textContent="PASS"}catch(e){document.getElementById("i18nResult").textContent="FAIL: "+e.stack}</script></body></html>',locale)})))
await offlineBrowser(fixtures)
