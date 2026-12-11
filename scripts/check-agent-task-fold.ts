/**
 * 画布 Agent 任务折叠的数据回归。
 *
 * 直接从 canvas.ts 的模板串里抽出实际分组函数执行，不在测试里复制一份算法。
 * 这样前端以后改了分组边界、完成判定或历史默认态，这道闸会跟着真正代码一起变红。
 */
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const src = readFileSync('src/web/canvas.ts', 'utf8')
const namesStart = src.indexOf('const AGT_TOOL_CN =')
const namesEnd = src.indexOf("document.addEventListener('click'", namesStart)
const namesBox = vm.createContext({})
vm.runInContext(src.slice(namesStart, namesEnd) + ';globalThis.replayName = agtReplayName', namesBox)
assert.equal(namesBox.replayName('apply_ops（未完成）'), '画布改动未完成')
assert.equal(namesBox.replayName('run_node（出错：禁止换调用ID重试）'), '素材生成未完成')
assert.equal(namesBox.replayName('run_node（等你确认，没跑）'), '素材生成待确认，尚未开始')
assert.equal(namesBox.replayName('apply_ops'), '已完成画布改动')
const begin = src.indexOf('// AGT_TASK_MODEL_BEGIN')
const end = src.indexOf('// AGT_TASK_MODEL_END')
assert.ok(begin >= 0 && end > begin, '找不到任务折叠模型标记')

// 任务模型里用到的「台账那几件不单独成行」判断（agtToolQuiet）定义在标记区间外面，照原样抽进来，不另写一份
const quietAt = src.indexOf('const AGT_TOOL_QUIET =')
const quietEnd = src.indexOf('\n', src.indexOf('const agtToolQuiet =', quietAt))
assert.ok(quietAt >= 0 && quietEnd > quietAt, '找不到 agtToolQuiet')
const code = src.slice(quietAt, quietEnd) + '\n' + src.slice(begin, end)
  + '\n;globalThis.taskApi = { agtTaskPlan, agtTaskActivity, agtTaskSummary, agtTaskFolded }'
const box = vm.createContext({})
vm.runInContext(code, box)
const api = box.taskApi as {
  agtTaskPlan: (rows: Record<string, unknown>[]) => Task[]
  agtTaskActivity: (task: Task, live: boolean) => Activity | null
  agtTaskSummary: (activity: Activity) => string
  agtTaskFolded: (activity: Activity, replay: boolean, saved?: boolean) => boolean
}

type Row = { m: Record<string, unknown>; i: number }
type Task = { kind: string; user: Row; rows: Row[] }
type Activity = {
  tools: Row[]; body: Row[]; after: Row[]; active: boolean; error: boolean; pending: boolean; asking: boolean
  foldable: boolean
}

const user = (text = '开始任务', replay = false) => ({ k: 'u', text, replay })
const tool = (name: string, run = false) => ({
  k: 't', tool: name, text: run ? '思考中...' : '已完成' + name, run,
})
/** 砸了的那一步：文本上带半句原因，另外挂 err —— 判据是 err，不是文本里有没有「出错」 */
const toolFail = (name: string, why: string) => ({
  k: 't', tool: name, text: name + '未完成', err: true,
})
const taskOf = (rows: Record<string, unknown>[]) => api.agtTaskPlan(rows)[0]!
const activityOf = (rows: Record<string, unknown>[], live = false) => {
  const activity = api.agtTaskActivity(taskOf(rows), live)
  assert.ok(activity)
  return activity
}

/*
 * 摘要报的是「做完了哪几件、各几次」，跑完了也一样报（2026-08-31 改的，形如
 * 「已完成相关素材搜索 ×2，已读取画布内容 ×2」）。原来这三条断言写的是「· N 步」，
 * 那是改之前的口径 —— 一直没跟着改，这道闸从那天起就红着。
 */
