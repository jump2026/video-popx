/**
 * edit_video（domain/video-edit.ts）的隔离回归：独立 DATA_DIR、合成素材、规划那一发用固定计划顶替 —— 不花钱、不碰真库。
 *
 *   node scripts/check-video-edit.ts
 *
 * 验的是规划之后的那一半（编译、配乐铺床、连线、写卡、导出、验收、交付单），规划本身要真模型，另外跑。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'video-edit-'))
process.env.DATA_DIR = dir
const { films, nodes, edges } = await import('../src/db/index.ts')
const { editVideoOnCanvas, compilePlan, alignPieces, EditVideoRefused } = await import('../src/domain/video-edit.ts')

mkdirSync(join(dir, 'uploads', 't'), { recursive: true })
const ff = (args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args])
const film = films.create({ title: '剪辑工具回归' })
const ids: Record<string, string> = {}
for (const color of ['red', 'green', 'blue']) {
  ff(['-f', 'lavfi', '-i', `color=${color}:s=320x180:r=30:d=3`, '-f', 'lavfi', '-i', 'sine=frequency=300:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'uploads', 't', color + '.mp4')])
  ids[color] = nodes.create(film.id, { type: 'upload', name: color, params: { path: `uploads/t/${color}.mp4` } }).id
}
ff(['-f', 'lavfi', '-i', 'sine=frequency=660:duration=4', '-ac', '2', join(dir, 'uploads', 't', 'music.mp3')])
ids.music = nodes.create(film.id, { type: 'audio', name: '配乐', params: { path: 'uploads/t/music.mp3' } }).id

/** 规划那一发的替身：按顺序吐预先写好的计划，顺手记下收到了什么 */
const asked: { text: string; model?: string }[] = []
const fake = (...plans: (object | string)[]) => ({
  models: [{ model: 'primary' }, { model: 'fallback' }],
  ask: async (input: { text: string; model?: string }) => {
    asked.push({ text: input.text, model: input.model })
    const next = plans.shift()
    if (!next) throw new Error('替身没有更多计划了')
    return { text: typeof next === 'string' ? next : JSON.stringify(next) } as never
  },
})
const plan = (over: object = {}) => ({
  question: '', summary: '三段接起来，加叠化，配乐铺满', assumptions: ['转场用 0.5 秒叠化'], notDone: [], originalAudioVolume: 1,
  texts: [] as never[], pip: [] as never[], sounds: [] as never[], duckMusic: 0, colorGrade: { preset: 'none', strength: 100 }, fadeIn: 0, fadeOut: 0, fadeColor: 'black' as const,
  clips: [{ sourceNodeId: ids.red, from: 0, to: 3 }, { sourceNodeId: ids.green, from: 0, to: 3 }, { sourceNodeId: ids.blue, from: 0, to: 3 }],
  transitions: [{ after: 0, type: 'fade', duration: 0.5 }, { after: 1, type: 'fade', duration: 0.5 }],
  music: [{ sourceNodeId: ids.music, start: 0, end: -1, decibel: -18, loop: true, fadeIn: 1, fadeOut: 2 }],
  ...over,
})

