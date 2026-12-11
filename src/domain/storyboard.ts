import { assets, shots, type Scope } from '../db/index.ts'
import { removeShot, syncShotAssetEdges } from './graph.ts'
import type { Asset, DialogueLine, EntityRef, Shot } from './types.ts'

/**
 * 整表写入分镜。
 *
 * 为什么单独拎出来：CLI 的 `pop storyboard set` 和 HTTP 的
 * `PUT /api/films/:id/storyboard` 是同一件事的两个入口，而这里面有一条
 * 不能各写一遍的规矩 —— **角色 / 场景 / 道具按名字引用，服务端解析成 id**。
 * 让写分镜的人（人或 AI）去查 uuid 再填进 JSON，是把我们的实现细节摊给他。
 *
 * 解析不出来就**整批不写**：写一半的分镜表比不写更难收拾。
 */
export interface StoryboardInput {
  durationSeconds?: number
  plotDescription?: string
  shotSize?: string
  cameraAngle?: string
  cameraMovement?: string
  characterAction?: string
  emotion?: string
  sceneTags?: string
  propTags?: string
  lightingAndAtmosphere?: string
  audioEffects?: string
  dialogue?: string
  /** 旁白 / 画外音。和 dialogue 分开：一个要对口型，一个不要 */
  voiceover?: string
  /** 角色名，需先建好资产 */
  characters?: string[]
  location?: string
  /** 道具名，同样需先建好 */
  props?: string[]
  /** 本镜专用参考帧图路径 */
  referenceImage?: string
  imagePrompt?: string
  motionPrompt?: string
  /** 有首帧时用这条运动提示词；留空退回 motionPrompt */
  imageToVideoMotionPrompt?: string
  /**
   * 情节里哪几个字指的是谁。`assetId` 可以直接写**资产名字** ——
   * 和 characters 一样由服务端解析成 id，写的人不用去查 uuid。
   * 名字对不上就原样留着（当成 `scene-1` 那种还没建成资产的语义占位）。
   */
  plotDescriptionEntityRefs?: EntityRef[]
  finalImagePromptEntityRefs?: EntityRef[]
  finalVideoPromptEntityRefs?: EntityRef[]
  /** 台词拆句，`characterRef` 同样可以写名字 */
  dialogueLines?: DialogueLine[]
  /**
   * 镜头语言也可以打包成一个子对象送进来：`cinematics{shotSize, cameraMovement, lighting}`
   * （外层同时留着扁平的 `shotSize` 兼容第一代）。
   *
   * **收下但不另存**：三个键当场摊回我们的 `shotSize` / `cameraMovement` /
   * `lightingAndAtmosphere` 三列。存两份的代价不是那点空间，是往后每一处读的地方
   * 都要先决定「听哪一份的」—— 而它们迟早会不一致（页面改扁平列，接口写子对象）。
   *
   * 两边都给了以扁平列为准：那是页面上真能编辑的那一栏。
   */
  cinematics?: { shotSize?: string; cameraMovement?: string; lighting?: string }
}

export type StoryboardResult =
  | { ok: true; shots: Shot[] }
  | { ok: false; unknown: string[]; known: string[] }

/**
 * @param scope 只在这个人的资产里解析名字；`undefined` = 全库（owner / CLI）
 * @param resolveRef 参考图路径的处理。CLI 传 `resolve` 转成绝对路径，HTTP 原样存
 */
