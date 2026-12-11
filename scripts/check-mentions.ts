/**
 * 提示词令牌解析的闸。**每轮跟另外三个闸一起跑。**
 *
 * 为什么单挑这一段来测：`resolveMentions` 是全仓**出错代价最高**的一段纯函数。
 * 它错一位，用户那句「把图 2 的外套换成风衣」改的是另一张图 —— 而错法是**静悄悄**的：
 * 提示词框里看着一切正常，网关照常返回一张漂亮的图，几十块钱花掉了才看见改错了对象。
 * `tsc` 拦不住（编号是运行时数据），起服务也拦不住（不真下一单看不出来）。
 *
 * 它同时是全仓**最好测**的一段：`resolveMentions` / `slotsOf` 是普通导出、
 * 不碰 db、不碰网络、不抛异常（该拦的事情作为 `errors` 数据回给调用方）。
 * 所以这儿不像 `check-agt-chips.ts` 那样要拉 Chromium —— 直接 import 就能跑。
 *
 * 盖的是两件事：
 *
 * 1. **2026-08-20 新加的 `{{Node "名字"}}` / `{{Node <id>}}`**，判定表六种情形全覆盖。
 *    这一支的核心是「说不清指哪一条就拒绝」，所以每一条拒绝都验 `errors` 非空，
 *    而且验错误话里带着**下一步该干嘛**（重名给 id、漏引号给正确写法）。
 * 2. **回归**：`{{Image N}}` 那套按边序的老行为**一个字都没变**、`{{CameraPreset 1}}`
 *    没变、`MENTION_ANY` 兜底没变。新令牌插在老那两遍前面（顺序约束写在
 *    `MENTION_NODE_RE` 头上），插错位置最先坏的就是这三条。
 *
 * 还有一条不写在表里、对每一行都成立的**不变量**：出口里绝不能剩花括号。
 * 这是 `mentions.ts` 存在的全部理由 —— 花括号进了模型，画面里就可能真的写着「Image 2」。
 * 就算调用方忘了看 `errors`，也不该让花括号出门。
 */
import {
  CANVAS_WORLD, hasMentions, mentionTokens, repairUnambiguousNodeMentionNames, resolveMentions,
  SHOT_WORLD, slotsOf, stripMentions,
} from '../src/domain/mentions.ts'
import type { CameraPreset, MentionWorld, SlotGroup } from '../src/domain/mentions.ts'

/** 一条入边。`name` 是**真名**（没起名就是 null），`label` 是兜了底的显示名 —— 两个不能合并 */
interface Up {
  id: string
  name: string | null
  label: string
  file: string | null
}

const build = (ups: Up[], groups: SlotGroup[]) =>
  slotsOf(
    ups,
    groups,
    (u: Up) => u.file,
    (u: Up) => ({ id: u.id, name: u.name, label: u.label }),
  )

/*
 * 甲：没有重名的一副牌。`外景` 那条故意带首尾空格 —— `slotsOf` 会 trim，
 * 用户在画布上起名时多打一个空格是常事，不 trim 的话按名字永远指不着。
 *
 * 算出来是：@1 林夏→图 1 ｜ @2 剧本→不出附件 ｜ @3 出片→视频 1 ｜ @4 外景→图 2
 */
const A = build(
  [
    { id: 'n-lin', name: '林夏', label: '林夏', file: '/m/a.png' },
    { id: 'n-txt', name: '剧本', label: '剧本', file: null },
    { id: 'n-vid', name: null, label: '出片', file: '/m/d.mp4' },
    { id: 'n-bg', name: '  外景  ', label: '外景', file: '/m/b.png' },
  ],
  [
    { unit: '图', files: ['/m/a.png', '/m/b.png'] },
    { unit: '视频', files: ['/m/d.mp4'] },
  ],
)

