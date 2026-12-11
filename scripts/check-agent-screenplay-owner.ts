/**
 * 剧本卡归谁改（2026-10-12）：剧本卡的作品只归剧本创作改，自由创作只读、要改就交回去；剧本会话新建作品前先问；
 * 从卡上进来的新会话绑到原作品。临时数据目录，不碰真库、不联网、不花钱。
 *
 *   node --env-file-if-exists=.env scripts/check-agent-screenplay-owner.ts
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/popx-screenplay-owner-`)
const { users, films, agentSessions, agentMessages, nodes, agentFiles } = await import('../src/db/index.ts')
const { screenplaySessions, patchState } = await import('../src/domain/screenplay.ts')
const SA = await import('../src/domain/screenplay-agent.ts')
const { AGENT_TOOLS } = await import('../src/domain/agent.ts')

const user = users.upsert({ sub: 'owner-check', username: 'owner-check', name: '归属', picture: '' }, '')
const film = films.create({ title: 'owner', ownerSub: user.sub })
const events: unknown[] = []
const ctxOf = (session: ReturnType<typeof agentSessions.create>) => ({ user, session, emit: (e: unknown) => events.push(e), gate: () => ({ ok: true }), signal: new AbortController().signal }) as never
const taskInput = (sid: string) => String((SA.screenplayStateInput(sid)[0]!.content as { text: string }[])[0]!.text)

// 一部已经写好的作品：剧本会话 + 剧本卡 + 作品文件。目录名故意跟卡名对不上（作品改过名那种）
const writer = agentSessions.create(user.sub, film.id, '', '', '')
screenplaySessions.create(writer.id, film.id, 'adapt')
agentMessages.add(writer.id, 'user', '写一部样片', [], 0, film.id)
const card = SA.ensureScreenplayNode(writer.id, null)!
nodes.update(card.id, { name: '样片', data: { ...nodes.get(card.id)!.data, script_content: { work_key: 'jiuming' } } })
screenplaySessions.patch(writer.id, { workKey: 'jiuming', state: { checkpoint: 'episodes', workMode: 'adaptation', title: '样片', awaiting: 'outline', lastAnswers: '旧回答', plan: { total_episodes: 3, episode_duration_seconds: 60, episodes: [] } } as never })
agentFiles.write(film.id, 'script/jiuming/data/scripts/EP001.md', '# 第1集\n鲁铁：无七，去送死。')
agentFiles.write(film.id, 'script/jiuming/data/props.md', '# 道具\n- 铁链')

// 自由创作：直接改剧本文件；它没有 handoff 这件工具
const omni = agentSessions.create(user.sub, film.id, '', '', '')
const tool = (name: string) => AGENT_TOOLS.find((t) => t.name === name)
await tool('write_file')!.run({ file_path: 'script/jiuming/data/scripts/EP001.md', content: '# 第1集\n鲁铁：滚去送死。', append: null }, ctxOf(omni))
assert.equal(agentFiles.read(film.id, 'script/jiuming/data/scripts/EP001.md')!.content.includes('滚去送死'), true, '自由创作能直接改剧本作品文件')
assert.equal(tool('handoff'), undefined, '自由创作没有交回剧本创作的 handoff')

const init = SA.SCREENPLAY_TOOLS.find((t) => t.name === 'init_work')!
const handoff = SA.SCREENPLAY_TOOLS.find((t) => t.name === 'handoff')!
const args = (work_key: string, mode = 'original') => ({ brief: '评一下、改一下', mode, work_key, total_episodes: null, episode_duration_seconds: null, total_duration_seconds: null, source_file: null })
/** 新开一条剧本对话、发第一句（发第一句时建一张空剧本卡，同 agent.ts） */
const fresh = (mode: 'create' | 'adapt', text: string) => {
  const s = agentSessions.create(user.sub, film.id, '', '', '')
  screenplaySessions.create(s.id, film.id, mode)
  agentMessages.add(s.id, 'user', text, [], 0, film.id)
  const blank = SA.ensureScreenplayNode(s.id, null)!
  return { s, blank }
}

// 编辑器「找不到关联对话」时悄悄建的那条空对话（10-18 现场「已归另一个会话」里的那个「另一个」）
const ghost = agentSessions.create(user.sub, film.id, '', '', '')
screenplaySessions.create(ghost.id, film.id, 'create')
SA.bindScreenplayWork(ghost.id, card.id)

