/**
 * MiniMax H3 官方仓库的 9 条 Skill，作为内置文字型 Skill 上架（2026-10-15 用户：「帮我再增加一个 minimax 官方的」，指着
 * https://github.com/MiniMax-AI/MiniMax-H3/tree/main/skills；问过之后选了「九条都加」）。
 *
 * 文件原样放在 assets/skills/minimax-h3/（提交 d21241f，许可和改了什么见那里的 LICENSE / NOTICE）。
 * 它们本来就是 SKILL.md + references/ 的形状，跟我们文字型 Skill（skill-text.ts）一一对得上：
 * 正文 = SKILL.cn.md（官方中文版；h3-prompt-writing 只有英文就用 SKILL.md），references/ 进 files，Agent 用 skill_file 按需打开。
 *
 * 正文前面加一段「PopxTV 适配说明」，**标明不是官方原文**（License 第 III 条：改过的要标出来），
 * 说清在 PopxTV 里怎么执行：画布工具、模型从实时清单挑、参考标签怎么对、哪些 MiniMax 专有能力这里没有。官方正文一字不改跟在后面。
 * 界面名字统一「MiniMax H3 · 」开头（License 第 IV.2 条：商业产品界面上要显著标示 "MiniMax H3"）。
 *
 * 每次启动对一遍：内容变了（换了适配说明、换了官方版本）就推进一版，旧版照常进 skill_versions。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { skills } from '../db/index.ts'
import type { SkillCategory, SkillFile } from './types.ts'

const DIR = process.env.POPX_MINIMAX_SKILLS_DIR || resolve(import.meta.dirname, '..', '..', 'assets', 'skills', 'minimax-h3')
const REPO = 'https://github.com/MiniMax-AI/MiniMax-H3/tree/main/skills'

interface Spec {
  /** 官方仓库里的目录名 */
  dir: string
  /** 我们这边的分类芯片（官方的 tag 不是我们那八个） */
  category: SkillCategory
  output: 'image' | 'video' | 'audio' | 'text'
  /** 没有 meta.yaml 的那条（h3-prompt-writing）自己写名字和介绍 */
  name?: string
  blurb?: string
  scenario?: string
}

const SPECS: Spec[] = [
  { dir: 'h3-prompt-writing', category: '通用技能', output: 'text', name: 'H3 提示词写法',
    blurb: '按官方结构写 MiniMax H3 视频提示词（文生、首帧、首尾帧、尾帧、全参考五种模式）。',
    scenario: '用 MiniMax H3 出视频、要把多模态需求改写成 H3 的提示词结构时用：写画面与声音的整合描述、环境声、配乐，对齐首尾帧，给参考图 / 视频 / 音频定标签。官方指南是英文的。' },
  { dir: 'minimalist-product-ad-generator', category: '商业广告', output: 'video' },
  { dir: '3d-animation-short-generator', category: '动漫游戏', output: 'video' },
  { dir: 'papercraft-stop-motion-explainer', category: '自媒体创作', output: 'video' },
  { dir: 'brand-promo-video-generator', category: '商业广告', output: 'video' },
  { dir: 'music-video-subtitle-generator', category: '音乐MV', output: 'video' },
  { dir: 'co-op-game-intro-generator', category: '动漫游戏', output: 'video' },
  { dir: 'paper-collage-explainer-generator', category: '自媒体创作', output: 'video' },
  { dir: 'handdrawn-live-video-generator', category: '专业影视', output: 'video' },
]

/** meta.yaml 里我们要的那几个单行键（值可能带引号）。不引 YAML 库：就这几行 */
function meta(dir: string): Record<string, string> {
  let t = ''
  try { t = readFileSync(join(DIR, dir, 'meta.yaml'), 'utf8') } catch { return {} }
  const out: Record<string, string> = {}
  for (const k of ['display-name-zh', 'summary-cn', 'desc-cn', 'version']) {
    const m = t.match(new RegExp('^' + k + ':\\s*(.*)$', 'm'))
    if (m) out[k] = m[1]!.trim().replace(/^"(.*)"$/, '$1')
  }
  return out
}

function filesOf(dir: string): SkillFile[] {
  const root = join(DIR, dir, 'references')
  let names: string[] = []
  try { names = readdirSync(root) } catch { return [] }
  return names.filter((n) => statSync(join(root, n)).isFile()).sort()
    .map((n) => ({ path: relative(join(DIR, dir), join(root, n)), content: readFileSync(join(root, n), 'utf8') }))
}