/** 乙：甲再加一条也叫「林夏」的。重名那一支只能在这副牌上测 */
const B = build(
  [
    { id: 'n-lin', name: '林夏', label: '林夏', file: '/m/a.png' },
    { id: 'n-txt', name: '剧本', label: '剧本', file: null },
    { id: 'n-vid', name: null, label: '出片', file: '/m/d.mp4' },
    { id: 'n-bg', name: '外景', label: '外景', file: '/m/b.png' },
    { id: 'n-lin2', name: '林夏', label: '林夏', file: '/m/c.png' },
  ],
  [
    { unit: '图', files: ['/m/a.png', '/m/b.png', '/m/c.png'] },
    { unit: '视频', files: ['/m/d.mp4'] },
  ],
)

interface Case {
  name: string
  /** 进去的那句话 */
  src: string
  slots?: ReturnType<typeof build>
  presets?: CameraPreset[]
  /** 走哪条路的措辞。不写就是画布那套（默认值），于是老用例一个字都不用改 */
  world?: MentionWorld
  /** 出来该是什么 */
  out: string
  /** 该有几条 note（默认 0） */
  notes?: number
  /** 该有几条 error（默认 0）—— 非 0 就是「拦下不许跑」 */
  errors?: number
  /** 错误话里必须出现的片段。判的不只是「拦住了」，还有「有没有告诉人下一步干嘛」 */
  says?: string[]
  /**
   * 错误话里**不许**出现的片段。
   *
   * 有它是因为两条路的措辞是最容易悄悄漏的那种错：漏了照样「拦住了」、照样有话说，
   * 只是那句话对着这个读者是废话（叫分镜表的人去「拉一条线」）。
   * 只验 `says` 的话，两边共用一句含糊的话也能全绿。
   */
  nsays?: string[]
}