// 1. 新建：三段 + 两个叠化 + 4 秒配乐循环铺满 9 秒
const first = await editVideoOnCanvas({
  filmId: film.id, brief: '按顺序接起来，镜头之间自然过渡，配一段低音量背景音乐', sourceIds: [ids.red, ids.green, ids.blue, ids.music],
  userId: null, planner: fake(plan()),
})
assert.equal(first.status, 'done', JSON.stringify(first))
assert.ok(first.clipCreated && first.clipNodeId && first.filmNodeId, '剪辑卡和成片卡都该有')
assert.ok(Math.abs(first.seconds! - 9) < 0.25, '成片该 9 秒：' + first.seconds)
assert.ok(first.checks.every((c) => c.pass), JSON.stringify(first.checks))
const card = nodes.get(first.clipNodeId!)!
const tl = card.data.clipTimelineData as { clips: Record<string, any>[]; videoAudioVolume: number }
const vids = tl.clips.filter((c) => c.type === 'video')
const auds = tl.clips.filter((c) => c.type === 'audio')
assert.equal(vids.length, 3)
assert.deepEqual(vids.map((c) => c.transitionIn?.type ?? null), [null, 'fade', 'fade'], '转场要写进时间线，挂在后一段上')
assert.equal(auds.length, 1)
assert.equal(auds[0]!.decibel, -18)
const bed = nodes.get(auds[0]!.sourceNodeId)!
assert.equal(bed.type, 'audio')
assert.equal((bed.data.musicBed as any).source, ids.music, '铺好的配乐卡要记着原曲')
assert.ok((bed.data.musicBed as any).loops >= 3, '4 秒铺 9 秒至少循环 3 遍')
assert.ok(Math.abs(auds[0]!.duration - 9) < 0.1, '配乐该铺满：' + auds[0]!.duration)
const wired = new Set(edges.incoming(card.id).map((e) => e.sourceId))
for (const id of [ids.red, ids.green, ids.blue, bed.id]) assert.ok(wired.has(id), '时间线用到的卡都得连上：' + id)
assert.ok(first.did.some((s) => s.includes('叠化')) && first.did.some((s) => s.includes('-18 dB')), JSON.stringify(first.did))
assert.ok(first.adjustments.some((s) => s.includes('循环')), '循环铺满要说出来：' + JSON.stringify(first.adjustments))
// 叠化中点画面是两段混出来的（红 → 绿，3.0 秒），不是硬切
const px = execFileSync('ffmpeg', ['-v', 'error', '-ss', '3.0', '-i', join(dir, first.file!), '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'])
assert.ok(px[0]! > 60 && px[1]! > 40, '3.0 秒该是红绿混合：' + [...px].join(','))

// 2. 接着改同一张卡：不给素材，沿用时间线里的；配乐复用那张铺好的卡，不再多建一张；规划看到的是原曲 id
const audiosBefore = nodes.list(film.id).filter((n) => n.type === 'audio').length
const rev = Number(card.data.smartCutRevision)
const second = await editVideoOnCanvas({
  filmId: film.id, brief: '音乐再小一点，去掉转场', sourceIds: [], clipNodeId: card.id, userId: null,
  planner: fake(plan({ transitions: [], music: [{ sourceNodeId: ids.music, start: 0, end: -1, decibel: -24, loop: true, fadeIn: 1, fadeOut: 2 }] })),
})
assert.equal(second.status, 'done', JSON.stringify(second))
assert.equal(nodes.list(film.id).filter((n) => n.type === 'audio').length, audiosBefore, '同一张剪辑卡 + 同一段曲子要复用铺好的配乐卡')
const sent = JSON.parse(asked.at(-1)!.text)
assert.ok(sent.current && sent.current.music[0].sourceNodeId === ids.music, '规划看到的是原曲，不是铺好的那张')
assert.ok(sent.sources.some((s: any) => s.id === ids.music), '沿用时间线时原曲要回到素材里')
const card2 = nodes.get(card.id)!
assert.equal(Number(card2.data.smartCutRevision) > rev, true, '修订号要往前走')
assert.ok((card2.data.clipTimelineData as any).clips.every((c: any) => !c.transitionIn))

// 2b. 规划期间剪辑台上有人动了这张卡：不覆盖他，回「没做完」而不是抛（抛了会被会话层当成结果未确认、整轮停掉）
const racing = {
  models: [{}],
  ask: async () => {
    const cur = nodes.get(card.id)!
    nodes.update(card.id, { data: { ...cur.data, smartCutRevision: Number(cur.data.smartCutRevision) + 1 } })
    return { text: JSON.stringify(plan()) } as never
  },
}
const raced = await editVideoOnCanvas({ filmId: film.id, brief: '再加点音乐', sourceIds: [], clipNodeId: card.id, userId: null, planner: racing })
assert.equal(raced.status, 'failed')
assert.match(raced.message ?? '', /别处被改过/)

