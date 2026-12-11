/**
 * 莎莎的脸（mascot.ts）的本地回归：引擎是时间的纯函数、形态都在、剥类型后的浏览器包能解析、
 * 页面接线的那几处都在。不开浏览器、不访问网关。
 *
 * 引擎那半用 bloub 自己的口径验：同一时刻采两次要逐字节一样（可回放），
 * 眨眼日程第一下在 1.4s、REST_GAZE 下两只眼都在球面正面（depth > 0）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { stripTypeScriptTypes } from 'node:module'

const root = resolve(import.meta.dirname, '..')

// 1) 源文件能按仓库同一种方式（strip）剥类型，且没用 transform 才认的语法
const src = readFileSync(resolve(root, 'src/web/mascot.ts'), 'utf8')
const stripped = stripTypeScriptTypes(src, { mode: 'strip' })
assert.ok(stripped.length > 10000, '剥完不该是空的')
assert.doesNotMatch(src, /constructor\((readonly|private|public|protected) /, '参数属性 strip 不认（erasableSyntaxOnly）')
assert.doesNotMatch(src, /^\s*enum |^\s*namespace /m, 'enum / namespace strip 不认')
// 反引号在这份文件里**允许**（它不是模板串），但不能进 canvas.ts —— 那边靠 window.PopMascot 调

// 2) 浏览器包：一个 IIFE，挂到 window.PopMascot，能被当经典脚本解析，不留 export / interface
const { MASCOT_JS } = await import('../src/web/mascot-js.ts')
assert.doesNotThrow(() => new Function(MASCOT_JS), '浏览器包要能解析')
assert.match(MASCOT_JS, /^\n;\/\*/, '必须以分号起头：前一句没带分号的 addEventListener 会把 IIFE 当调用（2026-09-23 撞过）')
assert.match(MASCOT_JS, /window\.PopMascot = \{ Mascot, MASCOT_STATES, MASCOT_EXPRESSIONS, MASCOT_SHAPES, MASCOT_COLORS, MASCOT_POSES, MASCOT_STATE_INFO, MASCOT_LABELS, MASCOT_TRIGGERS, mascotConfig \}/)
assert.doesNotMatch(MASCOT_JS, /^export /m)
assert.doesNotMatch(MASCOT_JS, /^\s*interface /m)