const CASES: Case[] = [
  // ── 一、按名字 / id 指认（判定表六种情形）──────────────────────
  { name: '名字唯一命中、会送出去', src: '画 {{Node "林夏"}} 的侧脸', out: '画 图 1 的侧脸' },
  { name: 'id 唯一命中、会送出去', src: '画 {{Node n-lin}} 的侧脸', out: '画 图 1 的侧脸' },
  { name: '名字带空格照样命中（slotsOf 会 trim）', src: '{{Node "外景"}}', out: '图 2' },
  { name: '视频按自己那份清单编号', src: '{{Node n-vid}}', out: '视频 1' },
  { name: '大小写都收（{{node …}}）', src: '{{node "林夏"}}', out: '图 1' },
  {
    name: '唯一命中但不出附件 → 不拒绝，写名字 + 一条 note',
    src: '按 {{Node "剧本"}} 来写',
    out: '按 剧本 来写',
    notes: 1,
  },
  {
    name: '重名 → 拒绝，报条数并指路 id',
    src: '{{Node "林夏"}}',
    slots: B,
    out: '林夏',
    errors: 1,
    says: ['2 个', '{{Node n-lin}}', '{{Node n-lin2}}'],
  },
  {
    name: '名字没连进来 → 拒绝，说先连线',
    src: '{{Node "路人甲"}}',
    out: '路人甲',
    errors: 1,
    says: ['先把它连进来', '「林夏」'],
  },
  {
    name: '漏了引号（写的是名字）→ 拒绝，把正确写法给出来',
    src: '{{Node 林夏}}',
    out: '林夏',
    errors: 1,
    says: ['少了双引号', '{{Node "林夏"}}'],
  },
  {
    name: '不带引号又不是 id → 拒绝，提示补引号',
    src: '{{Node zzz}}',
    out: 'zzz',
    errors: 1,
    says: ['双引号包起来'],
  },
  { name: '引号里是空的 → 拒绝', src: '{{Node ""}}', out: '', errors: 1, says: ['空的'] },
  {
    name: '两种指法混排，各归各的',
    src: '{{Node "林夏"}} 站在 {{Image 4}} 里',
    out: '图 1 站在 图 2 里',
  },

  // ── 二、回归：老行为一个字都不许变 ────────────────────────────
  { name: '回归 {{Image N}} 命中', src: '{{Image 1}}', out: '图 1' },
  { name: '回归 {{Image N}} 指着不出附件的那条', src: '{{Image 2}}', out: '剧本', notes: 1 },
  { name: '回归 {{Image N}} 指不着任何入边', src: '{{Image 9}}', out: '@9', notes: 1 },
  { name: '回归 令牌叫什么不决定它指哪条', src: '{{Mixed 3}}', out: '视频 1' },
  // `{{Video N}}` 2026-08-21 才认（`videoEdit2video` 换了一套做法之后，
  // 这一档每一单都图片混连，它从少见变成必经）。不认的时候它会被摘成裸文字
  // `Video 3` 送进模型 —— 而 skill.md 那张「三种写法」表里早就把它跟 `{{Audio 1}}`
  // 并排教出去了。这两条钉的就是「教了的那个写法真的接上了」。
  { name: '{{Video N}} 指着视频', src: '{{Video 3}}', out: '视频 1' },
  // 反方向也钉一次：种类名写 Video、位置上却是张图 → 照样按位置走。
  // 和上面 {{Mixed 3}} 那条是同一条规矩的两个方向，缺一个就看不出这是**有意**的。
  { name: '{{Video N}} 指着图，仍按位置', src: '{{Video 1}}', out: '图 1' },
  { name: '回归 不认识的种类 → 摘花括号留字', src: '{{Foo 1}}', out: 'Foo 1', notes: 1 },
  { name: '回归 MENTION_ANY 兜底（没空格的野写法）', src: '{{Panorama1}}', out: 'Panorama1', notes: 1 },
  { name: '回归 空花括号', src: '{{ }}', out: '', notes: 1 },
  {
    name: '回归 {{CameraPreset 1}} 有句子',
    src: '镜头 {{CameraPreset 1}}',
    presets: [{ prompt: 'slow push in' }],
    out: '镜头 slow push in',
  },
  {
    name: '回归 {{CameraPreset 1}} 只有名字没句子',
    src: '{{CameraPreset 1}}',
    presets: [{ name: '缓推' }],
    out: '缓推',
    notes: 1,
  },
  {
    name: '回归 {{CameraPreset N}} 指不着',
    src: '{{CameraPreset 3}}',
    presets: [{ prompt: 'x' }],
    out: '',
    notes: 1,
  },

  // ── 三、分镜表那条路：同一套令牌，换一套「读者够得着的判据」 ──────
  //
  // 2026-08-25 之前 `pipeline/generate.ts` 压根不调这一层，花括号原样进模型。
  // 接上之后最容易悄悄漂的不是翻译（那本来就是同一段代码），是**报错话**：
  // 画布那句「先把它连进来（画布上拉一条线）」对分镜表的读者是句废话 ——
  // 他手上没有线可拉，他该改的是 `characters` 那一栏，而那三个字一次都没出现。
  // 所以下面这几条钉的不是「拦住了没有」，是「拦住之后说的话他做不做得到」。
  {
    name: '分镜表 名字唯一命中 → 和画布同一个出口',
    src: '画 {{Node "林夏"}} 的侧脸',
    world: SHOT_WORLD,
    out: '画 图 1 的侧脸',
  },
  { name: '分镜表 {{Image N}} 老写法照样按位置走', src: '{{Image 4}}', world: SHOT_WORLD, out: '图 2' },
  {
    name: '分镜表 指不着 → 说的是「挂上去」和那三栏',
    src: '{{Node "路人甲"}}',
    world: SHOT_WORLD,
    out: '路人甲',
    errors: 1,
    says: ['先把它挂上去', 'characters', '这一镜挂着的是：'],
    nsays: ['连进', '画布', 'addEdge'],
  },
  {
    name: '分镜表 一样都没挂 → 说的是「一样素材都没挂上」',
    src: '{{Node "林夏"}}',
    slots: [],
    world: SHOT_WORLD,
    out: '林夏',
    errors: 1,
    says: ['这一镜现在一样素材都没挂上'],
    nsays: ['一条上游都没连进来'],
  },
  {
    name: '分镜表 重名 → 候选池换了称呼，指路 id 那半截没变',
    src: '{{Node "林夏"}}',
    slots: B,
    world: SHOT_WORLD,
    out: '林夏',
    errors: 1,
    says: ['这一镜挂着的素材里有 2 个', '{{Node n-lin2}}'],
  },
  {
    name: '分镜表 id 指不着',
    src: '{{Node zzz}}',
    world: SHOT_WORLD,
    out: 'zzz',
    errors: 1,
    says: ['素材挂在这一镜上', '双引号包起来'],
  },
  // 反方向也钉一次：分镜表的话不许漏进画布。缺这一条的话，
  // 把两句话合成一句含糊的「先把它接上」也能让上面全绿 —— 而那正是要防的事
  {
    name: '画布 显式传 CANVAS_WORLD 和不传完全一样',
    src: '{{Node "路人甲"}}',
    world: CANVAS_WORLD,
    out: '路人甲',
    errors: 1,
    says: ['先把它连进来', '现在连进来的是：'],
    nsays: ['挂上去', 'characters'],
  },
]

