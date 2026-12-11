/** 镜像构建时的入口脚本编码兜底；仅依赖 Node 内置模块，不执行脚本。 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function normalizeShellScript(path: string): boolean {
  const original = readFileSync(path)
  const encoding = original[0] === 0xff && original[1] === 0xfe ? 'utf-16le'
    : original[0] === 0xfe && original[1] === 0xff ? 'utf-16be' : 'utf-8'
  let text: string
  try { text = new TextDecoder(encoding, { fatal: true }).decode(original) }
  catch { throw new Error('Shell 脚本编码无效；请保存为 UTF-8，原文件未修改。') }
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (text.includes('\0')) throw new Error('Shell 脚本含 NUL 字节；请保存为 UTF-8，原文件未修改。')
  const normalized = Buffer.from(text, 'utf8')
  if (original.equals(normalized)) return false
  writeFileSync(path, normalized)
  return true
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const paths = process.argv.slice(2)
    if (!paths.length) throw new Error('请指定需要规范化的 Shell 脚本路径。')
    for (const path of paths) normalizeShellScript(path)
  } catch (error) {
    console.error('[shell-encoding] ' + (error instanceof Error ? error.message : '编码检查失败'))
    process.exitCode = 1
  }
}
