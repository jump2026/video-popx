/** 分析 /v1/audio/voices 的 303 条：id 前缀分组、描述覆盖、异常 id。只读。 */
import { readFileSync } from 'node:fs'
const v = JSON.parse(readFileSync('/tmp/popx-voices.json', 'utf8')).items as { id: string; name: string; description: string[]; type: string }[]
const withDesc = v.filter(x => x.description && x.description.length)
console.log('total', v.length, 'withDesc', withDesc.length)
const groups: Record<string, number> = {}
for (const x of v) {
  const k = (x.id.match(/^([A-Za-z]+(?: \([^)]*\))?)_/) || [])[1] || (x.id.startsWith('female-') ? 'female-' : x.id.startsWith('male-') ? 'male-' : /^[A-Z]/.test(x.id) ? 'Capitalized' : 'lower-other')
  groups[k] = (groups[k] || 0) + 1
}
console.log(groups)
console.log('ids with trailing space:', v.filter(x => /\s$/.test(x.id)).map(x => JSON.stringify(x.id)))
console.log('lower-other sample:', v.filter(x => !/^(?:[A-Za-z]+(?: \([^)]*\))?_|female-|male-|[A-Z])/.test(x.id)).slice(0, 60).map(x => x.id + '=' + x.name).join(' | '))
console.log('desc samples:', withDesc.slice(0, 3).map(x => x.id + ' :: ' + x.description.join('/')))
console.log('dupe names:', Object.entries(v.reduce((a, x) => (a[x.name] = (a[x.name] || 0) + 1, a), {} as Record<string, number>)).filter(([, n]) => n > 1))
