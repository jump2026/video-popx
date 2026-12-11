import { SMART_CUT_CONFIG } from './smart-cut-config.ts'
import { TIMELINE_EXAMPLE, normalizeTimelineShape } from '../web/smart-cut-shape.js'
import { compositionSize } from '../web/smart-cut-overlay.js'

export type SmartCutMaterial = { nodeId: string; kind: string; slotKey: string }
export type SmartCutSettings = { modeKey: string; prompt: string; aspectRatio: string; resolution: string; duration: number }

/** Validate before starting any paid work. Sources must be resolved in the film scope by callers. */
export function validateSmartCut(settings: SmartCutSettings, materials: SmartCutMaterial[]) {
  const mode = SMART_CUT_CONFIG.modes.find(m => m.modeKey === settings.modeKey)
  if (!mode) throw new Error('请选择有效的智能剪辑模式')
  if (typeof settings.prompt !== 'string' || !settings.prompt.trim()) throw new Error('先写一句剪辑要求')
  if (settings.prompt.length > 12000) throw new Error('剪辑要求不能超过 12000 字')
  if (!(SMART_CUT_CONFIG.params.aspectRatios as readonly string[]).includes(settings.aspectRatio)) throw new Error('画面比例无效')
  if (!(SMART_CUT_CONFIG.params.resolutions as readonly string[]).includes(settings.resolution)) throw new Error('分辨率无效')
  if (!Number.isInteger(settings.duration) || settings.duration < 0 || settings.duration > 300) throw new Error('时长应为 0 至 300 秒的整数')
  if (!Array.isArray(materials) || materials.length > 40) throw new Error('参考素材数量无效')
  const ids = new Set<string>()
  for (const material of materials) {
    const slot = mode.materialSlots.find(s => s.slotKey === material.slotKey)
    if (!slot || !(slot.nodeTypes as readonly string[]).includes(material.kind)) throw new Error('参考素材类型与当前模式不匹配')
    if (!material.nodeId || ids.has(material.nodeId)) throw new Error('参考素材为空或重复')
    ids.add(material.nodeId)
  }
  for (const slot of mode.materialSlots) {
    const count = materials.filter(m => m.slotKey === slot.slotKey).length
    if (count < slot.min || count > slot.max) throw new Error(mode.name + '的' + ({video:'视频',audio:'音频参考',text:'文字稿',productImage:'产品图',refVideo:'参考视频',generatedVideo:'视频'} as Record<string,string>)[slot.slotKey] + '需要 ' + slot.min + ' 至 ' + slot.max + ' 个')
  }
  return mode
}

/** 给 Agent / CLI / skill.md 的样例，和剪辑台存盘是同一个形状 */
export const SMART_TIMELINE_FORMAT = TIMELINE_EXAMPLE
/**
 * 写入时间线前的结构校验 + 旧形状换新形状（playbackRate/muted/transitions/subtitles 照收，存成新形状）。
 * 空 clips 是有意清空。aspectRatio 用来把旧字幕换算进叠加层的画布。
 */
export function normalizeSmartTimeline(value: unknown, aspectRatio = '16:9') {
  return normalizeTimelineShape(value, { composition: compositionSize(aspectRatio), fonts: SMART_CUT_CONFIG.subtitleFonts })
}
