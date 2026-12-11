#!/usr/bin/env node
// 把用户自己的 AI 连到 PopxTV（2026-10-11）。AI 在用户那台机器上跑：
//   node popxtv-connect.mjs start [--client "Claude Code"]   发起授权，打出一个链接给用户
//   node popxtv-connect.mjs finish --code XXXX-XXXX          用户点完允许、把码贴回来以后，换授权、验连接、写进 Claude Code（顺手装上插件）
//   node popxtv-connect.mjs plugin                           只装 / 更新 Claude Code 插件（随包的几条 Skill），不碰授权
// 授权原文只经过内存和 Claude Code 自己的配置，不打印、不进日志。
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'

const argv = process.argv.slice(2)
const cmd = argv[0]
const opt = (k) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : undefined }
const flag = (k) => argv.includes('--' + k)
const BASE = (opt('base') || '{{BASE}}').replace(/\/+$/, '')
const NAME = opt('name') || 'popxtv'
const SCOPE = opt('scope') || 'user'
const dir = process.env.POPXTV_CONFIG_DIR || join(homedir(), '.config', 'popxtv')
const pendingFile = join(dir, 'connect-pending.json')
let secret = ''
const redact = (s) => (secret ? String(s).split(secret).join('<授权已隐去>') : String(s))
const die = (m) => { console.error(redact(m)); process.exit(1) }
const save = (file, data) => { mkdirSync(dir, { recursive: true, mode: 0o700 }); writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 }); chmodSync(file, 0o600) }

async function post(path, body, headers = {}) {
  const r = await fetch(path.startsWith('http') ? path : BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const text = await r.text()
  let j = null; try { j = JSON.parse(text) } catch { j = { error: text } }
  return { status: r.status, body: j }
}

/*
 * 插件：站点给出一个「市场目录」（.claude-plugin/marketplace.json + plugins/popxtv/**），落到本机 <配置目录>/marketplace，
 * 再 claude plugin marketplace add <目录> + plugin install popxtv@popxtv。本地目录当市场各版本 Claude Code 都认。
 * 已经加过 / 装过就走 update。失败只报原因、不影响已经写好的连接。回 null = 成功。
 */
async function installPlugin() {
  const r = await fetch(BASE + '/connect/plugin.json').catch((e) => ({ ok: false, status: String(e) }))
  if (!r.ok) return '插件包没拉下来（' + r.status + '）'
  const j = await r.json()
  const mdir = join(dir, 'marketplace')
  rmSync(mdir, { recursive: true, force: true })
  for (const f of j.files ?? []) {
    if (typeof f.path !== 'string' || f.path.startsWith('/') || f.path.split('/').includes('..')) continue
    const p = join(mdir, f.path)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, Buffer.from(f.base64, 'base64'))
  }
  const run = (...a) => spawnSync('claude', a, { encoding: 'utf8' })
  const listed = run('plugin', 'marketplace', 'list')
  const known = /\bpopxtv\b/.test(String(listed.stdout))
  const m = known ? run('plugin', 'marketplace', 'update', 'popxtv') : run('plugin', 'marketplace', 'add', mdir, '--scope', SCOPE)
  if (m.status !== 0) return '加插件市场失败：' + (m.stderr || m.stdout).trim().slice(0, 300)
  let i = run('plugin', 'install', 'popxtv@popxtv', '--scope', SCOPE)
  if (i.status !== 0) i = run('plugin', 'update', 'popxtv@popxtv', '--scope', SCOPE)
  if (i.status !== 0) return '装插件失败：' + (i.stderr || i.stdout).trim().slice(0, 300)
  return null
}

if (!/^https:\/\/|^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) die('PopxTV 地址不对：' + BASE)

