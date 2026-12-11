import { applyDirectorCommands } from './director-commands.ts'

export type DirectorEditScope = 'auto' | 'camera' | 'motion' | 'composition'

/**
 * The edit prompt is deliberately narrower than the scene-generation prompt.
 * An edit response is a patch against a revision, so a model must never invent
 * an object id or silently replace the scene.
 */
export const directorEditInstructions = `你是3D导演台的局部修改助手。你会收到当前场景摘要、当前 revision、修改范围和用户要求。只输出 JSON，不要 Markdown、解释或推理。

返回格式：{"baseRevision":整数,"commands":[命令...],"explanation":"简短说明"}。
命令只能引用场景摘要中已有的稳定 id 和关键帧 id；不要创建新对象、不要输出完整场景。每个命令必须是以下之一：modifyShot、modifyObject、modifyKeyframe、addKeyframe、removeKeyframe、addMotionClip、modifyMotionClip、removeMotionClip。没有明确要求的对象、属性和轨道必须保持不变。

范围规则：
- camera（只改镜头）：只允许 camera 对象的 modifyShot、modifyKeyframe、addKeyframe、removeKeyframe；可以修改 position、rotation、target、fov、aimMode、follow、followOffset、followViewMode、cameraUp 及相机关键帧对应字段。不要改角色、道具或环境。
- motion（只改动作）：只允许 character 对象的动作片段命令，或只修改 character 关键帧中的 pose、joints、jointAngles、morphs、channels；动作关键帧必须显式使用独立的 pose/morphs 通道，新增关键帧的 position、rotation、scale 只能照抄当前角色基准值。不要改关键帧 time、position、rotation、scale、uniformScale、时长或画幅，也不要修改/删除没有显式动作通道的整帧关键帧。
- composition（保持构图）：规则同 motion，并且不得改角色 position、rotation、scale、uniformScale 或任何相机字段；动作只能通过 motionClips 或带独立 pose/morphs 通道的姿态/表情关键帧表达。保持人物左右、前后关系和主体大小不变；关键帧不能改 time 或任何变换字段。
- auto：仍然只提交必要的局部命令，优先选择最小改动；不因用户一句话重建场景。

动作片段只能使用 walk、run、wave，start/end 在场景 duration 内且不能与同一角色已有片段重叠。关键帧的时间和数值必须合法。`;

const scopes = new Set<DirectorEditScope>(['auto', 'camera', 'motion', 'composition'])
const record = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const fail = (message: string): never => { throw new Error('导演台局部修改：' + message) }

function cleanJson(text: string): string {
  return text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
}

function targetOf(command: any, scene: any): any {
  const target = scene.objects.find((o: any) => o.id === command.target)
  if (!target) fail('命令目标不存在：' + String(command.target))
  return target
}

const motionKeyFields = new Set(['id', 'time', 'position', 'rotation', 'scale', 'pose', 'joints', 'jointAngles', 'morphs', 'channels'])
const motionChannels = new Set(['pose', 'morphs'])

function sameVector(actual: unknown, expected: unknown): boolean {
  return Array.isArray(actual) && Array.isArray(expected) && actual.length === 3 && expected.length === 3
    && actual.every((value, index) => typeof value === 'number' && typeof expected[index] === 'number'
      && Math.abs(value - expected[index]) <= 1e-4)
}

/**
 * Character action keys carry the base transform because the scene schema
 * requires it, but that transform must be inert.  An explicit pose/morphs
 * channel is therefore mandatory: an omitted channels array means "all
 * channels" in the timeline evaluator and could move or resize a character.
 */