// ① 故事改编入口里 @ 了那张卡、模型起的名字跟目录对不上、也没带原稿 → 就地绑上，不打回、不要原稿、不交接
const { s: at, blank } = fresh('adapt', '我想根据这个剧本往后写剧情\n\n［他在这句话里 @ 到的节点］样片 ' + card.id)
const r1 = await init.run(args('yangpian', 'adaptation'), ctxOf(at)) as { ok?: boolean; status?: string; origin?: string; work_key?: string; error?: string }
assert.ok(r1.ok && r1.status === 'bound' && r1.origin === 'shared' && r1.work_key === 'jiuming', '@ 了已有剧本卡：就地绑上那部（' + JSON.stringify(r1) + '）')
const atNow = screenplaySessions.get(at.id)!
assert.equal(atNow.workKey, 'jiuming')
assert.equal(atNow.nodeId, card.id, '这条对话挂到老剧本卡上')
assert.equal(atNow.state.awaiting, undefined, '原对话自己的对话进度不抄')
assert.equal(atNow.state.lastAnswers, undefined)
assert.equal(atNow.state.plan?.total_episodes, 3, '作品状态抄过来了')
assert.ok(atNow.state.roundFiles?.includes('data/scripts/EP001.md'), '绑上那一轮也记下盘上已有的集：改它算「改已有」进草稿区，不当新建直写正本')
assert.equal(nodes.get(card.id)!.data.sessionId, at.id, '卡的关联对话换成这条')
assert.equal(nodes.get(blank.id), null, '这条对话自己那张空剧本卡删掉')
assert.equal(agentSessions.get(ghost.id), null, '编辑器悄悄建的空对话删掉')
assert.ok(agentSessions.get(writer.id), '有历史的老对话留着')
assert.equal(screenplaySessions.get(writer.id)!.workKey, 'jiuming', '老对话照样绑着这部，照样能改')
assert.equal(taskInput(at.id).split('\n').slice(1, 3).join(' / '), 'status: bound / origin: shared')
assert.equal(events.some((e) => (e as { handoff?: unknown }).handoff), false, '没有交接卡')
// 写到一半的作品（episodes）：绑上那一轮改已有文件 → 进草稿区等用户采纳，正本不动
const write = SA.SCREENPLAY_TOOLS.find((t) => t.name === 'write_artifact')!
const w = await write.run({ path: 'props.md', content: '# 道具\n- 铁链\n- 铁锹', append: null, more: null, title: null, plan: null }, ctxOf(at)) as { ok?: boolean; error?: string }
assert.ok(!w.error, '写得进去（' + JSON.stringify(w) + '）')
assert.ok(agentFiles.read(film.id, 'script/jiuming_draft/data/props.md')?.content.includes('铁锹'), '改已有文件落草稿区')
assert.equal(agentFiles.read(film.id, 'script/jiuming/data/props.md')!.content, '# 道具\n- 铁链', '正本不动')
const again = await init.run(args('yangpian'), ctxOf(at)) as { ok?: boolean; work_key?: string }
assert.ok(again.ok && again.work_key === 'jiuming', '绑上之后再调只回当前这部')

// ② 复制出来、还没有会话的卡（卡上只记着目录名）→ 同样就地绑，不再说「归别的会话」
const copyCard = nodes.create(film.id, { type: 'screenplay', canvasId: card.canvasId, name: '样片（副本）', x: 600, y: 0, data: { type: 'screenplay', script_content: { work_key: 'jiuming_copy' }, copiedFrom: { nodeId: card.id } } } as never)
agentFiles.write(film.id, 'script/jiuming_copy/data/scripts/EP001.md', '# 第1集')
const { s: atCopy } = fresh('create', '评一下\n\n［他当前选中的节点］样片（副本） ' + copyCard.id)
const r2 = await init.run(args('yangpian'), ctxOf(atCopy)) as { ok?: boolean; work_key?: string }
assert.ok(r2.ok && r2.work_key === 'jiuming_copy', '复制卡没人占着：直接绑上（' + JSON.stringify(r2) + '）')
assert.equal(screenplaySessions.get(atCopy.id)!.state.title, '样片', '复制卡的作品状态从原卡那部抄')

