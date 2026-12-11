/**
 * 权限页真点（2026-10-15 用户要的两件）：名单上方有搜索框、超管自己那一行能放开 / 藏起「我的工程给不给别的管理员看」。
 * 全新临时库、假账号，不碰真库。打字用 press（打完回读框里的字），开关用 tap 真点 —— 10-09 偏好下拉那次 .click() 验成了好的、真点却点不动。
 *
 *   node scripts/check-admin-perms-browser.ts          # KEEP_SHOT=<路径> 留一张截图
 */
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'

const dir = mkdtempSync('/tmp/popx-perms-browser-'); process.env.DATA_DIR = dir
const { users, sessions } = await import('../src/db/index.ts')
users.upsert({ sub: 'pm-owner', username: 'pm-owner', name: '超管本人', picture: '' }, 'pm-owner')
for (const [sub, name] of [['pm-wu', 'wudong'], ['pm-cao', 'caoyi'], ['pm-xu', 'xuer'], ['pm-wang', 'wangsan']]) users.upsert({ sub, username: sub, name, picture: '' }, 'pm-owner')
const sid = sessions.create('pm-owner')
const port = String(36000 + Math.floor(Math.random() * 10000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
  const rows = 'document.querySelectorAll("#pmLs .pm-row").length'
  const steps = [
    'eval (async()=>{await welcomeGo();await loadMembers();setView("members");setMemberTab("perms");window.check=(ok,msg)=>{if(!ok)throw Error(msg)}})()',
    'wait 2500',
    `eval check(${rows}===4,"名单该有 4 个别的用户："+${rows})`,
    'eval check(document.querySelector(".pm-row .pm-hide.on")&&document.querySelector(".pm-row").textContent.includes("超管本人"),"第一行是超管自己、默认已隐藏")',
    'tap #pmQ', 'wait 200', 'press wu', 'wait 400',
    'eval check(document.querySelector("#pmQ").value==="wu","框里该是 wu："+document.querySelector("#pmQ").value)',
    `eval check(${rows}===1&&document.querySelector("#pmLs").textContent.includes("wudong"),"搜 wu 只剩 wudong："+${rows})`,
    'eval check(document.activeElement&&document.activeElement.id==="pmQ","打字时框不该丢焦点")',
    'tap .pm-row .pm-hide', 'wait 1200',
    'eval check(!document.querySelector(".pm-row .pm-hide").classList.contains("on")&&document.querySelector(".pm-row .pm-hide").textContent.includes("设为隐藏"),"真点之后变成放开")',
  ]
  const child = spawn(process.execPath, ['scripts/shoot.ts', base + '/canvas', join(dir, 'perms.png'), '--cookie', 'pop_sid=' + sid, '--wait', '1600',
    ...steps.flatMap((s) => ['--step', s]), '--eval', 'JSON.stringify({ok:true})'])
  let output = ''; child.stdout.on('data', (d) => { output += d }); child.stderr.on('data', (d) => { output += d })
  const [code] = await once(child, 'exit'); writeFileSync(join(dir, 'browser.log'), output)
  assert.equal(code, 0, output); assert.ok(output.includes('"ok":true'), output); assert.ok(!/✗|Error:/.test(output), output)
  const db = new DatabaseSync(join(dir, 'popxtv.db'), { readOnly: true })
  assert.equal((db.prepare("SELECT value FROM admin_settings WHERE key='ownerProjectsOpen'").get() as { value: string } | undefined)?.value, '1', '真点之后库里该是放开')
  if (process.env.KEEP_SHOT) copyFileSync(join(dir, 'perms.png'), process.env.KEEP_SHOT)
  console.log('✓ 权限页：超管自己一行默认已隐藏、真点放开落库；搜索框打字只重画名单、不丢焦点（wu → 1 行）')
} finally {
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
