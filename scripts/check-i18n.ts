/** Executes the shipped browser script as well as the server translator. No listeners/providers. */
import assert from 'node:assert/strict'
import { createContext, runInContext } from 'node:vm'
import { readFileSync, readdirSync } from 'node:fs'
import { normalizeLocale, parseAcceptLanguage, resolveLocale, SUPPORTED_LOCALES } from '../src/i18n/locale.ts'
import { createServerT, ALL_RESOURCES } from '../src/i18n/server.ts'
import { injectI18n } from '../src/i18n/inject.ts'

for (const [tag, want] of [ ['en','en'],['en-US','en'],['EN-gb','en'],['eng',null],['enough',null],['en-',null],['zh-CN','zh-CN'],['zh-Hans-SG','zh-CN'],['zh-CNfake',null],['zh-TW',null],['zh',null],['fr',null] ] as const) assert.equal(normalizeLocale(tag),want,tag)
for (const [header, want] of [ ['en-US,en;q=0.9','en'],['zh-CN;q=0,en;q=0.5','en'],['zh-TW,en;q=0.8','en'],['en;q=2,zh-CN;q=0.5','zh-CN'],['en;q=wat,zh-CN','zh-CN'],['fr','zh-CN'],['','zh-CN'] ] as const) assert.equal(parseAcceptLanguage(header),want)
assert.equal(resolveLocale({userPreference:'en',cookiePreference:'zh-CN'}),'en')
assert.equal(resolveLocale({userPreference:'invalid',cookiePreference:'en',acceptLanguage:'zh-CN'}),'en')

function flatten(value: unknown, prefix=''): Record<string,string> {
  if (typeof value === 'string') return {[prefix]:value}
  return Object.assign({},...Object.entries(value as object).map(([k,v])=>flatten(v,prefix ? prefix+'.'+k : k)))
}
const zh = flatten(ALL_RESOURCES['zh-CN']), en = flatten(ALL_RESOURCES.en)
assert.deepEqual(Object.keys(en).sort(),Object.keys(zh).sort(),'locale keys match')
const placeholders=(s:string)=>[...s.matchAll(/\{\{(\w+)\}\}/g)].map(m=>m[1]).sort()
for (const key of Object.keys(zh)) assert.deepEqual(placeholders(en[key]!),placeholders(zh[key]!),key+' params')

