/**
 * 卡片媒体回归：撤销删卡、卡名下载、多成片组合。
 *
 * 全程使用 /tmp 独立数据库和两段本地色块视频；不读生产库、不请求模型、不花点数。
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { basename, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const DIR = '/tmp/popxtv-card-media-check'
const PORT = 8917
const GATEWAY_PORT = 8918
await rm(DIR, { recursive: true, force: true })
process.env.DATA_DIR = DIR
process.env.HOST = '127.0.0.1'
process.env.PORT = String(PORT)
process.env.POPX_API_BASE = `http://127.0.0.1:${GATEWAY_PORT}`
process.env.POPX_GENERATION_API_KEY = 'card-media-local-key'
process.env.POPX_OPEN_STORAGE_CLIENT_ID = ''
process.env.POPX_OPEN_STORAGE_CLIENT_SECRET = ''

const gatewayCandidateFiles = new Map<string, Buffer>()
const gatewayCandidateHits = new Map<string, number>()
let gatewayJobGets = 0
let styleSubmitBody = ''
let plainSubmitBody = ''
let operationSubmitBody = ''
let urlReferencesEnabled = false

// 浏览器回归要看到真实的 MJ 高级区，但不能访问线上目录、更不能下单。
const imageModel = {
  id: 'midjourney-v8.2', label: 'Midjourney V8.2', provider: 'local-test',
  attachmentKinds: ['image'], resultCount: 4,
  parameters: {
    aspectRatio: {
      type: 'select', label: '比例', default: '16:9',
      options: [{ value: '16:9', label: '16:9' }, { value: '1:1', label: '1:1' }],
    },
    speedMode: {
      type: 'select', label: '生成速度', default: 'relaxed', channelProtocols: ['midjourney-api'],
      options: [{ value: 'relaxed', label: 'Relax' }, { value: 'fast', label: 'Fast' }],
    },
    hd: { type: 'boolean', label: '原生高清', default: false },
    stylize: { type: 'range', label: '风格化', default: 100, min: 0, max: 1000, step: 10 },
    chaos: { type: 'range', label: '变化度', default: 0, min: 0, max: 100, step: 1 },
    seed: { type: 'number', label: '随机种子', default: '', min: 0, max: 4294967295, step: 1 },
    style: {
      type: 'select', label: '风格模式', default: 'default',
      options: [{ value: 'default', label: '默认' }, { value: 'raw', label: 'Raw' }],
    },
    draft: { type: 'boolean', label: '草图模式', default: false },
    referenceMode: {
      type: 'select', label: '参考图用途', default: 'image', channelProtocols: ['legnext'],
      options: [{ value: 'image', label: '图片提示' }, { value: 'style', label: '风格参考' }],
    },
  },
}
// 模型选择器必须保留多版本与 NIJI；不能把同一家族折叠成一个“最新”。
const nijiModel = {
  ...imageModel, id: 'niji-v7', label: 'NIJI V7',
  // 故意模拟一次目录 schema 漂移：数值范围收窄、同名字段换类型，锁住模型切换清理。
  parameters: {
    ...imageModel.parameters,
    stylize: { ...imageModel.parameters.stylize, max: 200 },
    hd: {
      type: 'select', label: '高清策略', default: 'auto',
      options: [{ value: 'auto', label: '自动' }, { value: 'detail', label: '细节优先' }],
    },
  },
}
const plainModel = {
  id: 'plain-image', label: '普通单图', provider: 'local-test',
  attachmentKinds: ['image'], resultCount: 1,
  parameters: {
    aspectRatio: imageModel.parameters.aspectRatio,
    imageSize: {
      type: 'select', label: '尺寸', default: '1K',
      options: [{ value: '1K', label: '1K' }, { value: '2K', label: '2K' }],
    },
    quality: {
      type: 'select', label: '质量', default: 'auto',
      options: ['auto', 'low', 'medium', 'high'].map((value) => ({ value, label: value })),
    },
  },
}
const seedreamModel = {
  id: 'seedream-local', label: 'Seedream Local', provider: 'local-test',
  attachmentKinds: ['image'], resultCount: 1,
  parameters: {
    size: {
      type: 'select', label: '清晰度', default: '2K',
      options: [{ value: '1K', label: '1K' }, { value: '2K', label: '2K' }, { value: '4K', label: '4K' }],
    },
    sequentialImageGeneration: {
      type: 'select', label: '输出方式', default: 'disabled',
      options: [{ value: 'disabled', label: '单图' }, { value: 'auto', label: '组图' }],
    },
    maxImages: { type: 'range', label: '最多输出张数', default: 4, min: 2, max: 15, step: 1 },
    webSearch: { type: 'boolean', label: '联网搜索', default: false },
  },
}
const imageModels = [
  imageModel,
  { ...imageModel, id: 'midjourney-v8.1', label: 'Midjourney V8.1' },
  { ...imageModel, id: 'midjourney-v7', label: 'Midjourney V7' },
  nijiModel,
  plainModel,
  seedreamModel,
]
const imageModelIds = imageModels.map((m) => m.id)
const mjModelIds = imageModelIds.filter((id) => id.startsWith('midjourney-') || id.startsWith('niji-'))
const modelPoints = Object.fromEntries(imageModelIds.map((id, i) => [id, 2 + i]))
const videoBase = {
  provider: 'local-test', billingType: 'per_second', pointRate: 1, fixedPoints: null,
  modes: ['text', 'first_frame'], durations: [4, 6, 8], aspectRatios: ['16:9'], resolutions: ['720p'],
  maxReferenceImages: 1, maxReferenceVideos: 0, maxReferenceAudios: 0,
  defaults: { durationSeconds: 8, aspectRatio: '16:9', resolution: '720p', webSearch: false },
}
const seededVideoModel = {
  ...videoBase, id: 'seeded-video-local', label: 'Veo Seed Local', seedRange: { min: 0, max: 99 },
  capabilities: { seed: true, negativePrompt: true, webSearch: false, autoDuration: false },
}
const autoVideoModel = {
  ...videoBase, id: 'auto-video-local', label: 'Seedance Auto Local',
  capabilities: { seed: false, negativePrompt: false, webSearch: true, autoDuration: true },
}
const imageOperations = [{
  id: 'diffusion', label: '文生图', resultType: 'image', points: 6, source: 'none',
  promptRequired: true, attachments: null, mask: false, maskOptional: false, canvas: false,
  parameters: {}, enabled: true,
}, {
  id: 'upscale', label: '高清放大', resultType: 'image', points: 9, source: 'job',
  promptRequired: false, attachments: null, mask: false, maskOptional: false, canvas: false,
  parameters: { type: { type: 'enum', values: [0, 1], default: 0 } }, enabled: true,
}]
const gateway = createHttpServer((req, res) => {
  const path = String(req.url ?? '').split('?')[0]!
  if (path === '/v1/images/jobs' && req.method === 'POST') {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('latin1')
      const plain = body.includes(String.fromCharCode(13, 10, 13, 10) + plainModel.id)
      const operation = body.includes('name="operation"') &&
        body.includes(String.fromCharCode(13, 10, 13, 10) + 'upscale')
      if (operation) operationSubmitBody = body
      else if (plain) plainSubmitBody = body
      else styleSubmitBody = body
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ id: operation ? 'upscale-job' : plain ? 'plain-job' : 'style-job', status: 'queued' }))
    })
    return
  }
  if (path.startsWith('/candidate-files/')) {
    const hits = (gatewayCandidateHits.get(path) ?? 0) + 1
    gatewayCandidateHits.set(path, hits)
    // 第三张前两发 503，第三发成功：验证只重试无副作用的下载，不重建任务。
    if (path.endsWith('/30.png') && hits < 3) {
      res.statusCode = 503
      res.setHeader('content-type', 'application/json; charset=utf-8')
      return res.end(JSON.stringify({ error: 'temporary candidate CDN error' }))
    }
    const body = gatewayCandidateFiles.get(path)
    if (!body) { res.statusCode = 404; return res.end('not ready') }
    res.setHeader('content-type', 'image/png')
    return res.end(body)
  }
  res.setHeader('content-type', 'application/json; charset=utf-8')
  if (path === '/v1/images/jobs/candidate-job') {
    gatewayJobGets++
    return res.end(JSON.stringify({
      id: 'candidate-job', status: 'completed', resultCount: 4,
      pricing: { chargedPoints: 23 },
      results: [10, 20, 30, 40].map((index) => ({
        index, imageUrl: `/candidate-files/${index}.png`, mimeType: 'image/png',
        // 故意不给可信尺寸；落盘后应以 ffprobe 的 320x180 为准。
        width: 0, height: 0, size: '', availableActions: ['upscale'], actionable: true,
      })),
      operation: 'diffusion', actionExpiresAt: Date.now() + 10 * 60_000,
    }))
  }
  if (path === '/v1/images/jobs/partial-job') {
    return res.end(JSON.stringify({
      id: 'partial-job', status: 'completed', resultCount: 4, pricing: { chargedPoints: 11 },
      results: [
        { index: 10, imageUrl: '/missing/10.png', mimeType: 'image/png' },
        { index: 20, imageUrl: '/candidate-files/20.png', mimeType: 'image/png' },
      ],
    }))
  }
  if (path === '/v1/images/jobs/style-job') {
    return res.end(JSON.stringify({
      id: 'style-job', status: 'completed', resultCount: 4, pricing: { chargedPoints: 19 },
      results: [10, 20, 30, 40].map((index) => ({
        index, imageUrl: `/candidate-files/${index}.png`, mimeType: 'image/png', width: 320, height: 180,
      })),
    }))
  }
  if (path === '/v1/images/jobs/plain-job') {
    return res.end(JSON.stringify({
      id: 'plain-job', status: 'completed', resultCount: 1, pricing: { chargedPoints: 3 },
      results: [{
        index: 0, imageUrl: '/candidate-files/10.png', mimeType: 'image/png', width: 320, height: 180,
      }],
    }))
  }
  if (path === '/v1/images/jobs/upscale-job') {
    return res.end(JSON.stringify({
      id: 'upscale-job', status: 'completed', operation: 'upscale',
      operationParameters: { type: 1 }, source: { jobId: 'candidate-job', resultIndex: 20 },
      pricing: { chargedPoints: 9 }, actionExpiresAt: Date.now() + 10 * 60_000,
      results: [{
        index: 0, imageUrl: '/candidate-files/20.png', mimeType: 'image/png',
        width: 320, height: 180, availableActions: ['upscale'], actionable: true,
      }],
    }))
  }
  if (path === '/v1/images/models') return res.end(JSON.stringify({ default: imageModel.id,
    items: imageModels.map((m) => urlReferencesEnabled && 'referenceMode' in m.parameters
      ? { ...m, parameters: { ...m.parameters, referenceMode: { ...m.parameters.referenceMode,
        channelProtocols: ['legnext', 'midjourney-api'] } } } : m),
  }))
  if (path === '/v1/videos/models') return res.end(JSON.stringify({ items: [seededVideoModel, autoVideoModel] }))
  if (path === '/v1/images/operations') return res.end(JSON.stringify({ items: imageOperations }))
  if (path === '/v1/images/channels') {
    return res.end(JSON.stringify({ items: [{
      id: 'midjourney_api', label: 'Midjourney API', models: mjModelIds,
      modelPoints: Object.fromEntries(mjModelIds.map((id, i) => [id, 2 + i])), weight: 1, available: true, status: 'ok',
      defaultSpeedMode: 'relaxed', speedModes: ['relaxed', 'fast'],
      pointsBySpeed: { relaxed: 2, fast: 3 }, hdPointsBySpeed: { fast: 4.5 }, billingUnit: 'task',
      protocol: 'midjourney-api', supportsEdits: false,
      supportsReferenceImages: urlReferencesEnabled,
    }, {
      id: 'legnext', label: 'Legnext', models: mjModelIds,
      modelPoints: Object.fromEntries(mjModelIds.map((id, i) => [id, 6 + i])), weight: 1, available: true, status: 'ok',
      protocol: 'legnext', supportsEdits: true,
      supportsAdvancedOperations: true,
    }, {
      id: 'plain_channel', label: '普通图片渠道', models: [plainModel.id],
      modelPoints: { [plainModel.id]: 3 }, weight: 1, available: true, status: 'ok',
      protocol: 'plain', supportsEdits: true,
    }, {
      id: 'seedream_channel', label: 'Seedream 图片渠道', models: [seedreamModel.id],
      modelPoints: { [seedreamModel.id]: 5 }, weight: 1, available: true, status: 'ok',
      protocol: 'ark', supportsEdits: true,
    }] }))
  }
  res.statusCode = 404
  res.end(JSON.stringify({ error: 'local test route not found' }))
})
await new Promise<void>((resolve) => gateway.listen(GATEWAY_PORT, '127.0.0.1', resolve))

const { config, paths } = await import('../src/config.ts')
const { artifactCandidates, artifacts, assets, canvases, db, edges, films, nodes, officialStyles, sessions, shots, users } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const { mediaDownloadName } = await import('../src/domain/media.ts')
const { nodeInputs, runNode } = await import('../src/domain/run.ts')
const { fitReference } = await import('../src/pipeline/assemble.ts')

let bad = 0
const ok = (label: string, pass: boolean, detail = '') => {
  console.log(`${pass ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!pass) bad++
}

const sub = 'card-media-check-owner'
users.upsert({ sub, username: 'card-media-check', name: '卡片媒体测试', picture: '' }, 'card-media-check')
const sid = sessions.create(sub)
const film = films.create({ title: '卡片媒体回归', ownerSub: sub })

// 1. 删除和撤销：节点、边、所有版本的图/片绑定一起回来。
const source = nodes.create(film.id, { type: 'video', name: '可撤销视频卡' })
const downstream = nodes.create(film.id, { type: 'video-clip', name: '撤销测试成片' })
const image = artifacts.create({
  nodeId: source.id, filmId: film.id, kind: 'image', model: 'test', prompt: '', params: {},
})
const video = artifacts.create({
  nodeId: source.id, filmId: film.id, kind: 'video', tier: 'draft', model: 'test', prompt: '', params: {},
})
artifacts.patch(image.id, { status: 'completed', path: `films/${film.id}/undo.png`, points: 0 })
artifacts.patch(video.id, { status: 'completed', path: `films/${film.id}/undo.mp4`, points: 0 })
edges.create(film.id, { sourceId: source.id, targetId: downstream.id })

const undo = applyOps(film.id, [{ op: 'removeNode', id: source.id }])
ok('删卡后节点消失，产物文件记录保留',
  nodes.get(source.id) === null && artifacts.get(image.id) !== null && artifacts.get(video.id) !== null)
ok('删卡后产物绑定暂时置空',
  artifacts.get(image.id)?.nodeId === null && artifacts.get(video.id)?.nodeId === null)
const redo = applyOps(film.id, undo)
ok('Ctrl+Z 恢复原节点', nodes.get(source.id)?.name === '可撤销视频卡')
ok('Ctrl+Z 恢复全部图片/视频产物绑定',
  artifacts.forNode(source.id).map((a) => a.id).sort().join(',') === [image.id, video.id].sort().join(','))
ok('Ctrl+Z 恢复原连线', edges.incoming(downstream.id).some((e) => e.sourceId === source.id))
const secondUndo = applyOps(film.id, redo)
applyOps(film.id, secondUndo)
ok('Ctrl+Y 后再次 Ctrl+Z 仍恢复产物', artifacts.forNode(source.id).length === 2)

// 2. 单卡下载名：卡名是主名，扩展名永远取真实文件。
ok('视频下载名取卡名并替换伪扩展名',
  mediaDownloadName('视频卡:/A?.mov', 'hash.mp4') === '视频卡_A_.mp4')
ok('图片下载名取卡名并清理禁字符',
  mediaDownloadName('海报 | 正稿.png', 'hash.webp') === '海报 _ 正稿.webp')
ok('下载名避开系统保留字', mediaDownloadName('CON', 'hash.jpg') === '_CON.jpg')

// 3. 四候选：一条 Artifact、一次计费；索引是上游身份，下载编号仍固定为 01–04。
const candidateFilm = films.create({
  title: 'MJ 四候选浏览器回归', ownerSub: sub, imageModel: imageModel.id, aspectRatio: '16:9',
})
const candidateCanvas = canvases.defaultId(candidateFilm.id)
const featureCanvas = canvases.create(candidateFilm.id, 'API 能力回归')
const candidateNode = nodes.create(candidateFilm.id, {
  type: 'image', name: '猫咪卡:/主视觉?.png', x: 360, y: 260, w: 320, h: 180,
  params: { model: imageModel.id, prompt: '四只不同姿态的猫', aspectRatio: '16:9' },
})
const groupedImageNode = nodes.create(candidateFilm.id, {
  canvasId: featureCanvas.id, type: 'image', name: '原生组图卡', x: 360, y: 260, w: 320, h: 180,
  params: { model: seedreamModel.id, prompt: '连续动作设计', aspectRatio: '16:9' },
})
const advancedVideoNode = nodes.create(candidateFilm.id, {
  canvasId: featureCanvas.id, type: 'video', name: '视频高级能力卡', x: 900, y: 260, w: 320, h: 180,
  params: { model: seededVideoModel.id, prompt: '镜头缓慢推进', aspectRatio: '16:9', durationSeconds: 8 },
})
await mkdir(paths.film(candidateFilm.id), { recursive: true })
const candidateRows: { index: number; path: string; mimeType: string; width: number; height: number; size: string }[] = []
for (const [position, color] of ['red', 'blue', 'green', 'yellow'].entries()) {
  const full = `${paths.film(candidateFilm.id)}/candidate-${position + 1}.png`
  await run('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180`, '-frames:v', '1', full,
  ])
  candidateRows.push({
    // 故意不用 0/1/2/3，锁住“下载序号不能拿上游 index + 1”这一条。
    index: (position + 1) * 10, path: relative(config.dataDir, full), mimeType: 'image/png',
    width: 320, height: 180, size: '320x180',
  })
}
for (const row of candidateRows) {
  gatewayCandidateFiles.set(`/candidate-files/${row.index}.png`, await readFile(`${config.dataDir}/${row.path}`))
}
const stylePreset = officialStyles.create({
  name: '霓虹胶片', category: '电影感', description: '用于验证 MJ / NIJI 官方风格二级选择器',
  prompt: '霓虹胶片，高反差电影光影', coverPath: candidateRows[3]!.path, tags: ['霓虹', '胶片'],
})

const pipelineFilm = films.create({ title: '四候选收件回归', ownerSub: sub, imageModel: imageModel.id })
const pipelineNode = nodes.create(pipelineFilm.id, { type: 'image', name: '收件卡' })
const pipelineArtifact = artifacts.create({
  nodeId: pipelineNode.id, filmId: pipelineFilm.id, kind: 'image', model: imageModel.id,
  prompt: '收四张', params: {},
})
artifacts.patch(pipelineArtifact.id, { status: 'running', jobId: 'candidate-job' })
const { collectOne } = await import('../src/pipeline/generate.ts')
const collectedCandidates = await collectOne(pipelineArtifact.id, {}, 5000)
const collectedRows = artifactCandidates(collectedCandidates)
ok('完成任务回包一次收成四个本地候选，不重复建任务',
  collectedCandidates.status === 'completed' && collectedRows.length === 4 && gatewayJobGets === 1 &&
  artifacts.forNode(pipelineNode.id).length === 1)
ok('候选下载失败只重试 GET，第三次成功', gatewayCandidateHits.get('/candidate-files/30.png') === 3)
ok('四候选共享一次点数并按落盘文件探测真实尺寸',
  collectedCandidates.points === 23 && collectedRows.every((c) => c.width === 320 && c.height === 180 && c.size === '320x180'))
ok('四个候选文件全部落盘', collectedRows.every((c) => existsSync(`${config.dataDir}/${c.path}`)))

const partialNode = nodes.create(pipelineFilm.id, { type: 'image', name: '残批收件卡' })
const partialArtifact = artifacts.create({
  nodeId: partialNode.id, filmId: pipelineFilm.id, kind: 'image', model: imageModel.id,
  prompt: '只回来一部分', params: {},
})
artifacts.patch(partialArtifact.id, { status: 'running', jobId: 'partial-job' })
const collectedPartial = await collectOne(partialArtifact.id, {}, 5000)
const partialRows = artifactCandidates(collectedPartial)
ok('上游少回候选时保留已成功文件且不重建任务',
  collectedPartial.status === 'completed' && partialRows.length === 1 && partialRows[0]?.index === 20)
ok('残批元数据分清上游缺失与下载失败',
  collectedPartial.params.candidateResultCount === 4 &&
  collectedPartial.params.candidateReceivedCount === 2 &&
  collectedPartial.params.candidateSavedCount === 1 &&
  collectedPartial.params.candidateMissingCount === 2 &&
  Array.isArray(collectedPartial.params.candidateDownloadErrors) &&
  collectedPartial.params.candidateDownloadErrors.length === 1)

const candidateArtifact = artifacts.create({
  nodeId: candidateNode.id, filmId: candidateFilm.id, kind: 'image', model: imageModel.id,
  prompt: '四只不同姿态的猫',
  params: {
    candidates: candidateRows.map((row) => ({ ...row, availableActions: ['upscale'], actionable: true })),
    selectedCandidate: 10, candidateResultCount: 4, channel: 'legnext',
    operation: 'diffusion', actionExpiresAt: Date.now() + 10 * 60_000,
  },
})
artifacts.patch(candidateArtifact.id, {
  status: 'completed', jobId: 'candidate-job', path: candidateRows[0]!.path, points: 17, error: null,
})

const beforeCandidateSelect = artifacts.get(candidateArtifact.id)!
const switchedCandidate = artifacts.selectCandidate(candidateArtifact.id, 30)
const refreshedCandidate = artifacts.get(candidateArtifact.id)!
ok('切主图不增加 Artifact 或 variant',
  artifacts.forNode(candidateNode.id).length === 1 && switchedCandidate.variant === beforeCandidateSelect.variant)
ok('切主图不改变 points / selected',
  switchedCandidate.points === beforeCandidateSelect.points && switchedCandidate.selected === beforeCandidateSelect.selected)
ok('切主图后重新读取仍保持选择',
  refreshedCandidate.path === candidateRows[2]!.path && refreshedCandidate.params.selectedCandidate === 30)
ok('四候选解析按上游 index 排序且不拆计费',
  artifactCandidates(refreshedCandidate).map((c) => c.index).join(',') === '10,20,30,40' &&
  refreshedCandidate.points === 17)

// 绑定镜头读取的是 selected artifact 的实时 path；资产定妆照则会把 refImages 内的旧主图替换掉。
const boundShot = shots.create(candidateFilm.id, { plotDescription: '候选引用同步' })
const shotCandidate = artifacts.create({
  shotId: boundShot.id, filmId: candidateFilm.id, kind: 'image', model: imageModel.id, prompt: '',
  params: { candidates: candidateRows, selectedCandidate: 10, candidateResultCount: 4 },
})
artifacts.patch(shotCandidate.id, { status: 'completed', path: candidateRows[0]!.path, points: 0 })
artifacts.select(shotCandidate.id)
artifacts.selectCandidate(shotCandidate.id, 30)
ok('绑定镜头切主图后下游读取立即跟随新候选',
  artifacts.selected(boundShot.id, 'image', null)?.path === candidateRows[2]!.path)

const portraitAsset = assets.create({
  kind: 'character', name: '候选同步角色',
  refImages: ['manual/left-anchor.png', candidateRows[0]!.path, 'manual/right-anchor.png'], ownerSub: sub,
})
const portraitCandidate = artifacts.create({
  assetId: portraitAsset.id, kind: 'image', model: imageModel.id, prompt: '',
  params: { candidates: candidateRows, selectedCandidate: 10, candidateResultCount: 4 },
})
artifacts.patch(portraitCandidate.id, { status: 'completed', path: candidateRows[0]!.path, points: 0 })
artifacts.selectCandidate(portraitCandidate.id, 30)
ok('定妆照切主图同步替换资产参考图且不打乱素材顺序',
  assets.get(portraitAsset.id)?.refImages.join(',') ===
    ['manual/left-anchor.png', candidateRows[2]!.path, 'manual/right-anchor.png'].join(','))

const badJsonNode = nodes.create(pipelineFilm.id, { type: 'image', name: '历史坏参数' })
const badJsonArtifact = artifacts.create({
  nodeId: badJsonNode.id, filmId: pipelineFilm.id, kind: 'image', model: 'legacy', prompt: '', params: {},
})
artifacts.patch(badJsonArtifact.id, { status: 'completed', path: 'legacy/bad-json.png', points: 0 })
db.prepare('UPDATE artifacts SET params=? WHERE id=?').run('{bad-json', badJsonArtifact.id)
ok('历史非法 params 不会让下载路径反查崩溃', artifacts.byPath('legacy/bad-json.png')?.id === badJsonArtifact.id)
db.prepare('UPDATE artifacts SET params=? WHERE id=?').run('{}', badJsonArtifact.id)
// 浏览器回归从第一张开始，随后会再通过真实 API 切一次。
artifacts.selectCandidate(candidateArtifact.id, 10)

// 4. 两张成片卡：同一批边也按传入先后严格排序，各自输出到不同文件。
await mkdir(paths.film(film.id), { recursive: true })
const red = `${paths.film(film.id)}/red.mp4`
const blue = `${paths.film(film.id)}/blue.mp4`
for (const [file, color] of [[red, 'red'], [blue, 'blue']] as const) {
  await run('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=64x64:d=0.6:r=10`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file,
  ])
}
const redNode = nodes.create(film.id, {
  type: 'upload', name: '红片段', params: { path: relative(config.dataDir, red) },
})
const blueNode = nodes.create(film.id, {
  type: 'upload', name: '蓝片段', params: { path: relative(config.dataDir, blue) },
})
const clipA = nodes.create(film.id, { type: 'video-clip', name: '红后蓝' })
const clipB = nodes.create(film.id, { type: 'video-clip', name: '蓝后红' })
applyOps(film.id, [
  { op: 'addEdge', edge: { sourceId: redNode.id, targetId: clipA.id } },
  { op: 'addEdge', edge: { sourceId: blueNode.id, targetId: clipA.id } },
  { op: 'addEdge', edge: { sourceId: blueNode.id, targetId: clipB.id } },
  { op: 'addEdge', edge: { sourceId: redNode.id, targetId: clipB.id } },
])
ok('一个项目可保留多张成片卡',
  nodes.list(film.id).filter((n) => n.type === 'video-clip').length >= 2)
ok('每张卡保留自己的组合与顺序',
  nodeInputs(clipA.id).map((u) => u.node.name).join(',') === '红片段,蓝片段' &&
  nodeInputs(clipB.id).map((u) => u.node.name).join(',') === '蓝片段,红片段')
const times = edges.incoming(clipA.id).map((e) => e.createdAt).sort((a, b) => a - b)
ok('同批入边时间严格递增', times.length === 2 && times[0]! < times[1]!)

const [madeA, madeB] = await Promise.all([runNode(clipA.id), runNode(clipB.id)])
const outA = String(nodes.get(clipA.id)?.data.output ?? '')
const outB = String(nodes.get(clipB.id)?.data.output ?? '')
ok('两张成片卡都完成', madeA.status === 'done' && madeB.status === 'done')
ok('两张成片卡输出互不覆盖', outA !== outB && existsSync(`${config.dataDir}/${outA}`) && existsSync(`${config.dataDir}/${outB}`))
if (outA && outB) {
  const [bufA, bufB] = await Promise.all([readFile(`${config.dataDir}/${outA}`), readFile(`${config.dataDir}/${outB}`)])
  ok('相反顺序得到不同成片内容',
    createHash('sha256').update(bufA).digest('hex') !== createHash('sha256').update(bufB).digest('hex'))
}

const empty = nodes.create(film.id, { type: 'video-clip', name: '尚未组合' })
const emptyRun = await runNode(empty.id)
ok('手建空成片卡不会偷拼全项目',
  emptyRun.status === 'failed' && String(emptyRun.message).includes('上游没有任何视频节点'))

// 浏览器传卡名 → /media 响应头；把 helper、路由参数和 Content-Disposition 串成一条验。
await import('../src/server.ts')
const base = `http://127.0.0.1:${PORT}`
for (let i = 0; i < 30; i++) {
  try {
    await fetch(base + '/', { redirect: 'manual' })
    break
  } catch {
    if (i === 29) throw new Error('下载响应头测试服务没有启动')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}
const mediaPath = outA.split('/').map(encodeURIComponent).join('/')
const response = await fetch(
  `${base}/media/${mediaPath}?download=1&name=${encodeURIComponent('交付:/A?.mov')}`,
  { headers: { cookie: `pop_sid=${sid}` } },
)
const disposition = response.headers.get('content-disposition') ?? ''
await response.arrayBuffer()
const encodedName = disposition.split("filename*=UTF-8''")[1] ?? ''
ok('下载响应头使用卡名并保留真实扩展名',
  response.status === 200 && decodeURIComponent(encodedName) === '交付_A_.mp4', disposition)

const candidateDownloadNames: string[] = []
for (const row of candidateRows) {
  const path = row.path.split('/').map(encodeURIComponent).join('/')
  const got = await fetch(
    `${base}/media/${path}?download=1&name=${encodeURIComponent(candidateNode.name)}`,
    { headers: { cookie: `pop_sid=${sid}` } },
  )
  const cd = got.headers.get('content-disposition') ?? ''
  await got.arrayBuffer()
  const encoded = cd.split("filename*=UTF-8''")[1] ?? ''
  candidateDownloadNames.push(decodeURIComponent(encoded))
}
ok('四候选下载名跟随卡名并固定编号 01–04',
  candidateDownloadNames.join(',') === [1, 2, 3, 4]
    .map((n) => `猫咪卡_主视觉_-${String(n).padStart(2, '0')}.png`).join(','),
  candidateDownloadNames.join(', '))

// 5. 隔离浏览器：主界面、四图展开、切主图、次级设置、动画、窄屏与触屏。
const candidateUrl = `${base}/canvas?film=${candidateFilm.id}&canvas=${candidateCanvas}`
const featureUrl = `${base}/canvas?film=${candidateFilm.id}&canvas=${featureCanvas.id}`
const nodeSel = `.node[data-id=\"${candidateNode.id}\"]`
let shootPort = 9433
async function browserCheck(label: string, name: string, args: string[], expected: string[], url = candidateUrl) {
  const shot = `${DIR}/${name}.png`
  try {
    const { stdout, stderr } = await run('node', ['scripts/shoot.ts', url, shot,
      '--cookie', `pop_sid=${sid}`, '--wait', '1800', '--click', '#welcome .btn', ...args], {
      cwd: process.cwd(), maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, SHOOT_PORT: String(shootPort++) },
    })
    const text = stdout + stderr
    const missing = expected.filter((part) => !text.includes(part))
    const clean = text.includes('控制台干净')
    const pass = !missing.length && clean
    ok(label, pass, pass ? '' :
      `缺少断言 ${JSON.stringify(missing)}${clean ? '' : '；控制台不干净'}\n${text.slice(-1800)}`)
  } catch (err) {
    const detail = err && typeof err === 'object'
      ? String((err as { stdout?: string }).stdout ?? '') + String((err as { stderr?: string }).stderr ?? '')
      : ''
    ok(label, false, (detail || (err instanceof Error ? err.message : String(err))).slice(-3000))
  }
}

await browserCheck('四候选摊开后保持 2×2 视觉布局与四套常驻操作', 'candidate-expanded', [
  '--w', '1440', '--h', '1000',
  '--step', `tap ${nodeSel} .cand-layer.current>.n-thumb`,
  '--step', `ctrl-wheel ${nodeSel} .cand-layer.current>.n-thumb@0,900`,
  '--step', `tap ${nodeSel} .cand-count`,
  '--step', `eval JSON.stringify((()=>{const h=document.querySelector('${nodeSel}');const rs=[...h.querySelectorAll('.cand-layer')].map(x=>x.getBoundingClientRect()),t=document.querySelector('#titles [data-id="${candidateNode.id}"]');return {tag:'candidate-grid',open:h.classList.contains('cand-open'),rows:new Set(rs.map(r=>Math.round(r.top))).size,cols:new Set(rs.map(r=>Math.round(r.left))).size,actions:[...h.querySelectorAll('.cand-actions')].filter(x=>getComputedStyle(x).visibility==='visible').length,nbar:getComputedStyle(document.querySelector('#nbar')).display,gbar:getComputedStyle(document.querySelector('#gbar')).display,title:t&&getComputedStyle(t).display}})())`,
], [
  '"tag":"candidate-grid"', '"open":true', '"rows":2', '"cols":2', '"actions":4',
  '"nbar":"none"', '"gbar":"none"', '"title":"none"',
])

await browserCheck('桌面端四候选展开、拖拽隔离、切主图和高级区均可操作', 'candidate-desktop', [
  '--w', '1440', '--h', '1000',
  '--step', `tap ${nodeSel} .cand-layer.current>.n-thumb`,
  '--step', `ctrl-wheel ${nodeSel} .cand-layer.current>.n-thumb@0,900`,
  '--step', `tap ${nodeSel} .cand-count`,
  '--step', `eval JSON.stringify((()=>{const h=document.querySelector('${nodeSel}');window.__candidateZ=h.style.zIndex;const a=[...h.querySelectorAll('.cand-actions')],l=h.querySelector('.cand-layer'),b=h.querySelector('.cand-actions button');return {tag:'candidate-open',open:h.querySelector('.cand-stack').classList.contains('open'),layers:h.querySelectorAll('.cand-layer').length,visibleActions:a.filter(x=>getComputedStyle(x).visibility==='visible'&&getComputedStyle(x).opacity==='1').length,transforms:new Set([...h.querySelectorAll('.cand-layer')].map(x=>getComputedStyle(x).transform)).size,transition:getComputedStyle(l).transitionDuration,radius:getComputedStyle(l).borderRadius,actionHeight:getComputedStyle(b).height,actionGap:getComputedStyle(a[0]).gap}})())`,
  '--step', 'key Escape',
  '--step', "eval JSON.stringify({tag:'candidate-escape',open:!!document.querySelector('.cand-stack.open')})",
  '--step', 'tap 80,500',
  '--step', "eval JSON.stringify({tag:'candidate-blank',open:!!document.querySelector('.cand-stack.open'),actions:[...document.querySelectorAll('.cand-actions')].filter(x=>getComputedStyle(x).visibility==='visible').length})",
  '--step', `tap ${nodeSel} .cand-count`,
  '--step', `eval JSON.stringify((()=>{const b=document.querySelector('${nodeSel} .cand-layer:not(.current) button[data-act=\"cand-select\"]');const r=b.getBoundingClientRect();const h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {tag:'select-hit',clickable:h===b||b.contains(h)}})())`,
  '--step', `eval (()=>{const h=document.querySelector('${nodeSel}');window.__candidateXY=h.style.left+'|'+h.style.top;return 'drag-before'})()`,
  '--step', `drag ${nodeSel} .cand-download@70,35`,
  '--step', `eval JSON.stringify((()=>{const h=document.querySelector('${nodeSel}');return {tag:'drag-safe',same:window.__candidateXY===h.style.left+'|'+h.style.top}})())`,
  '--step', `tap ${nodeSel} .cand-layer:not(.current) button[data-act=\"cand-select\"]`,
  '--step', `eval JSON.stringify((()=>{const h=document.querySelector('${nodeSel}');return {tag:'selected',current:h.querySelectorAll('.cand-layer.current').length,src:h.querySelector('.cand-layer.current img').src}})())`,
  '--step', `tap ${nodeSel} .cand-layer.current button[data-act=\"cand-toggle\"]`,
  '--step', `eval JSON.stringify((()=>{const h=document.querySelector('${nodeSel}'),t=document.querySelector('#titles [data-id="${candidateNode.id}"]');return {tag:'collapsed-layer',open:h.classList.contains('cand-open'),inline:h.style.zIndex,restored:h.style.zIndex===window.__candidateZ,nbar:getComputedStyle(document.querySelector('#nbar')).display,gbar:getComputedStyle(document.querySelector('#gbar')).display,title:t&&getComputedStyle(t).display}})())`,
  '--step', `drag ${nodeSel} .cand-layer.current>.n-thumb@0,-420`,
  '--step', `eval JSON.stringify({tag:'special-top',buttons:[...document.querySelectorAll('#gbar .g-top button')].map(x=>x.textContent.trim())})`,
  '--step', `tap #gbar button[data-pop=\"model\"]`,
  '--step', `eval JSON.stringify({tag:'model-picker',text:document.querySelector('#gpop').innerText})`,
  '--step', `tap #gbar button[data-pop=\"model\"]`,
  '--step', `tap #gbar button[data-pop=\"set\"]`,
  '--step', `eval JSON.stringify({tag:'fixed-settings',text:document.querySelector('#gpop').innerText,quality:document.querySelector('#gpop').innerText.includes('清晰度')})`,
  '--step', "eval JSON.stringify({tag:'fixed-readonly',buttons:document.querySelectorAll('#gpop .grp.fixed button').length,readonly:document.querySelectorAll('#gpop .grp.fixed [aria-readonly=\\\"true\\\"]').length})",
  '--step', `tap #gbar button[data-pop=\"set\"]`,
  '--step', `tap #gbar button[data-act=\"model-ref\"]`,
  '--step', `eval JSON.stringify({tag:'reference-secondary',open:document.querySelector('#refbar').style.display,text:document.querySelector('#refbar').innerText})`,
  '--step', `tap #refbar [data-act=\"back\"]`,
  '--step', `tap #gbar button[data-act=\"style-ref\"]`,
  '--step', `eval JSON.stringify({tag:'style-secondary',open:document.querySelector('#dlg').open,title:document.querySelector('#dlgT').innerText,items:document.querySelectorAll('#dlgB .slib-card').length})`,
  '--step', `tap #dlgB .slib-card`,
  '--step', `tap #dlgB .slib-apply`,
  '--step', `eval JSON.stringify((()=>{const n=data.graph.nodes.find(x=>x.id==='${candidateNode.id}');return {tag:'style-selected',mode:n.params.referenceMode,edge:data.graph.edges.some(e=>e.targetId===n.id&&data.graph.nodes.some(s=>s.id===e.sourceId&&s.data&&s.data.officialStyleId==='${stylePreset.id}'))}})())`,
  '--step', "eval JSON.stringify({tag:'style-role',titles:[...document.querySelectorAll('#gbar .g-up .u')].map(x=>x.title)})",
  '--step', `tap #gbar button[data-act=\"adv\"]`,
  '--step', `eval JSON.stringify((()=>{const w=document.querySelector('#gbar .g-adv-wrap'),input=w.querySelector('select,input[type=number]'),range=w.querySelector('.g-adv-row.range'),toggle=w.querySelector('.g-adv-row.switch');return {tag:'advanced',open:w.classList.contains('open'),rows:w.querySelectorAll('.g-adv-row').length,height:Math.round(w.getBoundingClientRect().height),transition:getComputedStyle(w).transitionDuration,inputWidth:input&&getComputedStyle(input).width,rangeHeight:range&&Math.round(range.getBoundingClientRect().height),switchHeight:toggle&&Math.round(toggle.getBoundingClientRect().height),labels:w.innerText}})())`,
  '--step', `eval JSON.stringify((()=>{const b=document.querySelector('#gbar .g-adv-switch');const r=b.getBoundingClientRect();const h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {tag:'switch-hit',clickable:h===b||b.contains(h)}})())`,
  '--step', 'tap #gbar .g-adv-switch',
  '--step', "eval (()=>{const e=document.querySelector('#gbar input[data-p=\\\"stylize\\\"]');e.value='250';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return JSON.stringify({tag:'range-live',value:e.closest('.g-adv-row').querySelector('.val').textContent})})()",
  '--step', 'wait 700',
  '--step', "eval (()=>{const e=document.querySelector('#gbar input[data-p=\\\"seed\\\"]');e.value='42';e.dispatchEvent(new Event('focusout',{bubbles:true}));return 'seed-set'})()",
  '--step', 'wait 700',
  '--step', "eval (()=>{const e=document.querySelector('#gbar select[data-p=\\\"style\\\"]');e.value='raw';e.dispatchEvent(new Event('change',{bubbles:true}));return 'style-set'})()",
  '--step', 'wait 700',
  '--step', `eval JSON.stringify({tag:'advanced-changed',dot:!!document.querySelector('#gbar .adv-dot'),open:document.querySelector('#gbar .g-adv-wrap').classList.contains('open')})`,
  '--step', "eval JSON.stringify((()=>{const p=nodeById(gbarId).params;return {tag:'advanced-values',hd:p.hd,stylize:p.stylize,seed:p.seed,style:p.style}})())",
  '--step', `eval (()=>{setParam('${candidateNode.id}','channel','legnext');return 'channel-set'})()`,
  '--step', 'wait 700',
  '--step', `tap #gbar button[data-pop="model"]`,
  '--step', `tap #gpop .m-row:nth-child(4)`,
  '--step', 'wait 700',
  '--step', "eval JSON.stringify((()=>{const n=nodeById(gbarId),w=document.querySelector('#gbar .g-adv-wrap');return {tag:'switch-niji',model:n.params.model,open:!!w&&w.classList.contains('open'),rows:w?w.querySelectorAll('.g-adv-row').length:0,hd:n.params.hd,stylize:n.params.stylize,seed:n.params.seed,style:n.params.style,referenceMode:n.params.referenceMode,channel:n.params.channel}})())",
  '--step', `tap #gbar button[data-pop="model"]`,
  '--step', `tap #gpop .m-row:nth-child(5)`,
  '--step', 'wait 700',
  '--step', "eval JSON.stringify((()=>{const n=nodeById(gbarId);return {tag:'switch-plain',model:n.params.model,advanced:!!document.querySelector('#gbar .g-adv-wrap'),openState:gAdvOpen.has(n.id),styleButton:!!document.querySelector('#gbar [data-act=\"style-ref\"]'),hd:n.params.hd,stylize:n.params.stylize,seed:n.params.seed,style:n.params.style,referenceMode:n.params.referenceMode,channel:n.params.channel,role:[...document.querySelectorAll('#gbar .g-up .u')].map(x=>x.title)}})())",
  // 前两次已经真实点过模型清单；回到首项用同一入口直调，避免浮层保留滚动位置影响射击脚本。
  '--step', `eval (()=>{setParam('${candidateNode.id}','model','${imageModel.id}');return 'model-back'})()`,
  '--step', 'wait 700',
  '--step', `eval JSON.stringify((()=>{const n=nodeById('${candidateNode.id}'),w=document.querySelector('#gbar .g-adv-wrap');return {tag:'switch-back-mj',found:!!n,model:n&&n.params.model,advanced:!!w,open:!!w&&w.classList.contains('open'),dom:!!document.querySelector('${nodeSel}'),canvas:canvasId,nodes:G().nodes.length}})())`,
  // 风格二级面板前面已真实挑过一次；这里仅恢复被模型切换按规则清掉的模式，供下单线测。
  '--step', `eval (()=>{setParam('${candidateNode.id}','referenceMode','style');return 'style-mode-back'})()`,
  '--step', 'wait 700',
  '--step', `eval JSON.stringify((()=>{const n=nodeById('${candidateNode.id}');return {tag:'style-restored',found:!!n,mode:n&&n.params.referenceMode,advancedOpen:n?gAdvOpen.has(n.id):false,dom:!!document.querySelector('${nodeSel}'),nodes:G().nodes.length}})())`,
], [
  '"tag":"candidate-open"', '"open":true', '"layers":4', '"visibleActions":4', '"transforms":4', '"transition":"0.3s',
  '"radius":"12px"', '"actionHeight":"36px"', '"actionGap":"8px"',
  '{"tag":"candidate-escape","open":true}',
  '{"tag":"candidate-blank","open":false,"actions":0}',
  '{"tag":"select-hit","clickable":true}',
  '"tag":"drag-safe"', '"same":true', '"tag":"selected"', 'candidate-2',
  '{"tag":"collapsed-layer","open":false', '"restored":true', '"nbar":"flex"', '"gbar":"flex"', '"title":"flex"',
  '{"tag":"special-top","buttons":["＋参考","风格"]}',
  '"tag":"model-picker"', 'Midjourney V8.2', '2 点/次（4张）',
  'Midjourney V8.1', 'Midjourney V7', 'NIJI V7',
  '"tag":"fixed-settings"', '分辨率\\n自适应', '生成数量\\n4张', '"quality":false',
  '{"tag":"fixed-readonly","buttons":0,"readonly":2}',
  '"tag":"reference-secondary"', '"open":"flex"', '从画布选择图片参考',
  '"tag":"style-secondary"', '"open":true', '"title":"风格库"', '"items":1',
  '{"tag":"style-selected","mode":"style","edge":true}',
  '"tag":"style-role"', '会作为风格参考附件送出',
  '"tag":"advanced"', '"rows":8', '"transition":"0.3s, 0.15s"', '"inputWidth":"444px"',
  '"rangeHeight":54', '"switchHeight":36', '生成速度', '风格化', '随机种子',
  '{"tag":"switch-hit","clickable":true}', '{"tag":"range-live","value":"250"}',
  '"tag":"advanced-changed"', '"dot":true',
  '{"tag":"advanced-values","hd":true,"stylize":250,"seed":42,"style":"raw"}',
  '"tag":"switch-niji"', '"model":"niji-v7"', '"open":true', '"rows":7', '"hd":null', '"stylize":null', '"seed":42', '"referenceMode":"style"', '"channel":"legnext"',
  '"tag":"switch-plain"', '"model":"plain-image"', '"advanced":false', '"openState":false', '"styleButton":false', '"referenceMode":null', '"channel":null', '样图不当参考图送',
  '"tag":"switch-back-mj"', '"found":true', '"model":"midjourney-v8.2"', '"advanced":true', '"open":false', '"dom":true',
  '"tag":"style-restored"', '"mode":"style"', '"advancedOpen":false',
])

await browserCheck('MJ/NIJI 候选按上游能力打开后续操作二级面板', 'candidate-operation-ui', [
  '--w', '1440', '--h', '1000',
  '--step', `tap ${nodeSel} .cand-layer.current>.n-thumb`,
  '--step', `ctrl-wheel ${nodeSel} .cand-layer.current>.n-thumb@0,900`,
  '--step', `tap ${nodeSel} .cand-count`,
  '--step', `tap ${nodeSel} .cand-layer.current button[data-act="cand-op"]`,
  '--step', "eval JSON.stringify({tag:'operation-list',open:document.querySelector('#iop').classList.contains('on'),rows:document.querySelectorAll('#iop [data-io-op]').length,text:document.querySelector('#iop').innerText})",
  '--step', 'tap #iop [data-io-op="upscale"]',
  '--step', "eval JSON.stringify({tag:'operation-detail',title:document.querySelector('#iop h2').innerText,selects:document.querySelectorAll('#iop [data-io-param]').length,text:document.querySelector('#iop').innerText})",
  '--step', 'tap #iop [data-io="close"]',
  '--step', "eval JSON.stringify({tag:'operation-closed',open:document.querySelector('#iop').classList.contains('on')})",
], [
  '"tag":"operation-list"', '"open":true', '"rows":1', '高清放大', '9 点',
  '"tag":"operation-detail"', '"title":"高清放大"', '"selects":1', '预计 9 点',
  '{"tag":"operation-closed","open":false}',
])

await browserCheck('API 新能力在旧图片/视频卡的次级界面按模型显隐并保持动画', 'api-capability-ui', [
  '--w', '1440', '--h', '1000',
  '--pre', `localStorage.setItem('popxtv.canvas.${candidateFilm.id}','${featureCanvas.id}')`,
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='原生组图卡');selN=new Set([n.id]);selE.clear();markSel();syncGbar();openPop('set',true);return JSON.stringify({tag:'group-options',text:document.querySelector('#gpop').innerText})})()",
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='原生组图卡');setParam(n.id,'imageCount','4');return 'group-count-set'})()",
  '--step', 'wait 700',
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='原生组图卡');gAdvOpen.add(n.id);setGbarHTML(n);syncGbar();const w=document.querySelector('#gbar .g-adv-wrap');return JSON.stringify({tag:'group-selected',label:document.querySelector('#gbar [data-pop=set]').innerText,advanced:w.innerText,rows:w.querySelectorAll('.g-adv-row').length,transition:getComputedStyle(w).transitionDuration})})()",
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='原生组图卡');setParam(n.id,'webSearch',true);return 'image-web-set'})()",
  '--step', 'wait 700',
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='原生组图卡');setParam(n.id,'model','plain-image');return 'image-model-switch'})()",
  '--step', 'wait 700',
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='原生组图卡'),fs=specOf(n).params;openPop('set',true);const q=[...document.querySelectorAll('#gpop .grp')].find(x=>x.querySelector('.lbl')?.innerText.startsWith('画质'));return JSON.stringify({tag:'image-switched',countVisible:fieldOn(n,fs.find(f=>f.key==='imageCount')),qualityVisible:fieldOn(n,fs.find(f=>f.key==='renderQuality')),qualitySelected:q?.querySelector('button.on')?.innerText,advanced:nodeAdvancedFields(n).map(f=>f.key),params:{imageCount:n.params.imageCount,webSearch:n.params.webSearch},text:document.querySelector('#gpop').innerText})})()",
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='视频高级能力卡');selN=new Set([n.id]);selE.clear();markSel();syncGbar();gAdvOpen.add(n.id);setGbarHTML(n);syncGbar();const w=document.querySelector('#gbar .g-adv-wrap'),s=w.querySelector('[data-p=seed]');return JSON.stringify({tag:'video-seeded',fields:nodeAdvancedFields(n).map(f=>f.key),min:s&&s.min,max:s&&s.max,labels:w.innerText,transition:getComputedStyle(w).transitionDuration})})()",
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='视频高级能力卡');setParam(n.id,'seed',0);setParam(n.id,'negativePrompt','不要模糊');return 'video-values-set'})()",
  '--step', 'wait 700',
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='视频高级能力卡');setParam(n.id,'model','auto-video-local');return 'video-model-switch'})()",
  '--step', 'wait 700',
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='视频高级能力卡');return JSON.stringify({tag:'video-auto-model',fields:nodeAdvancedFields(n).map(f=>f.key),seedControl:!!videoControl(n,'seed'),negativeControl:!!videoControl(n,'negativePrompt'),stale:{seed:n.params.seed,negativePrompt:n.params.negativePrompt}})})()",
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='视频高级能力卡');setParam(n.id,'autoDuration',true);return 'auto-duration-set'})()",
  '--step', 'wait 700',
  '--step', "eval (()=>{const n=data.graph.nodes.find(x=>x.name==='视频高级能力卡'),duration=specOf(n).params.find(f=>f.key==='durationSeconds');return JSON.stringify({tag:'auto-duration-on',durationVisible:fieldOn(n,duration),label:document.querySelector('#gbar [data-pop=set]').innerText,auto:n.params.autoDuration})})()",
], [
  '"tag":"group-options"', '生成数量', '1张', '2张', '4张',
  '"tag":"group-selected"', '"label":"16:9 · 2K · 4张', '高级设置', '联网搜索', '"rows":1', '"transition":"0.3s, 0.15s"',
  '"tag":"image-switched"', '"countVisible":false', '"qualityVisible":true', '"qualitySelected":"高画质"', '"advanced":[]', '"imageCount":"4"', '"webSearch":null', '画质', '低画质', '标准画质', '高画质',
  '"tag":"video-seeded"', '"fields":["seed","negativePrompt"]', '"min":"0"', '"max":"99"', '随机种子', '负面提示词',
  '"tag":"video-auto-model"', '"fields":["webSearch","autoDuration"]', '"seedControl":false', '"negativeControl":false', '"seed":null', '"negativePrompt":null',
  '"tag":"auto-duration-on"', '"durationVisible":false', '智能时长', '"auto":true',
], featureUrl)

ok('浏览器模型往返后只保留重新选择的风格模式',
  artifacts.get(candidateArtifact.id)?.params.selectedCandidate === 20 &&
  artifacts.get(candidateArtifact.id)?.path === candidateRows[1]!.path &&
  nodes.get(candidateNode.id)?.params.model === imageModel.id &&
  nodes.get(candidateNode.id)?.params.hd === null &&
  nodes.get(candidateNode.id)?.params.stylize === null &&
  nodes.get(candidateNode.id)?.params.seed === null &&
  nodes.get(candidateNode.id)?.params.style === null &&
  nodes.get(candidateNode.id)?.params.channel === null &&
  nodes.get(candidateNode.id)?.params.referenceMode === 'style' &&
  edges.incoming(candidateNode.id).some((e) => nodes.get(e.sourceId)?.data.officialStyleId === stylePreset.id))

await browserCheck('刷新页面保持主图；减弱动画模式真正关闭过渡', 'candidate-reduced', [
  '--w', '1180', '--h', '820', '--reduced-motion',
  '--step', `tap ${nodeSel} .cand-layer.current>.n-thumb`,
  '--step', `ctrl-wheel ${nodeSel} .cand-layer.current>.n-thumb@0,900`,
  '--step', `tap ${nodeSel} .cand-count`,
  '--step', `eval JSON.stringify((()=>{const h=document.querySelector('${nodeSel}');return {tag:'reduced-candidate',reduce:matchMedia('(prefers-reduced-motion: reduce)').matches,src:h.querySelector('.cand-layer.current img').src,layer:getComputedStyle(h.querySelector('.cand-layer')).transitionDuration,actions:getComputedStyle(h.querySelector('.cand-actions')).transitionDuration}})())`,
  '--step', `tap ${nodeSel} .cand-layer.current button[data-act=\"cand-toggle\"]`,
  '--step', `drag ${nodeSel} .cand-layer.current>.n-thumb@0,-360`,
  '--step', `tap #gbar button[data-act=\"adv\"]`,
  '--step', `eval JSON.stringify({tag:'reduced-advanced',duration:getComputedStyle(document.querySelector('#gbar .g-adv-wrap')).transitionDuration})`,
], [
  '"tag":"reduced-candidate"', '"reduce":true', 'candidate-2', '"layer":"0s"', '"actions":"0s"',
  '"tag":"reduced-advanced"', '"duration":"0s"',
])

await browserCheck('窄屏触屏可展开四图，动作按钮可点且不产生页面横滚', 'candidate-touch', [
  '--w', '760', '--h', '820', '--touch', '--ua', 'iphone',
  '--step', 'fingers 100,100@140,120;660,700@-140,-120',
  '--step', `finger ${nodeSel} .cand-layer.current>.n-thumb@0,0`,
  '--step', `finger ${nodeSel} .cand-count@0,0`,
  '--step', `eval JSON.stringify((()=>{const h=document.querySelector('${nodeSel}');return {tag:'touch-open',open:h.querySelector('.cand-stack').classList.contains('open'),coarse:matchMedia('(pointer: coarse)').matches,hoverNone:matchMedia('(hover: none)').matches,actions:[...h.querySelectorAll('.cand-actions')].filter(x=>getComputedStyle(x).visibility==='visible').length,noPageScroll:document.documentElement.scrollWidth===document.documentElement.clientWidth}})())`,
  // 选右下格；展开态的标题、动词条和生成器卡都已让位，四格不再互相遮挡。
  '--step', `finger ${nodeSel} .cand-layer button[data-act=\"cand-select\"][data-index=\"40\"]@0,0`,
  '--step', `eval JSON.stringify((()=>{const h=document.querySelector('${nodeSel}');return {tag:'touch-selected',current:h.querySelectorAll('.cand-layer.current').length,src:h.querySelector('.cand-layer.current img').src}})())`,
], [
  '"tag":"touch-open"', '"open":true', '"coarse":true', '"hoverNone":true', '"actions":4', '"noPageScroll":true',
  '"tag":"touch-selected"', '"current":1', 'candidate-4',
])

await browserCheck('窄屏风格库保留详情、应用按钮和触屏操作', 'style-library-touch', [
  '--w', '760', '--h', '820', '--touch', '--ua', 'iphone',
  '--step', `eval (()=>{const n=nodeById('${candidateNode.id}');selN=new Set([n.id]);selE.clear();markSel();syncGbar();return 'node-selected'})()`,
  '--step', 'finger #gbar button[data-act="style-ref"]@0,0',
  '--step', "eval JSON.stringify((()=>{const side=document.querySelector('#dlgB .slib-side'),apply=document.querySelector('#dlgB .slib-apply'),r=apply.getBoundingClientRect();return {tag:'style-touch',open:document.querySelector('#dlg').open,side:getComputedStyle(side).display,apply:{w:Math.round(r.width),h:Math.round(r.height)},noPageScroll:document.documentElement.scrollWidth===document.documentElement.clientWidth}})())",
  '--step', "eval (()=>{const x=document.querySelector('#dlgB .slib');x.scrollTop=x.scrollHeight;return 'style-scrolled'})()",
  '--step', 'finger #dlgB .slib-apply@0,0',
  '--step', "eval JSON.stringify({tag:'style-touch-applied',open:document.querySelector('#dlg').open})",
], [
  '"tag":"style-touch"', '"open":true', '"side":"block"', '"h":36', '"noPageScroll":true',
  '{"tag":"style-touch-applied","open":false}',
])

// 后台换风格封面必须生成新路径；画布里已经引用的节点仍读原快照。
const styleSnapshotNode = nodes.list(candidateFilm.id).find((n) => n.data.officialStyleId === stylePreset.id)!
const styleSnapshotPath = String(styleSnapshotNode.params.path || '')
const styleCover1Res = await fetch(`${base}/api/admin/styles/${stylePreset.id}`, {
  method: 'PATCH', headers: { cookie: `pop_sid=${sid}`, 'content-type': 'application/json' },
  body: JSON.stringify({ coverPath: candidateRows[0]!.path }),
})
const styleCover1 = await styleCover1Res.json() as { coverPath?: string }
const styleCover2Res = await fetch(`${base}/api/admin/styles/${stylePreset.id}`, {
  method: 'PATCH', headers: { cookie: `pop_sid=${sid}`, 'content-type': 'application/json' },
  body: JSON.stringify({ coverPath: candidateRows[1]!.path }),
})
const styleCover2 = await styleCover2Res.json() as { coverPath?: string }
ok('超管更换封面产生版本路径且不改已引用项目快照',
  styleCover1Res.status === 200 && styleCover2Res.status === 200 &&
  Boolean(styleCover1.coverPath && styleCover2.coverPath) && styleCover1.coverPath !== styleCover2.coverPath &&
  existsSync(resolve(config.dataDir, styleCover1.coverPath!)) && existsSync(resolve(config.dataDir, styleCover2.coverPath!)) &&
  nodes.get(styleSnapshotNode.id)?.params.path === styleSnapshotPath)

// 6. 普通模型绝不能继承风格附件；切回 MJ 后才允许按 style 真正送。
const styleNode = nodes.list(candidateFilm.id).find((n) => n.data.officialStyleId === stylePreset.id)!
const plainRefNode = nodes.create(candidateFilm.id, {
  type: 'image', name: '普通模型风格隔离', params: {
    model: plainModel.id, prompt: '普通模型不发送风格样图', aspectRatio: '16:9',
  },
})
edges.create(candidateFilm.id, { sourceId: styleNode.id, targetId: plainRefNode.id })
const plainRun = await runNode(plainRefNode.id)
const plainArtifact = plainRun.artifactId ? artifacts.get(plainRun.artifactId) : null
ok('切到普通模型后风格资产样图不再作为附件发送',
  plainRun.status === 'done' && plainArtifact?.model === plainModel.id &&
  !plainSubmitBody.includes('name="referenceMode"') &&
  !plainSubmitBody.includes('name="attachments[]"'),
  [...plainSubmitBody.matchAll(/name="([^"]+)"(?:; filename="([^"]+)")?/g)]
    .map((m) => `${m[1]}${m[2] ? `=${m[2]}` : ''}`).join(', '))

// 真走一次 MJ 风格参考下单：风格样图必须作为附件，四候选要整批裁成所选画幅。
applyOps(candidateFilm.id, [{
  op: 'updateNode', id: candidateNode.id, patch: {
    params: { aspectRatio: '1:1', stylize: 250, style: 'raw' },
  },
}])
const beforeStyleRun = artifacts.forNode(candidateNode.id).length
const styleRun = await runNode(candidateNode.id)
const styleArtifact = styleRun.artifactId ? artifacts.get(styleRun.artifactId) : null
const styleCandidates = artifactCandidates(styleArtifact)
// 出图附件在下单前会被 fitReference 规范成目标画幅和 JPG；按最终文件名核对，
// 才能区分“确实送了所选风格图”和“multipart 里碰巧有另一张附件”。
const expectedStyleAttachment = basename(await fitReference(
  resolve(config.dataDir, candidateRows[3]!.path), 1,
))
const styleWireChecks = {
  done: styleRun.status === 'done',
  executionModel: styleSubmitBody.includes(String.fromCharCode(13, 10, 13, 10) + 'midjourney-v7'),
  operation: styleSubmitBody.includes('name="operation"') &&
    styleSubmitBody.includes(String.fromCharCode(13, 10, 13, 10) + 'diffusion'),
  operationParameters: styleSubmitBody.includes('name="operationParameters"') &&
    styleSubmitBody.includes(String.fromCharCode(13, 10, 13, 10) + '{}'),
  referenceMode: styleSubmitBody.includes('name="referenceMode"'),
  styleValue: styleSubmitBody.includes(String.fromCharCode(13, 10, 13, 10) + 'style'),
  stylize: styleSubmitBody.includes('name="stylize"') &&
    styleSubmitBody.includes(String.fromCharCode(13, 10, 13, 10) + '250'),
  styleRaw: styleSubmitBody.includes('name="style"') &&
    styleSubmitBody.includes(String.fromCharCode(13, 10, 13, 10) + 'raw'),
  attachment: styleSubmitBody.includes(
    'name="attachments[]"; filename="' + expectedStyleAttachment + '"',
  ),
}
ok('风格二级选择真正送 diffusion、referenceMode=style 和风格样图附件',
  Object.values(styleWireChecks).every(Boolean),
  JSON.stringify(styleWireChecks) + ' · ' +
    [...styleSubmitBody.matchAll(/name="([^"]+)"(?:; filename="([^"]+)")?/g)]
      .map((m) => `${m[1]}${m[2] ? `=${m[2]}` : ''}`).join(', '))
ok('风格参考仍只新建一单、一条 Artifact 和一笔计费',
  artifacts.forNode(candidateNode.id).length === beforeStyleRun + 1 &&
  styleArtifact?.model === 'midjourney-v7' && styleArtifact?.params.requestedModel === 'midjourney-v8.2' &&
  styleArtifact?.points === 19 && styleCandidates.length === 4)
ok('四候选兜底裁切覆盖整批并同步真实尺寸',
  styleCandidates.every((c) => c.width === 180 && c.height === 180 && c.size === '180x180') &&
  Array.isArray(styleArtifact?.params.croppedCandidates) && styleArtifact.params.croppedCandidates.length === 4)

// 高级操作是真下单协议，不只是菜单：只创建一个新 Artifact，源任务与候选索引原样送出。
const { startImageOperation } = await import('../src/pipeline/generate.ts')
const beforeOperation = artifacts.forNode(candidateNode.id).length
const startedOperation = await startImageOperation({
  filmId: candidateFilm.id, nodeId: candidateNode.id, operation: 'upscale',
  sourceArtifactId: candidateArtifact.id, sourceResultIndex: 20, operationParameters: { type: 1 },
})
const finishedOperation = await startedOperation.done
const operationRows = artifactCandidates(finishedOperation)
const operationWireChecks = {
  operation: operationSubmitBody.includes('name="operation"') &&
    operationSubmitBody.includes(String.fromCharCode(13, 10, 13, 10) + 'upscale'),
  sourceJob: operationSubmitBody.includes('name="sourceJobId"') &&
    operationSubmitBody.includes(String.fromCharCode(13, 10, 13, 10) + 'candidate-job'),
  sourceIndex: operationSubmitBody.includes('name="sourceResultIndex"') &&
    operationSubmitBody.includes(String.fromCharCode(13, 10, 13, 10) + '20'),
  parameters: operationSubmitBody.includes('name="operationParameters"') &&
    operationSubmitBody.includes('{"type":1}'),
}
ok('MJ/NIJI 后续操作原样提交 operation、源任务、候选索引和参数',
  Object.values(operationWireChecks).every(Boolean), JSON.stringify(operationWireChecks))
ok('后续操作只新增一个版本并保留原四候选',
  finishedOperation.status === 'completed' && finishedOperation.params.operation === 'upscale' &&
  finishedOperation.points === 9 && operationRows.length === 1 &&
  artifacts.forNode(candidateNode.id).length === beforeOperation + 1 &&
  artifactCandidates(artifacts.get(candidateArtifact.id)).length === 4)

// 当前网关的 URL 附件协议：原型号、速度、参考用途和文件应同时到达上游。
urlReferencesEnabled = true
const { discover } = await import('../src/gateway/client.ts')
await discover(true)
for (const model of [imageModel.id, nijiModel.id]) {
  for (const referenceMode of ['image', 'style']) {
    const target = nodes.create(candidateFilm.id, { type: 'image', name: 'URL参考回归',
      params: { model, prompt: '参考附件绘制海边小屋', channel: 'midjourney_api',
        speedMode: 'fast', referenceMode, aspectRatio: '16:9' } })
    edges.create(candidateFilm.id, { sourceId: styleNode.id, targetId: target.id })
    // 普通垫图用普通资源，避免风格资产有意只参与 style 模式的规则。
    if (referenceMode === 'image') {
      const source = nodes.create(candidateFilm.id, { type: 'upload', name: '普通参考',
        params: { path: candidateRows[3]!.path, kind: 'image' } })
      edges.create(candidateFilm.id, { sourceId: source.id, targetId: target.id })
    }
    const result = await runNode(target.id)
    const artifact = result.artifactId ? artifacts.get(result.artifactId) : null
    const value = (key: string, val: string) => styleSubmitBody.includes(
      'name="' + key + '"' + String.fromCharCode(13, 10, 13, 10) + val + String.fromCharCode(13, 10))
    ok(model + ' ' + referenceMode + ' URL渠道保留型号、速度与附件，一次提交返回四候选',
      result.status === 'done' && artifact?.model === model && !artifact.params.requestedModel &&
      artifacts.forNode(target.id).length === 1 && artifactCandidates(artifact).length === 4 &&
      value('model', model) && value('channel', 'midjourney_api') &&
      value('speedMode', 'fast') && value('referenceMode', referenceMode) &&
      styleSubmitBody.includes('name="attachments[]"') && !styleSubmitBody.includes('name="operation"'))
  }
}

console.log(bad ? `\n✗ ${bad} 条不对` : '\n✓ 卡片媒体、四候选与次级界面回归全部通过')
gateway.close()
if (!bad && !process.env.KEEP_CHECK_DATA) await rm(DIR, { recursive: true, force: true })
else if (!bad) console.log(`保留浏览器核对材料：${DIR}`)
process.exit(bad ? 1 : 0)
