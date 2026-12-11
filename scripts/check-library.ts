/**
 * 资源库的回归检查：不碰数据库、不联网、一秒跑完。
 *
 *   node scripts/check-library.ts
 *
 * 1. 模糊搜索的每一档都还认（原文、全拼、首字母、混打、多音字、同音错字、繁简、模糊音、跨栏、错一个字母），
 *    结果标亮的是中了的那几个字。条目用第一批真名字写死在下面，不读 data/ —— 结果不能随库里有什么而变；
 * 2. 浏览器那份（web/library-js.ts 拼出来的）编得过、挂得出 window.PopLib，而且没有反引号 / </script>
 *    —— 它要内联进两张页面，check-tpl 只看得见模板串里的东西。
 */
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { pinyinMap, prepareLibrary, searchLibrary } from '../src/domain/library-search.ts'
import { PINYIN_TABLE } from '../src/domain/pinyin-table.ts'
import { LIB_JS } from '../src/web/library-js.ts'

const RAW = [
  '旗木卡卡西（火影忍者）', '漩涡鸣人（火影忍者）', '宇智波佐助（火影忍者）', '天道佩恩-长门（火影忍者）', '大蛇丸（火影忍者）',
  '亚丝娜（刀剑神域）', '桐谷和人（刀剑神域）', '纏流子（斩服少女）', '蒙奇·D·路飞（海贼王）', '城户沙织-雅典娜（圣斗士星矢）',
  '阿尔托莉雅·潘德拉贡（Fate系列）', '远坂凛（Fate系列）', '爱蜜莉雅（Re:从零开始的异世界生活）', '空条承太郎（JOJO的奇妙冒险）',
  '土间埋（干物妹！小埋）', '爱丽丝·滋贝鲁库（刀剑神域）', '白鬼院凛凛蝶（妖狐×仆SS）',
]
const items = RAW.map((s, i) => { const m = /^(.+?)（(.+)）$/.exec(s)!; return { id: String(i), name: m[1]!, work: m[2]! } })
const map = pinyinMap(PINYIN_TABLE)
const P = prepareLibrary(items, map)
const top = (q: string) => searchLibrary(P, q, map)[0]
const names = (q: string) => searchLibrary(P, q, map).map((h) => h.item.name)
/** 标亮的字连起来 */
const lit = (q: string) => { const h = top(q)!; const a = Array.from(h.item.name); return h.hl[0].map((i) => a[i]).join('') }

const cases: [string, string, string, string?][] = [
  // 词, 头一条应是, 说明, 名字里该标亮的字
  ['卡卡西', '旗木卡卡西', '原文包含', '卡卡西'],
  ['kakaxi', '旗木卡卡西', '全拼', '卡卡西'],
  ['kkx', '旗木卡卡西', '首字母', '卡卡西'],
  ['qmkkx', '旗木卡卡西', '首字母从头', '旗木卡卡西'],
  ['kakx', '旗木卡卡西', '全拼 + 首字母混打'],
  ['changmen', '天道佩恩-长门', '多音字 chang', '长门'],
  ['zhangmen', '天道佩恩-长门', '多音字 zhang', '长门'],
  ['亚斯娜', '亚丝娜', '同音错字', '亚丝娜'],
  ['缠流子', '纏流子', '繁简同音', '纏流子'],
  ['nufei', '蒙奇·D·路飞', '模糊音 l/n', '路飞'],
  ['ani', '爱丽丝·滋贝鲁库', '一个字只打半个读音（a + ni 要切开试）'],
  ['火影 卡卡西', '旗木卡卡西', '两个词都要中'],
  ['火影卡卡西', '旗木卡卡西', '一个词跨作品和名字'],
  ['kakaxu', '旗木卡卡西', '零结果之后错一个字母'],
  ['雅典娜', '城户沙织-雅典娜', '别名在横线后面'],
  ['xiaomai', '土间埋', '只中作品'],
  ['FATE', '阿尔托莉雅·潘德拉贡', '英文不分大小写'],
  ['re:', '爱蜜莉雅', '标点不碍事'],
  ['jojo', '空条承太郎', '作品里的英文'],
  ['ss', '白鬼院凛凛蝶', '「×」丢掉之后的英文'],
]
for (const [q, want, why, hl] of cases) {
  const h = top(q)
  assert.ok(h, `${why}：搜「${q}」一条都没有`)
  assert.equal(h.item.name, want, `${why}：搜「${q}」头一条是「${h.item.name}」`)
  if (hl) assert.equal(lit(q), hl, `${why}：搜「${q}」标亮的是「${lit(q)}」`)
}
assert.equal(names('火影').length, 5, '「火影」中整部作品')
assert.deepEqual(names('萨斯给'), [], '库里没有的就是零结果，不硬凑')
assert.equal(names('').length, items.length, '空词 = 全部')
assert.equal(searchLibrary(P, '', map)[3]!.item.name, items[3]!.name, '空词保持原顺序')
const fate = names('fate')
assert.ok(fate.length === 2 && fate.every((n) => ['阿尔托莉雅·潘德拉贡', '远坂凛'].includes(n)), '作品命中的都出来、别的不出来')

// 浏览器那份
assert.ok(!LIB_JS.includes('`'), '浏览器脚本里不该有反引号（内联进页面）')
assert.ok(!/<\/script/i.test(LIB_JS), '浏览器脚本里不能有 </script>')
const win: Record<string, unknown> = {}
vm.runInNewContext(LIB_JS, { window: win, console })
assert.equal(typeof (win.PopLib as { mount?: unknown })?.mount, 'function', 'window.PopLib.mount')
assert.equal(typeof (win.PopLib as { items?: unknown })?.items, 'function', 'window.PopLib.items')

console.log(`✓ 资源库搜索 ${cases.length + 5} 条全过；浏览器脚本 ${(LIB_JS.length / 1024).toFixed(0)}K 字符编得过、挂得出 PopLib`)