const single = activityOf([user(), tool('画布读取'), { k: 'a', text: '读完了' }])
assert.equal(single.tools.length, 1)
assert.equal(single.foldable, true)
assert.equal(api.agtTaskSummary(single), '已完成画布读取')

// 同一工具连续四次收成一行，展开时模型里仍保留四条真实明细。
const repeated = activityOf([
  user(), tool('相关素材搜索'), tool('相关素材搜索'), tool('相关素材搜索'), tool('相关素材搜索'),
  { k: 'a', text: '找好了' },
])
assert.equal(repeated.tools.length, 4)
assert.equal(api.agtTaskSummary(repeated), '已完成相关素材搜索 ×4')

// 混合工具逐件列出来，不塌成一句「N 步」——「她做过什么」事后不能丢。
const mixed = activityOf([user(), tool('画布读取'), tool('画布改动'), { k: 'a', text: '改好了' }])
assert.equal(api.agtTaskSummary(mixed), '已完成画布读取，已完成画布改动')

/*
 * 跑动中：**已完成的那几步准折、而且默认折**（2026-08-27 改）。
 * 这儿原来断言的是「必须保持展开」，那是改之前的口径 —— 改成默认折的理由是
 * 跑五步就在面板上摞五行「已完成X」，越跑越长，把「思考中...」顶出视野。
 */
const running = activityOf([user(), tool('画布读取'), { k: 'a', text: '过程说明' }], true)
assert.equal(running.active, true)
assert.equal(running.foldable, true)
assert.equal(api.agtTaskFolded(running, false), true)

/* 但**还在转的那一条不进折叠组** —— 折进去人就看不见「她此刻在干什么」，
   那正是用户报的「不知道她是不是在工作」。它落在 after 里，常显。 */
const spinning = activityOf([user(), tool('画布读取'), tool('画布改动', true)], true)
assert.equal(spinning.tools.length, 1) // 转着的那条不算进折叠组的步数
assert.equal(spinning.after.length, 1)
assert.equal(spinning.after[0]!.m.run, true)

// 报错和确认卡不准藏进历史默认折叠里。
const failed = activityOf([user(), tool('画布读取'), { k: 'e', text: '线路断了' }])
assert.equal(failed.error, true)
assert.equal(failed.foldable, false)
assert.equal(api.agtTaskFolded(failed, true), false)
const confirming = activityOf([
  user(), tool('画布读取'), { k: 'cf', label: '生成视频' }, { k: 'a', text: '等你确认' },
])
assert.equal(confirming.pending, true)
assert.equal(confirming.foldable, false)

/*
 * **工具级的失败也算出错**（2026-09-03 补）。原来只有整轮崩了的 `k:'e'` 进这一档，
 * 于是「三件工具全砸了、这一轮还跑完了」这种最常见的形状一条都拦不住：
 * 用户 2026-09-02 那张截图上，标题写着「已完成任务 · 3 步」而且默认收起来，
 * 三条红字得点开才看得见 —— 界面比事实更好看，正是报错单列一档、
 * 不参与自动折叠要防的事。
 */
const toolFailed = activityOf([
  user(), tool('画布读取'), toolFail('画布改动', 'ops 是空的'), { k: 'a', text: '我已经改好了' },
])
assert.equal(toolFailed.error, true)
assert.equal(toolFailed.foldable, false)
assert.equal(api.agtTaskFolded(toolFailed, true), false) // 翻历史也不准折
assert.equal(api.agtTaskSummary(toolFailed), '任务出错 · 2 步')

