/**
 * 3D 卡（model3d，Tripo）→ 导演台场景（2026-10-27）。
 *
 * 为什么有这一层：用户在画布上把做好的 3D 卡连到导演台卡上，原来什么都不发生 ——
 * 导演台只认图片 / 视频当参考，模型得自己下载下来、再从导演台「本地上传」传一遍
 * （10-27 有位用户连了一张绑骨 + 走路的角色，等了半天没反应）。
 * 这里把「连上线」变成「模型站进场景」：卡上的 GLB 复制一份到上传区（导演台对象的 asset 只认 uploads/…），
 * 按卡上的读数决定它是上传角色还是模型道具，内嵌动作铺在时间轴上，一按播放就动。
 *
 * 这个文件是纯函数：读 GLB 字节、算对象、合进场景，不碰盘、不碰库。
 * 拷文件、权限、写库在 server.ts 的 POST /api/director-model3d。
 */

/** 导演台收模型的上限，和 POST /api/director-assets、director-glb.ts 是同一条 */
export const DIRECTOR_MODEL_MAX_BYTES = 20 * 1024 * 1024

/** 内建人物的身高（director-characters.js 把默认人物归一到 1.75 m）。Tripo 不开真实尺寸时模型是 1 米高，直接放进去比人偶矮一截 */
const HUMAN_HEIGHT = 1.75

/**
 * 模型哪个轴朝前 → 绕 Y 转多少度它才面朝 +Z（导演台里「旋转零」的正前方，默认机位在 +Z 那一侧）。
 * 跟 model3d-render.ts / model3d-viewer.js 的 FRONT_YAW 同一张表。
 */
const FRONT_YAW: Record<string, number> = { '+x': -90, '+z': 0, '-x': 90, '-z': 180 }

/**
 * 浏览器新建角色的默认姿势（director-client.js 的 standPose，同 agent.ts 导演台说明里那句）。
 * 那个文件带着 three.js，服务端引不进来，只能抄一份；两边对不上的后果只是「站姿差几度」，动作片段播着时看不出来
 */
const STAND_POSE = {
  body: { bend: 0, turn: 0, tilt: 0 }, torso: { bend: 2, turn: 0, tilt: 0 }, head: { nod: -10, turn: 0, tilt: 0 },
  l_arm: { raise: -5, straddle: 7, turn: 0 }, r_arm: { raise: -5, straddle: 7, turn: 0 },
  l_elbow: { bend: 15 }, r_elbow: { bend: 15 },
  l_leg: { raise: 0, straddle: 0, turn: 0 }, r_leg: { raise: 0, straddle: 0, turn: 0 },
  l_knee: { bend: 0 }, r_knee: { bend: 0 },
}

export type GlbAnimation = { index: number; name: string; duration: number }

const r3 = (v: number) => Math.round(v * 1000) / 1000

/** GLB 的 JSON 块和第一个 BIN 块。调用前已过 validateDirectorGlb，这里不再挑错 */
function glbChunks(data: Uint8Array): { json: any; bin: Uint8Array | null } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let offset = 12, json: any = null, bin: Uint8Array | null = null
  while (offset + 8 <= data.byteLength) {
    const length = view.getUint32(offset, true), type = view.getUint32(offset + 4, true)
    const body = data.subarray(offset + 8, offset + 8 + length)
    if (type === 0x4e4f534a && !json) json = JSON.parse(new TextDecoder().decode(body))
    else if (type === 0x004e4942 && !bin) bin = body
    offset += 8 + length
  }
  return { json, bin }
}

/** 一个时间 accessor 的最大值：glTF 规定动画 input 必须写 max，没写的（不守规矩的导出器）从 BIN 里逐个读 */
function accessorMax(json: any, bin: Uint8Array | null, index: number): number {
  const acc = json.accessors?.[index]
  if (!acc) return 0
  if (Array.isArray(acc.max) && Number.isFinite(acc.max[0])) return acc.max[0]
  const bv = json.bufferViews?.[acc.bufferView]
  if (!bin || !bv || acc.componentType !== 5126 || (bv.buffer ?? 0) !== 0) return 0
  const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0), stride = bv.byteStride || 4
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength)
  let max = 0
  for (let i = 0; i < acc.count; i++) {
    const at = start + i * stride
    if (at + 4 > bin.byteLength) break
    max = Math.max(max, view.getFloat32(at, true))
  }
  return max
}