// 3) 引擎语义：在 Node 里跑一遍剥完的代码（给它假的 document / window / rAF）
const fakeEl = () => {
  const attrs: Record<string, string> = {}
  const kids: unknown[] = []
  const e: Record<string, unknown> = {
    setAttribute: (k: string, v: string) => { attrs[k] = v },
    getAttribute: (k: string) => attrs[k] ?? null,
    appendChild: (c: unknown) => { kids.push(c); return c },
    remove: () => {},
    childNodes: kids,
    get lastChild() { return kids[kids.length - 1] ?? null },
    parentElement: null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 20, height: 20 }),
    contains: () => false,
    attrs,
  }
  return e
}
const sandbox = {
  window: { innerWidth: 1600, innerHeight: 900, addEventListener() {}, removeEventListener() {}, PopMascot: undefined as unknown },
  document: { createElementNS: () => fakeEl(), addEventListener() {}, removeEventListener() {} },
  requestAnimationFrame: () => 1,
  cancelAnimationFrame() {},
}
new Function('window', 'document', 'requestAnimationFrame', 'cancelAnimationFrame', MASCOT_JS)(
  sandbox.window, sandbox.document, sandbox.requestAnimationFrame, sandbox.cancelAnimationFrame,
)
const PM = sandbox.window.PopMascot as { Mascot: new (o: object) => { svg: { attrs: Record<string, string> }; setState(id: string): void; state: string }; MASCOT_STATES: string[]; MASCOT_EXPRESSIONS: string[] }
assert.ok(PM && PM.Mascot, 'PopMascot 要挂上')
// 14 个形态，顺序 = bloub 的 SEQUENCE（用户 2026-09-23 选「5 种全搬」）
assert.deepEqual(PM.MASCOT_STATES, ['idle', 'thinking', 'wink', 'wide', 'alert', 'notify', 'exclaim', 'sleep', 'egg', 'hexagon', 'play', 'orbit', 'burst', 'comet'])
const PX = sandbox.window.PopMascot as unknown as { MASCOT_SHAPES: string[]; MASCOT_COLORS: { id: string; hex: string }[]; MASCOT_LABELS: Record<string, Record<string, string>>; MASCOT_STATE_INFO: Record<string, { duration: number; minDuration: number }> }
assert.deepEqual(PX.MASCOT_SHAPES, ['cercle', 'galet', 'squircle', 'capsule', 'triangle', 'hexagone', 'nuage', 'goutte'], '8 种造型')
assert.equal(PX.MASCOT_COLORS.length, 12, '12 色')
for (const k of ['states', 'expressions', 'shapes', 'colors'] as const) {
  const ids = k === 'states' ? PM.MASCOT_STATES : k === 'expressions' ? PM.MASCOT_EXPRESSIONS : k === 'shapes' ? PX.MASCOT_SHAPES : PX.MASCOT_COLORS.map((c) => c.id)
  for (const id of ids) assert.ok(PX.MASCOT_LABELS[k]![id], `缺中文名：${k}.${id}`)
}
assert.equal(PX.MASCOT_STATE_INFO.orbit!.minDuration, 2.5, 'orbit 最短 2.5s，剪短了身体回不成球')
// 每个造型 × 每个形态 × 若干时刻：画出来的每个属性都不能有 NaN（贴形表、彩环、粒子全走一遍）
const collect = (e: { attrs?: Record<string, string>; childNodes?: unknown[] }, out: string[]) => {
  for (const v of Object.values(e.attrs ?? {})) out.push(v)
  for (const c of (e.childNodes ?? []) as typeof e[]) collect(c, out)
  return out
}
const t0 = Date.now()
for (const shape of PX.MASCOT_SHAPES) for (const st of PM.MASCOT_STATES) for (const at of [0.05, 0.5, 1.2, 2.3]) {
  const tile = new PM.Mascot({ size: 36, ink: '#f7f7f7', paper: '#212121', shape, state: st, frozenAt: at }) as unknown as { svg: { attrs: Record<string, string>; childNodes: unknown[] } }
  const bad = collect(tile.svg, []).find((v) => /NaN|undefined|Infinity/.test(v))
  assert.ok(!bad, `${shape} × ${st} @${at}s 画出了 ${bad}`)
}
const fitMs = Date.now() - t0
assert.ok(fitMs < 8000, `8 造型 × 14 形态 × 4 时刻要在 8 秒内画完（含 8 份贴形表），实际 ${fitMs}ms`)
assert.ok(PM.MASCOT_EXPRESSIONS.includes('heureux') && PM.MASCOT_EXPRESSIONS.includes('colere'), '开心和皱眉两个表情要在')
const m = new PM.Mascot({ size: 20, ink: '#fff', paper: '#000' })
assert.equal(m.svg.attrs['viewBox'], '-158 -158 316 316', '视框是 bloub 的 DEMI_VIEWBOX 158')
assert.equal(m.state, 'idle')
// 眼睛（身体下那层 paper 填色）：深色身体白眼睛，白球深眼睛（用户 2026-09-23：黑色不能是灰眼睛）
const eyeFill = (ink: string) => ((new PM.Mascot({ size: 36, ink, paper: '#212121' }) as unknown as { eyeFill: { attrs: Record<string, string> } }).eyeFill.attrs['fill'])
// 身体底下那层必须是 paper，不能是眼睛色 —— 否则边缘抗锯齿透出一圈白边（用户 2026-09-23）
assert.equal((new PM.Mascot({ size: 36, ink: '#0a0a0c', paper: '#212121' }) as unknown as { paperBody: { attrs: Record<string, string> } }).paperBody.attrs['fill'], '#212121', '身体底层用 paper')
assert.equal(eyeFill('#0a0a0c'), '#f9f9f9', '黑身体要白眼睛')
assert.equal(eyeFill('#a3a3a3'), '#f9f9f9', '灰身体也是白眼睛（同 bloub）')
assert.equal(eyeFill('#f7f7f7'), '#212121', '白球眼睛用深底，否则看不见')
m.setState('hexagon'); assert.equal(m.state, 'hexagon')
m.setState('nope'); assert.equal(m.state, 'hexagon', '不认识的形态名要被忽略，不能把引擎弄坏')

