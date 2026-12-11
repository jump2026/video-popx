/**
 * 3D 卡「送什么」的自检：用途 → 参数 → Tripo 请求体 / 报价 / notes，以及 GLB 读数。
 * 纯函数，不联网、不碰数据库，秒完成。改 domain/model3d.ts 或 gateway/tripo-catalog.ts 之后跑：
 *
 *   node scripts/check-model3d.ts
 *
 * 每条断言写的是一件文档里白纸黑字的事（价目表、互斥、面数区间），对不上非零退出。
 */
import { existsSync, readFileSync } from 'node:fs'
import { faceLimitsOf, facesName, model3dCardQuote, model3dChainCredits, model3dChainSteps, model3dStepLabel, model3dVariantParams, planModel3d, purposeOf, readFbxInfo, readGlbInfo, scaleGlb, targetHeight, uvSchemesOf, viewsFor, type Model3dInputs } from '../src/domain/model3d.ts'
import { renderModelSheet } from '../src/domain/model3d-render.ts'

let bad = 0
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) bad++
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`}`)
}
const throws = (name: string, fn: () => unknown, re: RegExp) => {
  try { fn(); bad++; console.log(`✗ ${name}（没抛）`) } catch (e) {
    const ok = re.test(String((e as Error).message)); if (!ok) bad++
    console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : '  ' + (e as Error).message}`)
  }
}
const none: Model3dInputs = { texts: [], images: [], source: null }
const img = (n: number): Model3dInputs => ({ texts: [], images: Array.from({ length: n }, (_, i) => `/tmp/v${i}.png`), source: null })

// ---- 生成：模式按入边判、价目表
let p = planModel3d({ prompt: '一把木椅' }, none)
eq('文生 3D 默认 = H3.1 标准贴图 20 积分', [p.mode, p.model, p.credits, p.create.path], ['text', 'v3.1-20260211', 20, '/generation/text-to-model'])
p = planModel3d({}, img(1))
eq('一张图 = 图生 3D 30 积分、input 是 $file', [p.mode, p.credits, p.create.body.input], ['image', 30, { $file: '/tmp/v0.png' }])
p = planModel3d({ views: 'front,back' }, img(2))
eq('两张图 = 多视图，正 / 背', [p.mode, p.create.body.inputs], ['multiview', [{ front: { $file: '/tmp/v0.png' } }, { back: { $file: '/tmp/v1.png' } }]])
throws('多视图没有正面就拦', () => planModel3d({ views: 'back,left' }, img(2)), /正/)
throws('什么都没有就拦', () => planModel3d({}, none), /没写要生成什么/)
p = planModel3d({ prompt: 'x', texture: 'none' }, none)
eq('不要贴图 = 文生 10 积分、texture:false', [p.credits, p.create.body.texture, p.create.body.pbr], [10, false, false])
p = planModel3d({ texture: 'extreme', geometry: 'detailed', quad: true, smartLowPoly: true }, img(1))
eq('图生 + 8K +20 + 精细 +20 + 四边面 +5 + 低模 +10 = 85', p.credits, 85)

// ---- 场景（Tripo 场景表）只补空格子，写了的以卡上为准
p = planModel3d({ purpose: 'game-mobile' }, img(1))
eq('手游 = P1、1.5 万面、不开真实尺寸（Tripo 场景表没开它）', [p.model, p.create.body.face_limit, p.create.body.auto_size], ['P1-20260311', 15000, undefined])
p = planModel3d({ purpose: 'game-mobile', model: 'v3.0-20250812' }, img(1))
eq('卡上写了模型就不被场景盖掉', p.model, 'v3.0-20250812')
p = planModel3d({ purpose: 'game-pc' }, img(1))
eq('端游 = 高清贴图 30+10，不开精细几何', [p.credits, p.create.body.texture_quality, p.create.body.geometry_quality], [40, 'detailed', undefined])
p = planModel3d({ purpose: 'print' }, img(1))
eq('打印 = 白模、不开精细几何（旧版多花的 20 积分没了）', [p.credits, p.create.body.texture, p.create.body.geometry_quality], [20, false, undefined])
p = planModel3d({ purpose: 'film' }, img(1))
eq('影视 = 四边面 + 精细几何 + 高清贴图 = 30+5+20+10', [p.credits, p.create.body.quad, p.create.body.geometry_quality], [65, true, 'detailed'])
// 老 id 按「默认」算：10-27 用户截图，钮上印「默认」、按下去却绑骨 + 两个动作多花 45 点
eq('老 id 一律按默认：game-character / game-prop / showcase', ['game-character', 'game-prop', 'showcase'].map((id) => purposeOf(id).id), ['', '', ''])
eq('老 id 没有后续步骤', model3dChainSteps({ purpose: 'game-character' }), [])

// ---- 流水线（生成卡按 ↑ 之后接着做的几步）
const steps = (params: Record<string, unknown>) => model3dChainSteps(params).map((st) => `${st.parent}:${st.op}:${st.label}`)
eq('默认场景没有后续步骤', steps({}), [])
eq('手游：生成后转 FBX（2K 贴图）', [steps({ purpose: 'game-mobile' }), model3dChainSteps({ purpose: 'game-mobile' })[0]!.params], [['-1:convert:FBX'], { format: 'FBX', textureSize: 2048 }])
// 一个角色 = 绑骨卡 + 一张动作卡（一次重定向套好全部动作、一个文件几段），10-27 之前是每个动作一张卡
eq('角色动画：绑骨 → 一张动作卡（待命 + 走路、默认原地）', [steps({ purpose: 'anim' }), model3dChainSteps({ purpose: 'anim' })[1]!.params],
  [['-1:rig:绑骨', '0:animate:动作'], { animations: 'preset:idle,preset:walk', inPlace: true }])
eq('计划那一行印套哪几个', model3dStepLabel(model3dChainSteps({ purpose: 'anim' })[1]!), '待命+走路')
const unity = model3dChainSteps({ purpose: 'anim', exportTo: 'unity', animations: 'preset:idle,preset:run' })
eq('角色动画交 Unity：骨骼按 unity 命名、一张动作卡、转一次 FBX（一个文件带全部动作）',
  unity.map((st) => `${st.parent}:${st.op}:${JSON.stringify(st.params)}`),
  ['-1:rig:{"rigSpec":"unity"}', '0:animate:{"animations":"preset:idle,preset:run","inPlace":true}', '1:convert:{"exportTo":"unity"}'])
eq('角色填了身高 1.2：绑骨、动作、转格式都带上', model3dChainSteps({ purpose: 'anim', exportTo: 'unity', height: 1.2 }).map((st) => st.params.height), [1.2, 1.2, 1.2])
eq('不套动作（none）= 只绑骨', steps({ purpose: 'anim', animations: 'none' }), ['-1:rig:绑骨'])
eq('要根运动（inPlace false）照写', model3dChainSteps({ purpose: 'anim', inPlace: false })[1]!.params.inPlace, false)
eq('动作名不带 preset: 前缀也认', model3dChainSteps({ purpose: 'anim', animations: 'idle,run' })[1]!.params.animations, 'preset:idle,preset:run')
eq('角色交 Godot（GLB，不转）没有身高那一步', model3dChainSteps({ purpose: 'anim', exportTo: 'godot' }).some((st) => st.op === 'convert'), false)
eq('道具没填高度就不缩放', model3dChainSteps({ purpose: 'game-mobile' })[0]!.params.height, undefined)
eq('道具填了高度跟着交付走', model3dChainSteps({ purpose: 'game-mobile', height: 0.9 })[0]!.params.height, 0.9)
// 面数上限：10-27 真跑角色动画自适应出了 147 万面（57 MB），这两档按 Tripo 文档的游戏区间封顶
eq('角色动画 5 万面', planModel3d({ purpose: 'anim' }, img(1)).create.body.face_limit, 50000)
eq('端游 10 万面', planModel3d({ purpose: 'game-pc' }, img(1)).create.body.face_limit, 100000)
eq('角色动画交 Unity 一共 25 + 10×2 + 10 = 55（转一次，不是每段转一次）', unity.reduce((s2, st) => s2 + model3dChainCredits(st), 0), 55)
eq('AR：减到 2 万面 → USDZ', steps({ purpose: 'ar-web' }), ['-1:decimate:2万面', '0:convert:USDZ'])
eq('打印：转 STL 时底面压平', model3dChainSteps({ purpose: 'print' })[0]!.params, { format: 'STL', flattenBottom: true })
eq('交付选 Godot = GLB，不转', steps({ purpose: 'game-mobile', exportTo: 'godot' }), [])
eq('只生成 = 没有后续步骤', steps({ purpose: 'anim', chainOff: true }), [])
eq('后处理卡自己没有流水线', steps({ purpose: 'anim', op: 'rig' }), [])
eq('动作最多 5 个', String(model3dChainSteps({ purpose: 'anim', animations: 'preset:idle,preset:walk,preset:run,preset:jump,preset:turn,preset:slash' })[1]!.params.animations).split(',').length, 5)

// ---- 不合法的组合改掉、写进 notes（不让上游回 1004）
p = planModel3d({ parts: true, texture: 'detailed' }, img(1))
eq('分部件强制白模', [p.create.body.texture, p.create.body.generate_parts, p.notes.some((n) => n.includes('白模'))], [false, true, true])
p = planModel3d({ model: 'P1-20260311', geometry: 'detailed', faceLimit: 999999 }, img(1))
eq('P1 没有精细几何、面数夹到 2 万', [p.create.body.geometry_quality, p.create.body.face_limit, p.notes.length], [undefined, 20000, 2])
p = planModel3d({ prompt: 'x' }, img(1))
eq('图生时写的描述不送、说一句', [p.create.body.prompt, p.notes.some((n) => n.includes('只看图'))], [undefined, true])

// ---- P 系列自己的价（Tripo 控制台价目 tiers.gen_p）。10-28 之前按 H 系报：P1 多视图报 30 实扣 50、P2 报 35 实扣 110
eq('P1 多视图标准贴图 50（10-27 实扣 50）', planModel3d({ model: 'P1-20260311', faceLimit: 20000 }, img(3)).points, 50)
eq('P1 文生 40、不要贴图 30', [planModel3d({ model: 'P1-20260311', prompt: 'x' }, none).points, planModel3d({ model: 'P1-20260311', prompt: 'x', texture: 'none' }, none).points], [40, 30])
eq('P2 四边面多视图 110（10-27 实扣 110，四边面不加价）', planModel3d({ model: 'P2-20260801', quad: true }, img(3)).points, 110)
eq('P2 图生不开四边面也是 110（10-27 实扣 110）', planModel3d({ model: 'P2-20260801' }, img(1)).points, 110)
eq('P2 高清贴图 120、不要贴图 100', [planModel3d({ model: 'P2-20260801', texture: 'detailed' }, img(1)).points, planModel3d({ model: 'P2-20260801', texture: 'none' }, img(1)).points], [120, 100])
eq('H3.1 分部件 40、智能低模 40（10-27 实扣都对得上）', [planModel3d({ parts: true }, img(3)).points, planModel3d({ smartLowPoly: true, faceLimit: 20000 }, img(3)).points], [40, 40])
eq('手游一套 60（P1 50 + 转 FBX 10）', planModel3d({ purpose: 'game-mobile' }, img(1)).points + model3dChainSteps({ purpose: 'game-mobile' }).reduce((s, st) => s + model3dChainCredits(st), 0), 60)

// ---- 贴图 v3.5 + 去光照（10-28 同一张图实测：v3.0 底色带褶皱阴影，v3.5 + delight 是平的底色，同 30 积分）
p = planModel3d({}, img(1))
// 11-02 起去光处理默认关（照 Tripo 官网贴图面板「去光处理」默认关），要的在卡上打开
eq('生成带贴图：显式送贴图 v3.5、去光处理默认关', [p.create.body.texture_version, p.create.body.delight], ['v3.5-20260815', false])
eq('delight=true 照送 true', planModel3d({ delight: true }, img(1)).create.body.delight, true)
eq('不要贴图 / 分部件：不送贴图版本', [planModel3d({ texture: 'none' }, img(1)).create.body.texture_version, planModel3d({ parts: true }, img(1)).create.body.delight], [undefined, undefined])

// ---- 四边面 Tripo 只出 FBX：流水线另转一份三角面 GLB（sidecar，FBX 照样算交付物）
eq('四边面：多一张 GLB 副本（转 GLTF，5 点）', [steps({ model: 'P2-20260801', quad: true }), model3dChainSteps({ model: 'P2-20260801', quad: true })[0]!.params, model3dChainCredits(model3dChainSteps({ model: 'P2-20260801', quad: true })[0]!)],
  [['-1:convert:GLB'], { format: 'GLTF', sidecar: true }, 5])
eq('影视（四边面）也带 GLB 副本', steps({ purpose: 'film' }), ['-1:convert:GLB'])
eq('P1 开不了四边面就不接 GLB；只生成也不接', [steps({ model: 'P1-20260311', quad: true }), steps({ model: 'P2-20260801', quad: true, chainOff: true })], [[], []])
eq('分部件压过四边面就不接 GLB', steps({ quad: true, parts: true }), [])

// ---- 后处理
const src = (op: string | null, taskId: string | null = 'task_src', rigType: string | null = op === 'rig' ? 'biped' : null) => ({ texts: [], images: [], source: { name: '椅子', path: '/tmp/a.glb', taskId, op, rigType } })
throws('后处理没连 3D 卡就拦', () => planModel3d({ op: 'rig' }, none), /连一张 3D 卡/)
p = planModel3d({ op: 'rig' }, src(''))
eq('绑骨：没指定骨架先做 rig-check、25 积分、v3.0', [p.create.rigCheck, p.credits, p.create.body.model, p.create.body.input], [true, 25, 'v3.0-20260909', { $task: 'task_src' }])
throws('动作接在没绑骨的卡后面就拦', () => planModel3d({ op: 'animate', animation: 'preset:run' }, src('')), /绑骨/)
p = planModel3d({ op: 'animate', animation: 'preset:run' }, src('rig'))
eq('老卡（animation 单选）照认：10 积分、input 是绑骨任务号、跑步默认原地', [p.credits, p.create.body.input, p.create.body.animation, p.create.body.animate_in_place], [10, { $task: 'task_src' }, 'preset:run', true])
// 10-27 实测：animations 数组一单 → 一个 GLB 带几段，每个 10 积分
p = planModel3d({ op: 'animate', animations: 'idle,walk' }, src('rig'))
eq('两个动作一单：animations 数组、20 积分、原地', [p.create.body.animations, p.create.body.animation, p.credits, p.create.body.animate_in_place], [['preset:idle', 'preset:walk'], undefined, 20, true])
p = planModel3d({ op: 'animate', animations: 'walk', inPlace: false }, src('rig'))
eq('根运动：不送 animate_in_place', p.create.body.animate_in_place, undefined)
p = planModel3d({ op: 'animate', animations: 'idle' }, src('rig'))
eq('只有待命（不带位移）不送 animate_in_place', p.create.body.animate_in_place, undefined)
p = planModel3d({ op: 'animate', animations: 'idle,walk' }, src('rig', 'task_src', 'quadruped'))
eq('四足骨架套人形动作：换成四足走、说一句', [p.create.body.animation, p.notes.some((x) => x.includes('quadruped'))], ['preset:quadruped:walk', true])
p = planModel3d({ op: 'animate', animations: 'idle,quadruped:walk' }, src('rig'))
eq('混着别的骨架的：只套对口的、说一句', [p.create.body.animation, p.credits, p.notes.some((x) => x.includes('别的骨架'))], ['preset:idle', 10, true])
p = planModel3d({ op: 'animate', animations: 'idle,dance' }, src('rig'))
eq('认不出的动作名说一句、不悄悄换', [p.create.body.animation, p.notes.some((x) => x.includes('dance'))], ['preset:idle', true])
throws('动作卡选了 none 就拦（绑骨卡本身就是）', () => planModel3d({ op: 'animate', animations: 'none' }, src('rig')), /绑骨卡本身/)
p = planModel3d({ op: 'texture', texturePrompt: '生锈的铁' }, src('', null))
eq('贴图：没有任务号就传文件，标准 10 积分', [p.create.body.input, p.credits, p.create.body.texture_prompt], [{ $file: '/tmp/a.glb' }, 10, { text: '生锈的铁' }])
p = planModel3d({ op: 'decimate', faceLimit: 5000 }, src(''))
eq('减面 5000 = v3.0 35 积分', [p.create.body.model, p.credits], ['v3.0', 35])
p = planModel3d({ op: 'decimate', faceLimit: 80000 }, src(''))
eq('减面 8 万超出智能减面 = v1.0 10 积分', [p.create.body.model, p.credits], ['v1.0', 10])
p = planModel3d({ op: 'convert', exportTo: 'unity' }, src(''))
eq('导出 Unity = FBX + 轴心放底 = 高级 10 积分', [p.create.body.format, p.create.body.pivot_to_center_bottom, p.credits], ['FBX', true, 10])
p = planModel3d({ op: 'convert', format: 'obj' }, src(''))
eq('转 OBJ 基础 5 积分', [p.create.body.format, p.credits], ['OBJ', 5])
// 高度：按源模型包围盒高度换算缩放（Tripo 的真实尺寸会估错，10-27 一张人偶 0.25 米）
const tall = { texts: [], images: [], source: { name: '人偶', path: '/tmp/a.glb', taskId: 'task_x', op: '', rigType: null, size: [0.05, 0.25, 0.1] as [number, number, number] } }
p = planModel3d({ op: 'convert', exportTo: 'unity', height: 1.8 }, tall)
eq('高度 1.8 米 ÷ 源 0.25 米 = 缩放 7.2、算高级转换 10', [p.create.body.scale_factor, p.credits], [7.2, 10])
// 我们本机按高度缩过的模型，Tripo 手里还是原样：拿任务号转格式按 rawSize 算
const shrunk = { texts: [], images: [], source: { name: '人', path: '/tmp/a.glb', taskId: 'task_y', op: 'animate', rigType: 'biped', size: [0.35, 1.8, 0.7] as [number, number, number], rawSize: [0.19, 1, 0.38] as [number, number, number] } }
p = planModel3d({ op: 'convert', exportTo: 'unity', height: 1.8 }, shrunk)
eq('本机缩过的源、拿任务号转：按 Tripo 那份（1 米）算缩放 1.8', p.create.body.scale_factor, 1.8)
p = planModel3d({ op: 'convert', exportTo: 'unity' }, shrunk)
eq('绑过骨的人形没填高度：按 1.8 米、说一句', [p.create.body.scale_factor, p.height, p.notes.some((x) => x.includes('1.8 米'))], [1.8, 1.8, true])
eq('targetHeight：填了按填的', targetHeight({ height: 1.2 }, 'rig', 'biped', 1).height, 1.2)
eq('targetHeight：人形、归一的 1 米 → 1.8', targetHeight({}, 'animate', 'biped', 1).height, 1.8)
eq('targetHeight：四足不补（1.8 米的狗不对）', targetHeight({}, 'animate', 'quadruped', 1).height, null)
eq('targetHeight：开过真实尺寸（不是 1 米）不补', targetHeight({}, 'rig', 'biped', 1.72).height, null)
eq('targetHeight：生成卡不补', targetHeight({}, '', 'biped', 1).height, null)
p = planModel3d({ op: 'convert', format: 'STL', flattenBottom: true }, src(''))
eq('STL 底面压平', [p.create.body.flatten_bottom, p.credits], [true, 10])
p = planModel3d({ op: 'convert', format: 'FBX', flattenBottom: true }, src(''))
eq('FBX 不压底面（只对打印格式）', [p.create.body.flatten_bottom, p.credits], [undefined, 5])
p = planModel3d({ op: 'convert', exportTo: '3mf' }, src(''))
eq('3MF 带顶点色', p.create.body.export_vertex_colors, true)
throws('补全不接在拆件后面就拦', () => planModel3d({ op: 'complete' }, src('')), /拆件/)

// ---- 贴图卡没给参考：沿用生成卡的（11-02：生成 → 展 UV → 贴图，不带参考 Tripo 回 1001）
const lin = (op: string | null, taskId: string | null, lineage: Model3dInputs['lineage']): Model3dInputs =>
  ({ texts: [], images: [], source: { name: '源', path: '/tmp/a.glb', taskId, op, rigType: null }, lineage })
const mv = { name: '生成卡', images: ['/tmp/f.jpg', '/tmp/b.jpg', '/tmp/l.jpg'], views: ['front', 'back', 'left'] as ('front' | 'back' | 'left')[], prompt: '' }
p = planModel3d({ op: 'texture' }, lin('uv', 'task_uv', mv))
eq('展 UV 后贴图、卡上没参考：送生成卡那三张多视图（按它的方向）、说一句', [p.create.body.texture_prompt, p.notes.some((x) => x.includes('沿用「生成卡」'))],
  [{ images: [{ front: { $file: '/tmp/f.jpg' } }, { back: { $file: '/tmp/b.jpg' } }, { left: { $file: '/tmp/l.jpg' } }] }, true])
p = planModel3d({ op: 'texture', texturePrompt: '生锈的铁' }, lin('uv', 'task_uv', mv))
eq('卡上写了贴图描述：照卡上的，不沿用', p.create.body.texture_prompt, { text: '生锈的铁' })
p = planModel3d({ op: 'texture' }, lin('uv', 'task_uv', { name: '文生卡', images: [], views: [], prompt: '一个木箱' }))
eq('链上只有描述（文生）：沿用那句描述', p.create.body.texture_prompt, { text: '一个木箱' })
throws('源不是生成那一单、链上什么都没有：花钱前拦', () => planModel3d({ op: 'texture' }, lin('uv', 'task_uv', null)), /贴图要有参考/)
throws('拖进来的模型（没任务号）、没参考：拦', () => planModel3d({ op: 'texture' }, lin(null, null, null)), /贴图要有参考/)
p = planModel3d({ op: 'texture' }, lin(null, 'task_gen', null))
eq('源就是 Tripo 生成那一单、链上没图：不带参考交给 Tripo（实测能贴）', p.create.body.texture_prompt, undefined)
p = planModel3d({ op: 'texture', pbr: false }, lin('uv', 'task_uv', mv))
eq('手绘 · 无光照：pbr=false、去光处理默认关', [p.create.body.pbr, p.create.body.delight], [false, false])

eq('高度照厘米写成 175：提醒一句（不拦）', planModel3d({ prompt: '人', height: 175 }, none).notes.some((x) => x.includes('不是厘米')), true)
eq('高度 1.75：不提醒', planModel3d({ prompt: '人', height: 1.75 }, none).notes.length, 0)

// ---- 四边面转格式：重新拓扑，没写面数按源模型的（文档：不写按 1 万）
const q14 = { texts: [], images: [], source: { name: '四边面', path: '/tmp/a.fbx', taskId: 'task_q', op: 'texture', rigType: null, faces: 14182, quads: 11801 } }
p = planModel3d({ op: 'convert', format: 'FBX', quad: true }, q14)
eq('转 FBX 四边面：face_limit 按源模型 14182', [p.create.body.quad, p.create.body.face_limit], [true, 14182])
p = planModel3d({ op: 'convert', format: 'OBJ', quad: true }, q14)
eq('转 OBJ 又开四边面：说一句出来是 FBX', p.notes.some((x) => x.includes('出来是 FBX')), true)
throws('四边面源展 UV：按等效三角面算（四边面算两个）', () => planModel3d({ op: 'uv' }, { ...q14, source: { ...q14.source, faces: 50_000, quads: 40_000 } }), /折合 90000 个三角面/)

// ---- 展 UV（11-02：几套方案、保留贴图、8 万等效三角面上限）
p = planModel3d({ op: 'uv' }, src(''))
eq('展 UV：默认烘焙贴图、一套、20 积分', [p.create.path, p.create.body.bake, p.tasks, p.credits], ['/mesh/uv', true, 1, 20])
p = planModel3d({ op: 'uv', bake: false, uvCount: '3' }, src(''))
eq('展 UV：关掉保留贴图、3 套 = 3 单（每单 20）', [p.create.body.bake, p.tasks, p.credits], [false, 3, 20])
eq('方案数夹在 1–4，别的卡恒为 1', [uvSchemesOf({ op: 'uv', uvCount: 9 }), uvSchemesOf({ op: 'uv', uvCount: 0 }), uvSchemesOf({ uvCount: 3 })], [4, 1, 1])
const dense = { texts: [], images: [], source: { name: '高模', path: '/tmp/a.glb', taskId: 'task_z', op: '', rigType: null, faces: 147_000 } }
throws('源超过 8 万三角面：花钱前拦、说先减面', () => planModel3d({ op: 'uv' }, dense), /先在它后面接一张减面卡/)
eq('展 UV 报价：3 套 = 60', model3dCardQuote({ op: 'uv', uvCount: 3 }, src(''), false).points, 60)

// ---- 一次出几个面数（11-02，照 Tripo Studio 智能网格的「生成数量 + 各模型面数」，开放接口每个面数一单）
eq('面数清单：逗号 / 空格 / 数组都认、只留正整数、最多 4 个', [faceLimitsOf('20000, 7000，50000'), faceLimitsOf([5000, 'x', -1, 8000]), faceLimitsOf('1,2,3,4,5')], [[20000, 7000, 50000], [5000, 8000], [1, 2, 3, 4]])
eq('卡名后缀', ['20000', '15000', '7000', '500', '2500'].map((x) => facesName(Number(x))), ['2万面', '1.5万面', '7千面', '500面', '2500面'])
eq('一个面数不拆、后处理卡不拆', [model3dVariantParams({ faceLimits: '5000' }).length, model3dVariantParams({ op: 'decimate', faceLimits: '5000,8000' }).length], [0, 0])
const vs = model3dVariantParams({ prompt: '宝箱', faceLimits: '20000,7000,50000', faceLimit: 3000 })
eq('三个面数拆成三份：各写各的 faceLimit、faceLimits 清掉', vs.map((v) => [v.faceLimit, v.faceLimits]), [[20000, null], [7000, null], [50000, null]])
p = planModel3d({ prompt: '宝箱', faceLimits: '20000,7000', faceLimit: 3000 }, none)
eq('生成卡自己按第一个面数送（faceLimit 不看）', p.create.body.face_limit, 20000)
let q = model3dCardQuote({ prompt: '宝箱', model: 'P2-20260801', faceLimits: '20000,7000,50000' }, img(1), true)
eq('P2 图生三个面数 = 3 × 110', [q.points, q.own, q.variants.map((v) => v.faces)], [330, 110, [20000, 7000, 50000]])
q = model3dCardQuote({ prompt: '宝箱', model: 'P1-20260311', faceLimits: '7000,50000' }, none, true)
eq('P1 上限 2 万：5 万夹成 2 万，计划里报夹过的', q.variants.map((v) => v.faces), [7000, 20000])
q = model3dCardQuote({ purpose: 'game-mobile', faceLimits: '7000,15000' }, img(1), true)
eq('带流水线的场景：每个面数各一条（P1 图生 50 + FBX 10）× 2', [q.points, q.chain.map((c) => c.label)], [120, ['FBX']])
q = model3dCardQuote({ purpose: 'game-mobile', faceLimits: '7000,15000' }, img(1), false)
eq('生成卡流水线建过了：它自己那条只算生成，长出来的那张是新卡、整条照算', q.points, 50 + 60)

// ---- 视角补齐
eq('视角：没写按 正背左右', viewsFor(4, ''), ['front', 'back', 'left', 'right'])
eq('视角：写了一部分，没写的补没用过的', viewsFor(3, 'back'), ['back', 'front', 'left'])

// ---- FBX 读数（11-02：四边面链一路回 FBX；样本是那次实测的输出，.cache 不进仓库，没有就跳过）
const fbxs = '.cache/tripo-texture-2026-11-02/'
if (existsSync(fbxs + 'Q3-model.fbx')) {
  const i = readFbxInfo(readFileSync(fbxs + 'Q3-model.fbx'))!
  eq('四边面贴图后的 FBX：14182 面、11801 四边面、4 张贴图（PBR）', [i.faces, i.quads, i.textures], [14182, 11801, 4])
  eq('手绘 · 无光照那单：1 张贴图', readFbxInfo(readFileSync(fbxs + 'Q3b-model.fbx'))!.textures, 1)
}
if (existsSync('.cache/tripo-probe-1027/conv.fbx')) {
  const i = readFbxInfo(readFileSync('.cache/tripo-probe-1027/conv.fbx'))!
  eq('带骨骼带动作的 FBX：绑骨、67 根骨、动作名去掉 Armature| 前缀', [i.rigged, i.joints, i.animations], [true, 67, ['idle', 'walk']])
}
eq('不是二进制 FBX 回 null', readFbxInfo(new TextEncoder().encode('; FBX 7.4.0 project file')), null)

// ---- GLB 读数（导演台自带的人物）
const info = readGlbInfo(new Uint8Array(readFileSync(new URL('../assets/director/characters/male.glb', import.meta.url))))
eq('读得出 GLB', Boolean(info && info.faces > 0 && info.vertices > 0 && info.size), true)
if (info) console.log('    male.glb →', JSON.stringify({ ...info, animations: info.animations.length }))
const sheet = renderModelSheet(new Uint8Array(readFileSync(new URL('../assets/director/characters/male.glb', import.meta.url))), '+z')
eq('验收图：渲得出一张 1024×1024 的 PNG', Boolean(sheet && sheet[0] === 0x89 && sheet.readUInt32BE(16) === 1024 && sheet.readUInt32BE(20) === 1024), true)
eq('验收图：不是 GLB 回 null', renderModelSheet(new Uint8Array(32), '+x'), null)
// 高度缩进数据里：包围盒按比例变、面数骨骼不变
const maleBytes = new Uint8Array(readFileSync(new URL('../assets/director/characters/male.glb', import.meta.url)))
const scaled = scaleGlb(maleBytes, 0.5)
const sInfo = scaled ? readGlbInfo(scaled) : null
eq('缩放 0.5：高度减半、面数骨骼不变', sInfo && info ? [Math.abs(sInfo.size![1] - info.size![1] * 0.5) < 0.002, sInfo.faces, sInfo.joints] : null, info ? [true, info.faces, info.joints] : null)
// 带动作的验收图：四视图下面每段动作一行（要一个带动作的 GLB，仓库里没有；10-27 的探针文件在就验）
const probe = new URL('../.cache/tripo-probe-1027/ret-1.glb', import.meta.url)
if (existsSync(probe)) {
  const anim = renderModelSheet(new Uint8Array(readFileSync(probe)), '+x')
  eq('带两段动作的验收图 = 1024 × (1024 + 2×256)', anim ? [anim.readUInt32BE(16), anim.readUInt32BE(20)] : null, [1024, 1536])
} else console.log('- 带动作的验收图：没有探针文件，跳过')
eq('不是 GLB 回 null', readGlbInfo(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21])), null)

console.log(bad ? `\n${bad} 条不对` : '\n全部通过')
process.exit(bad ? 1 : 0)
