/**
 * 3D 卡（`model3d`）给三个入口念的那几句话：卡的规矩、每样后处理要接在什么后面、价目怎么算、各版本有哪些开关。
 *
 * 单独一个文件，是因为同一套话有三个读者 —— 画布 Agent 的 `list_models kind=model3d`、
 * MCP 的 `search_models` / `get_model`、CLI 的 `pop models`。三处各写一份，迟早一处说「图生 30」、
 * 另一处还挂着上一版的价（CLAUDE.md「三个入口」规则 3：口径也要同步）。
 * `src/web/skill.md` 和 `.claude/skills/popxtv/SKILL.md` 是静态 md、引不了它，那两份是照这里手写的，改这里时一起对一遍。
 *
 * **价一个数都不在这儿抄**：全是拿 `model3dCredits` 现算的，跟卡上 ⚡、`POST /api/model3d/plan`、真跑下单是同一个函数。
 * 话是入口无关的（不说 apply_ops / POST /graph / pop node 哪一个），「怎么建」那一句由各入口自己补。
 * 纯函数，不碰网络、不碰库 —— MCP 那边只准回调路由、不准碰库，引它不破那条规矩。
 */
import {
  ANIMATIONS, CONVERT_FORMATS, MAX_ANIMATIONS, model3dCredits, RIG_SPECS, RIG_TYPES, SMART_LOW_POLY_FACES, TRIPO_DEFAULT_MODEL, TRIPO_MODELS,
  TRIPO_POINTS_PER_CREDIT, type CreditInput, type Model3dModel,
} from '../gateway/tripo-catalog.ts'
// 验收图怎么读只有一句（model3d-render.ts 的 sheetCaption）；那个模块只引 config 和 model3d.ts，不碰库不碰网络
import { sheetCaption } from './model3d-render.ts'
import {
  CHARACTER_HEIGHT, DEFAULT_ANIMATIONS, MAX_FACE_VARIANTS, MAX_UV_SCHEMES, MODEL3D_EXPORTS, MODEL3D_OPS, MODEL3D_PURPOSES, model3dChainCredits, model3dChainSteps, OP_LABEL, planModel3d,
  TEXTURE_LABEL, UV_MAX_TRIANGLES, VIEW_KEYS, VIEW_LABEL, type Model3dOp, type Model3dPurpose,
} from './model3d.ts'

const pts = (c: CreditInput) => Math.round(model3dCredits(c) * TRIPO_POINTS_PER_CREDIT * 100) / 100
const round2 = (n: number) => Math.round(n * 100) / 100
/** 转格式哪几格算「高级」（多收一档）：跟 model3dChainCredits / planModel3d 的 advanced 判据同一组 */
const CONVERT_ADVANCED = '带放轴心 / 改面数 / 四边面 / 高度 / 贴图尺寸 / 底面压平 / 顶点色任一项'
/** 150 万 / 2 万 / 500：面数上万的按「万」念，跟 Tripo 文档那张面数表一个读法 */
const wan = (n: number) => (n >= 10_000 ? `${n / 10_000} 万` : String(n))

/** 这个版本的面数区间。精细几何、四边面各有自己的上限，混成一句是因为读者一次要比四个版本 */
export function model3dFaces(m: Model3dModel): string {
  return (m.faceMin ? `${wan(m.faceMin)}–${wan(m.faceMax)}面` : `最多 ${wan(m.faceMax)}面`)
    + (m.faceMaxDetailed ? `（精细几何到 ${wan(m.faceMaxDetailed)}）` : '')
    + (m.quadMax ? `，四边面最多 ${wan(m.quadMax)}` : '')
}

const SWITCHES: [keyof Pick<Model3dModel, 'geometryDetailed' | 'quad' | 'smartLowPoly' | 'parts'>, string][] = [
  ['geometryDetailed', '精细几何'], ['quad', '四边面'], ['smartLowPoly', '智能低模'], ['parts', '分部件'],
]
/**
 * 哪几个开关只有哪几个版本有。不支持的开关打开了不会报错、会被关掉并写进 notes（planModel3d），
 * 所以读者事前不知道的话，看到的是「我开了四边面，出来还是三角面」。
 */