// 2c. 规划把做不了的效果写成「替你定的」（10-13 预演真出过）：不进自动调整、改记进没做到；「这一版」按编译结果写，不用它的话
const liar = await editVideoOnCanvas({
  filmId: film.id, brief: '推门那一下加个开门音效', sourceIds: [ids.red, ids.green, ids.music], userId: null,
  planner: fake(plan({ summary: '在推门处加了开门音效', assumptions: ['转场用 0.5 秒叠化', '第 3 秒推门处加了开门音效'],
    clips: [{ sourceNodeId: ids.red, from: 0, to: 3 }, { sourceNodeId: ids.green, from: 0, to: 3 }], transitions: [{ after: 0, type: 'fade', duration: 0.5 }] })),
})
assert.equal(liar.status, 'done', JSON.stringify(liar))
assert.ok(!liar.adjustments.some((s) => s.includes('音效')), '做不了的不能进自动调整：' + JSON.stringify(liar.adjustments))
assert.ok(liar.adjustments.includes('转场用 0.5 秒叠化'), '正常的说明照留')
assert.ok(liar.notDone.some((s) => s.includes('音效') && s.includes('实际没有')), JSON.stringify(liar.notDone))
assert.ok(!liar.summary.includes('音效'), '这一版要按编译结果写：' + liar.summary)

// 2d. 画面那几样：标题、圆形描边画中画、冷调、首尾黑场 —— 进时间线、导出后量得到
const fx = await editVideoOnCanvas({
  filmId: film.id, brief: '片头黑场淡入、片尾淡出到黑，整体冷色，开头一个大标题，第 3 秒起蓝色那段做圆形画中画在右下角',
  sourceIds: [ids.red, ids.green, ids.blue], userId: null,
  planner: fake(plan({
    clips: [{ sourceNodeId: ids.red, from: 0, to: 3 }, { sourceNodeId: ids.green, from: 0, to: 3 }], transitions: [], music: [],
    texts: [{ text: '雪夜', start: 0.5, end: 2.5, kind: 'title', position: 'center' }],
    pip: [{ sourceNodeId: ids.blue, from: 0, to: 2, start: 3, corner: 'bottom-right', sizePct: 30, shape: 'circle', border: true }],
    colorGrade: { preset: 'cool', strength: 100 }, fadeIn: 0.5, fadeOut: 0.5, fadeColor: 'black',
  })),
})
assert.equal(fx.status, 'done', JSON.stringify(fx))
for (const word of ['片头淡入', '片尾淡出', '标题「雪夜」']) assert.ok(fx.checks.some((c) => c.check.startsWith(word) && c.pass), word + ' 验收没过：' + JSON.stringify(fx.checks))
const fxt = nodes.get(fx.clipNodeId!)!.data.clipTimelineData as Record<string, any>
assert.deepEqual(fxt.colorGrade, { preset: 'cool', strength: 100 })
assert.equal(fxt.fadeIn.duration, 0.5)
const pipClip = fxt.clips.find((c: any) => c.zIndex === 1)
assert.ok(pipClip && pipClip.mask?.shape === 'circle' && pipClip.mask.borderWidth > 0 && pipClip.embedAudioMuted === true, JSON.stringify(pipClip))
assert.ok(/雪夜/.test(fxt.overlayHtmlInline), '标题要进文字层')
assert.ok(fx.did.some((s) => s.includes('画中画')) && fx.did.some((s) => s.includes('冷调')), JSON.stringify(fx.did))
// 画中画在右下角：4 秒那一帧右下区域是蓝的，左上区域还是绿的（冷调之后）
const at = (x: number, y: number) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', '4', '-i', join(dir, fx.file!), '-frames:v', '1', '-vf', `crop=w=4:h=4:x=${x}:y=${y},scale=1:1`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'])]
// 成片尺寸按真文件量；圆心照编译的算法：宽 30%、边距 4% → 圆心在 (0.81W, H - 0.19W)
const [fw, fh] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', join(dir, fx.file!)]).toString().trim().split(',').map(Number) as [number, number]
const br = at(Math.round(fw * 0.81), Math.round(fh - fw * 0.19)), topLeft = at(20, 20)
assert.ok(br[2]! > br[1]! && topLeft[1]! > topLeft[2]!, `右下该是画中画的蓝、左上该是主画面的绿：${br} / ${topLeft}`)

