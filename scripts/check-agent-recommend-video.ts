/**
 * 推荐视频模型（domain/video-recommend.ts）的打分 / 排除 / 结论，拿几组定好的数逐条对。纯函数，不联网、不花钱。
 *
 *   node --env-file-if-exists=.env scripts/check-agent-recommend-video.ts
 */
import assert from 'node:assert/strict'
import { recommendVideoModels, RecommendError, type RecommendModel } from '../src/domain/video-recommend.ts'

const base = { provider: 'x', pointRate: 1, durations: [5, 10, 15], aspectRatios: ['16:9', '9:16'], resolutions: ['720p'], maxReferenceImages: 0, maxReferenceVideos: 0, maxReferenceAudios: 0, defaults: {}, capabilities: {} }
const mk = (id: string, extra: Partial<RecommendModel>) => ({ ...base, id, label: id.toUpperCase(), modes: ['text'], ...extra }) as unknown as RecommendModel
/* 能力最全的那档（图 / 视频 / 音频参考 + 首尾帧 + 时长画幅清晰度） */
const full = mk('full', { modes: ['text', 'first_frame', 'first_last_frame', 'references'], maxReferenceImages: 9, maxReferenceVideos: 3, maxReferenceAudios: 3 })
const imgVid = mk('img-vid', { modes: ['text', 'first_frame', 'first_last_frame', 'references'], maxReferenceImages: 9, maxReferenceVideos: 3 })
const imgFlf = mk('img-flf', { modes: ['text', 'first_frame', 'first_last_frame'] })
const imgOnly = mk('img-only', { modes: ['text', 'first_frame'] })
const shortOnly = mk('short-only', { modes: ['text', 'first_frame'], durations: [5] })
const locked = mk('locked', { modes: ['text', 'first_frame', 'first_last_frame', 'references'], maxReferenceImages: 9, maxReferenceVideos: 3, certified: true })
const all = [imgOnly, full, imgVid, imgFlf, shortOnly, locked]
const run = (args: Record<string, unknown>, certified = false) => recommendVideoModels(all, args, { certified })
const score = (r: ReturnType<typeof run>, id: string) => (r.candidates as { modelKey: string; controlFitScore: number }[]).find((c) => c.modelKey === id)?.controlFitScore

// ① 第一组：图参考 + 时长 + 画幅三项必需（自动补后两项）+ 身份连贯 + 动作质量 → 102
let r = run({ task: '女主角转身奔跑', needs: ['image-reference'], qualityPriorities: ['identity-continuity', 'motion-quality'], durationSeconds: 10, aspectRatio: '16:9', candidateLimit: 5 })
assert.deepEqual(r.requested.needs, ['image-reference', 'duration-control', 'aspect-ratio-control'], '给了时长 / 画幅就自动补成必需')
assert.equal(score(r, 'full'), 102, '60 + 身份连贯 32 + 动作质量 10 = 102')
assert.equal(score(r, 'img-flf'), 60 + 14 + 8, '没有视频参考：身份连贯只拿图参考 14 + 首尾帧 8')
assert.equal(score(r, 'img-only'), 60 + 14)
assert.equal(r.candidates[0]!.modelKey, 'full', '高分在前')
assert.ok((r.exclusions as { modelKey: string; reason: string }[]).some((x) => x.modelKey === 'short-only' && x.reason === 'requested-value-unsupported'), '10 秒不在可选档的排除')
assert.ok((r.exclusions as { modelKey: string; reason: string; note?: string }[]).some((x) => x.modelKey === 'locked' && x.reason === 'certified-only'), '非认证用户：仅认证那条排除')
const asCert = run({ task: 't', needs: ['image-reference'] }, true)
assert.ok(!(asCert.exclusions as { modelKey: string }[]).some((x) => x.modelKey === 'locked') && asCert.evidenceSummary.eligibleCount === 6, '认证用户：仅认证那条照常参与（6 个都合格）')

