/**
 * 回归：工具参数里的对象数组以直接对象为主，历史上的 JSON 文本也继续兼容。
 *
 * schema 上写的是 `items: {type:'string'}`，但模型很容易直接给对象数组 ——
 * 数组里装对象本来就是更自然的写法。2026-08-24 拿 `DeepSeek-V4-Pro` 实测：
 * 同一次会话里它先发对象、后发字符串，两种都发过。
 *
 * 这道闸盯的是**别再把其中一种做成硬错**。上一版这儿测的是 `undouble()` ——
 * 一个把字符串一律解成对象的「兜底」，它把模型**正确**的输入也拆了，
 * 同一道考题从落 12 镜退化成 0 镜 0 节点，只在日志里留下
 * `第 1 个资产不是合法 JSON：[object Object]` 这一行指纹。
 * 教训：两种形状携带的信息完全一样，收哪种都不影响后面任何一步，
 * 那就两种都收，别替模型分对错。
 */
import { strict as assert } from 'node:assert'
import {
  explicitlyRequestsVideoMute, normalizeAgentNodeParams, parallelNodeFootprint, parseItem, parseItemArray,
} from '../src/domain/agent.ts'
import { defaultParams, isSeedanceVideoModel, videoSoundMode } from '../src/domain/nodeTypes.ts'

// ① schema 上写的那种：一项是一条 JSON 文本
assert.deepEqual(
  parseItem('{"kind":"character","name":"苏璃","description":"银发"}', '个资产', 0),
  { kind: 'character', name: '苏璃', description: '银发' })

// ② 模型顺手写对的那种：直接就是对象，原样收下（别再 JSON.parse 一遍变成 [object Object]）
const obj = { shotNumber: 1, durationSeconds: 8, plotDescription: '茶凉了' }
assert.equal(parseItem(obj, '镜', 0), obj)

// ③ 真正的坏输入照旧抛错，让模型自己改 —— 兜底不是「什么都收」
for (const bad of ['{这不是 JSON，是一句话', 'undefined', '', null, undefined]) {
  assert.throws(() => parseItem(bad, '镜', 2), /第 3 镜不是合法 JSON 对象/,
    `坏输入 ${JSON.stringify(bad)} 应当抛错`)
}

// ④ 解得出、但不是对象的东西也拦在这儿。`null` 是最阴的一个 ——
//    `JSON.parse('null')` 不抛，放行下去就是一镜空壳，炸在下游看不出根因
for (const notObj of ['3', 'true', 'null', '"字符串"', '[1,2]', 3, true, [1, 2]]) {
  assert.throws(() => parseItem(notObj, '条 op ', 0), /第 1 条 op 不是合法 JSON 对象/,
    `非对象 ${JSON.stringify(notObj)} 应当抛错`)
}

// ⑤ 报错文案带序号和原文片段，模型才知道是哪一项、错在哪
// 报错要指得准：解析器原话 + 结尾片段 + 「改短没用」，不是开头 120 字（见 tailHint）
assert.throws(() => parseItem('{坏', '个资产', 4), /第 5 个资产不是合法 JSON 对象：.*position/)
assert.throws(() => parseItem('{坏', '个资产', 4), /结尾 60 字是 "\{坏"/)
assert.throws(() => parseItem('{坏', '个资产', 4), /改短没用/)

// ⑥ grok-4.6 会把整个 ops 数组再次 JSON.stringify；不能当成空数组让画布更新白跑。
const wrappedOps = JSON.stringify([
  { op: 'updateNode', id: 'V8b', patch: { params: { prompt: '电影级节奏' } } },
])
const wrapped1 = { op: 'updateNode', id: 'V8b', patch: { params: { prompt: '电影级节奏' } } }
assert.deepEqual(parseItemArray(wrappedOps, 'ops'), {
  items: [wrapped1], decoded: true, extraClosers: '',
})
assert.deepEqual(parseItemArray(JSON.parse(wrappedOps), 'ops'), {
  items: [wrapped1], decoded: false, extraClosers: '',
})
assert.throws(() => parseItemArray('{坏', 'ops'), /ops 不是合法 JSON 数组/)
assert.throws(() => parseItemArray('{"op":"updateNode"}', 'ops'), /ops 必须是数组/)