export function applyStoryboard(
  filmId: string,
  rows: StoryboardInput[],
  opts: {
    scope?: Scope
    resolveRef?: (p: string) => string
  } = {},
): StoryboardResult {
  const known = assets.list(undefined, opts.scope)
  const byName = (n: string) => known.find((a) => a.name === n)
  const unknown = new Set<string>()
  for (const r of rows) {
    for (const n of r.characters ?? []) if (!byName(n)) unknown.add(n)
    for (const n of r.props ?? []) if (!byName(n)) unknown.add(n)
    if (r.location && !byName(r.location)) unknown.add(r.location)
  }
  if (unknown.size) return { ok: false, unknown: [...unknown], known: known.map((a) => a.name) }

  const ref = opts.resolveRef ?? ((p: string) => p)
  const fields = (r: StoryboardInput): Partial<Shot> => ({
    // 没写就是「未定」（0），走模型默认档 —— 别在这儿替用户决定一镜五秒，见 shots.create
    durationSeconds: r.durationSeconds ?? 0,
    plotDescription: r.plotDescription ?? '',
    // 扁平列优先，子对象兜底（见 cinematics 那条注释）
    shotSize: r.shotSize ?? r.cinematics?.shotSize ?? '',
    cameraAngle: r.cameraAngle ?? '',
    cameraMovement: r.cameraMovement ?? r.cinematics?.cameraMovement ?? '',
    characterAction: r.characterAction ?? '',
    emotion: r.emotion ?? '',
    sceneTags: r.sceneTags ?? '',
    propTags: r.propTags ?? '',
    lightingAndAtmosphere: r.lightingAndAtmosphere ?? r.cinematics?.lighting ?? '',
    audioEffects: r.audioEffects ?? '',
    dialogue: r.dialogue ?? '',
    voiceover: r.voiceover ?? '',
    characterIds: (r.characters ?? []).map((n) => byName(n)!.id),
    locationId: r.location ? byName(r.location)!.id : null,
    propIds: (r.props ?? []).map((n) => byName(n)!.id),
    referenceImage: r.referenceImage ? ref(r.referenceImage) : null,
    imagePrompt: r.imagePrompt ?? '',
    motionPrompt: r.motionPrompt ?? '',
    imageToVideoMotionPrompt: r.imageToVideoMotionPrompt ?? '',
    plotDescriptionEntityRefs: refsOf(r.plotDescriptionEntityRefs, byName),
    finalImagePromptEntityRefs: refsOf(r.finalImagePromptEntityRefs, byName),
    finalVideoPromptEntityRefs: refsOf(r.finalVideoPromptEntityRefs, byName),
    dialogueLines: linesOf(r.dialogueLines, byName),
  })

  /**
   * 按镜号**就地改**，不是删了重建。
   *
   * 原来这里是 `for (旧镜头) remove()` 然后全量 create，再把画布整张重铺。一句注释写着
   * 「分镜表是一份声明，不是增量日志」—— 声明本身没错，错的是实现方式：
   *
   *   - `artifacts.shotId` 是 `ON DELETE CASCADE`，所以「改一句台词再存一次表」
   *     会把这部片**所有已经出好的图和视频记录一起删掉**。几十块钱的东西，
   *     而用户做的只是改了个错别字；
   *   - 画布重铺连带把他手摆的位置、手写的文本节点、连好的参考线全清了。
   *
   * 就地改之后行还是那一行（id 不变），产物和节点都留着，只是 `dirty.ts`
   * 那套哈希会把它算成 `none` —— **脏是常态，不是要靠删除来处理的异常。**
   *
   * 行数变多只新增结构化 rows，不再自动长出任何画布节点；行数变少时，
   * 被删镜头已经显式绑定的历史节点仍随行清理。CLI、HTTP 与 Agent 共用这一份规则。
   */
  const existing = shots.list(filmId)
  const out = rows.map((r, i) => {
    const cur = existing[i]
    const f = { ...fields(r), shotNumber: i + 1 }
    if (!cur) return shots.create(filmId, f)
    const up = shots.update(cur.id, f)
    // 已经物化过的老行仍需同步资产线；纯脚本行没有节点，这句会安全地什么都不做。
    syncShotAssetEdges(cur.id)
    return up
  })
  for (const gone of existing.slice(rows.length)) removeShot(gone.id)
  return { ok: true, shots: out }
}

/**
 * 实体引用里的 `assetId` 允许写名字。
 *
 * 认得的名字换成真 id；认不得的原样留着 —— 引用里
 * `char-1` / `scene-hall` 这种语义占位和真 id 是混着用的，
 * 因为写分镜的时候资产往往还没建。**不认得不算错**，把它当成一句「这里指的是某个场景」。
 */
function refsOf(list: EntityRef[] | undefined, byName: (n: string) => Asset | undefined): EntityRef[] {
  return (list ?? [])
    .filter((r) => r && typeof r.text === 'string' && r.text !== '')
    .map((r) => ({ text: r.text, assetId: byName(r.assetId)?.id ?? String(r.assetId ?? '') }))
}

function linesOf(
  list: DialogueLine[] | undefined,
  byName: (n: string) => Asset | undefined,
): DialogueLine[] {
  return (list ?? [])
    .filter((l) => l && typeof l.text === 'string' && l.text !== '')
    .map((l) => ({
      text: l.text,
      characterRef: byName(l.characterRef)?.id ?? String(l.characterRef ?? ''),
      kind: l.kind === 'voiceover' ? 'voiceover' : 'speech',
    }))
}