/**
 * GLB 里每段内嵌动作：序号（导演台 animationClips 的 clip）、名字、时长（秒）。
 * 时长 = 这段所有 sampler 的 input 最大值 —— three.js 的 AnimationClip.duration 也是这么算的，两边对得上。
 */
export function glbAnimations(data: Uint8Array): GlbAnimation[] {
  const { json, bin } = glbChunks(data)
  return (json?.animations ?? []).map((a: any, index: number) => ({
    index,
    name: typeof a?.name === 'string' && a.name ? a.name : '动作 ' + (index + 1),
    duration: Math.max(0, ...(a?.samplers ?? []).map((s: any) => accessorMax(json, bin, s?.input))),
  }))
}

/**
 * 顺着上游的 3D 卡往回找「朝前的轴」和「用户要的高度」。
 * 只有生成那张卡写着 data.front 和 params.height（用户在「高度」那格填的），绑骨 / 动作卡是从它派生的，身上没有。
 */
export function model3dLineage(card: { id: string; params: Record<string, unknown>; data: Record<string, unknown> },
  parentsOf: (id: string) => Array<{ id: string; type: string; params: Record<string, unknown>; data: Record<string, unknown> }>) {
  let front: string | null = null, height: number | null = null
  const seen = new Set<string>(), queue = [card]
  while (queue.length && seen.size < 16 && (front === null || height === null)) {
    const n = queue.shift()!
    if (seen.has(n.id)) continue
    seen.add(n.id)
    if (front === null && typeof n.data.front === 'string' && n.data.front in FRONT_YAW) front = n.data.front
    const h = Number(n.params.height)
    if (height === null && n.params.height !== undefined && n.params.height !== '' && Number.isFinite(h) && h > 0) height = h
    queue.push(...parentsOf(n.id).filter((p) => p.type === 'model3d'))
  }
  return { front: front ?? '+x', height }
}

export type Model3dSource = {
  cardId: string
  /** 卡名，做导演台里的对象名 */
  name: string
  /** 上传区里那份 GLB（uploads/<sub>/<hash>.glb） */
  asset: string
  rigged: boolean
  rigType: string | null
  front: string
  /** 卡上量的包围盒 [x, y, z]（米） */
  size: number[] | null
  /** 用户在 3D 卡上要的高度（米） */
  height: number | null
  animations: GlbAnimation[]
}

export type Model3dPlacement = {
  /** 场景有没有变（同一个模型已经在里面就是 false，什么都不写） */
  changed: boolean
  added: boolean
  replaced: boolean
  scene: any
  objectId: string
  kind: 'character' | 'prop'
  clips: Array<{ name: string; start: number; end: number }>
  duration: number
}

/** 还没打开过的导演台没有场景：给一台和浏览器新建时同一个位置的机位，人偶「角色A」不放 —— 用户带来的就是角色 */
export function emptyDirectorScene(newId: () => string) {
  return {
    version: 1, revision: 0, duration: 10, ratio: 'auto',
    environment: { sky: '#060608', ground: true, grid: true, panorama: null },
    objects: [{ id: newId(), kind: 'camera', name: '机位1', position: [0, 2.2, 10], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#b5b5b5',
      visible: true, locked: false, track: false, keys: [], joints: {}, target: [0, 1.2, 0], fov: 50 }],
    shots: [],
  }
}

/**
 * 动作铺时间轴：一段接一段从 0 开始排，每段长 = 它自己的时长；最后一段循环到场景结尾，
 * 这样一按播放从头到尾都在动（只有一段走路的，就是 0 到结尾一直走）。
 * 排不下就把场景加长，最多到导演台上限 15 秒；还排不下就**给每段封顶、让每段都出场**（注水法：长的让、短的整段留）。
 *
 * 原来是「15 秒还排不下的后几段不要」：Tripo 的待命一段 15.4 秒，排第一就把整个场景占满，
 * 一张「待命 + 跑步 + 走路」的卡放进来只剩待命，提示还说「1 段动作」（10-27 预演上量到的）。
 * 每段至少给半秒，半秒都分不到的（几十段那种）才不要
 */
