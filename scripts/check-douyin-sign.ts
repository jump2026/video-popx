/**
 * 抖音签名层的判据。**动过 `src/pipeline/douyin-sign.ts` 就跑它。**
 *
 * 为什么值得单开一个脚本：这一层抄错一个字节的症状**和完全没做签名一模一样** ——
 * 平台照样回那句 `403 Uifid Not Found`。于是人会去查票、去查代理、去重铸身份，
 * 唯独不会怀疑 SM3 的某一轮移位写反了。这个脚本把「算错了」和「票不好使」分开：
 * 它一个字节都不发出去，全是离线的定值比对。
 *
 *   node scripts/check-douyin-sign.ts
 *
 * 不联网、不开浏览器、不读 data/。跟三道例行闸一样，坏了返回非零。
 */
import { createHash } from 'node:crypto'
import { sm3, aBogus, signRequest, SIGNED_PATHS } from '../src/pipeline/douyin-sign.ts'

const enc = (s: string) => new TextEncoder().encode(s)
const hex = (u: Uint8Array) => Buffer.from(u).toString('hex')

let bad = 0
const check = (name: string, got: unknown, want: unknown) => {
  const ok = got === want
  if (!ok) {
    bad++
    console.error(`✗ ${name}\n   算出来 ${got}\n   应该是 ${want}`)
  }
  return ok
}

/*
 * 国密 GB/T 32905-2016 附录 A 的两条标准向量。
 * 第一条走单块，第二条 64 字节正好把填充逼到第二块去 ——
 * 少了它，「最后一块满了要不要再补一块」那个边界没人守。
 */
check('sm3("abc")', hex(sm3(enc('abc'))),
  '66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0')
check('sm3("abcd" x16)', hex(sm3(enc('abcd'.repeat(16)))),
  'debe9ff92275b8a138604889c18e5a4d6fdb70e5387e5765293dcba39c0c5732')
// 空串：`m.length` 正好是一块，padLen 那个分支算错的话这里当场炸
check('sm3("")', hex(sm3(enc(''))),
  '1ab21d8355cfa17f8e61194831e81a8f22bec8c728fefb747ed035eb5082aa2b')

/*
 * a_bogus 带随机数，没有定值可比，判的是**形状**：字符全落在那张变体码表里、
 * 长度在一个窄区间内且是 4 的倍数。抄错码表最常见的症状就是冒出表外的字符。
 *
 * **长度不是恒定的，别把它写成定值。** 里面盖着一份浏览器窗口尺寸
 * （`browserInfo`，形如 `1523|864|…|Win32`），高度 720–1080 跨了三位数和四位数，
 * 那个 `0|30` 的位也是一到两位 —— 明文长度本来就浮动，base64 出来就是 164/168/172。
 * 真浏览器同样如此（每个人的窗口不一样大）。2026-09-16 写这个脚本时先写成
 * `=== 164`，当场红了一条，查了一圈才想明白**是判据错了，不是实现错了** ——
 * 记在这儿，免得下一个人顺着「长度怎么变了」再查一遍签名。
 */
const TABLE = 'Dkdpgh2ZmsQB80/MfvV36XI1R45-WUAlEixNLwoqYTOPuzKFjJnry79HbGcaStCe='
const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
const lens = new Set<number>()
for (let i = 0; i < 50; i++) {
  const b = aBogus(`aweme_id=748295719283746152${i}&device_platform=webapp`, ua)
  lens.add(b.length)
  const stray = [...b].filter((c) => !TABLE.includes(c))
  if (stray.length) {
    bad++
    console.error(`✗ a_bogus 冒出了码表外的字符：${JSON.stringify(stray.join(''))}`)
    break
  }
}
const spread = [...lens].sort((x, y) => x - y)
check('a_bogus 长度落在 160–180 且都是 4 的倍数（50 发）',
  String(spread.every((n) => n >= 160 && n <= 180 && n % 4 === 0)), 'true')
if (spread.length > 4) {
  bad++
  console.error(`✗ a_bogus 长度散得太开：${spread.join(',')} —— 明文里多了不该有的变长内容`)
}

/*
 * x-secsdk-web-signature 是纯函数：同一秒、同样的参数，两次必须一模一样。
 * 这一条守的是「有没有人往预映像里掺了随机数」—— 掺了的话线上表现是
 * 偶发 403，而偶发 403 会被当成「票快过期了」，查错方向整个是歪的。
 */
const fixedNow = 1789000000000
const realNow = Date.now
Date.now = () => fixedNow
const uifid = 'U'.repeat(160)
const a = signRequest({ aweme_id: '7472568495878212874', device_platform: 'webapp' }, uifid, ua)
const b = signRequest({ aweme_id: '7472568495878212874', device_platform: 'webapp' }, uifid, ua)
Date.now = realNow

// a_bogus 那一段是随机的，所以整条 query 不会相等 —— 比的是「同一条 query 签出同一个名」
const stamp = String(Math.floor(fixedNow / 1000))
const preimage = `${uifid}_${stamp}_A96D855A08C0A9707F8BEF0D9A527E4E_${a.query.replace(/&x-secsdk-web-signature=.*$/, '')}`
check('签名就是那个 md5', a.headers['x-secsdk-web-signature'],
  createHash('md5').update(preimage).digest('hex'))
check('两次签名各自自洽', String(a.headers['x-secsdk-web-signature'] === b.headers['x-secsdk-web-signature']),
  'false') // a_bogus 不同 → query 不同 → 签名本就该不同；相等才说明 a_bogus 没参与进来

/*
 * 编码必须和 JS 的 URLSearchParams 一致。`*-._` 这四个它不编，
 * 而 Node 的 encodeURIComponent 编其中三个 —— 差一个字节，签名就盖在平台看不见的内容上。
 */
const enc4 = signRequest({ k: 'a*b-c.d_e' }, uifid, ua)
check('保留 *-._ 不编码', enc4.query.includes('k=a*b-c.d_e'), true)

check('detail 在受保护名单里', SIGNED_PATHS.has('/aweme/v1/web/aweme/detail/'), true)

if (bad) {
  console.error(`\n抖音签名层 ${bad} 项对不上 —— 别去查票和代理，先修这儿。`)
  process.exit(1)
}
console.log('抖音签名层 OK（SM3 三条标准向量 / a_bogus 形状 / 签名预映像 / 编码）')
