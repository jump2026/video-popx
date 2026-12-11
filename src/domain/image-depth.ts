import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, createReadStream } from 'node:fs'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { relative, resolve } from 'node:path'
import { config, paths } from '../config.ts'
import { artifacts, db, edges, nodes } from '../db/index.ts'
import { archive, localize } from '../archive.ts'
import { imageSizeCheck } from '../pipeline/assemble.ts'
import { boxOf } from './groups.ts'

type Status = 'draft' | 'queued' | 'running' | 'done' | 'error' | 'cancelled'
export type ImageDepthResolution = '1k' | '2k' | '4k'
export interface ImageDepthJob {
  id: string; owner: string; filmId: string; canvasId: string; sourceNodeId: string; nodeId: string
  requestId: string; runRequestId?: string; source: string; sourceHash: string; width: number; height: number; resolution: ImageDepthResolution
  status: Status; progress: number; stage: string; message?: string; createdAt: number
  submittedAt?: number; attempts: number; artifactId?: string; clientId?: string; leaseUntil?: number
  output?: { path: string; width: number; height: number }
}
const root = resolve(config.dataDir, 'image-depth-jobs')
const jobs = new Map<string, ImageDepthJob>(), uploads = new Set<string>()
const LEASE_MS = 90_000
const active = (j: ImageDepthJob) => j.status === 'queued' || j.status === 'running'
const persist = (j: ImageDepthJob) => {
  mkdirSync(root, { recursive: true })
  const file = resolve(root, j.id + '.json'), temp = file + '.' + process.pid + '.tmp'
  writeFileSync(temp, JSON.stringify(j), { mode: 0o600 }); renameSync(temp, file)
}
const sync = (j: ImageDepthJob) => {
  persist(j)
  const n = nodes.get(j.nodeId)
  if (n && n.filmId === j.filmId) nodes.update(n.id, { data: { ...n.data, isImageDepthOutput: true, imageDepthResolution: j.resolution,
    imageDepthJobId: j.id, imageDepthStatus: j.status, imageDepthProgress: j.progress,
    imageDepthStage: j.stage, imageDepthMessage: j.message ?? null } })
}
if (existsSync(root)) for (const file of readdirSync(root).filter((f) => /^[a-f0-9-]+\.json$/.test(f))) {
  try { const j = JSON.parse(readFileSync(resolve(root, file), 'utf8')) as ImageDepthJob; if (j.id + '.json' === file) jobs.set(j.id, j) } catch { /* ignore corrupt historical rows */ }
}
function refresh(j: ImageDepthJob) {
  try { const saved = JSON.parse(readFileSync(resolve(root, j.id + '.json'), 'utf8')); if (saved.id === j.id && saved.owner === j.owner) Object.assign(j, saved) } catch { /* retry keeps memory state */ }
}
function discover() {
  if (!existsSync(root)) return
  for (const file of readdirSync(root).filter((f) => /^[a-f0-9-]+\.json$/.test(f))) if (!jobs.has(file.slice(0, -5))) {
    try { const j = JSON.parse(readFileSync(resolve(root, file), 'utf8')) as ImageDepthJob; if (j.id === file.slice(0, -5)) jobs.set(j.id, j) } catch { /* ignore */ }
  }
}
const hashFile = async (path: string) => { const h = createHash('sha256'); for await (const chunk of createReadStream(path)) h.update(chunk); return h.digest('hex') }
function owned(owner: string, id: string) { discover(); const j = jobs.get(id); if (!j || j.owner !== owner) throw Error('深度图任务不存在'); refresh(j); return j }
function expire(j: ImageDepthJob) {
  if (active(j) && (!j.clientId || (j.leaseUntil || 0) < Date.now()) && !uploads.has(j.id)) {
    j.status = 'error'; j.stage = '本机处理已中断'; j.message = '处理页面已关闭或连接中断，请重新生成'; sync(j)
  }
}
async function sourceImage(nodeId: string) {
  const n = nodes.get(nodeId)
  if (!n) return null
  const a = artifacts.selectedForNode(nodeId, 'image', null)
  const raw = a?.path || (n.type === 'upload' ? String(n.params.path || '') : '')
  if (!raw || /\.(mp4|webm|mov|m4v|avi)$/i.test(raw)) return null
  const path = resolve(config.dataDir, raw)
  // 本机只做临时中转（2026-10-15）：图可能只在云上，先拉回来（服务端要算指纹）
  return (await localize(path)) ? { node: n, path } : null
}
export function publicImageDepthJob(j: ImageDepthJob) {
  const { owner, source, sourceHash, ...rest } = j
  return { ...rest, execution: 'browser', sourceUrl: '/media/' + relative(config.dataDir, source).split('/').map(encodeURIComponent).join('/'), sourceHash }
}
export function listImageDepthJobs(owner: string, filmId: string) {
  discover(); for (const j of jobs.values()) if (j.owner === owner && j.filmId === filmId) { refresh(j); expire(j) }
  return [...jobs.values()].filter((j) => j.owner === owner && j.filmId === filmId && nodes.get(j.nodeId)).map(publicImageDepthJob)
}
export async function createImageDepthDraft(owner: string, sourceNodeId: string, requestId: string) {
  if (!requestId || requestId.length > 128) throw Error('缺少有效任务身份')
  discover(); const old = [...jobs.values()].find((j) => j.owner === owner && j.requestId === requestId)
  if (old) { if (old.sourceNodeId !== sourceNodeId) throw Error('相同任务身份不能更换源图片'); return old }
  const source = await sourceImage(sourceNodeId); if (!source) throw Error('源节点没有可读取的图片')
  const info = await imageSizeCheck(source.path); if (!info.width || !info.height) throw Error('源图片无法读取')
  const sourceHash = await hashFile(source.path), size = boxOf(source.node), x = source.node.x + size.w + 90
  let y = source.node.y
  for (;;) { const overlap = nodes.list(source.node.filmId, source.node.canvasId).find((n) => { const b = boxOf(n); return n.x < x + size.w && n.x + b.w > x && n.y < y + size.h && n.y + b.h > y }); if (!overlap) break; y = overlap.y + boxOf(overlap).h + 60 }
  const j: ImageDepthJob = { id: randomUUID(), owner, filmId: source.node.filmId, canvasId: source.node.canvasId,
    sourceNodeId, nodeId: randomUUID(), requestId, source: source.path, sourceHash, width: info.width, height: info.height, resolution: '2k',
    status: 'draft', progress: 0, stage: '等待确认', createdAt: Date.now(), attempts: 0 }
  db.exec('BEGIN')
  try {
    nodes.create(source.node.filmId, { id: j.nodeId, type: 'image', canvasId: source.node.canvasId, name: '深度图-' + (source.node.name || '图片'), x, y,
      params: { promptMode: 'manual' }, data: { width: info.width, height: info.height, isImageDepthOutput: true, imageDepthJobId: j.id, imageDepthStatus: 'draft', imageDepthSourceNodeId: sourceNodeId } })
    edges.create(source.node.filmId, { sourceId: sourceNodeId, targetId: j.nodeId }); persist(j); db.exec('COMMIT'); jobs.set(j.id, j)
  } catch (e) { db.exec('ROLLBACK'); rmSync(resolve(root, j.id + '.json'), { force: true }); throw e }
  return j
}
function imageDepthResolution(value: unknown): ImageDepthResolution {
  const v = String(value || '2k').toLowerCase()
  if (v !== '1k' && v !== '2k' && v !== '4k') throw Error('请选择1K、2K或4K')
  return v
}
export async function confirmImageDepth(owner: string, id: string, requestId: string, clientId: string, resolutionValue: unknown = '2k') {
  const j = owned(owner, id); if (!requestId || requestId.length > 128 || !clientId || clientId.length > 128) throw Error('请在画布页面使用本机深度图生成')
  const resolution = imageDepthResolution(resolutionValue)
  expire(j); if (j.status === 'done') return j
  if (active(j)) { if (j.clientId !== clientId || j.runRequestId !== requestId) throw Error('另一页面正在处理此任务'); if (j.resolution !== resolution) throw Error('已提交任务不能更换分辨率'); return j }
  if (!(await sourceImage(j.sourceNodeId)) || await hashFile(j.source) !== j.sourceHash) throw Error('源图片已更换，请重新创建深度图')
  if ([...jobs.values()].filter((x) => x.owner === owner && active(x)).length >= 3) throw Error('已有3个深度图任务，请等待完成')
  j.resolution = resolution; j.clientId = clientId; j.runRequestId = requestId; j.leaseUntil = Date.now() + LEASE_MS
  j.status = 'queued'; j.stage = '等待本机处理'; j.progress = 0; j.submittedAt = Date.now(); j.attempts++; delete j.message; sync(j); return j
}
function clientJob(owner: string, id: string, clientId: string, requestId: string) {
  const j = owned(owner, id); expire(j)
  if (j.clientId !== clientId || j.runRequestId !== requestId) throw Error('本地任务身份已失效')
  return j
}
export function updateLocalImageDepth(owner: string, id: string, clientId: string, requestId: string, progress: unknown, stage: unknown, error?: unknown) {
  const j = clientJob(owner, id, clientId, requestId); if (!active(j)) return publicImageDepthJob(j)
  j.leaseUntil = Date.now() + LEASE_MS
  if (typeof error === 'string') { j.status = 'error'; j.stage = '生成失败'; j.message = error.slice(0, 300) }
  else { j.status = 'running'; if (typeof progress === 'number' && Number.isFinite(progress)) j.progress = Math.max(j.progress, Math.min(99, Math.max(0, progress))); if (typeof stage === 'string') j.stage = stage.slice(0, 80) }
  sync(j); return publicImageDepthJob(j)
}
export function cancelImageDepth(owner: string, id: string) { const j = owned(owner, id); if (active(j) || j.status === 'draft') { j.status = 'cancelled'; j.stage = '已停止'; sync(j) }; return publicImageDepthJob(j) }
export async function saveLocalImageDepth(owner: string, id: string, clientId: string, requestId: string, sourceHash: string, body: ReadableStream | NodeJS.ReadableStream) {
  const j = clientJob(owner, id, clientId, requestId); if (j.status === 'done') { (body as any).resume?.(); return publicImageDepthJob(j) }
  if (!active(j)) throw Error('任务已停止或失效，请重新生成'); if (sourceHash !== j.sourceHash) throw Error('源图片不匹配，请重新生成'); if (uploads.has(id)) throw Error('结果正在保存，请稍后查询')
  uploads.add(id); const directory = resolve(paths.edit(j.filmId), 'image-depth-' + j.id); mkdirSync(directory, { recursive: true })
  const temp = resolve(directory, 'upload-' + randomUUID() + '.png'), output = resolve(directory, 'depth.png')
  try {
    if (!(await sourceImage(j.sourceNodeId)) || await hashFile(j.source) !== j.sourceHash) throw Error('源图片已更换，请重新创建深度图')
    await pipeline(body as any, createWriteStream(temp, { flags: 'wx' }))
    const result = await imageSizeCheck(temp); if (!result.width || !result.height) throw Error('本地深度图尺寸不符合要求')
    const max = Number(j.resolution.slice(0, -1)) * 1024, scale = Math.min(1, max / Math.max(j.width, j.height))
    const expectedWidth = Math.max(1, Math.round(j.width * scale)), expectedHeight = Math.max(1, Math.round(j.height * scale))
    if (result.width !== expectedWidth || result.height !== expectedHeight) throw Error('本地深度图尺寸不符合要求')
    const bytes = readFileSync(temp); if (bytes.length > 50 * 1024 * 1024) throw Error('深度图超过50MB')
    const existing = artifacts.forNode(j.nodeId).find((a) => a.params.imageDepthJobId === id && a.status === 'completed')
    if (existing) j.artifactId = existing.id
    else { renameSync(temp, output); db.exec('BEGIN'); try { const a = artifacts.create({ filmId: j.filmId, nodeId: j.nodeId, kind: 'image', tier: null, model: 'depth-anything', prompt: '', params: { imageDepthJobId: id, execution: 'browser', sourceNodeId: j.sourceNodeId }, userId: owner }); artifacts.patch(a.id, { status: 'completed', path: relative(config.dataDir, output), points: 0, error: null }); const n = nodes.get(j.nodeId)!; nodes.update(n.id, { data: { ...n.data, width: result.width, height: result.height } }); db.exec('COMMIT'); j.artifactId = a.id } catch (e) { db.exec('ROLLBACK'); throw e } }
    j.status = 'done'; j.progress = 100; j.stage = '生成完成'; delete j.message; sync(j); const a = j.artifactId ? artifacts.get(j.artifactId) : null; if (a?.path) void archive(a.path).catch(() => {}); return publicImageDepthJob(j)
  } finally { uploads.delete(id); rmSync(temp, { force: true }) }
}
export function resumeImageDepthJobs() { for (const j of jobs.values()) { const a = artifacts.forNode(j.nodeId).find((x) => x.params.imageDepthJobId === j.id && x.status === 'completed'); if (a) { j.artifactId = a.id; j.status = 'done'; j.progress = 100; j.stage = '生成完成'; sync(j) } else expire(j) }; return Promise.resolve() }
