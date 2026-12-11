/**
 * 本机预演：一份假数据 + 一个假会话，专门用来截图看界面。
 *
 * 为什么不直接对着公网截：公网那份是**真数据**，改界面的验证不该拿用户的片子当样本；
 * 而且它和本机共用 `data/`，两个进程一起写库迟早撞上。
 * 这里整份数据都在 `data/.stage/`，跑完删掉，生产库一个字节都不动。
 *
 *   node --env-file-if-exists=.env scripts/stage.ts          # 建库，打印 cookie 和启动命令
 *   DATA_DIR=./data/.stage HOST=127.0.0.1 PORT=8899 node --env-file-if-exists=.env src/server.ts
 *
 * `--env-file` 不会覆盖已经设好的环境变量，所以上面那行的 DATA_DIR/HOST/PORT 盖得住 .env 里的。
 */
import { rmSync } from 'node:fs'

process.env.DATA_DIR = './data/.stage'
rmSync('./data/.stage', { recursive: true, force: true })

const { assets, films, nodes, sessions, shots, tokens, users } = await import('../src/db/index.ts')

// 假所有者：fresh 库里还没有 owner，所以 username 对上就判成 owner，能看到全部按钮
const sub = 'stage-owner-sub'
users.upsert({ sub, username: 'stage', name: '预演账号', picture: '' }, 'stage')
const sid = sessions.create(sub)

/**
 * 两个普通成员，各自一部片一个资产 —— 隔离要能验，就得有「别人的东西」可以去撞。
 * 顺手各发一条令牌：Bearer 那条路的全部验证都对着他们跑，不动 owner。
 */
const members = ['a', 'b'].map((k) => {
  const s = `stage-member-${k}`
  users.upsert({ sub: s, username: `member${k}`, name: `成员${k.toUpperCase()}`, picture: '' }, 'stage')
  users.addCredits(s, 50)
  const asset = assets.create({ kind: 'character', name: `${k.toUpperCase()}的角色`, description: '隔离测试用', ownerSub: s })
  const f = films.create({ title: `${k.toUpperCase()}的片`, logline: '隔离测试用', ownerSub: s })
  shots.create(f.id, { plotDescription: '一个镜头', durationSeconds: 5 })
  nodes.create(f.id, { type: 'script', name: `${k.toUpperCase()}的脚本`, params: { content: '一个镜头' } })
  return { sub: s, sid: sessions.create(s), token: tokens.issue(s).id, filmId: f.id, assetId: asset.id }
})

const lin = assets.create({ kind: 'character', name: '林夏', description: '女主角，短发' })
assets.create({ kind: 'character', name: '橘猫', description: '另一部片子的角色，本片不该看到它' })

const film = films.create({ title: '预演片', logline: '只为看界面用的假数据' })
for (const [i, plot] of ['雨里等车', '车没来', '转身走了'].entries()) {
  shots.create(film.id, {
    plotDescription: plot,
    durationSeconds: 5,
    shotSize: '中景',
    characterIds: i === 0 ? [lin.id] : [],
  })
}
nodes.create(film.id, {
  type: 'script', name: '预演脚本',
  params: { content: '雨里等车，车没来，主角转身离开。' },
})

console.log(`cookie: pop_sid=${sid}`)
console.log(`影片: ${film.id}  节点: ${(await import('../src/db/index.ts')).nodes.count(film.id)}`)
for (const m of members) {
  console.log(`${m.sub}  cookie=${m.sid}  token=${m.token}  film=${m.filmId}  asset=${m.assetId}`)
}
console.log(`\nDATA_DIR=./data/.stage HOST=127.0.0.1 PORT=8899 node --env-file-if-exists=.env src/server.ts`)
