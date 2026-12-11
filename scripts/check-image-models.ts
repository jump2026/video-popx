/** 图片与视频目录参数的纯本地回归：不访问网络、不下真实任务。 */
import assert from 'node:assert/strict'
import type { ImageModel, VideoModel } from '../src/gateway/types.ts'

process.env.POPX_GENERATION_API_KEY = 'local-test-key'
process.env.POPX_API_BASE = 'https://gateway.invalid'

const common = {
  speedMode: {
    type: 'select', label: '生成速度', default: 'relaxed', channelProtocols: ['midjourney-api'],
    options: [{ value: 'relaxed', label: 'Relax（2 点）' }, { value: 'fast', label: 'Fast（3 点）' }],
  },
  aspectRatio: {
    type: 'select', label: '比例', default: '1:1',
    options: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'].map((value) => ({ value, label: value })),
  },
  hd: { type: 'boolean', label: '原生高清', default: false },
  stylize: { type: 'range', label: '风格化', default: 100, min: 0, max: 1000, step: 10 },
  chaos: { type: 'range', label: '变化度', default: 0, min: 0, max: 100, step: 1 },
  seed: { type: 'number', label: 'Seed（可选）', default: '', min: 0, max: 4294967295, step: 1 },
  style: {
    type: 'select', label: '风格模式', default: 'default',
    options: [{ value: 'default', label: '默认' }, { value: 'raw', label: 'Raw' }],
  },
  referenceMode: {
    type: 'select', label: '参考图用途', default: 'image', channelProtocols: ['legnext'],
    options: [{ value: 'image', label: '图片提示' }, { value: 'style', label: '风格参考' }],
  },
} satisfies ImageModel['parameters']

