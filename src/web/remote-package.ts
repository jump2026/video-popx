import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
const remote = resolve(import.meta.dirname, '../remote')
const entry = readFileSync(resolve(remote, 'SKILL.md'), 'utf8')
export const remoteInstaller = readFileSync(resolve(remote, 'install.mjs'), 'utf8')
const cli = readFileSync(resolve(remote, 'popxtv.mjs'), 'utf8')
const manual = readFileSync(resolve(import.meta.dirname, 'skill.md'), 'utf8')
const NL = String.fromCharCode(10)
export const REMOTE_FINGERPRINT = createHash('sha256').update(entry).update(cli).update(remoteInstaller).update(readFileSync(import.meta.filename)).digest('hex')
function sections() {
  const out: { title: string; text: string[] }[] = []
  let current = { title: '接入与认证', text: [] as string[] }, fence = ''
  for (const line of manual.split(NL)) {
    const mark = line.trim().slice(0, 3)
    if (mark === String.fromCharCode(96).repeat(3) || mark === '~~~') { if (!fence) fence = mark; else if (fence === mark) fence = '' }
    const heading = !fence ? /^(##|###) (.+)$/.exec(line) : null
    if (heading) { if (current.text.length) out.push(current); current = { title: heading[2]!, text: [] } }
    current.text.push(line)
  }
  if (current.text.length) out.push(current)
  return out
}
export function remotePackage(base: string, version: string) {
  const refs = sections().map((s, i) => ({ path: 'references/ref-' + String(i).padStart(3, '0') + '.md', title: s.title, content: s.text.join(NL).replaceAll('{{BASE}}', base).replaceAll('{{TOKEN}}', '由CLI配置读取，不要复制凭据').replaceAll('{{TOKEN_INTRO}}', '通过已安装CLI调用接口，认证由客户端自动添加。').replaceAll('{{TOKEN_HYGIENE}}', '凭据保存在用户配置目录，禁止提交或回显。').replaceAll('{{VERSION_CHECK}}', '通过 popxtv doctor 检查版本，popxtv update 更新。') }))
  const files = [
    { path: 'SKILL.md', content: entry.replaceAll('{{VERSION}}', version).replace('{{CATALOG}}', refs.map((r) => '- [' + r.title + '](' + r.path + ')').join(NL)) },
    { path: 'scripts/popxtv.mjs', content: cli },
    { path: 'scripts/install.mjs', content: remoteInstaller },
    ...refs.map(({ path, content }) => ({ path, content })),
  ]
  return { version, files: files.map((f) => ({ ...f, sha256: createHash('sha256').update(f.content).digest('hex') })) }
}
/**
 * 装/升级引导。**第 1 步「先把本文件落盘」是 2026-09-17 加的**：
 * 在那之前接入页给的是一条带 -o 的长 curl，文件必然已经在位，引导直接从「记下目录」讲起。
 * 现在页面上只剩一条短链，对面那个 AI 完全可能是把正文读进上下文（甚至读的是摘要）
 * 而没落盘 —— 少这一步它会拿着一段读过的文字去找不存在的 SKILL_DIR。
 * 所以把落盘命令写进正文，且写明「别手抄」：bootstrap 那行是 base64 凭据，抄错一个字符就装不上。
 */
export function remoteBootstrap(base: string, token: string, version: string) {
  const tick = String.fromCharCode(96)
  const wrap = (s: string) => tick + s + tick
  return [
    '---', 'name: popxtv', 'description: 安装或升级 PopxTV 影片工作台 Skill 与远程 CLI。', '---', '',
    '# PopxTV 接入升级', '', '<!-- popxtv-skill-version: ' + version + ' -->',
    '<!-- popxtv-bootstrap: ' + Buffer.from(JSON.stringify({ base, token })).toString('base64') + ' -->', '',
    '这是安装引导，内含账号凭据，不要展示、提交或同步到公开位置。',
    '请由AI完成安装；用户无需手动配置。安装后本文件会替换为不含凭据的短入口，完整参考资料按需读取。', '',
    '1. 先把本文件原样落盘（已经在那个位置就跳过）：' + wrap('curl -fsSL --create-dirs -o ~/.claude/skills/popxtv/SKILL.md ' + base + '/j/' + token) + '。Codex 把 ' + wrap('~/.claude') + ' 换成 ' + wrap('~/.codex') + '。**必须让curl直接落盘，不要手抄、不要转述**：上面那行 bootstrap 注释是凭据，错一个字符就装不上。它所在目录的绝对路径称为 SKILL_DIR。',
    '2. 确认 Node.js >=18。下载 ' + wrap(base + '/cli/install.mjs') + ' 到临时文件，然后执行 ' + wrap('node <临时安装脚本> --skill-dir <SKILL_DIR绝对路径>') + '。需要给路径加正确的shell引号。安装器从本文件读取凭据，勿把凭据放入命令输出。',
    '3. 重读新的 ' + wrap('SKILL.md') + '，在用户工程目录执行 ' + wrap('node <SKILL_DIR>/scripts/popxtv.mjs doctor') + '。',
    '旧用户走同一流程；项目、任务状态与配置保留。安装失败时保留本文件，排除错误后重试。',
  ].join(NL)
}