export function model3dSwitches(m: Model3dModel): { has: string[]; lacks: string[] } {
  return {
    has: SWITCHES.filter(([k]) => m[k]).map(([, label]) => label),
    lacks: SWITCHES.filter(([k]) => !m[k]).map(([, label]) => label),
  }
}

/** 场景默认交什么：转格式那一步的参数念成一句；没有那一步就是 GLB 原样交（开了四边面的 Tripo 直接出 FBX） */
function deliverText(p: Model3dPurpose): string {
  if (p.set.quad) return 'FBX（开了四边面，Tripo 直接出 FBX）+ 一份三角面 GLB（流水线另转，验收图、网页、导演台用）'
  const d = p.deliver
  if (!d) return 'GLB（不转）'
  const extra = [
    typeof d.textureSize === 'number' ? `贴图 ${d.textureSize / 1024}K` : '',
    d.flattenBottom ? '底面压平' : '',
  ].filter(Boolean)
  return String(d.format ?? '') + (extra.length ? `（${extra.join('、')}）` : '')
}

/**
 * 场景自带的后续步骤（交付那一步另算），念成几句。
 * 角色动画 10-27 起是**一张**动作卡：一次重定向套好全部动作，一个文件里每个动作一段（model3d.ts model3dChainSteps 那段说了为什么）
 */
function stepsText(p: Model3dPurpose): string[] {
  if (p.id === 'anim') {
    const names = DEFAULT_ANIMATIONS.map((id) => ANIMATIONS.find((a) => a.id === id)?.label ?? id).join('、')
    return ['绑骨（先免费检查能不能绑，绑不了就停，后面的不花钱）',
      `一张动作卡套好全部动作（默认${names}；animations 改，最多 ${MAX_ANIMATIONS} 个，一个文件里每个一段；none = 只绑骨）`]
  }
  return (p.steps ?? []).map((s) => s.label + (s.op === 'decimate' ? '（减面，贴图烘焙到低模）' : ''))
}

/**
 * 场景表（`purpose`）：每一档配了什么、接着自动做哪几步、默认交什么、要点，外加「按一张图起算，一套几点」。
 * 点数拿 planModel3d + model3dChainCredits 现算（同卡上 ⚡、计划那一行、真跑下单），不抄数。
 * 三个入口（画布 Agent 的 list_models kind=model3d、MCP 的 get_model / make_3d_asset 说明、CLI 的 pop models）念同一张。
 */
export function model3dScenarios(): { id: string; label: string; hint: string; steps: string[]; deliver: string; notes: string[]; points: number }[] {
  return MODEL3D_PURPOSES.map((p) => {
    const own = planModel3d({ purpose: p.id }, { texts: [], images: ['scenario.png'], source: null }).points
    const chain = model3dChainSteps({ purpose: p.id }).reduce((s, st) => s + model3dChainCredits(st) * TRIPO_POINTS_PER_CREDIT, 0)
    return { id: p.id, label: p.label, hint: p.hint, steps: stepsText(p), deliver: deliverText(p), notes: p.notes ?? [], points: round2(own + chain) }
  })
}

/**
 * 交付去向念成一句：转成什么、轴心、骨骼命名 —— 「交到哪」的读者要的是这几件事，不是格式名。
 * 「走跑原地播放」10-27 起不跟交付走了（哪儿都默认原地，model3d.ts inPlaceOf），不再挂在游戏引擎那几行上，免得读成「交 GLB 就不原地」
 */
