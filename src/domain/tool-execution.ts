import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'

/** Only throw before any operation side effect, never based on an error message. */
export class ToolPreflightError extends Error {}

export const toolExecution = new AsyncLocalStorage<{ sessionId: string; id: string }>()

/** Identity belongs to the persisted tool call, not to model-authored arguments. */
export function toolRequestId(): string {
  const scope = toolExecution.getStore()
  if (!scope) throw new ToolPreflightError('缺少工具执行身份，未执行音频编辑')
  const hex = createHash('sha256').update(JSON.stringify(['tool-request-v1', scope.sessionId, scope.id])).digest('hex')
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-8${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`
}
