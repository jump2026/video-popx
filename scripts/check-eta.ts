/**
 * 生成卡片「约还需 X」（2026-10-15：按模型 × 分辨率 × 秒数分开估、给区间）。
 * 全新临时库造一批跑完的产物，查 domain/eta.ts 各级取数；再把 canvas.ts 里真的 tickGen 拿出来跑，看卡上那句话。
 *
 *   node scripts/check-eta.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createContext, Script } from 'node:vm'

const dir = mkdtempSync('/tmp/popx-eta-'); process.env.DATA_DIR = dir
const { artifacts, films, users, nodes } = await import('../src/db/index.ts')
const { etaFor } = await import('../src/domain/eta.ts')
try {
  users.upsert({ sub: 'eta-o', username: 'eta-o', name: 'o', picture: '' }, 'eta-o')
  const F = films.create({ title: '估时', ownerSub: 'eta-o' })
  const N = nodes.create(F.id, { type: 'video', name: '卡', x: 0, y: 0 })
  const done = (kind: 'image' | 'video', model: string, params: Record<string, unknown>, secs: number) => {
    const a = artifacts.create({ filmId: F.id, nodeId: N.id, kind, model, prompt: 'p', params: { ...params, elapsedMs: secs * 1000 } })
    artifacts.patch(a.id, { status: 'completed', path: 'x', points: 0 })
  }
  const many = (kind: 'image' | 'video', model: string, params: Record<string, unknown>, around: number, n = 6) => {
    for (let i = 0; i < n; i++) done(kind, model, params, around - 10 + i * 4)
  }
  // 视频：同一个模型，4 秒 / 15 秒 / 480p 各一批
  many('video', 'mx', { resolution: '768p', durationSeconds: 4 }, 160)
  many('video', 'mx', { resolution: '768P', durationSeconds: 15 }, 400)
  many('video', 'mx', { resolution: '480p', durationSeconds: 4 }, 120)
  // 图片：2K 横竖各三张算一档，4K 另一档
  for (let i = 0; i < 3; i++) { done('image', 'img', { size: '2048x1152', quality: 'high' }, 58 + i); done('image', 'img', { size: '1152x2048', quality: 'high' }, 61 + i) }
  many('image', 'img', { size: '3840x2160', quality: 'high' }, 120)
  // 样本不够的模型（只有 2 条）
  for (let i = 0; i < 2; i++) done('video', 'rare', { resolution: '720p', durationSeconds: 5 }, 100)
  // 同一张卡反复抽的那组参数：3 条，其中一条 20 分钟（10-15 用户那张 Seedance 2.5）
  for (const s of [390, 491, 1237]) done('video', 'sd', { resolution: '480p', durationSeconds: 18 }, s)
  // 同模型两条渠道：一快一慢
  for (let i = 0; i < 3; i++) { done('video', 'chv', { resolution: '720p', durationSeconds: 5, videoChannel: 'fast' }, 100 + i); done('video', 'chv', { resolution: '720p', durationSeconds: 5, videoChannel: 'slow' }, 300 + i) }
  // ffmpeg 不算
  many('video', 'ffmpeg', { resolution: '768p', durationSeconds: 4 }, 3)

  const v15 = etaFor('video', 'mx', { resolution: '768p', durationSeconds: 15 })!
  assert.ok(Math.abs(v15.secs - 400) <= 4 && v15.lo <= v15.secs && v15.secs <= v15.hi && v15.basis.includes('768p、15 秒'), '同模型同分辨率同秒数：取那一批（不被 4 秒那批拉低）：' + JSON.stringify(v15))
  const v4 = etaFor('video', 'mx', { resolution: '768p', durationSeconds: 4 })!
  assert.ok(Math.abs(v4.secs - 160) <= 4, '4 秒那批：' + JSON.stringify(v4))
  const v480 = etaFor('video', 'mx', { resolution: '480p', durationSeconds: 4 })!
  assert.ok(Math.abs(v480.secs - 120) <= 4 && v480.basis.includes('480p'), '分辨率分开：480p 不跟 768p 混：' + JSON.stringify(v480))
  const v10 = etaFor('video', 'mx', { resolution: '768p', durationSeconds: 10 })!
  assert.ok(Math.abs(v10.secs - (160 + (400 - 160) / 11 * 6)) <= 6 && v10.basis.includes('按时长推算') && v10.lo < v10.secs && v10.hi > v10.secs,
    '没跑过的 10 秒：按 4 秒 / 15 秒那条线推（约 291）、带区间：' + JSON.stringify(v10))
  const v1080 = etaFor('video', 'mx', { resolution: '1080p', durationSeconds: 15 })!
  assert.ok(v1080 && v1080.basis.includes('这个分辨率样本不够'), '没跑过的分辨率：退到不分分辨率那条线：' + JSON.stringify(v1080))
  const i2 = etaFor('image', 'img', { size: '1152x2048', quality: 'high' })!
  assert.ok(i2.n === 6 && Math.abs(i2.secs - 61) <= 3, '图片横竖同一档（2K）：' + JSON.stringify(i2))
  const i4 = etaFor('image', 'img', { size: '3840x2160', quality: 'high' })!
  assert.ok(Math.abs(i4.secs - 120) <= 4, '4K 另一档：' + JSON.stringify(i4))
  const iq = etaFor('image', 'img', { size: '2048x1152', quality: 'low' })!
  assert.ok(iq.basis.includes('没有同参数'), '没见过的质量档：只看模型、说明参数不同：' + JSON.stringify(iq))
  assert.equal(etaFor('video', 'rare', { resolution: '720p', durationSeconds: 5 }), null, '同参数不到 3 条、模型也不到 5 条：不估')
  const sd = etaFor('video', 'sd', { resolution: '480p', durationSeconds: 18 })!
  assert.ok(sd.secs === 491 && sd.lo === 390 && sd.hi === 1237 && sd.n === 3 && sd.basis.includes('480p、18 秒'), '同参数 3 条就用、区间放宽到最快–最慢：' + JSON.stringify(sd))
  const fast = etaFor('video', 'chv', { resolution: '720p', durationSeconds: 5, videoChannel: 'fast' })!
  const slow = etaFor('video', 'chv', { resolution: '720p', durationSeconds: 5, videoChannel: 'slow' })!
  assert.ok(Math.abs(fast.secs - 101) <= 1 && Math.abs(slow.secs - 301) <= 1 && fast.basis.includes('同渠道'), '视频按渠道分开：' + JSON.stringify({ fast, slow }))
  assert.equal(etaFor('video', 'ffmpeg', { resolution: '768p', durationSeconds: 4 }), null, 'ffmpeg 不估')

  // 卡上那句话：拿 canvas.ts 里真的 tickGen + genSpan 跑
  const src = readFileSync('src/web/canvas.ts', 'utf8')
  const pick = (from: string, to: string) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b) }
  const code = pick('function genDur(secs)', '/**\n * 每条产物的显示态') + pick('function tickGen()', '/** 幂等点火')
  const line = (p: Record<string, unknown>) => {
    const labels = new Map<string, any>()
    const el = { dataset: { art: 't' }, querySelector: (s: string) => { if (!labels.has(s)) labels.set(s, { textContent: '', style: {}, title: '' }); return labels.get(s) } }
    const ctx = createContext({ document: { querySelectorAll: () => [el] }, data: { progress: { t: p } }, genShown: new Map(), Date, clearInterval: () => {}, genTimer: null })
    new Script(code + ';tickGen()').runInContext(ctx)
    return { eta: labels.get('.n-eta').textContent as string, pct: labels.get('.n-pct').textContent as string, title: labels.get('.n-eta').title as string }
  }
  const at = (ran: number, extra: Record<string, unknown> = {}) => line({ startedAt: Date.now() - ran * 1000, etaSecs: 160, etaLo: 140, etaHi: 200, etaFrom: '按近 3 天 6 条同模型、768p、4 秒的任务估', pct: null, ...extra })
  assert.equal(at(30).eta, '约还需 2–3 分钟', '跑了 30 秒：区间 110–170 秒')
  assert.equal(at(100).eta, '约还需 1–2 分钟', '跑了 100 秒：区间 40–100 秒，上沿过一分钟就按分钟写')
  assert.equal(at(150).eta, '约还需 50 秒内', '过了下沿：只说上沿以内')
  assert.equal(at(170).eta, '约还需 30 秒内', '过了中位数（原来这儿就开始说「比平常久」）')
  assert.ok(at(250).eta.startsWith('已跑 4 分 10 秒，比平常久'), '过了上沿才说比平常久：' + at(250).eta)
  assert.equal(at(30).title, '按近 3 天 6 条同模型、768p、4 秒的任务估', 'title 写来源')
  // 上游报到 80%：区间收窄到几乎一个点
  const late = at(120, { pct: 80, steps: 4 })
  assert.ok(late.eta === '约还需 25–40 秒' && Math.abs(parseInt(late.pct) - 80) <= 2, '上游 80%：按反推收窄到 25–40 秒（没上游时这一刻是 20–80 秒）：' + JSON.stringify(late))
  // 上游只报过两个中间值（12 → 50）：不拿 50% 推总时长，按历史走（原来三分钟就 90% 多）
  const coarse = line({ startedAt: Date.now() - 170 * 1000, etaSecs: 491, etaLo: 390, etaHi: 1237, etaFrom: 'x', pct: 50, steps: 2 })
  assert.ok(coarse.pct === '35%' && coarse.eta === '约还需 4–18 分钟' && coarse.title.includes('上游此刻报 50%'), '上游只跳两档：按历史 35%、约还需 4–18 分钟：' + JSON.stringify(coarse))
  const coarse2 = line({ startedAt: Date.now() - 455 * 1000, etaSecs: 491, etaLo: 390, etaHi: 1237, etaFrom: 'x', pct: 50, steps: 2 })
  assert.ok(coarse2.pct === '93%' && coarse2.eta === '约还需 14 分钟内', '截图那一刻（7 分 35 秒）：93%、约还需 14 分钟内，不再「比平常久」：' + JSON.stringify(coarse2))
  console.log('✓ 估时：同参数 3 条就用（区间最快–最慢）、视频按渠道分开、上游只跳两三档时不拿它推；视频按分辨率 × 秒数分开、冷门秒数按线推、没见过的分辨率退到不分分辨率、图片横竖同档、4K 另算、样本不够不估；' +
    '卡上「约还需 2–3 分钟 / 1–2 分钟 / 50 秒内」、过上沿才「比平常久」、上游报得多就收窄')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