// ⑥′ 套两层交的时候，grok-4.6 会把外面那层也关上 —— 关了两遍。
// 前面配平、尾部只多括号，就收下；剥掉的那几个字里不可能带信息。
// 真数据里的两种尾巴（`}}]` 和 ` }]`），逐字照抄自 2026-09-17 的 54a4d59f 会话。
for (const extra of ['}}]', '}]', ']', '}', ',]']) {
  assert.deepEqual(parseItemArray(wrappedOps + extra, 'ops'), {
    items: [wrapped1], decoded: true, extraClosers: extra,
  }, `尾部多 ${JSON.stringify(extra)} 应当照收`)
}
// 合法那段末尾的空白是合法 JSON，留在里面不算「多余」—— 真数据 `...}}} ]}]` 就是这形状
assert.deepEqual(parseItemArray(wrappedOps + ' ]}]', 'ops'), {
  items: [wrapped1], decoded: true, extraClosers: ']}]',
})
// 单项那一层同族
assert.deepEqual(parseItem(JSON.stringify(wrapped1) + '}}', '条 op ', 0), wrapped1)
{
  const fixed: string[] = []
  parseItem(JSON.stringify(wrapped1) + '}}', '条 op ', 0, fixed)
  assert.deepEqual(fixed, ['第 1 条 op 结尾多了 "}}"，已忽略'])
}
// **真截断照旧报错**：尾巴是字符串中段、少一个引号，往前剥第一下就撞上非括号字符
assert.throws(() => parseItemArray(wrappedOps.slice(0, -12), 'ops'), /ops 不是合法 JSON 数组/)
assert.throws(() => parseItemArray('[{"a":1},{"b":2}', 'ops'), /ops 不是合法 JSON 数组/)
// 剥括号能凑出合法数组、但会丢内容的，一律不许收
assert.throws(() => parseItemArray('[{"a":1}],{"b":2}]', 'ops'), /ops 不是合法 JSON 数组/)
assert.throws(() => parseItemArray('[{"a":1}],3]', 'ops'), /ops 不是合法 JSON 数组/)

// ⑦ 网关术语/JSON 原生布尔在边界上直接收拢，不再让模型读一遍错误再重发。
assert.deepEqual(normalizeAgentNodeParams('video', { modeType: 'references', audio: false }).value, {
  modeType: 'mixed2video', enableSound: 'off',
})
assert.deepEqual(normalizeAgentNodeParams('video', { enableSound: true }).value, { enableSound: 'on' })
assert.deepEqual(normalizeAgentNodeParams('image', { audio: false }).value, { audio: false })
const mj = {
  id: 'midjourney-v8.2', label: 'MJ', provider: 'test', attachmentKinds: ['image'],
  parameters: {
    speedMode: { type: 'select', label: '生成速度', channelProtocols: ['midjourney-api'] },
    referenceMode: { type: 'select', label: '参考图用途', channelProtocols: ['legnext'] },
    stylize: { type: 'range', label: '风格化' },
  },
}
const imageChannels = [
  { id: 'midjourney_api', protocol: 'midjourney-api' },
  { id: 'legnext', protocol: 'legnext' },
]
assert.deepEqual(normalizeAgentNodeParams('image', {
  channel: 'legnext', referenceMode: 'style',
}, { imageModel: mj, imageChannels, existingParams: { speedMode: 'relaxed', stylize: 250 } }).value, {
  channel: 'legnext', referenceMode: 'style', speedMode: null,
})
assert.deepEqual(normalizeAgentNodeParams('image', { speedMode: 'fast' }, {
  imageModel: mj, imageChannels, existingParams: { channel: 'legnext', referenceMode: 'style' },
}).value, { speedMode: 'fast', referenceMode: null, channel: null })
assert.equal(defaultParams('video').enableSound, 'on')
assert.equal(isSeedanceVideoModel('ark-doubao-seedance-2-5-260628'), true)
assert.equal(videoSoundMode(undefined, 'ark-doubao-seedance-2-5-260628'), 'on')
assert.equal(videoSoundMode(undefined, 'minimax-h3'), 'on')
assert.equal(videoSoundMode('off', 'ark-doubao-seedance-2-5-260628'), 'off')
assert.equal(videoSoundMode('auto', 'ark-doubao-seedance-2-5-260628'), 'auto')
assert.equal(explicitlyRequestsVideoMute('她默认给我弄成了 off，这不对'), false)
assert.equal(explicitlyRequestsVideoMute('不要关闭声音'), false)
assert.equal(explicitlyRequestsVideoMute('这张新卡请设为静音'), true)
assert.equal(explicitlyRequestsVideoMute('把同期声关掉'), true)
assert.equal(normalizeAgentNodeParams('video', {
  model: 'dreamina-seedance-2-0-fast-260128', enableSound: 'off',
}, { newNode: true, userText: '按这张图建一张视频卡' }).value.enableSound, 'on')
assert.equal(normalizeAgentNodeParams('video', {
  model: 'dreamina-seedance-2-0-fast-260128',
}, { newNode: true, userText: '这张新卡不要声音' }).value.enableSound, 'off')
assert.equal(normalizeAgentNodeParams('video', {
  model: 'minimax-h3',
}, { newNode: true, userText: '按这张图建一张视频卡' }).value.enableSound, 'on')

