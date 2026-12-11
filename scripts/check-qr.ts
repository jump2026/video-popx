/**
 * 验 `src/pay/qr.ts`：拿 node-qrcode 当参考实现，同版本、同纠错等级、同掩码，逐模块比对。
 *
 * 参考实现装在工程外面（`mkdir /tmp/qrref && cd /tmp/qrref && npm init -y && npm i qrcode`），
 * 不进工程依赖 —— 它只在这儿被用来对答案。没装的话脚本只跑结构自检并如实说「没比对」。
 *
 *   node scripts/check-qr.ts
 */
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { qrMatrix, qrSvg } from '../src/pay/qr.ts'

const SAMPLES = [
  'A',
  'Hello, world!',
  'https://webdev.popx.com/v3/openpay/checkout/55602707955781?token=3a0fb1c2d3e4f5a6b7c8d9e0',
  'https://webdev.popx.com/v3/openpay/checkout/55602707955781?token=' + 'x'.repeat(60),
  '中文也要能编：充值 660 点 ¥99',
  'y'.repeat(150),
  'z'.repeat(213),
]

let bad = 0
const REF = '/tmp/qrref/node_modules/qrcode'
const hasRef = existsSync(REF)
const ref = hasRef ? (createRequire(import.meta.url)(REF) as { create: (t: string, o: object) => { modules: { size: number; data: Uint8Array } } }) : null
for (const s of SAMPLES) {
  const q = qrMatrix(s)
  // 结构自检：尺寸、三个寻像图形的中心、暗模块
  const at = (x: number, y: number) => q.modules[y * q.size + x]
  const finderOk = [[3, 3], [q.size - 4, 3], [3, q.size - 4]].every(([x, y]) => at(x!, y!) === 1 && at(x! + 2, y!) === 0 && at(x! + 3, y!) === 1)
  const darkOk = at(8, q.size - 8) === 1
  let line = `v${q.version} 掩码 ${q.mask} 尺寸 ${q.size} 寻像 ${finderOk ? '✓' : '✗'} 暗模块 ${darkOk ? '✓' : '✗'}`
  if (!finderOk || !darkOk) bad++
  if (ref) {
    // 强制字节模式（segments 里指定 mode），否则参考实现会给纯字母数字的样本挑更省的模式
    const r = ref.create([{ data: s, mode: 'byte' }] as unknown as string, { version: q.version, errorCorrectionLevel: 'M', maskPattern: q.mask })
    const theirs = Array.from(r.modules.data).map((v) => (v ? '1' : '0')).join('')
    const mine = Array.from(q.modules).join('')
    if (r.modules.size !== q.size || theirs.length !== mine.length) { line += ` 参考尺寸 ${r.modules.size} ≠ ${q.size}`; bad++ }
    else {
      let diff = 0
      for (let i = 0; i < theirs.length; i++) if (theirs[i] !== mine[i]) diff++
      line += diff ? ` 与参考差 ${diff} 模块 ✗` : ' 与参考逐模块一致 ✓'
      if (diff) bad++
    }
  }
  console.log(line.padEnd(70), JSON.stringify(s.slice(0, 40)))
}
if (!ref) console.log('（没有 /tmp/qrref，只跑了结构自检，没和参考实现比对）')
let threw = false
try { qrMatrix('w'.repeat(214)) } catch { threw = true }
console.log(`214 字节 → ${threw ? '按预期抛错 ✓' : '没抛错 ✗'}`)
if (!threw) bad++
const svg = qrSvg('https://example.com/x')
console.log(`svg ${svg.length} 字节，开头 ${svg.slice(0, 60)}`)
console.log(bad ? `✗ ${bad} 处不对` : '✓ 全部通过')
process.exit(bad ? 1 : 0)
