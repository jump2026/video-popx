/**
 * 把**例行闸**从生产库上挪开。**必须是闸脚本的第一条 import。**
 *
 * 为什么要有它：`check-tools.ts` → `agent.ts` → `src/db/index.ts`，
 * 而那个模块**顶层就打开真库跑迁移**。于是每轮必跑的那道闸有两个副作用，
 * 两个都是本仓库已经踩过的坑：
 *
 * 1. **它会在生产库上跑掉你刚写的迁移**（CLAUDE.md「动过 db/index.ts 就先演练、
 *    后跑闸」那条坑，2026-08-21 撞过一次，侥幸命中 0 行）。顺序反了就没救。
 * 2. **它会拿走生产库的写锁。** 2026-09-16 查 某用户 卡顿时数出来的：
 *    当天 4 次 `database is locked`，其中一次（20:08:46 的 `apply_ops`）
 *    直接打断了用户一轮对话 —— 公网服务正在写，本机一条例行命令插进来抢锁。
 *
 * 这两件事的共同点是：**闸本身一个字节的生产数据都不需要**。
 * check-tools 查的是 schema（运行时常量），跟库里有什么毫无关系。
 * 所以正确答案不是「记得带 DATA_DIR」（记不住，而且忘了跟做了长得一样），
 * 是让闸**默认就落在别处**。
 *
 * 用固定目录而不是 mkdtemp：一来不留垃圾，二来留着的库有真实的 `user_version`，
 * 下一轮写了迁移，闸会在这份上真的跑一遍 —— 那正是演练想要的效果。
 * 显式传了 `DATA_DIR` 就听你的（`scripts/snap-db.ts` 出来的快照要能拿来演练）。
 */
import { mkdirSync } from 'node:fs'

const GATE_DIR = '/tmp/popxtv-gate'
if (!process.env.DATA_DIR) {
  mkdirSync(GATE_DIR, { recursive: true })
  process.env.DATA_DIR = GATE_DIR
}
export const gateDataDir = process.env.DATA_DIR
