export function directorExportSize(ratio: number): { width: number; height: number }
export function directorTransitionOverlay(
  transitions: unknown,
  time: number,
  duration: number,
): { type: string; color: string; opacity: number; progress: number } | null
export function muxDirectorMp4(
  samples: Array<{ data: Uint8Array; key: boolean }>,
  description: ArrayBuffer | Uint8Array,
  width: number,
  height: number,
  fps?: number,
): Blob
export function createDirectorVideoEncoder(
  width: number,
  height: number,
): Promise<{
  frame(canvas: unknown, shouldAbort?: () => boolean): Promise<boolean>
  finish(): Promise<Blob>
  close(): void
} | null>
