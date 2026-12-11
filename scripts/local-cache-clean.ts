/**
 * 一次性清掉本机上「已经在云上」的老文件（2026-10-15，用户：本机是编程环境不留用户的东西）。
 *
 * 平时的清理是服务里的 local-cache.ts 在做，但它不碰上线（`SINCE`）之前就在本机的老文件 ——
 * 那是一次性删一百多 GB，删了收不回，要先给用户看清单、点头了再删。这个脚本就是那一步：
 *
 *   node --env-file-if-exists=.env scripts/local-cache-clean.ts            # 只出报告，一个字节都不删
 *   node --env-file-if-exists=.env scripts/local-cache-clean.ts --apply    # 真删
 *
 * 删之前**拿云上的真实清单逐个对大小**（`storage.list`），不只信我们自己的账本：
 * 账本说传了、万一云上那份后来没了，删本机就是删最后一份。对不上的一律留着，报告里单列。
 * 规则其余同 local-cache.ts：不在云上的不删（顺手排进补传队列）、两小时内用过的不删、HLS 清单不删、库不删。
 */
import { config } from '../src/config.ts'
import * as storage from '../src/gateway/storage.ts'
import { storedFiles } from '../src/db/index.ts'
import { describe, sweepLocal } from '../src/local-cache.ts'

const apply = process.argv.includes('--apply')
if (!config.storageReady) { console.log('这套环境没接云存储：本机就是唯一一份，什么都不删'); process.exit(0) }

console.log('拉云上的真实清单…')
const cloud = new Map<string, number>()
for (const prefix of ['films/', 'uploads/', 'shares/', 'assets/']) {
  const t = Date.now()
  const list = await storage.list('files/' + prefix)
  for (const row of storedFiles.under(prefix)) if (list.some(o => o.id === row.objectId && o.key === row.logicalKey && o.state === 'ready' && o.sha256 === row.sha256 && o.size === row.size)) cloud.set(row.key,row.size)
  console.log(`  ${prefix} ${list.length} 个（${((Date.now() - t) / 1000).toFixed(1)}s）`)
}
const r = await sweepLocal({ apply, includeOld: true, cloud })
console.log((apply ? '已' : '会') + describe(r))
if (!apply) console.log('\n这是报告，没删任何东西。确认要删就加 --apply 再跑一次。')
