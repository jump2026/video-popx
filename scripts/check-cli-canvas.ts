/**
 * `pop node` / `pop edge` 那一族的闸 —— **CLI 是唯一没人替我们跑一遍的入口**。
 *
 * 另外两个入口都有闸盯着：画布 Agent 的工具表走 `check-tools.ts`（真发一次带全部
 * 工具的请求），HTTP 面走 `check-boot.ts`（真起一次服务打四条路由）。
 * CLI 一条都没有 —— 而它的参数解析是 `strict: true` 的 `parseArgs`，
 * 少声明一个选项就是**运行时**抛错，`tsc` 一个字都看不见（`--set` / `--wire`
 * 这一族全是这一轮新声明的）。同一类还有 `TWO_WORD`：忘了把 `node` 加进去，
 * `pop node ls` 会被拆成 `command = 'node'` 掉进 default 印帮助，
 * 而那看着跟「命令不存在」一模一样。
 *
 * **它开的是一个全新的空库**（`/tmp/popxtv-clicheck`，每次跑之前清掉），
 * 一个点数都不花：整条链路只走 `applyOps`，没有一句下单。
 * `pop node run` 只验不花钱的拒绝（便签不用跑）—— 09-25 起它不报价直接跑，闸里不碰下单那一半。
 *
 *   node scripts/check-cli-canvas.ts
 */
import { spawnSync } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const DIR = '/tmp/popxtv-clicheck'
const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url))

await rm(DIR, { recursive: true, force: true })

let bad = 0
const fail = (what: string, detail: string) => {
  bad++
  console.log(`  ✗ ${what}\n    ${detail.split('\n').join('\n    ')}`)
}

/** 跑一条 pop 命令。回 stdout + stderr + 退出码，不抛 */
function pop(...argv: string[]): { code: number; out: string; err: string } {
  const r = spawnSync(process.execPath, [CLI, ...argv], {
    encoding: 'utf8',
    env: { ...process.env, DATA_DIR: DIR },
  })
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' }
}

/** 该成的。回 stdout；失败就记一笔并回空串，后面的断言自然跟着红 */
function ok(what: string, ...argv: string[]): string {
  const r = pop(...argv)
  if (r.code !== 0) fail(`${what}（pop ${argv.join(' ')}）`, r.err || r.out)
  return r.out
}

/**
 * 该失败的。**这一半比上面那一半值钱** —— 一条本该被拦下的命令悄悄成功了，
 * 从输出上跟「成功了」长得一样，只有断言退出码才分得开。
 * 还要顺带看错误里有没有那句该说的话：报了错但报的是另一件事，等于没拦对地方。
 */
function no(what: string, want: string, ...argv: string[]) {
  const r = pop(...argv)
  if (r.code === 0) return fail(`${what} 竟然成功了（pop ${argv.join(' ')}）`, r.out)
  const said = r.err + r.out
  if (!said.includes(want)) fail(`${what} 拦下了，但说的不是那件事`, `要提到「${want}」，实际：${said.trim()}`)
}

const j = <T>(s: string, what: string): T | null => {
  try {
    return JSON.parse(s) as T
  } catch {
    fail(`${what} 的 --json 不是 JSON`, s.slice(0, 300))
    return null
  }
}

console.log('建片 + 画布目录')
const film = j<{ id: string }>(ok('建片', 'film', 'new', '--title', '闸测片', '--json'), '建片')
const filmId = film?.id ?? ''
if (!filmId) {
  console.log('\n✗ 连片都没建起来，后面不用跑了')
  process.exit(1)
}
// 刚建的片没有分镜，`ensureGraph` 按设计**不铺**任何节点（seedGraph 只在有分镜时跑），
// 所以这儿要的是「有 nodes 这个数组」，不是「里面有东西」—— 断言成非空就是把正常当故障
const ls0 = j<{ nodes: unknown[]; edges: unknown[] }>(ok('画布目录', 'node', 'ls', filmId, '--json'), '画布目录')
if (ls0 && !Array.isArray(ls0.nodes)) fail('node ls 没给出 nodes 数组', JSON.stringify(ls0).slice(0, 200))

