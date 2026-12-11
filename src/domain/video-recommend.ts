/**
 * 推荐视频模型（2026-10-14，`recommend_video_models`）。
 *
 * 它回答的是「这个镜头要的输入和控制，哪几个模型的**实时参数**撑得住」，不是「哪个出片更好看」：
 * 价格、速度不进排序；分数只说明控件面够不够，正式选定前要出同条件的样片比。
 *
 * 用户 10-14 加的两条约束：
 * - **只在后台开着的模型里挑**：调用方传进来的是 `decorate` 过的清单，停用的那几条已经不在里面；
 * - **遵循认证用户策略**：不是认证用户，「仅认证用户」的那几条排除（`exclusions` 里写 `certified-only`），不出现在候选里。
 *
 */
import type { VideoModel } from '../gateway/types.ts'
import { VIDEO_MODES, modelVideoCapabilities } from '../source/video-capabilities.ts'
import { sourceModelSelectable } from '../gateway/availability.ts'
import { modelCatalogSelection } from './agent-model-catalog.ts'

export const RECOMMEND_NEEDS = [
  'text-to-video', 'image-reference', 'first-last-frame', 'video-reference', 'audio-reference',
  'camera-control', 'duration-control', 'aspect-ratio-control', 'resolution-control',
  'image-to-video', 'reference-images', 'video-edit', 'video-extend',
] as const
export const RECOMMEND_QUALITIES = [
  'identity-continuity', 'reference-fidelity', 'temporal-stability', 'motion-quality',
  'camera-control', 'prompt-adherence', 'visual-detail', 'style-consistency',
] as const
type Need = typeof RECOMMEND_NEEDS[number]
type Cap = Need | 'prompt-control'
type Quality = typeof RECOMMEND_QUALITIES[number]

const CAP_CN: Record<Cap, string> = {
  'text-to-video': '文生视频', 'image-reference': '图参考', 'first-last-frame': '首尾帧', 'video-reference': '视频参考',
  'audio-reference': '音频参考', 'camera-control': '运镜控制', 'duration-control': '时长控制',
  'aspect-ratio-control': '画幅控制', 'resolution-control': '清晰度控制', 'prompt-control': '提示词',
  'image-to-video': '图片作为首帧', 'reference-images': '图片作为内容参考', 'video-edit': '视频编辑', 'video-extend': '视频续写',
}
const QUALITY_CN: Record<Quality, string> = {
  'identity-continuity': '身份连贯', 'reference-fidelity': '参考还原', 'temporal-stability': '时间稳定', 'motion-quality': '动作质量',
  'camera-control': '运镜', 'prompt-adherence': '遵循提示词', 'visual-detail': '画面细节', 'style-consistency': '风格一致',
}

/** 每一项必需能力的分（实采：一项 20，两项 40，三项 60） */
const NEED_POINTS = 20
/**
 * 每个质量维度靠哪几种能力撑、各几分 —— 逐项从他们 reasons 里「X has N points … from …」读出来的（规格表那一张）。
 * **时间稳定里首尾帧 / 视频参考合计 26，各占几分没采到**（同时有首尾帧、没视频参考的模型挤不进前 5），自编成 13 / 13。
 * 动作质量里运镜 + 视频参考同时有时按相加算（当时没有两样都有的模型，没采到）。
 */
const QUALITY_POINTS: Record<Quality, Partial<Record<Cap, number>>> = {
  'identity-continuity': { 'image-reference': 14, 'video-reference': 10, 'first-last-frame': 8 },
  'reference-fidelity': { 'image-reference': 14, 'video-reference': 14, 'audio-reference': 8 },
  'temporal-stability': { 'first-last-frame': 13, 'video-reference': 13, 'duration-control': 6 },
  'motion-quality': { 'camera-control': 12, 'video-reference': 10 },
  'camera-control': { 'camera-control': 20 },
  'prompt-adherence': { 'prompt-control': 20 },
  'visual-detail': { 'resolution-control': 20 },
  'style-consistency': { 'image-reference': 10, 'video-reference': 10 },
}

export type RecommendModel = VideoModel & { certified?: boolean; nickname?: string }

/**
 * 一个模型在我们目录里露了哪些能力、各凭哪几栏（他们的 evidence 指到自己的参数路径，我们指到网关目录的字段）。
 * **运镜控制永远没有**：我们的网关目录里没有任何模型报运镜这一栏，要求它就照实「没有合格模型」，不猜。
 */
