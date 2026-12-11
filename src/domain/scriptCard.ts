import { createHash, randomUUID } from 'node:crypto'
import { artifacts, edges, llmSpend, nodes } from '../db/index.ts'
import { COMPOSE_MAX_CONTEXT, COMPOSE_MAX_SHOTS, composePrompts, REFERENCE_IMAGE_RULES, type ComposeShotIn } from '../pipeline/compose.ts'
import type { ScriptResult } from '../pipeline/script.ts'
import { findFreeSpot, groupNodesByName, uniqueNodeName } from './graph.ts'
import { NODE_SPECS, validateParams } from './nodeTypes.ts'
import type { GraphNode } from './types.ts'

/**
 * 脚本卡（script-v2）自己的数据层。
 *
 * **镜头行和资产都存在卡上**（`node.data.rows` / `node.data.assets`），不写片子的分镜表、
 * 不写资产库 —— 2026-09-24 用户拍板「存卡上」。理由是：
 * 一张画布可以摆好几张脚本卡，各自一套镜头和角色，互不干扰。
 * 片子级分镜表（shots 表）照旧给画布 Agent、CLI、用户自带的 AI 用，那是另一条路。
 *
 * 画面一律落在画布上的普通卡片里，分三组：
 *   {片名}资产组      —— 每个资产一张图片卡，提示词就是资产描述（整段设定图配方），连到脚本卡
 *   分镜图 · {片名}   —— 每镜一张图片卡，提示词是合成好的分镜提示词，资产卡连进来当参考图
 *   {片名}-视频组     —— 每镜一张视频卡，提示词是视频运动提示词，资产卡连进来（全能参考）
 * 这样出图、报价、整组执行、重抽都走现成的卡片那条路，不另起一套下单逻辑。
 */

export type CardAssetRole = 'character' | 'scene' | 'prop'

export interface CardAsset {
  /** 卡内 id：char-1 / scene-2 / prop-3，行里的引用都指向它 */
  id: string
  role: CardAssetRole
  name: string
  /** 整段设定图配方（外貌 + 版式要求 + 视觉风格），出图时原样当提示词 */
  description: string
  /** 画布上那张出图卡。图就是那张卡的产物，删掉卡就回到「待生成」 */
  linkedNodeId: string | null
  createdAt: number
  updatedAt: number
}

export interface CardDialogueLine {
  text: string
  /** 卡内角色 id；旁白可以空 */
  characterRef: string
  kind: 'speech' | 'voiceover'
}

export interface CardRow {
  id: string
  shotNumber: number
  durationSeconds: number
  plotDescription: string
  plotDescriptionEntityRefs: { text: string; assetId: string }[]
  characterIds: string[]
  sceneAssetIds: string[]
  propAssetIds: string[]
  cinematics: { shotSize: string; cameraMovement: string; lighting: string }
  shotSize: string
  emotion: string
  characterAction: string
  lightingAndAtmosphere: string
  audioEffects: string
  dialogue: string
  dialogueLines: CardDialogueLine[]
  imageGenerationPrompt: string
  videoMotionPrompt: string
  imagePromptState: 'none' | 'synced' | 'changed'
  videoPromptState: 'none' | 'synced' | 'changed'
  /** 合成那一刻的内容指纹。行再被改，界面据此标「内容已变更」 */
  textHash: string
  /** 行标注色：'' / red / yellow / green / blue / gray */
  color: string
  imageNodeId?: string
  videoNodeId?: string
}

export interface CardAssets { characters: CardAsset[]; scenes: CardAsset[]; props: CardAsset[] }

const ROLE_KEY: Record<CardAssetRole, keyof CardAssets> = { character: 'characters', scene: 'scenes', prop: 'props' }
const ROLE_PREFIX: Record<CardAssetRole, string> = { character: 'char', scene: 'scene', prop: 'prop' }
const ROLE_LABEL: Record<CardAssetRole, string> = { character: '角色', scene: '场景', prop: '道具' }

export function cardAssets(node: GraphNode): CardAssets {
  const raw = (node.data.assets ?? {}) as Partial<Record<keyof CardAssets, unknown>>
  const list = (k: keyof CardAssets) => (Array.isArray(raw[k]) ? raw[k] as CardAsset[] : [])
  return { characters: list('characters'), scenes: list('scenes'), props: list('props') }
}

export function allAssets(a: CardAssets): CardAsset[] {
  return [...a.characters, ...a.scenes, ...a.props]
}

export function cardRows(node: GraphNode): CardRow[] {
  return Array.isArray(node.data.rows) ? node.data.rows as CardRow[] : []
}

/** 行的内容指纹：只算会影响提示词的那几格。行标注色、提示词本身不算 */
export function rowTextHash(r: CardRow): string {
  const pick = [
    r.durationSeconds, r.plotDescription, r.shotSize, r.cinematics?.cameraMovement, r.lightingAndAtmosphere,
    r.audioEffects, r.emotion, r.characterAction, JSON.stringify(r.dialogueLines ?? []),
    (r.characterIds ?? []).join(','), (r.sceneAssetIds ?? []).join(','), (r.propAssetIds ?? []).join(','),
  ].join('\u0001')
  return createHash('sha256').update(pick).digest('hex').slice(0, 8)
}

/**
 * 设定图配方，三类各一段：
 * 前半是「名称：…。描述：…」，后半是固定的构图规范，末尾挂 [视觉风格：…]。
 * 整段存进描述、出图时原样当提示词，所以「一键生成所有资产」窗里改描述就是改提示词。
 */