export function model3dExportText(e: (typeof MODEL3D_EXPORTS)[number]): string {
  return [
    e.format ? `转 ${e.format}` : 'GLB，不转、不花钱',
    e.pivotBottom ? '轴心放底部' : '',
    e.rigSpec ? `角色骨骼按 ${e.rigSpec} 命名` : '',
    e.format === 'FBX' && e.rigSpec ? '角色的几个动作在同一个 FBX 里' : '',
    e.vertexColors ? '带顶点色' : '',
  ].filter(Boolean).join('，')
}

/** 价目三行 + 一行「按场景一套」+ 一行「以实扣为准」。叠加项是拿「标准贴图文生」做底算差价，跟文档「叠加在基础积分上」同一个读法 */
export function model3dPriceLines(): string[] {
  const gen = (source: 'text' | 'image', texture: CreditInput['texture'], extra: Partial<CreditInput> = {}) =>
    pts({ op: 'generate', source, texture, ...extra })
  const base = gen('text', 'standard')
  const add = (extra: Partial<CreditInput>) => gen('text', 'standard', extra) - base
  const decimateHi = SMART_LOW_POLY_FACES.tri[1]
  // P 系列底价按模型另算（tripo-catalog.ts 的 credits），贴图档照样往上叠；10-28 之前这一行没有，P 系按 H 系报了价
  const pLine = TRIPO_MODELS.filter((m) => m.credits).map((m) => {
    const g = (source: 'text' | 'image', texture: CreditInput['texture']) => gen(source, texture, { model: m.id })
    return m.credits!.text === m.credits!.image
      ? `${m.label} 文生 / 图生 / 多视图都是 ${g('image', 'standard')}（不要贴图 ${g('image', 'none')}）`
      : `${m.label} 文生 ${g('text', 'standard')}（不要贴图 ${g('text', 'none')}）、图生 / 多视图 ${g('image', 'standard')}（不要贴图 ${g('image', 'none')}）`
  }).join('；')
  return [
    `生成（H 系列）：文生 3D ${base} 点（不要贴图 ${gen('text', 'none')}）；图生 3D / 多视图 ${gen('image', 'standard')} 点（不要贴图 ${gen('image', 'none')}）`,
    `生成（P 系列，贵得多）：${pLine}；贴图档的叠加跟 H 系列一样，四边面不加价`,
    `生成时叠加：高清贴图 +${add({ texture: 'detailed' })}、8K 贴图 +${add({ texture: 'extreme' })}、精细几何 +${add({ geometryDetailed: true })}、`
      + `四边面 +${add({ quad: true })}、智能低模 +${add({ smartLowPoly: true })}、分部件 +${add({ parts: true })}（分部件出白模，从「不要贴图」那档起算）`,
    `后处理：贴图 ${pts({ op: 'texture', texture: 'standard' })}（高清 ${pts({ op: 'texture', texture: 'detailed' })} / 8K ${pts({ op: 'texture', texture: 'extreme' })}）、`
      + `绑骨 ${pts({ op: 'rig' })}、动作每个 ${pts({ op: 'animate' })}（几个动作一张卡、一单）、减面 ${pts({ op: 'decimate' })}（四边面 ${pts({ op: 'decimate', quad: true })}；`
      + `目标超过 ${wan(decimateHi)}面走基础减面 ${pts({ op: 'decimate', decimateModel: 'v1.0' })}）、拆件 ${pts({ op: 'segment' })}、`
      + `补全 ${pts({ op: 'complete' })}（快速封口 ${pts({ op: 'complete', completionMode: 'quick_cap' })}）、展 UV 每套 ${pts({ op: 'uv' })}、`
      + `转格式 ${pts({ op: 'convert' })}（${CONVERT_ADVANCED} ${pts({ op: 'convert', convertAdvanced: true })}）`,
    '按场景一套（一张图起算，含场景自带的后几步和默认交付）：'
      + model3dScenarios().map((s) => `${s.label} ${s.points}`).join('、') + '；角色动画每多一个动作 +'
      + pts({ op: 'animate' }) + '（交给要 FBX 的引擎整条再 +' + pts({ op: 'convert', convertAdvanced: true }) + '，一个 FBX 带全部动作）',
    `1 积分 = ${TRIPO_POINTS_PER_CREDIT} 点。以上是照 Tripo 价目表算的报价，实扣以任务回包为准，失败的单不扣`,
  ]
}

