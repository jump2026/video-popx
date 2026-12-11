import { execFile } from 'node:child_process'
import { mediaToolEnv } from '../net-env.ts'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { archive, ensureLocal } from '../archive.ts'
import { config, paths } from '../config.ts'
import { artifacts, films, shots } from '../db/index.ts'
import { seedanceRefMedia } from '../gateway/seedance.ts'
import type { VideoTier } from '../domain/types.ts'

const run = promisify(execFile)

/**
 * 用 ffmpeg 把各镜头拼成成片。
 *
 * **两条路，按片段规格是否一致来分：**
 *
 * - 全都同规格 → concat **demuxer** + `-c copy`。无损，几秒完成。
 * - 有一段对不上 → **先逐段归一化成同一套参数，再流拷贝拼**。慢，
 *   但编码格式/分辨率/帧率/音轨四种不一致一次全吃掉。
 *
 * 转码这条以前也走 demuxer，只把编码器换成 libx264 —— 那是错的，而且**是静默错的**。
 * demuxer 把整份清单当**一路流**解，解码器按第一个文件锁死；后面出现别的编码格式，
 * 包就喂给了错的解码器：
 *
 * ```
 * [h264] No start code is found.
 * [h264] Error splitting the input into NAL units.
 * [dec:h264] Error submitting packet to decoder: Invalid data found
 * ```
 *
 * 那几段的每一帧都被丢掉，**而 ffmpeg 仍然 exit 0**。
 * 2026-08-11 用户报的「拼片只能拼 1 分钟」就是它：成片节点连了 10 段共 106.54 秒，
 * 前 7 段 h264、后 3 段 hevc 3840x2160，拼出来 61.46 秒 —— 正好是第 7 段末尾。
 * 不是有 60 秒上限（代码里从来没有 `-t`），是**在换编码格式那一刀断掉**。
 * 分辨率中途从 1440p 掉到 720p 它还能自己重建滤镜，换编码器接不住。
 *
 * 所以下面拼完一定要 `probe` 一次真实时长跟预期对账 —— ffmpeg 的退出码不可信。
 */

export interface AssembleResult {
  path: string
  shots: number
  durationSeconds: number
  /** 是否被迫重新编码（有损、慢） */
  reencoded: boolean
  /** 该有片段却没有的：按分镜拼时是镜号，按画布拼时是节点名 */
  missing: string[]
}

export interface AssembleOptions {
  /**
   * 明确要拼哪些片段、按什么顺序。画布上的成片节点用它 ——
   * 只连了第 1、3 镜进来就只拼这两条，不该替用户把第 2 镜也塞进去。
   * 不传就按分镜顺序拼全片（CLI 和分镜表视图走这条）。
   */
  clips?: { label: string; file: string | null }[]
  /** 输出文件名后缀，让画布拼的片子不覆盖全片。**只管好认，不保证唯一** —— 唯一性归 `key` */
  suffix?: string
  /**
   * 让这一条片子的文件名跟别人分开的那截。**调用方必须传一个真正唯一的东西**
   * （画布上就是节点 id），不要传名字 —— 两张卡重名、或者都没名字，就是同一个文件。
   *
   * 为什么不能塞进 `suffix` 了事：`sanitize` 带 `.slice(0, 60)`，中文卡名一长
   * 尾巴上那截 id 正好被这一刀切掉，看着传了唯一值，落盘照样撞。所以这里单独收、
   * 拼在最后、只洗非法字符**不截断**。
   *
   * 同一个节点重跑覆盖自己是**对的**：成片没有 variant 这一说，卡上就该是最新那条。
   * 要挡的只是「不同节点写到同一个文件」。
   */
  key?: string
}

export async function probe(file: string): Promise<{ codec: string; audioCodec: string; format: string; width: number; height: number; fps: string; duration: number; hasAudio: boolean; videoDuration:number; audioDuration:number; videoSignature:string; streamSignature:string; videoStart:number }> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error',
    '-show_data_hash','sha256',
    '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,duration,time_base,start_time,pix_fmt,profile,level,sample_aspect_ratio,sample_rate,channels,channel_layout,extradata_hash:format=duration,format_name',
    '-of', 'json',
    file,
  ], { timeout: 15_000, env: mediaToolEnv(file) })
  const j = JSON.parse(stdout) as {
    streams: { codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string; duration?:string }[]
    format: { duration?: string; format_name?: string }
  }
  const raw=j.streams as unknown as Record<string,unknown>[]
  const signature=(rows:Record<string,unknown>[],keys:string[])=>JSON.stringify(rows.map(row=>keys.map(key=>row[key]??null)))
  const v = j.streams.find((s) => s.codec_type === 'video')
  const a = j.streams.find((s) => s.codec_type === 'audio')
  return {
    videoSignature:signature(raw.filter(s=>s.codec_type==='video').slice(0,1),['codec_name','width','height','r_frame_rate','pix_fmt','profile','level','sample_aspect_ratio','extradata_hash']),
    streamSignature:signature(raw,['codec_type','codec_name','time_base','start_time','sample_rate','channels','channel_layout','extradata_hash']),
    videoStart:Number(raw.find(s=>s.codec_type==='video')?.start_time||0),
    codec: v?.codec_name ?? '',
    audioCodec: a?.codec_name ?? '',
    format: j.format.format_name ?? '',
    width: v?.width ?? 0,
    height: v?.height ?? 0,
    fps: v?.r_frame_rate ?? '',
    duration: Number(j.format.duration ?? 0),
    hasAudio: j.streams.some((s) => s.codec_type === 'audio'),
    videoDuration: Number(v?.duration) || Number(j.format.duration ?? 0),
    audioDuration: Number(a?.duration) || Number(j.format.duration ?? 0),
  }
}