let bad = 0
for (const c of CASES) {
  const r = resolveMentions(c.src, c.slots ?? A, c.presets ?? [], c.world)
  const wantN = c.notes ?? 0
  const wantE = c.errors ?? 0
  const miss: string[] = []

  if (r.prompt !== c.out) miss.push(`出口 期望「${c.out}」实得「${r.prompt}」`)
  if (r.notes.length !== wantN) miss.push(`note 期望 ${wantN} 条，实得 ${r.notes.length} 条`)
  if (r.errors.length !== wantE) miss.push(`error 期望 ${wantE} 条，实得 ${r.errors.length} 条`)
  for (const s of c.says ?? []) {
    if (!r.errors.join('\n').includes(s)) miss.push(`错误话里该有「${s}」，实得「${r.errors.join(' / ')}」`)
  }
  for (const s of c.nsays ?? []) {
    if (r.errors.join('\n').includes(s)) miss.push(`错误话里不该有「${s}」（那是另一条路的说法），实得「${r.errors.join(' / ')}」`)
  }
  // 不变量：出口里绝不能剩花括号，errors 非空那几行同样要满足
  if (/\{\{|\}\}/.test(r.prompt)) miss.push(`出口里还剩着花括号：「${r.prompt}」`)

  if (miss.length) {
    bad++
    console.log(`✗ ${c.name}`)
    for (const m of miss) console.log(`      ${m}`)
  } else {
    console.log(`✓ ${c.name} → ${r.prompt || '（空）'}`)
  }
}

/*
 * 两条谓词单独验，因为它们的坑不在返回值里而在**上限**上：
 * `MENTION_ANY` 是 80、`MENTION_NODE_RE` 是 120，只问一条会漏长名字那种。
 * 漏在 `hasMentions` 上后果最重 —— 整条解析路径根本不会被走到，花括号原样进模型。
 */