/** 适配说明。版本号变了（这一段改了）会让所有 9 条推进一版 */
const ADAPTER_REV = 1
function adapter(dir: string, version: string, english: boolean): string {
  return [
    '> **PopxTV 适配说明（这一段是 PopxTV 加的，不是官方原文）**',
    `> 本 Skill 来自 MiniMax H3 官方仓库（${REPO}/${dir}${version ? '，版本 ' + version : ''}），按 MiniMax H3 Community License 使用；分隔线下面是官方原文，未改动${english ? '（官方只有英文版）' : ''}。在 PopxTV 里照它做时：`,
    '> - 文中要你出图、出视频、出声音、拼接、配乐的地方，用 PopxTV 的画布工具完成：image_cards / video_cards / audio_cards 建卡、连线，run_node / run_nodes 生成，edit_video / assemble_film 拼接，look_at 验收。先 list_models 看实时模型清单。',
    '> - 文中说用「H3」时，选清单里的 MiniMax-H3 系列：要带参考图 / 视频 / 音频的用 MiniMax-H3-Official-768P 或 -2K（H3-Max 那两条不收多模态参考）；清单里没有或不合适时，按文中的回退顺序挑清单里有的模型（比如 Seedance）。时长、清晰度、画幅以清单为准。',
    '> - 文中的「选项卡」= 用 ask_human 给用户出选项；文中的「画布」就是当前这张画布。',
    '> - 参考标签 `<Picture N>` / `<Video N>` / `<Audio N>`（或「图 N」）指连进这张视频卡的第 N 张参考图 / 第 N 段参考视频 / 第 N 段参考音频，按连线顺序数；写提示词时照 PopxTV 平时的引用写法，送出前系统会换成模型认得的写法。',
    '> - 文中提到的 MiniMax Hub 专有工具、MiniMax API 调用、本地脚本，PopxTV 里没有，不要假装调用，换成上面这些能力；做不到的步骤如实告诉用户。',
    '> - 花钱、失败重跑、验收照 PopxTV 平时的规矩来。',
    '',
    '---',
    '',
  ].join('\n')
}

/** 是不是这 9 条之一（看 id，slug 可能因为被占退到 popxtv- 前缀） */
export const isMinimaxSkill = (s: { id: string; builtin?: number }): boolean => s.builtin === 1 && s.id.startsWith('builtin-minimax-')
/** 下拉里的先后：照上面 SPECS 的顺序（提示词写法打头，跟官方 README 一样） */
export const minimaxOrder = (s: { id: string }): number => {
  const i = SPECS.findIndex((x) => 'builtin-minimax-' + x.dir === s.id)
  return i < 0 ? SPECS.length : i
}

/** 启动时调。返回这次新上架了几条 */
export function seedMinimaxSkills(): number {
  /*
   * 开源仓库不带这个目录（MiniMax H3 Community License，不是本仓库的 Apache-2.0），
   * 由 scripts/fetch-minimax-skills.ts 按需下载。没下就一句话带过，不刷九行警告。
   */
  if (!existsSync(DIR)) {
    console.log('[skill] MiniMax H3 那 9 条 Skill 没下载，跳过。要用就运行 node scripts/fetch-minimax-skills.ts 后重启')
    return 0
  }
  let added = 0
  for (const sp of SPECS) {
    let body = ''
    let english = false
    try { body = readFileSync(join(DIR, sp.dir, 'SKILL.cn.md'), 'utf8') } catch {
      try { body = readFileSync(join(DIR, sp.dir, 'SKILL.md'), 'utf8'); english = true } catch {
        console.warn(`[skill] MiniMax H3 那条 ${sp.dir} 读不到正文，跳过`)
        continue
      }
    }
    const m = meta(sp.dir)
    const name = 'MiniMax H3 · ' + (sp.name ?? m['display-name-zh'] ?? sp.dir)
    const fields = {
      name,
      blurb: sp.blurb ?? m['summary-cn'] ?? '',
      scenario: sp.scenario ?? m['desc-cn'] ?? '',
      needs: '照 Skill 里的确认清单提供：创意或素材、画幅、时长，以及想用的模型。',
      yields: sp.output === 'text' ? '可以直接送进 MiniMax H3 的结构化提示词。' : '按官方流程做出来的成片，以及中间的设定、分镜和提示词，都留在画布上。',
      category: sp.category,
      output: sp.output,
      prompt: adapter(sp.dir, m.version ?? '', english) + body,
      params: { files: filesOf(sp.dir), source: { repo: REPO, dir: sp.dir, version: m.version ?? null, adapter: ADAPTER_REV } } as Record<string, unknown>,
      // 封面是 PopxTV 自己做的图，开源仓库里没有；没有就不填，界面退回默认样式，不挂一张 404
      cover: existsSync(resolve(DIR, '..', '..', 'covers', 'skills', `minimax-${sp.dir}-v1.webp`)) ? `/assets/covers/skills/minimax-${sp.dir}-v1.webp` : '',
    }
    const id = 'builtin-minimax-' + sp.dir
    const cur = skills.get(id)
    if (!cur) {
      // slug 被用户占了就退到 popxtv- 前缀那一个，不覆盖别人的（同 seedFilmDirector）
      const want = 'minimax-' + sp.dir
      const slug = skills.bySlug(want) ? skills.claimSlug('popxtv-minimax-' + sp.dir) : want
      skills.create({ id, slug, ownerSub: null, kind: 'text', graph: [], guidance: null, visibility: 'public', builtin: 1, ...fields })
      added++
      continue
    }
    const same = cur.prompt === fields.prompt && cur.name === fields.name && cur.blurb === fields.blurb && cur.cover === fields.cover &&
      cur.category === fields.category && JSON.stringify(cur.params) === JSON.stringify(fields.params)
    if (!same) skills.update(id, fields, `MiniMax H3 官方 Skill ${sp.dir} 同步（官方 ${m.version ?? '?'}，适配说明 r${ADAPTER_REV}）`)
  }
  if (added) console.log(`[skill] 上架 MiniMax H3 官方 Skill ${added} 条`)
  return added
}
