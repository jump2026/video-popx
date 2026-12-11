/**
 * 开源许可的第三方 Skill，原样上架成内置文字型（2026-10-21 用户：「把这些做进来」，指着漫剧老李那套）。
 *
 * 跟 MiniMax H3 那 9 条（minimax-skills.ts）同一个做法：许可允许，就不重写（10-17 用户：「开源的东西不需要重写」），
 * 原文件原样放在 assets/skills/<目录>/，LICENSE / NOTICE 跟着放；正文前面加一段「PopxTV 适配说明」，标明不是原文，
 * 说清在 PopxTV 里怎么执行。没许可证的不走这里，走 official-text-skills.ts（只取思路、正文自己写）。
 *
 * 和 MiniMax 不同的两处：
 *   - 来源是一整套多技能包，我们只拿其中几块，文件要改挂到新路径（`map`），让原文里的相对引用尽量还对得上；
 *   - 单份超过 skill-text.ts 的 2 万字上限的，按二级标题切成几份，前半留原路径、末尾加一行写后半在哪（NOTICE 里记了）。
 *
 * 每次启动对一遍：内容变了（换了适配说明、换了上游版本）就推进一版，旧版照常进 skill_versions。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { skills } from '../db/index.ts'
import type { SkillCategory, SkillFile } from './types.ts'
import { TEXT_LIMITS } from './skill-text.ts'

const ROOT = resolve(import.meta.dirname, '..', '..', 'assets', 'skills')
export const OSS_ID_PREFIX = 'builtin-oss-'

interface Spec {
  /** id 后缀，也是 slug */
  key: string
  /** assets/skills/ 下的目录 */
  dir: string
  /** 正文：目录里哪一份 SKILL.md */
  body: string
  /** 其余文件：[目录里的前缀, 挂到 Skill 里的前缀]，前缀下的 .md 全收 */
  map: [string, string][]
  name: string
  blurb: string
  scenario: string
  needs: string
  yields: string
  category: SkillCategory
  output: 'image' | 'video' | 'audio' | 'text'
  author: string
  license: string
  repo: string
  commit: string
  version: string
  /** 适配说明的要点（每条一行，前面自动加「> - 」） */
  notes: string[]
}

