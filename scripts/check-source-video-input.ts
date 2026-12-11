/** 纯输入/实际前端函数回归，不启动服务、不读 .env 或业务数据库。 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import type { VideoModel } from '../src/gateway/types.ts'
import { sourceVideoInputMode } from '../src/source/video-input.ts'
import { readFailure } from '../src/domain/failure.ts'

const base = { id: 'source-video', label: 'Source Video', provider: 'popxtv', pointRate: null,
  modes: ['text', 'first_frame', 'first_last_frame', 'references', 'edit', 'extend'],
  durations: [8], aspectRatios: ['16:9'], resolutions: ['720p'], capabilities: {}, defaults: {},
  maxReferenceImages: 2, maxReferenceVideos: 1, maxReferenceAudios: 1,
} satisfies VideoModel
const mode = (input: Parameters<typeof sourceVideoInputMode>[1], model: VideoModel = base) => sourceVideoInputMode(model, input)
const reject = (input: Parameters<typeof mode>[0], re: RegExp, model: VideoModel = base) => {
  assert.throws(() => mode(input, model), (error: unknown) => error instanceof Error
    && error.message.startsWith('本地下单前校验：') && error.message.endsWith('本次未提交生成。') && re.test(error.message))
}
assert.equal(mode({}), 'text')
assert.equal(mode({ referenceImages: ['image'] }), 'references')
assert.equal(mode({ referenceVideos: ['video'], referenceAudios: ['audio'] }), 'references')
assert.equal(mode({ firstFrame: 'first' }, { ...base, modes: ['first_frame'], maxReferenceImages: 0 }), 'first_frame')
assert.equal(mode({ firstFrame: 'first', lastFrame: 'last' }, { ...base, modes: ['first_last_frame'], maxReferenceImages: 0 }), 'first_last_frame')
reject({ lastFrame: 'last' }, /尾帧需要/)
reject({ mode: 'first_frame' }, /首帧模式/)
reject({ mode: 'first_last_frame', firstFrame: 'first' }, /首尾帧模式/)
reject({ mode: 'text', referenceImages: ['image'] }, /文生视频不能/)
reject({ firstFrame: 'first', referenceVideos: ['video'] }, /不能与多模态参考混用/)
reject({ mode: 'references' }, /参考模式需要素材/)
reject({ referenceImages: ['a', 'b', 'c'] }, /图片超出目录上限/)
reject({ referenceVideos: ['a', 'b'] }, /视频超出目录上限/)
reject({ referenceAudios: ['a', 'b'] }, /音频超出目录上限/)
assert.equal(mode({ referenceImages: ['a', 'b', 'c'] }, { ...base, maxReferenceImages: Number.NaN }), 'references')
assert.equal(mode({ referenceImages: ['a', 'b', 'c'] }, { ...base, maxReferenceImages: null }), 'references')
const unlimited = { ...base, maxReferenceImages: null, maxReferenceVideos: null, maxReferenceAudios: null }
const omitted = { ...unlimited }
for (const field of ['maxReferenceImages', 'maxReferenceVideos', 'maxReferenceAudios']) Reflect.deleteProperty(omitted, field)
const allReferences = { referenceImages: ['i1', 'i2', 'i3'], referenceVideos: ['v1', 'v2'], referenceAudios: ['a1', 'a2'] }
for (const model of [unlimited, omitted]) {
  assert.equal(mode(allReferences, model), 'references')
  assert.deepEqual(allReferences, { referenceImages: ['i1', 'i2', 'i3'], referenceVideos: ['v1', 'v2'], referenceAudios: ['a1', 'a2'] }, '不限校验保留全部素材及原始角色')
}
reject({ referenceVideos: ['a'] }, /明确禁止参考视频/, { ...base, maxReferenceVideos: 0 })
reject({ referenceAudios: ['a'] }, /不支持仅音频参考/, { ...base, limits: { audioOnly: false, sources: [] } })
assert.equal(mode({ referenceImages: ['a'], referenceAudios: ['a'] }, { ...base, limits: { audioOnly: false, sources: [] } }), 'references')
reject({}, /未声明支持所选模式/, { ...base, modes: [] })
reject({ referenceImages: ['a'] }, /未声明支持所选模式/, { ...base, modes: ['text', 'first_frame'] })
for (const selected of ['edit', 'extend'] as const) {
  reject({ mode: selected }, /需要原源站视频任务号/)
  assert.equal(mode({ mode: selected, sourceJobId: 'pj_mock_original' }), selected)
}
reject({ sourceJobId: 'pj_mock_original' }, /原任务号只能/)
for (const raw of ['源站暂不支持此参考方式', '源站暂不支持此参考方式：当前模型目录未声明所需素材能力', '本地下单前校验：longVideo 未声明 extend；本次未提交生成。',
  '连进来的参考素材还没有产物：「人物」。先生成或上传这些素材，本次未提交生成。']) {
  const failure = readFailure(raw)
  assert.equal(failure.cat, 'ours')
  assert.equal(failure.reason, 'source_adapter_unsupported')
  assert.equal(failure.retry, 'never')
}

// 执行真实模板函数，避免测试仅复述服务端实现。
const canvas = readFileSync(new URL('../src/web/canvas.ts', import.meta.url), 'utf8')
const section = (start: string, end: string) => {
  const a = canvas.indexOf(start), b = canvas.indexOf(end, a + start.length)
  assert(a >= 0 && b > a, start)
  return canvas.slice(a, b)
}
const functions = section('function sourceMediaWhy(', 'function sourceLlmWhy(')
  + section('function gwModeFor(', 'function modeAvail(')
  + section('function modeAvail(', 'function modeEats(')
const options = ['text2video', 'mixed2video', 'singleImage2video', 'frames2video', 'image2video', 'longVideo'].map(value => ({ value, label: value }))
const ui: Record<string, any> = { specs: { generationChannel: 'popxtv', sourceUnavailable: { references: '源站暂不支持此参考方式' } },
  model: base, pics: [], node: { type: 'video', params: { modeType: 'mixed2video' } },
  modelFor: () => ({ m: ui.model }), picUps: () => ui.pics, vidUps: () => 0, upPairs: () => [],
  modeOpts: () => options, mentKindKey: () => '', modeAcceptsAudio: () => true }
runInNewContext(functions + '\nresult = modeAvail(node); reason = sourceMediaWhy("references", node)', ui)
const option = (id: string) => ui.result.find((o: any) => o.value === id)
assert.equal(ui.reason, '')
assert.equal(option('mixed2video').disabled, false, '零素材全能参考按文生视频判断')
assert.equal(option('longVideo').disabled, false)
ui.model = { ...base, modes: ['text'], maxReferenceImages: 0, maxReferenceVideos: 0, maxReferenceAudios: 0 }
runInNewContext('result = modeAvail(node)', ui)
assert.equal(option('mixed2video').disabled, false, '纯文生模型的零素材全能参考不能被全局参考守卫误拦')
ui.model = { ...base, modes: ['text', 'first_frame'], maxReferenceImages: 0, maxReferenceVideos: 0, maxReferenceAudios: 0 }
ui.pics = ['image']
ui.node.params.modeType = 'longVideo'
runInNewContext('result = modeAvail(node); reason = sourceMediaWhy("references", node)', ui)
assert.equal(ui.reason, '', '首帧支持不依赖多参考条数')
assert.equal(option('singleImage2video').disabled, false)
assert.equal(option('image2video').disabled, true)
assert.equal(option('longVideo').disabled, true, '当前选中但未声明的模式也必须禁用')
assert.match(option('longVideo').why, /extend/)
ui.model = { ...base, modes: ['references'], maxReferenceImages: null, maxReferenceVideos: null, maxReferenceAudios: null }
ui.node.params.modeType = 'mixed2video'
runInNewContext('result = modeAvail(node); reason = sourceMediaWhy("references", node)', ui)
assert.equal(ui.reason, '')
assert.equal(option('mixed2video').disabled, false, 'null 表示不限，参考模式可选')
ui.model = { ...base, modes: ['references', 'first_frame'], maxReferenceImages: null, maxReferenceVideos: null, maxReferenceAudios: null }
runInNewContext('result = modeAvail(node); reason = sourceMediaWhy("references", node)', ui)
assert.equal(ui.reason, '', '有首帧能力时仍允许选择首帧素材')
assert.equal(option('singleImage2video').disabled, false)
assert.equal(option('mixed2video').disabled, false, 'null 表示不限，多模态参考可选')
ui.model = { ...base, modes: [] }
runInNewContext('result = modeAvail(node)', ui)
assert(ui.result.every((o: any) => o.disabled), '目录未声明模式时禁止猜测或自动改模式')

// 实际连线校验也必须区分不限、明确禁用与首帧。
const refUi: Record<string, any> = {
  specs: { generationChannel: 'popxtv' }, model: { ...base },
  node: { type: 'video', params: { modeType: 'mixed2video' } },
  refs: [{ id: 'reference-image', type: 'image' }],
  modelFor: () => ({ m: refUi.model }), upPairs: () => refUi.refs.map((s: unknown) => ({ s })),
  mentKindKey: (n: { type: string }) => n.type, mediaInputErrors: () => [],
  referenceMeta: () => ({}), styleish: () => false, modeAcceptsAudio: () => true,
}
runInNewContext(section('function videoRefError(', 'function referenceMeta('), refUi)
const refError = () => runInNewContext('videoRefError(node, [], [])', refUi) as string
assert.equal(refError(), '')
for (const [field, kind, label] of [
  ['maxReferenceImages', 'image', '图片'], ['maxReferenceVideos', 'video', '视频'], ['maxReferenceAudios', 'audio', '音频'],
] as const) {
  refUi.model = { ...base, [field]: null }
  refUi.refs = [{ id: 'reference', type: kind }]
  assert.equal(refError(), '', 'null 表示参考' + label + '不限')
}
refUi.refs = [{ id: 'reference-image', type: 'image' }]
refUi.model = { ...base, modes: ['references', 'first_frame'], maxReferenceImages: null }
assert.equal(refError(), '', '首帧能力和不限多参考可以同时存在')
refUi.model = { ...base, maxReferenceImages: 0 }
assert.match(refError(), /不支持参考图片/)
refUi.node.params.modeType = 'singleImage2video'
assert.equal(refError(), '', '首帧与多参考数量上限为零互相独立')
refUi.node.params.modeType = 'mixed2video'
refUi.model = { ...base, maxReferenceImages: 1 }
refUi.refs.push({ id: 'another-image', type: 'image' })
assert.match(refError(), /最多支持 1 个参考图片/)
refUi.refs.pop()
assert.equal(refError(), '')
console.log('✓ 源站视频输入：素材角色/首尾帧/参考条数/续拍原任务/本地失败分类/真实画布模式选择回归通过')