/** 每样操作：做什么、要接在什么后面、几点。op 空串 = 生成 */
const OP_USE: Record<Model3dOp, string> = {
  '': `模式按入边判。没连图 = 文生 3D（用 prompt，最多 1024 字）；连 1 张图 = 图生 3D（只看图，prompt 不送）；`
    + `连 2–4 张 = 多视图（views 按入边顺序写 ${VIEW_KEYS.join(' / ')}，正面必须有；不写按 ${VIEW_KEYS.map((k) => VIEW_LABEL[k]).join(',')}）。`
    // 10-28 实测 Tripo 自己出的四视图：left 那张人物脸朝画面左边。3d-asset 那份编排之前写反了，一位用户照着把侧面图标反了两次
    + 'left 是主体自己的左侧 —— 人物脸朝画面左边那张；脸朝画面右边的是 right（Tripo 自己出的四视图就是这样）。上游文本卡的字接在 prompt 后面。'
    + 'purpose 选场景、exportTo 选交付；场景带着后几步时，跑生成卡就是跑整条流水线（见规矩）。'
    + `一次要几个面数（例如 2 万 / 7 千 / 5 万面）写 faceLimits（逗号分隔 2–${MAX_FACE_VARIANTS} 个）：每个面数出一个模型、各算一单，`
    + '跑的时候这张卡做第一个，其余在它下面长成同级的生成卡（参数、连线照抄），各自带场景的流水线、各自导出；只要一个面数写 faceLimit。'
    + 'quad=true 出四边面（H 系列、P2 有，P1 没有；Tripo 只出 FBX），面数区间按四边面的算',
  texture: '给源模型重上一套贴图：再连参考图（1 张，或 2–4 张按 views 标方向）或写 texturePrompt，字和图二选一、连了图就按图；texture 选档。'
    + '都没给就自动沿用出这个模型的那张生成卡的参考图（没图用它那句描述）—— 源是展 UV / 减面 / 传上来的模型时不带参考 Tripo 会失败，链上什么都找不到就在下单前拦下。'
    + 'pbr：true（默认）是 PBR，底色 + 金属度 / 粗糙度 / 法线四张；false 是手绘 · 无光照，只出一张底色，配 Unlit / 卡通着色器用。'
    + 'delight（去光处理，默认关）：true 先去掉参考图里的明暗、投影，出干净的底色',
  rig: 'rigType 空着先让 Tripo 免费检查一遍、按它推荐的骨架绑；rigSpec（骨骼命名）只对双足人形有效，进 Unity / Unreal / Mixamo 就选对应那个（流水线里按交付引擎自动配）',
  animate: `必须接在 op=rig 的卡后面；animations 写一个或几个动作（逗号分隔，preset: 前缀可省，最多 ${MAX_ANIMATIONS} 个），`
    + '一次重定向出一个文件、每个动作一段，按个数算钱；要和源模型的骨架对口（对不上的会被去掉、写进 notes）。'
    + '走跑这类移动动作默认原地播放（位移交给游戏的角色控制器、导演台的走位），inPlace=false 才是根运动。老卡上单个的 animation 照认',
  decimate: `faceLimit 写目标面数：${wan(SMART_LOW_POLY_FACES.tri[0])}–${wan(SMART_LOW_POLY_FACES.tri[1])}（四边面到 ${wan(SMART_LOW_POLY_FACES.quad[1])}）是智能减面、带贴图烘焙；超过这个数改走基础减面，不烘焙贴图`,
  segment: '把模型拆成部件',
  complete: '必须接在 op=segment 的卡后面；completionMode 选 ai_completion（AI 补全）或 quick_cap（快速封口）',
  uv: `重新展 UV（Tripo 智能 UV）。源模型最多 ${UV_MAX_TRIANGLES / 10_000} 万三角面（四边面算两个），超了先接一张减面卡再从它接展 UV（下单前会拦）；`
    + `bake（保留贴图，默认开）把原贴图烘到新 UV 上，false 只出带新 UV 的白模。uvCount 一次展几套方案（1–${MAX_UV_SCHEMES}，每套一单、布局各不相同），`
    + '第一套出来就先用上，全出来后改 uvPick（1 起）换成那一套 —— 卡上的模型跟着换、下游接着用它，不重新下单',
  convert: `exportTo 按去向配好格式和轴心（${MODEL3D_EXPORTS.filter((e) => e.format).map((e) => e.id).join(' / ')}），或直接写 format（${CONVERT_FORMATS.join(' / ')}）；GLB 不用转。quad=true 转 FBX 时重新拓扑成四边面（面数不写按源模型的）。`
    + `height 是交付高度（米）：按源模型（Tripo 那份）的高换算缩放，Tripo 估的真实尺寸不对时用；不填、源模型是绑过骨的人形且还是归一的 1 米，按 ${CHARACTER_HEIGHT} 米；textureSize 把贴图缩到 1024 / 2048 / 4096；`
    + 'flattenBottom 把底面压平（STL / 3MF，打印用）；vertexColors 带顶点色（3MF / OBJ / GLTF）；pivotBottom 轴心放底部',
}
const OP_POINTS: Record<Model3dOp, string> = {
  '': `文生 ${pts({ op: 'generate', source: 'text', texture: 'standard' })} / 图生、多视图 ${pts({ op: 'generate', source: 'image', texture: 'standard' })} 起（H 系列、标准贴图；P 系列和叠加项见价目）`,
  texture: `${pts({ op: 'texture', texture: 'standard' })}（高清 ${pts({ op: 'texture', texture: 'detailed' })} / 8K ${pts({ op: 'texture', texture: 'extreme' })}）`,
  rig: String(pts({ op: 'rig' })),
  animate: `每个动作 ${pts({ op: 'animate' })}（两个 ${pts({ op: 'animate', animations: 2 })}）`,
  decimate: `${pts({ op: 'decimate' })}（四边面 ${pts({ op: 'decimate', quad: true })}，基础减面 ${pts({ op: 'decimate', decimateModel: 'v1.0' })}）`,
  segment: String(pts({ op: 'segment' })),
  complete: `${pts({ op: 'complete' })}（快速封口 ${pts({ op: 'complete', completionMode: 'quick_cap' })}）`,
  uv: `每套 ${pts({ op: 'uv' })}`,
  convert: `${pts({ op: 'convert' })}（${CONVERT_ADVANCED} ${pts({ op: 'convert', convertAdvanced: true })}）`,
}
export function model3dOpGuide(): { op: Model3dOp; label: string; use: string; points: string }[] {
  return MODEL3D_OPS.map((op) => ({ op, label: OP_LABEL[op], use: OP_USE[op], points: OP_POINTS[op] }))
}

