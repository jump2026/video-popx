import { redactSourceText } from '../source/errors.ts'

/** Strip credentials before truncating a diagnostic or sending it to a browser. */
export function safeLlmDetail(detail: string, key = ''): string {
  const redacted = redactSourceText(detail)
  return (key ? redacted.split(key).join('[Key 已隐藏]') : redacted)
    .replace(/\bsk-[A-Za-z0-9_-]+/g, '[Key 已隐藏]').replace(/[\x00-\x1f\x7f]/g, ' ').trim()
}

/** Public diagnostics must describe the observed response, not infer an administrator action. */
export function llmErrorMessage(status: number, detail: string, requestId = '', key = ''): string {
  const safe = safeLlmDetail(detail, key).slice(0, 300)
  const id = safeLlmDetail(requestId, key).slice(0, 120)
  const reason = status === 401 ? '上游拒绝了当前 Key，请检查凭据。'
    : [403, 404].includes(status) && /model|endpoint|模型|接口|no access/i.test(detail)
      ? '上游拒绝了这个模型或接口：模型不存在，或当前 Key 无权访问。模型出现在清单中不代表实际调用可用。'
      : /no available channel|可用渠道不存在|无可用渠道/i.test(detail)
        ? '当前模型在这把 Key 对应的路由下没有可用渠道。'
        : '模型请求失败。'
  return reason + ' HTTP ' + status + (safe ? '：' + safe : '') + (id ? '（请求编号 ' + id + '）' : '')
}

/** Explicitly announced updates may recover; a plain missing model or denied permission is not an update. */
export function permanentModelRejection(status: number, detail: string): boolean {
  if (![403, 404].includes(status)) return false
  if (/while route updates|updating|temporar|切换中|更新中|暂时/i.test(detail)) return false
  return /no access|does not exist|model[_ -]?not[_ -]?found|无权|模型不存在/i.test(detail)
}
