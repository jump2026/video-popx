import { agentFiles } from '../db/index.ts'

/*
 * Agent 工作区（`agent_files`）的**共用那一小块**。
 *
 * 为什么单开一个模块：这个工作区 2026-08-26 之前只有画布 Agent 够得着
 * （`list_files` / `read_file` / `write_file` 三件工具），而**分镜进度的游标就写在
 * 分镜表 md 的文件头**。
 * 于是「做到第几镜了」这件事，用户自带的 AI 和本机 CLI **一个字都读不到** ——
 * 三个入口里有两个看不见另一个的进度，续跑就只能靠猜。
 *
 * 补的是**只读**那一半，写口子仍然只有画布 Agent 有。这是用户拍的板
 * （「只有 Agent 能写」）：Agent 写、界面只读，
 * 而三处都能写会立刻长出「谁的版本算数」这个我们没有答案的问题。
 */

/**
 * 工作区路径归一。反斜杠换正斜杠、去掉开头的 `./` 和 `/`、并掉重复斜杠、去掉结尾斜杠。
 *
 * `..` 一律拒绝。这儿的路径不落盘（存在 `agent_files` 表里），穿不出去，
 * 但**允许 `..` 会让同一份文件有无数个写法**，而 `path` 是主键的一半 ——
 * `a/../b.md` 和 `b.md` 会变成两行，读的人看到的是两份互相矛盾的分镜表。
 */
export function normFilePath(raw: string): string {
  const p = raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/').replace(/\/+$/, '')
  if (!p) throw new Error(`路径不能是空的（给的是 ${JSON.stringify(raw)}）`)
  if (p.split('/').includes('..')) throw new Error(`路径里不能有 ..（给的是 ${raw}）`)
  return p
}

/**
 * 读一份，读不到就抛一句**带现有清单**的话。
 *
 * 三个入口共用同一句错误文案：路径打错时最有用的信息是「那有哪些」，
 * 而不是「没找到」。画布 Agent 那件工具原本就是这么写的，抽出来是为了另外两处一样。
 */
export function readFilmFile(filmId: string, raw: string): { path: string; content: string } {
  const path = normFilePath(raw)
  const f = agentFiles.read(filmId, path)
  if (!f) {
    const has = agentFiles.list(filmId).map((x) => x.path)
    throw new Error(`工作区里没有 ${path}。` + (has.length ? `现有的是：${has.join('、')}` : '工作区还是空的。'))
  }
  return { path: f.path, content: f.content }
}

/**
 * 文件头前几行，压成一行。
 *
 * **刻意不解析游标格式。** 画布 Agent 那边每轮把分镜表的头三行原样摆进系统提示，
 * 理由写在 `agent.ts` 的 `workspace` 那段：解析就等于替 md 定了 schema，
 * 格式一变就悄悄读不到，而「读不到」和「没进度」长得一模一样。
 * 另外两个入口按同一个口径来（CLAUDE.md 三处对齐第 3 条：口径也要同步），
 * 于是 `# 游标: 3/5（…）` 这一行是**跟着头三行一起白送出来的**，不是被认出来的。
 */
export function headLines(content: string, n = 3): string {
  return content.split('\n').slice(0, n).map((l) => l.trim()).filter(Boolean).join(' | ')
}
