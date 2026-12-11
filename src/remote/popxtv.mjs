#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync, unlinkSync, openSync, closeSync, createReadStream, createWriteStream, statSync } from 'node:fs';
import { resolve, dirname, join, basename } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), NL = String.fromCharCode(10);
const args = process.argv.slice(2);
const FLAGS = ['--yes', '--run'];
const option = (name, fallback = null) => { const i = args.indexOf('--' + name); return i < 0 ? fallback : args[i + 1]; };
// 可重复的参数（--set / --left）：每一次出现都收
const options = (name) => args.flatMap((x, i) => (x === '--' + name && args[i + 1] !== undefined ? [args[i + 1]] : []));
const positional = args.filter((x, i) => !x.startsWith('--') && !(i && args[i - 1].startsWith('--') && !FLAGS.includes(args[i - 1])));
const [command = 'help', action, ...rest] = positional;
const print = (x) => process.stdout.write(JSON.stringify(x) + NL);
const read = (p, fallback = null) => existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback;
function save(p, value) { mkdirSync(dirname(p), { recursive: true, mode: 0o700 }); const t = p + '.' + randomUUID() + '.tmp'; writeFileSync(t, JSON.stringify(value, null, 2), { mode: 0o600 }); renameSync(t, p); }
const local = resolve('.popxtv'), projectFile = join(local, 'project.json');
const help = {
 doctor: 'doctor：检查服务、版本、绑定、导演缓存及未完成任务',
 update: 'update：升级CLI和Skill，保留凭据及工程状态',
 project: 'project use <影片ID> [--canvas <画布ID>] | show | unuse',
 guidance: 'guidance enable [film-director] | disable [film-director] | show [--task image|video|acting|all]',
 node: 'node list | show <ID或名字> | create <名字> --type image|video|audio|model3d|text|… [--prompt 文本] [--set 键=值]… [--left <上游>]… [--run] | set <ID或名字> [--name 新名字] [--prompt 文本] [--set 键=值]… [--left <上游>]… [--run] | delete <ID或名字> | run <ID或名字>…。建卡、连上游、直接跑一条命令完成；服务端补默认和画布助手、网页同一份；--run 和 run 一样直接提交，出完回报实扣点数',
 batch: 'batch <ID...> [--concurrency 1..64|all]：校验目标和依赖后直接提交，出完逐张回报实扣点数',
 script: 'script show <ID> | storyboard <ID> [--input-file JSON] [--concurrency 1..64|all]：读脚本卡的镜头行和资产；按镜头行建分镜图组并逐张跑。JSON 可带 rowIds（点名的照跑，缺省=全部行、已有画面的跳过）和 params（model/aspectRatio/quality）',
 jobs: 'jobs：本工程任务摘要',
 upload: 'upload <本地文件>：流式上传图片、视频或音频，返回服务端素材路径；.glb / .fbx 是 3D 模型，自动走 /api/model3d/uploads（≤150MB），回的 path 填进 model3d 卡',
 download: 'download </api/...或/media/...> --output <本地文件>：保存授权访问的产物或打包文件',
 resume: 'resume <任务ID>：继续已授权队列，已提交的只查结果，失败不重试',
 request: 'request GET|POST|PUT|PATCH|DELETE /api/... [--input-file JSON文件] [--key 幂等键]；写请求不自动重试',
};
let connection;
function config() { if (!connection) { const p = read(join(root, 'connection.json')); if (!p?.profile) throw Error('尚未安装连接配置'); connection = read(p.profile); } if (!connection?.token || !connection?.base) throw Error('连接配置不完整'); return connection; }
function project() { const p = read(projectFile); if (!p) throw Error('当前目录尚未绑定，先 project use <影片ID>'); if (p.base !== config().base || p.userId !== config().userId) throw Error('工程属于其他站点或账号，请显式重新绑定'); return p; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function request(method, path, body, key) {
 if (!path?.startsWith('/api/') || path.startsWith('//')) throw Error('只接受本站 /api/ 路径');
 const c = config(), url = new URL(path, c.base); if (url.origin !== new URL(c.base).origin) throw Error('拒绝跨站发送凭据');
 const end = Date.now() + 90000;
 for (;;) {
  let r;
  try { r = await fetch(url, { method, redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); }
  catch { if (method === 'GET' && Date.now() < end) { await sleep(2000); continue; } throw Error('连接中断；写请求结果可能未知，请查任务状态，不要另建生成单'); }
  const data = await r.json().catch(() => ({})); if (r.ok) return data;
  if (method === 'GET' && (r.status === 429 || r.status >= 500) && Date.now() < end) {
   const h = r.headers.get('retry-after'); const wait = h && Number.isFinite(Number(h)) ? Number(h) * 1000 : h ? Math.max(0, Date.parse(h) - Date.now()) : 2000;
   if (Date.now() + wait > end) throw Error('服务要求稍后再试，已停止轮询'); await sleep(Math.max(1000, wait || 2000)); continue;
  }
  const e = new Error(('HTTP ' + r.status + '：' + (data.error || '请求失败')).split(c.token).join('[redacted]')); e.status = r.status;
  const retry = r.headers.get('retry-after'); e.retryAfterMs = Math.max(1000, retry && Number.isFinite(Number(retry)) ? Number(retry) * 1000 : retry ? Date.parse(retry) - Date.now() : 5000);
  throw e;
 }
}
async function graph(p) { return request('GET', '/api/films/' + encodeURIComponent(p.filmId) + (p.canvasId ? '?canvas=' + encodeURIComponent(p.canvasId) : '')); }
/**
 * 卡片按 ID 或展示名找（ID 优先、名字要精确且唯一）。
 * 重名时报出候选 ID，让调用方改用 ID —— 猜一张去改或去跑，错了就是改错卡、花错钱。
 */
function findNode(ns, ref) {
 if (!ref) throw Error('缺少卡片 ID 或名字');
 const byId = ns.find((n) => n.id === ref); if (byId) return byId;
 const named = ns.filter((n) => n.name === ref);
 if (named.length === 1) return named[0];
 if (named.length > 1) throw Error('有 ' + named.length + ' 张卡都叫「' + ref + '」，请改用 ID：' + named.map((n) => n.id).join('、'));
 throw Error('当前画布上没有这张卡：' + ref);
}
/** --set 键=值：数字转数字、JSON 数组 / 对象照解，其余原样（on/off、true/false 交给服务端那份补默认去收） */
function setParams() {
 const out = {};
 for (const kv of options('set')) {
  const i = kv.indexOf('='); if (i <= 0) throw Error('--set 要写成「键=值」，收到的是「' + kv + '」');
  const k = kv.slice(0, i).trim(), v = kv.slice(i + 1);
  out[k] = /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : /^[[{]/.test(v.trim()) ? (() => { try { return JSON.parse(v); } catch { return v; } })() : v;
 }
 const prompt = option('prompt'); if (prompt !== null) out.prompt = prompt;
 return out;
}
/** 一批写卡：和画布助手的 apply_ops、网页同一个接口，服务端在落库前补默认（回包 notes 里是它替你改了什么） */
async function writeGraph(p, ops) {
 return request('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/graph', { ops, ...(p.canvasId ? { canvasId: p.canvasId } : {}) }, randomUUID());
}
function safeId(id) { if (!/^[a-zA-Z0-9_-]+$/.test(id || '')) throw Error('无效任务ID'); return id; }
function jobs() { const p = project(); return read(join(local, 'jobs.json'), []).map((id) => read(join(local, 'jobs', safeId(id) + '.json'))).filter((j) => j && j.filmId === p.filmId && j.base === p.base && j.userId === p.userId); }
async function guidance(task = 'all') {
 if (!['all', 'image', 'video', 'acting'].includes(task)) throw Error('task 须为 image/video/acting/all');
 const result = [];
 for (const id of project().guidance || []) {
  const file = join(local, 'guidance', safeId(id) + '.json'); let cached = read(file), stale = false;
  try { const r = await request('GET', '/api/skills/' + encodeURIComponent(id)); if (r.skill?.kind !== 'guidance') throw Error('不是指导型Skill'); cached = { ...r.skill, fetchedAt: Date.now() }; save(file, cached); }
  catch (e) { if ([401, 403, 404].includes(e.status) || !cached) throw e; stale = true; }
  result.push({ id, name: cached.name, revision: cached.guidance?.revision, cached: stale, modules: (cached.guidance?.modules || []).filter((m) => task === 'all' || m.tasks.includes('always') || m.tasks.includes(task)) });
 }
 return result;
}
async function runBatch(job) {
 const p = project(); if (job.filmId !== p.filmId || job.canvasId !== p.canvasId || job.userId !== p.userId || job.base !== p.base) throw Error('任务不属于当前绑定');
 const persist = () => save(join(local, 'jobs', job.id + '.json'), job);
 let stopped = false; const stop = () => { stopped = true; }; process.once('SIGINT', stop); process.once('SIGTERM', stop);
 const deadline = Date.now() + 2 * 3600000;
 try {
  while (!stopped && Date.now() < deadline) {
   const g = await graph(p), map = new Map((g.graph?.nodes || []).map((n) => [n.id, n]));
   for (const item of job.items) {
    if (!['submitted', 'submitting'].includes(item.state)) continue;
    const run = map.get(item.id)?.data?.run;
    if (run && run.at !== item.baseline) {
     if (['done', 'failed'].includes(run.status)) { item.state = run.status; item.artifactId = run.artifactId; item.points = run.points ?? null; item.message = run.message ?? undefined; persist(); print({ event: 'node', id: item.id, state: item.state, artifactId: item.artifactId, points: item.points, message: item.state === 'failed' ? item.message : undefined }); }
     else if (run.status === 'running') { item.state = 'submitted'; persist(); }
    }
    if (item.state === 'submitting' && Date.now() - item.sentAt > 90000) { stopped = true; print({ event: 'uncertain', id: item.id, message: '未确认下单结果，保留记录；未重复提交' }); }
   }
   if (stopped) break;
   for (const item of job.items.filter((x) => x.state === 'queued')) if (item.depends.some((id) => ['failed', 'blocked'].includes(job.items.find((x) => x.id === id)?.state))) { item.state = 'blocked'; persist(); print({ event: 'node', id: item.id, state: 'blocked' }); }
   const active = job.items.filter((x) => ['submitted', 'submitting'].includes(x.state)).length;
   const ready = job.items.filter((x) => x.state === 'queued' && (!x.retryAt || x.retryAt <= Date.now()) && x.depends.every((id) => job.items.find((y) => y.id === id)?.state === 'done')).slice(0, Math.max(0, job.concurrency - active));
   await Promise.all(ready.map(async (item) => {
    if (stopped) return;
    item.baseline = map.get(item.id)?.data?.run?.at ?? null; item.sentAt = Date.now(); item.state = 'submitting'; persist();
    try { await request('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/nodes/' + encodeURIComponent(item.id) + '/run', {}, item.key); item.state = 'submitted'; }
    catch (e) {
     if (e.status === 429) { item.state = 'queued'; item.retryAt = Date.now() + (Number.isFinite(e.retryAfterMs) ? e.retryAfterMs : 5000); }
     else if (e.status && e.status < 500 && e.status !== 409) { item.state = 'failed'; item.error = e.message; if ([401, 402, 403].includes(e.status)) stopped = true; }
     else item.error = '响应未确认；只查状态，不重复下单';
    }
    persist(); print({ event: 'submission', id: item.id, state: item.state, error: item.error });
   }));
   const pending = job.items.filter((x) => ['queued', 'submitted', 'submitting'].includes(x.state));
   if (!pending.length) { job.finishedAt = Date.now(); persist(); print({ event: 'finished', jobId: job.id, points: Math.round(job.items.reduce((sum, x) => sum + (Number(x.points) || 0), 0) * 100) / 100, states: job.items.map(({ id, state, points }) => ({ id, state, points })) }); return job; }
   if (!active && !ready.length && pending.every((x) => x.state === 'queued') && !pending.some((x) => x.retryAt > Date.now())) throw Error('依赖无法推进，请检查画布');
   print({ event: 'progress', jobId: job.id, executing: job.items.filter((x) => ['submitted', 'submitting'].includes(x.state)).length, queued: job.items.filter((x) => x.state === 'queued').length });
   if (!stopped) await sleep(5000);
  }
  print({ event: 'paused', jobId: job.id, message: '已下单仍由服务端执行；用 resume 继续查询及剩余队列' });
  return job;
 } finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
}
async function main() {
 if (args.includes('--help')) return print(action && help[action] ? { usage: help[action] } : help);
 for (const [i, a] of args.entries()) if (a.startsWith('--')) {
  if (!['--yes', '--run', '--input-file', '--key', '--concurrency', '--canvas', '--task', '--output', '--type', '--prompt', '--set', '--left', '--name'].includes(a)) throw Error('未知参数：' + a);
  if (!FLAGS.includes(a) && (args[i + 1] === undefined || (args[i + 1].startsWith('--') && a !== '--prompt'))) throw Error(a + ' 缺少值');
 }
 if (command === 'help') return print(action ? { command: action, usage: help[action] || '未知命令' } : help);
 if (command === 'update') { const r = spawnSync(process.execPath, [join(root, 'scripts/install.mjs'), '--skill-dir', root], { stdio: 'inherit' }); process.exitCode = r.status || 0; return; }
 if (command === 'upload') {
  if (!action) throw Error(help.upload);
  const file = resolve(action), size = statSync(file).size; if (size > 200 * 1024 * 1024) throw Error('文件超过200MB');
  // 3D 模型文件不进素材那条路（/api/uploads 只认图、视频、音频的文件头），走 3D 卡自己的上传口
  const model = /\.(glb|fbx)$/i.test(file); if (model && size > 150 * 1024 * 1024) throw Error('模型文件超过150MB');
  const c = config();
  const r = await fetch(c.base + (model ? '/api/model3d/uploads' : '/api/uploads'), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000), headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/octet-stream', 'content-length': String(size), 'x-filename': Buffer.from(basename(file)).toString('latin1') }, body: createReadStream(file), duplex: 'half' });
  const result = await r.json(); if (!r.ok) throw Error('HTTP ' + r.status + '：' + (result.error || '上传失败')); return print(result);
 }
 if (command === 'download') {
  const c = config(), out = option('output'); if (!out || !(action?.startsWith('/api/') || action?.startsWith('/media/'))) throw Error(help.download);
  const url = new URL(action, c.base); if (url.origin !== new URL(c.base).origin) throw Error('拒绝跨站发送凭据');
  const r = await fetch(url, { redirect: 'error', headers: { authorization: 'Bearer ' + c.token }, signal: AbortSignal.timeout(120000) });
  if (!r.ok || !r.body) throw Error('下载失败 HTTP ' + r.status);
  const dest = resolve(out), temp = dest + '.' + randomUUID() + '.tmp';
  try { await pipeline(Readable.fromWeb(r.body), createWriteStream(temp, { mode: 0o600, flags: 'wx' })); renameSync(temp, dest); } finally { if (existsSync(temp)) unlinkSync(temp); }
  return print({ saved: dest, bytes: statSync(dest).size });
 }
 if (command === 'request') { if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(action)) throw Error('需要HTTP方法'); const file = option('input-file'); return print(await request(action, rest[0], file ? read(file) : undefined, option('key'))); }
 if (command === 'doctor') {
  const me = await request('GET', '/api/me'); if (me.sub && me.sub !== config().userId) throw Error('凭据账号已改变，请重新安装');
  const manifest = read(join(root, 'manifest.json')), p = read(projectFile), gs = p ? await guidance(option('task', 'all')) : [];
  return print({ connected: true, installed: manifest.version, current: me.skillVersion, updateRequired: manifest.version !== me.skillVersion, project: p ? { filmId: project().filmId, canvasId: project().canvasId } : null, guidance: option('task') ? gs : gs.map(({ id, name, revision, cached }) => ({ id, name, revision, cached })), pending: p ? jobs().filter((j) => !j.finishedAt).map((j) => j.id) : [] });
 }
 if (command === 'project') {
  if (action === 'show') return print(project());
  if (action === 'unuse') { if (existsSync(projectFile)) unlinkSync(projectFile); return print({ unbound: true }); }
  if (action !== 'use' || !rest[0]) throw Error(help.project);
  const filmId = rest[0], canvasId = option('canvas'), g = await graph({ filmId, canvasId });
  const id = g.film?.id || g.id; if (!id) throw Error('服务器未返回影片ID');
  if (canvasId && !(g.canvases || []).some((x) => x.id === canvasId) && g.graph?.canvasId !== canvasId && g.canvas?.id !== canvasId) throw Error('无法确认目标画布属于该影片');
  const old = read(projectFile), c = config(); save(projectFile, { base: c.base, userId: c.userId, filmId: id, canvasId, guidance: old?.filmId === id && old?.userId === c.userId && old?.base === c.base ? old.guidance || [] : [] });
  const ignore = resolve('.gitignore'), text = existsSync(ignore) ? readFileSync(ignore, 'utf8') : ''; if (!text.split(NL).includes('.popxtv/')) writeFileSync(ignore, text + NL + '.popxtv/' + NL);
  return print(project());
 }
 if (command === 'guidance') {
  const p = project(), id = rest[0] || 'film-director';
  if (action === 'show') return print(await guidance(option('task', 'all')));
  if (action === 'enable') { const r = await request('GET', '/api/skills/' + encodeURIComponent(id)); if (r.skill?.kind !== 'guidance') throw Error('不是指导型Skill'); p.guidance = [...new Set([...(p.guidance || []), r.skill.id])]; save(join(local, 'guidance', safeId(r.skill.id) + '.json'), r.skill); }
  else if (action === 'disable') { const cached = (p.guidance || []).find((x) => x === id || read(join(local, 'guidance', safeId(x) + '.json'))?.slug === id); p.guidance = (p.guidance || []).filter((x) => x !== cached); }
  else throw Error(help.guidance);
  save(projectFile, p); return print({ enabled: p.guidance });
 }
 if (command === 'jobs') return print(jobs().map((j) => ({ id: j.id, finishedAt: j.finishedAt, concurrency: j.concurrency, states: j.items.map(({ id, state }) => ({ id, state })) })));
 if (command === 'node' && ['list', 'show'].includes(action)) { const ns = (await graph(project())).graph?.nodes || []; return print(action === 'show' ? findNode(ns, rest[0]) : ns.map((n) => ({ id: n.id, type: n.type, name: n.name, run: n.data?.run }))); }
 /*
  * 建卡 / 改卡 / 删卡，一条命令（2026-10-08 补）。
  * 原来只能 `request POST /api/films/<片>/graph --input-file ops.json`：用户的 AI 要自己拼 GraphOp、
  * 自己生成 id 再拿去连边，每多一步就多一次写错的机会。
  * 写卡走的还是同一个 POST /graph，所以补默认、停用模型的拦截、名字纠错都和另外两个入口同一份。
  */
 let runAfterWrite = null;
 if (command === 'node' && ['create', 'set', 'delete'].includes(action)) {
  const p = project(), ns = (await graph(p)).graph?.nodes || [];
  if (action === 'delete') {
   const n = findNode(ns, rest[0]); await writeGraph(p, [{ op: 'removeNode', id: n.id }]);
   return print({ event: 'deleted', id: n.id, name: n.name });
  }
  const lefts = options('left').map((ref) => findNode(ns, ref));
  let id, ops;
  if (action === 'create') {
   const name = rest[0], type = option('type'); if (!name || !type) throw Error('用法：node create <名字> --type <类型> [--prompt 文本] [--set 键=值]… [--left <上游>]… [--run]');
   id = randomUUID(); ops = [{ op: 'addNode', node: { id, type, name, params: setParams() } }];
  } else {
   const n = findNode(ns, rest[0]); id = n.id;
   const patch = { ...(option('name') ? { name: option('name') } : {}), ...(Object.keys(setParams()).length ? { params: setParams() } : {}) };
   ops = Object.keys(patch).length ? [{ op: 'updateNode', id, patch }] : [];
  }
  for (const src of lefts) ops.push({ op: 'addEdge', edge: { sourceId: src.id, sourceHandle: 'out', targetId: id, targetHandle: 'in' } });
  if (!ops.length && !args.includes('--run')) throw Error('没说要改什么：--set 键=值 / --prompt / --name / --left，或者加 --run 直接跑');
  const r = ops.length ? await writeGraph(p, ops) : null;
  const after = (r?.graph?.nodes || []).find((x) => x.id === id) || ns.find((x) => x.id === id);
  print({ event: action === 'create' ? 'created' : 'updated', id, name: after?.name, type: after?.type, params: after?.params, left: lefts.map((x) => x.id), notes: r?.notes || [] });
  if (!args.includes('--run')) return;
  runAfterWrite = [id];
 }
 if (command === 'script' && action === 'show') {
  const n = ((await graph(project())).graph?.nodes || []).find((x) => x.id === rest[0]); if (!n || n.type !== 'script') throw Error('不是当前画布上的脚本卡：' + (rest[0] || ''));
  return print({ id: n.id, name: n.name, title: n.data?.title, styleDescription: n.data?.styleDescription, rows: n.data?.rows || [], assets: n.data?.assets || null, linkedImageGroupId: n.data?.linkedImageGroupId || null });
 }
 if (runAfterWrite || command === 'batch' || (command === 'node' && action === 'run') || command === 'resume' || (command === 'script' && action === 'storyboard')) {
  const p = project(); mkdirSync(local, { recursive: true, mode: 0o700 }); const lock = join(local, 'batch.lock');
  if (existsSync(lock)) { const pid = read(lock)?.pid; try { process.kill(pid, 0); throw Error('本工程已有CLI批量进程运行'); } catch (e) { if (e.code !== 'ESRCH') throw e; unlinkSync(lock); } }
  const fd = openSync(lock, 'wx', 0o600); writeFileSync(fd, JSON.stringify({ pid: process.pid })); closeSync(fd);
  try {
   if (command === 'resume') { const job = read(join(local, 'jobs', safeId(action) + '.json')); if (!job) throw Error('任务不存在'); return await runBatch(job); }
   let g = await graph(p), storyboard = null;
   // 卡片可以写名字：先在这张画布上换成 ID，重名就报出来让改用 ID
   let ids = runAfterWrite || [...new Set((command === 'batch' ? positional.slice(1) : rest).map((ref) => command === 'script' ? ref : findNode(g.graph?.nodes || [], ref).id))];
   if (command === 'script') {
    // `script storyboard`：按镜头行建「分镜图」组（入边来自脚本卡），再逐张跑。建组不花钱，花钱的是后面那一步
    const n = (g.graph?.nodes || []).find((x) => x.id === rest[0]); if (!n || n.type !== 'script') throw Error('不是当前画布上的脚本卡：' + (rest[0] || ''));
    const rows = n.data?.rows || []; if (!rows.length) throw Error('没有可分镜的行：先写镜头行，或跑这张脚本卡生成');
    const file = option('input-file'), body = file ? read(file) : {}, named = Array.isArray(body.rowIds) && body.rowIds.length;
    const made = await request('POST', '/api/films/' + encodeURIComponent(p.filmId) + '/nodes/' + encodeURIComponent(n.id) + '/script-storyboard', { rowIds: named ? body.rowIds : rows.map((r) => r.id), params: body.params || {} });
    g = await graph(p); const byId = new Map((g.graph?.nodes || []).map((x) => [x.id, x]));
    // 没点名行 = 「全部出」：已经出过图的那几镜不重跑（重跑要明说，点名那一镜就是明说）
    const skipped = named ? [] : made.nodeIds.filter((id) => byId.get(id)?.data?.run?.status === 'done');
    ids = made.nodeIds.filter((id) => !skipped.includes(id));
    storyboard = { groupId: made.groupId, scriptNodeId: n.id, imageNodeIds: made.nodeIds, skipped };
    print({ event: 'storyboard', ...storyboard });
    if (!ids.length) return print({ event: 'finished', points: 0, states: [], message: '这几镜都已经有图；要重出就在 JSON 里点名 rowIds' });
   }
   if (!ids.length || ids.length > 64) throw Error('单批需要1至64个节点ID');
   const raw = option('concurrency', '3'), concurrency = raw === 'all' ? ids.length : Number(raw); if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64) throw Error('并发须为1至64或all');
   const ns = g.graph?.nodes || [], es = g.graph?.edges || [];
   for (const id of ids) { const n = ns.find((n) => n.id === id); if (!n) throw Error('节点不在当前画布：' + id); if (n.data?.run?.status === 'running') throw Error('节点已在运行，请查结果：' + id); }
   const ancestors = (id, seen = new Set()) => { for (const e of es.filter((e) => e.targetId === id)) if (!seen.has(e.sourceId)) { seen.add(e.sourceId); ancestors(e.sourceId, seen); } return seen; };
   const items = ids.map((id) => { const parents = ancestors(id); if (parents.has(id)) throw Error('画布存在循环依赖'); return { id, depends: ids.filter((x) => parents.has(x)), state: 'queued', key: randomUUID() }; });
   // 不先报价、不等 --yes（2026-09-25 用户拍板）：余额和每日上限由服务端 402 拦，实扣点数在 node / finished 事件里回报
   const job = { id: randomUUID(), ...p, createdAt: Date.now(), concurrency: Math.min(concurrency, ids.length), items };
   save(join(local, 'jobs', job.id + '.json'), job); save(join(local, 'jobs.json'), [...read(join(local, 'jobs.json'), []), job.id]); print({ event: 'created', jobId: job.id, nodes: ids });
   const done = await runBatch(job);
   if (done?.items.some((x) => ['failed', 'blocked'].includes(x.state))) process.exitCode = 1;
  } finally { unlinkSync(lock); }
  return;
 }
 throw Error('未知命令，请运行 help');
}
main().catch((e) => { const token = connection?.token; print({ error: token ? String(e.message).split(token).join('[redacted]') : e.message }); process.exitCode = 1; });
