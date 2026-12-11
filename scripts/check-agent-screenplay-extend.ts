/**
 * 往后加集（2026-10-18 用户拍板：原创剧本能在剧本对话里往后加集）：
 * - 原创、写过至少一集 → extend_episodes 把作品退回大纲检查点，记下「原 N 集 → 加到 N+K 集」；
 * - 大纲写成 N+K 集放行，已写那几集的计划行一字不动；大纲确认之前写不了新集；
 * - 确认后 N+1 集是样片（first_episode），写完全部新集再完稿，加集记录清掉；
 * - 加集途中「不加了」：大纲改回 N 集 → 检查点退回加集之前；
 * - 不在加集流程里改集数（多了少了都算）→ 打回；改编作品不能加，回包叫它原样回那句固定话；
 * - 有没审的草稿时不让加；一集都没写时不用这件工具。
 * 临时数据目录，不碰真库、不联网、不花钱。
 *
 *   node --env-file-if-exists=.env scripts/check-agent-screenplay-extend.ts
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-screenplay-extend-`)
const { users, films, agentSessions, agentFiles } = await import('../src/db/index.ts')
const { screenplaySessions, patchState, removeFile } = await import('../src/domain/screenplay.ts')
const SA = await import('../src/domain/screenplay-agent.ts')

const user = users.upsert({ sub: 'extend-check', username: 'extend-check', name: '加集', picture: '' }, '')
const film = films.create({ title: 'extend', ownerSub: user.sub })
const ctxOf = (session: ReturnType<typeof agentSessions.create>) => ({ user, session, emit: () => {}, gate: () => ({ ok: true }), signal: new AbortController().signal }) as never
const tool = (name: string) => SA.SCREENPLAY_TOOLS.find((t) => t.name === name)!
const extend = tool('extend_episodes'), write = tool('write_artifact'), finish = tool('finish_script_task')
const taskInput = (sid: string) => String((SA.screenplayStateInput(sid)[0]!.content as { text: string }[])[0]!.text)
const row = (n: number, t: string) => ({ episode: n, title: t, must_keep: t + '要保留的事', ending: t + '的结尾' })
const skeleton = (total: number, rows: ReturnType<typeof row>[]) => ({
  path: 'skeleton.md', content: `# 快递仙差\n\n目标体量：${total} 集`, append: null, more: null, title: '快递仙差',
  plan: { total_episodes: total, episode_duration_seconds: 120, episodes: rows },
})
const episode = (n: number) => ({ path: `scripts/EP${String(n).padStart(3, '0')}.md`, content: `# 第${n}集\n\n### ${n}-1｜铺子 夜 / 内\n△ 阿七送快递。\n阿七：到了。`, append: null, more: null, title: null, plan: null })

/** 一部写完的原创：1 集、已完稿 */
function finished(mode: 'original' | 'adaptation' = 'original') {
  const s = agentSessions.create(user.sub, film.id, '', '', '')
  screenplaySessions.create(s.id, film.id, mode === 'adaptation' ? 'adapt' : 'create')
  SA.ensureScreenplayNode(s.id, null)
  const key = 'xian' + s.id.slice(0, 6)
  screenplaySessions.patch(s.id, { workKey: key, state: { checkpoint: 'completed', workMode: mode, title: '快递仙差', plan: { total_episodes: 1, episode_duration_seconds: 120, episodes: [row(1, '第一单')] } } as never })
  agentFiles.write(film.id, `script/${key}/skeleton.md`, '# 快递仙差\n\n目标体量：1 集')
  agentFiles.write(film.id, `script/${key}/data/scripts/EP001.md`, '# 第1集\n阿七：到了。')
  return { s, key }
}

// ① 完稿的原创，加两集
const { s, key } = finished()
const r1 = await extend.run({ add: 2 }, ctxOf(s)) as { ok?: boolean; total_after?: number; error?: string }
assert.ok(r1.ok && r1.total_after === 3, '原创完稿后能加集（' + JSON.stringify(r1) + '）')
let st = screenplaySessions.get(s.id)!.state
assert.equal(st.checkpoint, 'outline', '退回大纲检查点')
assert.deepEqual(st.extend, { from: 1, to: 3, prev: 'completed' })
assert.ok(taskInput(s.id).includes('extending: 往后加集中，原来 1 集，加到 3 集'), '任务输入说清在加集')

// 大纲确认之前写不了新集
const early = await write.run(episode(2), ctxOf(s)) as { error?: string }
assert.ok(early.error?.includes('not approved the outline'), '大纲没确认不许写新集')

// 大纲写成 3 集：放行、直写正本；模型把第 1 集的计划行改了也不算数
const sk = await write.run(skeleton(3, [row(1, '被改过的第一单'), row(2, '第二单'), row(3, '第三单')]), ctxOf(s)) as { ok?: boolean; draft?: boolean; violations?: unknown[] }
assert.ok(sk.ok && !sk.draft, '加集的大纲放行、直写正本（' + JSON.stringify(sk) + '）')
st = screenplaySessions.get(s.id)!.state
assert.equal(st.plan?.total_episodes, 3)
assert.equal(st.plan?.episodes[0]!.title, '第一单', '已写那一集的计划行一字不动')
assert.equal(st.plan?.episodes[2]!.title, '第三单')
assert.ok(agentFiles.read(film.id, `script/${key}/skeleton.md`)!.content.includes('3 集'))

