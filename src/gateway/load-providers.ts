/**
 * 启动时加载生成来源插件（docs/PROVIDERS.md）。
 *
 *   POPX_PROVIDERS=./providers/comfyui.ts,./providers/replicate.ts
 *
 * 每个模块 `export default` 一个 GenerationProvider（或一组），也可以自己调 registerProvider。
 * 路径相对工作目录。写错了、导出的形状不对，启动直接失败并说清是哪个文件 —— 悄悄跳过的话，
 * 人会以为接上了，到下单才发现模型清单里根本没有它。
 *
 * 插件就是任意代码，和服务进程同等权限。只加载自己写的或审过的文件。
 */
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerProvider, type GenerationProvider } from './providers.ts'
import { channelOf } from '../credentials.ts'

export async function loadProviderPlugins(raw = process.env.POPX_PROVIDERS): Promise<string[]> {
  // 选源站时连插件模块都不执行；切到自定义后的首次请求会再惰性加载。
  if (channelOf('generation') !== 'custom') return []
  const paths = (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const loaded: string[] = []
  for (const p of paths) {
    let mod: { default?: GenerationProvider | GenerationProvider[] }
    try {
      mod = await import(pathToFileURL(resolve(p)).href)
    } catch (e) {
      throw new Error(`POPX_PROVIDERS 里的 ${p} 加载不了：${e instanceof Error ? e.message : String(e)}`)
    }
    const list = mod.default == null ? [] : Array.isArray(mod.default) ? mod.default : [mod.default]
    try {
      for (const prov of list) {
        registerProvider(prov)
        loaded.push(prov.id)
      }
    } catch (e) {
      throw new Error(`POPX_PROVIDERS 里的 ${p} 导出的不是有效的 provider：${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return loaded
}
