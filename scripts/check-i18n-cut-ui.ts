/** Executes the actual smart-cut presentation helpers; no media processing or services. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { injectI18n } from '../src/i18n/inject.ts'
import { presetsFor, PRESET_TABS, ANIMATIONS } from '../src/web/smart-cut-overlay.js'

const source=readFileSync(new URL('../src/web/smart-cut-timeline.js',import.meta.url),'utf8')
const line=(prefix:string)=>source.split('\n').find(l=>l.trimStart().startsWith(prefix))!
const helpers=[line('const uiLabel='),line('const presetName='),line('const button='),line('const TRANSITIONS='),line('const transitionLabel='),line('const selectRow=')].join('\n')
const panel=source.slice(source.indexOf(' function presetPanel('),source.indexOf(' function cueEditor('))
const esc=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
const before=JSON.stringify({presets:presetsFor('caption'),PRESET_TABS,ANIMATIONS})
for(const locale of ['zh-CN','en'] as const){
 const runtime=/<script>([\s\S]*?)<\/script>/.exec(injectI18n('<html><head></head><body></body></html>',locale))![1]!
 const context=createContext({window:{},document:{readyState:'loading',addEventListener(){},querySelectorAll:()=>[]},Intl,esc,icon:()=>'',presetsFor,PRESET_TABS,ANIMATIONS,sampleStyle:()=>''})
 runInContext(runtime+';let presetTab="all",presetSearch="";'+helpers+'\n'+panel,context)
 const html=runInContext('presetPanel("caption",{presetId:"default"})',context) as string
 assert.ok(html.includes(locale==='en'?'Cinema':'大师电影'))
 assert.ok(html.includes('data-preset="master-film"')&&html.includes('data-preset-tab="film"'),'preset IDs and categories stay stable')
 const transition=runInContext('transitionLabel("fadeblack")',context)
 assert.equal(transition,locale==='en'?'Fade through black':'黑场过渡')
 const button=runInContext('button("trim-left","向左裁剪","left")',context) as string
 assert.ok(button.includes('data-action="trim-left"')&&button.includes(locale==='en'?'Trim left':'向左裁剪'))
 const options=runInContext('selectRow("animation.type","动画类型","spring-up",ANIMATIONS)',context) as string
 assert.ok(options.includes('value="spring-up" selected')&&options.includes(locale==='en'?'Spring up':'弹起'))
 const name=runInContext('selectRow("font.family","字体","用户字体",[["用户字体","用户字体"]])',context) as string
 assert.ok(name.includes('>用户字体</option>'),'font names stay verbatim')
 runInContext('presetSearch="大师电影"',context)
 assert.ok((runInContext('presetPanel("caption",null)',context) as string).includes('data-preset="master-film"'),'bilingual preset searching remains available')
}
assert.equal(JSON.stringify({presets:presetsFor('caption'),PRESET_TABS,ANIMATIONS}),before,'presentation never mutates saved enum or preset definitions')
console.log('✓ i18n smart-cut UI: bilingual presets, transitions, toolbar, animation labels and unchanged IDs/values')
