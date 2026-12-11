/**
 * 随包发的字面。为什么要自己发，`assets/fonts/README.md` 写了一整节，一句话是：
 * **栈里写了 `Inter` 却不发这个字面，在 Windows 上等于这一项没写** ——
 * 整段栈落空、掉到 `Microsoft YaHei`，连拉丁字母和数字都由它来画，比正常无衬线粗一档。
 *
 * 单独一个模块的理由和 `web/skill.ts` 一样：启动时读一次进内存，
 * 请求路径上不再碰磁盘。48 KB 一份，不值得为它上流式和 Range。
 *
 * **键是完整的 URL 路径，值是文件名** —— 请求方给的字符串只用来查这张表，
 * 一个字符都不参与拼路径。`../../.env` 那类事情在这条路上结构上不可能发生
 * （`safeRef` 那段注释记着我们为什么在意这件事）：不在表里的路径**根本不进这个模块**，
 * 它掉出字体路由、往下落到认证闸门，没登录拿 401、登录了拿 404（两种都实测过）。
 * 路径沿用对照那套的 `/assets/fonts/…`，两边的 `@font-face` 因此一字不差。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** URL 路径 → assets/fonts/ 下的文件名。加字面就往这儿加一条 */
export const FONTS: Record<string, string> = {
  '/assets/fonts/Inter-latin-variable.woff2': 'Inter-latin-variable.woff2',
  '/assets/fonts/smart-cut/SourceHanSansCN-Regular.woff2': 'smart-cut/SourceHanSansCN-Regular.woff2',
  '/assets/fonts/smart-cut/NotoSansSC.woff2': 'smart-cut/NotoSansSC.woff2',
  '/assets/fonts/smart-cut/NotoSerifSC.woff2': 'smart-cut/NotoSerifSC.woff2',
  '/assets/fonts/smart-cut/Roboto.woff2': 'smart-cut/Roboto.woff2',
  '/assets/fonts/smart-cut/Inter.woff2': 'smart-cut/Inter.woff2',
}

const DIR = resolve(import.meta.dirname, '..', '..', 'assets', 'fonts')

/**
 * 启动时读进来。
 *
 * 读不到**不拦启动**：少一副字面是「字看着粗一点」，而拦下启动是「整个工作台打不开」——
 * 后者严重得多，不该由一个装饰性资源来决定。所以这儿只在日志里喊一声，路由那边发 404。
 * 喊的时候把绝对路径打全，免得下一个人对着 404 猜是不是路由写错了。
 */
const CACHE = new Map<string, Buffer>()
for (const [path, name] of Object.entries(FONTS)) {
  try {
    CACHE.set(path, readFileSync(resolve(DIR, name)))
  } catch (err) {
    console.warn(`[fonts] 读不到 ${resolve(DIR, name)}：${(err as Error).message}`
      + ` —— ${path} 会发 404，页面回退到系统字面（Windows 上会显得粗一档）`)
  }
}

export const fontBytes = (path: string): Buffer | undefined => CACHE.get(path)
