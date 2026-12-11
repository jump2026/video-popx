/**
 * 文字型 Skill（kind:'text'）的那几件事：内容校验、内容 ↔ skills 那一行、草稿保存、念给 Agent 的全文。
 *
 * 形状和上限：
 * 名称 24、一句话介绍 30、使用场景 / 如何使用 / 输出内容各 200、每份文件 20000、最多 50 份；根上必须有一份 SKILL.md。
 * 落库不加列：SKILL.md 正文进 `prompt`，其余文件进 `params.files`，三栏进 scenario / needs / yields，类型进 output，封面进 cover。
 */
import { randomUUID } from 'node:crypto'
import { skillDrafts, skills } from '../db/index.ts'
import type { Skill, SkillFile, SkillGuidanceTask, SkillTextContent } from './types.ts'

export const TEXT_LIMITS = { name: 24, description: 30, field: 200, file: 20000, files: 50 } as const
export const SKILL_ROOT = 'SKILL.md'
const RESULT_TYPES = ['image', 'video', 'audio', 'text'] as const
/** 有封面的类型（图片 / 视频）；音频、文本不收封面 */
export const COVER_TYPES: readonly string[] = ['image', 'video']
/** 封面只认服务端自己拷进 skill-covers 的那一份；上传区的原路径由调用方先换过来（server.ts skillCoverIn） */
export const COVER_PREFIX = '/media/skill-covers/'
const coverOf = (v: unknown, type: string): string | null =>
  COVER_TYPES.includes(type) && typeof v === 'string' && v.startsWith(COVER_PREFIX) && !v.includes('..') ? v : null

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/**
 * 把一份外面来的内容（编辑弹窗、Skill 助手、HTTP、CLI）收成规整的形状。
 * strict = 正式保存那一刻：必填的都得有（弹窗上五个必填 + 根上的 SKILL.md 不能空）；
 * 草稿阶段不 strict —— 助手写到一半、用户改到一半都是合法状态，只截长度、不拦。
 * 超长一律截断并记一条，不悄悄吞（截断了还说「已保存」，人会以为写进去的是全文）。
 */
export function normalizeTextContent(raw: unknown, strict: boolean): { value: SkillTextContent; errors: string[] } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const errors: string[] = []
  const cut = (label: string, v: string, max: number) => {
    const t = v.trim()
    if (t.length > max) errors.push(`${label}超过 ${max} 字，截到了 ${max}`)
    return t.slice(0, max)
  }
  const name = cut('Skill 名称', str(o.name), TEXT_LIMITS.name)
  const description = cut('一句话介绍', str(o.description), TEXT_LIMITS.description)
  const useScenario = cut('使用场景', str(o.useScenario), TEXT_LIMITS.field)
  const inputType = cut('如何使用', str(o.inputType), TEXT_LIMITS.field)
  const outputContent = cut('输出内容', str(o.outputContent), TEXT_LIMITS.field)
  const resultType = (RESULT_TYPES as readonly string[]).includes(str(o.resultType)) ? str(o.resultType) as SkillTextContent['resultType'] : 'image'
  let markdown = str(o.markdown)
  if (markdown.length > TEXT_LIMITS.file) { errors.push(`${SKILL_ROOT} 超过 ${TEXT_LIMITS.file} 字，截到了 ${TEXT_LIMITS.file}`); markdown = markdown.slice(0, TEXT_LIMITS.file) }
  const files: SkillFile[] = []
  for (const f of Array.isArray(o.files) ? o.files : []) {
    const path = str((f as SkillFile)?.path).trim().replace(/^\/+/, '').replace(/\\/g, '/')
    if (!path || path === SKILL_ROOT) continue
    if (path.split('/').some((seg) => seg === '..' || seg === '')) { errors.push(`文件路径「${path}」不合法，丢掉了`); continue }
    if (!/\.(md|markdown)$/i.test(path)) { errors.push(`「${path}」不是 .md，丢掉了`); continue }
    if (files.some((x) => x.path === path)) continue
    let content = str((f as SkillFile)?.content)
    if (content.length > TEXT_LIMITS.file) { errors.push(`「${path}」超过 ${TEXT_LIMITS.file} 字，截到了 ${TEXT_LIMITS.file}`); content = content.slice(0, TEXT_LIMITS.file) }
    files.push({ path, content })
  }
  if (files.length > TEXT_LIMITS.files - 1) { errors.push(`文件最多 ${TEXT_LIMITS.files} 份，多出来的丢掉了`); files.splice(TEXT_LIMITS.files - 1) }
  if (strict) {
    if (!name) errors.push('Skill 名称不能空')
    if (!description) errors.push('一句话介绍不能空')
    if (!useScenario) errors.push('使用场景不能空')
    if (!inputType) errors.push('如何使用不能空')
    if (!outputContent) errors.push('输出内容不能空')
    if (!markdown.trim()) errors.push(`${SKILL_ROOT} 不能空`)
    for (const f of files) if (!f.content.trim()) errors.push(`「${f.path}」是空的`)
  }
  const key = str(o.key).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 48)
  const cover = coverOf(o.cover, resultType)
  return { value: { name, description, useScenario, inputType, outputContent, resultType, markdown, files, cover, ...(key ? { key } : {}) }, errors }
}