const SHEET_RULES: Record<CardAssetRole, string> = {
  character: '版式：角色四视图设定稿，横幅，纯白底，摄影棚中性平光。'
    + '左侧三分之一宽放正面头像特写，右侧三分之二宽并排放全身正面、全身左侧面、全身背面三张；'
    + '四格之间用 2px 浅灰（#E2E2E2）细线隔开，画面里除人物外什么都没有。'
    + '打光：柔和的前侧光，轮廓清楚，肤色自然，五官清晰、服装看得清；平视机位，全身完整入画、不裁切。'
    + '禁止：手里拿任何东西（道具、武器、食物、饮料都不要，双手空着）；夸张动作、情绪表情、遮挡脸部；'
    + '任何环境背景（只要白底）；第二个人物；文字、水印、标注、界面元素；过度风格化。'
    + '四个视图里的五官、发型、身材、服装必须完全一致。',
  scene: '版式：场景四视角设定稿，横幅，2×2 等分网格，每格是一张独立的 16:9 横幅大全景。'
    + '格 1：机位在场景正前方中轴线上，正对中心，构图居中；格 2：机位移到左前方 45°；'
    + '格 3：机位移到右前方 45°；格 4：机位站在场景最深处朝外拍，构图居中。'
    + '四格必须是同一个地方、同一时刻、同一天气、同一光源、同样的空间结构和美术风格；'
    + '环境清楚、细节多、景深深、光线自然。'
    + '禁止：出现任何人（这是空景参考，必须无人）；四格画成四个不同的地方；鱼眼、极端俯仰、透视变形；'
    + '文字、水印、边框、标注、界面元素。',
  prop: '版式：道具六视图展示稿，横幅，2 行 3 列网格，依次是正前、正后、正左、正右、正上俯视、正下仰视六个正投影角度；'
    + '纯白底，产品棚拍。六格是同一件道具，材质、颜色、比例、结构完全一致；'
    + '用超长焦把透视变形压到最小，每格都端正居中。'
    + '禁止：人、手、脚、场景、建筑、别的道具；文字、水印、logo、界面元素。',
}

export function sheetDescription(role: CardAssetRole, name: string, desc: string, style: string): string {
  const head = `名称：${name}。描述：${desc.trim().replace(/[。.]?$/, '。')}`
  return [head, SHEET_RULES[role], style.trim() ? `[视觉风格：${style.trim()}]` : ''].filter(Boolean).join('')
}

/** 正文里出现了哪些资产名。长名字先扫，免得「林默的父亲」被「林默」吃掉一半 */
export function scanEntityRefs(text: string, list: CardAsset[]): { text: string; assetId: string }[] {
  const out: { text: string; assetId: string }[] = []
  const seen = new Set<string>()
  for (const a of [...list].sort((x, y) => y.name.length - x.name.length)) {
    const n = a.name.trim()
    if (!n || seen.has(a.id) || !text.includes(n)) continue
    seen.add(a.id)
    out.push({ text: n, assetId: a.id })
  }
  return out
}

/**
 * 模型给的对白是一整串（「皇帝：此诗当传万世。」「[旁白]既来盛唐…」），拆成 dialogueLines 的形状。
 * 冒号前是角色名就挂到那个角色上，认不出就当台词但不绑人。
 */