// 2e. 接着改别的（只动配乐）时，字没变就原样留着剪辑台里调过的文字层
const styled = (nodes.get(fx.clipNodeId!)!.data.clipTimelineData as any).overlayHtmlInline.replace('#FFFFFF', '#FFEE00')
nodes.update(fx.clipNodeId!, { data: { ...nodes.get(fx.clipNodeId!)!.data, clipTimelineData: { ...(nodes.get(fx.clipNodeId!)!.data.clipTimelineData as object), overlayHtmlInline: styled } } })
const keep = await editVideoOnCanvas({
  filmId: film.id, brief: '再加上配乐', sourceIds: [ids.music], clipNodeId: fx.clipNodeId, userId: null,
  planner: fake(plan({
    clips: [{ sourceNodeId: ids.red, from: 0, to: 3 }, { sourceNodeId: ids.green, from: 0, to: 3 }], transitions: [],
    texts: [{ text: '雪夜', start: 0.5, end: 2.5, kind: 'title', position: 'center' }],
    music: [{ sourceNodeId: ids.music, start: 0, end: -1, decibel: -18, loop: true, fadeIn: 0, fadeOut: 0 }],
  })),
})
assert.equal(keep.status, 'done', '接着改时另给的配乐要和原有素材合在一起：' + JSON.stringify(keep))
const sentKeep = JSON.parse(asked.at(-1)!.text)
for (const id of [ids.red, ids.green, ids.blue, ids.music]) assert.ok(sentKeep.sources.some((s: any) => s.id === id), '素材少了 ' + id)
assert.ok(sentKeep.current.texts.length === 1 && sentKeep.current.pip.length === 1 && sentKeep.current.colorGrade?.preset === 'cool', '规划要看得见已有的字、画中画、调色：' + JSON.stringify(sentKeep.current))
assert.ok((nodes.get(fx.clipNodeId!)!.data.clipTimelineData as any).overlayHtmlInline.includes('#FFEE00'), '字没变，剪辑台里改过的颜色要留着')
assert.ok(keep.did.some((s) => s.includes('原样保留')), JSON.stringify(keep.did))


// 2f. 旁白：语音卡上的原文配字幕（规划改了字也不用），配乐在旁白那几秒切开压低，旁白占配乐后面那条音轨
ff(['-f', 'lavfi', '-i', 'sine=frequency=500:duration=2', '-ac', '2', join(dir, 'uploads', 't', 'voice.mp3')])
ids.voice = nodes.create(film.id, { type: 'audio', name: '旁白', params: { path: 'uploads/t/voice.mp3', model: 'speech-2.8-hd', prompt: '那一晚，雪下得很安静' } }).id
const vo = await editVideoOnCanvas({
  filmId: film.id, brief: '第 1 秒起加旁白配字幕，配乐让一让', sourceIds: [ids.red, ids.green, ids.music, ids.voice], userId: null,
  planner: fake(plan({
    clips: [{ sourceNodeId: ids.red, from: 0, to: 3 }, { sourceNodeId: ids.green, from: 0, to: 3 }], transitions: [],
    music: [{ sourceNodeId: ids.music, start: 0, end: -1, decibel: -12, loop: true, fadeIn: 0, fadeOut: 0 }],
    sounds: [{ sourceNodeId: ids.voice, start: 1, decibel: 0, kind: 'voice', subtitle: '那天晚上雪很静' }], duckMusic: -8,
    // 真模型试出来的：旁白那句又写进了 texts，要跳过
    texts: [{ text: '那一晚，雪下得很安静', start: 1, end: 3, kind: 'caption', position: 'bottom' }],
  })),
})
assert.equal(vo.status, 'done', JSON.stringify(vo))
const sentVo = JSON.parse(asked.at(-1)!.text)
assert.equal(sentVo.sources.find((s: any) => s.id === ids.voice)?.script, '那一晚，雪下得很安静', '语音卡的原文要给规划看')
const vt = nodes.get(vo.clipNodeId!)!.data.clipTimelineData as any
const musicPieces = vt.clips.filter((c: any) => c.type === 'audio' && c.zIndex === 0).sort((a: any, b: any) => a.startTime - b.startTime)
assert.deepEqual(musicPieces.map((c: any) => c.decibel), [-12, -20, -12], '配乐要在旁白 1–3 秒那段压低 8 dB：' + JSON.stringify(musicPieces))
assert.ok(Math.abs(musicPieces[1].startTime - 1) < 0.01 && Math.abs(musicPieces[1].sourceOffset - 1) < 0.01, '切开的那段要接着原来的位置往下放')
const voiceClip = vt.clips.find((c: any) => c.type === 'audio' && c.sourceNodeId === ids.voice)
assert.ok(voiceClip && voiceClip.zIndex === 1 && voiceClip.startTime === 1, JSON.stringify(voiceClip))
assert.ok(/那一晚/.test(vt.overlayHtmlInline) && !/那天晚上/.test(vt.overlayHtmlInline), '字幕照卡上的原文')
assert.ok(!vo.did.some((s) => s.includes('字幕「那一晚，雪下得很安静」')), '旁白那句不能又单独出一条字幕：' + JSON.stringify(vo.did))
assert.ok(vo.adjustments.some((s) => s.includes('原文')), '改了字要说出来：' + JSON.stringify(vo.adjustments))
assert.ok(vo.did.some((s) => s.startsWith('旁白')) && vo.did.some((s) => s.includes('压低 8 dB')), JSON.stringify(vo.did))