console.log('建卡 / 连线 / 落点')
type Added = { node: { id: string; name: string; x: number } }
const note = j<Added>(
  ok('建文本卡', 'node', 'add', filmId, '--type', 'text', '--name', '便签', '--set', 'text=雨夜的街', '--json'),
  '建文本卡',
)
const shot = j<Added>(
  ok('建图片卡并连线', 'node', 'add', filmId, '--type', 'image', '--name', '出图', '--wire', '便签', '--json'),
  '建图片卡',
)
if (note && shot) {
  // --wire 的边跟节点在同一批里发，所以落点应当锚在上游右边，而不是被兜到整张图的最右缘
  if (!(shot.node.x > note.node.x)) {
    fail('--wire 建的卡没落在上游右边', `便签 x=${note.node.x}，出图 x=${shot.node.x}`)
  }
}
const edgeLs = j<{ id: string; sourceId: string; targetId: string }[]>(
  ok('连线目录', 'edge', 'ls', filmId, '--json'), '连线目录',
)
const wired = edgeLs?.find((e) => e.sourceId === note?.node.id && e.targetId === shot?.node.id)
if (!wired) fail('--wire 那条边没建出来', `edge ls 里找不到 便签 → 出图`)

console.log('按名字 / id 前缀找卡')
if (shot) {
  const byPrefix = ok('按 id 前缀找', 'node', 'show', shot.node.id.slice(0, 8), '--json')
  if (!byPrefix.includes(shot.node.id)) fail('按 id 前缀找错了人', byPrefix.slice(0, 200))
}
no('找不着的卡', '找不到节点', 'node', 'show', 'zzzznope')

console.log('{{Node …}} 那道闸')
/*
 * 查的是 `params.prompt` 那一格 —— `checkMentions` 只看它，别拿文本卡的 `text` 来验：
 * 那一格里的 `{{Node …}}` 本来就不该被拦（它不是提示词），拿它当用例会验出一条假的绿。
 */
ok('指认连过线的上游', 'node', 'set', shot?.node.id ?? '', '--set', 'prompt={{Node "便签"}} 的雨夜')
// 另起一张谁都没连的图片卡：同一句提示词这次该整批退回，一个字都不该写进去
const lone = j<Added>(
  ok('建一张没连线的卡', 'node', 'add', filmId, '--type', 'image', '--name', '孤卡', '--json'),
  '建一张没连线的卡',
)
no('指认没连线的卡', '孤卡', 'node', 'set', lone?.node.id ?? '', '--set', 'prompt={{Node "便签"}} 的雨夜')
const after = j<{ node: { params: Record<string, unknown> } }>(
  ok('退回之后', 'node', 'show', lone?.node.id ?? '', '--json'), '退回之后',
)
if (after && after.node.params.prompt) fail('整批退回了，提示词却写进去了', String(after.node.params.prompt))

console.log('参数校验 / 类型校验')
no('瞎编的参数键', '没有参数', 'node', 'set', shot?.node.id ?? '', '--set', 'nosuchkey=1')
no('瞎编的节点类型', '没有「nosuch」这种节点', 'node', 'add', filmId, '--type', 'nosuch')
no('--set 少了等号', '键=值', 'node', 'set', shot?.node.id ?? '', '--set', 'prompt')
no('没说要改什么', '没说要改什么', 'node', 'set', shot?.node.id ?? '')

/*
 * 原来这儿测「不加 --yes 只报价」。09-25 起 CLI 改成「不报价、直接跑、出完报实扣」（SKILL.md 那条），
 * 这一步就成了真下单 —— 10-11 补了一句要求复测时它真跑了一发文本卡（几分钱）；要是图片卡就是真扣点。
 * 所以闸里不再碰会下单的那一半，只验一个不花钱的拒绝：「要求」空着的文本卡是便签，run 直说不用跑。
 */
console.log('跑卡前的拒绝（不下单，一个点都不花）')
// 这一张不下单、退出码 0，拒绝原因写在输出里
const refuse = ok('便签不用跑', 'node', 'run', note?.node.id ?? '')
if (!refuse.includes('不用跑')) fail('便签没说不用跑', refuse)
if (refuse.includes('✓ 跑完')) fail('便签竟然跑了', refuse)

