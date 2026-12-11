/**
 * PopxTV 自己写的官方文字型 Skill（2026-10-17）。
 *
 * 用户 10-17 让把各家公开 skill 里最好的几条「做成 HELL 那种」，并要求每一条的作用写清楚。
 * 先做三条。参考的公开 Skill 都**没有许可证**（公开能下载 ≠ 授权），所以只取思路、正文是自己写的，
 * 正文在 `src/domain/official-skills/<目录>/`（SKILL.md + references/），**以 src 为准**，来源原文不进仓库。
 *
 * 为什么是文字型、不是 HELL 那样的指导型：一句话只挂得上一位指导型（canvas.ts「一句话只挂一位导演」），
 * 挂这几条就会把 HELL / CULLY 换掉。可这三条本来就该跟导演叠着用 —— 2.5 写法是模型这一层的规矩，
 * 诊断是返工这一层的规矩，长镜头是一种镜头形态。文字型 10-15 起也常驻会话、最多三条，正好对得上。
 *
 * 每次启动比一遍内容（正文、文件、三栏），变了才推新版本，旧版照常进 skill_versions。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { skills } from '../db/index.ts'
import type { SkillCategory, SkillFile } from './types.ts'

const DIR = resolve(import.meta.dirname, 'official-skills')
export const OFFICIAL_ID_PREFIX = 'builtin-official-'

interface Spec {
  /** official-skills/ 下的目录名，也是 slug */
  dir: string
  /** 下面五项就是详情页那四栏 + 名字，用户 10-17 要求「每一个 skill 的作用要写清楚」，所以写死在这儿、不从正文里抽 */
  name: string
  /** 一句话介绍，≤30 字（skill-text.ts TEXT_LIMITS） */
  blurb: string
  /** 使用场景 / 如何使用 / 输出内容，各 ≤200 字 */
  scenario: string
  needs: string
  yields: string
  category: SkillCategory
  output: 'image' | 'video' | 'audio' | 'text'
  /** 参考了谁（详情页那一格署名后面跟着显示）。只是出处，正文是我们自己写的 */
  ref: string
  spec: string
}

const SPECS: Spec[] = [
  {
    dir: 'seedance-2-5-writing',
    name: 'Seedance 2.5 写法',
    blurb: '按 Seedance 2.5 官方写法写出能直接提交的提示词',
    scenario: '用 Seedance 2.5 出片时挂上，可以和任何一位导演一起用。尤其是：改一条已有的片子、往前或往后延长、首尾帧和多关键帧、宫格分镜转视频、白模渲染成片、30 秒长片分段，以及把小说或长文本编成一条提示词。',
    needs: '说清想拍什么；有参考图、视频、音频就连到视频卡上。模型、时长、清晰度、画幅以实时模型清单为准。',
    yields: '每份素材管什么、不管什么的分工说明，加一条可以直接提交的 Seedance 2.5 提示词。只写提示词，不会自己出片。',
    category: '通用技能',
    output: 'text',
    ref: '火山方舟《Seedance 2.5 提示词指南》附带的 sd25-pe（0.1.1）',
    spec: '',
  },
  {
    dir: 'long-take',
    name: '一镜到底长镜头',
    blurb: '设计不剪切的长镜头：动作连贯、机位有意图、首尾呼应',
    scenario: '要长镜头、一镜到底、无剪切、沉浸式跟拍或主观视角时用：一组连续的动作在同一条镜头里展开，机位带着叙事目的移动，结尾回扣开场。',
    needs: '故事或场景描述；有人物、场景参考图会更稳。想要多长、什么画幅也可以一起说。',
    yields: '机位路线、动作节拍和声音设计，确认后建好长镜头的视频卡和提示词；超过单段时长上限时说明怎么接。',
    category: '专业影视',
    output: 'video',
    ref: '即梦官方号 Skill「电影级长镜头」',
    spec: '',
  },
  {
    dir: 'prompt-diagnosis',
    name: '提示词诊断',
    blurb: '写之前先查风险，出片不对先诊断、再只改一处',
    scenario: '要写复杂镜头（多人、打斗、大运镜、多份参考素材）的视频提示词之前，或者某一镜反复出不对的时候用。可以和导演、Seedance 2.5 写法一起挂。',
    needs: '要拍的镜头；出过问题的话，指出是哪张卡、哪里不对。',
    yields: '风险清单、修改后的提示词，以及这次改了哪一处、为什么改。已经有结果的卡要重跑会先问你（那是多花一笔）。',
    category: '通用技能',
    output: 'text',
    ref: '公开的视频提示词诊断类 Skill',
    spec: '',
  },
  // 10-21 这一批（用户：「把这些做进来」，技能特效方向）：来源都没有许可证，同样只取思路、正文自己写；.md
  {
    dir: 'fight-vfx',
    name: '打斗特效导演',
    blurb: '把一句剧情推成能出片的高燃打斗特效',
    scenario: '要一场带技能、能量、特效的打斗：仙侠斗法、玄幻对波、超能对决、机甲对轰、巨兽、一人清场的群战，写实武侠和现代格斗也行。已有的打斗提示词不燃、特效糊成一团、后半段垮了、结尾像摆拍，也用它诊断和优化。可以和打斗动作调度、一镜到底长镜头、提示词诊断一起挂。',
    needs: '一句话说清哪两方、在哪、为什么打、最后怎样；有角色图、兵器图、场景图、动作参考视频或旧提示词就一起附上。感觉、时长、画幅、模型可说可不说，没说的按默认和实时模型清单定，开跑前会告诉你补了哪些。',
    yields: '一条按秒分段的打斗视频提示词：冲突和胜负、逐段攻防、技能从攒到散、遮挡和镜头、现场声、针对这场的禁止项和收尾画面。要片子就建卡出片，只要提示词就写进视频卡不跑；大场面默认出降级的直出版，要完整版再分段做。',
    category: '动漫游戏',
    output: 'video',
    ref: 'GitHub 上 liyue-aigc 的 seedance-2-5-fight-director（没写许可证）',
    spec: '',
  },
  {
    dir: 'fight-choreography',
    name: '打斗动作调度',
    blurb: '让一场打斗看得懂、站位不乱、伤和武器前后对得上',
    scenario: '要拍打斗时用：贴身肉搏、持械、追逐、多人混战、一条到底、机甲或巨型生物对打、战场。打斗提示词出过毛病也用它修：人瞬移、肢体穿模、武器变样或换手、出手没分量、镜头乱晃、长相前后不一。可以和打斗特效导演、一镜到底长镜头、提示词诊断一起挂。',
    needs: '说清谁和谁打、在哪打、手里拿什么、谁赢；有角色图、场景图、动作参考视频或旧提示词就一起附上。时长、画幅、模型可说可不说，没说的按默认和实时模型清单定，开跑前会告诉你补了哪些。',
    yields: '一条按秒分段的打斗视频提示词：人物和武器锁定、开场方位、逐段攻守与挨打反应、环境和镜头的响应、现场声、针对这场的禁止项和收尾画面。要片子就建好视频卡出片；只要提示词就写进视频卡，不跑。',
    category: '专业影视',
    output: 'video',
    ref: '公开的电影打斗提示词类 Skill',
    spec: '',
  },
  {
    dir: 'guoman-transform',
    name: '国漫变身特效',
    blurb: '一张角色图做成 3D 国漫风的旋转变身短片',
    scenario: '手上有一张角色图，想让他在一条短片里变一次身：物件抛起炸开、镜头极快环绕一圈、人在残影里换上新装，最后定格看向镜头说一句话。也可以按星座、生肖、人格类型这类分类加一个主题，给一整组成员各做一条。',
    needs: '给一张角色图；没有就描述长相，先替你生成一张。想变成什么方向、什么性格可以一起说，不说就按图来定。要整组的话说清是哪个分类、什么主题。',
    yields: '一条变身视频卡和它的提示词，开跑前列出替你补的细节（物件、新装、首饰、台词）。整组时先给逐位的设定表，你认可后整组一起出。',
    category: '动漫游戏',
    output: 'video',
    ref: '即梦官方号 Skill「3D国漫风转身变身特效」',
    spec: '',
  },
]