const mj: ImageModel = {
  id: 'midjourney-v8.2', label: 'Midjourney V8.2', provider: 'legnext', attachmentKinds: ['image'],
  parameters: { ...common, draft: { type: 'boolean', label: '草图模式', default: false } },
}
const mj81: ImageModel = { ...mj, id: 'midjourney-v8.1', label: 'Midjourney V8.1' }
const mj7: ImageModel = { ...mj, id: 'midjourney-v7', label: 'Midjourney V7' }
const plain: ImageModel = {
  id: 'plain-image', label: 'Plain', provider: 'plain', attachmentKinds: [], parameters: {},
}
const gpt: ImageModel = {
  id: 'gpt-image', label: 'GPT Image', provider: 'openai', attachmentKinds: ['image'],
  parameters: {
    quality: {
      type: 'select', label: '质量', default: 'auto',
      options: ['auto', 'low', 'medium', 'high'].map((value) => ({ value, label: value })),
    },
    background: {
      type: 'select', label: '背景', default: 'auto',
      options: ['auto', 'opaque', 'transparent'].map((value) => ({ value, label: value })),
    },
    outputFormat: {
      type: 'select', label: '输出格式', default: 'png',
      options: ['png', 'jpeg', 'webp'].map((value) => ({ value, label: value })),
    },
    outputCompression: {
      type: 'range', label: '压缩质量', default: 90, min: 0, max: 100, step: 1,
      visibleWhen: { outputFormat: ['jpeg', 'webp'] },
    },
    inputFidelity: {
      type: 'select', label: '编辑保真度', default: 'low', editOnly: true,
      options: ['low', 'high'].map((value) => ({ value, label: value })),
    },
  },
}
// GPT Image 2.5 的真实尺寸约束：2:3 只有 1536px 预设，但允许自定义 2K。
const pixelImage: ImageModel = {
  ...gpt, id: 'pixel-image', parameters: { ...gpt.parameters, size: {
    type: 'image-size', label: '尺寸', allowCustom: true,
    constraints: { multipleOf: 16, maxDimension: 3840, minPixels: 655360, maxPixels: 8294400, maxAspectRatio: 3 },
    options: ['1024x1024', '1536x1024', '1024x1536', '2048x1152', '1152x2048', '2048x2048', '3840x2160'].map(value => ({
      value, label: value, aspectRatio: value.replace('x', ' / '),
    })),
  } },
}
const presetImage: ImageModel = {
  ...pixelImage, id: 'preset-image',
  parameters: { ...pixelImage.parameters, size: { ...pixelImage.parameters.size!, allowCustom: false } },
}
const seedream: ImageModel = {
  id: 'seedream', label: 'Seedream', provider: 'ark', attachmentKinds: ['image'],
  parameters: {
    size: {
      type: 'select', label: '清晰度', default: '2K',
      options: ['1K', '2K', '3K', '4K', '2560x1440'].map((value) => ({
        value, label: value, ...(value === '2560x1440' ? { aspectRatio: '16 / 9' } : {}),
      })),
    },
    sequentialImageGeneration: {
      type: 'select', label: '输出方式', default: 'disabled',
      options: [{ value: 'disabled', label: '单图' }, { value: 'auto', label: '组图' }],
    },
    maxImages: { type: 'range', label: '最多输出张数', default: 4, min: 2, max: 15, step: 1 },
    webSearch: { type: 'boolean', label: '联网搜索', default: false },
  },
}
const videoBase = {
  provider: 'test', billingType: 'per_second' as const, pointRate: 1, fixedPoints: null,
  modes: ['text'] as const, durations: [4, 6, 8], aspectRatios: ['16:9'], resolutions: ['720p'],
  maxReferenceImages: 0, maxReferenceVideos: 0, maxReferenceAudios: 0,
  defaults: { durationSeconds: 8, aspectRatio: '16:9', resolution: '720p', webSearch: false },
}
const seededVideo: VideoModel = {
  ...videoBase, modes: [...videoBase.modes], id: 'seeded-video', label: 'Seeded Video',
  seedRange: { min: 0, max: 99 },
  capabilities: { seed: true, negativePrompt: true, webSearch: false, autoDuration: false, generateAudio: true },
}
const autoVideo: VideoModel = {
  ...videoBase, modes: [...videoBase.modes], id: 'auto-video', label: 'Auto Video',
  capabilities: { seed: false, negativePrompt: false, webSearch: true, autoDuration: true },
}
const channels = [
  {
    id: 'midjourney_api', label: 'Midjourney API', models: [mj.id, mj81.id, mj7.id],
    modelPoints: { [mj.id]: 2, [mj81.id]: 2, [mj7.id]: 2 },
    weight: 1, available: true, status: 'ok', protocol: 'midjourney-api', supportsEdits: false,
    defaultSpeedMode: 'relaxed', speedModes: ['relaxed', 'fast'],
    pointsBySpeed: { relaxed: 2, fast: 3 }, hdPointsBySpeed: { fast: 4.5 }, billingUnit: 'task',
  },
  {
    id: 'legnext', label: 'Legnext', models: [mj.id, mj81.id, mj7.id],
    modelPoints: { [mj.id]: 6, [mj81.id]: 6, [mj7.id]: 6 },
    weight: 1, available: true, status: 'ok', protocol: 'legnext', supportsEdits: true,
    supportsAdvancedOperations: true,
  },
  {
    id: 'partially-disabled', label: 'Partially disabled', models: [gpt.id, plain.id],
    disabledModels: [gpt.id], modelPoints: { [gpt.id]: 0.01, [plain.id]: 1 },
    weight: 100, available: true, status: 'available', supportsEdits: true,
  },
]
const operations = [
  {
    id: 'diffusion', label: '文生图', resultType: 'image', points: 6, source: 'none',
    promptRequired: true, attachments: null, mask: false, maskOptional: false, canvas: false,
    parameters: {}, enabled: true,
  },
  {
    id: 'upscale', label: '放大', resultType: 'image', points: 9, source: 'job',
    promptRequired: false, attachments: null, mask: false, maskOptional: false, canvas: false,
    parameters: { type: { type: 'enum', values: [0, 1], default: 0 } }, enabled: true,
  },
]

