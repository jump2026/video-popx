/**
 * 模型清单的形状闸。**上游今天动了什么，我们认不认得。**
 *
 * 为什么要有它：2026-09-01 一天之内，网关的视频模型从 19 涨到 25
 * （19 → 21 → 23 → 25），中间还把 `doubao-seedance-2-0-mini-260615` /
 * `doubao-seedance-2-5-260628` 改名成了 `ark-doubao-*`，**老 id 直接消失**。
 * 同一天挖出的两桩事故也都是「上游报了一栏、我们没读」：
 *   · `pointRates` 按清晰度分档，我们只读扁平的 `pointRate`（=720p 那档），
 *     1080p 低报 133%；
 *   · Seedream 的 `size` 是 1K/2K/4K 的语义档，被按名字分进了像素族，
 *     送出去 `size:"auto"`，六单全 400。
 * 两次都是**事后**从失败订单里挖出来的。这个闸把它挪到事前：
 * 网关多报一栏、多一个我们不认得的取值，或者库里存着的 id 已经没了，这里就吭一声。
 *
 * 它和另外三道闸不同的一点：**它要联网**，而且清单每天在变。
 * 所以它**从不返回非零退出码**（除了自己崩了）—— 它是一份体检报告，不是一道红灯。
 * 上游加个新模型不该拦住任何人提交；该被拦住的是「加了而我们没发现」。
 *
 * 库那一段是**只读**打开的，而且**不经过 `src/db/index.ts`** ——
 * 那个模块顶层就跑迁移（CLAUDE.md 那条坑），一道体检闸不该有副作用。
 */
import { auditCatalog, KNOWN_EXTRA } from '../src/gateway/catalog.ts'

const { loud, known, counts } = await auditCatalog({ stored: true })

console.log(`清单：${counts.video} 个视频模型、${counts.image} 个图片模型、${counts.channels} 条图片渠道`)
if (known.size) {
  console.log(`\n看见过、决定暂时不读的 ${known.size} 栏（要改主意就动 src/gateway/catalog.ts 的 KNOWN_EXTRA）：`)
  for (const [k, where] of known) console.log(`  · ${k}（${[...where].join('/')}）—— ${KNOWN_EXTRA[k]}`)
}
if (!loud.length) console.log('\n✓ 没有没见过的栏，价都算得出来，存量 id 也都还在')
else {
  console.log(`\n有 ${loud.length} 处要看一眼（这不是红灯，是体检报告）：`)
  for (const n of loud) console.log(`  · ${n}`)
}
