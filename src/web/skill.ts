import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { REMOTE_FINGERPRINT, remoteBootstrap, remotePackage, remoteInstaller } from './remote-package.ts'
export { remoteInstaller }
const TEMPLATE = readFileSync(resolve(import.meta.dirname, 'skill.md'), 'utf8')
// Version covers entry, scripts, references and generators, never credentials or timestamps.
export const SKILL_VERSION = createHash('sha256').update(TEMPLATE).update(REMOTE_FINGERPRINT).update(readFileSync(import.meta.filename)).digest('hex').slice(0, 8)
/** Public protocol remains available to existing HTTP clients. */
export function agentSkill(base: string): string {
  return TEMPLATE.replaceAll('{{BASE}}', base)
    .replaceAll('{{TOKEN_INTRO}}', '用户提供的令牌用于本站接口。已安装远程CLI时由配置自动读取，不需要在文档中复制。')
    .replaceAll('{{TOKEN}}', 'popxtv_你拿到的那一串')
    .replaceAll('{{TOKEN_HYGIENE}}', '令牌等同账号凭据，不要提交到工程、回显或发给其他服务。安装器将其保存在用户配置目录。')
    .replaceAll('{{VERSION_CHECK}}', '运行远程CLI doctor检查版本；不一致时update并重读新的Skill入口。直接读取当前线上协议时无需更新本文件。')
}
/** Old curl-to-SKILL.md links deliver a migration bootstrap. */
export function installableSkill(base: string, token: string, _who: string): string { return remoteBootstrap(base, token, SKILL_VERSION) }
export function installablePackage(base: string) { return remotePackage(base, SKILL_VERSION) }