let submitted: Record<string, string> = {}
const requests: { url: string; authorization: string; apiKey: string }[] = []
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input))
  const path = url.pathname
  const inherited = input instanceof Request ? input.headers : undefined
  const headers = new Headers(init?.headers ?? inherited)
  requests.push({
    url: url.href, authorization: headers.get('authorization') ?? '', apiKey: headers.get('x-api-key') ?? '',
  })
  if (path === '/v1/images/models') return Response.json({ default: plain.id, items: [mj, mj81, mj7, plain, gpt, pixelImage, presetImage, seedream] })
  if (path === '/v1/videos/models') return Response.json({ items: [seededVideo, autoVideo] })
  if (path === '/v1/images/channels') return Response.json({ items: channels })
  if (path === '/v1/images/operations') return Response.json({ items: operations })
  if (path === '/v1/images/jobs/job-results') {
    return Response.json({
      id: 'job-results', status: 'completed', resultCount: 4, operation: 'diffusion',
      actionExpiresAt: 1999999999999, textOutput: { prompts: ['one', 'two'] },
      results: [
        { index: 2, imageUrl: '/cdn/two-old.png', width: 100, height: 100 },
        { index: 0, imageUrl: 'https://gateway.invalid/cdn/zero.png', mimeType: 'image/jpeg', width: 1024.9, height: 768.8 },
        // 轮询/SSE 合并时同一 index 可能重复；后到的完整记录覆盖旧记录。
        { index: 2, imageUrl: '/cdn/two.png', width: 2048, height: 1152, availableActions: ['upscale', 3] },
        { index: 1, imageUrl: 'https://third-party.invalid/one.webp', mimeType: 'image/webp', width: -1, height: 0, availableActions: [3, null, ''] },
        { index: 9, imageUrl: '' },
      ],
    })
  }
  if (path === '/v1/images/jobs' || path === '/v1/videos/jobs') {
    const form = init?.body as FormData
    submitted = Object.fromEntries([...form.entries()].map(([key, value]) => [key, String(value)]))
    return Response.json({ id: 'job-local', status: 'queued' })
  }
  if (path.startsWith('/cdn/')) return new Response(new Uint8Array([1, 2, 3]))
  if (url.hostname === 'third-party.invalid') return new Response(new Uint8Array([4, 5, 6]))
  throw new Error('unexpected fetch ' + path)
}

