/*
 * 剧本单集正文 scripts/EP{K}.md 落盘时的格式校验（2026-10-10）。
 *
 * 为什么有这份：write_artifact / patch_artifact 一直宣称「落盘即校验、violations 里有 error 必须先修」，
 * 系统提示词也说下游分镜和配图「按字符解析」场头、目标时长、关联资产 —— 可正文那一支 violations 永远是空数组，
 * 格式对不对全凭模型自觉。
 *
 * 判哪几条：只判规则里点名为「硬性要求 / 会被代码判」的那几条，
 * 两份链路 Skill 正文模板（adapt-copilot.md §5.6、craft-copilot.md §9）里写明的字面形状照抄。
 * **每条怎么触发是我们写的**（引号是正则还是解析、同名分不分全半角，都是自己定的）。
 * 定 error 的门槛是：拿合格的成稿正文跑一遍，一条 error 都不许报。
 * 过不了那组样本的规则降成 warn 或不判：
 * 地点不在清单里、人物不在清单里只提醒（合格的成稿里两样都常见）。
 *
 * 纯函数、不碰库：校验脚本直接 import 它跑样本。
 */

export interface Violation { severity: 'error' | 'warn'; code: string; message: string }

export interface EpisodeCheck {
  episode: number
  mode: 'original' | 'adaptation'
  /** 场景清单里的登记名和别名；清单还没有（或读不到）就是 null，不判 */
  locations?: string[] | null
  /** 人物清单里的登记名和别名（改编是三档合起来）；null 不判 */
  characters?: string[] | null
}

/** 场头：### {K}-{场序号}｜{场景名称} {时段} / {内或外}（全角竖线；时段和内外之间是半角空格、斜杠、半角空格） */
const SCENE_RE = /^### (\d+)-(\d+)｜(\S(?:.*\S)?) (\S+) \/ (\S+)$/
/** 对白块的角色名行：**{角色名}：** 。转场 **【…】** 和字幕 ***…*** 不是 */
const SPEAKER_RE = /^\*\*([^*【][^*]*?)：\*\*$/
const CUE_RE = /^\*（.*）\*$/

/** 清单文件里登记的名字：每条一个「## 名字」，有别名行就把别名也算上 */
export function listNames(md: string): string[] {
  const out: string[] = []
  for (const line of md.split('\n')) {
    const h = /^## (.+?)\s*$/.exec(line)
    if (h) { out.push(h[1]!.trim()); continue }
    const a = /^- \*\*别名\*\*：(.+)$/.exec(line.trim())
    if (a) out.push(...a[1]!.split(/[、,，/；;]/).map((x) => x.trim()).filter((x) => x && x !== '无'))
  }
  return out
}

const bare = (s: string) => s.replace(/[（(][^）)]*[）)]/g, '').trim()