const template = '<!doctype html><html lang="zh-CN"><head><title data-i18n="auth:title">登录</title></head><body><span data-i18n="common:save">保存</span></body></html>'
for (const locale of SUPPORTED_LOCALES) {
  const html = injectI18n(template,locale)
  assert.equal((html.match(/\blang=/g)||[]).length,1,'no duplicate lang even for zh-CN')
  assert.ok(html.includes('lang="'+locale+'"'))
  assert.ok(html.includes('>'+createServerT(locale)('common:save')+'</span>'),'first response is translated')
  const listeners: Record<string,()=>void> = {}
  const document = {readyState:'loading',addEventListener:(event:string,fn:()=>void)=>{listeners[event]=fn},querySelectorAll:()=>[]}
  const context = createContext({window:{},document,Intl})
  const script=/<script>([\s\S]*?)<\/script>/.exec(html)![1]!
  runInContext(script,context)
  const browser=context.window as {popT:(key:string,params?:Record<string,string|number>)=>string,popApply:(root:unknown)=>void,popH:(key:string,params?:Record<string,string|number>)=>string,popErrorMessage:(e:unknown)=>string,popLocalizeSpec:(s:any)=>any,popLabel:(s:string)=>string,__POPXTV_I18N__: {resources: Record<string,Record<string,unknown>>}}
  const t=createServerT(locale)
  for (const key of Object.keys(zh)) {
    const colon=key.replace('.',':')
    for(const count of [0,1,2,5]) assert.equal(browser.popT(colon,{count,name:'<img>',account:'用户',provider:'Example'}),t(colon,{count,name:'<img>',account:'用户',provider:'Example'}),locale+':'+colon)
  }
  assert.equal(browser.popT('missing:key'),'missing:key')
  assert.equal(browser.popT('project:itemCount',{count:2}), locale==='en'?'2 projects':'2 个项目')
  assert.equal(browser.popT('project:itemCount',{count:1}), locale==='en'?'1 project':'1 个项目')
  assert.equal(browser.popT('common:constructor'),'common:constructor','no prototype lookup')
  if(locale==='en'){
    delete browser.__POPXTV_I18N__.resources.common!.save
    assert.equal(browser.popT('common:save'),'保存','runtime actually falls back')
  }
  let text='',attribute=''
  const leaf={children:[],getAttribute:()=> 'common:cancel',set textContent(v:string){text=v}}
  const parent={children:[{}],getAttribute:()=> 'common:cancel',set textContent(_v:string){throw Error('child link was deleted')}}
  const attr={getAttribute:(name:string)=>name==='data-i18n-aria-label'?'common:cancel':null,setAttribute:(name:string,value:string)=>{attribute=name+':'+value}}
  browser.popApply({querySelectorAll:(s:string)=>s==='[data-i18n]'?[leaf,parent]:s==='[data-i18n-aria-label]'?[attr]:[]})
  assert.equal(text,t('common:cancel'))
  assert.equal(attribute,'aria-label:'+t('common:cancel'))
  assert.equal(browser.popLabel('constructor'),'constructor','schema label lookup cannot use Object.prototype')
  const original={label:'图片',hint:'留空用模型默认',default:'图片',params:[{key:'color',label:'背景色',default:'红',options:[{value:'红',label:'红'}]}]}
  const localized=browser.popLocalizeSpec(original)
  assert.equal(original.label,'图片','source schema is untouched')
  assert.equal(localized.label,locale==='en'?'Image':'图片')
  assert.equal(localized.default,'图片','default is not a display label')
  assert.equal(localized.params[0].options[0].value,'红','machine value remains unchanged')
  assert.equal(localized.params[0].options[0].label,locale==='en'?'Red':'红')
  assert.equal(browser.popLocalizeSpec(original),localized,'schema projections are cached')
  assert.equal(browser.popH('missing:<img>'),'missing:&lt;img&gt;')
  const reason='审核拒绝；预留 1 点已退，实收 0 点'
  const errorText=browser.popErrorMessage({code:'content_rejected',message:reason,jobId:'pj_fixture123',requestId:'req_fixture456'})
  assert.ok(errorText.includes(reason),'original safe reason and billing detail survive')
  if(locale==='en'){
    assert.ok(errorText.includes('Content review rejected'))
    assert.ok(errorText.includes('pj_fixture123')&&errorText.includes('req_fixture456'))
    assert.equal(browser.popErrorMessage({message:'A plain English error'}),'A plain English error')
  }else assert.equal(errorText,reason)
  const fallbackReason='本次上游任务失败；是否接续由后端核对原任务和账务后决定'
  const fallbackText=browser.popErrorMessage({code:'upstream_task_failed',message:fallbackReason,jobId:'pj_fallback_fixture',requestId:'req_fallback_fixture'})
  assert.ok(fallbackText.includes(fallbackReason),'new fallback classification retains the original safe explanation')
  if(locale==='en'){
    assert.ok(fallbackText.startsWith(t('errors:upstream_task_failed')),'new fallback classification uses the shipped English browser label')
    assert.ok(fallbackText.includes('pj_fallback_fixture')&&fallbackText.includes('req_fallback_fixture'),'fallback identifiers stay verbatim')
  }else assert.equal(fallbackText,fallbackReason)
  browser.popApply({querySelectorAll:(selector:string)=>selector==='[data-i18n]'?[{children:[],textContent:'User project title',getAttribute:()=> 'common:cancel'}]:[]})
  listeners.DOMContentLoaded!()
}
const original = ALL_RESOURCES.en.home.heroTitle
try {
  ALL_RESOURCES.en.home.heroTitle='</script><img src=x onerror=alert(1)>'
  const html=injectI18n(template,'en')
  assert.ok(!html.includes('</script><img'))
  const context=createContext({window:{},document:{readyState:'loading',addEventListener(){}},Intl})
  runInContext(/<script>([\s\S]*?)<\/script>/.exec(html)![1]!,context)
  assert.equal(context.window.popT('home:heroTitle'),ALL_RESOURCES.en.home.heroTitle,'hostile payload remains data')
} finally {ALL_RESOURCES.en.home.heroTitle=original}
// Validate all shipped view markers and complete literal translation calls.
// Dynamic keys (plural/tool/status families) are covered by their behavior tests.
let checkedKeys = 0
for (const file of readdirSync('src/web').filter(name => /\.(?:ts|js|html)$/.test(name))) {
 const path = 'src/web/' + file, source = readFileSync(path,'utf8')
 const keys = new Set([
  ...[...source.matchAll(/data-i18n(?:-placeholder|-title|-aria-label|-alt)?=["']([\w:.-]+)["']/g)].map(m=>m[1]!),
  ...[...source.matchAll(/\b(?:popT|popH|createServerT\([^)]*\))\(\s*['"]([\w.-]+:[\w.-]+)['"]\s*[,)]/g)].map(m=>m[1]!),
 ])
 for (const key of keys) {
  const flatKey=key.replace(':','.')
  for (const values of [zh,en]) assert.ok(Object.hasOwn(values,flatKey) || (Object.hasOwn(values,flatKey+'_one') && Object.hasOwn(values,flatKey+'_other')),path+':'+key)
  checkedKeys++
 }
}
assert.ok(checkedKeys>500,'all migrated modules participate in key validation')
console.log('✓ i18n: language boundaries, key/parameter parity, shipped browser runtime, plurals, fallback, safe serialization and leaf-only DOM translation')