function layClips(animations: GlbAnimation[], sceneDuration: number, newId: () => string) {
  const MIN_SLOT = 0.5
  let usable = animations.filter((a) => a.duration > 0.01).slice(0, 32)
  const total = usable.reduce((sum, a) => sum + a.duration, 0)
  const duration = total > sceneDuration ? Math.min(15, Math.ceil(total * 10) / 10) : sceneDuration
  usable = usable.slice(0, Math.max(1, Math.floor(duration / MIN_SLOT)))
  // 封顶 cap：Σ min(时长, cap) = 场景时长。从短到长过一遍，短的整段留下，剩下的时间长的平分
  let cap = Infinity
  if (usable.reduce((s, a) => s + a.duration, 0) > duration) {
    const asc = usable.map((a) => a.duration).sort((x, y) => x - y)
    let left = duration
    for (let k = 0; k < asc.length; k++) {
      const share = left / (asc.length - k)
      if (asc[k]! >= share) { cap = Math.max(MIN_SLOT, share); break }
      left -= asc[k]!
    }
  }
  const clips: any[] = []
  let at = 0
  usable.forEach((a, i) => {
    if (at >= duration - 0.01) return
    const end = i === usable.length - 1 ? duration : Math.min(duration, at + Math.min(a.duration, cap))
    clips.push({ id: 'clip_' + newId().replace(/-/g, '').slice(0, 12), clip: a.index, start: r3(at), end: r3(end),
      in: 0, out: r3(a.duration), speed: 1, weight: 1, loop: true, fadeIn: 0, fadeOut: 0 })
    at = end
  })
  return { clips, duration }
}

/** 落点：原点空着就站原点，否则沿 X 往两边让 1.2 米，免得和已有的人偶 / 道具叠在一起 */
function freeSpot(scene: any): [number, number, number] {
  const taken = scene.objects.filter((o: any) => (o.kind === 'character' || o.kind === 'prop') && !o.parent && Array.isArray(o.position))
  for (const x of [0, 1.2, -1.2, 2.4, -2.4, 3.6, -3.6, 4.8, -4.8]) {
    if (!taken.some((o: any) => Math.abs(o.position[0] - x) < 0.9 && Math.abs(o.position[2]) < 0.9)) return [x, 0, 0]
  }
  return [0, 0, 0]
}

const wrapDeg = (d: number) => r3(((d + 180) % 360 + 360) % 360 - 180)

/**
 * 把一张 3D 卡的模型合进导演台场景。不改 revision（server 按库里的修订号加一），不验场景（applyOps 会验）。
 *
 * 当角色还是道具：
 * - **绑过骨的人形（rigged + biped）当上传角色**（kind character + asset，同浏览器「添加角色 → 本地上传」）：
 *   骨骼按名字认 11 个关节，姿势页、预设、关节三轴都能用；GLB 内嵌动作照样播 ——
 *   director-client.js 的 renderFrame 对带 asset 的对象一律跑 directorClipPlayer（不分 kind），
 *   在 updateCharacter 写完姿势之后，动作有轨道的骨骼以动作为准；服务端 animationClips 也不限 kind。
 * - 其余（没绑骨、四足等非人形）当模型道具（prop + asset + assetFit），带动作的也挂 animationClips，一样能动。
 *
 * 同一份模型（上传区按内容哈希命名，路径相同 = 字节相同）已经在场景里就什么都不做 —— 同一张卡重复连不重复加。
 * 这张卡以前放进来的对象（record.objectId）还在、种类没变，就地换模型（卡重跑出了新模型），位置朝向这些用户改过的不动。
 */
