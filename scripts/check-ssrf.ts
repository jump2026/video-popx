/**
 * `add_resource_node` 那条「服务器按外人给的地址去取文件」的闸，验一遍。
 *
 * 为什么值得单独一道闸：这是整套软件里**唯一一处服务器主动对外发请求、
 * 而地址由一个语言模型给**的地方。它坏掉的时候不报错 —— 它会安安静静地
 * 帮人把 `http://169.254.169.254/` 的云元数据（里面是密钥）取回来，
 * 落成画布上一张「图片认不出来」的失败卡，日志里什么都看不出。
 * 所以 `tsc` 和 `check-tools` 都拦不住它，只有真跑一遍拒绝面。
 *
 * 这里**不发任何出网请求**：所有用例都该在「解析 / 判内网」那一步就被拒，
 * 一条都走不到 fetch。真跑到 fetch 说明闸漏了，那正是要发现的事。
 *
 *   node scripts/check-ssrf.ts
 */
import { fetchRemoteMedia, isPrivateAddr } from '../src/pipeline/media.ts'

let bad = 0
const eq = (got: boolean, want: boolean, what: string) => {
  if (got !== want) { bad++; console.log(`  ✗ ${what}：要 ${want ? '挡' : '放'}，实际${got ? '挡' : '放'}`) }
}

console.log('isPrivateAddr —— 该挡的')
for (
  const ip of [
    '127.0.0.1', '127.13.14.15', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',        // 云元数据，SSRF 的头号目标
    '100.64.0.1',             // CGNAT
    '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fd00::1', 'fc00::1', 'fe80::1',
    '::ffff:127.0.0.1',       // v4-mapped，只判 v6 前缀的写法会漏掉它
    '::ffff:10.0.0.1',
    'garbage', '',            // 解析不出来的一律当危险
  ]
) eq(isPrivateAddr(ip), true, ip)

console.log('isPrivateAddr —— 该放的')
for (
  const ip of [
    '8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '192.169.1.1', '100.63.0.1', '100.128.0.1',
    '2001:4860:4860::8888', '::ffff:8.8.8.8',
  ]
) eq(isPrivateAddr(ip), false, ip)

console.log('fetchRemoteMedia —— 拒绝面')
const mustFail: [string, string][] = [
  ['http://127.0.0.1:5178/api/models', '打回我们自己'],
  ['http://localhost/', 'localhost'],
  ['http://169.254.169.254/latest/meta-data/', '云元数据'],
  ['http://[::1]/a.png', 'v6 环回，方括号写法'],
  ['http://10.0.0.5/a.png', '内网直连'],
  ['file:///etc/passwd', 'file 协议'],
  ['ftp://example.com/a.png', 'ftp 协议'],
  ['gopher://example.com/', 'gopher 协议'],
  ['not-a-url', '压根不是网址'],
]
for (const [u, what] of mustFail) {
  try {
    await fetchRemoteMedia(u)
    bad++
    console.log(`  ✗ 没挡住：${u}（${what}）`)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    // 挡住了还得看是**在哪一步**挡的：连不上而超时不算挡住，那是运气
    if (/timeout|abort|ECONNREFUSED|fetch failed/i.test(msg)) {
      bad++
      console.log(`  ✗ ${u} 是「连不上」挡下的，不是闸挡的：${msg}`)
    }
  }
}

console.log(bad ? `\n✗ ${bad} 条不对` : '\n✓ 取 URL 那条路的闸都在')
process.exit(bad ? 1 : 0)
