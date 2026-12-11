import assert from 'node:assert/strict'
import vm from 'node:vm'
import { CANVAS_JS, CANVAS_CSS } from '../src/web/canvas.ts'
import { readFailure, failMoney } from '../src/domain/failure.ts'
import { mediaInputErrors, mediaLimits } from '../src/gateway/limits.ts'

new vm.Script(CANVAS_JS)
const graph: any = { nodes: [], edges: [] }
let model: any = { label: '测试模型', maxReferenceImages: 9, maxReferenceVideos: 3, maxReferenceAudios: 0 }
const context = vm.createContext({
  window: {},
  mediaInputErrors, mediaPath: () => null, data: {},
  G: () => graph, modelFor: () => ({ m: model }), styleish: () => false,
  mentKindKey: (n: any) => n.type === 'upload' ? (/mp4$/.test(n.params.path) ? 'video' : 'image') : n.type,
})
// Keep the VM slice narrow: doOps is synchronous in the current canvas build.
vm.runInContext(CANVAS_JS.slice(CANVAS_JS.indexOf('function videoRefError('), CANVAS_JS.indexOf('function doOps(')), context)
const target: any = { id: 'target', type: 'video', params: {} }
function setup(kind: string, count: number) {
  graph.nodes = [target, ...Array.from({ length: count }, (_, i) => ({ id: 'r' + i, type: kind, params: {} }))]
  graph.edges = graph.nodes.slice(1).map((n: any, i: number) => ({ id: 'e' + i, sourceId: n.id, targetId: target.id }))
  context.target = target
}
setup('image', 9)
assert.equal(vm.runInContext('videoRefError(target)', context), '')
setup('image', 10)
assert.match(vm.runInContext('videoRefError(target)', context), /最多支持 9/)
model = { ...model, maxReferenceImages: 30 }
assert.equal(vm.runInContext('videoRefError(target)', context), '')
setup('video', 4)
assert.match(vm.runInContext('videoRefError(target)', context), /参考视频/)
setup('audio', 1)
assert.match(vm.runInContext('videoRefError(target)', context), /不支持参考音频/)
model = { ...model, maxReferenceImages: 0, modes: ['first_frame'] }
setup('image', 1)
assert.equal(vm.runInContext('videoRefError(target)', context), '')
model = { ...model, maxReferenceImages: 1 }
context.ops = [{ op: 'addNode', node: { id: 'extra', type: 'image', params: {} } }, { op: 'addEdge', edge: { sourceId: 'extra', targetId: 'target' } }]
assert.match(vm.runInContext('addedVideoRefError(ops)', context), /当前已选择 2/)
context.ops.unshift({ op: 'removeEdge', id: 'e0' })
assert.equal(vm.runInContext('addedVideoRefError(ops)', context), '')
assert.equal(graph.edges.length, 1, 'validation must not mutate the graph')
model = {
  label: 'MiniMax H3 官方 768P',
  modes: ['text', 'first_frame', 'first_last_frame', 'references'],
  limits: mediaLimits({ id: 'MiniMax-H3-Official-768P', label: 'H3', modes: ['text', 'first_frame', 'first_last_frame', 'references'], maxReferenceImages: 9, maxReferenceVideos: 3, maxReferenceAudios: 3 } as any, 'video'),
}
target.params.modeType = 'frames2video'
setup('image', 3)
assert.match(vm.runInContext('videoRefError(target)', context), /首帧\/尾帧不能和参考图、参考视频或参考音频混用/)
setup('image', 2)
graph.nodes.push({ id: 'v0', type: 'video', params: {} })
graph.edges.push({ id: 'ev0', sourceId: 'v0', targetId: target.id })
assert.match(vm.runInContext('videoRefError(target)', context), /首帧\/尾帧不能和参考图、参考视频或参考音频混用/)
assert.equal(readFailure('上游回的是一张错误网页').head, '生成服务连接异常')
assert.equal(readFailure('测试模型 最多支持 9 条参考图').cat, 'oversize')
assert.equal(readFailure('unknown code').head, '生成失败')
const genericRejection = readFailure('400 invalid_request Invalid video generation request.')
assert.equal(genericRejection.reason, 'request_rejected')
assert.equal(genericRejection.cat, 'unknown')
assert.ok(!genericRejection.why.includes('不支持'))
assert.equal(readFailure('400 invalid_request 提示词不能超过 4000 个字符。').reason, 'prompt_length')
assert.equal(readFailure('400 unsupported_parameter The selected model does not support one or more parameters.').reason, 'unsupported_input')
assert.equal(failMoney({ points: 5, refunded: true, settled: true }), '本次扣除的 5 点已退回。')
assert.ok(CANVAS_CSS.includes('#catCard .c-ctxt::-webkit-scrollbar-thumb'))

// Changing model must persist the effective H3 values, not merely let
// effParam paint 768p over a stored 720p until the user clicks it again.
const switchContext = vm.createContext({
  specs: {
    videoModels: [{
      id: 'MiniMax-H3-Official-768P', label: 'MiniMax H3 官方 · 768P',
      resolutions: ['768p'], durations: [5, 10, 15], aspectRatios: ['16:9', '9:16'],
      modes: ['text', 'first_frame', 'references'], inferenceSteps: null,
      seed: false, negativePrompt: false, webSearch: false, autoDuration: false,
      audioSwitch: false, nativeAudio: true,
    }],
  },
  specOf: () => ({ params: [
    { key: 'seed', label: '随机种子', modelParameter: true },
    { key: 'negativePrompt', label: '负面提示词', modelParameter: true },
    { key: 'webSearch', label: '联网搜索', modelParameter: true },
    { key: 'autoDuration', label: '智能时长', modelParameter: true },
  ] }),
  modelFor: () => ({ m: null }), pickFilmModel: () => '', imageControl: () => null,
  gAdvOpen: new Set(), picUps: () => [], gwModeFor: () => 'text', modeOpts: () => [],
  toast: (message: string) => { (switchContext as any).notice = message },
})
const fitStart = CANVAS_JS.indexOf('function fitToModel(')
const fitEnd = CANVAS_JS.indexOf('/**\n * 某个参数这一次实际会用的值', fitStart)
vm.runInContext(CANVAS_JS.slice(fitStart, fitEnd), switchContext)
const patchStart = CANVAS_JS.indexOf('function paramPatch(')
const patchEnd = CANVAS_JS.indexOf('window.setParam =', patchStart)
vm.runInContext(CANVAS_JS.slice(patchStart, patchEnd), switchContext)
;(switchContext as any).node = {
  id: 'V1', type: 'video', params: {
    model: 'seedance', resolution: '720p', durationSeconds: 4, aspectRatio: '4:3',
    seed: 7, enableSound: 'off', modeType: 'text2video',
  },
}
const adapted = vm.runInContext("paramPatch(node, 'model', 'MiniMax-H3-Official-768P')", switchContext)
assert.equal(adapted.model, 'MiniMax-H3-Official-768P')
assert.equal(adapted.resolution, '768p')
assert.equal(adapted.durationSeconds, 5)
assert.equal(adapted.aspectRatio, '16:9')
assert.equal(adapted.seed, null)
assert.equal(adapted.enableSound, null)
assert.match((switchContext as any).notice, /720p.*768p/)

console.log('PASS: canvas syntax, model switch persistence, reference limits, batch/replacement validation, failure messages and scrollbar selectors')
