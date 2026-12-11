// smart-cut-overlay.js 的类型：服务端（校验、导出）也 import 这个模块，tsconfig 不开 allowJs，所以手写一份。
export type OverlayLayout = { xPct: number; yPct: number; maxWidthPct: number; scalePct: number }
export type OverlayText = {
  fontFamily: string; fontSizePx: number; fontWeight: number; fontStyle: 'normal' | 'italic'; color: string; opacityPct: number
  textAlign: 'left' | 'center' | 'right'; letterSpacingPx: number; lineHeight: number
  stroke: { color: string; widthPx: number; opacityPct: number }
  shadow: { color: string; offsetXPx: number; offsetYPx: number; blurPx: number; opacityPct: number }
}
export type OverlayBackground = { enabled: boolean; color: string; opacityPct: number; paddingXPx: number; paddingYPx: number; radiusPx: number; blurPx: number }
export type OverlayStyle = { layout: OverlayLayout; text: OverlayText; background: OverlayBackground }
export type OverlayHighlight = { enabled: boolean; textColor: string; textOpacityPct: number; backgroundColor: string; backgroundOpacityPct: number }
export type OverlayAnimation = { type: string; durationMs: number; delayMs: number; iterations: number; amplitudePx: number }
export type OverlayCue = {
  id: string; role: 'caption' | 'text'; track: number; start: number; duration: number; text: string; presetId?: string
  style: OverlayStyle; highlight?: OverlayHighlight; animation?: OverlayAnimation; hidden?: boolean; trackHidden?: boolean
}
export type ParsedOverlay = { width: number; height: number; duration: number; subtitlesHidden: boolean; cues: OverlayCue[] }
export type OverlayPreset = { id: string; categoryId: string; names: { mainland: string; en: string; ko: string }; style: { text?: Partial<OverlayText>; background?: Partial<OverlayBackground> }; highlight?: Partial<OverlayHighlight>; animation?: Partial<OverlayAnimation> }

export const OVERLAY_NS: string
export const FORMAT: string
export const LIMITS: { inlineBytes: number; hardBytes: number; captionTracks: number; textTracks: number; captionDuration: number; textDuration: number; cues: number; textLength: number }
export const RANGES: Record<string, { min: number; max: number; step: number }>
export const ANIMATIONS: readonly (readonly [string, string])[]
export const FONT_WEIGHTS: readonly (readonly [number, string])[]
export const DEFAULT_TEXT: { caption: string; text: string }
export const PRESET_TABS: { caption: readonly (readonly [string, string])[]; text: readonly (readonly [string, string])[] }
export const SUBTITLE_PRESETS: readonly OverlayPreset[]
export const TEXT_PRESETS: readonly OverlayPreset[]
export function timeText(v: number): string
export function escapeHtml(v: unknown): string
export function sha256(text: string): string
export function cueId(text: string, start: number, duration: number, ns?: string): string
export function parseColor(value: unknown): { hex: string; opacityPct: number } | null
export function cssColor(hex: string, opacityPct?: number): string
export function compositionSize(aspectRatio?: string): { width: number; height: number }
export function defaultFontSize(height: number): number
export function defaultStyle(height?: number): OverlayStyle
export function defaultHighlight(): OverlayHighlight
export function defaultAnimation(): OverlayAnimation
export function snapStart(t: number): number
export function normalizeCue(raw: unknown, height?: number): OverlayCue
export function newCue(role: 'caption' | 'text', time: number, height?: number, track?: number): OverlayCue
export function scaleCue(cue: OverlayCue, k: number): OverlayCue
export function scaleFactor(from: { width: number; height: number }, to: { width: number; height: number }): number
export function splitWords(text: string): string[]
export function wordTimes(tokens: string[], start: number, duration: number): { token: string; start: number; duration: number }[]
export function cueVars(cue: OverlayCue, font?: (family: string) => string): Record<string, string | number>
export function backgroundOn(cue: OverlayCue): boolean
export function cueHtml(cue: OverlayCue, font?: (family: string) => string): string
export function overlayCss(width: number, height: number): string
export function buildOverlay(cues: OverlayCue[], opts: { width: number; height: number; duration: number; subtitlesHidden?: boolean; extraHead?: string }): string
export function parseOverlay(html: unknown): ParsedOverlay
export function overlayProblem(html: unknown, total?: number): string
export function legacyCues(subtitles: unknown, height?: number): OverlayCue[]
export function visibleAt(cue: OverlayCue, t: number, subtitlesHidden?: boolean): boolean
export function motionWindows(cue: OverlayCue): [number, number][]
export function presetsFor(role: 'caption' | 'text'): readonly OverlayPreset[]
export function applyPreset(cue: OverlayCue, preset: OverlayPreset, height?: number): OverlayCue
export function applyStyleToAll(cues: OverlayCue[], from: OverlayCue): OverlayCue[]
export function mountOverlay(host: unknown, opts: { width: number; height: number; font?: (family: string) => string }): unknown