function capsOf(m: RecommendModel): Map<Cap, string[]> {
  const caps = new Map<Cap, string[]>()
  const add = (c: Cap, field: string) => (caps.get(c) ?? caps.set(c, []).get(c)!).push(field)
  const facts = modelVideoCapabilities(m)
  if (!facts) return caps
  add('prompt-control','prompt')
  const mapping = {'text-to-video':'textToVideo','image-to-video':'imageToVideo','first-last-frame':'firstLastFrame','reference-images':'imageReference','video-reference':'videoReference','audio-reference':'audioReference','video-edit':'videoEdit','video-extend':'videoExtend'} as const
  for (const [need, key] of Object.entries(mapping)) if (facts.support[key as keyof typeof facts.support] === true) add(need as Cap, 'generationCapabilities.support.'+key)
  if(facts.support.imageReference===true || facts.support.imageToVideo===true) add('image-reference','generationCapabilities.support.imageReference|imageToVideo')
  if(facts.parameters.durationSeconds?.length) add('duration-control','generationCapabilities.parameters.durationSeconds')
  if(facts.parameters.aspectRatios?.length) add('aspect-ratio-control','generationCapabilities.parameters.aspectRatios')
  if(facts.parameters.resolutions?.length) add('resolution-control','generationCapabilities.parameters.resolutions')
  return caps
}

type Facts = NonNullable<ReturnType<typeof modelVideoCapabilities>>
function needSupport(f:Facts,n:Need):boolean|null {
  const map={'text-to-video':'textToVideo','image-to-video':'imageToVideo','first-last-frame':'firstLastFrame','reference-images':'imageReference','video-reference':'videoReference','audio-reference':'audioReference','video-edit':'videoEdit','video-extend':'videoExtend'} as const
  if(n in map)return f.support[map[n as keyof typeof map]]
  if(n==='image-reference')return f.support.imageReference===true||f.support.imageToVideo===true?true:f.support.imageReference===false&&f.support.imageToVideo===false?false:null
  const values=n==='duration-control'?f.parameters.durationSeconds:n==='aspect-ratio-control'?f.parameters.aspectRatios:n==='resolution-control'?f.parameters.resolutions:null
  return values===null?null:values.length>0
}
function capabilityConflicts(f:Facts):Record<string,unknown>[] {
 const result:Record<string,unknown>[]=[]
 const bad=(field:string)=>result.push({field,status:'conflict',sourceFields:['generationCapabilities.'+field]})
 for(const mode of f.blockedModes)if(f.modes?.includes(mode))bad('blockedModes')
 for(const [key,mode] of [['textToVideo','text'],['imageToVideo','first_frame'],['firstLastFrame','first_last_frame'],['videoExtend','extend']] as const){
   const support=f.support[key],has=f.modes?.includes(mode)
   if((support===true&&(has===false||f.blockedModes.includes(mode)))||(support===false&&has===true))bad('support.'+key)
 }
 for(const [key,kind] of [['imageReference','images'],['videoReference','videos'],['audioReference','audios']] as const){
   if(f.support[key]===true&&(f.modes?.includes('references')===false||f.blockedModes.includes('references')||f.referenceLimits[kind].max===0))bad('support.'+key)
 }
 if(f.support.videoEdit===true&&(f.support.videoReference===false||f.modes?.includes('references')===false||f.blockedModes.includes('references')))bad('support.videoEdit')
 for(const v of f.variants)if(v.modes?.some(mode=>f.blockedModes.includes(mode)))bad('variants')
 return result
}

export class RecommendError extends Error {}

interface Candidate {
  modelName: string; modelKey: string; nickname?: string; toolKey: string; controlFitScore: number
  capabilities: Cap[]; evidence: { level: string; capability: Cap; sourceFields: string[] }[]
  requestedValueChecks: Record<string, unknown>[]; reasons: string[]; risks: string[]; samplePlan: string
  generationCapabilities: NonNullable<ReturnType<typeof modelVideoCapabilities>>; limits: VideoModel['limits'] | null
  selection:Record<string,unknown>; pricing:Record<string,unknown>
}

