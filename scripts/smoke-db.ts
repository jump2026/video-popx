/** 数据层 + 组装器冒烟测试。不碰网关，不花点数。 */
import { rmSync } from 'node:fs'

// 用独立的测试库，别污染真实数据。config 在模块加载时就固化 dataDir，所以必须先设环境变量再动态导入。
process.env.DATA_DIR = './data/.smoke'
rmSync('./data/.smoke', { recursive: true, force: true })

const { config, paths } = await import('../src/config.ts')
const { assets, films, shots, artifacts, nodes, shotsWithArtifacts } = await import('../src/db/index.ts')
const { assembleImagePrompt, assembleVideoPrompt } = await import('../src/domain/assembler.ts')

const ok = (label: string, cond: boolean, detail?: unknown) => {
  console.log(`${cond ? '✓' : '✗'} ${label}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}`)
  if (!cond) process.exitCode = 1
}

console.log(`数据目录: ${config.dataDir}\n`)

// ---- 资产
const lin = assets.create({
  kind: 'character',
  name: '林夏',
  description: '28岁女性，齐肩黑发微卷，米色针织开衫，左手腕一条细银链，眼下有淡淡青影',
  refImages: ['assets/lin-1.png', 'assets/lin-2.png'],
})
const cafe = assets.create({
  kind: 'location',
  name: '深夜咖啡馆',
  description: '狭长的临街咖啡馆，木质吧台，窗外霓虹招牌，雨夜',
  refImages: ['assets/cafe.png'],
})
const style = assets.create({
  kind: 'style',
  name: '王家卫式',
  description: '35mm 胶片颗粒，霓虹青红对比，浅景深，手持轻微晃动',
})
ok('资产创建', assets.list().length === 3, assets.list().map((a) => a.name))
ok('按类型筛选', assets.list('character').length === 1)
ok('参考图 JSON 往返', assets.get(lin.id)?.refImages.length === 2)

// ---- 影片
const film = films.create({ title: '雨夜', logline: '一个人在雨夜等一个不会来的人', styleAssetId: style.id })
ok('影片默认模型', film.imageModel === 'gemini-3-pro-image' && film.finalVideoModel === 'doubao-seedance-2-0-260128')
ok('影片默认画质', film.imageQuality === '2K' && film.aspectRatio === '16:9')
ok('按标题解析', films.resolve('雨夜')?.id === film.id)
ok('按 id 解析', films.resolve(film.id)?.id === film.id)

// ---- 分镜
const s1 = shots.create(film.id, {
  plotDescription: '林夏推门进店，收伞，抖落雨水',
  shotSize: '中景',
  characterAction: '推门，侧身收伞，抖水珠',
  emotion: '疲惫但克制，嘴角未松',
  sceneTags: '门口，玻璃门倒映霓虹',
  lightingAndAtmosphere: '门外霓虹青蓝为主光，室内暖黄吧台灯为补光，冷暖对冲',
  audioEffects: '雨声，门铃叮当',
  characterIds: [lin.id],
  locationId: cafe.id,
  durationSeconds: 5,
})
const s2 = shots.create(film.id, {
  plotDescription: '她坐在靠窗位置，看着门口',
  shotSize: '特写',
  characterAction: '手指摩挲杯沿',
  emotion: '等待中的焦虑，眼神反复扫向门口',
  lightingAndAtmosphere: '门外霓虹青蓝为主光，室内暖黄吧台灯为补光，冷暖对冲',
  dialogue: '（低声）再等十分钟。',
  characterIds: [lin.id],
  locationId: cafe.id,
})
const s3 = shots.create(film.id, { plotDescription: '空椅子，雨敲窗', shotSize: '空镜', locationId: cafe.id })

ok('镜号自增', [s1.shotNumber, s2.shotNumber, s3.shotNumber].join(',') === '1,2,3')
ok('按镜号查', shots.byNumber(film.id, 2)?.id === s2.id)
ok('角色引用往返', shots.get(s1.id)?.characterIds[0] === lin.id)

// ---- 组装器
const img1 = assembleImagePrompt(shots.get(s1.id)!, film)
console.log('\n--- 第 1 镜 静帧提示词 ---')
console.log(img1.prompt)
console.log('参考图:', img1.referenceImages)
ok('角色只按名称引用，不重复展开长描述', img1.prompt.includes('【角色】林夏') && !img1.prompt.includes('齐肩黑发微卷'))
ok('场景只按名称引用，不重复展开长描述', img1.prompt.includes('【场景】深夜咖啡馆') && !img1.prompt.includes('木质吧台'))
ok('风格只按名称引用，不重复展开长描述', img1.prompt.includes('【视觉风格】王家卫式') && !img1.prompt.includes('35mm 胶片颗粒'))
ok('参考图路径已转绝对', img1.referenceImages.every((p) => p.startsWith('/')) && img1.referenceImages.length === 3)
ok('用到的资产被记录', img1.usedAssets.length === 3)

const vid2 = assembleVideoPrompt(shots.get(s2.id)!, film)
console.log('\n--- 第 2 镜 运动提示词 ---')
console.log(vid2.prompt)
ok('运动提示词不复述外貌', !vid2.prompt.includes('齐肩黑发微卷'))
ok('台词进入运动提示词', vid2.prompt.includes('再等十分钟'))
ok('有台词则需要音频', vid2.needsAudio === true)
ok('空镜无台词不需音频', assembleVideoPrompt(shots.get(s3.id)!, film).needsAudio === false)

