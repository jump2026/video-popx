// smart-cut-shape.js 的类型（tsconfig 不开 allowJs，服务端 import 它时靠这一份）。
export type Transform = [[number, number, number], [number, number, number]]
export type TransitionType = 'fade' | 'fadeblack' | 'fadewhite'
export type TimelineClip = {
  id: string; sourceNodeId: string; type: 'video' | 'audio'; zIndex: number
  startTime: number; duration: number; sourceOffset: number; sourceDuration?: number
  speed: number; transform: Transform; decibel: number
  width?: number; height?: number
  embedAudioMuted?: boolean; linkedVideoClipId?: string; stemForClipId?: string
  transitionIn?: { type: TransitionType; duration: number }
  mask?: ClipMask
}
export type ClipMask = { shape: 'circle'; borderWidth?: number; borderColor?: string }
export type GradePreset = 'cool' | 'warm' | 'bw' | 'vintage' | 'vivid' | 'film'
export type EdgeFade = { duration: number; color: 'black' | 'white' }
export type TimelineData = {
  videoTrackCount: number; clips: TimelineClip[]; overlayHtmlInline: string
  totalDuration: number; currentTime: number; scale: number; scrollX: number
  videoAudioMuted: boolean; videoAudioMutedPerTrack: boolean[]; videoTrackHiddenPerTrack: boolean[]; videoAudioVolume: number
  audioTrackMuted: boolean; audioTrackMutedPerTrack: boolean[]; audioTrackHiddenPerTrack: boolean[]; audioTrackVolume: number
  sourceNodeIds?: string[]; clipsAuthoritative?: boolean
  colorGrade?: { preset: GradePreset; strength: number }; fadeIn?: EdgeFade; fadeOut?: EdgeFade
}
export type TransitionWindow = { left: TimelineClip; right: TimelineClip; type: TransitionType; duration: number; cut: number; start: number; end: number }

export const TRANSITION_TYPES: readonly TransitionType[]
export const TRANSITION_RANGE: { min: number; max: number; step: number; default: number }
export const CLIP_SCALE: { min: number; max: number }
export const SPEED_RANGE: { min: number; max: number }
export const GAIN_RANGE: { min: number; max: number }
export const MAX_TRACKS: number
export const MASK_SHAPES: readonly ClipMask['shape'][]
export const MASK_BORDER: { min: number; max: number }
export const GRADE_PRESETS: readonly GradePreset[]
export const GRADE_LABELS: Readonly<Record<GradePreset, string>>
export const EDGE_FADE_RANGE: { min: number; max: number }
export const IDENTITY: Readonly<Transform>
export const TIMELINE_EXAMPLE: Readonly<Record<string, unknown>>
export function clipSpeed(clip: { speed?: number; playbackRate?: number }): number
export function containBox(srcW: number | undefined, srcH: number | undefined, W: number, H: number): { dx: number; dy: number; dw: number; dh: number }
export function clipBox(clip: { width?: number; height?: number; transform?: Transform }, W: number, H: number): { left: number; top: number; width: number; height: number }
export function scaleAbout(clip: { width?: number; height?: number; transform?: Transform }, W: number, H: number, s: number, anchor?: { x: number; y: number }): Transform
export function transitionSpan(duration: number, left: { duration: number }, right: { duration: number }): number
export function leftNeighbour<T extends TimelineClip>(clips: T[], clip: T): T | undefined
export function rightNeighbour<T extends TimelineClip>(clips: T[], clip: T): T | undefined
export function transitionWindow(clips: TimelineClip[], clip: TimelineClip): TransitionWindow | null
export function dropBrokenTransitions<T extends TimelineClip>(clips: T[]): T[]
export function normalizeTimelineShape(value: unknown, opts?: { composition?: { width: number; height: number }; fonts?: readonly string[]; kindOf?: (sourceNodeId: string) => 'video' | 'audio' | undefined }): TimelineData