export interface RecommendInput {
  task?: unknown; needs?: unknown; qualityPriorities?: unknown
  durationSeconds?: unknown; aspectRatio?: unknown; candidateLimit?: unknown
  mode?: unknown; resolution?: unknown; generateAudio?: unknown; numInferenceSteps?: unknown; loraVariant?: unknown
  referenceImageCount?: unknown; referenceVideoCount?: unknown; referenceAudioCount?: unknown
  excludedModelIds?: unknown; model?: unknown
  seed?: unknown; negativePrompt?: unknown; webSearch?: unknown; watermark?: unknown; autoDuration?: unknown; promptLength?: unknown
}

const pickList = <T extends string>(raw: unknown, allowed: readonly T[], field: string): T[] => {
  if (raw == null) return []
  if (!Array.isArray(raw) || raw.length>allowed.length) throw new RecommendError(`${field} 要是数组`)
  const bad = raw.filter((x) => !(allowed as readonly unknown[]).includes(x))
  if (bad.length) throw new RecommendError(`${field} 里有不认识的值：${bad.join('、')}（可选：${allowed.join(' / ')}）`)
  return [...new Set(raw as T[])]
}

/** 打分、排除、排序。`certified` = 调用的这个人是不是认证用户（所有者天生算，见 perm.ts） */
export function recommendVideoModels(models: RecommendModel[], raw: RecommendInput, opt: { certified: boolean; cooldowns?: ReadonlyMap<string, { retryAt: number }> }) {
  const task = typeof raw.task === 'string' ? raw.task.trim() : ''
  if (task.length>4000) throw new RecommendError('task 最长 4000 字')
  if (!task) throw new RecommendError('task 不能为空：写这一镜要拍什么、要解决什么问题')
  const askedNeeds = pickList(raw.needs, RECOMMEND_NEEDS, 'needs')
  const qualities = pickList(raw.qualityPriorities, RECOMMEND_QUALITIES, 'qualityPriorities')
  const dur = raw.durationSeconds == null ? undefined : raw.durationSeconds as number
  if (dur !== undefined && !(typeof dur === 'number' && Number.isFinite(dur) && dur > 0 && dur <= 600)) throw new RecommendError('durationSeconds 要在 0–600 秒之间')
  const ratio = raw.aspectRatio == null ? undefined : String(raw.aspectRatio).trim()
  if (ratio !== undefined && (!ratio || ratio.length > 32)) throw new RecommendError('aspectRatio 写成 16:9 这种，最长 32 个字')
  const limit = raw.candidateLimit == null ? 3 : raw.candidateLimit as number
  if (!(Number.isInteger(limit) && limit >= 1 && limit <= 5)) throw new RecommendError('candidateLimit 是 1–5 的整数')
  const text = (key: 'mode' | 'resolution' | 'loraVariant' | 'model') => {
    if (raw[key] == null) return undefined
    if (typeof raw[key] !== 'string' || !raw[key].trim() || raw[key].length > 200) throw new RecommendError(`${key} 要是非空字符串，最长 200 字`)
    return raw[key].trim()
  }
  const mode = text('mode')
  if (mode && !(VIDEO_MODES as readonly string[]).includes(mode)) throw new RecommendError('mode 必须来自实时目录：' + VIDEO_MODES.join(' / '))
  const resolution = text('resolution'), variant = text('loraVariant'), requestedModel = text('model')
  const integer = (key: 'referenceImageCount' | 'referenceVideoCount' | 'referenceAudioCount' | 'numInferenceSteps') => {
    if (raw[key] == null) return undefined
    if (typeof raw[key] !== 'number' || !Number.isInteger(raw[key]) || raw[key] < 0 || raw[key] > 10000) throw new RecommendError(`${key} 要是 0–10000 的整数`)
    return raw[key] as number
  }
  const imageCount = integer('referenceImageCount'), videoCount = integer('referenceVideoCount'), audioCount = integer('referenceAudioCount')
  const steps = integer('numInferenceSteps')
  if ([imageCount, videoCount, audioCount].some(n => n != null && n > 0) && !mode) throw new RecommendError('有参考素材时必须指定 mode，区分首帧、首尾帧和内容参考')
  if (raw.generateAudio != null && typeof raw.generateAudio !== 'boolean') throw new RecommendError('generateAudio 要是布尔值')
  const sound = raw.generateAudio as boolean | undefined | null
  for (const field of ['webSearch', 'watermark', 'autoDuration'] as const) if (raw[field] != null && typeof raw[field] !== 'boolean') throw new RecommendError(`${field} 要是布尔值`)
  if (raw.seed != null && (typeof raw.seed !== 'number' || !Number.isSafeInteger(raw.seed))) throw new RecommendError('seed 要是安全整数')
  if (raw.negativePrompt != null && (typeof raw.negativePrompt !== 'string' || raw.negativePrompt.length>10000)) throw new RecommendError('negativePrompt 要是字符串')
  if (raw.promptLength != null && (typeof raw.promptLength !== 'number' || !Number.isSafeInteger(raw.promptLength) || raw.promptLength < 0 || raw.promptLength > 1000000)) throw new RecommendError('promptLength 要是非负整数')
  const excluded = raw.excludedModelIds == null ? [] : raw.excludedModelIds
  if (!Array.isArray(excluded) || excluded.length > 100 || excluded.some(id => typeof id !== 'string' || !id || id.length > 200)) throw new RecommendError('excludedModelIds 要是模型 ID 数组，最多 100 项')

  /* 给了时长 / 画幅就等于要求能控它（实采：他们自动补进 requested.needs） */
  const needs = new Set<Need>(askedNeeds)
  if (dur !== undefined) needs.add('duration-control')
  if (ratio !== undefined) needs.add('aspect-ratio-control')
  if (resolution !== undefined) needs.add('resolution-control')
  const modeNeeds={text:'text-to-video',first_frame:'image-to-video',first_last_frame:'first-last-frame',extend:'video-extend'} as const
  if(mode && mode in modeNeeds)needs.add(modeNeeds[mode as keyof typeof modeNeeds])
  if(mode==='references'){
    if(imageCount)needs.add('reference-images')
    if(videoCount)needs.add('video-reference')
    if(audioCount)needs.add('audio-reference')
  }

  const exclusions: Record<string, unknown>[] = []
  const scored: Candidate[] = []
  for (const m of models) {
    const head = { modelName: m.label, modelKey: m.id, ...(m.nickname ? { nickname: m.nickname } : {}) }
    if (requestedModel && m.id !== requestedModel) { exclusions.push({ ...head, reason: 'not-requested-model' }); continue }
    if (excluded.includes(m.id)) { exclusions.push({ ...head, reason: 'excluded-by-request' }); continue }
    if ((m.viaSource && !sourceModelSelectable(m)) || m.available === false) { exclusions.push({ ...head, reason: 'declared-unavailable' }); continue }
    const cooldown = m.viaSource ? opt.cooldowns?.get(m.id) : null
    if (cooldown) { exclusions.push({ ...head, reason: 'model-cooldown', retryAt: cooldown.retryAt }); continue }
    if (m.certified && !opt.certified) {
      exclusions.push({ ...head, reason: 'certified-only', note: '仅供认证用户使用' })
      continue
    }
    const caps = capsOf(m)
    const facts = modelVideoCapabilities(m)
    if (!facts) {exclusions.push({...head,reason:'capability-contract-unverified',sourceFields:['generationCapabilities'],status:m.generationCapabilitiesStatus??'missing'});continue}
    const conflicts=capabilityConflicts(facts)
    if(conflicts.length){exclusions.push({...head,reason:'catalog-conflict',requestedValueChecks:conflicts});continue}
    const missing = [...needs].filter((n) => !caps.has(n))
    if (missing.length) {
      exclusions.push({ ...head, reason: 'missing-required-capabilities', missingNeeds: missing, capabilityChecks:missing.map(need=>({need,status:needSupport(facts,need)===false?'unsupported':'unknown',sourceFields:['generationCapabilities.support','generationCapabilities.parameters']})) })
      continue
    }
    const checks: Record<string, unknown>[] = []
    const check = (field: string, requested: unknown, supported: boolean | null, evidence: unknown) => {
      checks.push({ field, requested, status: supported === null ? 'unknown' : supported ? 'supported' : 'unsupported', evidence })
    }
    if (mode) check('mode', mode, facts.modes === null ? null : !facts.blockedModes.includes(mode as typeof VIDEO_MODES[number]) && facts.modes.includes(mode as typeof VIDEO_MODES[number]), facts.modes)
    if (dur !== undefined) {
      const allowed = facts.parameters.durationSeconds
      checks.push({ field: 'durationSeconds', requested: dur, status: allowed===null ? 'unknown' : allowed.includes(dur) ? 'supported' : 'unsupported', sourceFields: ['generationCapabilities.parameters.durationSeconds'], allowedValues: allowed })
    }
    if (ratio !== undefined) {
      const allowed = facts.parameters.aspectRatios
      checks.push({ field: 'aspectRatio', requested: ratio, status: allowed===null ? 'unknown' : allowed.includes(ratio) ? 'supported' : 'unsupported', sourceFields: ['generationCapabilities.parameters.aspectRatios'], allowedValues: allowed })
    }
    if (resolution !== undefined) check('resolution', resolution, facts.parameters.resolutions === null ? null : facts.parameters.resolutions.includes(resolution), facts.parameters.resolutions)
    if (steps !== undefined) check('numInferenceSteps', steps, facts.parameters.numInferenceSteps === null ? null : facts.parameters.numInferenceSteps.includes(steps), facts.parameters.numInferenceSteps)
    if (sound != null) {
      const switchable = facts.parameters.generateAudio
      check('generateAudio', sound, facts.parameters.nativeAudio === true ? sound : switchable === true ? true : switchable === false ? false : null,
      { audioSwitch: switchable, nativeAudio: facts.parameters.nativeAudio, omitParameterForNativeAudio: facts.parameters.nativeAudio === true })
    }
    // 显式 false 也是要保留的设置；不把「开关不支持」误当成「能关掉」。
    for (const field of ['webSearch', 'watermark', 'autoDuration'] as const) if (raw[field] != null) check(field, raw[field], facts.parameters[field], facts.parameters[field])
    if (raw.autoDuration === true && dur !== undefined) check('durationSeconds', dur, false, '智能时长由模型决定，不能同时保证指定秒数')
    if (mode && ['first_frame', 'first_last_frame'].includes(mode) && ratio !== undefined && m.limits?.frameAspectRatio) {
      check('aspectRatio', ratio, ratio === m.limits.frameAspectRatio, { frameAspectRatio: m.limits.frameAspectRatio })
    }
    if (raw.seed != null) check('seed', raw.seed, facts.parameters.seed !== true ? facts.parameters.seed
      : facts.parameters.seedRange ? raw.seed >= facts.parameters.seedRange.min && raw.seed <= facts.parameters.seedRange.max : null, facts.parameters.seedRange)
    if (typeof raw.negativePrompt === 'string') check('negativePrompt', true, facts.parameters.negativePrompt, facts.parameters.negativePrompt)
    if (typeof raw.promptLength === 'number') {
      const min = m.limits?.promptMin ?? m.minPromptLength
      const max = m.limits?.promptMax ?? m.maxPromptLength
      if (min != null || max != null) check('promptLength', raw.promptLength, (min == null || raw.promptLength >= min) && (max == null || raw.promptLength <= max), { min: min ?? null, max: max ?? null })
    }
    if (variant !== undefined || facts.variants.length) {
      const needModes:Partial<Record<Need,typeof VIDEO_MODES[number]>>={'text-to-video':'text','image-to-video':'first_frame','first-last-frame':'first_last_frame','reference-images':'references','video-reference':'references','audio-reference':'references','video-edit':'references','video-extend':'extend'}
      const choices = facts.variants.filter(v => (!variant || v.id === variant) && (!mode || v.modes?.includes(mode as typeof VIDEO_MODES[number])) && (!resolution || v.resolutions.includes(resolution)) && (steps===undefined || v.denoiseSteps===null)
        && [...needs].every(need=>!needModes[need]||v.modes?.includes(needModes[need]!))
        && (!needs.has('image-reference')||v.modes?.some(mode=>mode==='first_frame'||mode==='references')))
      check('loraVariant', variant ?? null, choices.length>0 ? true : facts.variants.some(v=>(!variant||v.id===variant)&&(!resolution||v.resolutions.includes(resolution))&&v.modes===null)?null:false, facts.variants)
      if (steps !== undefined && choices.length) check('numInferenceSteps', steps, choices.some(v => v.denoiseSteps === null), '预置版本固定采样参数，不接受自定义步数')
    }
    for (const [field, count, type] of [['referenceImageCount', imageCount, 'images'], ['referenceVideoCount', videoCount, 'videos'], ['referenceAudioCount', audioCount, 'audios']] as const) {
      if (count === undefined || count === 0) continue
      if (mode === 'references') {
        const support = type === 'images' ? facts.support.imageReference : type === 'videos' ? facts.support.videoReference : facts.support.audioReference
        const cap = facts.referenceLimits[type]
        const actualLimit = m.limits?.[type]
        check(field, count, support !== true ? support : (cap.limitStatus === 'known' && count > cap.max!) || (typeof actualLimit === 'number' && count > actualLimit) ? false : cap.limitStatus==='unknown'?null:true, { ...cap, inputLimit: actualLimit ?? null })
      } else {
        const max = type === 'images' && mode === 'first_frame' ? 1 : type === 'images' && mode === 'first_last_frame' ? 2 : 0
        check(field, count, count <= max, { mode, max })
      }
    }
    if (mode === 'first_frame' && imageCount !== 1) check('referenceImageCount', imageCount??null, imageCount===undefined?null:false, { required: 1 })
    if (mode === 'first_last_frame' && imageCount !== 2) check('referenceImageCount', imageCount??null, imageCount===undefined?null:false, { required: 2 })
    if (mode === 'references' && audioCount && !(imageCount || videoCount)) check('audioOnly', true, m.limits?.audioOnly ?? null, { audioOnly: m.limits?.audioOnly ?? null })
    if(mode==='references' && !imageCount && !videoCount && !audioCount) check('references',null,[imageCount,videoCount,audioCount].every(v=>v===0)?false:null,'参考模式需要已核实的素材')
    if (checks.some((c) => c.status !== 'supported')) {
      exclusions.push({ ...head, reason: checks.some(c => c.status === 'unsupported') ? 'requested-value-unsupported' : 'requested-value-unknown', requestedValueChecks: checks.filter((c) => c.status !== 'supported') })
      continue
    }
    const reasons = [...needs].map((n) => `实时参数里有「${CAP_CN[n]}」（${n}），满足必需项`)
    let score = needs.size * NEED_POINTS
    for (const q of qualities) {
      const from = Object.entries(QUALITY_POINTS[q]).filter(([c]) => caps.has(c as Cap)) as [Cap, number][]
      const pts = from.reduce((a, [, p]) => a + p, 0)
      score += pts
      if (pts) reasons.push(`${QUALITY_CN[q]}（${q}）从${from.map(([c]) => '「' + CAP_CN[c] + '」').join('')}得 ${pts} 分 —— 只说明控件面撑得住，不是出片质量分`)
    }
    for (const c of checks) reasons.push(`${String(c.field)}=${String(c.requested)} 符合该模型当前声明`)
    scored.push({
      ...head, toolKey: m.id, controlFitScore: score,
      capabilities: [...caps.keys()].sort(),
      evidence: [...caps].map(([capability, sourceFields]) => ({ level: 'live-gateway-catalog', capability, sourceFields })),
      requestedValueChecks: checks,
      generationCapabilities: facts, limits: m.limits ?? null,
      selection:modelCatalogSelection(m), pricing:{billingType:m.billingType??null,pointRate:m.pointRate??null,fixedPoints:m.fixedPoints??null,pointsFor5s:m.pointsFor5s??null,pointRates:m.pointRates??null,fixedPointRates:m.fixedPointRates??null},
      reasons,
      risks: ['没有附出片质量的横向对比：分数高只说明参数上撑得住'],
      samplePlan: '真要出片前先得到用户明确同意；同一份镜头设定、同样的参考和参数，候选各出一条样片'
        + (qualities.length ? `，比${qualities.map((q) => '「' + QUALITY_CN[q] + '」').join('')}` : '')
        + '，别只凭参数定模型',
    })
  }
  if(requestedModel && !models.some(m=>m.id===requestedModel)) exclusions.push({modelKey:requestedModel,reason:'requested-model-not-found'})
  /* 分数相同的保持目录顺序（他们写「evidence-neutral name order」，实际像是他们目录的顺序；我们也照目录，不另排） */
  const ranked = scored.map((c, i) => ({ c, i })).sort((a, b) => b.c.controlFitScore - a.c.controlFitScore || a.i - b.i)
    .map(({ c }, i) => ({ ...c, rank: i + 1 }))
  const top = ranked[0]?.controlFitScore
  const tie = ranked.filter((c) => c.controlFitScore === top).length
  const pick = ranked.slice(0, limit).map((c) => ({ modelName: c.modelName, modelKey: c.modelKey, basis: 'best-live-control-fit' }))
  const decision = !ranked.length
    ? { status: 'no-eligible-model', sampleRequired: true, qualityWinnerConfirmed: false,
        reason: '后台开着的模型里，没有一个在实时参数上同时具备全部必需能力' + (needs.has('camera-control') ? '（运镜控制这一栏我们的网关目录里目前没有任何模型报）' : '') }
    : {
        status: 'sample-required',
        ...(tie === 1 ? { recommendedModel: pick[0] } : {}),
        recommendedModels: pick, topTieCount: tie, sampleRequired: true, qualityWinnerConfirmed: false,
        reason: tie === 1
          ? '它是参数上最贴这一镜要求的那个；出一条代表性样片看过再定'
          : `${tie} 个候选在必需能力和质量维度上同分，先后不代表质量高低；同条件各出样片再挑`,
      }
  const warnings = [
    ...(!askedNeeds.length && !qualities.length && dur === undefined && ratio === undefined ? ['没给必需能力也没给质量维度：全部同分，先后只是目录顺序'] : []),
    '模型清单和参数会变（后台开关、网关上新）；正式生成前重跑一次',
    '本结果只检查能力与参数，不证明渠道当前健康；没有创建任务，也没有授权样片或自动切换模型',
    ...(askedNeeds.includes('image-reference') ? ['image-reference 是兼容旧版的宽泛能力；首帧请用 image-to-video，内容参考请用 reference-images，并传 mode'] : []),
    ...(tie > limit ? [`${tie} 个候选同分，recommendedModels 只列了前 ${limit} 个（candidateLimit=${limit}）`] : []),
  ]
  return {
    contract: 'popxtv-video-model-recommendation-v1',
    playbookVersion: '2026-10-14',
    task,
    requested: { needs: [...needs], qualityPriorities: qualities, ...(dur !== undefined ? { durationSeconds: dur } : {}), ...(ratio !== undefined ? { aspectRatio: ratio } : {}),
      ...Object.fromEntries(Object.entries({ mode, resolution, generateAudio: sound, numInferenceSteps: steps, loraVariant: variant, referenceImageCount: imageCount, referenceVideoCount: videoCount, referenceAudioCount: audioCount, model: requestedModel,
        seed: raw.seed, negativePrompt: raw.negativePrompt, webSearch: raw.webSearch, watermark: raw.watermark, autoDuration: raw.autoDuration, promptLength: raw.promptLength }).filter(([, v]) => v != null)), excludedModelIds: excluded },
    policy: {
      objective: '在后台开着、这个人用得了的模型里，找实时参数上最贴这一镜要求的',
      rankingBasis: ['后台开着的模型清单', '网关目录里的实时参数', '这次给的必需能力和质量维度'],
      excludedRankingFactors: ['price', 'latency', 'estimatedTime', 'generation-count'],
      evidenceBoundary: '参数里有某个控件，只说明技术上做得到，不说明出片比别的好；选定前必须出代表性样片',
    },
    evidenceSummary: {
      availabilityEvidence: 'admin-enabled-catalog', controlEvidence: 'live-gateway-catalog',
      supportModelCount: models.length, schemaBackedCount: models.length,
      eligibleCount: ranked.length, comparativeQualityBenchmark: 'not-provided',
    },
    decision,
    candidates: ranked.slice(0, limit),
    exclusions,
    warnings,
  }
}

