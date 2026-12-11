import type { LlmTool } from '../gateway/llm.ts'

/**
 * Keep every capability visible; expand details only for what this session has asked for.
 *
 * `task` 是**整条会话的用户原话拼起来的**，不是当前这一句（调用点在 `agent.ts` 的
 * `toolSelectionText`，那儿写了为什么）。所以下面这些正则算的是**并集** ——
 * 前一句挑中的工具，后一句不会把它挑没。它只用来撞正则，一个字都不进提示词。
 */
/**
 * 一套固定的小工具表（剧本创作那 13 件）：全量给、不挂 loader、目录说明是空串。
 * 形状跟 createToolAccess 一样，runAgent 那一个循环不用分叉。
 */
export function createToolAccess(tools: LlmTool[], allowed: (tool: LlmTool) => boolean) {
  const offered = tools.filter(allowed)
  return {
    offered: (): LlmTool[] => offered,
    /**
     * 系统提示末尾那一句。逐字不变（前缀缓存）。老会话历史里有过 load_tools 调用，
     * 模型会照着学，所以明说一句；真调了 agent.ts 回「无需加载」。
     */
    catalog: '本轮 tools 已包含全部可用工具的完整定义，直接调用即可，不需要也没有办法再加载工具。',
  }
}

/** 一套固定的小工具表（剧本创作 / 导演分镜）：全量给，系统提示里不加那一句。 */
export function fixedToolAccess(tools: LlmTool[]): ReturnType<typeof createToolAccess> {
  return { offered: () => tools, catalog: '' }
}