/** 必填没过的那几条（不含「截断了」这种提醒）。正式保存前用它判能不能存 */
export const blockingErrors = (errors: string[]) => errors.filter((e) => /不能空|是空的/.test(e))

/** 一条文字型 Skill 的全部内容 */
export function textContentOf(s: Skill): SkillTextContent {
  const files = Array.isArray((s.params as { files?: unknown }).files) ? (s.params as { files: SkillFile[] }).files : []
  return {
    name: s.name, description: s.blurb, useScenario: s.scenario, inputType: s.needs, outputContent: s.yields,
    resultType: (RESULT_TYPES as readonly string[]).includes(s.output) ? s.output as SkillTextContent['resultType'] : 'image',
    markdown: s.prompt, files, cover: coverOf(s.cover, s.output),
  }
}

/** 导演每一节管哪一步（节标题后面那半句） */
const GUIDE_WHEN: Record<SkillGuidanceTask, string> = {
  always: '', image: '出图、定妆、改图', video: '建视频卡、写视频提示词、排镜头', acting: '写表演、台词和人物反应',
}

/**
 * 导演（指导型，HELL GRIND / CULLY HILL BOYS）按标准 Skill 的形状交给画布助手（2026-10-24 用户：「HELL 和列表里那些都该是标准的 skill 方式」）：
 * 一份 SKILL.md，总则在前、按任务的几节在后，节标题上写着管哪一步 —— 跟列表里其他 Skill 同一条路（挂上装正文，不在了用 Skill 重读）。
 *
 * 为什么不拆子文件：五块加起来 HELL 四千来字、CULLY 一千来字，每块五百字上下。先拆成 modules/<id>.md 试过（10-24 预演）：
 * 挂上 HELL 写电梯对峙的视频提示词，doubao-seed-2-1-pro 读了正文、没去开镜头那一块 —— 多一次工具调用省不了几个字，还会被跳过。
 * 标准 Skill 的建议也是正文不长就别拆，长了才分到 references（MiniMax、打斗特效那几条就是这么分的）。
 * 原来（10-17 起）是启用那一刻系统把全部模块按另一套格式塞进上文，跟列表里其他 Skill 不是一种用法。规则本身（director-guidance.ts）一个字没改。
 */
export function guidanceAsText(s: Skill): SkillTextContent {
  const mods = s.guidance?.modules ?? []
  const core = mods.filter((m) => m.tasks.includes('always'))
  const rest = mods.filter((m) => !m.tasks.includes('always'))
  const markdown = [
    `# ${s.name}`,
    s.prompt,
    '',
    '这是一条导演 Skill：挂上之后，这条会话里出图、出视频、写分镜和提示词、验收都按它来，用户关掉之前一直有效。'
      + '它本身不建卡、不运行模型、不花点数 —— 要改画布或出图出片，照常用画布、生成和验收工具做，规则代替不了执行结果。',
    ...core.flatMap((m) => ['', `## ${m.name}`, m.prompt]),
    ...rest.flatMap((m) => ['', `## ${m.name}（${m.tasks.map((t) => GUIDE_WHEN[t]).filter(Boolean).join('；')}时照这一节）`, m.prompt]),
  ].join('\n')
  return {
    name: s.name, description: s.blurb, useScenario: s.scenario, inputType: s.needs, outputContent: s.yields,
    resultType: 'text', markdown, cover: null, files: [],
  }
}