if (cmd === 'start') {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const r = await post('/connect/start', { client: opt('client') || 'Claude Code', code_challenge: challenge, code_challenge_method: 'S256' })
  if (r.status !== 200 || !r.body?.url) die('发起失败（HTTP ' + r.status + '）：' + (r.body?.error ?? ''))
  save(pendingFile, { base: BASE, requestId: r.body.request_id, verifier, createdAt: Date.now() })
  console.log('把下面这个链接原样发给用户，请他在自己已经登录 PopxTV 的浏览器里打开，看清是谁、要哪些权限，点「允许」，再把页面上的码发回给你（' + Math.round((r.body.expires_in ?? 600) / 60) + ' 分钟内有效）：')
  console.log(r.body.url)
  console.log('不要替用户打开或点击这个链接。拿到码以后运行：node ' + process.argv[1] + ' finish --code <码>')
} else if (cmd === 'finish') {
  const code = opt('code')
  if (!code) die('要带 --code <用户发来的码>')
  if (!existsSync(pendingFile)) die('没有进行中的连接请求，先运行 start')
  const p = JSON.parse(readFileSync(pendingFile, 'utf8'))
  const r = await post('/connect/token', { request_id: p.requestId, code, code_verifier: p.verifier })
  if (r.status !== 200 || !r.body?.credential) die('换授权失败：' + (r.body?.error ?? 'HTTP ' + r.status))
  secret = r.body.credential
  const mcpUrl = String(r.body.mcp_url || BASE + '/mcp')
  // 授权只发回同一个站点，免得被一个指向别处的 mcp_url 带走
  if (new URL(mcpUrl).origin !== new URL(BASE).origin) die('服务端给的连接地址不在 ' + BASE + ' 上，停下了')
  // 先确认这条授权真的连得上，再写配置
  const auth = { authorization: 'Bearer ' + secret, accept: 'application/json, text/event-stream' }
  const init = await post(mcpUrl, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'popxtv-connect', version: '1' } } }, auth)
  const list = await post(mcpUrl, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, auth)
  const n = list.body?.result?.tools?.length
  if (init.status !== 200 || !n) die('授权拿到了，但连 ' + mcpUrl + ' 没通（HTTP ' + init.status + ' / ' + list.status + '）')
  unlinkSync(pendingFile)
  const hasClaude = !flag('no-claude') && spawnSync('claude', ['--version'], { encoding: 'utf8' }).status === 0
  if (hasClaude) {
    spawnSync('claude', ['mcp', 'remove', '--scope', SCOPE, NAME], { encoding: 'utf8' })
    const add = spawnSync('claude', ['mcp', 'add', '--transport', 'http', '--scope', SCOPE, NAME, mcpUrl, '--header', 'Authorization: Bearer ' + secret], { encoding: 'utf8' })
    if (add.status !== 0) die('写 Claude Code 配置失败：' + redact(add.stderr || add.stdout))
    console.log('已连上 PopxTV（' + n + ' 件工具，授权 ' + r.body.grant_id + '）。重开一次会话，或在 /mcp 里重连 ' + NAME + '，工具就出现了；先调 doctor 确认。')
    if (!flag('no-plugin')) {
      const why = await installPlugin()
      console.log(why ? '插件没装上（不影响连接）：' + why + '。之后可以单独运行：node ' + process.argv[1] + ' plugin' : '插件 popxtv 也装好了（随包几条做法：导演提案、Blender 白模转实拍、配乐广告），重开会话后生效。')
    }
  } else {
    const file = join(dir, 'mcp-' + r.body.grant_id + '.json')
    save(file, { mcpServers: { [NAME]: { type: 'http', url: mcpUrl, headers: { Authorization: 'Bearer ' + secret } } } })
    console.log('已拿到授权并验通（' + n + ' 件工具），但这台机器上没找到 claude 命令。连接配置写在 ' + file + '（只有你能读），把里面的 mcpServers 合进你所用 AI 的 MCP 配置即可。')
  }
} else if (cmd === 'plugin') {
  if (spawnSync('claude', ['--version'], { encoding: 'utf8' }).status !== 0) die('这台机器上没找到 claude 命令，插件只给 Claude Code 用')
  const why = await installPlugin()
  if (why) die(why)
  console.log('插件 popxtv 装好了 / 更新了，重开会话后生效。')
} else {
  die('用法：start [--client 名字] | finish --code <码> | plugin')
}