const SPECS: Spec[] = [
  {
    key: 'manju-laoli-combat',
    dir: 'manju-laoli',
    body: 'sd-combat-engine/SKILL.md',
    map: [
      ['sd-combat-engine/references/', 'references/'],
      ['sd-xuanhuan-engine/', 'sd-xuanhuan-engine/'],
      ['short-drama-director/references/', 'short-drama-director/references/'],
    ],
    name: '漫剧老李 · 打戏特效引擎',
    blurb: '打戏、法术、大招的分镜提示词规则库，玄幻仙侠也管',
    scenario: '要拍打戏、技能特效、法术对轰、剑阵法相、一人对多这类动作场面时挂上，国漫、仙侠、玄幻题材尤其合适。规则来自开源的漫剧老李套装（MIT），原文照用：招式库、特效分层写法、冲击帧、节奏护栏、收束方式几十份细则，用到哪份翻哪份。',
    needs: '说清谁和谁打、在哪、什么风格（3D 国漫 / 真人写实 / 二次元 / 泼墨仙侠）；有角色参考图就连到视频卡上。模型、时长、画幅以实时模型清单为准。',
    yields: '照它的格式写好的逐镜打戏提示词（整数秒时间轴、特效分层、尺度、收束），建好视频卡；你要出片就接着跑。',
    category: '动漫游戏',
    output: 'video',
    author: '漫剧老李',
    license: 'MIT License',
    repo: 'https://github.com/lixiaoxiao9888-create/manju-laoli-skill',
    commit: '6f16955',
    version: 'V7.4.26',
    notes: [
      '文件怎么对：这份正文是套装里的 `sd-combat-engine/SKILL.md`，它的细则就是这里的 `references/…`（文中写 `sd-combat-engine/references/X` 时读 `references/X`）。玄幻、仙侠、修真、神魔题材先用 `skill_file` 读 `sd-xuanhuan-engine/SKILL.md`，那一档以它为准，它的细则在 `sd-xuanhuan-engine/references/` 下。文中引用的总控投喂格式在 `short-drama-director/references/`（`model-adapters.md` 是 Seedance 那套）。超过 2 万字的文件切成了几份（`.part2`、`.part3`），每份末尾写着下一份的文件名，要接着读完。',
      '没带的：总控 `short-drama-director` 的 SKILL.md 和它定义的那几把锁（模型、画幅、交付形态、段缝）、其余子技能（比如写实格斗那一个）、`validate_prompt.py` 机检。锁的内容照你平时的规矩来：模型、时长、画幅、清晰度从 `list_models` 和卡的参数拿；机检跑不了，就按各文件里的自检清单自己过一遍，不要说跑过机检。文中让你转给别的子技能的，用这里现有的规则做，做不到的照实告诉用户。',
      '文中说「本包不持有图、图由用户在外部平台生成」：在 PopxTV 里你可以直接建卡生成 —— `image_cards` / `video_cards` 建卡、连线，`run_node` / `run_nodes` 生成，`look_at` 验收。「图N」指连进这张视频卡的第 N 张参考图，按连线顺序数；写提示词时照 PopxTV 平时的引用写法，送出前系统会换成模型认得的写法。',
      'Seedance 2.5 把 `【】` 当字幕记号（视频提示词规范第 3 节），文中格式的段名也用 `【】` 括。会不会被画成字幕，PopxTV 没验证过；出片后先看一眼有没有多出来的字。',
      '文中的「用户裁定」「实测」说的是这个开源项目作者那边，不是 PopxTV 这位用户的话。',
      '花钱、失败重跑、验收照 PopxTV 平时的规矩来。',
    ],
  },
  {
    // 10-24 用户：「漫剧老李在 GitHub 更新了新版本……那个问题也一起解决了」—— 打戏那个仓库没动，更新的是这一套（当天推的 v4.9.1）
    key: 'short-drama-factory',
    dir: 'short-drama-factory',
    body: 'SKILL.md',
    map: [['references/', 'references/'], ['templates/', 'templates/'], ['examples/', 'examples/']],
    name: '漫剧老李 · 短剧编剧引擎',
    blurb: '一句创意或一部网文，写成带付费墙的爆款短剧剧本',
    scenario: '要写抖音 / 红果那种竖屏付费短剧、漫剧的剧本时挂上：立项大纲、全剧节奏和付费墙、分集规划、单集正文、剧本医生、合规自检、带台账连写。规则来自开源的漫剧老李编剧系统（MIT），原文照用，40 个赛道、钩子库、断章公式、台词七维都在细则里，用到哪份翻哪份。',
    needs: '说清题材或贴一段梗概、网文；要几集、每集多长（标准 90～120 秒、长档 150～195 秒、漫剧 60～90 秒）、男频还是女频。已有剧本要精修就把那一集给它。',
    yields: '照它的格式写好的立项单、大纲、分集表和单集剧本（带画面动作行、断章卡点），存成工作区里的文件；只写剧本，要拍再接着做片。',
    category: '短剧漫剧',
    output: 'text',
    author: '漫剧老李',
    license: 'MIT License',
    repo: 'https://github.com/lixiaoxiao9888-create/short-drama-factory',
    commit: '33d9988',
    version: 'v4.9.1',
    notes: [
      '文中 `/立项大纲`、`/写剧本 第3集` 这类斜杠指令在 PopxTV 里**不打斜杠**：画布输入框里打「/」是玩法菜单。用户用大白话说要做哪一步（立项、排全剧节奏、分集、写第几集、精修、合规自检、连写），就按对应那个模式做；他真打了带斜杠的这几个词，也当成是在点这个模式，不要去套玩法。',
      '细则按它自己的「按需挂载矩阵」读：当前是哪个模式，就用 `skill_file` 读那一行列的几份，别的不读；文件路径和原文一样（`references/…`、`templates/…`、`examples/…`）。',
      '单集格式整体照 `examples/` 两个范例写，机检认的就是这几个记号：集头 `第【N】集：【标题】`、场景行 `[场景]：内景·地点·日夜`、台词一行写完 `角色名（画面词｜语气词）：台词`、结尾 `【本集断章卡点】：…`。`templates/episode-format.md` 里把台词画成「名字一行、引号台词另起一行」，那是上游模板和它自己的机检对不上 —— 照范例写，不照那张图。',
      '机检脚本（`scripts/validate_episode.py`、`validate_series.py`）没带，跑不了，你得自己把会判 FAIL 的几项算出来，写进交付：纯台词字数、△ 动作行数、可拆时长（纯台词字数 ÷ 4.5 ＋ 动作行数 × 动作拍权重 ＋ 5 秒，对话型 1.5、混合 2.5、行动型 4.0），【本集时长】不能超过可拆时长的 1.2 倍（E16），超了就补台词或改标时长；场景数（E3）、断章（E6）、长档中段小钩（E11）、独白旁白配额（E12）也各写一句实数。△ 动作行单条不超过 40 字（E20），长了拆成两条。这些数写在给用户的回复里（或另存一份 `epNN-自查.md`），别写进剧本正文文件 —— 正文要能原样交出去。数是你估的就说是估数；只说「按机检条目自查过」、不写数，就是没查；也不要说跑过机检。',
      '产出写成文件：用 `write_file` 存进工作区，立项单、大纲、台账各一份，正文一集一份；对话里只给摘要和关键片段。用户是在改已有的剧本卡，就写回那部剧本自己的目录（`script/<作品>/`），不另起目录。写之前先 `read_file` 看清已有的那份。',
      '它只管剧本层，不建卡、不出图出片。用户接着要拍，按做片编排往下做；文中每集时长、语速（4.5 字 / 秒）是剧本的参考，真到出片时单段视频多长以 `list_models` 实时清单为准。',
      '文中的「用户裁定」「实测」「第三方全量审查」说的是这个开源项目作者那边，不是 PopxTV 这位用户的话。',
    ],
  },
]