try {
  const { channelsFor, createImageJob, createVideoJob, downloadArtifact, getJob, imageChannelPoints } = await import('../src/gateway/client.ts')
  assert.ok(!(await channelsFor(gpt.id)).includes('partially-disabled'))
  assert.ok((await channelsFor(plain.id)).includes('partially-disabled'))
  const { imageControls, imageCounts, imageExecutionModelForReferences, imageExtraValues, imageExtraValuesForProtocols, imageOptions, imageParams, imagePoints, imageRenderQualities, imageRequiredProtocols, imageResultCount, resolveMotion } =
    await import('../src/gateway/params.ts')

  for (const [aspectRatio, quality, size] of [
    ['2:3', '2K', '1360x2048'], ['3:2', '2K', '2048x1360'],
    ['2:3', '4K', '2352x3520'], ['16:9', '2K', '2048x1152'],
    ['9:16', '2K', '1152x2048'], ['1:1', '2K', '2048x2048'],
    ['16:9', '4K', '3840x2160'], ['1:1', '4K', '2880x2880'],
    ['3:1', '1K', '1440x480'], ['1:3', '1K', '480x1440'],
  ]) {
    const mapped = await imageParams(pixelImage.id, { aspectRatio: aspectRatio!, quality: quality!, editing: true })
    assert.equal(mapped.size, size, `${quality} ${aspectRatio} must preserve resolution within model constraints`)
    await createImageJob({ model: pixelImage.id, prompt: 'local regression', ...mapped })
    assert.equal(submitted.size, size, 'multipart must send the mapped dimensions')
  }
  // Scene-specific snapshots may carry an internal model label. It
  // must never override the executable model in the common multipart field.
  await createImageJob({ model: gpt.id, prompt: 'scene contract', requestParams: { model: 'scene-internal-label', scene: '720_panoramic' } })
  assert.equal(submitted.model, gpt.id, 'scene requestParams.model must not override the selected model')
  for (const aspectRatio of ['1:1', '2:3', '3:2', '3:1', '1:3', '16:9', '9:16']) {
    for (const quality of ['1K', '2K', '3K', '4K']) {
      const mapped = await imageParams(pixelImage.id, { aspectRatio, quality })
      const [w, h] = mapped.size!.split('x').map(Number) as [number, number]
      assert.ok(w * h >= 655360 && w * h <= 8294400, 'rounded size must stay within pixel bounds')
      assert.ok(w % 16 === 0 && h % 16 === 0 && Math.max(w, h) <= 3840)
      assert.ok(Math.max(w / h, h / w) <= 3, 'rounded size must respect the aspect ratio limit')
    }
  }
  assert.equal((await imageParams(presetImage.id, { aspectRatio: '2:3', quality: '2K' })).size, '1024x1536',
    'preset-only models must not receive unsupported custom sizes')

  const options = imageOptions(mj)
  assert.equal(options.aspectRatioControl, 'parameter')
  assert.deepEqual(options.aspectRatios, ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'])
  assert.deepEqual(options.qualities, [])

  assert.equal(imageControls(mj).length, 8)
  assert.deepEqual(imageControls(mj, 'midjourney-api').map((p) => p.key),
    ['speedMode', 'hd', 'stylize', 'chaos', 'seed', 'style', 'draft'])
  assert.deepEqual(imageControls(mj, 'legnext').map((p) => p.key),
    ['hd', 'stylize', 'chaos', 'seed', 'style', 'draft', 'referenceMode'])
  assert.equal(imageResultCount(mj), 4)
  assert.equal(imageResultCount({ ...mj, resultCount: 1 }), 4)
  assert.equal(imageResultCount({ ...plain, resultCount: 3 }), 3)
  assert.equal(imageResultCount(plain), 1)
  assert.equal(imageExecutionModelForReferences({ imageModels: [mj, mj81, mj7], channels }, mj.id, false), mj.id)
  assert.equal(imageExecutionModelForReferences({ imageModels: [mj, mj81, mj7], channels }, mj.id, true), mj7.id)
  assert.equal(imageExecutionModelForReferences({ imageModels: [mj, mj81], channels }, mj.id, true), mj.id)
  assert.deepEqual(imageRequiredProtocols(mj, { speedMode: 'fast' }), ['midjourney-api'])
  assert.deepEqual(imageRequiredProtocols(mj, { referenceMode: 'style' }), ['legnext'])
  assert.throws(() => imageRequiredProtocols(mj, { speedMode: 'fast', referenceMode: 'style' }), /不能在同一条/)
  assert.deepEqual(imageExtraValuesForProtocols(mj, {
    speedMode: 'relaxed', referenceMode: 'style', stylize: 250,
  }, ['legnext']), {
    value: { referenceMode: 'style', stylize: 250 }, removed: ['speedMode'],
  })
  assert.deepEqual(imageExtraValues({ hd: false, stylize: 0, chaos: 0, ignored: true }),
    { hd: false, stylize: 0, chaos: 0 })
  assert.deepEqual(imageRenderQualities(gpt), ['low', 'medium', 'high'])
  assert.deepEqual(imageCounts(seedream), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
  assert.deepEqual(imageOptions(seedream).qualities, ['1K', '2K', '3K', '4K'])
  assert.deepEqual(imageExtraValues({ renderQuality: 'high', imageCount: 4, webSearch: false }),
    { renderQuality: 'high', imageCount: 4, webSearch: false })

  const params = await imageParams(mj.id, {
    aspectRatio: '16:9', quality: '2K', channelProtocol: 'midjourney-api',
    extra: { speedMode: 'fast', hd: false, stylize: 0, chaos: 0, seed: 0, style: 'raw', draft: false, referenceMode: 'style' },
  })
  assert.deepEqual(params, {
    speedMode: 'fast', hd: false, stylize: 0, chaos: 0, seed: 0, style: 'raw', draft: false, aspectRatio: '16:9',
  })

  const switched = await imageParams(plain.id, {
    aspectRatio: '16:9', quality: '2K', channelProtocol: 'plain', extra: { stylize: 500, hd: true },
  })
  assert.deepEqual(switched, {})
  assert.deepEqual(await imageParams(gpt.id, {
    aspectRatio: '1:1', quality: '2K', extra: { renderQuality: 'high', imageCount: 4, webSearch: true },
  }), { quality: 'high' })
  assert.deepEqual(await imageParams(gpt.id, {
    aspectRatio: '1:1', quality: '2K',
  }), { quality: 'high' })
  assert.equal(imageControls(gpt).find((p) => p.key === 'inputFidelity')?.default, 'high')
  assert.deepEqual(await imageParams(gpt.id, {
    aspectRatio: '1:1', quality: '2K', editing: true,
    extra: { background: 'transparent', outputFormat: 'webp', outputCompression: 84, inputFidelity: 'high' },
  }), {
    quality: 'high', background: 'transparent', outputFormat: 'webp', outputCompression: 84, inputFidelity: 'high',
  })
  assert.deepEqual(await imageParams(gpt.id, {
    aspectRatio: '1:1', quality: '2K', editing: false, extra: { inputFidelity: 'low' },
  }), { quality: 'high' })
  await assert.rejects(() => imageParams(gpt.id, {
    aspectRatio: '1:1', quality: '2K',
    extra: { background: 'transparent', outputFormat: 'jpeg' },
  }), /透明背景只支持/)
  const grouped = await imageParams(seedream.id, {
    aspectRatio: '16:9', quality: '2K', extra: { imageCount: 4, webSearch: true, renderQuality: 'high' },
  })
  assert.deepEqual(grouped, { sequentialImageGeneration: 'auto', maxImages: 4, webSearch: true, size: '2K' })
  assert.deepEqual(await imageParams(seedream.id, {
    aspectRatio: '16:9', quality: '3K', extra: { imageCount: 15 },
  }), { sequentialImageGeneration: 'auto', maxImages: 15, size: '3K' })
  await assert.rejects(() => imageParams(mj.id, {
    aspectRatio: '1:1', quality: '2K', channelProtocol: 'midjourney-api', extra: { style: 'invalid' },
  }), /风格模式只能是/)

  assert.deepEqual(await channelsFor(mj.id, { protocols: ['midjourney-api'] }), ['midjourney_api'])
  assert.deepEqual(await channelsFor(mj.id, { editing: true }), ['legnext'])
  assert.deepEqual(await channelsFor(mj.id, { protocols: ['midjourney-api'], editing: true }), [])
  assert.equal(imageChannelPoints(channels[0]!, mj.id), 2)
  assert.equal(imageChannelPoints(channels[0]!, mj.id, { speedMode: 'fast' }), 3)
  assert.equal(imageChannelPoints(channels[0]!, mj.id, { speedMode: 'fast', hd: true }), 4.5)
  // HD 开着但节点没显式写速度时，目录默认 Relax 没有 HD 价；按 HD 表最高价保守估。
  assert.equal(imageChannelPoints(channels[0]!, mj.id, { hd: true }), 4.5)
  const discovery = await (await import('../src/gateway/client.ts')).discover()
  assert.equal(imagePoints(discovery, gpt.id, null, { channel: 'partially-disabled' }), null)
  assert.deepEqual(discovery.channels.find(c => c.id === 'partially-disabled')!.models, [plain.id])
  assert.deepEqual(discovery.imageOperations.map((o) => o.id), ['diffusion', 'upscale'])
  const { quoteOne } = await import('../src/domain/quote.ts')
  assert.equal(imagePoints(discovery, mj.id, null, { channel: 'midjourney_api' }), 2)
  assert.equal(imagePoints(discovery, mj.id, null, { channel: 'midjourney_api', extra: { speedMode: 'fast' } }), 3)
  assert.equal(imagePoints(discovery, mj.id, null, { channel: 'midjourney_api', extra: { speedMode: 'fast', hd: true } }), 4.5)
  const refQuote = quoteOne({
    type: 'image', model: mj.id, editing: true,
    params: { channel: 'midjourney_api', speedMode: 'relaxed', referenceMode: 'style' },
  }, discovery)
  assert.equal(refQuote.points, 6)
  assert.match(refQuote.why, /一次固定返回 4 张候选/)

  await createImageJob({
    prompt: 'local only', model: mj.id, operation: 'diffusion', operationParameters: {}, ...params,
  })
  assert.equal(submitted.operation, 'diffusion')
  assert.equal(submitted.operationParameters, '{}')
  assert.equal(submitted.aspectRatio, '16:9')
  assert.equal(submitted.speedMode, 'fast')
  assert.equal(submitted.hd, 'false')
  assert.equal(submitted.stylize, '0')
  assert.equal(submitted.chaos, '0')
  assert.equal(submitted.seed, '0')
  assert.equal(submitted.style, 'raw')
  assert.equal(submitted.draft, 'false')
  assert.equal('referenceMode' in submitted, false)

  await createImageJob({
    prompt: '', model: mj.id, channel: 'legnext', operation: 'upscale',
    operationParameters: { type: 1 }, sourceJobId: 'source-job', sourceResultIndex: 2,
  })
  assert.equal(submitted.operation, 'upscale')
  assert.equal(submitted.operationParameters, '{"type":1}')
  assert.equal(submitted.sourceJobId, 'source-job')
  assert.equal(submitted.sourceResultIndex, '2')

  await createImageJob({ prompt: 'group locally', model: seedream.id, ...grouped })
  assert.equal(submitted.sequentialImageGeneration, 'auto')
  assert.equal(submitted.maxImages, '4')
  assert.equal(submitted.webSearch, 'true')

  const seeded = await resolveMotion(seededVideo.id, {
    aspectRatio: '16:9', resolution: '720p', durationSeconds: 8, mode: 'text', wantAudio: null,
    seed: 0, negativePrompt: 'blur', webSearch: true, autoDuration: true,
  })
  assert.equal(seeded.durationSeconds, 8)
  assert.equal(seeded.seed, 0)
  assert.equal(seeded.negativePrompt, 'blur')
  assert.equal(seeded.webSearch, undefined)
  assert.match(seeded.notes.join(' / '), /不支持智能时长/)
  assert.match(seeded.notes.join(' / '), /不支持联网搜索/)
  await assert.rejects(() => resolveMotion(seededVideo.id, {
    aspectRatio: '16:9', resolution: '720p', durationSeconds: 8, mode: 'text', wantAudio: null, seed: 100,
  }), /0–99/)

  const automatic = await resolveMotion(autoVideo.id, {
    aspectRatio: '16:9', resolution: '720p', durationSeconds: 6, mode: 'text', wantAudio: null,
    seed: 42, negativePrompt: 'blur', webSearch: false, autoDuration: true,
  })
  assert.equal(automatic.durationSeconds, -1)
  assert.equal(automatic.seed, undefined)
  assert.equal(automatic.negativePrompt, undefined)
  assert.equal(automatic.webSearch, false)
  assert.match(automatic.notes.join(' / '), /不支持随机种子/)
  assert.match(automatic.notes.join(' / '), /不支持负面提示词/)

  await createVideoJob({
    prompt: 'video locally', model: seededVideo.id, mode: 'text', durationSeconds: 8,
    aspectRatio: '16:9', resolution: '720p', seed: 0, negativePrompt: 'blur',
  })
  assert.equal(submitted.seed, '0')
  assert.equal(submitted.negativePrompt, 'blur')

  const { videoSoundMode } = await import('../src/domain/nodeTypes.ts')
  for (const setting of [undefined, 'off'] as const) {
    const sound = videoSoundMode(setting, seededVideo.id)
    const resolved = await resolveMotion(seededVideo.id, {
      aspectRatio: '16:9', resolution: '720p', durationSeconds: 8, mode: 'text', wantAudio: sound === 'on',
    })
    await createVideoJob({prompt:'audio default regression',...resolved,model:seededVideo.id})
    assert.equal(submitted.generateAudio, setting === 'off' ? 'false' : 'true', 'non-Seedance multipart respects default on and explicit off')
  }
  const unsupported = await resolveMotion(autoVideo.id, {
    aspectRatio:'16:9',resolution:'720p',durationSeconds:8,mode:'text',wantAudio:true,
  })
  assert.equal(unsupported.generateAudio,undefined,'unsupported audio switches must not be sent')

  const completed = await getJob('images', 'job-results')
  assert.equal(completed.resultCount, 4)
  assert.equal(completed.operation, 'diffusion')
  assert.equal(completed.actionExpiresAt, 1999999999999)
  assert.deepEqual(completed.textOutput, { prompts: ['one', 'two'] })
  assert.deepEqual(completed.results?.map((r) => r.index), [0, 1, 2])
  assert.equal(completed.results?.[0]?.width, 1024)
  assert.equal(completed.results?.[0]?.height, 768)
  assert.equal(completed.results?.[1]?.width, 0)
  assert.equal(completed.results?.[1]?.storageState, 'local')
  assert.deepEqual(completed.results?.[1]?.availableActions, [])
  assert.equal(completed.results?.[1]?.actionable, false)
  assert.equal(completed.results?.[2]?.imageUrl, '/cdn/two.png')
  assert.deepEqual(completed.results?.[2]?.availableActions, ['upscale'])
  assert.equal(completed.results?.[2]?.actionable, true)

  await downloadArtifact('images', completed.id, completed.results?.[0]?.imageUrl)
  await downloadArtifact('images', completed.id, completed.results?.[1]?.imageUrl)
  await downloadArtifact('images', completed.id, completed.results?.[2]?.imageUrl)
  await downloadArtifact('images', completed.id, '//third-party.invalid/protocol-relative.png')
  await assert.rejects(() => downloadArtifact('images', completed.id, 'data:image/png;base64,AA=='), /协议不受支持/)

  const authFor = (part: string) => requests.findLast((r) => r.url.includes(part))?.authorization
  const apiKeyFor = (part: string) => requests.findLast((r) => r.url.includes(part))?.apiKey
  assert.equal(authFor('/cdn/zero.png'), 'Bearer local-test-key')
  assert.equal(authFor('/cdn/two.png'), 'Bearer local-test-key')
  assert.equal(apiKeyFor('/cdn/zero.png'), '')
  assert.equal(apiKeyFor('/cdn/two.png'), '')
  assert.equal(authFor('/one.webp'), '')
  assert.equal(authFor('/protocol-relative.png'), '')
  assert.equal(apiKeyFor('/one.webp'), '')
  assert.equal(apiKeyFor('/protocol-relative.png'), '')

  // 新目录：URL 参考图与继续编辑是两项能力；保留上面旧目录回归。
  const { imageChannelAcceptsReferences } = await import('../src/gateway/client.ts')
  assert.equal(imageChannelAcceptsReferences({ supportsEdits: false, supportsReferenceImages: true }), true)
  assert.equal(imageChannelAcceptsReferences({ supportsEdits: false, supportsReferenceImages: false }), false)
  assert.equal(imageChannelAcceptsReferences({ supportsEdits: false }), false)
  assert.equal(imageChannelAcceptsReferences({ supportsEdits: true, supportsReferenceImages: false }), true)
  const urlChannel = discovery.channels.find((c) => c.id === 'midjourney_api')!
  urlChannel.supportsReferenceImages = true
  for (const m of discovery.imageModels.filter((m) => m.id.startsWith('midjourney-'))) {
    m.parameters.referenceMode!.channelProtocols = ['legnext', 'midjourney-api']
  }
  assert.deepEqual(await channelsFor(mj.id, { editing: true, protocols: ['midjourney-api'] }), ['midjourney_api'])
  assert.equal(imageExecutionModelForReferences(discovery, mj.id, true), mj.id)
  assert.equal(imagePoints(discovery, mj.id, null, { editing: true }), 2)
  assert.equal(quoteOne({ type: 'image', model: mj.id, editing: true,
    params: { channel: 'midjourney_api', speedMode: 'fast', referenceMode: 'style' },
  }, discovery).points, 3)
  assert.deepEqual(imageRequiredProtocols(discovery.imageModels.find((m) => m.id === mj.id)!,
    { speedMode: 'fast', referenceMode: 'style' }), ['midjourney-api'])
  urlChannel.available = false
  assert.equal(imageExecutionModelForReferences(discovery, mj.id, true), mj7.id)
  assert.deepEqual(await channelsFor(mj.id, { editing: true }), ['legnext'])

  console.log('✓ MJ / NIJI 目录参数、URL 参考图渠道、报价、四候选协议、下载鉴权与 multipart 透传回归通过')
} finally {
  globalThis.fetch = realFetch
}
