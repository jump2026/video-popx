/**
 * 生成 src/domain/pinyin-table.ts：资源库模糊搜索用的「汉字 → 全部读音（不带声调）」表。
 *
 *   node scripts/library/gen-pinyin.ts <pinyin-pro 的 dist/index.js>
 *
 * 数据来自 pinyin-pro（MIT，zh-lx，https://github.com/zh-lx/pinyin-pro），可以用 npm 包 pinyin-pro 的 dist/index.js（3.27.0 生成过）。只在生成时读一次，运行时不依赖它 ——
 * 运行时要的只是一张表，不值得背一个依赖（CLAUDE.md「加依赖之前先问」）。
 *
 * 为什么收全部读音不只收默认：搜索要容错，「长门」打 changmen 和 zhangmen 都该出来；
 * 默认读音挑错一个，那个人名就永远拼不出来。ü 记成 v（输入法里就是这么打的）。
 *
 * 格式：读音 + 这个读音下的字，一段接一段（拉丁字母一段、汉字一段，按字符类别切开）。
 * 多音字在几段里各出现一次。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'

const src = process.argv[2]
if (!src) throw new Error('用法：node scripts/library/gen-pinyin.ts <pinyin-pro dist/index.js>')
// 在空上下文里跑：拿不到 require / process，只能往 module.exports 上挂东西
const box: { module: { exports: any }; exports: any } = { module: { exports: {} }, exports: {} }
box.exports = box.module.exports
vm.runInNewContext(readFileSync(src, 'utf8'), box, { timeout: 30_000 })
const P = box.module.exports
if (typeof P.pinyin !== 'function') throw new Error('这份文件里没有 pinyin()，不是 pinyin-pro 的 dist')

const groups = new Map<string, string>()
let chars = 0
for (let u = 0x4e00; u <= 0x9fff; u++) {
  const c = String.fromCharCode(u)
  const r: string[] = P.pinyin(c, { multiple: true, toneType: 'none', type: 'array' })
  const ys = [...new Set(r.map((y) => y.replace(/ü/g, 'v')).filter((y) => /^[a-z]+$/.test(y)))]
  if (!ys.length) continue
  chars++
  for (const y of ys) groups.set(y, (groups.get(y) ?? '') + c)
}
const table = [...groups].sort(([a], [b]) => (a < b ? -1 : 1)).map(([y, cs]) => y + cs).join('')

const out = resolve(import.meta.dirname, '../../src/domain/pinyin-table.ts')
writeFileSync(out, [
  '/**',
  ' * 汉字 → 全部读音（不带声调，ü 记 v）。scripts/library/gen-pinyin.ts 生成的，别手改。',
  ` * ${chars} 字、${groups.size} 个读音；格式：读音 + 这个读音下的字，一段接一段，多音字在几段里各出现一次。`,
  ' *',
  ' * 数据来自 pinyin-pro（https://github.com/zh-lx/pinyin-pro）：',
  ' * MIT License. Copyright (c) zh-lx.',
  ' * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated',
  ' * documentation files (the "Software"), to deal in the Software without restriction, including without limitation',
  ' * the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to',
  ' * permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright',
  ' * notice and this permission notice shall be included in all copies or substantial portions of the Software.',
  ' * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.',
  ' */',
  `export const PINYIN_TABLE = ${JSON.stringify(table)}`,
  '',
].join('\n'))
console.log(`${out}：${chars} 字、${groups.size} 个读音、${Buffer.byteLength(table)} 字节`)
