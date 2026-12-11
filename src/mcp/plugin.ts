import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

/**
 * 给 Claude Code 的插件包（2026-10-12，「市场 + 插件 + 随包 Skill」的形状）。
 *
 * 源文件在 src/plugin/popxtv/（插件清单、四条 Skill、图标）。这里把它摆成一个市场目录：
 *   .claude-plugin/marketplace.json   —— 现生成，市场名和插件名都叫 popxtv
 *   plugins/popxtv/**                 —— 插件本体，文字文件里的 {{BASE}} 换成当前站点地址
 * 连接脚本（connect-install.mjs）把它落到用户机器上的一个目录，再 `claude plugin marketplace add <目录>` + `install popxtv@popxtv`：
 * 本地目录当市场是各版本 Claude Code 都认的，不依赖新版才有的压缩包来源。
 *
 * 插件里**不带 MCP 配置**：连接走 /connect 那套（用户定的「点允许出码」），finish 已经用 `claude mcp add` 写好了；
 * 再带一份就是两个同名连接。
 */
const ROOT = resolve(import.meta.dirname, '../plugin/popxtv')
const TEXT = /\.(md|json|py|txt|html|css|js|svg)$/i

export interface PluginFile { path: string; data: Buffer }

function walk(dir: string): string[] {
  return readdirSync(dir).sort().flatMap((n) => {
    if (n === '__pycache__' || n === '.DS_Store') return []
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

export function pluginManifest(): { name: string; version: string; description: string } {
  return JSON.parse(readFileSync(join(ROOT, '.claude-plugin/plugin.json'), 'utf8'))
}

/** 市场目录里的全部文件。base = 站点地址（{{BASE}} 换成它） */
export function marketplaceFiles(base: string): { files: PluginFile[]; version: string; hash: string } {
  const m = pluginManifest()
  const files: PluginFile[] = walk(ROOT).map((abs) => {
    const raw = readFileSync(abs)
    const data = TEXT.test(abs) ? Buffer.from(raw.toString('utf8').replaceAll('{{BASE}}', base)) : raw
    return { path: 'plugins/popxtv/' + relative(ROOT, abs).split('\\').join('/'), data }
  })
  const market = {
    name: 'popxtv',
    owner: { name: 'PopxTV' },
    metadata: { description: '在 Claude Code 里用 PopxTV 做影像' },
    plugins: [{ name: 'popxtv', source: './plugins/popxtv', description: m.description, version: m.version, category: 'creativity' }],
  }
  files.unshift({ path: '.claude-plugin/marketplace.json', data: Buffer.from(JSON.stringify(market, null, 2) + '\n') })
  const h = createHash('sha256')
  for (const f of files) h.update(f.path + '\0').update(f.data)
  return { files, version: m.version, hash: h.digest('hex').slice(0, 16) }
}