/** MCP / CLI 共用的入参说明（字段名照 LibTV，说明文字是我们的） */
export const RECOMMEND_ARG_DOCS = {
  task: '这一镜要拍什么、要解决什么生成问题',
  needs: '必须具备的输入或控制，缺一项的模型直接排除',
  qualityPriorities: '最看重的质量维度，只算参数贴不贴，不代表出片质量',
  durationSeconds: '目标秒数；给了 = 要求能控时长，档位里没有的排除',
  aspectRatio: '目标画幅如 16:9；给了 = 要求能控画幅',
  candidateLimit: '回几个候选',
}

/** HTTP/MCP/画布用同一份字段；画布 strict 版本把可选字段改为 nullable。 */
export const RECOMMEND_PROPERTIES = {
  task: { type: 'string', description: RECOMMEND_ARG_DOCS.task, minLength: 1 },
  needs: { type: 'array', items: { type: 'string', enum: RECOMMEND_NEEDS }, description: '必需能力；image-to-video=首帧，reference-images=内容参考；video-reference、video-edit、video-extend 分开' },
  qualityPriorities: { type: 'array', items: { type: 'string', enum: RECOMMEND_QUALITIES }, description: RECOMMEND_ARG_DOCS.qualityPriorities },
  durationSeconds: { type: 'number', description: RECOMMEND_ARG_DOCS.durationSeconds, exclusiveMinimum: 0, maximum: 600 },
  aspectRatio: { type: 'string', description: RECOMMEND_ARG_DOCS.aspectRatio },
  resolution: { type: 'string', description: '必须保留的分辨率；按目录精确匹配，不自动退档' },
  mode: { type: 'string', enum: VIDEO_MODES, description: '网关模式；有参考素材时必填，不能把首帧与内容参考混用' },
  referenceImageCount: { type: 'integer', minimum: 0, description: '实际输入图片数，包含首尾帧；没有填 0，未知填 null' },
  referenceVideoCount: { type: 'integer', minimum: 0, description: '实际参考视频数；没有填 0，未知填 null' },
  referenceAudioCount: { type: 'integer', minimum: 0, description: '实际参考音频数；没有填 0，未知填 null' },
  generateAudio: { type: 'boolean', description: '必须满足的有声/无声要求；原生带声与可开关分开判断' },
  numInferenceSteps: { type: 'integer', minimum: 1, description: '用户明确要求保留的采样步数；不能继承旧模型的专属参数' },
  loraVariant: { type: 'string', description: '明确指定的版本 ID，同时检查该版本的模式及分辨率' },
  seed: { type: 'integer', description: '必须保留的随机种子；检查支持声明和取值范围' },
  negativePrompt: { type: 'string', description: '必须保留的负面提示词；只用于检查是否支持，不用于生成' },
  webSearch: { type: 'boolean', description: '必须保留的搜索开关；true/false 都要求支持此参数，不要求时省略或 null' },
  watermark: { type: 'boolean', description: '必须保留的水印开关；true/false 都要求支持此参数，不要求时省略或 null' },
  autoDuration: { type: 'boolean', description: '必须保留的智能时长开关；true 时不能同时要求固定秒数，不要求时省略或 null' },
  promptLength: { type: 'integer', minimum: 0, description: '提示词码点数；只传长度即可检查已公布的上下限' },
  model: { type: 'string', description: '用户指定的精确模型 ID；填了只检查它，不返回其它模型替代' },
  excludedModelIds: { type: 'array', items: { type: 'string' }, maxItems: 100, description: '本次用户明确排除的模型 ID；不能再次推荐' },
  candidateLimit: { type: 'integer', minimum: 1, maximum: 5, description: RECOMMEND_ARG_DOCS.candidateLimit },
}