/**
 * 装配成片。
 * @param tier 用哪一档视频；成片缺失时不会偷偷拿草稿顶replace，而是报出来。
 */
export async function assembleFilm(
  filmId: string,
  tier: VideoTier = 'final',
  opts: AssembleOptions = {},
): Promise<AssembleResult> {
  const film = films.get(filmId)
  if (!film) throw new Error(`影片 ${filmId} 不存在`)

  const source =
    opts.clips ??
    shots.list(filmId).map((s) => {
      const a = artifacts.selected(s.id, 'video', tier)
      return { label: String(s.shotNumber), file: a?.path ? resolve(config.dataDir, a.path) : null }
    })
  if (!source.length) throw new Error(opts.clips ? '成片节点上游没有任何视频节点' : '这部片还没有分镜')

  const clips: { label: string; file: string }[] = []
  const missing: string[] = []
  for (const c of source) {
    // 本地没有就先从云端拉回来：容器换过一台之后 data/ 是空的，
    // 而 ffmpeg 只吃本地文件 —— 不拉的话拼片会报「所有镜头都缺」，
    // 可那些视频明明还在，只是不在这台机器的盘上。
    const here =
      !!c.file && (existsSync(c.file) || (await ensureLocal(relative(config.dataDir, c.file))))
    if (here) clips.push({ label: c.label, file: c.file! })
    else missing.push(c.label)
  }
  if (opts.clips && missing.length) {
    throw new Error(`拼接素材不可用：${missing.join('、')}。请确认这些卡片已有可播放的视频，以及所选版本的文件是否完整；未生成新视频，原成片保留。`)
  }
  if (!clips.length) {
    throw new Error(`没有任何 ${tier === 'final' ? '成片' : '草稿'}视频可以拼接`)
  }

  const probes = await Promise.all(clips.map((c) => probe(c.file)))
  const first = probes[0]!
  // 同分辨率/帧率不代表可直接拼接：时间基准、音轨参数与编码配置也必须一致。
  // 仅封装/音轨不同则保留视频流，只归一化时间基准和音频，避免无谓重编码。
  const videoUniform=probes.every(p=>p.videoSignature===first.videoSignature&&Math.abs(p.videoStart)<.001)
  const uniform=videoUniform&&probes.every(p=>p.streamSignature===first.streamSignature&&Math.abs(p.duration-p.videoDuration)<.05)


  const outDir = paths.out(filmId)
  await mkdir(outDir, { recursive: true })
  // 三段各司其职：档位分档、suffix 给人看（会被 sanitize 截到 60）、key 保唯一（不截）
  const tag = [opts.clips ? 'selected' : tier, opts.suffix ? sanitize(opts.suffix) : '', opts.key ? safeKey(opts.key) : '']
    .filter(Boolean)
    .join('-')
  const listFile = resolve(outDir, `concat-${tag}.txt`)
  await writeFile(listFile, clips.map((c) => `file '${c.file.replace(/'/g, "'\\''")}'`).join('\n'))

  const output = resolve(outDir, `${sanitize(film.title)}-${tag}.mp4`)
  const expected = probes.reduce((n, p) => n + (uniform?p.duration:p.videoDuration), 0)
  await mkdir(paths.cache(), { recursive: true })
  const workKey=randomUUID(),staged=resolve(paths.cache(),'assembled-'+workKey+'.mp4')

  const temps: string[] = [staged]
  let made: { duration: number }
  try {
    // 真正送去拼的清单。同质时就是上面那份原片清单；非同质时是归一化之后的副本清单。
    let feed = resolve(paths.cache(),'concat-'+workKey+'.txt')
    temps.push(feed)
    await writeFile(feed,clips.map(c=>"file '"+c.file.replace(/'/g,"'\\''")+"'").join('\n'))

    if (!uniform) {
      // 目标画幅**取像素最多的那一段**，不取首段：用户拍的板是「4K 那几段一个像素不丢」。
      // 按面积挑而不是分别取最大宽高 —— 后者在片段比例不一致时会拼出一个谁也不是的画幅。
      const big = probes.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a))
      const [W, H] = [evenUp(big.width), evenUp(big.height)]
      // 帧率取最高，免得把高帧率的段抽帧抽掉
      const fps = Math.max(...probes.map((p) => rate(p.fps))) || 24
      // 音轨这条**保持原判断不动**：首段有音轨就出音轨，没有就整片无声。
      // 没音轨的段垫等长静音，是为了让每段的流数一致 —— 少一条流，拼接处的音频
      // 就会往前顶，音画一路错开（旧代码的注释写了「补静音轨」，但下面并没有补）。
      const withAudio = first.hasAudio

      await mkdir(paths.cache(), { recursive: true })
      const key = workKey

      // **一段一段单独转，不用 concat filter 一把梭。**
      // filter 那条要同时打开全部 N 路输入：十段里三段是 4K HEVC，
      // 十路解码 + 十路缩放到 4K + 一路 4K x264 一起开，12 GB 的 cgroup 直接 OOM，
      // ffmpeg 被 SIGKILL（stderr 里连报错都没有，只有进度戛然而止）。
      // 逐段转的内存只跟**单段**有关，段数再多也不涨；转完全都是同一套参数，
      // 最后那一拼就能走无损流拷贝。
      for (let i = 0; i < clips.length; i++) {
        const p = probes[i]!
        const t = resolve(paths.cache(), `norm-${key}-${String(i).padStart(3, '0')}.mp4`)
        const a = ['-y', '-i', clips[i]!.file]
        if (withAudio && !p.hasAudio) {
          a.push('-f', 'lavfi', '-t', String(p.videoDuration), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000')
        }
        // decrease + pad：等比缩到装得下，再居中垫黑边。不拉伸、不裁切。
        // setsar 必须有，否则各段像素宽高比对不上，最后流拷贝会被拒。
        if(!videoUniform)a.push(
          '-vf',
          `setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${fps}`,
        )
        a.push('-map', '0:v:0')
        if (withAudio) a.push('-map', p.hasAudio ? '0:a:0' : '1:a:0', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2','-af','asetpts=PTS-STARTPTS,apad,atrim=duration='+p.videoDuration)
        else a.push('-an')
        if(videoUniform)a.push('-c:v','copy')
        else a.push('-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p')
        a.push('-video_track_timescale','90000','-t',String(p.videoDuration),t)
        temps.push(t)
        await run('ffmpeg', a, { maxBuffer: 32 * 1024 * 1024 })
      }

      // 视频编码配置不同时整批归一，避免混用 SPS；一致时整批保留视频流。
      feed = resolve(paths.cache(), `norm-${key}.txt`)
      temps.push(feed)
      await writeFile(feed, temps.filter((t) => t!==staged&&t.endsWith('.mp4')).map((t) => `file '${t}'`).join('\n'))
    }

    await run('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', feed, '-c', 'copy', '-movflags', '+faststart', staged], {
      maxBuffer: 32 * 1024 * 1024,
    })

    // **拼完一定要对账。** ffmpeg 丢掉整整三段还能 exit 0（见文件顶部那段），
    // 所以「命令没抛错」不等于「片子拼全了」—— 只有量出来的时长算数。
    // 容差按段数放：每个拼接点都可能差零点几帧的取整。
    made = await probe(staged)
    const tol = Math.max(.15, clips.length * .12)
    if (Math.abs(made.duration - expected) > tol) {
      throw new Error(
        '合成时长 '+made.duration.toFixed(2)+' 秒，预期 '+expected.toFixed(2)+' 秒，相差 '+Math.abs(expected-made.duration).toFixed(2)+' 秒，未替换原成片。'+
          `通常是某一段的编码格式或画幅跟前面对不上。片段清单在 ${relative(config.dataDir, listFile)}`,
      )
    }
    await rename(staged,output)
  } finally {
    // 中间件删干净。失败时也删 —— 4K 的中间件一部片就是好几个 G。
    await Promise.all(temps.map((t) => rm(t, { force: true })))
  }

  // 成片也归档。它没有产物行（ffmpeg 产物可再生，从来不入库），
  // 但对用户来说它就是最终交付物，掉了要重拼 —— 而重拼的前提是各镜头视频还在。
  await archive(relative(config.dataDir, output))

  return {
    path: relative(config.dataDir, output),
    shots: clips.length,
    // 报**量出来的**时长，不报各段探测值之和。以前报的是后者，
    // 于是丢了三段还在跟用户说「拼了 10 段共 106.54 秒」。
    durationSeconds: Math.round(made.duration * 100) / 100,
    reencoded: !uniform,
    missing,
  }
}

const sanitize = (s: string) => s.replace(/[/\\:*?"<>|\s]+/g, '_').slice(0, 60) || 'film'

/**
 * `AssembleOptions.key` 的清洗。**故意不截断** —— 截断正是它要防的那个 bug
 * （`sanitize` 那把 60 会把拼在后面的 id 尾巴切掉）。id 是调用方给的，
 * 而画布 Agent 会自己编，所以只留文件名安全字符。
 */
const safeKey = (s: string) => s.replace(/[^0-9A-Za-z_-]/g, '') || 'x'

/** 编码器只吃偶数宽高；往上取，不往下取（往下会把画布做得比源还小一像素） */
const evenUp = (n: number) => Math.max(2, n + (n % 2))

/** ffprobe 的 r_frame_rate 是 "24/1" 这种分数 */
const rate = (s: string) => {
  const [a, b] = s.split('/')
  const n = Number(a) / (Number(b) || 1)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * 同一个缓存文件正在做 → 共用一个 promise，做完的直接命中。
 * `fitReference` 和 `fitFrame` 都走这儿，两边的缓存键不同所以不会互相认领。
 *
 * **为什么非有这道闸不可**（2026-08-22 用户报的现场）：一批镜头共用同一张参考图、
 * 同一个目标比例，`Promise.all` 一起发出去 —— 缓存键是 sha1(源文件:WxH)，
 * 于是**几路算出同一个 out，也就同一个 tmp**。原来那个临时名是死的 `out.tmp.jpg`：
 *
 *     A: existsSync(out) 假 → ffmpeg 写 out.tmp.jpg
 *     B: existsSync(out) 假 → ffmpeg -y **覆盖同一个** out.tmp.jpg
 *     A: mv tmp out → 成功，tmp 没了
 *     B: mv tmp out → ENOENT，抛给上面那层 catch
 *
 * 卡上那句「参考图垫画幅失败，改用原图：…（mv: 对 … 调用 stat 失败）」就是 B。
 * 后果不是崩，是**那一镜送出去的是没垫过的原图，画幅可能不准** ——
 * 而这正是 fitReference 存在的全部理由，等于这一镜白垫了。
 * 更坏的一种是 A 和 B 的目标尺寸相同但 ffmpeg 还没写完就被 -y 截断，
 * mv 成功、out 是半个文件。
 *
 * 三件事一起补，缺一件都还有缝（`thumb.ts` / `strip.ts` 早就是这么写的，
 * 这两个函数是漏了）：
 *   1. `inflight` —— 同进程内同一个 out 只做一次，后来的等前面那个；
 *   2. 临时名带 `process.pid` —— 跨进程（预演实例、重启期间）不撞同一个 tmp；
 *   3. `rename` 而不是 `mv` 子进程 —— 同文件系统内原子，读的人要么看见旧的要么看见新的。
 */
const fitting = new Map<string, Promise<string>>()

async function fitOnce(src: string, out: string, vf: string): Promise<string> {
  if (existsSync(out)) return out
  const running = fitting.get(out)
  if (running) return running
  const task = (async () => {
    await mkdir(paths.cache(), { recursive: true })
    const tmp = `${out}.${process.pid}.tmp.jpg`
    try {
      await run('ffmpeg', ['-y', '-v', 'error', '-i', src, '-vf', vf, '-q:v', '2', tmp])
      await rename(tmp, out)
      return out
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => {})
      throw err
    }
  })()
  fitting.set(out, task)
  try {
    return await task
  } finally {
    fitting.delete(out)
  }
}

/**
 * 把参考图垫成目标画幅，垫完的那份才送去出图。
 *
 * 这是「渠道不兑现 aspectRatio」那件事的**真正解法**，实测出来的：
 * 同一个模型（gemini-3-pro-image）、同一条渠道（gemini_y）、同一句提示词、同样请求 9:16，
 *   送 1998x848 的横向三视图 → 回 1583x672 横图（然后只能裁成 378x672，丢 76% 像素）
 *   把那张三视图垫成 1080x1920 竖幅 → 回 768x1365，**精确的 9:16**，而且是按竖幅重新构的图
 * 结论：**附件的画幅盖过 aspectRatio 参数**。以前每次拿回横图，不是渠道有毛病，
 * 是我们自己送了横的锚进去。
 *
 * 用 pad 不用 crop：垫黑边不丢内容，裁切会把三视图切掉一半人物 ——
 * 参考图上的每一寸都是花钱买来的锚，不能为了凑比例扔掉。
 * 实测垫出来的黑边不会出现在结果里（模型把它当画布边界，不当画面内容）。
 *
 * 按（源文件 + 目标比例）缓存：同一张三视图会被一部片的每一镜反复用到。
 */
export async function fitReference(file: string, targetRatio: number): Promise<string> {
  const { width, height } = await probe(file)
  // 量不出尺寸（不是图？）或者比例本来就对：原样送，不做无谓的重编码
  if (!width || !height) return file
  if (Math.abs(width / height - targetRatio) / targetRatio < 0.01) return file

  // 垫成刚好能装下原图的目标比例画布，长边不变 —— 不放大，不丢像素。
  //
  // **取偶只能往上取。** 往下取会在源图长边是奇数时把画布做得比原图还小一像素，
  // 而 ffmpeg 的 pad 不能缩（`Padded dimensions cannot be smaller than input dimensions`），
  // 整条 still 任务当场抛在这儿。真踩过：一张 2561x1080 的场景参考图垫 16:9，
  // 画布算成 2560x1440，比源图窄 1px，两镜静帧全没跑起来。
  // 再套一层 Math.max 兜住源尺寸，是防 round 往下取的那半像素。
  const even = (n: number) => Math.max(2, n + (n % 2))
  const [cw, ch] =
    width / height > targetRatio
      ? [even(width), even(Math.max(height, Math.round(width / targetRatio)))]
      : [even(Math.max(width, Math.round(height * targetRatio))), even(height)]

  const key = createHash('sha1').update(`${file}:${cw}x${ch}`).digest('hex').slice(0, 16)
  const out = resolve(paths.cache(), `ref-${key}.jpg`)
  return fitOnce(file, out, `pad=${cw}:${ch}:(ow-iw)/2:(oh-ih)/2:black`)
}

/**
 * 把**首帧**裁成目标画幅，裁完那份才送去生视频。
 *
 * 和上面 `fitReference` 是同一件事的两种做法，分开是因为首帧和参考图的性质不同：
 *   参考图 → **垫**。黑边不会进画面（模型把它当画布边界），每一寸内容都留着。
 *   首帧   → **裁**。垫出来的黑边就是第 0 帧的一部分，整条片子会带着两道黑框动 ——
 *            用户要的 9:16 是画面本身是竖的，不是横画面外面糊一圈黑。
 *
 * 用户 2026-08-13 报的就是这件事：拿截图工具截了一张不规则的图连进生视频卡、
 * 比例选 9:16，出来的片子不是 9:16。原因是这条路上**一步都没垫过也没裁过** ——
 * `produceImage` 有 `fitReference`，`produceVideo` 什么都没有，
 * 于是首帧的画幅一路盖过卡上那格比例。
 *
 * 写进缓存、**绝不就地改源文件**：源文件是用户自己传上来的素材，
 * 覆盖它等于毁掉他手上的东西（`normalizeAspect` 那种就地覆盖只能对我们自己生成的图用）。
 */
export async function fitFrame(file: string, targetRatio: number): Promise<{ path: string; changed: boolean; from: string; to: string }> {
  const { width, height } = await probe(file)
  const from = `${width}x${height}`
  if (!width || !height || Math.abs(width / height - targetRatio) / targetRatio < 0.01) {
    return { path: file, changed: false, from, to: from }
  }
  const even = (n: number) => Math.max(2, n - (n % 2))
  const [cw, ch] =
    width / height > targetRatio
      ? [even(Math.round(height * targetRatio)), even(height)]
      : [even(width), even(Math.round(width / targetRatio))]

  const key = createHash('sha1').update(`${file}:crop:${cw}x${ch}`).digest('hex').slice(0, 16)
  const out = await fitOnce(file, resolve(paths.cache(), `frame-${key}.jpg`), `crop=${cw}:${ch}`)
  return { path: out, changed: true, from, to: `${cw}x${ch}` }
}

/**
 * 送去生视频的图，长边上限。
 *
 * **上游不报这个数** —— `/v1/videos/models` 那 17 个字段里没有任何一栏讲图片尺寸
 * （`maxReferenceImages` 只管张数）。所以和这个文件底下那几个参考素材时长上限一样，
 * 是明知故犯的一处写死。
 *
 * 4096 是 2026-08-25 从生产库和日志里数出来的两端之间取的：
 *   · 被拒的：全库 6 条 `400 invalid_request` 全部是同一张 6400x4000 裁成
 *     6400x3600 送出去的，`MiniMax-H3` 和 `MiniMax-H3-Official-768P` 上各 3 次；
 *   · 跑通的：2752x1536 / 2560x1440 / 1984x1116 / 1344x768 一次都没触发过。
 * 上游哪天松了，我们最多是缩多了 —— 而缩多了在这条路上是没有代价的，见下。
 */
export const VIDEO_IMAGE_EDGE_MAX = 4096

/**
 * 送去生视频的图，**短边下限**。上限那条的镜像，两条都是明知故犯的写死。
 *
 * 2026-08-26 从生产库里数出来的：全库 218 单跑通的视频，
 * **没有一单**带过短边 ≤300px 的参考图或首尾帧；而带过的 5 单**全部**被顶回
 * `400 invalid_request Invalid video generation request.` ——
 * `MiniMax-H3` ×2、`MiniMax-H3-Official-768P` ×1、`sd5-seedance-2.0` ×1
 * （另一单同图重跑）。那 5 单里的那张图是 38x38，用户误传的一张企业微信截图。
 *
 * 300 这个数不是猜的：MiniMax 和火山 Seedance 两家公开的入参规矩里
 * 写的都是「短边像素 > 300px」，而被拒的正好是这两家、omni 那一家收下了。
 * 上游哪天松了，我们最多是多说一句废话 —— 这条只用来解释 400，不拦请求。
 */
export const VIDEO_IMAGE_EDGE_MIN = 300

/**
 * 一张刚落盘的图，量一次尺寸，顺带判「当参考图够不够大」。够就 `note: null`。
 *
 * 为什么要在**上传那一刻**说，而不是等 `generate.ts` 的 `badImageSizeHint`
 * 去翻译上游回的 400：那句话说得一样清楚，但用户得先花一次「节点变红」才看得到，
 * 而这张图从进画布到被连上去，中间可能隔着半小时和二十张卡 ——
 * 到那时他早忘了是哪一张了。上传这一刻是唯一「他手里正拿着这张图」的时刻。
 * 2026-08-26 那单就是这么长出来的：企业微信截图 38x38 传进来，
 * 26 分钟后连上视频节点，之后连挂 5 单。
 *
 * **只提示，不拒收**，三条理由：
 *   - 上传路不判用途 —— 同一张图当封面、当拉片素材、当图生图的参考都合法，
 *     只有「送去生视频」这一条路上短边才是硬要求；
 *   - 门槛是我们从 5 单被拒里反推的（见上面那段），不是网关声明的。
 *     拿一个反推出来的数去拒收用户的文件，赌注下得太大；
 *   - 拒了他没有退路；提示了他至少能选「我知道，就要这张」。
 *
 * ffprobe 挂了就当没这回事（`note: null`）—— 这是一句提示，不值得让上传失败。
 */
/**
 * 只量尺寸，不评价 —— 视频用这一条。
 *
 * 和 `imageSizeCheck` 分成两个函数而不是加个开关：那一条的**全部意义**
 * 是「短边不够就说一句」，把视频塞进去只会让人以为视频也受那条闸管。
 * 这儿量到的两个数只有一个用途：`groups.ts` 的 `natRatio`，让服务端贴组框时
 * 认屏幕上那张卡真正的形状，而不是拿影片画幅去猜。
 *
 * 量不到就回 0/0（老片子、坏文件、没装 ffprobe）—— 调用方那条链自己会退回参数。
 */
export async function videoSizeOnly(
  file: string,
): Promise<{ width: number; height: number; note: string | null; duration?: number; format?: string; codec?: string; audioCodec?: string; fps?: string }> {
  try {
    const r = await probe(file)
    return { width: r.width, height: r.height, note: null, duration: r.duration, format: r.format, codec: r.codec, audioCodec: r.audioCodec, fps: r.fps }
  } catch {
    return { width: 0, height: 0, note: null }
  }
}

export async function imageSizeCheck(
  file: string,
): Promise<{ width: number; height: number; note: string | null; duration?: number; format?: string; codec?: string; audioCodec?: string; fps?: string }> {
  let width = 0
  let height = 0
  let details: { duration?: number; format?: string; codec?: string; audioCodec?: string; fps?: string } = {}
  try {
    const r = await probe(file)
    width = r.width
    height = r.height
    details = { duration: r.duration, format: r.format, codec: r.codec, audioCodec: r.audioCodec, fps: r.fps }
  } catch {
    return { width: 0, height: 0, note: null }
  }
  if (!width || !height || Math.min(width, height) > VIDEO_IMAGE_EDGE_MIN) {
    return { width, height, note: null, ...details }
  }
  return {
    width,
    height,
    note: `这张图只有 ${width}x${height}，短边不到 ${VIDEO_IMAGE_EDGE_MIN}px。`
      + '当参考图或首尾帧送去生视频会被上游直接拒（不扣点），建议换一张大的。'
      + '只当封面、拉片素材或者图生图的参考不受影响。',
    ...details,
  }
}

/**
 * 超过上限就**等比缩**到上限以内，缩完那份才送去下单。
 *
 * 为什么敢自动做，而裁画幅那件事必须先说一声：**这一步什么都不丢**。
 * 裁是真的把画面切掉了，用户得知道、还得有退路（把画幅改成「自动」）；
 * 缩只是像素变少，构图、比例、内容一样不动 —— 两边同一个系数，
 * 不存在拉伸。而且成片最高 768p / 1080p，6400 像素的首帧送进去本来就是
 * 要被模型丢掉的，缩到 4096 在成片上看不出任何差别。
 *
 * `max` 默认是上面那个经验值；模型公布了官方宽高上限的（官方 H3 5760、官方 Seedance 6000），
 * 调用方传官方那个数 —— 缩到官方上限以内就够，再往 4096 压是白丢像素。
 *
 * 所以顺序是**先裁画幅、再缩边长**：裁决定构图（可能丢内容，要说），
 * 缩只决定像素数（不丢内容，做完记一句就行）。反过来做会在缩完的小图上再裁一刀，
 * 白丢一次清晰度。
 *
 * `-2` 是让 ffmpeg 自己按比例算另一边并取偶 —— 编码器只吃偶数宽高，
 * 而手算再取偶会在这儿引入零点几个百分点的比例漂移，正好落在
 * `fitFrame` 那道 1% 容差的边上。
 */
export async function capEdge(file: string, max = VIDEO_IMAGE_EDGE_MAX): Promise<{ path: string; changed: boolean; from: string; to: string }> {
  const { width, height } = await probe(file)
  const from = `${width}x${height}`
  const long = Math.max(width, height)
  if (!width || !height || long <= max) {
    return { path: file, changed: false, from, to: from }
  }
  const vf = width >= height ? `scale=${max}:-2` : `scale=-2:${max}`
  const key = createHash('sha1').update(`${file}:cap:${max}`).digest('hex').slice(0, 16)
  const out = await fitOnce(file, resolve(paths.cache(), `cap-${key}.jpg`), vf)
  const after = await probe(out)
  return { path: out, changed: true, from, to: `${after.width}x${after.height}` }
}

/**
 * 参考视频 / 参考音频的闸门值，**这是兜底那一档**。
 *
 * **这几个数不在 schema 里** —— `/v1/videos/models` 只报得下几条（`maxReferenceVideos`
 * / `maxReferenceAudios`），单条多长、合计多长写在接口文档正文里：
 * 「单个 2–15 秒、各自总时长不超过 15 秒」。所以它们写在这儿而不是从网关拿，
 * 是明知故犯的一处写死，代价用两条规矩兜住：
 *   - 只**收紧**不放宽（超了就裁短，从不因此放大），上游哪天松了，我们最多是裁多了；
 *   - 每一次裁都出一条 note，绝不静默。
 * 条数上限照旧从模型声明读，那一栏网关是报的。
 *
 * 2026-09-04 补：**这两个 15 抄的是 Seedance 2.0 系列那一行**，而官方文档同一段里
 * 2.5 写的是「单个视频时长 [2, 30] s……所有视频总时长不超过 30 s」——
 * 也就是说一段 30 秒的参考视频，在 2.5 上被我们裁掉了后一半，还理直气壮出了条 note。
 * 按模型取值走 `refMediaFor`，这个常量只剩「认不出的模型用哪个数」这一个作用。
 */
export const REF_MEDIA = { minSeconds: 2, maxSeconds: 15, totalSeconds: 15 } as const

/** 这个模型的参考素材时长闸门。认得出官方规格的按官方，认不出用上面那份兜底 */
export function refMediaFor(modelId: string): { minSeconds: number; maxSeconds: number; totalSeconds: number; minVideoPixels?: number } {
  // Confirmed by the 2026-09-09 mini r2v rejection; unrelated models are unchanged.
  return {...(seedanceRefMedia(modelId) ?? REF_MEDIA),...(modelId.includes('seedance-2-0-mini-')?{minVideoPixels:407696}:{})}
}

/** 网关明确收的参考素材容器；别的（webm / mkv / m4a…）一律转一次，不赌它认不认 */
const CLIP_OK = /\.(mp4|mov)$/i
const AUDIO_OK = /\.(mp3|wav)$/i

export interface FittedRef {
  /** 真正要送出去的那份文件 */
  path: string
  /** 送出去的这份有多长（秒）。合计时长那道闸按它扣，不按上限估 */
  seconds: number
  /** 送不了就是它：为什么送不了，说给人听 */
  refused?: string
  /** 动过刀就说一声（裁短、转封装），没动就是空的 */
  note?: string
}

/**
 * 把一段参考视频修成能送的样子：太长的裁到 15 秒，容器不对的转成 mp4。
 *
 * 裁而不是丢，是因为**用户连这条线是有意图的**（「照这段的运镜来」），
 * 丢掉之后我们照样会把片子生出来、照样扣点，只是生出来的东西少了他要的那件事。
 * 裁短保住了意图的绝大部分，代价只是后半段没参与，而这句话会说出来。
 *
 * 短于 2 秒的送不了 —— 那是上游的硬下限，裁不出来也补不出来，只能明说。
 */
const refClipJobs=new Map<string,Promise<void>>()
export async function fitRefClip(file: string, maxSeconds: number = REF_MEDIA.maxSeconds, minSeconds: number = REF_MEDIA.minSeconds, minPixels=0): Promise<FittedRef> {
  const { duration,width,height } = await probe(file)
  if (duration && duration < minSeconds) return {path:file,seconds:duration,refused:'只有 '+duration.toFixed(1)+' 秒，参考视频至少要 '+minSeconds+' 秒'}
  const tooLong=duration>maxSeconds+.05,tooSmall=minPixels>0&&width*height<minPixels
  if(tooSmall&&(!width||!height))return {path:file,seconds:duration,refused:'无法读取参考视频尺寸'}
  if(!tooLong&&!tooSmall&&CLIP_OK.test(file))return {path:file,seconds:duration}
  const secs=Math.min(duration||maxSeconds,maxSeconds),info=await stat(file)
  const factor=tooSmall?Math.sqrt(minPixels/(width*height)):1
  const w=Math.ceil(width*factor/2)*2,h=Math.ceil(height*factor/2)*2
  const key=createHash('sha1').update(JSON.stringify([file,info.size,info.mtimeMs,secs,w,h])).digest('hex').slice(0,16)
  const out=resolve(paths.cache(),'refclip-'+key+'.mp4')
  if(!existsSync(out)){
    let pending=refClipJobs.get(out)
    if(!pending){
      pending=(async()=>{
        await mkdir(paths.cache(),{recursive:true})
        const tmp=out+'.'+randomUUID()+'.tmp.mp4'
        try{
          await run('ffmpeg',['-y','-v','error','-i',file,'-t',String(secs),...(tooSmall?['-vf','scale='+w+':'+h+':flags=lanczos']:[]),'-c:v','libx264','-preset','veryfast','-crf','20','-c:a','aac','-movflags','+faststart',tmp])
          await rename(tmp,out)
        }finally{await rm(tmp,{force:true})}
      })()
      refClipJobs.set(out,pending)
    }
    try{await pending}finally{if(refClipJobs.get(out)===pending)refClipJobs.delete(out)}
  }
  const notes=[]
  if(tooLong)notes.push('参考视频 '+duration.toFixed(1)+' 秒，模型只收 '+maxSeconds+' 秒，这次送的是前 '+secs.toFixed(0)+' 秒')
  if(tooSmall)notes.push('参考视频 '+width+'×'+height+' 低于模型最小像素要求，等比放大至 '+w+'×'+h+'（不代表增加真实细节）')
  return {path:out,seconds:secs,note:notes.join('；')||undefined}
}

/** 参考音频同理：转成 mp3、裁到 15 秒。拉片抽出来的 m4a 就是靠这一步进得了模型 */
const refAudioJobs = new Map<string, Promise<void>>()
export async function fitRefAudio(file: string, maxSeconds: number = REF_MEDIA.maxSeconds, minSeconds: number = REF_MEDIA.minSeconds): Promise<FittedRef> {
  const { duration } = await probe(file)
  if (duration && duration < minSeconds) {
    return { path: file, seconds: duration, refused: `只有 ${duration.toFixed(1)} 秒，参考音频至少要 ${minSeconds} 秒` }
  }
  const tooLong = duration > maxSeconds + 0.05
  if (!tooLong && AUDIO_OK.test(file)) return { path: file, seconds: duration }

  const secs = Math.min(duration || maxSeconds, maxSeconds)
  const info = await stat(file)
  const key = createHash('sha256').update(JSON.stringify([file, info.size, info.mtimeMs, info.ctimeMs, secs])).digest('hex').slice(0, 24)
  const out = resolve(paths.cache(), `refaudio-${key}.mp3`)
  if (!existsSync(out)) {
    let pending = refAudioJobs.get(out)
    if (!pending) {
      pending = (async () => {
        await mkdir(paths.cache(), { recursive: true })
        const tmp = `${out}.${randomUUID()}.tmp.mp3`
        try {
          await run('ffmpeg', ['-y', '-v', 'error', '-i', file, '-t', String(secs), '-vn', '-ac', '2', '-ar', '44100', '-b:a', '192k', tmp])
          await rename(tmp, out)
        } finally { await rm(tmp, { force: true }) }
      })()
      refAudioJobs.set(out, pending)
    }
    try { await pending } finally { if (refAudioJobs.get(out) === pending) refAudioJobs.delete(out) }
  }
  return {
    path: out,
    seconds: secs,
    note: tooLong
      ? `参考音频 ${duration.toFixed(1)} 秒，模型只收 ${maxSeconds} 秒，这次送的是前 ${secs.toFixed(0)} 秒`
      : undefined,
  }
}

/**
 * 把静帧居中裁切到目标比例。
 *
 * 这是**兜底**，不是主力 —— 主力是上面的 `fitReference`：把参考图垫成目标画幅，
 * 渠道就会直接回正确比例，一个像素都不用裁。这里留着是因为总有垫不动的情况
 * （纯文生图没有附件可垫、模型自己发挥），而比例不符的首帧喂给视频模型
 * 会被裁掉或拉伸，人物比例就变形了。
 * 比例本来就对（±1%）就原样返回，不做无谓的重编码。
 */
export async function normalizeAspect(file: string, targetRatio: number): Promise<{ changed: boolean; from: string; to: string }> {
  const before = await probe(file)
  const actual = before.width / before.height
  const from = `${before.width}x${before.height}`
  if (!before.width || Math.abs(actual - targetRatio) / targetRatio < 0.01) {
    return { changed: false, from, to: from }
  }
  // 居中裁切到目标比例，取能容纳的最大矩形；宽高都对齐到偶数，免得编码器抱怨
  const [w, h] =
    actual > targetRatio
      ? [Math.round(before.height * targetRatio), before.height]
      : [before.width, Math.round(before.width / targetRatio)]
  const even = (n: number) => n - (n % 2)
  // 必须保留输出编码；固定 .jpg 再改名会把 PNG/WebP 变成伪装扩展名的 JPEG。
  const ext = extname(file).toLowerCase()
  const codec = ext === '.png' ? ['-c:v', 'png']
    : ext === '.webp' ? ['-c:v', 'libwebp', '-lossless', '1']
      : ['.jpg', '.jpeg'].includes(ext) ? ['-c:v', 'mjpeg', '-q:v', '2'] : null
  if (!codec) throw new Error(`自动裁切暂不支持图片格式 ${ext}，原文件已保留`)
  const tmp = `${file}.crop-${randomUUID()}${ext}`
  try {
    await run('ffmpeg', ['-y', '-i', file, '-vf', `crop=${even(w)}:${even(h)}`, '-frames:v', '1', ...codec, tmp])
    await rename(tmp, file)
  } finally {
    await rm(tmp, { force: true })
  }
  return { changed: true, from, to: `${even(w)}x${even(h)}` }
}

/** 从视频里抽一帧，用来接镜（上一镜末帧当下一镜首帧）或做缩略图 */
export async function extractFrame(video: string, at: 'first' | 'last' | number, out: string): Promise<string> {
  await mkdir(resolve(out, '..'), { recursive: true })
  const args = ['-y']
  if (at === 'last') {
    const { duration } = await probe(video)
    args.push('-sseof', '-0.1', '-i', video)
    void duration
  } else if (at === 'first') {
    args.push('-i', video)
  } else {
    args.push('-ss', String(at), '-i', video)
  }
  args.push('-frames:v', '1', '-q:v', '2', out)
  await run('ffmpeg', args, { maxBuffer: 16 * 1024 * 1024 })
  return out
}

/**
 * 切源片的一个区间出来。**重编码，不是 `-c copy`。**
 *
 * 理由和 `breakdown.ts` 的 `cutClip` 一模一样，只是这儿的代价更高：
 * `-c copy` 会把起点吸附到最近的关键帧（实测要 4.5s 切出来 4.534s）。
 * 拉片那边差 0.034 秒只是时间码撒谎，片段重拍这边差 0.034 秒是**画面对不上** ——
 * 保留段和重拍段要严丝合缝接成一条，少切一点是同一帧出现两次，多切一点是跳帧。
 *
 * `-ss` 放在 `-i` 前面：重编码这条路上 ffmpeg 会解码到精确位置再开始输出，既快又准。
 * 音轨跟着源片走：源片没有音轨却硬写 `-c:a`，ffmpeg 直接报错。
 */
export async function cutSpan(file: string, from: number, to: number, out: string): Promise<string> {
  await mkdir(resolve(out, '..'), { recursive: true })
  const { hasAudio } = await probe(file)
  const args = [
    '-y', '-v', 'error',
    '-ss', from.toFixed(3), '-i', file, '-t', (to - from).toFixed(3),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    ...(hasAudio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']),
    '-movflags', '+faststart', out,
  ]
  await run('ffmpeg', args, { maxBuffer: 16 * 1024 * 1024 })
  return out
}