console.log('分组归属（--parent）')
const grp = j<Added>(ok('建组', 'node', 'add', filmId, '--type', 'group', '--name', '第一场', '--json'), '建组')
const inside = j<{ node: { id: string; parentId: string | null } }>(
  ok('建在组里', 'node', 'add', filmId, '--type', 'image', '--name', '组内卡', '--parent', '第一场', '--json'),
  '建在组里',
)
if (inside && inside.node.parentId !== grp?.node.id) {
  fail('--parent 没把卡放进组', `要 ${grp?.node.id}，实际 ${inside?.node.parentId}`)
}
// `--parent=` 是「放出来」。空串按真值判会被当成「没写」，那条命令就会静静地什么都不做
ok('放出来', 'node', 'set', inside?.node.id ?? '', '--parent=')
const freed = j<{ node: { parentId: string | null } }>(
  ok('放出来之后', 'node', 'show', inside?.node.id ?? '', '--json'), '放出来之后',
)
if (freed && freed.node.parentId) fail('--parent= 没把卡放出来', String(freed.node.parentId))

console.log('删边 / 删卡')
if (wired) {
  no('删一条不存在的边', '找不到边', 'edge', 'rm', 'ffffffff-0000-0000-0000-000000000000')
  ok('删边', 'edge', 'rm', wired.id)
  const after = j<unknown[]>(ok('连线目录', 'edge', 'ls', filmId, '--json'), '连线目录')
  if (after?.some((e) => (e as { id: string }).id === wired.id)) fail('边没删掉', wired.id)
}
if (shot) {
  ok('删卡', 'node', 'rm', shot.node.id)
  no('删完就找不着了', '找不到节点', 'node', 'show', shot.node.id)
}

console.log('在途单闸（伪造一条挂着 jobId 的产物，不下单）')
/*
 * 这一段验的是 `runNode` 里那道**查库的**在途闸（`inFlightOrder`，2026-08-25 补）。
 * 内存里的 `runningNodes` 在这儿天然是空的 —— 每条 pop 都是新进程 ——
 * 所以能跑到这儿就说明拦它的确实是库里那行，不是进程内那道。
 *
 * 伪造产物用的是**另起一个进程**（`node -e` 带同一个 DATA_DIR）而不是在本文件里
 * `import` db：`src/db/index.ts` 顶层就按 `config.dataDir` 打开真库，
 * 而这个脚本自己是拿默认 DATA_DIR 起的 —— 直接 import 等于往**生产库**里写一条假产物。
 *
 * 全程一个点都不花：只写一行 artifacts，没有任何一句发往网关。
 */
const flightCard = j<Added>(
  ok('建一张在途卡', 'node', 'add', filmId, '--type', 'image', '--name', '在途卡', '--set', 'prompt=x', '--json'),
  '建一张在途卡',
)
if (flightCard) {
  const seed = spawnSync(
    process.execPath,
    ['--input-type=module', '-e',
      `import { artifacts } from ${JSON.stringify(fileURLToPath(new URL('../src/db/index.ts', import.meta.url)))}
` +
      `const a = artifacts.create({ nodeId: ${JSON.stringify(flightCard.node.id)}, kind: 'image', model: 'x', prompt: 'x', params: {} })
` +
      `artifacts.patch(a.id, { jobId: 'JOB-FAKE-1', status: 'running' })
`],
    { encoding: 'utf8', env: { ...process.env, DATA_DIR: DIR } },
  )
  if (seed.status !== 0) fail('伪造在途产物没成', seed.stderr || seed.stdout)
  else {
    // 带 --yes 也不会花钱：闸在下单**之前**抛，这正是要验的那件事
    no('在途时重跑', '上一单还在网关那边跑', 'node', 'run', flightCard.node.id, '--yes')
    const still = pop('node', 'run', flightCard.node.id, '--yes')
    if (still.out.includes('✓ 跑完')) fail('在途闸没拦住，真下单了', still.out)
  }
}

console.log('整理 / 类型清单')
ok('整理画布', 'node', 'tidy', filmId)
const types = ok('节点类型清单', 'node', 'types', '--json')
if (!types.includes('"image"')) fail('类型清单里没有 image', types.slice(0, 200))
ok('单个类型', 'node', 'types', 'image')

console.log(bad ? `\n✗ ${bad} 条不对` : '\n✓ pop 的画布那一族都通')
process.exit(bad ? 1 : 0)