// 3. 要问人：画布一点不动
const before = nodes.list(film.id).length
const q = await editVideoOnCanvas({
  filmId: film.id, brief: '配个音乐', sourceIds: [ids.red, ids.music], userId: null,
  planner: fake(plan({ question: '用哪段音乐？', clips: [], transitions: [], music: [] })),
})
assert.equal(q.status, 'question')
assert.equal(q.question, '用哪段音乐？')
assert.equal(nodes.list(film.id).length, before, '问人的时候不该建卡')

// 4. 第一位交回坏 JSON → 换下一位，并说出来
const fb = await editVideoOnCanvas({
  filmId: film.id, brief: '红绿两段接起来', sourceIds: [ids.red, ids.green], userId: null,
  planner: fake('{"clips":[{"sourceNodeId":', plan({ clips: [{ sourceNodeId: ids.red, from: 0, to: 3 }, { sourceNodeId: ids.green, from: 0, to: 3 }], transitions: [], music: [] })),
})
assert.equal(fb.status, 'done', JSON.stringify(fb))
assert.equal(asked.at(-1)!.model, 'fallback')
assert.ok(fb.adjustments.some((s) => s.includes('fallback')), JSON.stringify(fb.adjustments))

// 5. 动手之前就拒：不在这部片、没有视频
await assert.rejects(editVideoOnCanvas({ filmId: film.id, brief: 'x', sourceIds: ['nope'], userId: null, planner: fake() }), EditVideoRefused)
await assert.rejects(editVideoOnCanvas({ filmId: film.id, brief: 'x', sourceIds: [ids.music], userId: null, planner: fake() }), EditVideoRefused)

// 6. 编译：越界的夹回来并记账，认不出的跳过并说
const src = [
  { id: 'a', name: 'A', kind: 'video' as const, duration: 2, hasAudio: true, width: 320, height: 180 },
  { id: 'b', name: 'B', kind: 'video' as const, duration: 3, hasAudio: true, width: 320, height: 180 },
  { id: 'm', name: 'M', kind: 'audio' as const, duration: 30, hasAudio: true, width: 0, height: 0 },
]
const c = compilePlan({ ...plan(), clips: [{ sourceNodeId: 'a', from: 0, to: 9 }, { sourceNodeId: 'b', from: 2.95, to: 3 }],
  transitions: [{ after: 0, type: 'fade', duration: 30 }, { after: 5, type: 'fade', duration: 1 }],
  music: [{ sourceNodeId: 'zz', start: 0, end: -1, decibel: -12, loop: false, fadeIn: 0, fadeOut: 0 }, { sourceNodeId: 'm', start: 1, end: 99, decibel: -99, loop: false, fadeIn: 0, fadeOut: 0 }] }, src)
assert.equal(c.total, 5)
assert.equal(c.music.length, 1)
assert.equal(c.music[0]!.decibel, -60)
assert.equal(c.music[0]!.seconds, 4)
for (const word of ['出点', '整段', '超出范围', '接点不存在', '不在素材里']) assert.ok(c.adjust.some((s) => s.includes(word)), word + ' 没记进自动调整：' + JSON.stringify(c.adjust))
assert.throws(() => compilePlan({ ...plan(), clips: [] }, src), /一段画面都没有/)

// 7. 字幕对时（10-15，按真实语音对句）：句子分界吸到停顿上，不按字数平均分
const spans = alignPieces(['雪落了一夜', '收好伞，推开门', '暖光涌进来'], [[0.5, 1.7], [2.5, 3.3], [4.0, 4.9], [6.2, 7.5]], 8)
assert.deepEqual(spans, [[0.5, 1.7], [2.5, 4.9], [6.2, 7.5]], '三句要落在三次说话上（中间那句自己有个逗号停顿，不该被切开）：' + JSON.stringify(spans))
assert.deepEqual(alignPieces(['一二', '三四'], [], 4), [[0, 2], [2, 4]], '量不出出声段时按字数分')

