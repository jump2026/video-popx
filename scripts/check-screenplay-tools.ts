/*
 * 剧本创作「故事改编」那几件工具：Skill 说它们会做的，工具到底做没做（2026-10-10）。
 *
 * 为什么有这份：10-10 给同事写原稿规范时倒着读代码，查出四处「提示词说有、工具没有」——
 * 钉边界每次从零算（分批交前面几批被冲掉）、取本集原文不带本集计划、正文落盘从不校验格式、`# 第1集` 认不出。
 * 之前的验收都看产出（台词留了几句、有没有钩子），这几处坏了没有报错、产出照样像样，所以一直没露出来。
 * 这份直接对工具的回包，不看模型写得好不好。
 *
 *   node scripts/check-screenplay-tools.ts                 # 纯函数那部分，不碰库、不联网、不花钱
 *   node --env-file-if-exists=.env scripts/check-screenplay-tools.ts --snap /tmp/x   # 再在快照上真调一遍工具
 *
 * --snap 那部分 import 数据层（顶层就开库跑迁移），所以只认 /tmp 下的快照（scripts/snap-db.ts 打的）。
 * 它会在快照里建一部片、两条剧本会话；`# 第1集` 那份原稿会真问一次模型认章头（几分钱，走快照的账）。
 * 有一条不对就非零退出。
 */
import { checkEpisode } from '../src/domain/screenplay-check.ts'
import { CHAPTER_RE, headLines, segmentsByHeads, deriveSpans, closestLine, shortSpans, episodeSecondsOf, solidChars } from '../src/domain/screenplay-source.ts'

let bad = 0
const ok = (cond: unknown, what: string, extra = '') => {
  if (!cond) bad++
  console.log((cond ? '  ✓ ' : '  ✗ ') + what + (extra && !cond ? '  ' + extra : ''))
}
console.log('一、正文校验抓得到的错')
const good = '# 第1集：井口\n\n- **目标时长**：120 秒\n- **关联资产**：角色 [老周]；场景 [盐场]；道具 []\n\n---\n\n## 正文\n\n### 1-1｜盐场·井口 夜 / 外\n\n出场人物：老周\n\n△ 风大。\n\n**老周：**  \n*（低声）*  \n“底下有人。”\n'
const codes = (t: string, mode: 'original' | 'adaptation' = 'adaptation', ep = 1) => checkEpisode(t, { episode: ep, mode }).filter((x) => x.severity === 'error').map((x) => x.code)
ok(codes(good).length === 0, '合格的一集 0 error', codes(good).join(','))
ok(codes(good.replace('“底下有人。”', '"底下有人。"')).includes('dialogue_quotes'), '英文直引号 → dialogue_quotes')
ok(codes(good.replace('“底下有人。”', '底下有人。')).includes('dialogue_quotes'), '漏引号 → dialogue_quotes')
ok(codes(good.replace('### 1-1｜盐场·井口 夜 / 外', '### 1-1｜盐场·井口')).includes('scene_header'), '场头缺时段和内外 → scene_header')
ok(codes(good.replace('### 1-1｜', '### 2-1｜')).includes('scene_episode'), '场号的集号不对 → scene_episode')
ok(codes(good.replace('### 1-1｜', '### 1-2｜')).includes('scene_numbering'), '场号不从 1 起 → scene_numbering')
ok(codes(good.replace('- **关联资产**', '- **资产**')).includes('meta_field'), '缺「关联资产」字段 → meta_field')
ok(codes(good.replace('# 第1集：井口', '# 第1集')).includes('title_line'), '标题行缺集名 → title_line')
ok(codes(good.replace('**老周：**', '**老周（OS）：**')).includes('english_abbrev'), '（OS）→ english_abbrev')
ok(codes(good.replace('盐场·井口', '盐场/井口')).includes('location_format'), '地点用 / 拼 → location_format')
ok(codes('# 第1集：井口\n\n> 时长：120 秒｜节拍：…｜核心氛围：…\n\n---\n\n### 1-1｜盐场 夜 / 外\n', 'original').includes('extra_header'), '原创正文加分隔线 → extra_header')