// ③ 没带卡、名字正好撞上原作品的目录 → 打回问「接着改 / 另写」；接着改 = 带同一个名字再调，就地绑上
const { s: byName, blank: blank3 } = fresh('create', '改一下样片第一集')
const hit = await init.run(args('jiuming'), ctxOf(byName)) as { error?: string }
assert.ok(hit.error?.includes('《样片》') && hit.error.includes('keep editing') && !hit.error.includes('another session') && !hit.error.includes('handoff'), '撞名：打回、问继续 / 另写，不提「别的会话」也不叫交接')
assert.equal(screenplaySessions.get(byName.id)!.workKey, null, '打回时什么都不建')
const col = screenplaySessions.get(byName.id)!.state.collision!
assert.equal(col.workKey, 'jiuming')
const keep = await init.run(args('jiuming'), ctxOf(byName)) as { ok?: boolean; work_key?: string; status?: string }
assert.ok(keep.ok && keep.status === 'bound' && keep.work_key === 'jiuming', '选接着改：同一个名字再调就地绑上')
assert.equal(screenplaySessions.get(byName.id)!.state.collision, null)
assert.equal(nodes.get(blank3.id), null)

// ④ 撞名后选另写 → 带系统给的新名字回来就建档，不撞原作品
const { s: other } = fresh('create', '写一部新的样片')
await init.run(args('jiuming'), ctxOf(other))
const suggest = screenplaySessions.get(other.id)!.state.collision!.suggest
const made = await init.run(args(suggest), ctxOf(other)) as { ok?: boolean; work_key?: string; status?: string }
assert.ok(made.ok && made.work_key && made.work_key !== 'jiuming' && made.status === undefined, '选另写一部：带系统给的名字建新档')

// ⑤ 没带卡、名字也不撞 → 直接建档，不先列出画布上的作品问（10-12 那道闸删了）
const { s: plain } = fresh('create', '写个新故事')
const ok = await init.run(args('xinxi'), ctxOf(plain)) as { ok?: boolean; work_key?: string }
assert.ok(ok.ok && ok.work_key === 'xinxi', '画布上有别的剧本也不先问，直接建档')

// 从卡上进来：新会话绑到原作品，任务输入标 origin: shared，对话进度不抄（10-12 定的，不变）
const viaCard = agentSessions.create(user.sub, film.id, '', '', '')
screenplaySessions.create(viaCard.id, film.id, 'adapt')
const bound = SA.bindScreenplayWork(viaCard.id, card.id)!
assert.equal(bound.workKey, 'jiuming')
assert.equal(bound.state.awaiting, undefined, '那条会话自己的对话进度不抄')
assert.equal(taskInput(viaCard.id).split('\n').slice(1, 3).join(' / '), 'status: bound / origin: shared')
assert.equal(nodes.get(card.id)!.data.sessionId, viaCard.id, '卡上的关联对话换成这条')

// ⑦ 两条对话改同一部：老对话后来写过 → 新对话下一轮开工时作品状态换成老对话的、任务输入多一行 changed_elsewhere；再下一轮没人动就没有
SA.advanceOnUserReply(at.id, '先看看')
assert.ok(!taskInput(at.id).includes('changed_elsewhere'), '没人动过：没有这行')
patchState(writer.id, (s) => { s.plan = { total_episodes: 5, episode_duration_seconds: 60, episodes: [] }; s.touchedAt = Date.now() + 1000 })
SA.advanceOnUserReply(at.id, '接着写')
assert.ok(taskInput(at.id).includes('changed_elsewhere'), '老对话后写过：这一轮叫它先重读')
assert.equal(screenplaySessions.get(at.id)!.state.plan?.total_episodes, 5, '作品状态换成最后写的那条的')
assert.equal(screenplaySessions.get(at.id)!.state.origin, 'shared', '自己的 origin 不被抄走')
SA.advanceOnUserReply(at.id, '再改一处')
assert.ok(!taskInput(at.id).includes('changed_elsewhere'), '之后没人再动：这行消失')

// 交接卡还在，管的是非剧本的活：目标一律新开自由创作
events.length = 0
await handoff.run({ agent_name: 'popxtv_agent_copilot', agent_session: writer.id, mode: '', prompt: '用户要出几张角色图' }, ctxOf(at))
assert.deepEqual((events.at(-1) as { handoff: unknown }).handoff, { mode: 'omni', prompt: '用户要出几张角色图', reason: '' }, '交接目标是新开的自由创作，agent_session 给什么都不认')

console.log('✓ 已有剧本：新剧本对话 @ / 选中老剧本卡就地绑上（改编入口、复制卡同样），空卡和编辑器建的空对话收掉；撞名问接着改 / 另写，接着改也就地绑；两条对话改同一部会提示重读；自由创作照旧直接改文件')
