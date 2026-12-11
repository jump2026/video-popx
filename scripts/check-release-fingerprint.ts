import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

const dir = mkdtempSync(join(tmpdir(), 'popx-release-fingerprint-'))
try {
  const src=join(dir,'src'),assets=join(dir,'assets/director');mkdirSync(src);mkdirSync(assets,{recursive:true})
  const source = join(src, 'release.ts')
  copyFileSync(new URL('../src/release.ts', import.meta.url), source)
  const version = () => execFileSync(process.execPath, ['--input-type=module', '-e',
    'import { RELEASE_VERSION } from ' + JSON.stringify(pathToFileURL(source).href) + '; process.stdout.write(RELEASE_VERSION)',
  ], { encoding: 'utf8' })
  let previous = version()
  assert.equal(version(), previous, 'Unchanged source is stable across processes')
  for (const extension of ['js', 'css', 'html', 'glb', 'task', 'wasm', 'py']) {
    for (const content of ['first', 'changed']) {
      writeFileSync(join(['glb','task','wasm'].includes(extension)?assets:src, 'director.' + extension), content)
      const current = version()
      assert.notEqual(current, previous, extension + ' additions and edits change the release')
      previous = current
    }
  }
  console.log('PASS: stable release fingerprint; director JS/CSS/HTML/GLB/task/WASM additions and edits change version')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