// 8. 装轨（10-15，3 段配乐 + 8 段旁白撞 8 轨上限丢了 3 段）：前后接着的配乐共用一条，一句接一句的旁白共用一条
const packSrc = [
  { id: 'v', name: 'V', kind: 'video' as const, duration: 20, hasAudio: true, width: 320, height: 180 },
  ...['a', 'b', 'c'].map((id) => ({ id, name: id, kind: 'audio' as const, duration: 50, hasAudio: true, width: 0, height: 0 })),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ id: 'n' + i, name: '旁白' + i, kind: 'audio' as const, duration: 2, hasAudio: true, width: 0, height: 0 })),
]
const pk = compilePlan({ ...plan(), clips: [{ sourceNodeId: 'v', from: 0, to: 20 }], transitions: [],
  music: [['a', 0, 5], ['b', 5, 12], ['c', 12, -1]].map(([id, start, end]) => ({ sourceNodeId: id as string, start: start as number, end: end as number, decibel: -12, loop: false, fadeIn: 0, fadeOut: 0 })),
  sounds: [1, 3, 5.5, 8, 10, 13, 15, 17].map((start, i) => ({ sourceNodeId: 'n' + (i + 1), start, decibel: 0, kind: 'voice' as const, subtitle: '' })) }, packSrc)
assert.equal(pk.sounds.length, 8, '8 段旁白一段都不能丢：' + JSON.stringify(pk.adjust))
assert.deepEqual([pk.musicTracks, ...pk.music.map((m) => m.track), ...new Set(pk.sounds.map((s) => s.track))], [1, 0, 0, 0, 0], '配乐一条轨、旁白一条轨')
const overlap = compilePlan({ ...plan(), clips: [{ sourceNodeId: 'v', from: 0, to: 20 }], transitions: [], music: [],
  sounds: [{ sourceNodeId: 'n1', start: 1, decibel: 0, kind: 'voice', subtitle: '' }, { sourceNodeId: 'n2', start: 2, decibel: 0, kind: 'sfx', subtitle: '' }] }, packSrc)
assert.deepEqual(overlap.sounds.map((s) => s.track), [0, 1], '叠着的两段才分两条轨')

// 9. 旁白比画面长（末段定格延到旁白念完再留 0.3 秒；原来是把旁白截到片尾）
const hd = compilePlan({ ...plan(), clips: [{ sourceNodeId: 'v', from: 0, to: 3 }], transitions: [],
  music: [{ sourceNodeId: 'a', start: 0, end: -1, decibel: -12, loop: false, fadeIn: 0, fadeOut: 0 }],
  sounds: [{ sourceNodeId: 'n1', start: 2.5, decibel: 0, kind: 'voice', subtitle: '' }] }, packSrc)
assert.ok(hd.hold && Math.abs(hd.hold.seconds - 1.8) < 0.001 && Math.abs(hd.total - 4.8) < 0.001, '3 秒画面 + 2.5 秒起 2 秒旁白 → 定格 1.8 秒、共 4.8 秒：' + JSON.stringify(hd.hold) + ' ' + hd.total)
assert.ok(Math.abs(hd.sounds[0]!.seconds - 2) < 0.001 && !hd.adjust.some((s) => s.includes('截到片尾')), '旁白不再截：' + JSON.stringify(hd.adjust))
assert.ok(Math.abs(hd.music[0]!.seconds - 4.8) < 0.001, '铺满全片的配乐连定格那段一起铺')
assert.ok(hd.adjust.some((s) => s.includes('定格')), '定格要记进自动调整')

