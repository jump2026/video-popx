/**
 * 启动闸。**每轮收尾第一件事，跟另外三个闸一起跑。**
 *
 * 为什么要有它：CLAUDE.md「每一轮收尾」第 1 条写着「`npm run typecheck` 干净，
 * **并且真的启动一次服务**」—— 但一直没有一条现成命令，全靠手工敲
 * `DATA_DIR=… HOST=… PORT=… node src/server.ts` 再自己看日志，
 * 于是「忘了起」和「起过了」从外面看长得一样。这个脚本把那一步固定下来。
 *
 * 它挡的是 `tsc` 和另外三个闸**都拦不住**的那一类：
 *
 * 1. **顶层副作用炸在启动瞬间。** `src/db/index.ts` 顶层就开库跑迁移，
 *    `server.ts` 顶层读 `src/web/skill.md`。这些在类型上完全合法，
 *    只有真跑一次才知道文件在不在、迁移过不过得去。
 * 2. **路由拼装期的错。** 页面是 `String.raw` 模板串拼出来的，
 *    `check-tpl.ts` 只保证语法能编译，保证不了拼出来的 HTML 真发得出去。
 * 3. **五百开门红。** 首页 / `skill.md` / `/account` / `/api/node-specs`
 *    这四条是「用户一进来就会碰到」的路，其中任何一条 5xx 都等于这一轮白干。
 *
 * **它开的是一个全新的空库**（`/tmp/popxtv-bootcheck`，每次跑之前清掉），
 * 不碰 `data/` 里那份活的。这条很重要：`check-tools.ts` 会顺着
 * `agent.ts → db/index.ts` 把迁移**跑在生产库上**（CLAUDE.md 记过 2026-08-21 那次），
 * 而这个脚本刻意反过来 —— 空库启动同时也验了「一份全新部署能不能起来」，
 * 那是我们从来没验过的一条路。
 *
 * 空库会让 `seedBuiltins` 上架一遍内建 skills，那是新库里的正常行为，不影响判断。
 *
 * 端口用 8914，避开 8899（公网）和其他会话可能占着的预演口。
 */
import { rm } from 'node:fs/promises'

const DIR = '/tmp/popxtv-bootcheck'
const PORT = 8914

await rm(DIR, { recursive: true, force: true })

process.env.DATA_DIR = DIR
process.env.HOST = '127.0.0.1'
process.env.PORT = String(PORT)

const t0 = Date.now()
await import('../src/server.ts')

const base = `http://127.0.0.1:${PORT}`
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** listen 是异步的，等它真的接得住。1.5 秒还接不住就当它没起来 */
let up = false
for (let i = 0; i < 30 && !up; i++) {
  try {
    await fetch(base + '/', { redirect: 'manual' })
    up = true
  } catch {
    await wait(50)
  }
}
if (!up) {
  console.error(`✗ ${PORT} 端口 1.5 秒都没接住请求，服务没起来`)
  process.exit(1)
}

/*
 * 这五条各守一样东西，别随手加长：
 * `/` 是整张前端模板串拼出来的最大一坨；`/skill.md` 验那份启动时读进来的 md 还在；
 * `/account` 是另一个独立模板串文件；`/api/node-specs` 走的是数据层不是模板层；
 * `/detail/…` 守的是这条路由**在闸门里排对了位置** —— 它跟 `/` `/project` `/canvas`
 * 一样要在没登录时发登录页，而不是一行 {"error":"未登录"}（它是分享出去的地址，
 * 收到链接的人多半没登录）。所以这一条的 200 得跟 `/` 一样大，那就是登录页。
 *
 * 注意它**验不到详情页本身长什么样**（没带 cookie，走不到那一步）。
 * 那一页的组装是在 import 时做的（`DETAIL_PAGE = bareShell(…)` 是顶层 const），
 * 拼错了服务根本起不来，上面「服务起来了」那条已经守住；
 * 模板串里的语法归 check-tpl 的 vm.Script 管。
 *
 * 302 是正常的（没带会话 cookie 就该被踢去登录），所以判的是 5xx 不是 200。
 */
const PATHS = ['/', '/skill.md', '/account', '/api/node-specs', '/detail/x']
let bad = 0
for (const p of PATHS) {
  try {
    const r = await fetch(base + p, { redirect: 'manual' })
    const body = await r.text()
    const flag = r.status >= 500 ? '✗' : ' '
    console.log(`${flag} ${String(r.status).padEnd(4)} ${p.padEnd(18)} ${body.length} B`)
    if (r.status >= 500) {
      bad++
      console.log(`    ${body.slice(0, 400)}`)
    }
  } catch (e) {
    console.log(`✗ ERR  ${p} ${(e as Error).message}`)
    bad++
  }
}

console.log(
  bad
    ? `\n✗ ${bad} 条路由 5xx 或异常`
    : `\n✓ 服务真的起来了（空库冷启 ${Date.now() - t0} ms），${PATHS.length} 条路由都不是 5xx`,
)
process.exit(bad ? 1 : 0)
