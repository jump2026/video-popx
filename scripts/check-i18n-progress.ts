/** Execute actual canvas presentation functions; never run a generation. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createServerT } from '../src/i18n/server.ts'
const source=readFileSync(new URL('../src/web/canvas.ts',import.meta.url),'utf8')
const tools=source.slice(source.indexOf('const AGT_TOOL_CN = {'),source.indexOf("document.addEventListener('click', async (event) => {",source.indexOf('const AGT_TOOL_CN = {')))
for(const locale of ['zh-CN','en'] as const){
 const t=createServerT(locale)
 const ctx={window:{popT:t,__POPXTV_I18N__:{locale}}}
 const functions=runInNewContext(tools+';({agtToolName,agtSoftLabel,agtDoneLabel,agtReplayName,agtPrepText})',ctx)
 assert.equal(functions.agtToolName('run_node'),locale==='en'?'Media generation':'素材生成')
 assert.equal(functions.agtDoneLabel('image_cards',1,0),locale==='en'?'Image card created':'图片卡已建好')
 assert.equal(functions.agtDoneLabel('image_cards',6,2),locale==='en'?'6 image cards created, Failed: 2':'已建好 6 张图片卡，失败 2 个')
 assert.equal(functions.agtDoneLabel('run_nodes',0,2),locale==='en'?'Failed: 2':'失败 2 个')
 assert.equal(functions.agtReplayName('read_file'),locale==='en'?'Completed: File reading':'已完成文件读取')
 assert.equal(functions.agtSoftLabel('video_cards'),locale==='en'?'Not executed: Video node creation':'视频节点创建未执行')
 const oldEvent={phase:'history',complete:true,text:'历史与已有摘要已读取'}
 assert.equal(functions.agtPrepText(oldEvent),t('assistant:historyComplete'))
 assert.equal(oldEvent.text,'历史与已有摘要已读取','stored event stays unchanged')
 const unknown={phase:'future',complete:true,text:'Unknown preparation detail'}
 assert.equal(functions.agtPrepText(unknown),unknown.text,'unknown event stays readable')
 assert.ok(!functions.agtToolName('future_tool').includes('assistant:'),'unknown tool does not show a translation key')
}
console.log('✓ i18n canvas progress: tool labels, counts, partial failures, legacy replay and unchanged source events')