// 照大纲检查点收口 → 用户确认 → 第 2 集是样片
await finish.run({ msg: '大纲扩成三集' }, ctxOf(s))
SA.advanceOnUserReply(s.id, '确认')
assert.equal(screenplaySessions.get(s.id)!.state.checkpoint, 'first_episode', '确认后进样片那一关')
assert.ok(taskInput(s.id).includes('- next_episode: 2'))
const e2 = await write.run(episode(2), ctxOf(s)) as { draft?: boolean; path?: string }
assert.ok(!e2.draft && agentFiles.read(film.id, `script/${key}/data/scripts/EP002.md`), '新集直写正本')
await finish.run({ msg: '第 2 集' }, ctxOf(s))
SA.advanceOnUserReply(s.id, '继续')
assert.equal(screenplaySessions.get(s.id)!.state.checkpoint, 'episodes')
await write.run(episode(3), ctxOf(s))
await finish.run({ msg: '第 3 集' }, ctxOf(s))
SA.advanceOnUserReply(s.id, '好')
st = screenplaySessions.get(s.id)!.state
assert.equal(st.checkpoint, 'completed', '加的集写完 → 完稿')
assert.equal(st.extend, null, '加集记录清掉')
assert.ok(!taskInput(s.id).includes('extending:'))

// ② 不在加集流程里改集数：多了少了都打回
const more = await write.run(skeleton(4, [row(1, '第一单'), row(2, '第二单'), row(3, '第三单'), row(4, '第四单')]), ctxOf(s)) as { ok?: boolean; violations?: { code: string; message: string }[] }
assert.ok(!more.ok && more.violations?.some((v) => v.code === 'episode_count_locked' && v.message.includes('extend_episodes')), '没调 extend_episodes 直接改大纲加集：打回、指它先调')
const fewer = await write.run(skeleton(2, [row(1, '第一单'), row(2, '第二单')]), ctxOf(s)) as { ok?: boolean; violations?: { code: string; message: string }[] }
assert.ok(!fewer.ok && fewer.violations?.some((v) => v.code === 'episode_count_locked' && v.message.includes('暂不支持修改集数')), '减集：打回、叫它回那句固定话')
assert.equal(screenplaySessions.get(s.id)!.state.plan?.total_episodes, 3, '打回时计划不动')

// ③ 加集途中「不加了」：大纲改回原集数 → 检查点退回加集之前
const { s: s2 } = finished()
await extend.run({ add: 1 }, ctxOf(s2))
await write.run(skeleton(2, [row(1, '第一单'), row(2, '第二单')]), ctxOf(s2))
const back = await write.run(skeleton(1, [row(1, '第一单')]), ctxOf(s2)) as { ok?: boolean }
st = screenplaySessions.get(s2.id)!.state
assert.ok(back.ok && st.checkpoint === 'completed' && st.extend === null && st.plan?.total_episodes === 1, '「不加了」：退回完稿、1 集、加集记录清掉（' + JSON.stringify({ cp: st.checkpoint, ext: st.extend }) + '）')

// ④ 改编不能加：回包叫它原样回固定那句；一集没写不用它；有没审的草稿不让加
const { s: ad } = finished('adaptation')
const ra = await extend.run({ add: 2 }, ctxOf(ad)) as { error?: string }
assert.ok(ra.error?.includes('暂不支持修改集数，请新建一个剧本节点重建'), '改编不能加集')
assert.equal(screenplaySessions.get(ad.id)!.state.checkpoint, 'completed', '改编作品状态不动')
const { s: fresh, key: fk } = finished()
removeFile(film.id, `script/${fk}/data/scripts/EP001.md`)
patchState(fresh.id, (x) => { x.checkpoint = 'outline' })
const rn = await extend.run({ add: 1 }, ctxOf(fresh)) as { error?: string }
assert.ok(rn.error?.includes('no episode is written yet'), '一集都没写：不用这件，大纲关直接改集数')
const { s: dr, key: dk } = finished()
agentFiles.write(film.id, `script/${dk}_draft/data/scripts/EP001.md`, '# 第1集（改过）')
const rd = await extend.run({ add: 1 }, ctxOf(dr)) as { error?: string }
assert.ok(rd.error?.includes('unreviewed drafts'), '有没审的草稿不让加')
const bad = await extend.run({ add: 0 }, ctxOf(s)) as { error?: string }
assert.ok(bad.error, '加 0 集打回')

console.log('✓ 往后加集：原创完稿后加集退回大纲关、已写的计划行不动、确认后样片再写完；不走加集改集数一律打回；不加了能退回；改编 / 有草稿不让加')
