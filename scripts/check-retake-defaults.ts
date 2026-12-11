/**
 * 验 `segmentRetakeDefaults`：片段重拍新卡建卡那一刻定模型 / 画幅 / 智能时长。
 * 纯函数，不联网、不碰库。
 *
 *   node scripts/check-retake-defaults.ts
 */
import assert from 'node:assert/strict'
import { segmentRetakeDefaults } from '../src/domain/video-params.ts'
import { supportsVideoEdit } from '../src/gateway/seedance.ts'

const mk = (id: string, label: string, adaptive = true, autoDur = true) => ({
  id, label, aspectRatios: adaptive ? ['adaptive', '16:9', '9:16'] : ['16:9', '9:16'],
  capabilities: { autoDuration: autoDur }, durations: [4, 5], resolutions: ['720p'], modes: ['references'],
}) as any
const live = [mk('MiniMax-H3', 'H3'), mk('dreamina-seedance-2-0-260128', 'SD2.0'), mk('dreamina-seedance-2-5-260628', 'SD2.5 dreamina'), mk('ark-doubao-seedance-2-5-260628', 'SD2.5 ark')]
const o = (extra: object = {}) => ({ live, supportsEdit: supportsVideoEdit, ...extra })

// 1. 源卡就是 2.5：照用源卡的，画幅 adaptive、智能时长开
let d = segmentRetakeDefaults({ segSrc: 'n1', segDur: 30 }, o({ sourceModel: 'ark-doubao-seedance-2-5-260628', filmModel: '' }))
assert.equal(d.value.model, 'ark-doubao-seedance-2-5-260628')
assert.equal(d.value.aspectRatio, 'adaptive'); assert.equal(d.value.autoDuration, true)
assert.match(d.fixed[0]!, /SD2.5 ark/); assert.doesNotMatch(d.fixed[0]!, /不会视频编辑/)

// 2. 2026-09-21 的现场：源卡是 2.5、影片默认是空串 —— 以前继承空串被闸拒，现在中标源卡的
d = segmentRetakeDefaults({ segSrc: 'n1' }, o({ sourceModel: 'dreamina-seedance-2-5-260628', filmModel: '' }))
assert.equal(d.value.model, 'dreamina-seedance-2-5-260628')

// 3. 源卡不会编辑（2.0）、影片默认也不会（H3）：按目录顺序挑第一个会的，并说清源卡那个不会
d = segmentRetakeDefaults({ segSrc: 'n1' }, o({ sourceModel: 'dreamina-seedance-2-0-260128', filmModel: 'MiniMax-H3' }))
assert.equal(d.value.model, 'dreamina-seedance-2-5-260628')
assert.match(d.fixed[0]!, /源卡用的 dreamina-seedance-2-0-260128 不会视频编辑/)

// 4. 人已经写了模型：一格不碰（哪怕它不会编辑，那是人选的，跑之前的闸会说）
d = segmentRetakeDefaults({ segSrc: 'n1', model: 'MiniMax-H3' }, o({ sourceModel: 'ark-doubao-seedance-2-5-260628' }))
assert.deepEqual(d.value, {}); assert.deepEqual(d.fixed, [])

// 5. 不是重拍卡：不碰
assert.deepEqual(segmentRetakeDefaults({ segDur: 30 }, o({ sourceModel: 'ark-doubao-seedance-2-5-260628' })).value, {})

// 6. 人写了画幅 / 智能时长：保留人写的，只补模型
d = segmentRetakeDefaults({ segSrc: 'n1', aspectRatio: '16:9', autoDuration: false }, o({ sourceModel: 'ark-doubao-seedance-2-5-260628' }))
assert.deepEqual(d.value, { model: 'ark-doubao-seedance-2-5-260628' })

// 7. 源卡的模型不在当前目录里（下架了）：跳过它，往后挑
d = segmentRetakeDefaults({ segSrc: 'n1' }, o({ sourceModel: 'ark-doubao-seedance-2-5-000000', filmModel: '' }))
assert.equal(d.value.model, 'dreamina-seedance-2-5-260628')

// 8. 目录里一个会编辑的都没有：不写模型，留一句话
d = segmentRetakeDefaults({ segSrc: 'n1' }, { live: [mk('MiniMax-H3', 'H3')], supportsEdit: supportsVideoEdit, sourceModel: 'MiniMax-H3' })
assert.deepEqual(d.value, {}); assert.match(d.fixed[0]!, /没有会视频编辑的模型/)

// 9. 中标模型不报 adaptive / autoDuration：那两格不硬塞（跑的时候 produceSegmentRetake 照样强制 adaptive + -1）
d = segmentRetakeDefaults({ segSrc: 'n1' }, { live: [mk('dreamina-seedance-2-5-260628', 'x', false, false)], supportsEdit: supportsVideoEdit })
assert.deepEqual(d.value, { model: 'dreamina-seedance-2-5-260628' })

console.log('✓ segmentRetakeDefaults 9 组用例全过')
