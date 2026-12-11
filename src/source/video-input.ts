import type { VideoMode, VideoModel } from '../gateway/types.ts'

export interface SourceVideoInput {
  mode?: VideoMode
  firstFrame?: string | null
  lastFrame?: string | null
  referenceImages?: readonly string[]
  referenceVideos?: readonly string[]
  referenceAudios?: readonly string[]
  sourceJobId?: string | null
}

/** 素材角色按源站实时声明校验，不按供应商名猜测，也不自动更换模式。 */
export function sourceVideoInputMode(model: VideoModel, input: SourceVideoInput): VideoMode {
  const images = input.referenceImages?.length ?? 0
  const videos = input.referenceVideos?.length ?? 0
  const audios = input.referenceAudios?.length ?? 0
  const frames = Number(Boolean(input.firstFrame)) + Number(Boolean(input.lastFrame))
  const mode = input.mode ?? (input.firstFrame && input.lastFrame ? 'first_last_frame'
    : input.firstFrame ? 'first_frame' : images || videos || audios ? 'references' : 'text')
  const fail = (reason: string): never => { throw new Error('本地下单前校验：' + (model.label || model.id) + ' ' + reason + '；本次未提交生成。') }
  if (input.lastFrame && !input.firstFrame) fail('尾帧需要同时提供首帧')
  if (frames && (images || videos || audios)) fail('首尾帧不能与多模态参考混用，请明确选择素材角色')
  if (!model.modes.includes(mode)) fail('源站目录未声明支持所选模式（' + mode + '），请明确调整模式或模型，不会自动改成其它模式')
  if (mode === 'text' && (frames || images || videos || audios)) fail('文生视频不能同时携带参考素材')
  if (mode === 'first_frame' && (!input.firstFrame || input.lastFrame || images || videos || audios)) fail('首帧模式只接受一张首帧')
  if (mode === 'first_last_frame' && (!input.firstFrame || !input.lastFrame || images || videos || audios)) fail('首尾帧模式需要各一张首帧和尾帧')
  if (mode === 'references' && (frames || !(images || videos || audios))) fail('参考模式需要素材，且不能混入首尾帧字段')
  if ((mode === 'extend' || mode === 'edit') && !input.sourceJobId) fail('续拍或编辑需要原源站视频任务号')
  if (input.sourceJobId && mode !== 'extend' && mode !== 'edit') fail('原任务号只能用于明确的续拍或编辑模式')
  for (const [kind, count, max] of [
    ['图片', images, model.maxReferenceImages], ['视频', videos, model.maxReferenceVideos], ['音频', audios, model.maxReferenceAudios],
  ] as const) {
    if (count && max === 0) fail('源站目录明确禁止参考' + kind + '（上限为 0）')
    if (typeof max === 'number' && Number.isFinite(max) && max > 0 && count > max) fail('参考' + kind + '超出目录上限 ' + max + '，当前为 ' + count)
  }
  if (audios && !images && !videos && model.limits?.audioOnly === false) fail('不支持仅音频参考，请明确添加视觉素材')
  return mode
}
