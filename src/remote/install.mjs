#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, cpSync, renameSync, rmSync, chmodSync, lstatSync } from 'node:fs';
import { resolve, dirname, join, sep } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const argv = process.argv.slice(2), i = argv.indexOf('--skill-dir');
const target = resolve(i < 0 ? join(dirname(fileURLToPath(import.meta.url)), '..') : argv[i + 1]);
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const hash = (s) => createHash('sha256').update(s).digest('hex');
function pathFor(root, path) { if (typeof path !== 'string' || path.includes('..') || path.includes(String.fromCharCode(92)) || path.startsWith('/') || path.includes(':')) throw Error('安装包路径无效'); const p = resolve(root, path); if (!p.startsWith(root + sep)) throw Error('安装包路径越界'); let parent = dirname(p); while (parent !== root) { if (existsSync(parent) && lstatSync(parent).isSymbolicLink()) throw Error('安装目标的父目录不能是符号链接'); parent = dirname(parent); } return p; }
async function get(url, headers = {}) { const r = await fetch(url, { redirect: 'error', headers, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw Error('安装请求失败 HTTP ' + r.status); return r.json(); }
let stage, backup, secret;
try {
 if (existsSync(target) && lstatSync(target).isSymbolicLink()) throw Error('Skill目录不能是符号链接');
 const entry = existsSync(join(target, 'SKILL.md')) ? readFileSync(join(target, 'SKILL.md'), 'utf8') : '';
 const marker = entry.match(/<!-- popxtv-bootstrap: ([A-Za-z0-9+/=]+) -->/);
 let c;
 if (marker) c = JSON.parse(Buffer.from(marker[1], 'base64').toString('utf8'));
 else if (existsSync(join(target, 'connection.json'))) c = json(json(join(target, 'connection.json')).profile);
 else throw Error('未找到接入凭据；请重新运行接入页指令');
 secret = c.token;
 const base = new URL(c.base);
 if (base.pathname !== '/' || base.username || base.password || base.search || base.hash || (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)))) throw Error('接入地址必须是HTTPS站点或本地测试地址');
 c.base = base.origin;
 // 第一个打服务端的请求。它失败最常见的原因不是网络，是**凭据里那个 base 是旧域名** ——
 // 装过一次之后 SKILL.md 换成不带 bootstrap 标记的短入口，上面那段回落去读本地 connection.json，
 // 于是把当年那个域名一直继承下去，站点搬家之后这条路永远 404。本机没有任何东西知道新域名，
 // 只有接入页知道 —— 所以这里必须把人支回接入页，而不是抛一句 HTTP 404 让他猜是不是我们挂了。
 let me;
 try { me = await get(c.base + '/api/me', { authorization: 'Bearer ' + c.token }); }
 catch (e) { throw Error('接入地址 ' + c.base + ' 用不上（' + e.message + '）。多半是旧域名留在本机凭据里了：请用户打开 PopxTV 接入页复制新的那条链接，按它重做一次。'); }
 c.userId = me.sub || me.user?.sub;
 if (!c.userId) throw Error('服务未返回用户身份');
 const pack = await get(c.base + '/cli/package.json');
 if (!Array.isArray(pack.files) || !pack.files.length || pack.files.length > 500 || pack.version !== me.skillVersion) throw Error('安装包与服务版本不一致，请稍后更新');
 const names = new Set();
 for (const f of pack.files) { pathFor(target, f.path); if (names.has(f.path) || typeof f.content !== 'string' || hash(f.content) !== f.sha256) throw Error('安装包校验失败'); names.add(f.path); }
 for (const required of ['SKILL.md', 'scripts/popxtv.mjs', 'scripts/install.mjs']) if (!names.has(required)) throw Error('安装包缺少 ' + required);
 mkdirSync(dirname(target), { recursive: true }); stage = mkdtempSync(join(dirname(target), '.popxtv-stage-'));
 if (existsSync(target)) cpSync(target, stage, { recursive: true });
 // Remove only files recorded as managed in the preceding version; preserve user additions.
 if (existsSync(join(stage, 'manifest.json'))) for (const p of json(join(stage, 'manifest.json')).files || []) rmSync(pathFor(stage, p), { force: true });
 for (const f of pack.files) { const p = pathFor(stage, f.path); mkdirSync(dirname(p), { recursive: true }); if (existsSync(p)) rmSync(p); writeFileSync(p, f.content, { mode: 0o600 }); }
 const configDir = resolve(process.env.POPXTV_CONFIG_DIR || join(homedir(), '.config', 'popxtv'));
 mkdirSync(configDir, { recursive: true, mode: 0o700 });
 const profile = join(configDir, hash(c.base + ':' + c.userId).slice(0, 24) + '.json');
 const tempProfile = profile + '.tmp'; writeFileSync(tempProfile, JSON.stringify(c), { mode: 0o600 }); renameSync(tempProfile, profile); chmodSync(profile, 0o600);
 writeFileSync(join(stage, 'connection.json'), JSON.stringify({ profile }), { mode: 0o600 });
 writeFileSync(join(stage, 'manifest.json'), JSON.stringify({ version: pack.version, files: pack.files.map((f) => f.path) }), { mode: 0o600 });
 if (existsSync(target)) { backup = target + '.previous-' + Date.now(); renameSync(target, backup); }
 try { renameSync(stage, target); stage = null; } catch (e) { if (backup) { renameSync(backup, target); backup = null; } throw e; }
 if (backup) { rmSync(backup, { recursive: true, force: true }); backup = null; }
 console.log(JSON.stringify({ installed: true, version: pack.version, skill: join(target, 'SKILL.md'), command: [process.execPath, join(target, 'scripts', 'popxtv.mjs')], next: '重读 SKILL.md，再在用户工程目录运行 doctor' }));
} catch (e) { if (stage) rmSync(stage, { recursive: true, force: true }); const s = String(e.message); console.error(secret ? s.split(secret).join('[redacted]') : s); process.exitCode = 1; }