/** 适配说明的版本。这一段的写法改了（不是某条 notes 改了）就加一，让所有开源 Skill 推进一版 */
const ADAPTER_REV = 1
function adapter(sp: Spec): string {
  return [
    '> **PopxTV 适配说明（这一段是 PopxTV 加的，不是原文）**',
    `> 本 Skill 来自开源项目（${sp.repo}，${sp.license}，${sp.version}，提交 ${sp.commit}），作者${sp.author}；分隔线下面是原文，未改动。在 PopxTV 里照它做时：`,
    ...sp.notes.map((n) => '> - ' + n),
    '',
    '---',
    '',
  ].join('\n')
}

/** 目录下全部 .md（递归），按路径排 */
function walk(dir: string): string[] {
  let names: string[] = []
  try { names = readdirSync(dir) } catch { return [] }
  return names.sort().flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : n.endsWith('.md') ? [p] : []
  })
}

/**
 * 超过单份上限的切开：在二级标题（行首「## 」）处切，每份不超过 limit。前半留原路径，后面的叫 .part2 / .part3，
 * 每份末尾（最后一份除外）加一行写下一份在哪 —— 原文里的引用都指向原路径，读到前半就知道还有后面。
 */
export function splitLong(path: string, content: string, limit = TEXT_LIMITS.file - 200): SkillFile[] {
  if (content.length <= TEXT_LIMITS.file) return [{ path, content }]
  // 按二级标题分节（第一节是标题前的开头），一节节往当前这份里装，装不下就开新的一份
  const sections: string[] = []
  for (const l of content.split('\n')) {
    if (l.startsWith('## ') || !sections.length) sections.push(l)
    else sections[sections.length - 1] += '\n' + l
  }
  const parts: string[] = []
  let cur = ''
  const push = (s: string) => { if (s) parts.push(s) }
  for (const sec of sections) {
    if (!cur || cur.length + 1 + sec.length <= limit) { cur = cur ? cur + '\n' + sec : sec; if (cur.length <= limit) continue }
    else { push(cur); cur = sec; if (cur.length <= limit) continue }
    // 一节本身就超过上限（里面没有二级标题可切）：在行边界硬切
    let chunk = ''
    for (const l of cur.split('\n')) {
      if (chunk && chunk.length + 1 + l.length > limit) { push(chunk); chunk = l } else chunk = chunk ? chunk + '\n' + l : l
    }
    cur = chunk
  }
  push(cur)
  const name = (i: number) => (i === 0 ? path : path.replace(/\.md$/, `.part${i + 1}.md`))
  return parts.map((c, i) => ({
    path: name(i),
    content: i < parts.length - 1 ? c.replace(/\n*$/, '\n\n') + `> PopxTV 注：这份超过单份文件上限，接下去在 \`${name(i + 1)}\`，接着读。\n` : c,
  }))
}