/** 内容 → skills 那一行要写的列 */
function fieldsOf(c: SkillTextContent) {
  return {
    name: c.name, blurb: c.description, scenario: c.useScenario, needs: c.inputType, yields: c.outputContent,
    output: c.resultType, prompt: c.markdown, params: { files: c.files } as Record<string, unknown>,
    cover: coverOf(c.cover, c.resultType),
  }
}

/**
 * slug：芯片和「/」菜单认它。中文名剥完是空的 —— 给了英文 key（Skill 助手会起一个）就用 key，
 * 没有就 `skill-<8 位>`，别落到 claimSlug 的兜底 `skill`、`skill-2`、`skill-3` 那一串上。
 */
function slugFor(c: SkillTextContent, key?: string): string {
  const base = (key || c.key || c.name).replace(/[^a-z0-9-]/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase()
  return skills.claimSlug(base.length >= 3 ? base : `skill-${randomUUID().slice(0, 8)}`)
}

/** 新建一条（我的、私有）。调用方已经 strict 校验过 */
export function createTextSkill(sub: string, c: SkillTextContent, key?: string): Skill {
  return skills.create({
    id: randomUUID(), slug: slugFor(c, key), ownerSub: sub, kind: 'text', category: '通用技能',
    graph: [], guidance: null, visibility: 'private', builtin: 0, ...fieldsOf(c),
  })
}

/** 改一条（只能改自己的文字型）。旧版照常压进 skill_versions */
export function updateTextSkill(sub: string, id: string, c: SkillTextContent, note = ''): Skill | null {
  const cur = skills.get(id)
  if (!cur || cur.kind !== 'text' || cur.builtin || cur.ownerSub !== sub) return null
  return skills.update(id, fieldsOf(c), note)
}

/**
 * 草稿 → 正式 Skill。saveAs='new' = 「另存为新 Skill」：名字加「 - 副本」（截到 24），不碰原来那条。
 * 改已有那条的草稿默认写回那条；那条不在了（被删）就新建。
 */
export function applyDraft(sub: string, draftId: string, opt: { saveAs?: 'new'; key?: string } = {}):
  { ok: true; skill: Skill; created: boolean } | { ok: false; why: string } {
  const d = skillDrafts.get(draftId, sub)
  if (!d) return { ok: false, why: '找不到这份草稿' }
  if (d.status === 'applied') return { ok: false, why: '这份草稿已经保存过了' }
  if (!d.content) return { ok: false, why: '草稿还是空的，Skill 助手还没写出内容' }
  const { value, errors } = normalizeTextContent(d.content, true)
  const bad = blockingErrors(errors)
  if (bad.length) return { ok: false, why: bad.join('；') }
  let skill: Skill | null = null
  let created = false
  if (opt.saveAs === 'new') {
    skill = createTextSkill(sub, { ...value, name: `${value.name} - 副本`.slice(0, TEXT_LIMITS.name) }, opt.key)
    created = true
  } else if (d.skillId) {
    skill = updateTextSkill(sub, d.skillId, value, '从草稿保存')
  }
  if (!skill) { skill = createTextSkill(sub, value, opt.key); created = true }
  skillDrafts.markApplied(d.id, sub, skill.id)
  return { ok: true, skill, created }
}

/**
 * 念给画布 Agent 的全文（`Skill` 工具装它）。正文原样、其余文件只报路径（要看用 skill_file），
 * 前面一行说清它和做片编排怎么叠。
 */
export function textSkillBrief(s: Skill | { content: SkillTextContent; draft: boolean }): string {
  const c = 'content' in s ? s.content : textContentOf(s)
  const draft = 'draft' in s && s.draft
  const head = [
    `# Skill：${c.name}${draft ? '（草稿，还没保存）' : ''}`,
    c.description ? `一句话：${c.description}` : '',
    c.useScenario ? `什么时候用：${c.useScenario}` : '',
    c.inputType ? `要你给什么：${c.inputType}` : '',
    c.outputContent ? `产出：${c.outputContent}` : '',
    c.files.length ? `其余文件（用 skill_file 打开）：${c.files.map((f) => f.path).join('、')}` : '',
    '',
    '——以下是 SKILL.md 原文——',
  ].filter((x, i) => x || i > 5).join('\n')
  return head + '\n' + c.markdown
}