// ---------------------------------------------------------------- 二、切章、钉边界的纯函数
console.log('二、认章头、推分集区间、找最接近的一行')
const yes = ['第1集 井口的血', '第十二集：重逢', '第1集', 'Chapter 3', '第三章　夜行']
const no = ['1-1｜盐场·井口 夜 / 外', '1-1  阴  外  荒野墓地', '出场人物：老周', '第二天一早他就走了，没回头']
ok(yes.every((s) => headLines([s], (l) => CHAPTER_RE.test(l)).length === 1), '这些认作章头：' + yes.join(' / '))
ok(no.every((s) => headLines([s], (l) => CHAPTER_RE.test(l)).length === 0), '这些不认：' + no.join(' / '))
const book = ['第1章 甲', 'a', 'b', 'c', '第2章 乙', 'd', 'e', '第3章 丙', 'f']
const segs = segmentsByHeads(book, [1, 5, 8])
const spanStr = (p: Record<string, { merge: boolean; cuts: number[] }>) => deriveSpans(segs, p).map((s) => `${s.start_line}-${s.end_line}`).join(' ')
ok(spanStr({}) === '1-4 5-7 8-9', '不钉：一章一集', spanStr({}))
ok(spanStr({ 1: { merge: false, cuts: [2] } }) === '1-2 3-4 5-7 8-9', '章内一刀', spanStr({ 1: { merge: false, cuts: [2] } }))
ok(spanStr({ 1: { merge: false, cuts: [2] }, 2: { merge: true, cuts: [] } }) === '1-2 3-4 5-9', '章内一刀 + 2、3 章并成一集', spanStr({ 1: { merge: false, cuts: [2] }, 2: { merge: true, cuts: [] } }))
const near = closestLine(['风卷着盐粒打在井绳上。', '老周探身往井里看，喊了一声。', '没有回音。'], 1, 3, '老周探身往井里看喊了一声')
ok(near?.line === 2, '切句少了标点也能指到第 2 行', JSON.stringify(near))

// ---------------------------------------------------------------- 二之二、残段打回（2026-10-12）
console.log('二之二、钉边界时按字数打回过短的集，给出并进邻居的刀位')
// 人造原稿：几段字数 556 / 597 / 638 / 476 / 470，2 分钟一集门槛 600
const thin = ['第1章', 'a'.repeat(553), 'a'.repeat(597), 'a'.repeat(638), 'a'.repeat(476), 'a'.repeat(470)]
const thinSegs = segmentsByHeads(thin, [1])
ok(solidChars(thin, 1, 2) === 556, '字数去空白数，含章头', String(solidChars(thin, 1, 2)))
const r1 = shortSpans(thin, thinSegs, { 1: { merge: false, cuts: [2, 3, 4, 5] } }, 1, 600, 120)
ok(r1?.problems.length === 4, '一集对一集：556、597、476、470 四段打回（只有 638 那段够）', JSON.stringify(r1?.problems.length))
ok(JSON.stringify(r1?.suggestedCuts) === '[3,4]', '建议刀位把短段并进邻居：[3,4]', JSON.stringify(r1?.suggestedCuts))
ok(r1?.episodes === 3, '照建议重发出 3 集', String(r1?.episodes))
ok(shortSpans(thin, thinSegs, { 1: { merge: false, cuts: [3, 4] } }, 1, 600, 120) === null, '照建议重发：不再打回')
// 另一种形状：一章一集，每章都不够 2 分钟
const chapters = ['第1章', 'b'.repeat(550), '第2章', 'c'.repeat(590), '第3章', 'd'.repeat(700)]
const chSegs = segmentsByHeads(chapters, [1, 3, 5])
const r2 = shortSpans(chapters, chSegs, { 1: { merge: false, cuts: [] } }, 1, 600, 120)
ok(r2?.suggestMerge === true && r2.suggestedCuts.length === 0, '整章不够一集 → 建议 merge_with_next', JSON.stringify(r2))
ok(shortSpans(chapters, chSegs, { 1: { merge: true, cuts: [] } }, 1, 600, 120) === null, '第 1、2 章并成一集 → 通过')
ok(shortSpans(chapters, chSegs, { 3: { merge: false, cuts: [] } }, 3, 600, 120) === null, '最后一章 703 字 → 通过')
ok(episodeSecondsOf(0, '每集多长？：2分钟') === 120 && episodeSecondsOf(0, '两分钟') === 120 && episodeSecondsOf(90) === 90 && episodeSecondsOf(0, '随便') === 0,
  '单集秒数：计划优先，其次认「2分钟 / 两分钟」，认不出不查')