export function placeModel3dInScene(current: any | null, src: Model3dSource, record: { objectId?: string } | undefined, newId: () => string): Model3dPlacement {
  const scene = current ? structuredClone(current) : emptyDirectorScene(newId)
  scene.objects ??= []
  const kind: 'character' | 'prop' = src.rigged && src.rigType === 'biped' ? 'character' : 'prop'
  const same = scene.objects.find((o: any) => o.asset === src.asset)
  if (same) {
    return { changed: false, added: false, replaced: false, scene, objectId: same.id, kind: same.kind, duration: scene.duration,
      clips: (same.animationClips ?? []).map((c: any) => ({ name: src.animations[c.clip]?.name ?? '动作', start: c.start, end: c.end })) }
  }
  const { clips, duration } = layClips(src.animations, Number(scene.duration) || 10, newId)
  scene.duration = duration
  // 场景变长了，别的对象身上的东西不受影响；变短不会发生（只加长）
  const sizeY = Array.isArray(src.size) && Number(src.size[1]) > 0 ? Number(src.size[1]) : null
  const longest = Array.isArray(src.size) ? Math.max(0, ...src.size.map(Number).filter(Number.isFinite)) : 0
  // 角色：照用户在 3D 卡上要的高度，没写就照内建人物的 1.75 米（Tripo 默认出 1 米高）；量不到高度就原尺寸
  const uniform = sizeY ? Math.min(10, Math.max(0.1, r3((src.height ?? HUMAN_HEIGHT) / sizeY))) : 1
  // 道具：assetFit 是「最长边几米」。用户写了高度就按高度换算，没写就保持卡上原尺寸（量不到时同浏览器上传的 1.5 米）
  const fit = longest > 0 ? Math.min(100, Math.max(0.01, r3(longest * (src.height && sizeY ? src.height / sizeY : 1)))) : 1.5
  const motion = clips.length ? { animationClips: clips, track: true } : {}

  const prev = record?.objectId ? scene.objects.find((o: any) => o.id === record.objectId && o.kind === kind && typeof o.asset === 'string') : null
  if (prev) {
    prev.asset = src.asset
    if (clips.length) Object.assign(prev, motion)
    else delete prev.animationClips
    if (kind === 'prop') prev.assetFit = fit
    else if (Math.abs(uniform - 1) > 0.005) prev.uniformScale = uniform
    return { changed: true, added: false, replaced: true, scene, objectId: prev.id, kind, duration, clips: clipView(clips, src) }
  }

  const position = freeSpot(scene)
  // 面朝第一台机位（浏览器新建角色是面朝导演视角，服务端没有导演视角，机位是最接近的那个「镜头」）
  const cam = scene.objects.find((o: any) => o.kind === 'camera' && Array.isArray(o.position))
  const toCamera = cam ? Math.atan2(cam.position[0] - position[0], cam.position[2] - position[2]) * 180 / Math.PI : 0
  // 上传角色在浏览器里本来就绕 Y 转了 −90°（director-characters.js prepareUploadedCharacter，+X 朝前的模型转完朝 +Z），
  // 所以角色只补「这个模型的朝前轴」和 +X 之间差的那一截；道具不转，整段朝向修正都写在 rotation 上
  const frontFix = (FRONT_YAW[src.front] ?? FRONT_YAW['+x']!) + (kind === 'character' ? 90 : 0)
  const id = newId()
  const name = (src.name || '3D 模型').slice(0, 100)
  const base = { id, kind, name, position, rotation: [0, wrapDeg(toCamera + frontFix), 0], scale: [1, 1, 1], visible: true, locked: false,
    track: false, keys: [], joints: {}, asset: src.asset }
  const object = kind === 'character'
    ? { ...base, color: '#487fca', pose: '站立', poseControls: structuredClone(STAND_POSE), groundSnap: false,
      ...(Math.abs(uniform - 1) > 0.005 ? { uniformScale: uniform } : {}), ...motion }
    : { ...base, color: '#b5b5b5', assetFit: fit, ...motion }
  scene.objects.push(object)
  return { changed: true, added: true, replaced: false, scene, objectId: id, kind, duration, clips: clipView(clips, src) }
}

function clipView(clips: any[], src: Model3dSource) {
  return clips.map((c) => ({ name: src.animations[c.clip]?.name ?? '动作', start: c.start, end: c.end }))
}
