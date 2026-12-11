import {CHANNEL_FIELDS} from '../web/director-timeline.js'
import {validateMotionPaths} from '../web/director-path.js'
/** Shared, bounded scene schema. UI, Agent, HTTP and CLI all write through graph operations. */
const GAUSSIAN_MOVED = '高斯泼溅已改为场景环境（environment.gaussianSplat / gaussianSplatName / gaussianSplatFormat / gaussianSplatPosition / gaussianSplatRotation / gaussianSplatScale / gaussianSplatShDegree），只能在浏览器导演台里导入或移除'
export function validateDirectorScene(raw: unknown): void {
  const fail = (s: string): never => { throw new Error('导演台：' + s) }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('场景必须为对象')
  const s = raw as Record<string, any>
  if (JSON.stringify(s).length > 2_000_000) fail('场景超过 2 MB')
  if (!Number.isSafeInteger(s.revision) || s.revision < 0) fail('修订号无效')
  if(s.appliedDrafts!==undefined&&(!Array.isArray(s.appliedDrafts)||s.appliedDrafts.length>100||s.appliedDrafts.some((id:any)=>typeof id!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(id))))fail('场景生成记录无效')
  if (s.version !== 1) fail('不支持的场景版本')
  const checkIds = (items: any[], label: string) => { const ids = new Set(); for (const item of items) { if (item?.id === undefined) continue; if (typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || ids.has(item.id)) fail(label + ' ID 无效或重复'); ids.add(item.id) } }
  if (s.sceneId !== undefined && (typeof s.sceneId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(s.sceneId))) fail('场景 ID 无效')
  /*
   * Stage 3 history lives beside the active scene.  Version snapshots are
   * validated by director-versions.ts before mutation; this lightweight
   * structural check keeps ordinary graph saves from accepting malformed
   * history without introducing a circular validator import.
   */
  const versionIds = new Set<string>()
  if (s.versions !== undefined) {
    if (!Array.isArray(s.versions) || s.versions.length > 12) fail('版本历史无效')
    let accepted = 0
    for (const version of s.versions) {
      if (!version || typeof version !== 'object' || Array.isArray(version) ||
          typeof version.id !== 'string' || !/^v_[a-zA-Z0-9_-]{1,72}$/.test(version.id) || versionIds.has(version.id) ||
          typeof version.label !== 'string' || version.label.length > 100 ||
          !Number.isSafeInteger(version.createdAt) || version.createdAt < 0 ||
          !Number.isSafeInteger(version.revision) || version.revision < 0 ||
          !version.scene || typeof version.scene !== 'object' || Array.isArray(version.scene)) fail('版本记录无效')
      if (version.scene.version !== 1 || (s.sceneId !== undefined && version.scene.sceneId !== s.sceneId) ||
          version.scene.versions !== undefined || version.scene.transitions !== undefined) fail('版本快照无效')
      if (version.accepted !== undefined && typeof version.accepted !== 'boolean') fail('版本接受状态无效')
      if (version.accepted) accepted++
      versionIds.add(version.id)
    }
    if (accepted > 1) fail('只能接受一个导演台版本')
  }
  if (s.transitions !== undefined) {
    if (!Array.isArray(s.transitions) || s.transitions.length > 24) fail('镜头衔接记录无效')
    const transitionIds = new Set<string>()
    for (const transition of s.transitions) {
      if (!transition || typeof transition !== 'object' || Array.isArray(transition) ||
          typeof transition.id !== 'string' || !/^tr_[a-zA-Z0-9_-]{1,72}$/.test(transition.id) || transitionIds.has(transition.id) ||
          typeof transition.fromVersionId !== 'string' || typeof transition.toVersionId !== 'string' ||
          transition.fromVersionId === transition.toVersionId || !versionIds.has(transition.fromVersionId) || !versionIds.has(transition.toVersionId) ||
          !['cut', 'dissolve', 'fadeblack', 'fadewhite'].includes(transition.type) ||
          typeof transition.duration !== 'number' || !Number.isFinite(transition.duration) || transition.duration < 0 || transition.duration > 5) fail('镜头衔接记录无效')
      transitionIds.add(transition.id)
    }
  }
  const finite = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi
  const vec = (v: unknown, scale = false) => Array.isArray(v) && v.length === 3 && v.every(n => finite(n, scale ? .01 : -10000, scale ? 100 : 10000))
  const jointsValid = (j: any) => j && typeof j === 'object' && !Array.isArray(j) && Object.keys(j).length <= 32 && Object.values(j).every(v => finite(v, -180, 180))
  const morphsValid=(m:any)=>m&&typeof m==='object'&&!Array.isArray(m)&&Object.keys(m).length<=256&&Object.entries(m).every(([name,v])=>name.length<=256&&finite(v,0,1))
  const anglesValid = (j: any) => j && typeof j === 'object' && !Array.isArray(j) && Object.keys(j).length <= 64 && Object.values(j).every(v => Array.isArray(v)&&v.length===3&&v.every(a=>finite(a,-180,180)))
  const ikTargetsValid = (targets: any) => targets && typeof targets === 'object' && !Array.isArray(targets) && Object.keys(targets).every(name=>['leftFoot','rightFoot'].includes(name)) && Object.values(targets).every(v=>vec(v))
  if (!Array.isArray(s.objects) || s.objects.length > 200) fail('最多 200 个场景对象')
  const ids = new Set<string>()
  for (const o of s.objects) {
    if (!o || typeof o.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(o.id) || ids.has(o.id)) fail('对象 ID 无效或重复')
    ids.add(o.id)
    // 空对象（「添加空对象」）：看不见的定位点，只有 id / kind / name / position（可选 parent）。
    // 没有旋转 / 缩放 / 关键帧 / 轨道 / 颜色 / 显隐 / 锁定 / 模型，写了就拒；可以被机位 follow / lookAtTarget 引用、当分组成员
    if (o.kind === 'empty') {
      const extra = Object.keys(o).filter(k => !['id', 'kind', 'name', 'position', 'parent'].includes(k))
      if (extra.length) fail('空对象只有 name / position / parent，不能有 ' + extra.join(' / '))
      if (typeof o.name !== 'string' || o.name.length > 100) fail('名称最长 100 字符')
      if (!vec(o.position)) fail('空对象位置无效')
      continue
    }
    if(o.autoWalk!==undefined&&typeof o.autoWalk!=='boolean')fail('自动行走状态无效')
    if(o.motionClips!==undefined){
      if(o.kind!=='character'||!Array.isArray(o.motionClips)||o.motionClips.length>100)fail('角色动作片段无效')
      checkIds(o.motionClips, '动作');
      for(const clip of o.motionClips)if(!clip||!['walk','run','wave'].includes(clip.motion)||!finite(clip.start,0,s.duration)||!finite(clip.end,0,s.duration)||clip.end<=clip.start||!finite(clip.speed??1,.1,4))fail('角色动作片段参数无效')
      for(let i=0;i<o.motionClips.length;i++)for(let j=i+1;j<o.motionClips.length;j++)if(o.motionClips[i].start<o.motionClips[j].end&&o.motionClips[j].start<o.motionClips[i].end)fail('角色动作片段不能重叠')
      if(o.track===false&&o.motionClips.length)fail('已移除轨道不能含动作片段')
    }
    if(o.track!==undefined&&typeof o.track!=='boolean')fail('轨道状态无效')
    if(o.track===false&&o.keys?.length)fail('已移除轨道不能含关键帧')
    if(o.splatQuality!==undefined)fail('splatQuality 已撤销：'+GAUSSIAN_MOVED)
    if(o.groundSnap!==undefined&&(o.kind!=='character'||typeof o.groundSnap!=='boolean'))fail('角色地面吸附开关无效')
    if(o.curve!==undefined&&!['linear','smooth','in','out','inout','bezier'].includes(o.curve))fail('速度曲线无效')
    if(o.bezier!==undefined&&(!Array.isArray(o.bezier)||o.bezier.length!==4||!o.bezier.every((v:any)=>finite(v,0,1))))fail('贝塞尔控制点无效')
    if(o.channelCurves!==undefined){
      if(!o.channelCurves||typeof o.channelCurves!=='object'||Array.isArray(o.channelCurves))fail('属性曲线无效')
      const allowed=['position','rotation','scale',...(o.kind==='camera'?['target','fov','up','follow']:[]),...(o.kind==='character'||o.asset?['pose','morphs']:[])]
      for(const [channel,c] of Object.entries(o.channelCurves) as [string,any][]){
        if(!allowed.includes(channel)||!c||typeof c!=='object'||Array.isArray(c)||Object.keys(c).some(k=>!['curve','bezier'].includes(k))||!['linear','smooth','in','out','inout','bezier'].includes(c.curve))fail('属性曲线无效')
        if(c.bezier!==undefined&&(!Array.isArray(c.bezier)||c.bezier.length!==4||!c.bezier.every((v:any)=>finite(v,0,1))))fail('属性贝塞尔控制点无效')
      }
    }
    if(o.segmentCurves!==undefined){
      const allowed=['position','rotation','scale',...(o.kind==='camera'?['target','fov','up','follow']:[]),...(o.kind==='character'||o.asset?['pose','morphs']:[])]
      if(!Array.isArray(o.segmentCurves)||o.segmentCurves.length>500)fail('段曲线无效')
      for(const c of o.segmentCurves){
        if(!c||typeof c!=='object'||Object.keys(c).some(k=>!['channel','start','end','curve','bezier'].includes(k))||!allowed.includes(c.channel)||!finite(c.start,0,s.duration)||!finite(c.end,0,s.duration)||c.end<=c.start||!['linear','easeIn','easeOut','easeInOut','smooth','custom'].includes(c.curve))fail('段曲线无效')
        if(!Array.isArray(c.bezier)||c.bezier.length!==4||!finite(c.bezier[0],0,1)||!finite(c.bezier[2],0,1)||!finite(c.bezier[1],-10,10)||!finite(c.bezier[3],-10,10))fail('段曲线贝塞尔控制点无效')
      }
    }
    if(o.physics!==undefined&&typeof o.physics!=='boolean')fail('物理开关无效')
    // 道具：propStyle=reference 走 reference 那套几何；展示板的图片沿用全景图的路径规则（已上传或生成的相对媒体路径）
    if(o.propStyle!==undefined&&(o.kind!=='prop'||o.propStyle!=='reference'))fail('道具样式无效')
    if(o.propTint!==undefined&&(o.kind!=='prop'||typeof o.propTint!=='boolean'))fail('道具颜色覆盖无效')
    if(o.boardImage!==undefined&&(o.kind!=='prop'||o.shape!=='展示板'||typeof o.boardImage!=='string'||o.boardImage.length>1024||(o.boardImage!==''&&(o.boardImage.startsWith('/')||o.boardImage.includes(':')||o.boardImage.includes('..')||!/\.(png|jpe?g|webp|gif)$/i.test(o.boardImage)))))fail('展示板图片路径无效')
    // GLB 内嵌动作片段：按时间轴定位、素材入出点、速度、循环、权重和淡入淡出
    if(o.animationClips!==undefined){
      if(typeof o.asset!=='string'||!o.asset.endsWith('.glb')||!Array.isArray(o.animationClips)||o.animationClips.length>32)fail('动作片段列表无效')
      const clipIds=new Set()
      for(const c of o.animationClips){
        if(!c||typeof c.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(c.id)||clipIds.has(c.id)||!Number.isInteger(c.clip)||!finite(c.clip,0,255))fail('动作片段标识无效')
        clipIds.add(c.id)
        if(!finite(c.start,0,s.duration)||!finite(c.end,0,s.duration)||c.end<=c.start||!finite(c.in,0,3600)||!finite(c.out,0,3600)||c.out<=c.in||!finite(c.speed,.05,8)||!finite(c.weight,0,1)||typeof c.loop!=='boolean'||!finite(c.fadeIn,0,c.end-c.start)||!finite(c.fadeOut,0,c.end-c.start))fail('动作片段时间或混合参数无效')
      }
    }
    if(o.morphs!==undefined&&!morphsValid(o.morphs))fail('表情权重无效')
    if(o.rigMap!==undefined){
      if(!o.rigMap||typeof o.rigMap!=='object'||Array.isArray(o.rigMap)||Object.keys(o.rigMap).some(k=>!['leftArm','rightArm','leftElbow','rightElbow','leftLeg','rightLeg','leftKnee','rightKnee'].includes(k)&&! /^(left|right)(Thumb|Index|Middle|Ring|Pinky)[123]$/.test(k))||Object.values(o.rigMap).some(v=>typeof v!=='string'||v.length>128)||new Set(Object.values(o.rigMap)).size!==Object.keys(o.rigMap).length)fail('骨骼映射无效')
    }
    if(o.bodyRig!==undefined&&(o.kind!=='character'||!['reference-v1','glb-v1'].includes(o.bodyRig)))fail('人物模型版本无效')
    if(o.rigAxes!==undefined){
      if(!o.rigAxes||typeof o.rigAxes!=='object'||Array.isArray(o.rigAxes)||Object.keys(o.rigAxes).length>30)fail('手指弯曲轴无效')
      for(const [key,axis] of Object.entries(o.rigAxes))if(!/^(left|right)(Thumb|Index|Middle|Ring|Pinky)[123]$/.test(key)||!o.rigMap?.[key]||!Array.isArray(axis)||axis.length!==3||!axis.every(v=>finite(v,-1,1))||Math.hypot(...axis)<.001)fail('手指弯曲轴无效')
    }
    if(o.aimMode!==undefined&&!['auto','point','rotation','object'].includes(o.aimMode))fail('注视方式无效')
    if(o.followViewMode!==undefined&&!['firstPerson','thirdPerson'].includes(o.followViewMode))fail('跟随视角无效')
    if(o.followOffset!==undefined&&!vec(o.followOffset))fail('跟随偏移无效')
    if(o.cameraUp!==undefined&&(!vec(o.cameraUp)||Math.hypot(...o.cameraUp)<.001))fail('机位上方向无效')
    if(o.assetTextures!==undefined){
      if(!o.assetTextures||typeof o.assetTextures!=='object'||Array.isArray(o.assetTextures)||Object.keys(o.assetTextures).length>32)fail('模型纹理列表无效')
      for(const [name,path] of Object.entries(o.assetTextures))if(name.length>200||typeof path!=='string'||!/^uploads\/[a-zA-Z0-9_./-]+\.(png|jpg|jpeg|webp|gif|tga|bmp)$/.test(path)||path.includes('..'))fail('模型纹理路径无效')
    }
    if(o.poseControls!==undefined&&(!o.poseControls||typeof o.poseControls!=='object'||Array.isArray(o.poseControls)||Object.keys(o.poseControls).length>11||!Object.values(o.poseControls).every(j=>jointsValid(j))))fail('姿势调节参数无效')
    if(o.jointAngles !== undefined && !anglesValid(o.jointAngles))fail('三轴关节角度无效')
    if (typeof o.asset === 'string' && /\.(splat|ply|spz|ksplat)$/i.test(o.asset)) fail('道具 asset 不再收高斯文件：' + GAUSSIAN_MOVED)
    // asset：prop = 「几何模型 → 上传文件」的模型道具；character = 「添加角色 → 本地上传」的上传角色（empty-object-and-upload.md §B）
    if (o.asset !== undefined && (!['prop', 'character'].includes(o.kind) || typeof o.asset !== 'string' || !/^uploads\/[a-zA-Z0-9_./-]+\.(glb|pmx)$/.test(o.asset) || o.asset.includes('..') || o.asset.length > 1024)) fail('模型须使用已上传的 GLB / PMX 路径')
    // assetFit：模型道具最长边缩到几米（XZ 居中、底面落到原点）；浏览器上传的写 1.5，没有 = 老场景按文件原样摆
    if (o.assetFit !== undefined && (o.kind !== 'prop' || typeof o.asset !== 'string' || !finite(o.assetFit, .01, 100))) fail('模型道具适配尺寸无效（assetFit 只用于带 asset 的道具，0.01–100 米）')
    if (!['character', 'prop', 'camera', 'group', 'empty'].includes(o.kind)) fail('未知对象类型')
    if (typeof o.name !== 'string' || o.name.length > 100) fail('名称最长 100 字符')
    if(o.uniformScale!==undefined&&!finite(o.uniformScale,.1,10))fail('统一缩放无效')
    if (!vec(o.position) || !vec(o.rotation) || !vec(o.scale, true)) fail('位置、旋转或缩放无效')
    if (o.kind === 'camera' && (!vec(o.target) || !finite(o.fov, 15, 90))) fail('机位参数无效')
    if (o.visible !== undefined && typeof o.visible !== 'boolean') fail('可见状态无效')
    if (o.locked !== undefined && typeof o.locked !== 'boolean') fail('锁定状态无效')
    if (o.color !== undefined && !/^#[0-9a-f]{6}$/i.test(o.color)) fail('颜色无效')
    if (o.joints && (typeof o.joints !== 'object' || Array.isArray(o.joints) || Object.values(o.joints).some(v => !finite(v, -180, 180)))) fail('关节角度无效')
    if (o.keys !== undefined) {
      if (!Array.isArray(o.keys) || o.keys.length > 500) fail('关键帧过多')
      checkIds(o.keys, '关键帧');
      for(const k of o.keys)if(k?.channels!==undefined&&(!Array.isArray(k.channels)||!k.channels.length||k.channels.length>9||new Set(k.channels).size!==k.channels.length||k.channels.some((c:any)=>typeof c!=='string'||!Object.hasOwn(CHANNEL_FIELDS,c))))fail('属性轨道无效')
      for(const k of o.keys)if(k?.followOffset!==undefined&&!vec(k.followOffset))fail('跟随偏移关键帧无效')
      for(const k of o.keys)if(k?.uniformScale!==undefined&&!finite(k.uniformScale,.1,10))fail('统一缩放关键帧无效')
      for(const k of o.keys)if(k?.scale!==undefined&&!vec(k.scale,true))fail('缩放关键帧无效')
      for(const k of o.keys)if(k?.morphs!==undefined&&!morphsValid(k.morphs))fail('表情关键帧无效')
      for(const k of o.keys)if(k?.cameraUp!==undefined&&(!vec(k.cameraUp)||Math.hypot(...k.cameraUp)<.001))fail('机位关键帧上方向无效')
      for(const k of o.keys)if(k?.jointAngles!==undefined&&!anglesValid(k.jointAngles))fail('三轴关键帧无效')
      for(const k of o.keys)if(k?.ikTargets!==undefined&&!ikTargetsValid(k.ikTargets))fail('IK目标关键帧无效')
      for (const k of o.keys) if (!k || !finite(k.time, 0, s.duration) || !vec(k.position) || !vec(k.rotation) || (k.target && !vec(k.target)) || (k.fov !== undefined && !finite(k.fov, 15, 90)) || (k.joints !== undefined && !jointsValid(k.joints)) || (k.pose !== undefined && (typeof k.pose !== 'string' || k.pose.length > 32))) fail('关键帧无效')
    }
  }
  for (const o of s.objects) {
    if (o.parent && (!ids.has(o.parent) || o.parent === o.id || s.objects.find((p: any) => p.id === o.parent)?.kind !== 'group')) fail('分组引用无效')
    const seen = new Set([o.id]); let p = o.parent
    while (p) { if (seen.has(p)) fail('分组不能循环'); seen.add(p); p = s.objects.find((x: any) => x.id === p)?.parent }
    if(o.lookAtTarget&&(!ids.has(o.lookAtTarget)||s.objects.find((p:any)=>p.id===o.lookAtTarget)?.kind==='camera'))fail('注视对象引用无效')
    if (o.follow && (o.follow === o.id || !ids.has(o.follow) || s.objects.find((p: any) => p.id === o.follow)?.kind === 'camera')) fail('跟随引用无效')
  }
  validateMotionPaths(s)
  if (!finite(s.duration, .1, 15)) fail('时长应在 0.1–15 秒')
  if (!['auto','21:9','16:9','4:3','1:1','3:4','9:16'].includes(s.ratio)) fail('画幅比例无效')
  if (!s.environment || typeof s.environment.ground !== 'boolean' || typeof s.environment.grid !== 'boolean' || !/^#[0-9a-f]{6}$/i.test(s.environment.sky)) fail('环境颜色无效')
  if (s.shots !== undefined) {
    if (!Array.isArray(s.shots) || s.shots.length > 100) fail('截图数量无效')
    checkIds(s.shots, '截图');
    for (const shot of s.shots) {
      if(shot?.cameraId!==undefined&&(typeof shot.cameraId!=='string'||!s.objects.some((o:any)=>o.id===shot.cameraId&&o.kind==='camera')))fail('截图机位引用无效')
      // label：这台机位自己数的截图名「shot-01」（浏览器拍的时候写；画布节点名就用它），可省
      if(shot?.label!==undefined&&(typeof shot.label!=='string'||!shot.label.trim()||shot.label.length>40))fail('截图名无效')
      if (!shot || typeof shot !== 'object' || typeof shot.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(shot.id) || typeof shot.url !== 'string' || shot.url.length > 500000 || !(/^uploads\/[a-zA-Z0-9_./-]+$/.test(shot.url) && !shot.url.includes(String.fromCharCode(46,46)) || /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(shot.url))) fail('截图记录无效')
    }
  }
  for(const [key,lo,hi] of [['panoramaRotation',-180,360],['panoramaRadius',5,1000],['groundHeight',-100,100],['groundOpacity',0,1],['gridSnap',0,10],['sceneScale',.1,10]] as const)if(s.environment[key]!==undefined&&!finite(s.environment[key],lo,hi))fail('环境参数无效：'+key)
  for(const key of ['sceneTranslation','sceneRotation'] as const)if(s.environment[key]!==undefined&&(!Array.isArray(s.environment[key])||s.environment[key].length!==3||!s.environment[key].every((v:unknown)=>finite(v,-10000,10000))))fail('环境参数无效：'+key)
  if(s.environment.gaussianGroundSnap!==undefined&&typeof s.environment.gaussianGroundSnap!=='boolean')fail('环境参数无效：gaussianGroundSnap')
  // 高斯泼溅空间（环境级，一场一个）：路径规则同模型资产，空串 = 没有
  const env = s.environment
  if(env.gaussianSplat!==undefined&&(typeof env.gaussianSplat!=='string'||env.gaussianSplat!==''&&(!/^uploads\/[a-zA-Z0-9_./-]+\.(splat|ply|spz|ksplat)$/.test(env.gaussianSplat)||env.gaussianSplat.includes('..')||env.gaussianSplat.length>1024)))fail('环境参数无效：gaussianSplat 须为已上传的 .splat / .ply / .spz / .ksplat 路径')
  if(env.gaussianSplatName!==undefined&&(typeof env.gaussianSplatName!=='string'||env.gaussianSplatName.length>200))fail('环境参数无效：gaussianSplatName')
  if(env.gaussianSplatFormat!==undefined&&!['splat','ply','spz','ksplat'].includes(env.gaussianSplatFormat))fail('环境参数无效：gaussianSplatFormat')
  for(const key of ['gaussianSplatPosition','gaussianSplatRotation','gaussianSplatScale'] as const)if(env[key]!==undefined&&!vec(env[key]))fail('环境参数无效：'+key)
  if(env.gaussianSplatShDegree!==undefined&&![0,1,2].includes(env.gaussianSplatShDegree))fail('环境参数无效：gaussianSplatShDegree 只能是 0 / 1 / 2')
  if(s.environment.panoramaSource!==undefined&&s.environment.panoramaSource!==null&&(typeof s.environment.panoramaSource!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(s.environment.panoramaSource)))fail('全景来源节点无效')
  if (s.environment.panorama && (typeof s.environment.panorama !== 'string' || s.environment.panorama.startsWith('/') || s.environment.panorama.includes(':') || s.environment.panorama.includes('..'))) fail('全景须使用已上传的图片路径')
}