// 改一次角色设定，所有引用它的镜头下次组装自动跟着变
assets.update(lin.id, { description: '28岁女性，齐肩黑发微卷，深绿色风衣，左手腕一条细银链' })
ok('资产描述改动不污染逐镜提示词', !assembleImagePrompt(shots.get(s1.id)!, film).prompt.includes('深绿色风衣'))

// ---- 产物版本
const a1 = artifacts.create({ shotId: s1.id, filmId: film.id, kind: 'image', model: 'gemini-3-pro-image', prompt: img1.prompt, params: { size: '1920x1088' } })
const a2 = artifacts.create({ shotId: s1.id, filmId: film.id, kind: 'image', model: 'gemini-3-pro-image', prompt: img1.prompt, params: {} })
ok('重抽产生新版本号', a1.variant === 1 && a2.variant === 2)

const v1 = artifacts.create({ shotId: s1.id, filmId: film.id, kind: 'video', tier: 'draft', model: 'veo-3.1-lite-generate-preview', prompt: 'x', params: {} })
ok('不同 kind/tier 版本号独立', v1.variant === 1)

artifacts.patch(a1.id, { status: 'completed', jobId: 'job-a1', path: 'films/x/1-image-1.png', points: 2 })
artifacts.patch(a2.id, { status: 'completed', jobId: 'job-a2', path: 'films/x/1-image-2.png', points: 2 })
artifacts.patch(v1.id, { status: 'completed', jobId: 'job-v1', path: 'films/x/1-draft-1.mp4', points: 8 })

ok('未选中时退回最新成功版', artifacts.selected(s1.id, 'image', null)?.id === a2.id)
artifacts.select(a1.id)
ok('显式选中生效', artifacts.selected(s1.id, 'image', null)?.id === a1.id)
ok('同组其余版本取消选中', artifacts.get(a2.id)?.selected === false && artifacts.get(a1.id)?.selected === true)

// ---- 画布上没绑镜头的节点，产物只挂在节点自己身上
const free = nodes.create(film.id, { type: 'image', name: '游离出图' })
const n1 = artifacts.create({ nodeId: free.id, filmId: film.id, kind: 'image', model: 'm', prompt: 'p', params: {} })
const n2 = artifacts.create({ nodeId: free.id, filmId: film.id, kind: 'image', model: 'm', prompt: 'p', params: {} })
ok('节点产物独立编版本号', n1.variant === 1 && n2.variant === 2)
artifacts.patch(n1.id, { status: 'completed', jobId: 'job-n1', path: 'films/x/n1.png', points: 2 })
artifacts.patch(n2.id, { status: 'completed', jobId: 'job-n2', path: 'films/x/n2.png', points: 2 })
ok('按节点查最新成功版', artifacts.selectedForNode(free.id, 'image', null)?.id === n2.id)
artifacts.select(n1.id)
ok('选中只在本节点内生效',
  artifacts.selectedForNode(free.id, 'image', null)?.id === n1.id &&
  // 关键：不能把同一部片里绑镜头的那批一起取消选中
  artifacts.get(a1.id)?.selected === true)
ok('节点产物不串进分镜表', shotsWithArtifacts(film.id).every((s) => !s.variants.some((v) => v.id === n1.id)))
nodes.remove(free.id)
ok('节点删了产物还在（只是没了归属）',
  artifacts.get(n1.id)?.nodeId === null && artifacts.get(n1.id)?.status === 'completed')

const failed = artifacts.create({ shotId: s2.id, filmId: film.id, kind: 'image', model: 'm', prompt: 'p', params: {} })
artifacts.patch(failed.id, { status: 'failed', jobId: 'job-f', error: '内容审核未通过' })
ok('失败产物不被采用', artifacts.selected(s2.id, 'image', null) === null)

const running = artifacts.create({ shotId: s3.id, filmId: film.id, kind: 'video', tier: 'final', model: 'm', prompt: 'p', params: {} })
artifacts.patch(running.id, { status: 'running', jobId: 'job-r' })
ok('未完成任务可恢复', artifacts.unfinished().map((a) => a.jobId).join(',') === 'job-r')

// 画布节点跑出来的图也是这部片花的钱，一并进账
const spend = artifacts.spend(film.id)
ok('花费按真实扣点汇总', spend.points === 16 && spend.images === 4 && spend.videos === 1, spend)

const table = shotsWithArtifacts(film.id)
ok('分镜表视图', table.length === 3 && table[0]!.image?.id === a1.id && table[0]!.draft?.id === v1.id)
ok('变体列表完整', table[0]!.variants.length === 3)

// ---- 级联删除
shots.remove(s2.id)
shots.renumber(film.id)
ok('删除后重排镜号', shots.list(film.id).map((s) => s.shotNumber).join(',') === '1,2')
ok('产物随分镜级联删除', artifacts.get(failed.id) === null)

films.remove(film.id)
ok('软删影片后用户入口不可解析', films.resolve(film.id) === null)
ok('软删影片永久保留分镜与产物', shots.list(film.id).length === 2 && artifacts.get(a1.id) !== null)
ok('资产不随影片删除', assets.list().length === 3)

console.log(`\n${process.exitCode ? '有失败项' : '全部通过'}  db=${paths.db()}`)
