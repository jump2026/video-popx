import {validateDirectorScene} from './director.ts'
import {ensureDirectorIdentity} from '../web/director-identity.js'
import {dissolveSmallGroups} from '../web/director-groups.js'

/** Pure executor: a failed batch never mutates the caller's scene. Persistence uses graph transactions. */
export function applyDirectorCommands(current: any, raw: unknown) {
  const fail = (message: string): never => { throw Error('导演台：' + message) }
  const record = (value: any) => value && typeof value === 'object' && !Array.isArray(value)
  const batch = raw as any
  if (!record(batch) || Object.keys(batch).some(k => !['baseRevision','commands','explanation'].includes(k)) ||
      !Number.isSafeInteger(batch.baseRevision) || batch.baseRevision < 0 ||
      !Array.isArray(batch.commands) || !batch.commands.length || batch.commands.length > 100 ||
      (batch.explanation !== undefined && (typeof batch.explanation !== 'string' || batch.explanation.length > 4000))) fail('命令批次无效')
  if (!current) fail('请先保存初始场景')
  if (batch.baseRevision !== current.revision) fail('场景修订冲突，请重新读取当前场景')
  if (JSON.stringify(batch).length > 2_000_000) fail('命令批次超过 2 MB')
  const scene = structuredClone(current)
  const objectFields = ['name','position','rotation','scale','uniformScale','visible','locked','color','parent','pose','joints','jointAngles','body','bodyRig','shape','propStyle','propTint','boardImage','target','fov','aimMode','lookAtTarget','follow','followOffset','followViewMode','cameraUp','autoWalk','track','curve','bezier','channelCurves','pathId','pathStart','pathEnd','pathOrient','groundSnap']
  const keyFields = ['time','position','rotation','scale','uniformScale','target','fov','cameraUp','followOffset','joints','jointAngles','pose','morphs','channels']
  const motionFields = ['motion','start','end','speed']
  const patch = (target: any, changes: any, allowed: string[]) => {
    if (!record(changes) || !Object.keys(changes).length || Object.keys(changes).some(k => !allowed.includes(k))) fail('修改字段无效')
    Object.assign(target, structuredClone(changes))
  }
  for (const command of batch.commands) {
    if (!record(command) || typeof command.type !== 'string') fail('命令无效')
    const allowed = command.type === 'addObject' ? ['type','object'] : command.type === 'removeObject' ? ['type','target'] : command.type === 'addKeyframe' ? ['type','target','keyframe'] : command.type === 'removeKeyframe' ? ['type','target','keyframeId'] : command.type === 'modifyKeyframe' ? ['type','target','keyframeId','changes'] : command.type === 'addMotionClip' ? ['type','target','clip'] : command.type === 'removeMotionClip' ? ['type','target','clipId'] : command.type === 'modifyMotionClip' ? ['type','target','clipId','changes'] : ['type','target','changes']
    if (Object.keys(command).some(k => !allowed.includes(k))) fail('命令包含未知字段')
    if (command.type === 'addObject') {
      if (!record(command.object) || typeof command.object.id !== 'string') fail('新对象必须包含稳定 ID')
      const added = structuredClone(command.object)
      // Agent / HTTP 加的角色没写地面吸附就写 false：不贴高斯地面
      if (added.kind === 'character' && added.groundSnap === undefined) added.groundSnap = false
      scene.objects.push(added); continue
    }
    const target = scene.objects.find((o: any) => o.id === command.target)
    if (!target) fail('目标对象不存在')
    if (target.locked) fail('目标对象已锁定')
    switch (command.type) {
      // 空对象只有名字、位置、所属分组可改（它没有旋转 / 缩放 / 关键帧，见 director.ts）
      case 'modifyObject': patch(target, command.changes, target.kind === 'empty' ? ['name', 'position', 'parent'] : objectFields); break
      case 'modifyShot':
        if (target.kind !== 'camera') fail('镜头目标必须是机位')
        patch(target, command.changes, ['name','position','rotation','target','fov','aimMode','lookAtTarget','follow','followOffset','followViewMode','cameraUp']); break
      case 'removeObject': {
        // 删分组 = 连成员一起删；删完直属成员不到 2 个的分组整个解散：成员按分组的变换换算回上一层、去掉 parent，分组连同它身上的关键帧一起删。
        // 和浏览器里删除是同一条规则、同一份代码（director-groups.js）。
        // 跟随 / 注视被删或被解散对象的机位不替你改（浏览器会），引用要先自己清掉，否则下面的校验报引用无效
        const gone = new Set([target.id]); let grew = true
        while (grew) { grew = false; for (const o of scene.objects) if (gone.has(o.parent) && !gone.has(o.id)) { gone.add(o.id); grew = true } }
        scene.objects = dissolveSmallGroups(scene.objects.filter((o: any) => !gone.has(o.id))).objects
        break
      }
      case 'addKeyframe':
        if (target.kind === 'empty') fail('空对象不能有关键帧，要让它动请把它放进分组、给分组打关键帧')
        if (!record(command.keyframe) || typeof command.keyframe.id !== 'string' || Object.keys(command.keyframe).some(k => !['id',...keyFields].includes(k))) fail('新关键帧无效')
        target.keys ??= []; target.keys.push(structuredClone(command.keyframe)); break
      case 'modifyKeyframe': case 'removeKeyframe': {
        const key = target.keys?.find((k: any) => k.id === command.keyframeId)
        if (!key) fail('目标关键帧不存在')
        if (command.type === 'modifyKeyframe') patch(key, command.changes, keyFields)
        else target.keys = target.keys.filter((k: any) => k.id !== key.id)
        break
      }
      case 'addMotionClip': {
        if (target.kind !== 'character' || !record(command.clip) || typeof command.clip.id !== 'string' || Object.keys(command.clip).some(k => !['id', ...motionFields].includes(k))) fail('动作片段无效')
        target.motionClips ??= []
        target.motionClips.push(structuredClone(command.clip))
        target.track = true
        break
      }
      case 'modifyMotionClip': {
        if (target.kind !== 'character') fail('动作目标必须是角色')
        const clip = target.motionClips?.find((c: any) => c.id === command.clipId)
        if (!clip) fail('动作片段不存在')
        patch(clip, command.changes, motionFields)
        break
      }
      case 'removeMotionClip': {
        if (target.kind !== 'character') fail('动作目标必须是角色')
        if (!target.motionClips?.some((c: any) => c.id === command.clipId)) fail('动作片段不存在')
        target.motionClips = target.motionClips.filter((c: any) => c.id !== command.clipId)
        break
      }
      default: fail('不支持的命令：' + command.type)
    }
  }
  scene.revision++
  ensureDirectorIdentity(scene, current.sceneId)
  validateDirectorScene(scene)
  return scene
}