// ② 每项必需 20 分：时长一项 20；音频参考 + 时长 40；什么都不要求 0
assert.equal(score(run({ task: 't', needs: ['duration-control'] }), 'img-only'), 20)
r = run({ task: '跟着音乐跳舞', needs: ['audio-reference'], durationSeconds: 15 })
assert.equal(score(r, 'full'), 40)
assert.deepEqual((r.exclusions as { modelKey: string; missingNeeds?: string[] }[]).filter((x) => x.missingNeeds).map((x) => x.modelKey).sort(), ['img-flf', 'img-only', 'img-vid', 'short-only'], '没有音频参考的都排除，并写缺什么')
r = run({ task: '一只橘猫伸懒腰' })
assert.ok(r.candidates.every((c) => (c as { controlFitScore: number }).controlFitScore === 0) && r.warnings.some((w) => w.includes('全部同分')), '没给要求：全部 0 分并提醒')

// ③ 八个质量维度的满分，全开 = 170
r = run({ task: 't', qualityPriorities: ['identity-continuity', 'reference-fidelity', 'temporal-stability', 'motion-quality', 'camera-control', 'prompt-adherence', 'visual-detail', 'style-consistency'], candidateLimit: 5 })
assert.equal(score(r, 'full'), 32 + 36 + 32 + 10 + 0 + 20 + 20 + 20, '没有运镜，其余满分 = 170')
assert.equal(score(r, 'img-vid'), 32 + 28 + 32 + 10 + 20 + 20 + 20, '少音频参考：参考还原 28')

// ④ 运镜：我们目录里没人报 → 没有合格模型，结论写明
r = run({ task: '环绕跑车', needs: ['video-reference', 'camera-control'] })
assert.equal(r.decision.status, 'no-eligible-model')
assert.ok(String(r.decision.reason).includes('运镜'), '结论点名运镜这一栏目录里没有')
assert.equal(r.candidates.length, 0)

// ⑤ 结论与截断：同分几个、candidateLimit 截断提醒、只有一个时多一栏 recommendedModel
r = run({ task: 't', needs: ['first-last-frame'], candidateLimit: 2 })
assert.equal(r.candidates.length, 2)
assert.ok(r.decision.status === 'sample-required' && (r.decision as { topTieCount: number }).topTieCount === 3 && r.warnings.some((w) => w.includes('只列了前 2 个')), '3 个同分（仅认证那条对非认证用户已排除）、只列 2 个要提醒')
r = run({ task: 't', needs: ['audio-reference'] })
assert.equal((r.decision as { recommendedModel?: { modelKey: string } }).recommendedModel?.modelKey, 'full', '只有一个合格时直接点名')
assert.deepEqual(r.policy.excludedRankingFactors, ['price', 'latency', 'estimatedTime', 'generation-count'], '价格速度不进排序')

// ⑥ 入参校验
for (const bad of [{}, { task: ' ' }, { task: 't', needs: ['fly'] }, { task: 't', durationSeconds: 0 }, { task: 't', candidateLimit: 9 }]) {
  assert.throws(() => run(bad), RecommendError, JSON.stringify(bad))
}

// 新源站契约缺失时仍可看历史，但新场景推荐不能靠旧 null 上限猜测。
const legacySource=mk('source-missing',{viaSource:true,selectable:true,modes:['references'],maxReferenceImages:null,maxReferenceVideos:null,maxReferenceAudios:null})
const sourceResult=recommendVideoModels([legacySource],{task:'参考生成',needs:['reference-images']},{certified:true})
assert.equal(sourceResult.candidates.length,0)
assert.equal(sourceResult.exclusions[0]!.reason,'capability-contract-unverified')
// known/unlimited/unknown 的新协议完整矩阵见 check-source-video-capabilities.ts。
console.log('✓ 推荐视频模型：必需 20 分 / 质量维度分值 / 自动补时长画幅 / 排除三种（缺能力、值不在档、仅认证）/ 运镜无合格 / 同分与截断 / 入参校验')