export const RECOMMEND_AGENT_SCHEMA = {
  type: ['object', 'null'], additionalProperties: false,
  properties: Object.fromEntries(Object.entries(RECOMMEND_PROPERTIES).map(([key, value]) => [key, key === 'task' ? value : {
    ...value, type: [value.type, 'null'], ...('enum' in value ? { enum: [...value.enum, null] } : {}),
  }])),
  required: Object.keys(RECOMMEND_PROPERTIES),
}

/** CLI flags share the exact public request fields; false and zero are not dropped. */
export function recommendCliRequirements(task:string, flags:Record<string,unknown>):RecommendInput {
 const result:Record<string,unknown>={task}
 const mapping={needs:'needs',priorities:'qualityPriorities',mode:'mode',images:'referenceImageCount',videos:'referenceVideoCount',audios:'referenceAudioCount',duration:'durationSeconds',ratio:'aspectRatio',resolution:'resolution',audio:'generateAudio',steps:'numInferenceSteps',variant:'loraVariant',seed:'seed','negative-prompt':'negativePrompt','web-search':'webSearch',watermark:'watermark','auto-duration':'autoDuration','prompt-length':'promptLength',model:'model','exclude-models':'excludedModelIds',limit:'candidateLimit'} as const
 for(const [flag,field] of Object.entries(mapping)){
   const value=flags[flag];if(value==null)continue
   if(typeof value!=='string')throw new RecommendError('--'+flag+' 需要显式参数值')
   if(['needs','qualityPriorities','excludedModelIds'].includes(field))result[field]=value.split(',').map(v=>v.trim()).filter(Boolean)
   else if(['generateAudio','webSearch','watermark','autoDuration'].includes(field)){
     if(value!=='true'&&value!=='false')throw new RecommendError('--'+flag+' 必须是 true/false');result[field]=value==='true'
   }else if(['referenceImageCount','referenceVideoCount','referenceAudioCount','durationSeconds','numInferenceSteps','seed','promptLength','candidateLimit'].includes(field))result[field]=value.trim()?Number(value):NaN
   else result[field]=value
 }
 return result
}
