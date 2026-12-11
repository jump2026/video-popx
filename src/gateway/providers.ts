/**
 * 生成来源（provider）的接口和注册表。写法和接入步骤见 docs/PROVIDERS.md。
 *
 * PopX 生成网关是默认来源，不走这里：没有哪个 provider 认领的单，都落到网关头上。
 * 别的来源（自部署的 Qwen、直连的 Seedance、国际 Seedream，以及用户自己写的）各实现下面这几样：
 *
 *   catalog   往 `discover()` 的模型清单里拼自己的模型 / 渠道。拼进去之后，下拉、报价、挑渠道、
 *             画布 Agent、用户自带的 AI、CLI 读的都是同一份，不用逐处改
 *   owns*     这一单归不归我（按模型 id / 渠道 id 认）
 *   create*   下单，返回 Job。任务号要带自己的前缀，轮询时才认得回来
 *   ownsJob   按任务号认领轮询（重启续收、巡检也走这条）
 *   getJob    查任务状态
 *   authFor   下载产物时，这个地址是不是我的、要带什么请求头。只给自己的源，别的源一律 null
 *
 * 这个文件只放类型和注册表，不 import 任何实现：client.ts 和各个 provider 互相 import，
 * 注册表若在这里引用实现，模块初始化顺序一乱就是 TDZ。
 */
import type { CreateImageInput, CreateVideoInput, ImageChannel, ImageModel, Job, JobKind, VideoModel } from './types.ts'

export interface ProviderCatalog {
  images?: ImageModel[]
  channels?: ImageChannel[]
  videos?: VideoModel[]
}

export interface GenerationProvider {
  /** 唯一名字，日志和重复注册判断用 */
  id: string
  /**
   * 拼进清单的模型和渠道。没配好（缺地址 / 缺密钥）就返回空，清单里就没有它，一单都下不到它头上。
   * `so` 是到这一步为止已经拼好的清单（网关的 + 前面几个 provider 的），需要照网关同款抄价的可以读它
   */
  catalog?(so: { images: ImageModel[]; videos: VideoModel[] }): ProviderCatalog
  ownsImage?(input: CreateImageInput): boolean
  createImage?(input: CreateImageInput): Promise<Job>
  ownsVideo?(input: CreateVideoInput): boolean
  createVideo?(input: CreateVideoInput): Promise<Job>
  ownsJob(kind: JobKind, jobId: string): boolean
  getJob(kind: JobKind, jobId: string): Promise<Job>
  authFor?(target: string): Record<string, string> | null
}

const extra: GenerationProvider[] = []

/**
 * 注册一个额外的 provider。同名的替换掉（插件重新加载时不会叠两份）。
 * 内置的三个不在这里登记，由 client.ts 惰性列出，见那边的 allProviders。
 */
export function registerProvider(p: GenerationProvider): void {
  if (!p || typeof p.id !== 'string' || !p.id || typeof p.ownsJob !== 'function' || typeof p.getJob !== 'function') {
    throw new Error('registerProvider：provider 至少要有 id、ownsJob、getJob')
  }
  const i = extra.findIndex((x) => x.id === p.id)
  if (i >= 0) extra[i] = p
  else extra.push(p)
}

/** 测试用：撤掉一个额外 provider */
export function unregisterProvider(id: string): void {
  const i = extra.findIndex((x) => x.id === id)
  if (i >= 0) extra.splice(i, 1)
}

export const extraProviders = (): readonly GenerationProvider[] => extra