// 10. 真导出：31 张素材（原来 30 张就拒）+ 一段带停顿、比画面长的旁白 → 定格卡、字幕对到停顿上、先粗剪再包装、字幕验收
const many = Array.from({ length: 29 }, (_, i) => nodes.create(film.id, { type: 'upload', name: '备用' + i, params: { path: 'uploads/t/blue.mp4' } }).id)
ff(['-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*440*t)*lt(mod(t\\,1.5)\\,1):s=44100:d=4.5', '-ac', '2', join(dir, 'uploads', 't', 'voice3.mp3')])
ids.voice3 = nodes.create(film.id, { type: 'audio', name: '旁白三句', params: { path: 'uploads/t/voice3.mp3', model: 'speech-2.8-hd', prompt: '雪落了一夜。收好伞推开门。暖光涌进来。' } }).id
const notes: string[] = []
const hv = await editVideoOnCanvas({
  filmId: film.id, brief: '红色那段，0.5 秒起加旁白配字幕', sourceIds: [ids.red, ids.voice3, ...many], userId: null, onNote: (m) => notes.push(m),
  planner: fake(plan({ clips: [{ sourceNodeId: ids.red, from: 0, to: 3 }], transitions: [], music: [],
    sounds: [{ sourceNodeId: ids.voice3, start: 0.5, decibel: 0, kind: 'voice', subtitle: '雪落了一夜。收好伞推开门。暖光涌进来。' }] })),
})
assert.equal(hv.status, 'done', JSON.stringify(hv))
assert.ok(Math.abs(hv.seconds! - 5.3) < 0.25, '3 秒画面 + 0.5 秒起 4.5 秒旁白 → 定格到 5.3 秒：' + hv.seconds)
const ht = nodes.get(hv.clipNodeId!)!.data.clipTimelineData as any
const holdClip = ht.clips.find((c: any) => c.type === 'video' && nodes.get(c.sourceNodeId)?.data.holdFrame)
assert.ok(holdClip && Math.abs(holdClip.startTime - 3) < 0.01, '定格那段接在主轨最后：' + JSON.stringify(ht.clips))
assert.ok(edges.incoming(hv.clipNodeId!).some((e) => e.sourceId === holdClip.sourceNodeId), '定格卡要连到剪辑卡上')
const capLines = hv.did.filter((s) => s.startsWith('字幕'))
assert.equal(capLines.length, 3, JSON.stringify(hv.did))
const capStarts = capLines.map((s) => Number(s.match(/」([\d.]+)–/)![1]))
assert.ok(Math.abs(capStarts[1]! - 2.0) < 0.15 && Math.abs(capStarts[2]! - 3.5) < 0.15, '第二、三句要对到 1.5 / 3.0 秒那两次出声（+0.5 起点）：' + JSON.stringify(capLines))
assert.ok(hv.checks.some((c) => c.check.startsWith('字幕') && c.pass), '字幕要量到：' + JSON.stringify(hv.checks))
assert.ok(notes.some((m) => m.startsWith('粗剪')) && notes.some((m) => m.startsWith('包装')), '有字时导出分两遍并报进度：' + JSON.stringify(notes))
// 接着改同一张：定格卡不当素材、复用同一张，不再多建
const holdsBefore = nodes.list(film.id).filter((n) => n.data.holdFrame).length
const hv2 = await editVideoOnCanvas({
  filmId: film.id, brief: '旁白音量小一点', sourceIds: [], clipNodeId: hv.clipNodeId, userId: null,
  planner: fake(plan({ clips: [{ sourceNodeId: ids.red, from: 0, to: 3 }], transitions: [], music: [],
    sounds: [{ sourceNodeId: ids.voice3, start: 0.5, decibel: -3, kind: 'voice', subtitle: '雪落了一夜。收好伞推开门。暖光涌进来。' }] })),
})
assert.equal(hv2.status, 'done', JSON.stringify(hv2))
assert.ok(!JSON.parse(asked.at(-1)!.text).sources.some((s: any) => s.id === holdClip.sourceNodeId), '定格卡不能回到素材里')
assert.equal(nodes.list(film.id).filter((n) => n.data.holdFrame).length, holdsBefore, '同一张剪辑卡复用同一张定格卡')

console.log('PASS edit_video: 叠化进时间线 + 配乐循环铺床 + 导出验收；标题 / 圆形描边画中画 / 冷调 / 首尾黑场进时间线并量帧验收；旁白照原文配字幕、配乐让路；续改合并素材、字没变保留样式；规划说没做的改记没做到；问人不动画布；坏计划换位；编译夹值记账；字幕对到停顿、配乐旁白装轨、旁白长了末帧定格、31 张素材不拒、先粗剪再包装、字幕验收：' + dir)