/** 是不是这几条之一（看 id，slug 被占时会退到 popxtv- 前缀） */
export const isOfficialTextSkill = (s: { id: string; builtin?: number }): boolean =>
  s.builtin === 1 && s.id.startsWith(OFFICIAL_ID_PREFIX)
/** 下拉里的先后：照 SPECS 的顺序 */
export const officialTextOrder = (s: { id: string }): number => {
  const i = SPECS.findIndex((x) => OFFICIAL_ID_PREFIX + x.dir === s.id)
  return i < 0 ? SPECS.length : i
}
export const OFFICIAL_TEXT_DIRS: readonly string[] = SPECS.map((s) => s.dir)

function filesOf(dir: string): SkillFile[] {
  const root = join(DIR, dir, 'references')
  let names: string[] = []
  try { names = readdirSync(root) } catch { return [] }
  return names.filter((n) => n.endsWith('.md') && statSync(join(root, n)).isFile()).sort()
    .map((n) => ({ path: relative(join(DIR, dir), join(root, n)), content: readFileSync(join(root, n), 'utf8') }))
}

/** 启动时调。返回这次新上架了几条 */
export function seedOfficialTextSkills(): number {
  let added = 0
  for (const sp of SPECS) {
    let body = ''
    try { body = readFileSync(join(DIR, sp.dir, 'SKILL.md'), 'utf8') } catch {
      console.warn(`[skill] 官方文字型 ${sp.dir} 读不到 SKILL.md，跳过`)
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
      prompt: body,
      params: { files: filesOf(sp.dir), source: { ref: sp.ref, spec: sp.spec } } as Record<string, unknown>,
      /* 封面是我们自己生成的（10-17，Nano Pro 16:9，裁成 720×405 webp）：三条来源都没有许可证，不能从源仓库截图 */
      cover: `/assets/covers/skills/official-${sp.dir}-v1.webp` as string | null,
    }
    const id = OFFICIAL_ID_PREFIX + sp.dir
    const cur = skills.get(id)
    if (!cur) {
      // slug 被用户占了就退到 popxtv- 前缀那一个，不覆盖别人的（同 seedFilmDirector）
      const slug = skills.bySlug(sp.dir) ? skills.claimSlug('popxtv-' + sp.dir) : sp.dir
      skills.create({ id, slug, ownerSub: null, kind: 'text', graph: [], guidance: null, visibility: 'public', builtin: 1, ...fields })
      added++
      continue
    }
    const same = cur.prompt === fields.prompt && cur.name === fields.name && cur.blurb === fields.blurb && cur.cover === fields.cover &&
      cur.scenario === fields.scenario && cur.needs === fields.needs && cur.yields === fields.yields &&
      cur.category === fields.category && cur.output === fields.output && JSON.stringify(cur.params) === JSON.stringify(fields.params)
    if (!same) skills.update(id, fields, `PopxTV 官方 Skill ${sp.dir} 同步`)
  }
  if (added) console.log(`[skill] 上架 PopxTV 官方文字型 Skill ${added} 条`)
  return added
}
