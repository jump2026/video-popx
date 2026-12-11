import { existsSync, createReadStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, open, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { extname, relative, resolve } from 'node:path'
import { archive, localize } from '../archive.ts'
import { config, paths } from '../config.ts'
import { artifacts, db, edges, nodes } from '../db/index.ts'
import { extractFrame, probe } from '../pipeline/assemble.ts'
import {
  burnSubtitles, cropVideo, crossfade, separateAV,
  type Cue, type EditResult, type SubtitleStyle, type Transition, TRANSITIONS,
} from '../pipeline/edit.ts'
import { runSubtitleErase, eraseTarget, type EraseTarget } from '../pipeline/desub.ts'
import { ToolPreflightError } from './tool-execution.ts'
import { isTrustedOriginal, officialLastFrameOf } from './trusted.ts'
import type { EraseBox } from '../pipeline/edit.ts'
import { boxOf } from './groups.ts'
import { filmRatio } from './graph.ts'
import { NODE_SPECS } from './nodeTypes.ts'
import { outputFiles } from './run.ts'
import { VIDEO_EXT, AUDIO_EXT } from './media.ts'
import type { GraphNode } from './types.ts'

/**
 * 剪辑四件事落到画布上：裁剪、字幕、转场、首尾帧。
 *
 * `pipeline/edit.ts` 是「怎么切」，这一份是「切出来的东西算画布上的什么」。
 * 分两层的理由和 `breakdownLand.ts` 一样：切文件那层要能在预演脚本里裸跑，
 * 不该拖着一个数据库进去。
 *
 * **一个点数都不花。** 全是本机 ffmpeg，网关一次都不碰。所以：
 *
 *   - 产物行的 `points` 记 0、`model` 记 `ffmpeg`（`zeroArtifact` 那段注释讲了为什么
 *     不能写模型名 —— `deliveredBy` 那套统计会吃进假数据）；
 *   - 不进日限、不进账单，也**不需要 Agent 那道花钱确认**
 *     （`agent.ts` 的 `spends`）。剪辑该像撤销重做一样随手可做，
 *     每切一刀弹一次「要花 0 点，确认吗」是纯粹的骚扰。
 *
 * **为什么是"新建一个节点"而不是"改掉原来那个"**：原节点的视频是花钱生出来的，
 * 裁剪是有损重编码。就地覆盖等于拿一份劣化版盖掉付过费的原件，
 * 而用户下一句很可能是「裁多了，退回去」—— 那时原件已经没了。
 * 所以一律新建 + 连一条边回源节点：画布上一眼看得出这一刀是从哪儿切的，
 * 原件还在，不满意就删掉新的那个。
 *
 * 落库整件事包在一个事务里（跟 `landBreakdown` 同一个理由）。
 */

/** 新节点摆在源节点右边多远。跟 `graph.ts` / `breakdownLand.ts` 同一套数 */
const COL_GAP = 90
const ROW_GAP = 60

/** 这四件事的名字。`op` 这一格进 `data.editOp`，日后按它找回来 */
export type EditOp = 'crop' | 'subtitle' | 'desub' | 'transition' | 'frame' | 'separate-av' | 'vocals' | 'background' | 'audio-edit' | 'film'

export const EDIT_LABEL: Record<EditOp, string> = {
  film: '成片',
  'audio-edit':'音频编辑',
  vocals: '人声提取',
  background: '背景音提取',
  'separate-av': '音视频分离',
  crop: '裁剪',
  subtitle: '字幕',
  desub: '去字幕',
  transition: '转场',
  frame: '首尾帧',
}

export interface EditLanded {
  op: EditOp
  /** 新建出来的节点。首尾帧一次可能出两个（首 + 尾），其余都是一个 */
  nodes: { id: string; name: string; type: 'video' | 'image' | 'audio'; path: string }[]
  /** 参数被夹过的地方，逐条说给人听。直接来自 `pipeline/edit.ts` 的 notes */
  notes: string[]
  durationSeconds?: number
}

/**
 * 一个节点手里那段视频。
 *
 * 和 `run.ts` 的 `videoFrom` 判断同一件事，但入参不同：那一份收的是**上游**
 * （`Upstream`，带解析好的 files），这一份收的是节点本身 ——
 * 剪辑是对着"这张卡"下刀，不是对着"连进来的东西"下刀。
 *
 * `video-clip` 单独一支：它的成片不进 `artifacts`（`run.ts` 第 958 行那段），
 * 文件路径只在 `data.output` 里。漏掉这一支的症状是
 * 「成片节点上点裁剪，说找不到视频」，而片子明明在盘上、下载按钮还能用。
 */
export function videoOfNode(n: GraphNode): { path: string; name: string } | null {
  const name = n.name || '这一段'
  if (n.type === 'video-clip') {
    const p = n.data.output
    if (typeof p !== 'string' || !VIDEO_EXT.test(p)) return null
    return { path: resolve(config.dataDir, p), name }
  }
  const f = outputFiles(n).find((p) => VIDEO_EXT.test(p))
  return f ? { path: f, name } : null
}

export function separationSourceOfNode(n: GraphNode): {path:string;name:string}|null {
  const video=videoOfNode(n);if(video)return video
  const audio=outputFiles(n).find(p=>AUDIO_EXT.test(p))
  return audio?{path:audio,name:n.name||'音频'}:null
}

/** 拿到节点手里的视频，拿不到就抛一句说得清的话 */
async function sourceVideo(nodeId: string): Promise<{ node: GraphNode; path: string; name: string }> {
  const n = nodes.get(nodeId)
  if (!n) throw new Error(`节点 ${nodeId} 不在这张画布上`)
  const v = videoOfNode(n)
  if (!v) {
    throw new Error(
      `「${n.name || n.type}」手里没有视频，剪不了。` +
        '能剪的是生视频节点（跑完的）、成片节点，和上传了视频的素材节点',
    )
  }
  // 本机只做临时中转（2026-10-15）：视频可能只在云上，先拉回来；云上也没有才是真不在了
  if (!(await localize(v.path))) throw new Error(`「${v.name}」指着的视频文件不在了：${v.path}`)
  return { node: n, path: v.path, name: v.name }
}

// ---------------------------------------------------------------- 四件事

export interface CropParams {
  nodeId: string
  x?: number
  y?: number
  w?: number
  h?: number
  from?: number
  to?: number
}

export async function editCrop(p: CropParams, userId: string | null, signal?: AbortSignal): Promise<EditLanded> {
  const src = await sourceVideo(p.nodeId)
  const trusted = await isTrustedOriginal(src.path)
  const r = await cropVideo(src.path, paths.edit(src.node.filmId), p, signal)
  // 国际原片截过就不是原始产出了（domain/trusted.ts）：照切，但说清楚 —— 拿它给国际续拍，带写实人脸会被拦
  if (trusted) r.notes.push('这段是国际 Seedance 的原片，截 / 裁出来的这张国际不再认作原始产出：给国际续拍请整段连原片，或用末帧（官方尾帧）')
  /**
   * 落下来那张卡叫什么，看这一单**动的是空间还是时间**。
   *
   * 同一个 op 承两件事（`cropVideo` 一个进程里既切画框也掐时间段），
   * 但用户按的是两颗不同的按钮：画布动词条上「剪辑」只给 from/to，「裁剪」才给画框。
   * 一律写「· 裁剪」的话，掐完头尾的人会在画布上看到一张写着「裁剪」的卡 ——
   * 他没裁过任何东西，那三个字就是在骗他。
   *
   * 判据放在 `w`/`h` 上而不是 `from`/`to`：画框那条路可以顺带截一段
   * （`crop x y w h --from --to` 是合法的一单），而只给时间段就一定没动画框。
   */
  const trimOnly = !p.w && !p.h
  return archiveLanded(landOne('crop', [src.node], r, 'video', `${src.name} · ${trimOnly ? '剪辑' : '裁剪'}`, userId, {
    box: p.w || p.h ? { x: p.x ?? 0, y: p.y ?? 0, w: p.w, h: p.h } : null,
    from: p.from ?? null,
    to: p.to ?? null,
  }))
}

export interface SubtitleParams {
  nodeId: string
  cues: Cue[]
  style?: SubtitleStyle
}

export async function editSubtitle(p: SubtitleParams, userId: string | null, signal?: AbortSignal): Promise<EditLanded> {
  const src = await sourceVideo(p.nodeId)
  const r = await burnSubtitles(src.path, paths.edit(src.node.filmId), p.cues, p.style ?? {}, signal)
  return archiveLanded(landOne('subtitle', [src.node], r, 'video', `${src.name} · 字幕`, userId, {
    cues: p.cues.length,
    // 整份字幕存下来。重来一次时不用让用户再打一遍 —— 通常改的只是某一条的时间码
    script: p.cues,
    style: p.style ?? null,
  }))
}

export interface DesubParams {
  nodeId: string
  /** 给了就是框选擦除（不花钱）；不给就是智能擦除（先问视觉模型字幕在哪，那一问要钱） */
  boxes?: EraseBox[] | null
  target?: EraseTarget | null
}

/**
 * 去字幕。**两条路共用这一件** —— 差别只在 `boxes` 给没给。
 *
 * 落下来那张卡的名字要分得开：框选那条是人自己圈的，智能那条是模型找的，
 * 出了问题查起来是两个方向（框圈歪了 vs 模型认错了），
 * 卡上不写清楚，一周之后没人知道这张是怎么来的。
 */
export async function editDesub(p: DesubParams, userId: string | null, signal?: AbortSignal): Promise<EditLanded> {
  let target:EraseTarget, src:Awaited<ReturnType<typeof sourceVideo>>
  try {target=eraseTarget(p.target);src=await sourceVideo(p.nodeId)}
  catch(error){throw new ToolPreflightError(error instanceof Error?error.message:String(error),{cause:error})}
  const boxes = p.boxes && p.boxes.length ? p.boxes : null
  const r = await runSubtitleErase(src.path, paths.edit(src.node.filmId), boxes, signal, target)
  return archiveLanded(landOne('desub', [src.node], r, 'video',
    `${src.name} · ${target === 'watermark' ? '去水印' : '去字幕'}${boxes ? '（框选）' : ''}`, userId, {
      target,
      mode: boxes ? 'box' : 'auto',
      // 框存下来：重来一次不用再圈一遍，而且「擦的是哪一块」是这张卡唯一说得清的来历
      boxes: boxes ?? r.detected.map((d) => d.box),
      detected: boxes ? null : r.detected,
      points: r.points,
      model: r.model,
    }))
}

export interface TransitionParams {
  /** 按这个顺序接。**顺序就是数组顺序**，不重排 —— 用户给的顺序是他的意图 */
  nodeIds: string[]
  duration?: number
  transition?: Transition
}

export async function editTransition(p: TransitionParams, userId: string | null, signal?: AbortSignal): Promise<EditLanded> {
  if (!p.nodeIds?.length || p.nodeIds.length < 2) throw new Error('加转场至少要两段。一段片子没有接缝')
  const srcs = await Promise.all(p.nodeIds.map((id) => sourceVideo(id)))
  const filmIds = new Set(srcs.map((s) => s.node.filmId))
  if (filmIds.size > 1) throw new Error('这几段不在同一部片子里，接不了')
  const r = await crossfade(
    srcs.map((s) => ({ path: s.path, name: s.name })),
    paths.edit(srcs[0]!.node.filmId),
    { duration: p.duration, transition: p.transition },
    signal,
  )
  return archiveLanded(landOne(
    'transition',
    srcs.map((s) => s.node),
    r,
    'video',
    `${srcs.length} 段 · ${p.transition ?? 'fade'}`,
    userId,
    { clips: srcs.map((s) => s.name), duration: p.duration ?? null, transition: p.transition ?? 'fade' },
  ))
}

export interface FrameParams {
  nodeId: string
  /** 抽哪几帧。`first` / `last` / 一个秒数。给多个就一次抽多张 */
  at: ('first' | 'last' | number)[]
}

/**
 * 抽首尾帧。
 *
 * 切文件这一步**用的是 `assemble.ts` 现成的 `extractFrame`**，没在 `pipeline/edit.ts`
 * 里再写一遍 —— 接镜（上一镜末帧当下一镜首帧）本来就靠它，
 * 两份实现迟早会在「`last` 到底是倒数第几帧」上分叉。
 *
 * 落成 **image 节点**而不是 video：抽出来就是一张图，接下来的用法是当参考图、
 * 当下一镜的首帧。落成 video 节点的话卡片上会画一个点不动的播放器。
 */
export async function editFrame(p: FrameParams, userId: string | null): Promise<EditLanded> {
  const src = await sourceVideo(p.nodeId)
  const at = p.at?.length ? p.at : (['first', 'last'] as const).slice()
  const s = await probe(src.path)
  const dir = paths.edit(src.node.filmId)
  const notes: string[] = []

  const made: { path: string; label: string; at: 'first' | 'last' | number; official?: boolean }[] = []
  for (const a of at) {
    let real = a
    if (typeof a === 'number') {
      if (!Number.isFinite(a) || a < 0) throw new Error(`「${a}」不是一个秒数`)
      if (a > s.duration) {
        real = Math.max(0, s.duration - 0.05)
        notes.push(`${a} 秒超出片长（${s.duration.toFixed(2)} 秒），改抽 ${(real as number).toFixed(2)} 秒那一帧`)
      }
    }
    /*
     * 名字按**夹过之后**的秒数写，不是用户报的那个数。
     *
     * 用 `a` 的版本跑出来的卡叫「9999.00s」，而里面那一帧是第 7.95 秒 ——
     * notes 里确实说了「改抽 7.95 秒」，但卡片上的名字会跟着这张图一辈子，
     * 而那句说明只在当次回包里。data.sourceIn 记的也是 7.95，
     * 名字再写 9999 就成了同一个节点上两个互相打架的数。
     */
    const label = real === 'first' ? '首帧' : real === 'last' ? '末帧' : `${Number(real).toFixed(2)}s`
    // 文件名带随机后缀，同一个位置抽两次不互相覆盖（`pipeline/edit.ts` 文件头第 2 条）
    const tag = Math.random().toString(36).slice(2, 8)
    /*
     * 末帧：国际 Seedance 出的片带着上游给的官方尾帧（2026-10-19），有就原样拷它，不自己抽。
     * 自己抽的是重编码过的 JPEG，国际那边当参考图遇到写实人脸会拦；官方那张字节没动过、它认。
     * 拷贝不改字节，按内容登记的可信身份跟着走（domain/trusted.ts）。
     */
    const official = real === 'last' ? await officialLastFrameOf(src.path) : null
    if (official && await localize(official)) {
      const out = resolve(dir, `帧-${label}-${tag}${extname(official) || '.png'}`)
      await mkdir(dir, { recursive: true })
      await copyFile(official, out)
      made.push({ path: out, label, at: real, official: true })
      notes.push('末帧用的是上游给的官方尾帧（原样，没重新抽）')
      continue
    }
    const out = resolve(dir, `帧-${label}-${tag}.jpg`)
    await extractFrame(src.path, real, out)
    if (!existsSync(out)) throw new Error(`${label} 没抽出来，ffmpeg 没报错但文件不在`)
    made.push({ path: out, label, at: real })
  }

  return archiveLanded(landMany(
    'frame',
    [src.node],
    made.map((m) => ({
      type: 'image' as const,
      name: `${src.name} · ${m.label}`,
      file: m.path,
      params: m.official ? { at: m.at, officialLastFrame: true } : { at: m.at },
      // 这一帧在源片的第几秒。`first`/`last` 换算成真实秒数 ——
      // 接镜时下游要的是「哪一刻」，`"last"` 这个字对它没用
      data: { sourceIn: typeof m.at === 'number' ? m.at : m.at === 'first' ? 0 : s.duration },
    })),
    notes,
    userId,
    undefined,
  ))
}

export async function editSeparateAV(nodeId: string, userId: string | null, signal?: AbortSignal): Promise<EditLanded> {
  const src=await sourceVideo(nodeId);
  const result=await separateAV(src.path,paths.edit(src.node.filmId),signal);
  return archiveLanded(landMany('separate-av',[src.node],[
    {type:'audio',name:src.name+'_音轨',file:result.audio,params:{},data:{seconds:result.audioDurationSeconds}},
    {type:'video',name:src.name+'_无声',file:result.video,params:{},data:{seconds:result.durationSeconds,width:result.width,height:result.height}},
  ],[],userId,result.durationSeconds));
}

/** The browser does the media work; this endpoint streams, verifies, and lands its outputs. */
export async function landBrowserSeparation(nodeId:string,userId:string,requestId:string,sourceHash:string,audioBytes:number,body:AsyncIterable<Buffer>){
  if(!/^[a-f0-9-]{36}$/.test(requestId)||!/^[a-f0-9]{64}$/.test(sourceHash)||!Number.isInteger(audioBytes)||audioBytes<44||audioBytes>12*1024*1024)throw Error('本地分离参数无效')
  const src=await sourceVideo(nodeId)
  const digest=async()=>{const hash=createHash('sha256');for await(const chunk of createReadStream(src.path))hash.update(chunk);return hash.digest('hex')}
  if(await digest()!==sourceHash)throw Error('源视频已更换，请重新分离')
  const previous=()=>nodes.list(src.node.filmId,src.node.canvasId).filter(n=>n.data.browserSeparationId===requestId&&n.data.sourceHash===sourceHash&&n.data.sourceNodeId===nodeId)
  const recovered=():EditLanded|undefined=>{const found=previous();if(found.length!==2)return;return {op:'separate-av',nodes:found.map(n=>({id:n.id,name:n.name,type:n.type as 'audio'|'video',path:String(n.data.separationPath)})),notes:[]}}
  const existing=recovered();if(existing)return existing
  await mkdir(paths.edit(src.node.filmId),{recursive:true})
  const dir=await mkdtemp(resolve(paths.edit(src.node.filmId),'browser-split-'))
  const audio=resolve(dir,'audio.wav'),video=resolve(dir,'video.mp4')
  let landed=false
  try{
    const handles=await Promise.all([open(audio,'wx'),open(video,'wx')]);let total=0
    try{
      for await(const bytes of body){
        if(total+bytes.length>80*1024*1024)throw Error('本地分离结果过大')
        const audioPart=Math.min(bytes.length,Math.max(0,audioBytes-total))
        if(audioPart)await handles[0]!.writeFile(bytes.subarray(0,audioPart))
        if(audioPart<bytes.length)await handles[1]!.writeFile(bytes.subarray(audioPart))
        total+=bytes.length
      }
    }finally{await Promise.all(handles.map(h=>h.close()))}
    if(total<=audioBytes)throw Error('本地分离结果不完整')
    const [source,a,v]=await Promise.all([probe(src.path),probe(audio),probe(video)])
    if(!source.hasAudio||!a.hasAudio||a.width||v.hasAudio||v.width!==source.width||v.height!==source.height||Math.abs(a.duration-source.audioDuration)>.15||Math.abs(v.duration-source.videoDuration)>.15)throw Error('本地分离结果校验失败')
    if(videoOfNode(nodes.get(nodeId)!)?.path!==src.path||await digest()!==sourceHash)throw Error('源视频已更换，请重新分离')
    const concurrent=recovered();if(concurrent)return concurrent
    const common={browserSeparationId:requestId,sourceHash,sourceNodeId:nodeId,processingLocation:'browser'}
    const result=landMany('separate-av',[src.node],[
      {type:'audio',name:src.name+'_音轨',file:audio,params:{},data:{...common,seconds:a.duration,separationPath:relative(config.dataDir,audio)}},
      {type:'video',name:src.name+'_无声',file:video,params:{},data:{...common,seconds:v.duration,width:v.width,height:v.height,separationPath:relative(config.dataDir,video)}},
    ],[],userId,v.duration)
    landed=true;return await archiveLanded(result)
  }finally{if(!landed)await rm(dir,{recursive:true,force:true})}
}

/** A persisted job identity on each output makes landing recoverable after a crash. */
export async function landSeparatedStems(nodeId: string, pick: 'vocals' | 'background', result: {video:string;vocals:string;background:string;durationSeconds:number;audioDurationSeconds?:number;width:number;height:number}, userId: string | null, jobId: string) {
  const node=nodes.get(nodeId),source=node&&separationSourceOfNode(node)
  if(!node||!source)throw Error('源素材已删除或不可读取')
  const src={...source,node}
  const previous = nodes.list(src.node.filmId, src.node.canvasId).filter(n => n.data.separationJobId === jobId)
  if (previous.length) {
    if (previous.length !== (result.video?2:1)) throw Error('分离产物记录不完整')
    return { op: pick, nodes: previous.map(n => ({id:n.id,name:n.name,type:n.type as 'audio'|'video',path:String(n.data.separationPath)})), notes: [], durationSeconds: result.durationSeconds }
  }
  const common = { seconds: result.durationSeconds, separationJobId: jobId, separationModel: 'model_bs_roformer_ep_317_sdr_12.9755.ckpt' }
  const landed = landMany(pick, [src.node], [
    {type:'audio',name:src.name+'_'+(pick==='vocals'?'人声':'背景音'),file:result[pick],params:{},data:{...common,seconds:result.audioDurationSeconds??result.durationSeconds,separationPath:relative(config.dataDir,result[pick])}},
    ...(result.video?[{type:'video' as const,name:src.name+'_无声',file:result.video,params:{},data:{...common,width:result.width,height:result.height,separationPath:relative(config.dataDir,result.video)}}]:[]),
  ], [], userId, result.durationSeconds)
  return archiveLanded(landed)
}

// ---------------------------------------------------------------- 落库

/**
 * 切出来的文件也归档。
 *
 * 原来这一层**整个没有归档**（2026-08-26 对账时发现的：`edit/` 20 MB、
 * `breakdown/` 170 MB 全在本地、云上一份没有）。理由不是有意的取舍，
 * 是这两条路径从来没 import 过 `archive` —— 图和视频那条 `generate.ts` 早就有了，
 * 只有本机 ffmpeg 出的这两条漏了。
 *
 * 「反正是本机 ffmpeg 切的、重跑一遍就有」不成立：重跑的前提是**源视频还在**，
 * 而源视频是花过钱的产物，恰恰是最该只留一份在云上的那类东西。
 *
 * 放在事务外：`landMany` 是同步的（整件事一个事务），归档要发网络，塞不进去。
 * 失败也不影响这一单成立（`archive()` 自己不抛），漏掉的下次 `pop storage sync` 补。
 */
async function archiveLanded(l: EditLanded): Promise<EditLanded> {
  for (const n of l.nodes) await archive(n.path)
  return l
}

/** 一件剪辑出一个文件的那三种，走这条 */
function landOne(
  op: EditOp,
  sources: GraphNode[],
  r: EditResult,
  kind: 'video' | 'image',
  name: string,
  userId: string | null,
  params: Record<string, unknown>,
): EditLanded {
  const landed = landMany(
    op,
    sources,
    [{
      type: kind,
      name,
      file: r.path,
      params,
      data: { seconds: r.durationSeconds, width: r.width, height: r.height },
    }],
    r.notes,
    userId,
    r.durationSeconds,
  )
  return landed
}

/**
 * 真正写库那一步。**整件事一个事务。**
 *
 * 半落的后果和拉片那边一样：用户看到「裁好了」但画布上没有那张卡，
 * 而文件就在盘上 —— 比一个都没落难收拾。
 */
export function landMany(
  op: EditOp,
  sources: GraphNode[],
  outs: {
    type: 'video' | 'image' | 'audio'
    name: string
    /** 绝对路径 */
    file: string
    /**
     * 这一刀的参数。**只进 `data.editParams` 和产物行，不进节点 `params`。**
     *
     * `validateParams` 是白名单，节点 `params` 里出现一个 spec 没声明的键就直接报
     * 「image节点没有参数 box」—— 而节点 params 是会原路发回页面再存回来的。
     * 也就是说塞进去当场看不出问题，等用户下一次拖这张卡才炸，
     * 而那时报的错跟剪辑毫无关系。视频节点唯一进 params 的是 `tier`，它是 spec 里有的。
     */
    params: Record<string, unknown>
    data: Record<string, unknown>
  }[],
  notes: string[],
  userId: string | null,
  durationSeconds: number | undefined,
): EditLanded {
  const filmId = sources[0]!.filmId
  const anchor = sources[sources.length - 1]!
  const made: EditLanded['nodes'] = []

  db.exec('BEGIN')
  try {
    // 摆在源节点右边一列，多张往下排。跟拉片那边一样只往右一列 ——
    // 那一列的位置本身就是「这是它切出来的」这句话
    const rows = outs.map((o) => NODE_SPECS[o.type].size)
    const base = {
      x: anchor.x + boxOf(anchor).w + COL_GAP,
      y: clearY(filmId, anchor.canvasId, anchor.x + boxOf(anchor).w + COL_GAP, anchor.y, rows),
    }
    // 逐张累加**真实卡高**。这儿曾经写的是 `i * ROW_GAP * 3`（180），
    // 而 image / video 的卡是 350 高 —— 一次抽四帧，四张卡两两叠掉 170 像素
    let dy = 0
    for (const [i, o] of outs.entries()) {
      const horizontal=op==='vocals'||op==='background'||op==='separate-av'
      const previous=horizontal&&made.length?nodes.get(made[made.length-1]!.id):null
      const x=previous?previous.x+boxOf(previous).w+COL_GAP:base.x
      const y=horizontal?clearY(filmId,anchor.canvasId,x,anchor.y,[rows[i]!]):base.y+dy
      const rel = relative(config.dataDir, o.file)
      const n = nodes.create(filmId, {
        type: o.type,
        name: o.name,
        x,
        y,
        /**
         * 视频节点的档位必须显式写 draft。
         *
         * `outputFiles` 按节点自己那格 tier 查产物（默认 draft），
         * 产物行写成别的档，卡片上就是一句「还没有视频」而文件明明在盘上 ——
         * `breakdownLand.ts` 第 77 行那段注释记的是同一个坑，踩过一次了。
         */
        canvasId: anchor.canvasId,
        params: o.type === 'video' ? { tier: 'draft' } : o.type === 'audio' ? {path:rel} : {},
        data: {
          ...o.data,
          editOp: op,
          editParams: o.params,
          editLabel: EDIT_LABEL[op],
          editFrom: sources.map((s) => s.id),
          editFromName: sources.map((s) => s.name || s.type).join(' + '),
          editAt: Date.now(),
          editNotes: notes,
        },
      })
      if(o.type!=='audio'){
      const a = artifacts.create({
        filmId,
        nodeId: n.id,
        kind: o.type,
        tier: o.type === 'video' ? 'draft' : null,
        // 见文件头：本机 ffmpeg 切的，写模型名会污染 deliveredBy 那套统计
        model: 'ffmpeg',
        prompt: o.name,
        // 裁剪自己也有一格 from（起点秒数），别让来源标记盖掉它
        params: { ...o.params, from: `edit:${op}`, ...(o.params.from !== undefined && { sourceFrom: o.params.from }) },
        userId,
      })
      artifacts.patch(a.id, { status: 'completed', path: rel, points: 0, error: null })
      }

      // 边：每一个源 → 这个新节点。`createdAt` 手写递增，
      // 免得一批边落在同一毫秒里、入边顺序变成 SQLite 的心情（`edges.create` 那段注释）
      for (const [j, s] of sources.entries()) {
        edges.create(filmId, { sourceId: s.id, targetId: n.id, createdAt: Date.now() + i * 10 + j })
      }
      made.push({ id: n.id, name: n.name, type: o.type, path: rel })
      dy += rows[i]!.h + ROW_GAP
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  return { op, nodes: made, notes, durationSeconds }
}

/**
 * 智能剪辑卡手动导出之后，把成片落到它下游那张「成片」视频卡上（2026-10-10，画布形状：
 * 分镜 → 智能剪辑卡（只放时间线）→ 成片视频卡（片子在这张上））。
 *
 * 下游已经有一张就在它上面加一版（同一张卡、换新画面，老版本留在产物行里），没有才新建一张连过去 ——
 * 用户在剪辑台加了字幕再导出、助手改了时间线再导出，都刷新同一张。「导出之后落在哪」是用户拍板定的。
 *
 * 文件另存一份硬链接（同盘，不占空间）而不是两张卡指同一个路径：
 * 哪天删成片卡顺手清文件，不该把智能剪辑卡上那份一起带走。
 */
export async function landFilmCard(clip: GraphNode, file: string, info: { durationSeconds: number; width: number; height: number }, userId: string | null): Promise<{ id: string; name: string; created: boolean }> {
  const { link, copyFile } = await import('node:fs/promises')
  const own = file.replace(/(\.[a-z0-9]+)$/i, '-film$1')
  await link(file, own).catch(() => copyFile(file, own))
  await archive(relative(config.dataDir, own))
  const data = { seconds: info.durationSeconds, width: info.width, height: info.height }
  const existing = edges.outgoing(clip.id).map((e) => nodes.get(e.targetId)).find((n): n is GraphNode => !!n && n.type === 'video' && n.data.editOp === 'film')
  if (existing) {
    const a = artifacts.create({ filmId: clip.filmId, nodeId: existing.id, kind: 'video', tier: 'draft', model: 'ffmpeg', prompt: existing.name, params: { from: 'edit:film', clip: clip.id }, userId })
    artifacts.patch(a.id, { status: 'completed', path: relative(config.dataDir, own), points: 0, error: null })
    nodes.update(existing.id, { data: { ...existing.data, ...data, editAt: Date.now() } })
    return { id: existing.id, name: existing.name, created: false }
  }
  const name = typeof clip.data.filmName === 'string' && clip.data.filmName.trim() ? clip.data.filmName.trim() : '成片'
  const landed = landMany('film', [clip], [{ type: 'video', name, file: own, params: { clip: clip.id }, data }], [], userId, info.durationSeconds)
  return { id: landed.nodes[0]!.id, name, created: true }
}

/**
 * 给这一批新卡找一条不压别人的横带。**照 `breakdownLand.ts` 的 `clearY` 抄的，同一个理由。**
 *
 * 不找的话，同一个源节点上剪第二刀，新卡的坐标跟第一刀**一模一样** ——
 * 画布上看着只多了一张，用户以为第二刀没生效（实测：一个源上连切裁剪/字幕/首尾帧，
 * 七张卡全落在 812,100）。而这时候文件都在盘上、边也连好了，
 * 「看着没生效」比真没生效更难查。
 *
 * 只往下让不往右让：往右让就跑出「源节点右边那一列」，
 * 而那一列的位置本身就是「这是从它切出来的」这句话。
 * 让不开（200 次 = 12000 像素）就压着摆 —— 压着总比丢在画布外面找不着强。
 */
function clearY(filmId: string, canvasId: string, x: number, y0: number, rows: { w: number; h: number }[]): number {
  const w = Math.max(...rows.map((r) => r.w))
  const h = rows.reduce((s, r) => s + r.h + ROW_GAP, 0) - ROW_GAP
  // 分组框不算：它是别人的容器，压在它上面没有视觉问题（拉片那边同一个判断）
  const fr = filmRatio(filmId)
  const others = nodes.list(filmId, canvasId).filter((n) => n.type !== 'group').map((n) => boxOf(n, fr))
  let y = y0
  for (let i = 0; i < 200; i++) {
    const box = { x, y, w, h }
    if (!others.some((o) =>
      o.x < box.x + box.w && box.x < o.x + o.w && o.y < box.y + box.h && box.y < o.y + o.h
    )) return y
    y += ROW_GAP
  }
  return y
}

/**
 * 给调用方（Agent / HTTP / CLI）用的清单：支持哪些转场。
 *
 * 连着 `Cue` / `SubtitleStyle` / `Transition` 一起从这一层再出口一次 ——
 * 上面那三个调用方都不该直接 import `pipeline/`（那一层的约定是"能裸跑"，
 * 它随时可能只为本机切文件而变），领域层这一份才是对外的形状。
 */
export const EDIT_TRANSITIONS = TRANSITIONS
export type { Cue, SubtitleStyle, Transition } from '../pipeline/edit.ts'