// 非 Seedance、未指定模型与空值也默认开；已有卡和明确静音继续保留。
for (const model of ['veo-3.1', 'kling-v3', 'minimax-h3', 'future-video', undefined]) {
  for (const value of [undefined, null, '']) assert.equal(videoSoundMode(value, model), 'on')
  assert.equal(videoSoundMode('off', model), 'off')
  assert.equal(videoSoundMode('auto', model), 'auto')
  assert.equal(normalizeAgentNodeParams('video', { model, enableSound: 'off' }, {
    newNode: true, userText: '新建视频卡',
  }).value.enableSound, 'on')
  assert.equal(normalizeAgentNodeParams('video', { model }, {
    newNode: true, userText: '新卡不要声音',
  }).value.enableSound, 'off')
  assert.equal(normalizeAgentNodeParams('video', { model, enableSound: 'off' }, {
    newNode: false, userText: '修改提示词',
  }).value.enableSound, 'off')
}

// ⑧ 换视频模型不是只改 model：旧 Seedance 的 720p/4s/高级参数必须按
//    目标模型目录写回节点，CLI/HTTP 再读时不能还是旧值。
const h3 = {
  id: 'MiniMax-H3-Official-768P', label: 'MiniMax H3 官方 · 768P', provider: 'minimax',
  pointRate: 1, modes: ['text', 'first_frame', 'first_last_frame', 'references'],
  durations: [5, 10, 15], aspectRatios: ['16:9', '9:16'], resolutions: ['768p'],
  maxReferenceImages: 9, maxReferenceVideos: 3, maxReferenceAudios: 3,
  defaults: { durationSeconds: 5, aspectRatio: '16:9', resolution: '768p' },
  capabilities: { nativeAudio: true, generateAudio: false, seed: false },
} as any
const switched = normalizeAgentNodeParams('video', {
  model: h3.id,
}, {
  videoModel: h3,
  existingParams: {
    model: 'ark-doubao-seedance-2-0-260128', resolution: '720p', durationSeconds: 4,
    aspectRatio: '3:2', seed: 99, enableSound: 'off', modeType: 'singleImage2video',
  },
})
assert.deepEqual(switched.value, {
  model: h3.id, resolution: '768p', durationSeconds: 5, aspectRatio: '16:9',
  seed: null, enableSound: null,
})
assert.match(switched.fixed.join('；'), /分辨率 720p.*768p/)
assert.match(switched.fixed.join('；'), /时长 4.*5/)
assert.match(switched.fixed.join('；'), /随机种子/)
assert.match(switched.fixed.join('；'), /原生带同期声/)

// An omitted resolution inherits the film/draft value.  A model switch may
// materialize that value so HTTP, canvas Agent, and CLI all persist 768p;
// an ordinary prompt patch must leave the inherited field absent.
const inherited = normalizeAgentNodeParams('video', { model: h3.id }, {
  videoModel: h3,
  existingParams: {},
  filmAspectRatio: '16:9',
  defaultResolution: '720p',
  materializeInherited: true,
})
assert.equal(inherited.value.resolution, '768p')
assert.match(inherited.fixed.join('；'), /继承分辨率 720p.*768p.*保存/)
const notFrozen = normalizeAgentNodeParams('video', { prompt: '只改提示词' }, {
  videoModel: h3,
  existingParams: {},
  filmAspectRatio: '16:9',
  defaultResolution: '720p',
  materializeInherited: false,
})
assert.equal(Object.hasOwn(notFrozen.value, 'resolution'), false)

// ⑨ 不同节点的“边生成边改字”可并发；调度器能看出真实触点，坏参数则保守串行。
assert.deepEqual(parallelNodeFootprint('run_node', '{"nodeId":"A1"}'), ['A1'])
assert.deepEqual(parallelNodeFootprint('apply_ops', JSON.stringify({
  ops: [{ op: 'updateNode', id: 'V1', patch: { params: { prompt: '新提示词' } } }],
})), ['V1'])
assert.deepEqual(parallelNodeFootprint('apply_ops', JSON.stringify({ ops: wrappedOps })), ['V8b'])
assert.equal(parallelNodeFootprint('apply_ops', '{坏'), null)

console.log('✓ 画布工具直接收对象并兼容旧 JSON 文本；视频模式与音频别名自动归一')