export function parseDialogue(raw: string, chars: CardAsset[]): CardDialogueLine[] {
  const out: CardDialogueLine[] = []
  for (const piece of String(raw || '').split(/\n+/).map((s) => s.trim()).filter(Boolean)) {
    if (piece === '无' || piece === '-' || piece === '（无）') continue
    const vo = piece.match(/^[[【(（]?\s*(旁白|画外音|VO)\s*[\]】)）:：]?\s*(.+)$/i)
    if (vo) { out.push({ text: vo[2]!.trim(), characterRef: '', kind: 'voiceover' }); continue }
    const said = piece.match(/^([^：:「“"]{1,16})\s*[：:]\s*(.+)$/)
    if (said) {
      const who = said[1]!.replace(/[（(].*$/, '').trim()
      const hit = chars.find((c) => c.name === who || c.name.includes(who) || who.includes(c.name))
      out.push({ text: said[2]!.replace(/^[「“"]|[」”"]$/g, '').trim(), characterRef: hit?.id ?? '', kind: 'speech' })
      continue
    }
    out.push({ text: piece.replace(/^[「“"]|[」”"]$/g, ''), characterRef: '', kind: 'speech' })
  }
  return out
}

export function dialogueText(lines: CardDialogueLine[], chars: CardAsset[]): string {
  return lines.map((l) => {
    if (l.kind === 'voiceover') return `[旁白]${l.text}`
    const who = chars.find((c) => c.id === l.characterRef)?.name
    return who ? `${who}：${l.text}` : l.text
  }).join('\n')
}

/**
 * 第一阶段落卡：标题、风格、资产、镜头行，全部写在这张卡自己身上。
 *
 * 重新生成时**同名资产沿用原来那张出图卡**（linkedNodeId）—— 已经出好的角色图不该因为重拆一次剧本就作废。
 * 行的提示词清空、状态回到 none：新的行是新的内容，旧提示词对不上了。
 */
export function landScriptCard(
  node: GraphNode, r: ScriptResult, story: string,
  opt: { keepRows?: boolean; refNodes?: Map<string, string> } = {},
): { assets: number; rows: number } {
  const cur = nodes.get(node.id) ?? node
  const prev = allAssets(cardAssets(cur))
  const now = Date.now()
  const style = r.styleDescription.trim()
  const next: CardAssets = { characters: [], scenes: [], props: [] }
  const counter: Record<CardAssetRole, number> = { character: 0, scene: 0, prop: 0 }
  for (const a of r.assets) {
    const role: CardAssetRole | null = a.kind === 'character' ? 'character'
      : a.kind === 'location' || a.kind === 'scene' ? 'scene'
      : a.kind === 'prop' ? 'prop' : null
    if (!role) continue
    const old = prev.find((p) => p.role === role && p.name === a.name)
    const id = `${ROLE_PREFIX[role]}-${++counter[role]}`
    // 模型认出这个元素就是哪张入边图，就绑成那张卡。
    // 「linkedNodeId: 原有 || 图」：同名资产原来挂着的图优先，没挂图的才用模型认出来的那张
    const ref = a.sourceImageRef ? opt.refNodes?.get(a.sourceImageRef) : undefined
    const refNode = ref ? nodes.get(ref) : null
    next[ROLE_KEY[role]].push({
      id, role, name: a.name,
      description: old?.description || sheetDescription(role, a.name, a.description, style),
      linkedNodeId: old?.linkedNodeId && nodes.get(old.linkedNodeId) ? old.linkedNodeId
        : refNode && refNode.filmId === cur.filmId ? refNode.id : null,
      createdAt: old?.createdAt ?? now, updatedAt: now,
    })
  }
  const flat = allAssets(next)
  const byName = (role: CardAssetRole, n: string) => next[ROLE_KEY[role]].find((x) => x.name === n)?.id
  const rows: CardRow[] = r.shots.map((s, i) => {
    const row: CardRow = {
      id: `shot-${i + 1}`,
      shotNumber: i + 1,
      durationSeconds: s.durationSeconds,
      plotDescription: s.plotDescription,
      plotDescriptionEntityRefs: scanEntityRefs(s.plotDescription, flat),
      characterIds: s.characters.map((n) => byName('character', n)).filter((x): x is string => !!x),
      sceneAssetIds: [byName('scene', s.location)].filter((x): x is string => !!x),
      propAssetIds: s.props.map((n) => byName('prop', n)).filter((x): x is string => !!x),
      cinematics: { shotSize: s.shotSize, cameraMovement: s.cameraMovement, lighting: '' },
      shotSize: s.shotSize,
      emotion: s.emotion,
      characterAction: s.characterAction,
      lightingAndAtmosphere: s.lightingAndAtmosphere,
      audioEffects: s.audioEffects,
      dialogue: '',
      dialogueLines: parseDialogue(s.dialogue, next.characters),
      imageGenerationPrompt: '',
      videoMotionPrompt: '',
      imagePromptState: 'none',
      videoPromptState: 'none',
      textHash: '',
      color: '',
    }
    row.dialogue = dialogueText(row.dialogueLines, next.characters)
    row.textHash = rowTextHash(row)
    return row
  })
  const title = r.title.trim() || cur.name || '脚本'
  // 仅识别元素：资产更新，已经审过的镜头和提示词原样留着
  const keep = opt.keepRows ? cardRows(cur) : null
  nodes.update(node.id, {
    name: uniqueNodeName(node.filmId, 'script', title, node.id),
    data: {
      ...cur.data,
      title,
      styleDescription: style,
      assets: next,
      rows: keep ?? rows,
      originalStoryText: story,
      scriptStage: keep ? (cur.data.scriptStage ?? 'rows') : 'rows',
      lastRun: { at: now, assets: flat.length, shots: (keep ?? rows).length, model: r.model, points: r.points, notes: r.notes },
    },
  })
  return { assets: flat.length, rows: (keep ?? rows).length }
}

/** 一张卡（图片 / 素材）现在有没有画面 */
export function nodeHasImage(n: GraphNode | null | undefined): boolean {
  if (!n) return false
  if (n.type === 'upload') return typeof n.params.path === 'string' && !!n.params.path
  return !!artifacts.selectedForNode(n.id, 'image', null)?.path
}

function assetById(card: CardAssets, id: string): CardAsset | undefined {
  return allAssets(card).find((a) => a.id === id)
}

/**
 * 免费档「自动拼接」：不调模型，按列拼出两段。
 * 形状跟付费档的骨架一致（出场角色 / 背景场景 / 参考图使用规则 / 分段 / 视觉风格），
 * 只是每一段都是列里原样的字，没有模型那层改写。
 */
export function assembleRow(row: CardRow, card: CardAssets, style: string): { image: string; video: string } {
  const chars = row.characterIds.map((id) => assetById(card, id)).filter((a): a is CardAsset => !!a)
  const scene = row.sceneAssetIds.map((id) => assetById(card, id)).filter((a): a is CardAsset => !!a)
  const props = row.propAssetIds.map((id) => assetById(card, id)).filter((a): a is CardAsset => !!a)
  const tail = style.trim() ? `[视觉风格：${style.trim()}]` : ''
  const image = [
    row.shotSize ? `${row.shotSize}。` : '',
    row.plotDescription,
    row.lightingAndAtmosphere ? `${/[。.]$/.test(row.plotDescription) ? '' : '。'}${row.lightingAndAtmosphere}。` : '',
    row.cinematics?.cameraMovement ? `${row.cinematics.cameraMovement}。` : '',
    tail,
  ].join('')
  const talk = row.dialogueLines.map((l) => l.kind === 'voiceover'
    ? `旁白：${l.text}`
    : `${assetById(card, l.characterRef)?.name ?? '角色'}说：「${l.text}」`).join('\n')
  const video = [
    chars.length ? `出场角色：\n${chars.map((c) => c.name).join('\n')}` : '',
    scene.length || props.length ? `背景场景：\n${[...scene, ...props].map((a) => a.name).join('\n')}` : '',
    `参考图使用规则：\n${REFERENCE_IMAGE_RULES}`,
    [
      `0-${row.durationSeconds || 5}秒：`,
      `画面：${row.plotDescription}`,
      row.cinematics?.cameraMovement ? `运镜：${row.cinematics.cameraMovement}` : '',
      row.audioEffects ? `音效：${row.audioEffects}` : '',
      talk,
    ].filter(Boolean).join('\n'),
    tail,
  ].filter(Boolean).join('\n\n---\n\n')
  return { image, video }
}

function toComposeIn(row: CardRow, card: CardAssets): ComposeShotIn {
  const pick = (ids: string[]) => ids.map((id) => assetById(card, id)).filter((a): a is CardAsset => !!a)
    .map((a) => ({ name: a.name, description: a.description }))
  const loc = pick(row.sceneAssetIds)[0] ?? null
  return {
    shotNumber: row.shotNumber,
    durationSeconds: row.durationSeconds,
    plotDescription: row.plotDescription,
    shotSize: row.shotSize,
    cameraAngle: '',
    cameraMovement: row.cinematics?.cameraMovement ?? '',
    characterAction: row.characterAction,
    emotion: row.emotion,
    sceneTags: '',
    lightingAndAtmosphere: row.lightingAndAtmosphere,
    audioEffects: row.audioEffects,
    dialogue: dialogueText(row.dialogueLines, card.characters),
    characters: pick(row.characterIds),
    location: loc,
    props: pick(row.propAssetIds),
  }
}

export interface CardComposeReport {
  composed: number[]
  failed: number[]
  points: number
  model: string
  notes: string[]
}

/**
 * 合成最终提示词。mode='ai' 是付费档「智能合成」（和片子分镜表那条同一个 composePrompts，同一份骨架），
 * mode='assemble' 是免费档「自动拼接」。**只写这张卡的行**。
 */
export async function composeCard(node: GraphNode, opt: {
  rowIds?: string[]; mode: 'ai' | 'assemble'; model?: string; sub: string; signal?: AbortSignal
}): Promise<CardComposeReport> {
  const cur = nodes.get(node.id) ?? node
  const rows = cardRows(cur)
  if (!rows.length) throw new Error('这张脚本卡还没有镜头。先生成脚本')
  const card = cardAssets(cur)
  const style = String(cur.data.styleDescription ?? '')
  const want = opt.rowIds?.length ? new Set(opt.rowIds) : null
  const targets = rows.filter((r) => (want ? want.has(r.id) : true) && r.plotDescription.trim())
  if (!targets.length) throw new Error('选中的镜头都没有画面描述，没什么可合成的')
  const done = new Map<string, { image: string; video: string }>()
  const notes: string[] = []
  const failed: number[] = []
  let points = 0
  let model = ''

  if (opt.mode === 'assemble') {
    for (const r of targets) done.set(r.id, assembleRow(r, card, style))
  } else {
    for (let i = 0; i < targets.length; i += COMPOSE_MAX_SHOTS) {
      const batch = targets.slice(i, i + COMPOSE_MAX_SHOTS)
      const ids = new Set(batch.map((r) => r.id))
      const context = rows.filter((r) => !ids.has(r.id)).slice(0, COMPOSE_MAX_CONTEXT)
      const r = await composePrompts({
        shots: batch.map((x) => toComposeIn(x, card)),
        context: context.map((x) => toComposeIn(x, card)),
        visualStyle: style,
        storyText: String(cur.data.originalStoryText ?? ''),
        model: opt.model,
        signal: opt.signal,
        onNote: (m) => notes.push(m),
      })
      // 记账排在写卡之前：token 已经烧掉了，写卡失败也不能把这笔账吞了
      llmSpend.add({
        sub: opt.sub, kind: 'compose_prompts', ref: node.filmId, model: r.model,
        inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens,
        cachedTokens: r.usage.cachedTokens, cacheWriteTokens: r.usage.cacheWriteTokens,
        yuan: r.yuan, points: r.points,
      })
      points += r.points
      model = r.model
      const byNum = new Map(batch.map((x) => [x.shotNumber, x]))
      for (const c of r.shots) {
        const row = byNum.get(c.shotNumber)
        if (row) done.set(row.id, { image: c.imagePrompt, video: c.videoPrompt })
      }
      for (const x of batch) if (!done.has(x.id)) failed.push(x.shotNumber)
    }
  }

  // 合成期间用户可能改过别的行：重读一次再按 id 写回，只动合成出来的这几行
  const fresh = nodes.get(node.id) ?? cur
  const nextRows = cardRows(fresh).map((r) => {
    const got = done.get(r.id)
    if (!got) return r
    return {
      ...r,
      imageGenerationPrompt: got.image,
      videoMotionPrompt: got.video,
      imagePromptState: 'synced' as const,
      videoPromptState: 'synced' as const,
      textHash: rowTextHash(r),
    }
  })
  nodes.update(node.id, { data: { ...fresh.data, rows: nextRows, scriptStage: 'prompts' } })
  return { composed: targets.filter((r) => done.has(r.id)).map((r) => r.shotNumber), failed, points, model, notes }
}

/** 画布参数只收节点规格里声明过的键，值照 validateParams 的规矩收 */
function cleanParams(type: 'image' | 'video', raw: unknown, allow: string[]): Record<string, unknown> {
  const src = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const picked: Record<string, unknown> = {}
  for (const k of allow) if (src[k] !== undefined && src[k] !== null && src[k] !== '') picked[k] = src[k]
  const v = validateParams(type, picked)
  if (!v.ok) throw new Error(v.error)
  return v.value
}

function linkEdge(filmId: string, sourceId: string, targetId: string): void {
  if (edges.list(filmId).some((e) => e.sourceId === sourceId && e.targetId === targetId)) return
  edges.create(filmId, { sourceId, targetId, sourceHandle: 'out', targetHandle: 'in' })
}

/**
 * 资产换图 / 清图 / 删资产之后，把「资产图 → 脚本卡」那几条边对齐到新的 linkedNodeId。
 *
 * 换图补「新图 → 脚本卡」；
 * 换下来的、清掉的、删掉的那张，**只要别的资产不再指着它**，
 * 就删掉它连到脚本卡的边。那张图卡本身留在画布上，不删。
 * 两张资产共用一张图时，摘掉其中一张不断线 —— 另一张还在用它。
 */
function syncAssetEdges(script: GraphNode, before: (string | null)[], after: (string | null)[]): void {
  const was = new Set(before.filter((x): x is string => !!x))
  const now = new Set(after.filter((x): x is string => !!x))
  for (const id of now) if (!was.has(id) && nodes.get(id)) linkEdge(script.filmId, id, script.id)
  for (const id of was) {
    if (now.has(id)) continue
    for (const e of edges.list(script.filmId)) if (e.sourceId === id && e.targetId === script.id) edges.remove(e.id)
  }
}

/**
 * 一列卡的落点：找一块装得下整列的空地，从上往下排。
 * 用 findFreeSpot 找的是「整列那么大的一块」，不是一张卡 —— 一张一张找会被夹在别人的卡缝里，排不成一列。
 */
function columnSpot(script: GraphNode, count: number, size: { w: number; h: number }, gap: number) {
  const h = count * size.h + Math.max(0, count - 1) * gap
  return findFreeSpot(script.filmId, { w: size.w, h }, script, script.canvasId)
}

function markGroup(groupId: string, patch: Record<string, unknown>, drop: string[] = []) {
  const g = nodes.get(groupId)
  if (!g) return
  const data: Record<string, unknown> = { ...g.data, ...patch, groupLayoutMode: 'grid' }
  for (const k of drop) delete data[k]
  nodes.update(g.id, { data })
}

/**
 * 「一键生成所有资产」的建卡那一半：每个选中的资产一张图片卡（已有就复用并改提示词），
 * 连到脚本卡，收进「{片名}资产组」。**只建卡不下单** —— 跑是路由那层的事，那儿有报价和余额闸。
 */
export function materializeAssetCards(script: GraphNode, assetIds: string[], rawParams: unknown): { nodeIds: string[]; groupId: string } {
  const cur = nodes.get(script.id) ?? script
  const card = cardAssets(cur)
  const picked = allAssets(card).filter((a) => assetIds.includes(a.id))
  if (!picked.length) throw new Error('请先选择资产')
  const params = cleanParams('image', rawParams, ['model', 'aspectRatio', 'quality', 'renderQuality'])
  const size = NODE_SPECS.image.size
  const spot = columnSpot(cur, picked.length, size, 60)
  const ids: string[] = []
  let row = 0
  for (const a of picked) {
    const had = a.linkedNodeId ? nodes.get(a.linkedNodeId) : null
    const base = { ...(had?.params ?? {}), ...params, prompt: a.description, promptMode: 'manual' }
    if (had && had.type === 'image') {
      nodes.update(had.id, { params: base, name: had.name || a.name })
      ids.push(had.id)
    } else {
      const made = nodes.create(cur.filmId, {
        type: 'image', canvasId: cur.canvasId,
        name: uniqueNodeName(cur.filmId, 'image', a.name),
        x: spot.x, y: spot.y + row * (size.h + 60),
        params: base,
        data: { sourceScriptNodeId: cur.id, scriptAssetId: a.id },
      })
      a.linkedNodeId = made.id
      a.updatedAt = Date.now()
      ids.push(made.id)
      row++
    }
    linkEdge(cur.filmId, a.linkedNodeId!, cur.id)
  }
  const title = String(cur.data.title ?? cur.name ?? '脚本')
  const g = groupNodesByName(cur.filmId, `${title}资产组`, ids)
  /* 资产组是普通组：只写 name / childNodeIds / autoResize / layout，
   * 不写 sourceScriptNodeId —— 所以它没有口，也不参与脚本组的解绑（groups.ts groupHasPorts）。
   * 按名字复用的老组可能还带着那一格（2026-09-25 之前写过），这儿顺手删掉。 */
  markGroup(g.id, { scriptGroupKind: 'assets', childNodeIds: ids }, ['sourceScriptNodeId'])
  const fresh = nodes.get(cur.id) ?? cur
  nodes.update(cur.id, { data: { ...fresh.data, assets: card, linkedAssetGroupId: g.id } })
  return { nodeIds: ids, groupId: g.id }
}

function refNodesOf(row: CardRow, card: CardAssets): string[] {
  const ids = [...row.characterIds, ...row.sceneAssetIds, ...row.propAssetIds]
  const out: string[] = []
  for (const id of ids) {
    const a = assetById(card, id)
    if (a?.linkedNodeId && nodes.get(a.linkedNodeId) && !out.includes(a.linkedNodeId)) out.push(a.linkedNodeId)
  }
  return out
}

/**
 * 「批量生成分镜 → 确认并创建生成器组」：每镜一张图片卡，提示词是合成好的分镜提示词，
 * 这一镜用到的资产卡连进来当参考图。
 * **只建组不跑**：跑是用户在画布上整组执行。
 */
export function materializeStoryboardCards(script: GraphNode, rowIds: string[], rawParams: unknown): { nodeIds: string[]; groupId: string } {
  const cur = nodes.get(script.id) ?? script
  const card = cardAssets(cur)
  const rows = cardRows(cur).filter((r) => rowIds.includes(r.id))
  if (!rows.length) throw new Error('至少选一个镜头')
  const empty = rows.filter((r) => !r.imageGenerationPrompt.trim())
  if (empty.length) throw new Error(`第 ${empty.map((r) => r.shotNumber).join('、')} 镜还没有分镜提示词。先合成提示词，再建分镜图生成器组`)
  const params = cleanParams('image', rawParams, ['model', 'aspectRatio', 'quality', 'renderQuality'])
  const size = NODE_SPECS.image.size
  const spot = columnSpot(cur, rows.length, size, 60)
  const ids: string[] = []
  const byRow = new Map<string, string>()
  let i = 0
  for (const r of rows) {
    const had = r.imageNodeId ? nodes.get(r.imageNodeId) : null
    const base = { ...(had?.params ?? {}), ...params, prompt: r.imageGenerationPrompt, promptMode: 'manual' }
    let id: string
    if (had && had.type === 'image') {
      nodes.update(had.id, { params: base })
      id = had.id
    } else {
      id = nodes.create(cur.filmId, {
        type: 'image', canvasId: cur.canvasId,
        name: uniqueNodeName(cur.filmId, 'image', `分镜${String(r.shotNumber).padStart(2, '0')}｜${r.plotDescription.slice(0, 14)}`),
        x: spot.x, y: spot.y + i++ * (size.h + 60),
        params: base,
        data: { sourceScriptNodeId: cur.id, scriptRowId: r.id },
      }).id
    }
    for (const src of refNodesOf(r, card)) linkEdge(cur.filmId, src, id)
    ids.push(id)
    byRow.set(r.id, id)
  }
  const title = String(cur.data.title ?? cur.name ?? '脚本')
  const g = groupNodesByName(cur.filmId, `分镜图 · ${title}`, ids)
  markGroup(g.id, { storyboardGroupType: 'image', storyboardTitle: `分镜图 · ${title}`, sourceScriptNodeId: cur.id, childNodeIds: ids })
  // 组和脚本卡之间有一条真边，组卡的入口就接在它上面
  linkEdge(cur.filmId, cur.id, g.id)
  const fresh = nodes.get(cur.id) ?? cur
  nodes.update(cur.id, {
    data: {
      ...fresh.data,
      rows: cardRows(fresh).map((r) => (byRow.has(r.id) ? { ...r, imageNodeId: byRow.get(r.id) } : r)),
      linkedImageGroupId: g.id,
      scriptStage: 'storyboard',
    },
  })
  return { nodeIds: ids, groupId: g.id }
}

/**
 * 「批量生视频 → 创建视频生成器组」：每镜一张视频卡，提示词是视频运动提示词，
 * 资产卡连进来（全能参考）。**缺资产图的镜头不建**：批量生视频只走全能参考，
 * 没有资产图就没有参考可连。
 * 每镜时长是这一次的临时值，不写回行（批量弹窗上也这么说）。
 */
export function materializeVideoCards(
  script: GraphNode, rowIds: string[], rawParams: unknown, durations: Record<string, number>,
): { nodeIds: string[]; groupId: string } {
  const cur = nodes.get(script.id) ?? script
  const card = cardAssets(cur)
  const rows = cardRows(cur).filter((r) => rowIds.includes(r.id))
  if (!rows.length) throw new Error('至少选一个镜头')
  const empty = rows.filter((r) => !r.videoMotionPrompt.trim())
  if (empty.length) throw new Error(`第 ${empty.map((r) => r.shotNumber).join('、')} 镜还没有视频提示词。先合成提示词，再建视频生成器组`)
  const missing = rows.filter((r) => {
    const need = [...r.characterIds, ...r.sceneAssetIds, ...r.propAssetIds]
    return need.some((id) => {
      const a = assetById(card, id)
      return !a?.linkedNodeId || !nodeHasImage(nodes.get(a.linkedNodeId))
    })
  })
  if (missing.length) {
    throw new Error(`镜头 ${missing.map((r) => r.shotNumber).join('、')} 缺少已生成的角色、场景或道具参考图。`
      + '批量生视频只走全能参考：先把资产图生成出来，再建视频生成器组')
  }
  const params = cleanParams('video', rawParams, ['model', 'resolution', 'aspectRatio'])
  const size = NODE_SPECS.video.size
  const spot = columnSpot(cur, rows.length, size, 60)
  const ids: string[] = []
  const byRow = new Map<string, string>()
  let i = 0
  for (const r of rows) {
    const secs = Number(durations?.[r.id]) > 0 ? Number(durations[r.id]) : r.durationSeconds
    const had = r.videoNodeId ? nodes.get(r.videoNodeId) : null
    const base = {
      ...(had?.params ?? {}), ...params,
      prompt: r.videoMotionPrompt, promptMode: 'manual', durationSeconds: secs, modeType: 'mixed2video',
    }
    const clean = validateParams('video', base)
    if (!clean.ok) throw new Error(clean.error)
    let id: string
    if (had && had.type === 'video') {
      nodes.update(had.id, { params: clean.value })
      id = had.id
    } else {
      id = nodes.create(cur.filmId, {
        type: 'video', canvasId: cur.canvasId,
        name: uniqueNodeName(cur.filmId, 'video', `视频${String(r.shotNumber).padStart(2, '0')}｜${r.plotDescription.slice(0, 14)}`),
        x: spot.x, y: spot.y + i++ * (size.h + 60),
        params: clean.value,
        data: { sourceScriptNodeId: cur.id, scriptRowId: r.id },
      }).id
    }
    for (const src of refNodesOf(r, card)) linkEdge(cur.filmId, src, id)
    ids.push(id)
    byRow.set(r.id, id)
  }
  const title = String(cur.data.title ?? cur.name ?? '脚本')
  const g = groupNodesByName(cur.filmId, `${title}-视频组`, ids)
  markGroup(g.id, { storyboardGroupType: 'video', storyboardTitle: `${title}-视频组`, sourceScriptNodeId: cur.id, childNodeIds: ids })
  // v2 的视频组边也从脚本卡出（linkStoryboard(t,f,"video")，没带 edgeSource）
  linkEdge(cur.filmId, cur.id, g.id)
  const fresh = nodes.get(cur.id) ?? cur
  nodes.update(cur.id, {
    data: {
      ...fresh.data,
      rows: cardRows(fresh).map((r) => (byRow.has(r.id) ? { ...r, videoNodeId: byRow.get(r.id) } : r)),
      linkedVideoGroupId: g.id,
    },
  })
  return { nodeIds: ids, groupId: g.id }
}

/** 空行：新加一镜时用。镜号由调用方按位置重排 */
export function blankRow(shotNumber: number): CardRow {
  const row: CardRow = {
    id: `shot-${randomUUID().slice(0, 8)}`, shotNumber, durationSeconds: 5, plotDescription: '',
    plotDescriptionEntityRefs: [], characterIds: [], sceneAssetIds: [], propAssetIds: [],
    cinematics: { shotSize: '', cameraMovement: '', lighting: '' }, shotSize: '', emotion: '', characterAction: '',
    lightingAndAtmosphere: '', audioEffects: '', dialogue: '', dialogueLines: [],
    imageGenerationPrompt: '', videoMotionPrompt: '', imagePromptState: 'none', videoPromptState: 'none',
    textHash: '', color: '',
  }
  return row
}

export { ROLE_LABEL }

const s = (v: unknown, max = 4000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max)
const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 40) : [])
const COLORS = new Set(['', 'red', 'yellow', 'green', 'blue', 'gray'])

/**
 * 编辑器存盘。前端每改一格就把**整张卡的 rows / assets** 送回来，
 * 这儿逐格收干净、再补上派生的几格：
 *   - 镜号按位置重排（拖拽排序、删行、加行之后都对得上）
 *   - 画面描述里的实体蓝字按资产名重扫（改名、删资产之后自己跟着变）
 *   - 对白文本按对白行重拼
 *   - 内容变了、提示词还是旧的 → 状态标「内容已变更」
 *   - 删掉的资产：行里对它的引用摘掉，文字原样留着
 * 前端送什么派生值都不信，一律现算。
 */
export function applyCardEdit(node: GraphNode, body: Record<string, unknown>): void {
  const cur = nodes.get(node.id) ?? node
  const prevRows = new Map(cardRows(cur).map((r) => [r.id, r]))
  const prevAssets = new Map(allAssets(cardAssets(cur)).map((a) => [a.id, a]))
  const prevLinks = [...prevAssets.values()].map((a) => a.linkedNodeId)
  const data: Record<string, unknown> = { ...cur.data }

  let card = cardAssets(cur)
  if (body.assets && typeof body.assets === 'object') {
    const raw = body.assets as Record<string, unknown>
    const next: CardAssets = { characters: [], scenes: [], props: [] }
    const used = new Set<string>()
    for (const role of ['character', 'scene', 'prop'] as CardAssetRole[]) {
      const list = Array.isArray(raw[ROLE_KEY[role]]) ? raw[ROLE_KEY[role]] as Record<string, unknown>[] : []
      for (const x of list.slice(0, 60)) {
        const name = s(x.name, 60).trim()
        let id = s(x.id, 40)
        const old = prevAssets.get(id)
        if (!id || used.has(id) || (old && old.role !== role)) {
          let n = 1
          while (used.has(`${ROLE_PREFIX[role]}-${n}`) || prevAssets.has(`${ROLE_PREFIX[role]}-${n}`)) n++
          id = `${ROLE_PREFIX[role]}-${n}`
        }
        used.add(id)
        const link = x.linkedNodeId === null ? null : s(x.linkedNodeId ?? old?.linkedNodeId, 80) || null
        const linked = link ? nodes.get(link) : null
        next[ROLE_KEY[role]].push({
          id, role, name,
          description: s(x.description, 6000),
          linkedNodeId: linked && linked.filmId === cur.filmId ? linked.id : null,
          createdAt: old?.createdAt ?? Date.now(),
          updatedAt: Date.now(),
        })
      }
    }
    card = next
    data.assets = next
  }
  const live = new Set(allAssets(card).map((a) => a.id))
  const flat = allAssets(card)

  if (typeof body.styleDescription === 'string') data.styleDescription = s(body.styleDescription, 2000)
  if (typeof body.title === 'string' && body.title.trim()) data.title = s(body.title, 60).trim()

  const rawRows = Array.isArray(body.rows) ? body.rows as Record<string, unknown>[] : null
  const source = rawRows ?? cardRows(cur) as unknown as Record<string, unknown>[]
  const rows: CardRow[] = source.slice(0, 200).map((x, i) => {
    const id = s(x.id, 40) || `shot-${randomUUID().slice(0, 8)}`
    const old = prevRows.get(id)
    const cin = (x.cinematics && typeof x.cinematics === 'object' ? x.cinematics : {}) as Record<string, unknown>
    const lines = (Array.isArray(x.dialogueLines) ? x.dialogueLines : []).slice(0, 20).map((l) => {
      const o = (l ?? {}) as Record<string, unknown>
      const ref = s(o.characterRef, 40)
      return {
        text: s(o.text, 600),
        characterRef: live.has(ref) ? ref : '',
        kind: o.kind === 'voiceover' ? 'voiceover' as const : 'speech' as const,
      }
    }).filter((l) => l.text.trim())
    const plot = s(x.plotDescription, 2000)
    const shotSize = s(x.shotSize ?? cin.shotSize, 40)
    const dur = Math.round(Number(x.durationSeconds))
    const row: CardRow = {
      id,
      shotNumber: i + 1,
      durationSeconds: Number.isFinite(dur) ? Math.min(15, Math.max(1, dur)) : 5,
      plotDescription: plot,
      plotDescriptionEntityRefs: scanEntityRefs(plot, flat),
      characterIds: ids(x.characterIds).filter((a) => live.has(a)),
      sceneAssetIds: ids(x.sceneAssetIds).filter((a) => live.has(a)),
      propAssetIds: ids(x.propAssetIds).filter((a) => live.has(a)),
      cinematics: { shotSize, cameraMovement: s(cin.cameraMovement, 200), lighting: s(cin.lighting, 200) },
      shotSize,
      emotion: s(x.emotion, 200),
      characterAction: s(x.characterAction, 600),
      lightingAndAtmosphere: s(x.lightingAndAtmosphere, 600),
      audioEffects: s(x.audioEffects, 600),
      dialogue: '',
      dialogueLines: lines,
      imageGenerationPrompt: s(x.imageGenerationPrompt, 8000),
      videoMotionPrompt: s(x.videoMotionPrompt, 12000),
      imagePromptState: 'none',
      videoPromptState: 'none',
      textHash: old?.textHash ?? '',
      color: COLORS.has(s(x.color, 10)) ? s(x.color, 10) : '',
      ...(old?.imageNodeId ? { imageNodeId: old.imageNodeId } : {}),
      ...(old?.videoNodeId ? { videoNodeId: old.videoNodeId } : {}),
    }
    // 画面描述里提到了谁、行上就挂上谁 —— 按名字认
    for (const ref of row.plotDescriptionEntityRefs) {
      const a = flat.find((y) => y.id === ref.assetId)
      if (!a) continue
      const bag = a.role === 'character' ? row.characterIds : a.role === 'scene' ? row.sceneAssetIds : row.propAssetIds
      if (!bag.includes(a.id)) bag.push(a.id)
    }
    row.dialogue = dialogueText(row.dialogueLines, card.characters)
    const now = rowTextHash(row)
    const state = (prompt: string, was: CardRow['imagePromptState'] | undefined) => {
      if (!prompt.trim()) return 'none' as const
      if (!row.textHash) return 'synced' as const
      return now === row.textHash ? (was === 'changed' ? 'changed' as const : 'synced' as const) : 'changed' as const
    }
    row.imagePromptState = state(row.imageGenerationPrompt, old?.imagePromptState)
    row.videoPromptState = state(row.videoMotionPrompt, old?.videoPromptState)
    // 手改了最终提示词本身：那一版就是用户认可的，按当下的行重新盖戳
    const handEdited = old && (old.imageGenerationPrompt !== row.imageGenerationPrompt || old.videoMotionPrompt !== row.videoMotionPrompt)
    if (handEdited && (row.imageGenerationPrompt.trim() || row.videoMotionPrompt.trim())) {
      row.textHash = now
      if (row.imageGenerationPrompt.trim()) row.imagePromptState = 'synced'
      if (row.videoMotionPrompt.trim()) row.videoPromptState = 'synced'
    }
    return row
  })
  data.rows = rows
  // 片名改了，卡名跟着变（跑完卡外标题就是片名）
  const rename = typeof body.title === 'string' && body.title.trim()
    ? { name: uniqueNodeName(cur.filmId, 'script', String(data.title), cur.id) } : {}
  nodes.update(node.id, { ...rename, data })
  if (body.assets && typeof body.assets === 'object') syncAssetEdges(cur, prevLinks, flat.map((a) => a.linkedNodeId))
}

/** 「选择图片 / 替换图片」：用户自己传的图挂成这个资产的形象（一张素材卡，收进资产组、连到脚本卡） */
export function attachAssetImage(script: GraphNode, assetId: string, path: string): string {
  const cur = nodes.get(script.id) ?? script
  const card = cardAssets(cur)
  const a = allAssets(card).find((x) => x.id === assetId)
  if (!a) throw new Error('这个资产不在这张脚本卡上')
  const prevLinks = allAssets(card).map((x) => x.linkedNodeId)
  const spot = columnSpot(cur, 1, NODE_SPECS.upload.size, 60)
  const made = nodes.create(cur.filmId, {
    type: 'upload', canvasId: cur.canvasId,
    name: uniqueNodeName(cur.filmId, 'upload', a.name),
    x: spot.x, y: spot.y,
    params: { path },
    data: { sourceScriptNodeId: cur.id, scriptAssetId: a.id },
  })
  a.linkedNodeId = made.id
  a.updatedAt = Date.now()
  syncAssetEdges(cur, prevLinks, allAssets(card).map((x) => x.linkedNodeId))
  const title = String(cur.data.title ?? cur.name ?? '脚本')
  const members = allAssets(card).map((x) => x.linkedNodeId).filter((x): x is string => !!x && !!nodes.get(x))
  const g = groupNodesByName(cur.filmId, `${title}资产组`, members)
  markGroup(g.id, { scriptGroupKind: 'assets', childNodeIds: members }, ['sourceScriptNodeId'])
  const fresh = nodes.get(cur.id) ?? cur
  nodes.update(cur.id, { data: { ...fresh.data, assets: card, linkedAssetGroupId: g.id } })
  return made.id
}
