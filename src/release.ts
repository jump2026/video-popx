import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
const root = import.meta.dirname
const hash = createHash('sha256')
function walk(dir: string) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) walk(p)
    else if (entry.isFile() && /\.(ts|mjs|js|css|html|md|glb|task|wasm|py)$/.test(entry.name)) hash.update(relative(root, p)).update(readFileSync(p))
  }
}
walk(root)
const directorAssets = join(root, '../assets/director')
if (existsSync(directorAssets)) walk(directorAssets)
/** Immutable for this process, including tool code, schemas and guidance source. */
export const RELEASE_VERSION = hash.digest('hex').slice(0, 16)

export const releaseGate = { draining: false, owner: null as string | null, requests: 0, background: 0 }
