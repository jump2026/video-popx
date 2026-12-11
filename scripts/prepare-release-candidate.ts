/** Build an unapproved source candidate from Git paths, never a whole worktree copy.
 * Usage: node scripts/prepare-release-candidate.ts /tmp/popxtv-candidate-UNIQUE
 * Does not read ignored files, publish, install dependencies or start the app.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const root = realpathSync(execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim())
const destination = process.argv[2]
if (!destination || process.argv.length !== 3) throw new Error('Provide one new destination outside the repository')
const target = resolve(destination)
// Resolve the existing parent to prevent a symlink from redirecting output into the repo.
const parent = realpathSync(dirname(target))
const inside = (path: string) => path === root || path.startsWith(root + sep)
if (inside(target) || inside(parent)) throw new Error('Destination must be outside the repository')

const paths = [...new Set(execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
  cwd: root, encoding: 'utf8',
}).split('\0').filter(Boolean))].sort()
function excluded(path: string): boolean {
  const parts = path.split('/')
  return parts.some(part => ['.git', 'node_modules', 'data', 'dist', 'tmp', '.tools', '.cache', '.codegraph', '.popx', 'attachments'].includes(part)
    || /^data\.backup[.-]/.test(part)
    || (part.startsWith('.env') && part !== '.env.example')
    || /\.(?:pem|key|sqlite(?:3)?|db)(?:-(?:wal|shm))?$/i.test(part))
    || /^assets\/skills\/(?:minimax-h3\/|\.minimax-h3-download-)/.test(path)
    || /^\.claude\/settings(?:\.local)?\.json$/.test(path)
}
function rightsReview(path: string): string[] {
  const reasons: string[] = []
  if (/^assets\/director\/characters\/.*\.glb$/.test(path)) reasons.push('Tripo-generated-model-redistribution')
  if (/^assets\/skills\/(?:manju-laoli|short-drama-factory)\//.test(path)) reasons.push('upstream-material-rights-chain')
  if (/^assets\/skills\/tripo-cli\//.test(path) || ['src/domain/model3d.ts', 'src/domain/omni-skills/3d-asset/SKILL.md'].includes(path)) reasons.push('Tripo-CLI-original-license-and-adaptation')
  return reasons
}
// Preflight all selected paths before creating output. Never follow source symlinks.
const selected = paths.filter(path => !excluded(path))
for (const path of selected) {
  if (isAbsolute(path) || relative(root, resolve(root, path)).startsWith('..')) throw new Error('Unsafe Git path')
  const source = join(root, path)
  if (!lstatSync(source).isFile() || realpathSync(source) !== source) throw new Error(`Not a regular non-symlink file: ${path}`)
}
mkdirSync(target) // must not already exist
const sourceDir = join(target, 'source')
mkdirSync(sourceDir)
const files = selected.map(path => {
  const source = join(root, path)
  const output = join(sourceDir, path)
  mkdirSync(dirname(output), { recursive: true })
  copyFileSync(source, output)
  const bytes = readFileSync(output)
  return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), rightsReview: rightsReview(path) }
})
const manifest = {
  createdAt: new Date().toISOString(),
  head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  branch: execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim(),
  approvedForPublication: false,
  warning: 'Candidate only. Rights, secrets, public access, install/start, Docker and source contracts require separate acceptance. Not a Git history export.',
  excluded: paths.filter(excluded), files,
}
writeFileSync(join(target, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
writeFileSync(join(target, 'release-files.sha256'), files.map(file => {
  const escaped = /[\\\n]/.test(file.path)
  const path = file.path.replaceAll('\\', '\\\\').replaceAll('\n', '\\n')
  return `${escaped ? '\\' : ''}${file.sha256}  ${path}`
}).join('\n') + '\n')
console.log(JSON.stringify({ destination: target, files: files.length, rightsReviewFiles: files.filter(file => file.rightsReview.length).length, approvedForPublication: false }))