// 生成已成功后，仅看图验收失败不能把整轮显示成视频生成失败；真实失败仍展开保留。
const reviewFailed = activityOf([
  user(), tool('update_cards'), { ...tool('run_node'), count: 1, fail: 0 },
  toolFail('look_at', 'HTTP 502 provider_unavailable'), { k: 'a', text: '验收暂停' },
])
assert.equal(api.agtTaskSummary(reviewFailed), '已生成，验收未完成 · 3 步')
assert.equal(reviewFailed.error, true)
assert.equal(reviewFailed.foldable, false)
assert.equal(api.agtTaskFolded(reviewFailed, true), false, '回放仍须保留验收失败明细')
const referenceLookFailed = activityOf([user(), toolFail('look_at', '读取失败'), { k: 'a', text: '暂停' }])
assert.equal(api.agtTaskSummary(referenceLookFailed), '看图验收未完成 · 1 步', '没有生成成功证据不能写已生成')
const generationAndLookFailed = activityOf([
  user(), toolFail('run_node', '生成失败'), toolFail('look_at', '读取失败'), { k: 'a', text: '暂停' },
])
assert.equal(api.agtTaskSummary(generationAndLookFailed), '任务出错 · 2 步')
const partialGeneration = activityOf([
  user(), { ...tool('run_nodes'), count: 1, fail: 1 }, toolFail('look_at', '读取失败'), { k: 'a', text: '暂停' },
])
assert.equal(api.agtTaskSummary(partialGeneration), '任务出错 · 2 步', '部分生成失败仍须显示任务出错，不能被验收状态掩盖')

// 同一工具随后写成了，前一次参数自纠从展示和任务错误态一起消失。
const corrected = activityOf([
  user(), toolFail('画布改动', 'JSON 少一个括号'), tool('画布改动'), { k: 'a', text: '已经写好' },
])
assert.equal(corrected.error, false)
assert.equal(corrected.tools.length, 1)
assert.equal(api.agtTaskSummary(corrected), '已完成画布改动')

/* 软失败（服务端 softFailOf：被退回、没改动、助手能自纠，10-19）：
   换了一件工具做成了也收起（10-19 现场：update_cards 把 items 包成字符串被退回，apply_ops 改成），
   任务标题不写「任务出错」；一直没下文才留一行，也不算出错。硬失败照旧（上面 toolFailed 那条） */
const softFail = (name: string) => ({ k: 't', tool: name, text: name + '未执行', soft: true })
const softThenOther = activityOf([
  user(), softFail('卡片修改'), tool('画布改动'), tool('画布改动'), { k: 'a', text: '改好了' },
])
assert.equal(softThenOther.error, false)
assert.equal(softThenOther.tools.length, 2, '被退回那一行收起，只剩两步做成的')
assert.equal(api.agtTaskSummary(softThenOther).includes('出错'), false)
const softWhileLive = activityOf([user(), softFail('读文件'), tool('读画布', true)], true)
assert.equal(softWhileLive.error, false)
assert.equal(softWhileLive.body.some((r) => (r.m as { soft?: boolean }).soft), false, '还在跑：被顺延的那步先不露')
const softAlone = activityOf([user(), softFail('卡片修改'), { k: 'a', text: '这一步没做成' }])
assert.equal(softAlone.error, false, '没下文的软失败：留一行灰字，不算任务出错')
assert.equal(softAlone.tools.length, 1)

/* 判据是 err 这个布尔，不是文本里有没有「出错」两个字：
   正文里正当地出现「出错」的返回值是有的（比如她读到一条报错日志），
   靠字面判会把那种也染红。反过来措辞一改，靠字面判就静悄悄失灵，
   而失灵的方向是「把失败当成功」—— 正是这一整段要防的那一头。 */
const wordOnly = activityOf([
  user(), { k: 't', tool: '画布读取', text: '已完成画布读取 · 3 条日志里写着出错' },
  { k: 'a', text: '看完了' },
])
assert.equal(wordOnly.error, false)
assert.equal(wordOnly.foldable, true)

/*
 * 问答卡（ask_human / request_feedback）：等人回话的那一轮**不准折叠**，
 * 摘要也得跟「待确认」分开 —— 一个等你说句话，一个等你点钱，混成一句人会去找按钮。
 */