function assertMotionKey(key: any, target: any, label: string): void {
  if (!record(key) || Object.keys(key).some((field) => !motionKeyFields.has(field))) fail(label + '包含镜头或构图字段')
  if (!sameVector(key.position, target.position) || !sameVector(key.rotation, target.rotation)
      || !sameVector(key.scale, target.scale)) fail(label + '不能改变角色构图')
  if (key.channels === undefined || !Array.isArray(key.channels) || !key.channels.length
      || new Set(key.channels).size !== key.channels.length || key.channels.some((channel: any) => !motionChannels.has(channel))) {
    fail(label + '必须使用独立的 pose/morphs 通道')
  }
  const channels = new Set(key.channels)
  const hasPose = Object.hasOwn(key, 'pose') || Object.hasOwn(key, 'joints') || Object.hasOwn(key, 'jointAngles')
  const hasMorphs = Object.hasOwn(key, 'morphs')
  if ((hasPose && !channels.has('pose')) || (hasMorphs && !channels.has('morphs'))
      || (!hasPose && !hasMorphs)) fail(label + '的动作字段与独立通道不匹配')
}

function assertMotionKeyTarget(key: any, target: any, label: string): void {
  assertMotionKey(key, target, label)
  if (key.uniformScale !== undefined) fail(label + '不能包含统一缩放')
}

function assertExistingMotionKey(key: any, target: any, label: string): void {
  if (!key) fail(label + '不存在')
  assertMotionKeyTarget(key, target, label)
}

function assertScope(command: any, target: any, scope: DirectorEditScope): void {
  const type = command.type
  if (scope === 'auto' && ['addObject', 'removeObject'].includes(type)) fail('局部修改不会新增或删除场景对象')
  if (scope === 'camera') {
    if (target.kind !== 'camera' || !['modifyShot', 'modifyKeyframe', 'addKeyframe', 'removeKeyframe'].includes(type)) fail('只改镜头时不能修改该对象')
    if (type === 'modifyKeyframe') {
      const fields = Object.keys(command.changes ?? {})
      const allowed = ['time', 'position', 'rotation', 'scale', 'target', 'fov', 'cameraUp', 'followOffset', 'channels']
      if (!fields.length || fields.some((field) => !allowed.includes(field))) fail('镜头关键帧修改包含动作属性')
      if (command.changes.channels && (!Array.isArray(command.changes.channels) || command.changes.channels.some((c: any) => !['position', 'rotation', 'scale', 'target', 'fov', 'up', 'follow'].includes(c)))) fail('镜头关键帧属性轨道无效')
    }
    if (type === 'addKeyframe') {
      const key = command.keyframe
      if (!record(key) || Object.keys(key).some((field) => !['id', 'time', 'position', 'rotation', 'scale', 'target', 'fov', 'cameraUp', 'followOffset', 'channels'].includes(field))) fail('镜头关键帧包含动作属性')
      if (key.channels && (!Array.isArray(key.channels) || key.channels.some((c: any) => !['position', 'rotation', 'scale', 'target', 'fov', 'up', 'follow'].includes(c)))) fail('镜头关键帧属性轨道无效')
    }
    return
  }
  if (scope === 'motion' || scope === 'composition') {
    if (target.kind !== 'character') fail(scope === 'composition' ? '保持构图时不能修改相机或道具' : '只改动作时不能修改相机或道具')
    if (scope === 'composition' && ['modifyObject', 'modifyKeyframe'].includes(type)) {
      const fields = Object.keys(command.changes ?? {})
      const allowed = type === 'modifyKeyframe' ? ['time', 'pose', 'joints', 'jointAngles', 'morphs', 'channels'] : []
      if (!fields.length || fields.some((field) => !allowed.includes(field))) fail('保持构图时只能修改动作属性')
    }
    if (scope === 'motion' && type === 'modifyObject') fail('只改动作时只能修改动作轨道')
    if (type === 'modifyKeyframe') {
      const key = target.keys?.find((item: any) => item.id === command.keyframeId)
      assertExistingMotionKey(key, target, '目标动作关键帧')
      const fields = Object.keys(command.changes ?? {})
      const allowed = ['pose', 'joints', 'jointAngles', 'morphs', 'channels']
      if (!fields.length || fields.some((field) => !allowed.includes(field))) fail('关键帧修改包含非动作属性')
      if (command.changes.channels && (!Array.isArray(command.changes.channels) || command.changes.channels.some((c: any) => !['pose', 'morphs'].includes(c)))) fail('关键帧属性轨道超出动作范围')
      const candidate = {...structuredClone(key), ...structuredClone(command.changes)}
      assertMotionKeyTarget(candidate, target, '修改后的动作关键帧')
    }
    if (type === 'addKeyframe') {
      const key = command.keyframe
      if (!record(key) || !['id', 'time', 'position', 'rotation', 'scale'].every((field) => Object.hasOwn(key, field))) fail('动作关键帧必须包含完整基础姿态')
      assertMotionKeyTarget(key, target, '新增动作关键帧')
    }
    if (type === 'removeKeyframe') {
      const key = target.keys?.find((item: any) => item.id === command.keyframeId)
      assertExistingMotionKey(key, target, '目标动作关键帧')
    }
    if (!['addMotionClip', 'modifyMotionClip', 'removeMotionClip', 'modifyKeyframe', 'addKeyframe', 'removeKeyframe'].includes(type)) fail('该范围不支持此命令')
  }
}