const long = `{{Node "${'x'.repeat(75)}"}}`
const PREDS: { name: string; got: boolean }[] = [
  { name: 'hasMentions 认得 {{Image 1}}', got: hasMentions('{{Image 1}}') },
  { name: 'hasMentions 认得 {{Node "林夏"}}', got: hasMentions('{{Node "林夏"}}') },
  { name: 'hasMentions 认得超过 80 字的长名字（MENTION_ANY 够不着）', got: hasMentions(long) },
  { name: 'hasMentions 对没有花括号的句子回 false', got: !hasMentions('画一只猫') },
  {
    name: 'mentionTokens 两种令牌都数得到',
    got: mentionTokens('{{Image 2}} 和 {{Node "林夏"}}').join('|') === '{{Image 2}}|{{Node "林夏"}}',
  },
  { name: 'mentionTokens 数得到长名字那种', got: mentionTokens(long).join('|') === long },
  {
    name: 'mentionTokens 数得到野写法 {{Panorama1}}（原来那份手抄副本漏的就是它）',
    got: mentionTokens('{{Panorama1}}').join('|') === '{{Panorama1}}',
  },
  {
    name: '机器写入时唯一前缀会补成已连入节点真名',
    got: (() => {
      const slots = build(
        [{ id: 'n-room', name: 'A5｜酒店大床房·场景设定', label: 'A5｜酒店大床房·场景设定', file: '/m/room.png' }],
        [{ unit: '图', files: ['/m/room.png'] }],
      )
      const r = repairUnambiguousNodeMentionNames('{{Node \"A5｜酒店大床房\"}}', slots)
      return r.prompt === '{{Node \"A5｜酒店大床房·场景设定\"}}'
        && r.repairs.length === 1 && r.repairs[0]?.nodeId === 'n-room'
    })(),
  },
  {
    name: '普通字头不是语义简称，不做模糊猜测',
    got: repairUnambiguousNodeMentionNames('{{Node \"外\"}}', A).repairs.length === 0,
  },
  {
    name: '长节点名只错一个字时补成唯一的已连入真名',
    got: (() => {
      const slots = build(
        [{
          id: 'n-man', name: 'A3｜顾深·人物展示（白底·无疤） - 副本',
          label: 'A3｜顾深·人物展示（白底·无疤） - 副本', file: '/m/man.png',
        }],
        [{ unit: '图', files: ['/m/man.png'] }],
      )
      const r = repairUnambiguousNodeMentionNames(
        '{{Node \"A3｜顾深·人物展示（白底·无痧） - 副本\"}}', slots,
      )
      return r.prompt === '{{Node \"A3｜顾深·人物展示（白底·无疤） - 副本\"}}'
        && r.repairs.length === 1 && r.repairs[0]?.nodeId === 'n-man'
    })(),
  },
  {
    name: '短名字只差一个字也不猜',
    got: repairUnambiguousNodeMentionNames(
      '{{Node \"A1\"}}',
      build([{ id: 'a2', name: 'A2', label: 'A2', file: '/m/a2.png' }], [{ unit: '图', files: ['/m/a2.png'] }]),
    ).repairs.length === 0,
  },
  {
    name: '唯一前缀有两个候选时保持严格失败，不擅自选一个',
    got: (() => {
      const slots = build(
        [
          { id: 'n-day', name: 'A5｜酒店·日景', label: '日景', file: '/m/day.png' },
          { id: 'n-night', name: 'A5｜酒店·夜景', label: '夜景', file: '/m/night.png' },
        ],
        [{ unit: '图', files: ['/m/day.png', '/m/night.png'] }],
      )
      const src = '{{Node \"A5｜酒店\"}}'
      const r = repairUnambiguousNodeMentionNames(src, slots)
      return r.prompt === src && r.repairs.length === 0
    })(),
  },
  {
    name: '精确名字和按 id 指认都不改写',
    got: repairUnambiguousNodeMentionNames('{{Node \"林夏\"}} {{Node n-lin}}', A).repairs.length === 0,
  },

  /*
   * `stripMentions` —— 最后一道网（`produceImage` / `produceVideo` 上那一层）。
   *
   * 它和上面那一整张表测的**不是同一件事**：上面测「翻译得对不对」，这儿测
   * 「有没有人翻译过」。2026-08-25 之前的洞正是后一种 —— `resolveMentions` 一直好好的，
   * 只是 `pipeline/generate.ts` 那条路压根没调它。所以这几条钉死两件事：
   * 摘完之后**一个花括号都不许剩**（这是整个文件存在的理由），
   * 以及**每摘一处必须有一条 note**（悄悄摘掉等于用户那句话少一截而他不知道）。
   */
  ...[
    ['{{Node "林夏"}}', 'Node "林夏"', 1],
    ['{{Image 2}}', 'Image 2', 1],
    // 超过 80 字那种只有 MENTION_NODE_RE 够得着 —— 只跑 MENTION_ANY 会把它漏出门
    [long, `Node "${'x'.repeat(75)}"`, 1],
    ['{{ }}', '', 1],
    ['画一只猫', '画一只猫', 0],
  ].map(([src, out, n]) => {
    const r = stripMentions(src as string)
    return {
      name: `stripMentions「${src}」→「${out}」+ ${n} 条 note`,
      got: r.prompt === out && r.notes.length === n && !/\{\{|\}\}/.test(r.prompt),
    }
  }),
]
for (const p of PREDS) {
  if (p.got) console.log(`✓ ${p.name}`)
  else {
    bad++
    console.log(`✗ ${p.name}`)
  }
}

const total = CASES.length + PREDS.length
console.log(bad ? `\n${bad}/${total} 条不对` : `\n${total} 条全过`)
process.exit(bad ? 1 : 0)