export function checkEpisode(text: string, c: EpisodeCheck): Violation[] {
  const v: Violation[] = []
  const err = (code: string, message: string) => v.push({ severity: 'error', code, message })
  const warn = (code: string, message: string) => v.push({ severity: 'warn', code, message })
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''))
  const K = c.episode

  const first = lines.find((l) => l.trim())
  if (!first || !new RegExp('^# 第' + K + '集：\\S').test(first)) {
    err('title_line', `The first line must be the episode title in the form "# 第${K}集：{title}" (one #, a space, no spaces inside 第${K}集, full-width colon).`)
  }

  // ---- 顶部元信息：两种模式的模板不一样
  if (c.mode === 'adaptation') {
    for (const f of ['目标时长', '关联资产']) {
      if (!lines.some((l) => l.startsWith(`- **${f}**：`))) err('meta_field', `Missing the header line "- **${f}**：…". Downstream storyboarding reads it character for character; keep the field name exactly as in the template.`)
    }
  } else {
    if (!lines.some((l) => l.startsWith('> 时长：'))) err('meta_line', 'Missing the one-line quote block under the title: "> 时长：{seconds} 秒｜节拍：…｜核心氛围：…".')
    for (const [i, l] of lines.entries()) {
      if (l === '---' || /^## (剧情梗概|正文)\s*$/.test(l)) err('extra_header', `Line ${i + 1} "${l}": an original-mode episode has only the quote block under its title, then the first scene. No divider, synopsis or "正文" heading.`)
    }
  }

  // ---- 场头
  const scenes: { line: number; k: number; n: number; place: string }[] = []
  for (const [i, l] of lines.entries()) {
    if (/^【第[^】]*场】/.test(l) || /^\*\*\s*\d+-\d+\s*[｜|]/.test(l)) {
      err('scene_header', `Line ${i + 1} "${l.slice(0, 40)}": scene headings are Markdown level-3 headings, "### ${K}-{n}｜{place} {time} / {内或外}"; no bold wrapper and no 【第X场】.`)
      continue
    }
    if (!l.startsWith('###') || l.startsWith('####')) continue
    const m = SCENE_RE.exec(l)
    if (!m) {
      err('scene_header', `Line ${i + 1} "${l.slice(0, 60)}" is not a valid scene heading. Shape: "### ${K}-{n}｜{place} {time} / {内或外}" with a full-width ｜, one half-width space before the time, and " / " (spaces both sides) before 内 or 外.`)
      continue
    }
    scenes.push({ line: i + 1, k: Number(m[1]), n: Number(m[2]), place: m[3]! })
  }
  if (!scenes.length) err('scene_missing', `No scene heading found. Every scene starts with "### ${K}-{n}｜{place} {time} / {内或外}".`)
  for (const s of scenes) {
    if (s.k !== K) err('scene_episode', `Line ${s.line}: scene number ${s.k}-${s.n} belongs to another episode; this file is episode ${K}.`)
  }
  const nums = scenes.map((s) => s.n)
  const start = nums[0] === 0 ? 0 : 1
  if (nums.length && nums.some((n, i) => n !== start + i)) {
    err('scene_numbering', `Scene numbers run ${nums.map((n) => K + '-' + n).join(', ')}. Number them in order with no gaps or repeats: ${K}-0 only for the hook scene and only first, the rest from ${K}-1.`)
  }
  /* 「不用 / 或括号拼不同地点」：/ 一出现就是拼了两处，判 error；括号多半是给同一处加注（「选人界面（中单局）」），只提醒 */
  for (const s of scenes) {
    if (/[/／]/.test(s.place)) err('location_format', `Line ${s.line}: place "${s.place}" joins places with /. Use one registered location name, or name·sub-place joined with the middle dot ·.`)
    else if (/[()（）]/.test(s.place)) warn('location_format', `Line ${s.line}: place "${s.place}" carries brackets. The place is a registered name or name·sub-place; put notes in the action line instead.`)
  }
  /* 地点不在清单里只提醒：合格的正文里也常有清单外的地点 */
  if (c.locations?.length) {
    const reg = new Set(c.locations)
    for (const s of scenes) {
      const head = s.place.split('·')[0]!.trim()
      if (!reg.has(head)) warn('location_unregistered', `Line ${s.line}: "${head}" is not in locations.md. Use the registered name exactly (sub-place after ·), or add the location to the list.`)
    }
  }

  // ---- 对白：角色名行之后（可隔一行表演提示）是台词，一律中文双引号 “” 包住
  for (let i = 0; i < lines.length; i++) {
    const sp = SPEAKER_RE.exec(lines[i]!)
    if (!sp) continue
    let j = i + 1
    if (j < lines.length && CUE_RE.test(lines[j]!)) j++
    const body: string[] = []
    while (j < lines.length && lines[j]!.trim() && !SPEAKER_RE.test(lines[j]!)) body.push(lines[j++]!)
    const said = body.join('\n').trim()
    if (!said) err('dialogue_missing', `Line ${i + 1} "${lines[i]}": a speaker line must be followed by the spoken line in “”.`)
    else if (!/^\*?“/.test(said) || !said.includes('”')) err('dialogue_quotes', `Line ${i + 2}: spoken lines open with “ and close with ” (Chinese double quotes, U+201C/U+201D). Straight quotes, 「」 or missing quotes are format errors: ${said.slice(0, 40)}`)
    if (c.characters?.length) {
      const who = bare(sp[1]!.replace(/（(画外音|心中默念)）$/, ''))
      if (who && who !== '旁白' && !c.characters.includes(who)) warn('character_unregistered', `Line ${i + 1}: speaker "${who}" is not in the character lists; use the registered name or add the character.`)
    }
  }

  // ---- 不许出现的东西
  for (const [i, l] of lines.entries()) {
    if (l.startsWith('```')) { err('code_fence', `Line ${i + 1}: the episode text is never wrapped in a code block.`); break }
  }
  for (const [i, l] of lines.entries()) {
    const label = SPEAKER_RE.exec(l)?.[1] ?? (CUE_RE.test(l) ? l : '')
    if (label && /(^|[^A-Za-z])(OS|O\.S\.|VO|V\.O\.|V\.S\.)([^A-Za-z]|$)/.test(label)) err('english_abbrev', `Line ${i + 1}: no OS / VO / V.S. abbreviations; write （画外音） or the plain Chinese cue instead.`)
  }
  if (c.mode === 'original') {
    for (const [i, l] of lines.entries()) {
      if (/^\*\*旁白：\*\*$/.test(l) || /^\*\*[^*]*（画外音）：\*\*$/.test(l)) err('narration', `Line ${i + 1}: original-mode episodes use no narration and no （画外音）; a character's unspoken thought is written as （心中默念）.`)
    }
  }
  if (c.characters?.length) {
    for (const [i, l] of lines.entries()) {
      const m = /^出场人物：(.+)$/.exec(l)
      if (!m) continue
      const miss = m[1]!.split(/[、,，]/).map(bare).filter((x) => x && !c.characters!.includes(x))
      if (miss.length) warn('character_unregistered', `Line ${i + 1}: ${miss.join('、')} not in the character lists; use registered names or add them.`)
    }
  }
  return v
}
