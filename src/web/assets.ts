/**
 * 把页面里那两大块内联的 CSS / JS 抠出去，变成**带内容指纹的外部文件**。
 *
 * 为什么要有这一层（2026-08-30 用户报的「第二次第三次重新刷新页面打开的时候反应延迟还是大」）：
 *
 * 画布页整份 806 KB，拆开是 **内联 JS 601 KB + 内联 CSS 194 KB + 真正的 HTML 只有 11 KB**。
 * 前一轮给静态页加了压缩和 ETag，第二次进来确实是个 304、零字节正文 ——
 * 可**省下来的只有「下载」那一段**。浏览器照样要把 806 KB 从缓存里读出来重新解析，
 * 照样要把那 601 KB 脚本**从头编译执行一遍**：内联脚本吃不到 V8 的代码缓存，
 * 它不是一个有名字的资源，缓存不了字节码。所以「回头再来」一次比一次快不了多少。
 *
 * 手机档（4 倍 CPU 降速 + 4G）量出来的三次（`scripts/probe-mob-open.ts`）：
 *
 * | | 首次 | 第二次 | 第三次 |
 * |---|---|---|---|
 * | HTML 到手 | 244 | 57 | 56 |
 * | DOMContentLoaded | 392 | 229 | 232 |
 * | 第一张卡画出来 | 742 | 493 | 511 |
 *
 * 第二、三次里 **57 → 229 那 172 毫秒**就是解析 + 编译 + 执行，一毫秒都没省掉。
 * 抠出去之后这一段能吃到代码缓存，而且文件名带指纹 ⇒ 可以发 `immutable`，
 * 连那次 304 的往返都不用了。
 *
 * **HTML 自己仍然是 `no-cache` + ETag**，所以「重启就是发布」不受影响：
 * 内容一变指纹就变，HTML 里的地址跟着变，旧的那份自然没人再引用。
 *
 * 门限 8 KB 是刻意的：`<head>` 里那两句主题/手机引导脚本**必须内联** ——
 * 它们要在 `<style>` 之前同步跑完，抠出去就是一次阻塞往返换三行代码，
 * 而且晚一步就会先闪一下夜间再翻白（见 home.ts 那两句上面的注释）。
 *
 * 没做的一件事：几张页面的 `<style>` 开头都是同一份 SHELL_CSS，
 * 分开抠能让「首页 → 画布」复用同一个文件。但我们拿到的是**拼好的整页**，
 * 要在拼字符串的那一层动刀，风险比这一轮的收益大 —— 先记在这儿。
 */
import { createHash } from 'node:crypto'

export type Asset = { body: string; type: string }

/** 指纹文件名 → 内容。启动后随第一次发页面填进来，之后只读 */
export const ASSETS = new Map<string, Asset>()

const put = (body: string, ext: 'css' | 'js') => {
  const name = createHash('sha1').update(body).digest('base64url').slice(0, 16) + '.' + ext
  if (!ASSETS.has(name)) {
    ASSETS.set(name, { body, type: ext === 'css' ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8' })
  }
  return '/a/' + name
}

/** 小于这个的留在页面里：一次往返换不回来 */
const MIN = 8192

/**
 * 把整页里够大的 `<style>` / `<script>` 换成外链，**位置一个字都不挪**。
 *
 * 位置不挪是关键：`<link rel=stylesheet>` 顶掉 `<style>` 之后照样在 head 里挡首屏，
 * body 末尾那个 `<script src>` 照样在同一个点上按顺序执行 —— 语义和内联那版一样。
 * 挪到 head 加 defer 看着更快，但那会把「DOM 已经在这儿了」这条前提换掉，
 * 不值得为了几十毫秒去赌几万行脚本里有没有人依赖它。
 */
export function externalize(html: string): string {
  return html.replace(/<(style|script)([^>]*)>([\s\S]*?)<\/\1>/g, (all, tag, attr, body) => {
    // 已经是外链的、带类型的，一律不碰
    if (String(attr).trim() || String(body).length < MIN) return all
    return tag === 'style'
      ? '<link rel="stylesheet" href="' + put(body, 'css') + '">'
      : '<script src="' + put(body, 'js') + '"></script>'
  })
}
