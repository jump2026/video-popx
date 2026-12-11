import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, normalize, sep } from 'node:path'

/*
 * 自由创作（莎莎）的内置 Skill：做片方法按需装，不常驻系统提示。
 *
 * 结构：一份入口 SKILL.md（编排）+ 按阶段读的子文件 specs/*.md。入口由 `Skill` 工具装，
 * 子文件由 `skill_file` 按相对路径读。
 *
 * 每次调用现读文件，不在启动时缓存：文件缺了就如实报「不可用」，
 * 和剧本创作那边「调到才报加载失败」同一个口径。
 */
const ROOT = join(import.meta.dirname, 'omni-skills')

/** 认的名字 → 目录（相对 ROOT）。以后加内置 Skill 就往这儿加一行 */
export const OMNI_SKILLS: Record<string, string> = {
  'popxtv/video-production': 'video-production',
  /* 3D 资产（2026-10-27）。正文改写自 Tripo 官方 CLI 的技能包（MIT，assets/skills/tripo-cli/NOTICE） */
  'popxtv/3d-asset': '3d-asset',
}

const dirOf = (name: string): string | null => {
  const key = name.trim().replace(/^\//, '')
  const d = OMNI_SKILLS[key]
  return d ? join(ROOT, d) : null
}

const filesUnder = (dir: string, prefix = ''): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? filesUnder(p, prefix + f + '/') : [prefix + f]
  })

/** 入口正文 + 这个 Skill 目录下能用 skill_file 读的子文件清单 */
export function loadOmniSkill(name: string): { name: string; content: string; files: string[] } | { error: string } {
  const dir = dirOf(name)
  if (!dir) return { error: `Skill not found: ${name}. Built-in skills: ${Object.keys(OMNI_SKILLS).join(', ')}. Text skills the user attached are loaded by the same Skill tool with the name shown in <available_skills>.` }
  const entry = join(dir, 'SKILL.md')
  if (!existsSync(entry)) return { error: `Skill ${name} is not available on this deployment yet` }
  const key = Object.keys(OMNI_SKILLS).find((k) => join(ROOT, OMNI_SKILLS[k]) === dir)!
  return { name: key, content: readFileSync(entry, 'utf8'), files: filesUnder(dir).filter((f) => f !== 'SKILL.md').sort() }
}

/** 子文件：路径只许落在这个 Skill 的目录里（不许 ..、不许绝对路径） */
export function readOmniSkillFile(skillName: string, relativePath: string): { skill_name: string; relative_path: string; content: string } | { error: string } {
  const dir = dirOf(skillName)
  if (!dir) return { error: `Skill not found: ${skillName}` }
  const rel = normalize(relativePath.trim().replace(/^\.\//, ''))
  if (!rel || rel.startsWith('..') || rel.startsWith(sep) || rel.includes('..' + sep)) return { error: `relative_path must stay inside the skill directory: ${relativePath}` }
  const p = join(dir, rel)
  if (!existsSync(p) || statSync(p).isDirectory()) return { error: `No such file in ${skillName}: ${rel}` }
  return { skill_name: skillName, relative_path: rel, content: readFileSync(p, 'utf8') }
}