const asking = activityOf([
  user(), tool('画布改动'), { k: 'qa', question: '9:16 还是 16:9？', blocking: true },
])
assert.equal(asking.asking, true)
assert.equal(asking.pending, true)
assert.equal(asking.foldable, false)
assert.equal(api.agtTaskSummary(asking), '等你回话 · 1 步')

// 答过了就翻篇：卡上标了 done 的不再拦折叠。
const answered = activityOf([
  user(), tool('画布改动'),
  { k: 'qa', question: '9:16 还是 16:9？', blocking: true, done: '9:16 竖屏' },
  { k: 'a', text: '好的' },
])
assert.equal(answered.asking, false)
assert.equal(answered.foldable, true)

/*
 * 回放出来的问答卡分两种，判据是 `open`（agtReplay 按「后面还有没有用户消息」算的）：
 *
 *   翻篇的（open 假）不算「在等」—— 否则历史里每出现过一次提问，那条任务就永远展开，
 *   翻旧会话时满屏都是摊开的执行明细。
 */
const replayed = activityOf([
  user(), tool('画布改动'),
  { k: 'qa', question: '9:16 还是 16:9？', blocking: true, replay: true },
  { k: 'a', text: '好的' },
])
assert.equal(replayed.asking, false)
assert.equal(replayed.foldable, true)
assert.equal(api.agtTaskFolded(replayed, true), true)

/*
 *   还悬着的（open 真）必须当「在等」。这一条防的是刷新之后问题从屏幕上消失：
 *   会话就停在等他回话上，卡却被折进「已完成任务 · N 步」里 ——
 *   还原出了卡等于没还原。2026-08-23 第一版就是这样，截图才看出来。
 */
const replayOpen = activityOf([
  user(), tool('画布改动'),
  { k: 'qa', question: '9:16 还是 16:9？', blocking: true, replay: true, open: true },
])
assert.equal(replayOpen.asking, true)
assert.equal(replayOpen.foldable, false)
assert.equal(api.agtTaskFolded(replayOpen, true), false)
assert.equal(api.agtTaskSummary(replayOpen), '等你回话 · 1 步')

/*
 * 上面那个 `open` 是 agtReplay 算出来的，这儿把真函数抽出来验一遍它怎么算。
 *
 * 这一段值得单独有闸，因为它的第一版是**假通过**的：把服务端结果 parse 在前端，
 * 拿库里原文写单测全绿，真页面上一条都还原不出来 ——
 * 回放接口早把工具行截成了纯函数名，前端手上根本没有原文。
 */
const cut = (marker: string) => {
  const a = src.indexOf(marker)
  assert.ok(a >= 0, '找不到 ' + marker)
  const b = src.indexOf('\n}\n', a)
  assert.ok(b > a, marker + ' 没找到收尾')
  return src.slice(a, b + 3)
}
// agtReplay 逐条交给 agtReplayOne（后来拆出来的），一起抽；计数那张表测例里用不到，给空表
const replayBox = vm.createContext({ AGT_TOOL_CN: {}, AGT_TOOL_N: {} })
vm.runInContext(
  cut('function agtReplayName(s) {') + '\n' + cut('function agtReplayOne(m, base, open) {') + '\n' + cut('const agtReplay = (list) => {')
    + '\n;globalThis.replay = agtReplay',
  replayBox,
)
const agtReplay = replayBox.replay as (l: Record<string, unknown>[]) => Record<string, unknown>[]