/**
 * 卡的规矩，入口无关。顺序就是读者该知道的顺序：什么时候建 → 卡长什么样 → 怎么生成 → 场景和流水线 → 交付 → 后处理 → 怎么验收 → 失败了怎么办。
 *
 * 第一条「用户明说要 3D 才建」是这张卡唯一一条「什么时候用」：
 * 编出来的「做片时顺手建个 3D 道具」会被当成定好的规矩照做。真见到该主动用的场景再补，别在这儿先写。
 *
 * 2026-10-27（下午）场景表换成 Tripo 官方 CLI 那一套、生成卡带流水线、多了验收图：
 * 「用途配真实尺寸」「导出要自己再建一张转格式卡」这两句过期了，换成下面的「场景 / 流水线 / 交付 / 验收 / 高度」。
 * 话照旧不点名入口（一次做一个资产那件工具、验收图怎么拿，由各入口自己补一句）。
 *
 * 2026-10-27（晚）跟着服务端改：一个角色一张动作卡（几个动作一个文件）、走跑默认原地、高度连 GLB 一起缩（人形默认 1.8 米）、
 * 验收图下面多动作行。「每个动作一张卡」「交 GLB 改不了高度」「只有游戏引擎才原地」三句过期，换掉了。
 */
export function model3dCardRules(): string[] {
  return [
    '用户明说要 3D 才建。',
    '一张卡两种形态：params.path 空着是生成卡；有模型就是资源卡（生成出来的模型也落在这一格）。',
    '生成（op 空着）：' + OP_USE[''] + '。',
    '场景（purpose，照 Tripo 的场景表）一次配好模型、贴图、面数，还带后面的步骤和默认交付格式；只补空着的格子，卡上写了的以卡上为准。不填是默认（'
      + MODEL3D_PURPOSES[0]!.hint + '）。别自己挑模型版本，场景定了；用户点名才换。',
    '流水线：带着后几步的生成卡，按下运行就是跑整条 —— 场景自带的步骤（角色动画：绑骨 → 一张动作卡，几个动作在同一个文件里各一段；AR / 网页：减面）和交付那一步（转格式，角色只转一次、一个 FBX 带全部动作）'
      + '在生成卡右边建成卡、连好线，从末端往回跑，钱一步一步照扣；报价是整条的合计。哪一步失败，接在它后面的拿不到模型，不会白扣钱。'
      + '只要模型就开「只生成」（chainOff=true）。流水线建过一次，再跑生成卡只重跑它自己，后面的卡各跑各的。',
    '交付（exportTo）：生成卡上是「最后交到哪」—— ' + MODEL3D_EXPORTS.map((e) => `${e.label}：${model3dExportText(e)}`).join('；')
      + '。不填按场景。转格式卡上的 exportTo 是「转成什么」。开了四边面的模型 Tripo 只出 FBX（GLB 本来就存不了四边面），'
      + '流水线会从它另转一份三角面 GLB（一张「GLB」卡，转格式的价），验收图、读数、网页、导演台都用那一份；FBX 照样是交付物。',
    '几个面数（faceLimits）、几套 UV 方案（uvCount）都是一个一单：报价是合计，失败的那单不扣。几个面数是几个独立的模型（几张卡）；几套 UV 方案在同一张卡上叠着、挑一套用（uvPick）。',
    '后处理一律不动源卡：在右边新建一张 3D 卡、从源卡连一条边过来、在新卡上设 op（贴图 / 绑骨 / 动作 / 减面 / 拆件 / 补全 / 展 UV / 转格式）。动作要接在绑骨卡后面，补全要接在拆件卡后面。'
      + '形状满意、只是贴图不好，接一张贴图卡（比重新生成便宜），别重新生成。',
    '贴图两档材质：pbr=true（默认）是 PBR（四张贴图，进引擎打光）；pbr=false 是手绘 · 无光照（只出一张底色，明暗靠贴图本身）。'
      + '去光处理（delight，Tripo 贴图 v3.5，同价）默认关、照参考图的明暗贴；引擎里重新打光、卡通渲染要干净底色时写 delight=true。生成卡要贴图时这两格一样。'
      + 'Tripo 没有「纯色块 / 按颜色分区」那一档。',
    '四边面模型接展 UV、贴图，Tripo 一路回 FBX、四边面一个不少（读数 quads 是其中几个四边面），不用最后再转；三角面的模型要四边面，在交付那张转格式卡上开 quad（转 FBX 时重新拓扑，面数按源模型的）。',
    '分部件（parts）和拆件（op=segment）拆成几块、怎么编号是 Tripo 定的：同一个角色换一组图会拆得不一样，左右也不保证对称，部件名只是编号。'
      + '要可复现，同一组图、同一组 views 再固定 modelSeed；拆出来的部件 Tripo 只给编号（part_0、part_1……），要按位置命名在自己的工具里改。',
    '超出这个版本的开关、面数不报错，会被改掉并写进 notes；下不了的单（没写描述也没连图、多视图没有正面、动作没接在绑骨卡后面……）在花钱之前拦下，一点不扣。',
    '图生 / 多视图花钱前会看一眼连进来的图：太小、背景杂会提醒（只提醒，不拦）。好图是单一主体、全身不被挡、纯色背景、正面平视；要绑骨的角色 T 或 A 字站姿、手脚离开身体。',
    '3D 卡连给图片 / 视频卡时，喂过去的是它的预览图，不是模型。',
    '验收（模型文件看不了）看三样：验收图 —— 服务端拿 GLB 渲的' + sheetCaption() + '；带动作的模型下面每段动作再一行（四列是这段的 0 / ¼ / ½ / ¾ 时刻、3/4 正面）；只认 GLB，FBX / OBJ / STL 没有；'
      + 'Tripo 的贴图预览（data.poster）；读数 —— faces、vertices、size（包围盒）、rigged / joints（骨骼数）、animations / clips（每段动作的名字和秒数）、parts、format、op、rigType、front（模型面朝的轴，Tripo 出的是 +X）。'
      + '逐条看：形对不对（背面、侧面、多出来的手脚、粘连）、像不像原图、面数在不在预算里、高度对不对；'
      + '带动作的逐行看动作那几行：手臂有没有穿进身体、脚有没有陷进地面或滑步 —— 没看过动作行，不说「没有穿模」。人在画布上验骨骼和动作：3D 卡「预览」→「骨骼」。',
    '高度是 size 的第二格（Y）。开了真实尺寸是米，但那是 Tripo 估的、会估错（一张人偶被估成 0.25 米）；没开真实尺寸时模型是归一化的（10-27 实测高正好是 1），不是真实高度。'
      + '要定多高，在生成卡上填 height（米）：落地的 GLB 直接缩到这个高度（缩进顶点和骨骼数据里，根节点照旧是 1），交付那一步转格式也按它换算缩放，整条流水线一个身高。'
      + '绑过骨的人形不填按 ' + CHARACTER_HEIGHT + ' 米（模型还是 Tripo 归一的 1 米时才补；四足、开了真实尺寸估出别的高度的不补）。单张卡上填 height 同理。',
    '失败：内容审核没过（Tripo 2008 / banned）要改图或描述再来，原样重跑还会被拒；「3D 服务暂时不可用（服务方额度不够）」是服务方账号的事，不是用户没钱，别让他充值，照原话告诉他，先别重跑。'
      + '流水线里哪张卡失败，就在那张卡上原地重跑，别把整套卡再搭一遍。',
  ]
}

/** 场景 / 动作 / 骨架 / 命名 / 交付 / 贴图几张小表，三个入口挑着用 */
export function model3dTables() {
  return {
    purposes: model3dScenarios(),
    textures: (Object.keys(TEXTURE_LABEL) as (keyof typeof TEXTURE_LABEL)[]).map((id) => ({ id, label: TEXTURE_LABEL[id] })),
    animations: ANIMATIONS.map((a) => ({ id: a.id, label: a.label, rig: a.rig })),
    rigTypes: [...RIG_TYPES],
    rigSpecs: [...RIG_SPECS],
    exports: MODEL3D_EXPORTS.map((e) => ({ id: e.id, label: e.label, format: e.format ?? 'GLB（不用转）', does: model3dExportText(e), ...(e.pivotBottom ? { pivotBottom: true } : {}) })),
    views: VIEW_KEYS.map((id) => ({ id, label: VIEW_LABEL[id] })),
  }
}

export const MODEL3D_DEFAULT = TRIPO_DEFAULT_MODEL
export const MODEL3D_MODELS = TRIPO_MODELS