// ---------------------------------------------------------------- 三、快照上真调工具
const at = process.argv.indexOf('--snap')
if (at > 0) {
  const dir = process.argv[at + 1] ?? ''
  if (!dir.startsWith('/tmp/')) { console.log('--snap 要给 /tmp 下的快照目录'); process.exit(1) }
  process.env.DATA_DIR = dir
  const { agentSessions, films, users, agentFiles } = await import('../src/db/index.ts')
  const { screenplaySessions, patchState, readWork } = await import('../src/domain/screenplay.ts')
  const { SCREENPLAY_TOOLS } = await import('../src/domain/screenplay-agent.ts')
  const owner = users.list().find((u) => u.role === 'owner')!
  const film = films.create({ title: '改编工具对账', ownerSub: owner.sub })
  type R = Record<string, any>
  const open = (key: string, src: string) => {
    const a = agentSessions.create(owner.sub, film.id, '', '', '')
    screenplaySessions.create(a.id, film.id, 'adapt')
    screenplaySessions.patch(a.id, { workKey: key })
    agentFiles.write(film.id, 'uploads/' + key + '.txt', src)
    patchState(a.id, (s) => { s.workMode = 'adaptation'; s.sourcePath = 'uploads/' + key + '.txt'; s.checkpoint = 'outline' })
    const call = async (name: string, args: R): Promise<R> => {
      const t = SCREENPLAY_TOOLS.find((x) => x.name === name)!
      return await t.run(args, { user: owner, session: agentSessions.get(a.id)!, emit: () => {}, gate: () => ({ ok: true }), signal: new AbortController().signal } as never) as R
    }
    /** 通读要调模型，这份只验边界那几件：直接记成读完 */
    const fakeIngest = () => patchState(a.id, (s) => { s.ingested = s.segments!.length; s.ingest = { events: [], characters: [], locations: [], props: [], redlines: [], arcNotes: [], arcs: [], overview: '', warnings: [], tries: {}, finalized: true, finalizeGaveUp: false, finalizeTries: 0 } })
    return { id: a.id, call, fakeIngest }
  }
  const scene = (k: number) => `${k}-1｜盐场·井口 夜 / 外\n出场人物：老周、周小满\n△ 风卷着盐粒打在井绳上。老周探身往井里看。\n老周（压低声音）：底下有人。\n周小满：爹，别下去。\n△ 井底传来第${k}声闷响。\n周小满：我去喊人，你等着，千万别动。\n${k}-2｜周家·灶屋 夜 / 内\n△ 灶火噼啪。\n周小满：井口那根绳子，是新断的。\n`

  console.log('三、快照上真调工具（A：章头正则认得的原稿）')
  const A = open('tool_check_a', [1, 2, 3].map((k) => `第${k}集 第${k}夜\n\n${scene(k)}`).join('\n'))
  const a1 = await A.call('split_source', {})
  ok(a1.detector === 'chapter_heading' && a1.segments?.length === 3, 'split_source：正则认出 3 章', JSON.stringify(a1).slice(0, 200))
  A.fakeIngest()
  const sk = (rows: number) => ({ path: 'skeleton.md', content: '## 【一】概要设计\n', append: null, more: null, title: '盐井', plan: { total_episodes: rows, episode_duration_seconds: 120, episodes: Array.from({ length: rows }, (_, i) => ({ episode: i + 1, title: '第' + (i + 1) + '集', must_keep: '老周探井；第' + (i + 1) + '声闷响', ending: null })) } })
  const a2 = await A.call('write_artifact', sk(3))
  ok(a2.violations?.some((x: R) => x.code === 'cuts_missing'), '没钉边界就写大纲 → cuts_missing', JSON.stringify(a2.violations))
  const ch1 = (a1.segments as R[])[0]!
  const a3 = await A.call('cut_chapter', { entries: [{ chapter: 1, merge_with_next: null, cut_lines: [ch1.start_line + 3], cuts: null }], target_total_episodes: 5 })
  ok(a3.problems?.some((p: R) => /without reading/.test(p.problem)) && a3.episodes_derived === 3, '没读过的章交行号 → 整条退回、还是 3 集', JSON.stringify(a3.problems))
  await A.call('read_source', { chapter: 1, episode: null })
  const a4 = await A.call('cut_chapter', { entries: [{ chapter: 1, merge_with_next: null, cut_lines: [ch1.start_line + 7], cuts: null }], target_total_episodes: 5 })
  ok(a4.episodes_derived === 4 && /short/.test(a4.target_note ?? ''), '读过之后章内一刀 → 4 集，target_note 报差 1 集', JSON.stringify({ n: a4.episodes_derived, note: a4.target_note }))
  const a5 = await A.call('cut_chapter', { entries: [{ chapter: 2, merge_with_next: true, cut_lines: null, cuts: null }], target_total_episodes: null })
  ok(a5.episodes_derived === 3 && a5.target_total_episodes === 5 && (a5.pinned_chapters as number[]).join() === '1,2', '第二批只交第 2 章：第 1 章那刀还在（3 集），目标照记 5 集', JSON.stringify({ n: a5.episodes_derived, pinned: a5.pinned_chapters, t: a5.target_total_episodes }))
  const a6 = await A.call('cut_chapter', { entries: [{ chapter: 3, merge_with_next: null, cut_lines: null, cuts: ['老周探身往井里看喊了一声啊'] }], target_total_episodes: null })
  ok(a6.problems?.some((p: R) => /Closest line in the chapter is line \d+/.test(p.problem)) && a6.episodes_derived === 3, '切句搜不到 → 附最接近那一行、这条不生效', JSON.stringify(a6.problems).slice(0, 220))
  const a7 = await A.call('cut_chapter', { entries: [{ chapter: 3, merge_with_next: null, cut_lines: null, cuts: ['周小满：我去喊人'] }], target_total_episodes: null })
  ok(!a7.problems && a7.episodes_derived === 4, '本章只出现一次的切句 → 生效（第 2、3 章那一集再断开，4 集）', JSON.stringify({ n: a7.episodes_derived, p: a7.problems }))
  const dupBook = open('tool_check_dup', '第1章 甲\n老周探身往井里看。\n老周探身往井里看。\n第2章 乙\n没有回音。\n')
  await dupBook.call('split_source', {}); dupBook.fakeIngest()
  const d1 = await dupBook.call('cut_chapter', { entries: [{ chapter: 1, merge_with_next: null, cut_lines: null, cuts: ['老周探身往井里看'] }], target_total_episodes: null })
  ok(d1.problems?.some((p: R) => /appears 2 times/.test(p.problem)), '切句在本章出现两次 → 退回要多抄几个字', JSON.stringify(d1.problems).slice(0, 200))
  const n = (await A.call('cut_chapter', { entries: [], target_total_episodes: null })).episodes_derived as number
  const a9 = await A.call('write_artifact', sk(n + 1))
  ok(a9.violations?.some((x: R) => x.code === 'episode_count_mismatch'), `计划 ${n + 1} 行、钉出 ${n} 集 → episode_count_mismatch`, JSON.stringify(a9.violations))
  const a10 = await A.call('write_artifact', sk(n))
  ok(a10.ok === true, `计划 ${n} 行 → 大纲写进去`, JSON.stringify(a10).slice(0, 200))
  const a14 = await A.call('split_source', {})
  ok(!a14.error && !a14.note && (screenplaySessions.get(A.id)!.state.pins ?? {})['1'], '章没变时重跑 split_source 不清钉子', JSON.stringify({ e: a14.error, note: a14.note }))
  const a11 = await A.call('read_source', { chapter: null, episode: 1 })
  ok(a11.episode_plan?.must_keep?.includes('第1声闷响') && typeof a11.last_line === 'string' && a11.last_line.length > 0, 'read_source(episode=1) 带回本集计划和止句', JSON.stringify({ plan: a11.episode_plan, last: a11.last_line }))
  patchState(A.id, (s) => { s.checkpoint = 'first_episode' })
  const ep = '# 第1集：第1夜\n\n- **目标时长**：120 秒\n- **关联资产**：角色 [老周, 周小满]；场景 [盐场]；道具 []\n\n---\n\n## 正文\n\n### 1-1｜盐场·井口 夜 / 外\n\n出场人物：老周、周小满\n\n△ 风卷着盐粒打在井绳上。\n\n**老周：**  \n"底下有人。"\n'
  const a12 = await A.call('write_artifact', { path: 'scripts/EP001.md', content: ep, append: null, more: null, title: null, plan: null })
  ok(a12.ok === false && a12.violations?.some((x: R) => x.code === 'dialogue_quotes') && readWork(film.id, 'tool_check_a', 'scripts/EP001.md'), '正文直引号 → ok:false + dialogue_quotes，文件照样落盘', JSON.stringify(a12).slice(0, 200))
  const lineNo = ep.split('\n').findIndex((l) => l === '"底下有人。"') + 1
  const a13 = await A.call('patch_artifact', { path: 'scripts/EP001.md', patch: `@@ -${lineNo},1 +${lineNo},1 @@\n-"底下有人。"\n+“底下有人。”\n` })
  ok(a13.ok === true && !a13.violations?.some((x: R) => x.severity === 'error'), 'patch 改成中文引号 → ok', JSON.stringify(a13).slice(0, 200))

  console.log('四、快照上真调工具（B：`# 第1集` 这种正则认不出的章头 → 问模型）')
  const B = open('tool_check_b', [1, 2, 3].map((k) => `# 第${k}集《第${k}夜》\n\n${scene(k)}`).join('\n'))
  const b1 = await B.call('split_source', {})
  ok(b1.detector === 'model' && b1.segments?.length === 3, 'split_source：模型认出 3 章', JSON.stringify({ d: b1.detector, n: b1.segments?.length, p: b1.heading_pattern }))
}

console.log(bad ? `\n${bad} 条不对` : '\n全部对得上')
process.exit(bad ? 1 : 0)