/** Parse, scope-check and validate a model response against the exact scene. */
export function parseDirectorEdit(text: string, scene: any, scope: DirectorEditScope = 'auto') {
  if (!scopes.has(scope)) fail('修改范围无效')
  if (!scene || !Number.isSafeInteger(scene.revision)) fail('当前场景修订号无效')
  let raw: any
  try { raw = JSON.parse(cleanJson(text)) } catch { fail('模型没有返回有效 JSON') }
  if (!record(raw) || Object.keys(raw).some((key) => !['baseRevision', 'commands', 'explanation'].includes(key))) fail('响应字段无效')
  if (raw.baseRevision !== scene.revision) fail('模型返回了错误的场景修订号')
  if (!Array.isArray(raw.commands) || raw.commands.length < 1 || raw.commands.length > 30) fail('局部命令数量无效')
  if (raw.explanation !== undefined && (typeof raw.explanation !== 'string' || raw.explanation.length > 1000)) fail('修改说明无效')
  for (const command of raw.commands) {
    if (!record(command) || typeof command.type !== 'string' || typeof command.target !== 'string') fail('局部命令无效')
    const target = targetOf(command, scene)
    assertScope(command, target, scope)
    if (command.type === 'addKeyframe' && !record(command.keyframe)) fail('新增关键帧无效')
    if (command.type === 'addMotionClip' && (!record(command.clip) || !['walk', 'run', 'wave'].includes(command.clip.motion))) fail('新增动作片段无效')
  }
  // applyDirectorCommands performs the complete schema, overlap and reference
  // validation on a clone. It also makes the returned revision deterministic.
  const checked = applyDirectorCommands(scene, raw)
  return {
    baseRevision: raw.baseRevision,
    commands: structuredClone(raw.commands),
    explanation: typeof raw.explanation === 'string' ? raw.explanation : '已按指定范围生成局部修改',
    scene: checked,
  }
}

/** Keep the model context bounded while retaining every id it may need. */
export function summarizeDirectorScene(scene: any): string {
  const objects = (scene?.objects ?? []).map((o: any) => ({
    id: o.id, kind: o.kind, name: o.name, position: o.position, rotation: o.rotation,
    scale: o.scale, uniformScale: o.uniformScale, target: o.kind === 'camera' ? o.target : undefined,
    fov: o.kind === 'camera' ? o.fov : undefined, motionClips: o.kind === 'character' ? o.motionClips : undefined,
    keys: (o.keys ?? []).slice(0, 120).map((k: any) => ({ id: k.id, time: k.time, pose: k.pose, joints: k.joints, jointAngles: k.jointAngles, morphs: k.morphs, channels: k.channels, position: k.position, rotation: k.rotation })),
  }))
  return JSON.stringify({ revision: scene?.revision, duration: scene?.duration, ratio: scene?.ratio, objects })
}
