/**
 * 每一位助手，真的跑得动「智能合成」那条路吗？
 *
 * ## 为什么非要真跑一次
 *
 * 合成走的是 **strict `json_schema`** 结构化输出（`pipeline/compose.ts` 的 `COMPOSE_SCHEMA`），
 * 而 function calling 跑得通**不等于** `json_schema` 跑得通 —— `config.ts` 里记着一条现成的：
 * DeepSeek 那位同一组 46 件工具一发全调对（7/7），换到 `text.format.json_schema` 上
 * **一个 token 都吐不出来**。两条路在中转那边是两套实现。
 *
 * 所以「模型下拉里摆哪几位」不能照 `config.llm.agents` 全摆上 ——
 * 那等于让用户点一颗**注定失败、而且失败之后钱可能已经烧掉了**的按钮。
 * 摆谁得是量出来的。
 *
 * ## 花多少钱
 *
 * 一位助手一发，输入就一镜、没有上下文行，输出是一镜的七段式。
 * 按现在的倍率，一位大概几分钱 —— 但**它是真扣点的**，别当成 typecheck 那种随手跑的闸。
 *
 * ## 怎么念结果
 *
 *   ✓  = 这一位能进下拉
 *   ✗  = 不能。**别只看「失败了」，看清是哪一种失败**：
 *        「一个字都没吐」（DeepSeek 那种病）和「吐了但不合 schema」要分开，
 *        前者是这条路根本不通，后者可能只是这一发不走运。
 *
 * 用法：`node scripts/probe-compose-agents.ts`
 */

import { config } from '../src/config.ts'
import { agentList } from '../src/db/index.ts'
import { composePrompts, type ComposeShotIn } from '../src/pipeline/compose.ts'

/** 一镜够了。故意给满料（角色/场景/道具/台词全有），不然测不出它会不会写分段 */
const SHOT: ComposeShotIn = {
  shotNumber: 1,
  durationSeconds: 8,
  plotDescription: '雨夜的便利店门口，林默站在屋檐下抽烟，看见对街走来一个撑黑伞的人',
  shotSize: '中景',
  cameraAngle: '平视',
  cameraMovement: '缓慢推镜',
  characterAction: '林默把烟按灭在垃圾桶盖上，抬头',
  emotion: '警觉',
  sceneTags: '雨夜 / 便利店 / 霓虹',
  lightingAndAtmosphere: '便利店冷白灯从背后打出来，街面被雨反光',
  audioEffects: '雨声、便利店门铃、远处车流',
  dialogue: '',
  characters: [{ name: '林默', description: '三十出头的男人，短发，深色风衣，左眉有道旧疤' }],
  location: { name: '街角便利店', description: '老城区街角的 24 小时便利店，门口两级台阶' },
  props: [{ name: '黑伞', description: '一把没有任何花纹的长柄黑伞' }],
}

/* 现值在库里（agent_personas），后台改完不重启也生效 —— 探针要探的是**现在跑的那几位** */
const agents = agentList()
if (!config.llmReady || !agents.length) {
  console.error('没配中转（LLM_*），这个探针跑不了')
  process.exit(1)
}

console.log(`要真跑 ${agents.length} 发（每位一发，一镜）。**这是真花钱的**\n`)

type Row = { name: string; model: string; ok: boolean; why: string; ms: number; points: number }
const rows: Row[] = []

for (const a of agents) {
  const t0 = Date.now()
  try {
    const r = await composePrompts({
      shots: [SHOT], context: [], visualStyle: '写实电影感，冷调',
      model: a.model,
    })
    const ms = Date.now() - t0
    const c = r.shots[0]
    // 「回来了」还不够，得看**七段式的关键几段在不在**：分段是这一档花钱买的东西，
    // 没有分段的成品跟免费的拼接档没区别，那等于钱白花
    const segs = c?.segments.length ?? 0
    const ok = !!c && c.imagePrompt.trim() !== '' && c.videoPrompt.trim() !== '' && segs > 0
    rows.push({
      name: a.name, model: a.model, ok, ms, points: r.points,
      why: ok
        ? `分 ${segs} 段，静帧 ${c!.imagePrompt.length} 字 / 运动 ${c!.videoPrompt.length} 字`
        : `回来了但不合用（分 ${segs} 段，静帧 ${c?.imagePrompt.length ?? 0} 字）`,
    })
  } catch (err) {
    rows.push({
      name: a.name, model: a.model, ok: false, ms: Date.now() - t0, points: 0,
      why: err instanceof Error ? err.message.split('\n')[0]! : String(err),
    })
  }
  const last = rows[rows.length - 1]!
  console.log(`${last.ok ? '✓' : '✗'} ${last.name}（${last.model}）${(last.ms / 1000).toFixed(1)}s ${last.points} 点`)
  console.log(`   ${last.why}\n`)
}

const good = rows.filter((r) => r.ok)
console.log('──')
console.log(`能进下拉的：${good.map((r) => r.name).join('、') || '（一位都没有）'}`)
console.log(`这次一共烧了 ${rows.reduce((s, r) => s + r.points, 0)} 点`)
if (good.length < rows.length) {
  console.log('\n跑不通的那几位**不要摆进下拉** —— 摆了等于让用户点一颗注定失败的按钮，')
  console.log('而失败之前 token 可能已经烧掉了。')
}