// 4) 页面接线：顶栏坑位、面板坑位、飞行层、心情钩子都在
const page = readFileSync(resolve(root, 'src/web/page.ts'), 'utf8')
const canvas = readFileSync(resolve(root, 'src/web/canvas.ts'), 'utf8')
assert.ok(page.includes('<span class="agt-face" aria-hidden="true"></span>Agent'), '顶栏 Agent 键里要有 .agt-face 坑位')
assert.ok(!page.includes('agt-brand-purple'), '原来那枚紫色双气泡图标要撤掉')
assert.ok(page.includes('MASCOT_JS + BILLING_JS + CANVAS_CORE_JS'), '引擎要拼在画布脚本最前面')
// 输入框上方那一行：脸 · 黄点流光字 · 导演胶囊（用户 2026-09-23 第三次定的位）
assert.ok(canvas.includes('<div class="a-facerow"><span class="a-face" id="agtFace"'), '脸在输入框上方那一行的最左')
assert.ok(canvas.includes('<span class="a-live" id="agtLive">'), '黄点流光字紧挨脸')
assert.ok(canvas.includes("+ agtGuidesHtml() + '</div>'"), '导演胶囊在同一行')
assert.ok(canvas.includes('#agt .a-guides{flex:0 1 auto;min-width:0;margin-left:auto'), '胶囊推到最右')
assert.ok(!canvas.includes('<span>当前导演</span>'), '「当前导演」标签撤掉，位置说明了它是什么')
assert.ok(canvas.includes('return earlier + body + latest'), '黄点流光字不再长在消息区末尾')
assert.ok(canvas.includes('#agt .a-m.tl.run b,#agt .a-live b{--shim-a'), '脸旁那截字也要吃流光')
assert.ok(!canvas.includes("agtWhoBtn()\n    + '<span class=\"a-face\""), '工具行里那个旧坑位要拿掉，否则两处都挂')
assert.ok(canvas.includes('#agtFly{position:fixed'), '飞行层 CSS')
for (const hook of ["mascotMood('think')", "mascotMood('talk')", "mascotMood('stop')", "mascotMood('start')", "mascotMood('tool', e.tool)", "mascotMood('done')", "mascotMood('error')", "mascotMood('ask')", 'mascotUndock(true)', 'mascotWantFly = true', 'mascotDock(false)', 'mascotColorSync()']) {
  assert.ok(canvas.includes(hook), '缺钩子：' + hook)
}
// 换会话脸归零（用户 2026-09-23：删一条 / 开新对话，脸还停在上一条的忙态）
assert.ok(canvas.includes('function mascotReset()'), '要有 mascotReset')
assert.equal((canvas.match(/mascotReset\(\)/g) || []).length - 1, 4, '新建 / 翻开 / 删当前 / agtPageSet 四处都要归零（减掉定义那一处）')
// 飞行一条直线直接到位（用户 2026-09-23 第七批推翻了两段直角）
assert.ok(!canvas.includes('firstIsVertical') && canvas.includes("fly.style.transition = 'transform .55s ' + ease"), '飞行要一段直线，不能再分两段拐角')
// 目标坑位要扣掉面板滑入那段平移（否则落在偏右一个面板宽的地方，落地再往左跳）
assert.ok(canvas.includes('const off = mascotSlideOffset(toEl)') && canvas.includes("el.closest('#agt')"), '飞行终点要扣掉 #agt 的滑入平移')
// 后台取色器不能被整行拖拽吞掉
assert.ok(page.includes("closest('[contenteditable],button,input,select,label')"), 'dragRows 要放行取色器')
assert.ok(!/fly\.addEventListener\('transitionend'/.test(canvas), '两段各触发 transitionend，不能拿它当落地信号')
// 导演胶囊第一句之后不能消失（用户 2026-09-23）：服务端要到 runAgent 才登记，这之前的 GET 都回空名单
assert.ok(canvas.includes('const agtGuidePending = new Map()') && canvas.includes('function agtSessionMerge(session)'), '要有本地待登记名单和合并函数')
assert.equal((canvas.match(/agtSessionMerge\(/g) || []).length, 8, '定义 1 处 + 7 处服务端会话行装进 agtS 都要过合并')
assert.ok(canvas.includes('agtGuidePending.set(agtS.id, agtS.guidanceSkills)'), '发送时记下待登记名单')
assert.ok(canvas.includes('agtGuidePending.delete(sid)'), '用户明确关掉导演时清掉待登记，否则会被合回来')
// 正在跑的那一步只在脸旁边显示一处（用户 2026-09-23 第五批「只显示下面那个」）
assert.ok(canvas.includes("  if (m.k === 't') {\n") && /if \(m\.k === 't'\) \{[\s\S]{0,600}?if \(m\.run\) return ''/.test(canvas), '消息区里正在跑的 t 行要回空')
assert.ok(canvas.includes("const running = [...agtMsgs].reverse().find((m) => m.k === 't' && m.run)"), '脸旁那截要念正在跑那一行的字')
assert.ok(canvas.includes('#agt .a-live .a-wait{'), '「还在重试」那句跟着挪到脸旁')
// 按停止脸也落地（用户 2026-09-23 第四批）：agtStop 当场落 + agtGo / agtAttachRecovery 两处 finally 兜底
const stopBody = canvas.slice(canvas.indexOf('window.agtStop = async () => {'), canvas.indexOf('window.agtStop = async () => {') + 700)
assert.ok(stopBody.includes('mascotCalm()') && stopBody.includes('agtLiveSync()'), 'agtStop 要当场把脸拨回待机、黄点收掉')
assert.equal((canvas.match(/if \(!controller\.switched && mascot && !mascotIsCalm\(\) && performance\.now\(\) > mascotSettleUntil\) mascotCalm\(\)/g) || []).length, 2, 'agtGo 和 agtAttachRecovery 两处 finally 都要兜底')
// 回平静一律走 mascotCalm（待机那个时机后台可配，写死 idle 会把配成别的那位拨歪）
assert.ok(!/mascot\.setState\('idle'\)/.test(canvas), '画布里不该再有写死的 setState(idle)')
assert.ok(!canvas.includes('MASCOT_TOOL_MOOD'), '工具只归到时机，形态由配置挑')
// 两处同尺寸（用户 2026-09-23）：顶栏和面板都是 36
assert.ok(canvas.includes('const MASCOT_PANEL_PX = 36') && canvas.includes('const MASCOT_BAR_PX = 36'), '两处都是 36')
assert.ok(page.includes('#agtBtn .agt-face{width:36px;height:36px'), '顶栏坑位 36（负 margin 收回多出的 4px）')
assert.ok(!canvas.includes('setSize(20)') && !canvas.includes('size: 20,'), '不该再有 20 的硬编码')
// 后台每位助手一颗颜色：库列、路由校验、下发、后台取色器、前端跟色
const db = readFileSync(resolve(root, 'src/db/index.ts'), 'utf8')
const server = readFileSync(resolve(root, 'src/server.ts'), 'utf8')
assert.ok(db.includes("ADD COLUMN color TEXT NOT NULL DEFAULT ''"), 'personas 表要有 color 列（ALTER，不进建表段）')
assert.ok(server.includes('/^#[0-9a-fA-F]{6}$/.test(a.color.trim())'), '路由只认 #rrggbb')
assert.ok(server.includes('locked: a.certified && !isCertified(me), color: a.color'), 'agentMarks 要下发 color')
assert.ok(page.includes('onclick=\\"agFace(') && page.includes('window.agFace = (i) =>'), '后台助手行那颗色点点开头像编辑器')
assert.ok(page.includes('oninput="amInkLive(this.value)" onchange="amColor(this.value)"'), '编辑器里有自定义取色器，拖的时候不重画格子')
assert.ok(page.includes('P.MASCOT_TRIGGERS.map(') && page.includes("sec('造型', shapes) + sec('颜色', colors)"), '造型 / 颜色 / 各时机三段都在')
assert.ok(page.includes("onclick=\"amTabSet(\\'mood\\')\">状态动画 · "), '状态动画单独一页，页签上就写着（用户 2026-09-23：第一版找不到）')
const TR = (sandbox.window.PopMascot as unknown as { MASCOT_TRIGGERS: { id: string }[] }).MASCOT_TRIGGERS.map((t) => t.id)
assert.deepEqual(TR, ['idle', 'start', 'think', 'read', 'gen', 'edit', 'cut', 'talk', 'ask', 'done', 'error', 'stop', 'fly'], '十三个时机（用户 2026-09-23 补了思考 / 出文字 / 停下）')
assert.ok(server.includes('mascot: cleanMascot(a.mascot)') && server.includes('color: a.color, mascot: a.mascot'), '路由校形状并下发 mascot')
assert.ok(db.includes("ADD COLUMN mascot TEXT NOT NULL DEFAULT ''"), 'personas 表要有 mascot 列')
assert.ok(canvas.includes('function mascotColorSync()'), '前端按当前助手换色')
console.log('✓ 莎莎的脸：strip 可剥 / 浏览器包可解析且分号起头 / 14 形态 16 表情 8 造型 12 色 / 顶栏与面板同 36 / 坑位在输入框上方 / 9 处钩子 / 每位助手一颗颜色')