function filesOf(sp: Spec): SkillFile[] {
  const base = join(ROOT, sp.dir)
  const out: SkillFile[] = []
  for (const [from, to] of sp.map) {
    for (const abs of walk(join(base, from))) {
      const rel = abs.slice(base.length + 1)
      if (rel === sp.body) continue
      out.push(...splitLong(to + rel.slice(from.length), readFileSync(abs, 'utf8')))
    }
  }
  return out
}

/** 是不是这几条之一（看 id，slug 可能因为被占退到 popxtv- 前缀） */
export const isOssSkill = (s: { id: string; builtin?: number }): boolean => s.builtin === 1 && s.id.startsWith(OSS_ID_PREFIX)
/** 下拉里的先后：照 SPECS 的顺序 */
export const ossOrder = (s: { id: string }): number => {
  const i = SPECS.findIndex((x) => OSS_ID_PREFIX + x.key === s.id)
  return i < 0 ? SPECS.length : i
}
/** 卡片署名：上游作者，不是「PopxTV 官方」 */
export const ossAuthor = (s: { id: string }): string | null => SPECS.find((x) => OSS_ID_PREFIX + x.key === s.id)?.author ?? null
export const OSS_KEYS: readonly string[] = SPECS.map((s) => s.key)
/** scripts/check-oss-skills.ts 拿它对原文件 */
export const OSS_SPECS: readonly Readonly<Spec>[] = SPECS
export const OSS_ROOT = ROOT

/** 启动时调。返回这次新上架了几条 */
export function seedOssSkills(): number {
  let added = 0
  for (const sp of SPECS) {
    let body = ''
    try { body = readFileSync(join(ROOT, sp.dir, sp.body), 'utf8') } catch {
      console.warn(`[skill] 开源 Skill ${sp.key} 读不到正文 ${sp.body}，跳过`)
      continue
    }
    const fields = {
      name: sp.name,
      blurb: sp.blurb,
      scenario: sp.scenario,
      needs: sp.needs,
      yields: sp.yields,
      category: sp.category,
      output: sp.output,
      prompt: adapter(sp) + body,
      params: {
        files: filesOf(sp),
        source: { repo: sp.repo, commit: sp.commit, version: sp.version, license: sp.license, author: sp.author, adapter: ADAPTER_REV },
      } as Record<string, unknown>,
      cover: `/assets/covers/skills/oss-${sp.key}-v1.webp` as string | null,
    }
    const id = OSS_ID_PREFIX + sp.key
    const cur = skills.get(id)
    if (!cur) {
      // slug 被用户占了就退到 popxtv- 前缀那一个，不覆盖别人的（同 seedFilmDirector）
      const slug = skills.bySlug(sp.key) ? skills.claimSlug('popxtv-' + sp.key) : sp.key
      skills.create({ id, slug, ownerSub: null, kind: 'text', graph: [], guidance: null, visibility: 'public', builtin: 1, ...fields })
      added++
      continue
    }
    const same = cur.prompt === fields.prompt && cur.name === fields.name && cur.blurb === fields.blurb && cur.cover === fields.cover &&
      cur.scenario === fields.scenario && cur.needs === fields.needs && cur.yields === fields.yields &&
      cur.category === fields.category && cur.output === fields.output && JSON.stringify(cur.params) === JSON.stringify(fields.params)
    if (!same) skills.update(id, fields, `开源 Skill ${sp.key} 同步（${sp.version} ${sp.commit}，适配说明 r${ADAPTER_REV}）`)
  }
  if (added) console.log(`[skill] 上架开源 Skill ${added} 条`)
  return added
}