const ask = (question: string) => ({
  role: 'tool', text: 'ask_human',
  ask: { tool: 'ask_human', question, fallback: null, blocking: true },
})
const cards = agtReplay([
  { role: 'user', text: '开始', id: 1 },
  { ...ask('竖屏还是横屏？'), id: 2 },
  { role: 'user', text: '9:16 竖屏', id: 3 },
  { role: 'tool', text: 'apply_ops', id: 4 },
  { ...ask('要几秒？'), id: 5 },
]).filter((m) => m.k === 'qa')
assert.equal(cards.length, 2)
assert.equal(cards[0]!.question, '竖屏还是横屏？')
assert.equal(cards[0]!.open, false) // 后面他回过话了 → 翻篇
assert.equal(cards[1]!.question, '要几秒？')
assert.equal(cards[1]!.open, true) // 会话就停在这儿 → 还悬着
assert.equal(cards[0]!.options, null) // 回放的卡不带按钮
assert.equal(cards[0]!.replay, true)

/*
 * 回放那一侧的失败标记。**这儿的洞比现场那个更糟**：回放接口把工具行截成纯函数名，
 * 于是刷新一次页面，「已完成画布改动 · 出错：ops 是空的」就洗成干干净净的
 * 「已完成画布改动」—— 现场至少还看得见那半句，翻回来反而什么都没有。
 * 服务端现在把原因拼回文本里（server.ts 的 failInText），这儿认那个标记。
 */
const back = agtReplay([
  { role: 'user', text: '把这两个节点连起来', id: 1 },
  { role: 'tool', text: 'apply_ops（出错：ops 是空的）', id: 2 },
  { role: 'tool', text: 'read_nodes', id: 3 },
  { role: 'tool', text: 'run_node（等你确认，没跑）', id: 4 },
]).filter((m) => m.k === 't')
assert.equal(back[0]!.err, true)
assert.equal(back[0]!.tool, 'apply_ops') // 尾巴不能混进工具名，否则 AGT_TOOL_CN 查不着
assert.equal(back[1]!.err, false)
assert.equal(back[2]!.err, false) // 「还没跑」不是失败：一分钱没花，不该染红

// 完整历史任务默认折叠；现场完成后默认仍展开，但允许用户手动收起再展开。
assert.equal(api.agtTaskFolded(mixed, true), true)
assert.equal(api.agtTaskFolded(mixed, false), false)
assert.equal(api.agtTaskFolded(mixed, false, true), true)
assert.equal(api.agtTaskFolded(mixed, true, false), false)

/*
 * 点卡上一颗选项 = 把那句话当回话发出去。抽真函数跑，agtFire / toast 换成桩，
 * 这样这道闸一分钱不花也不开浏览器，却能守住三件容易写反的事：
 * 发出去的是**那一颗**的原文、卡当场标 done（不会再点一次）、
 * 以及它正在跑的时候点一下**什么都不发**且**不标 done**
 *（顺序写反的话卡会当场变灰、看着像答过了，实际一个字没发出去）。
 */
const fired: string[] = []
const toasted: string[] = []
const askBox = vm.createContext({
  agtLogDraw() {}, agtFire: (t: string) => { fired.push(t) }, toast: (t: string) => { toasted.push(t) },
  agtMsgs: [] as Record<string, unknown>[], agtRun: false, window: {} as Record<string, unknown>,
})
/* 它 2026-08-2x 从 window.agtAsk 改名成了 window.agtPick —— 原名跟二次确认弹窗那个
   function agtAsk(title, body) 撞了，后赋的这行把二次确认整个盖掉，
   「从素材库移出」点了什么都不发生。这道闸当时没跟着改名，于是从那天起就红着。 */
vm.runInContext(cut('window.agtAnswer = (i, k) => {') + '\n;globalThis.pick = window.agtAnswer', askBox)
const agtAsk = askBox.pick as (i: number, k: number) => void
const card = () => ({ k: 'qa', question: '画幅？', options: ['16:9 横屏', '9:16 竖屏'], blocking: true })

askBox.agtMsgs = [card()]
agtAsk(0, 1)
assert.deepEqual(fired, ['9:16 竖屏']) // 发的是点中那一颗的原文，不是下标
assert.equal(askBox.agtMsgs[0]!.done, '9:16 竖屏')
agtAsk(0, 0) // 已经答过了，再点不发第二遍
assert.deepEqual(fired, ['9:16 竖屏'])

