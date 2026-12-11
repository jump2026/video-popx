/** Isolated browser tests of actual editor renderers, without loading 3D assets or model services. */
import { readFileSync } from 'node:fs'
import { injectI18n } from '../src/i18n/inject.ts'
import { offlineBrowser } from './lib/offline-browser.ts'

const clip = readFileSync(new URL('../src/web/director-clip-editor.js',import.meta.url),'utf8').replaceAll('export function ','function ')
const edit = readFileSync(new URL('../src/web/director-edit.js',import.meta.url),'utf8').replaceAll('export function ','function ')
const checks = String.raw`
const check=(ok,label)=>{if(!ok)throw Error(label)},errors=[];addEventListener('error',e=>errors.push(e.message));
let calls=0;
const object={id:'actor',name:'用户名字',animationClips:[{id:'clip-user',clip:0,start:1,end:4,in:0,out:3,speed:1,weight:.5,fadeIn:.2,fadeOut:.3,loop:true}]};
const original=JSON.stringify(object),assets=[{index:0,name:'用户动作 <img>',duration:3}];
const root=document.getElementById('root'),box=document.getElementById('clip');box.innerHTML=clipEditor(object,assets,esc);
check(box.textContent.includes(popT('workflow:modelAnimationClips')),'animation panel heading translated');
check(box.textContent.includes(popT('workflow:clipTimelineStart')),'authored field label translated');
check(box.querySelector('[data-clip-field="speed"]').value==='1','numeric value unchanged');
check(box.querySelector('[data-clip-field="loop"]').checked,'boolean value unchanged');
check(box.querySelector('[data-clip-field="clip"]').value==='0','animation index unchanged');
check(box.textContent.includes('用户动作 <img>')&&!box.querySelector('img'),'user animation name unchanged and escaped');
check(JSON.stringify(object)===original,'renderer does not modify persisted animation data');
const handle=installDirectorEdit({root,host:{generateEdit:()=>{calls++;throw Error('No generation permitted')}},getScene:()=>({objects:[]}),getRevision:()=>3,apply:()=>{calls++;},save:()=>{calls++;},status:()=>{}});
root.querySelector('.dc-local-edit').click();
check(root.querySelector('#dc-edit-title').textContent===popT('editing:aiPartialEdit'),'edit dialog heading translated');
const scope=root.querySelector('[data-edit-scope]');check(JSON.stringify([...scope.options].map(o=>o.value))===JSON.stringify(['auto','camera','motion','composition']),'scope enum values unchanged');
check(scope.querySelector('[value="camera"]').textContent===popT('workflow:cameraOnly'),'scope label translated');
const prompt=root.querySelector('[data-edit-prompt]');check(prompt.placeholder===popT('workflow:localEditExample'),'localized editor placeholder');
prompt.value='保留我的提示词 — keep my prompt';prompt.dispatchEvent(new Event('input',{bubbles:true}));popApply(root);
check(prompt.value==='保留我的提示词 — keep my prompt','translation does not replace user text');
check(!root.querySelector('[data-edit-submit]').disabled,'input events still enable submission');
root.querySelector('[data-edit-cancel]').click();check(!root.querySelector('.dc-local-edit-shade'),'cancel closes the dialog');handle.destroy();
check(!calls,'viewing or translating editor never calls generation, save, or apply');
check(!errors.length,errors.join(';'));check(document.documentElement.scrollWidth<=innerWidth+1,'editor controls fit viewport');
`
const fixtures=(['zh-CN','en'] as const).map(locale=>({name:'director-editor-'+locale,html:injectI18n('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:12px;font:14px system-ui}#root{max-width:700px;margin:auto}input,select,textarea{max-width:100%;box-sizing:border-box}label{display:block;margin:6px 0}p{overflow-wrap:anywhere}textarea{width:100%}</style></head><body><div id="root"><div class="dc-topbar-ext"></div><div id="clip"></div></div><pre id="i18nResult" hidden>pending</pre><script>'+edit+clip+';(async()=>{try{'+checks+'document.getElementById("i18nResult").textContent="PASS"}catch(e){document.getElementById("i18nResult").textContent="FAIL: "+e.stack}})();</script></body></html>',locale)}))
await offlineBrowser(fixtures)
