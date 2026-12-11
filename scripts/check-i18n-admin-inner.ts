/** Actual inner-page renderers; local fixtures only, no service or provider calls. */
import { PAGE } from '../src/web/page.ts'
import { GEN_LOOK_JS } from '../src/web/gen-look.ts'
import { injectI18n } from '../src/i18n/inject.ts'
import { offlineBrowser } from './lib/offline-browser.ts'
const models=PAGE.slice(PAGE.indexOf('function modelsPane()'),PAGE.indexOf('window.mdlFocus ='))
const projects=PAGE.slice(PAGE.indexOf('let adminFilms='),PAGE.indexOf('window.clearMemberOnly'))
const animation=GEN_LOOK_JS.slice(GEN_LOOK_JS.indexOf('const GLK_LABEL'))
const css=[...PAGE.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m=>m[1]).join('\n')
const prelude=String.raw`
const errors=[];addEventListener('error',e=>errors.push(e.message));addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
const check=(ok,label)=>{if(!ok)throw Error(label)};
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const me={sub:'fixture',admin:{super:true}},memberList=[],root=document.getElementById('root');
const pmTint=()=>'',pmColor=()=>'',thumbSrc=s=>s,api=()=>{throw Error('Unexpected API request')};
let modelData=null,modelScene='video',modelSnapshot='',projectsSnapshot='';function renderMembers(){};
window.fetch=async()=>{throw Error('Unexpected network request')};window.glkKick=()=>{};
const look={enabled:true,colors:['#eeeeee','#112233'],distortion:.5,swirl:.5,grainMixer:0,grainOverlay:0,speed:1,scale:1,rotation:0,offsetX:0,offsetY:0,dim:.1};
const GLK={cfg:{looks:{video:structuredClone(look),image:structuredClone(look)},defaults:look,ranges:Object.fromEntries(['distortion','swirl','grainMixer','grainOverlay','speed','scale','rotation','offsetX','offsetY','dim'].map(k=>[k,[0,10,.1]])),maxColors:10},draft:{},dead:false};
const checkEnglish=()=>{if(document.documentElement.lang!=='en')return;const text=root.textContent.replaceAll('用户作品','').replaceAll('自定义模型','');check(!/[\u3400-\u9fff]/.test(text),'untranslated body: '+text.match(/.{0,15}[\u3400-\u9fff].{0,35}/g));for(const e of root.querySelectorAll('[title],[placeholder],[aria-label]'))for(const a of ['title','placeholder','aria-label'])check(!/[\u3400-\u9fff]/.test((e.getAttribute(a)||'').replaceAll('用户作品','').replaceAll('自定义模型','')),'untranslated '+a+': '+e.getAttribute(a))};
`
const checks=String.raw`
for(const scene of ['video','image','audio']){
 modelScene=scene;modelData={[scene]:[{id:'model_fixture',nickname:'自定义模型',label:'Fixture',badge:'',tag:'',description:'',spec:'768p',price:'6 points/s',resolutions:['768p'],isDefault:true,aiDefault:true,inUse:3}],gone:[]};
 const before=JSON.stringify(modelData);root.innerHTML=modelsPane();checkEnglish();
 check(root.textContent.includes('自定义模型'),'custom model name preserved');check(JSON.stringify(modelData)===before,'model configuration untouched');
 check(root.querySelector('[data-m="model_fixture"]'),'machine model ID preserved');if(scene==='video')modelSnapshot=root.innerHTML;
 if(scene!=='audio'){
  check(root.querySelectorAll('[type="range"]').length===10,'all animation controls rendered');
  const range=root.querySelector('[data-glk="speed"]');range.value='2';range.dispatchEvent(new Event('input',{bubbles:true}));check(GLK.draft[scene].speed===2,'editing uses unchanged numeric field');
  checkEnglish();check(!root.querySelector('[data-glk-act="save"]').disabled,'draft can be saved');
  delete GLK.draft[scene];
 }
}
const now=1795400000000;
adminFilms.data={now,counts:{all:1,running:0,today:1,stale:0},groups:[],items:[{id:'film_fixture',title:'用户作品',owner:{name:'Fixture owner',account:'fixture'},groups:[],lastActivityAt:now-172800000,lastActivityKind:'canvas',createdAt:now-172800000,running:{agents:0,gens:0},health:{tasks7:3,failed7:1,agentFailed7:0,kinds:{image:{n:1,top:[]}}},spend:{gen:1,agent:1,total:2}}],pages:1,page:1};
root.innerHTML=adminFilmsPane();checkEnglish();check(root.textContent.includes('用户作品'),'project title preserved');
check(root.querySelector('[href*="film_fixture"]'),'project route preserved');projectsSnapshot=root.innerHTML;
root.innerHTML=afFailHtml(adminFilms.data.items[0].health);checkEnglish();
adminFilms.sel='film_fixture';adminFilms.detail={...adminFilms.data.items[0],now,canvases:[],nodes:0,running:{agents:[],gens:[]},sessions:[],events:[],failures:{reasons:[],recent:[]},spend:{d7:{points:2,gen:1,agent:1},total:{points:2,images:1,videos:0}}};
root.innerHTML=adminFilmDrawer();checkEnglish();
adminFilms.sel='';adminFilms.data.items=[];root.innerHTML=adminFilmsPane();checkEnglish();
check(!errors.length,errors.join(';'));root.innerHTML=snapshotKind==='models'?modelSnapshot:projectsSnapshot;check(document.documentElement.scrollWidth<=innerWidth+1,'inner-page layout fits viewport');if(snapshotKind==='projects'){for(const th of root.querySelectorAll('th'))check(th.scrollWidth<=th.clientWidth+1,'table heading fits');const link=root.querySelector('.af-open');check(link.getBoundingClientRect().right<=link.parentElement.getBoundingClientRect().right,'read-only link fits its column')}
`
const fixtures=(['zh-CN','en'] as const).flatMap(locale=>['models','projects'].map(snapshotKind=>({name:'admin-'+snapshotKind+'-'+locale,html:injectI18n('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'body{margin:0;padding:12px}#members{position:static;display:block}#root{max-width:1100px;margin:auto}</style></head><body><div id="members"><div id="root"></div></div><pre id="i18nResult" hidden>pending</pre><script>'+'const snapshotKind='+JSON.stringify(snapshotKind)+';'+prelude+animation+models+projects+';try{'+checks+'document.getElementById("i18nResult").textContent="PASS"}catch(e){document.getElementById("i18nResult").textContent="FAIL: "+e.stack}</script></body></html>',locale)})))
await offlineBrowser(fixtures)