// 它正在跑的时候：不发、也不标 done，只提示一句
fired.length = 0
askBox.agtMsgs = [card()]
askBox.agtRun = true
agtAsk(0, 0)
assert.deepEqual(fired, [])
assert.equal(askBox.agtMsgs[0]!.done, undefined)
assert.equal(toasted.length, 1)
askBox.agtRun = false

// 越界的下标不该发空话
agtAsk(0, 9)
assert.deepEqual(fired, [])

/*
 * 服务端摘问答载荷。它决定回放里那张卡**能不能出现**，跟上面是同一条链路，
 * 所以放在一道闸里：这儿断了，上面 open 算得再对也没有卡可算。
 */
/* 这条 import 会连锁到 `db/index.ts`，而那个模块**顶层就打开真库跑迁移**
   （CLAUDE.md 专门警告过 check-tools 那条链路）。一道纯静态的闸不该有这个副作用，
   所以先把数据目录支到临时的去 —— 顺带也验了迁移在空库上跑得通。 */
process.env.DATA_DIR = `/tmp/check-fold-${process.pid}`
const { askInText, failInText, failedOf } = await import('../src/domain/agent.ts')
const hard = askInText('ask_human → {"问了":"要竖屏还是横屏？","接下来":"这一轮到此为止"}')
assert.deepEqual(hard, {
  tool: 'ask_human', question: '要竖屏还是横屏？', fallback: null, blocking: true, options: null, why: null,
})
const soft = askInText('request_feedback → {"请他看了":"第一张出来了","你说的打算":"照这版跑完剩下 11 镜"}')
assert.deepEqual(soft, {
  tool: 'request_feedback', question: '第一张出来了', fallback: '照这版跑完剩下 11 镜', blocking: false, options: null, why: null,
})
// 问句里带引号：packResult 出来是转义过的，得还原回来
assert.equal(askInText('ask_human → {"问了":"用\\"冷蓝\\"还是暖调？"}')!.question, '用"冷蓝"还是暖调？')
assert.equal(askInText('apply_ops → {"做了":"4 条"}'), null) // 别的工具不认
assert.equal(askInText('ask_human → {"问了":"这个新增'), null) // 截断的宁可不画
assert.equal(askInText('ask_human'), null) // 没有 → 分隔符

/*
 * 失败判据的两头，跟上面 agtReplay / agtTaskActivity 是同一条链路上的三段，
 * 所以放在一道闸里：现场认 failedOf 给的布尔，回放认 failInText 拼进文本的那半句。
 */
assert.equal(failedOf({ 出错了: 'ops 是空的' }), true)
assert.equal(failedOf({ 还没跑: '等你确认' }), false) // 手动模式不是失败，那档归 pending
assert.equal(failedOf({ 做了: '4 条' }), false)
assert.equal(failedOf(null), false)
assert.equal(failedOf('出错了'), false) // 字符串返回值里出现这仨字不算
assert.equal(failInText('apply_ops → {"出错了":"ops 是空的","怎么办":"重给一份"}'), 'ops 是空的')
assert.equal(failInText('apply_ops → {"做了":"4 条"}'), null)
// 500 字那道截断切在后面，原因那一句照样摘得出来（跟 artifactIdsInText 同理）
const cutOff = ('apply_ops → ' + JSON.stringify({ 出错了: '第 3 个 op 缺 nodeId', 详情: 'x'.repeat(900) }))
  .slice(0, 500)
assert.equal(failInText(cutOff), '第 3 个 op 缺 nodeId')

console.log('✓ Agent 任务折叠：单步、同工具聚合、混合步骤、运行/异常保护、'
  + '工具级失败不准折叠、问答卡三态、点选项回话、回放 open 与失败标记、'
  + '服务端摘取与历史默认态都通过')
