# 接入其他生成服务（provider）

PopxTV 出图、出视频默认走 PopX 生成网关。网关以外的生成服务，按本文的接口写成一个 provider，就能接进来：模型会出现在下拉框、画布助手、CLI 和用户自己的 AI 看到的同一份模型清单里，下单、轮询、下载产物也会自动分流到它。

**PopX 网关是可选的。** 没配网关 key、但配了至少一个 provider 时，PopxTV 只用 provider 的模型；网关一次都不会被请求。网关和 provider 都没有时，界面提示"还没配置生成服务的 key"。

目前音频（语音、音乐）只有网关这一个来源，provider 接口暂不支持音频。

---

## 现成的 provider

| provider | 文件 | 怎么启用 | 能否脱离 PopX |
|---|---|---|---|
| 自部署 Qwen Image 2.1（ComfyUI 外包一层 FastAPI） | [src/gateway/qwen-image.ts](../src/gateway/qwen-image.ts) | 设 `QWEN_IMAGE_BASE` 和 `QWEN_IMAGE_API_KEY`，两项都要 | 能 |
| 直连 Seedance（OpenGW / BytePlus 国际） | [src/gateway/direct-seedance.ts](../src/gateway/direct-seedance.ts) | 自定义渠道配置供应商 Key 后列为不可用，并显示素材桥未开放原因 | 当前禁用：源站私有存储不提供上游可拉取的公网签名外链；不直连存储、不回退 |
| 国际 Seedream 出图 | [src/gateway/byteplus-image.ts](../src/gateway/byteplus-image.ts) | 设 `BYTEPLUS_ARK_API_KEY` | 不能：规格和价格照网关里的同款模型抄，没配网关时这几条模型不出现 |

写新 provider 时，`qwen-image.ts` 是最好的参照：它不经网关、自己鉴权、自己轮询，篇幅也最短。

---

## 接口

定义在 [src/gateway/providers.ts](../src/gateway/providers.ts)：

```ts
interface GenerationProvider {
  id: string                                   // 唯一名字
  catalog?(so): { images?, channels?, videos? } // 往模型清单里拼的模型和渠道
  ownsImage?(input): boolean                   // 这张图的单归不归我
  createImage?(input): Promise<Job>
  ownsVideo?(input): boolean                   // 这条视频的单归不归我
  createVideo?(input): Promise<Job>
  ownsJob(kind, jobId): boolean                // 按任务号认领轮询（必填）
  getJob(kind, jobId): Promise<Job>            // 查任务状态（必填）
  authFor?(target): Record<string, string> | null  // 下载产物时带什么请求头
}
```

几条规矩：

- **没配好就返回空清单。** 缺地址或缺密钥时，`catalog` 返回 `{}`。清单里没有它的模型，就不会有单落到它头上。
- **任务号带自己的前缀。** 例如 Qwen 是 `qwen-`。`ownsJob` 按前缀认领，服务重启后续收未完成的任务也靠它。
- **`owns*` 按模型 id 认，不要只按渠道认。** 换渠道重试的最后一档不指定渠道，只按渠道认的话，这一单会落到网关头上。
- **`authFor` 只认自己的源。** 别的地址一律返回 `null`，否则你的密钥会被带到别人的服务器上。
- **`createImage` / `createVideo` 拿不到任务号就抛错，不要重发。** 重发等于重复下单、重复扣费。
- **模型和任务的字段形状照 [src/gateway/types.ts](../src/gateway/types.ts)。** `ImageModel`、`ImageChannel`、`VideoModel`、`Job` 都在里面；参考 `qwenImageCatalog()` 怎么填价格、画幅、清晰度。
- `catalog` 拿到的 `so` 是到这一步为止已经拼好的清单（网关的加上排在前面的 provider 的），需要"照网关同款抄价"时可以读它。

---

## 作为插件加载（不改 PopxTV 源码）

写一个模块，`export default` 一个 provider（或一个数组）：

```ts
// my-providers/comfyui.ts
import type { GenerationProvider } from '../src/gateway/providers.ts'

const BASE = process.env.COMFY_BASE ?? ''

const provider: GenerationProvider = {
  id: 'my-comfyui',
  catalog: () => (BASE ? { images: [/* ImageModel */], channels: [/* ImageChannel */] } : {}),
  ownsImage: (input) => input.model === 'my-comfy-sdxl',
  createImage: async (input) => {
    // 提交任务，返回 { id: 'mycomfy-' + taskId, status: 'queued', model: input.model, raw: {...} }
    throw new Error('TODO')
  },
  ownsJob: (kind, jobId) => kind === 'images' && jobId.startsWith('mycomfy-'),
  getJob: async (kind, jobId) => {
    // 查任务，完成时返回 { id: jobId, status: 'completed', media: { url }, pricing: { chargedPoints }, raw }
    throw new Error('TODO')
  },
  authFor: (target) => (BASE && target.startsWith(BASE) ? { 'X-API-Key': process.env.COMFY_KEY ?? '' } : null),
}

export default provider
```

然后在 `.env` 里列出模块路径（相对工作目录，多个用逗号隔开），重启服务：

```bash
POPX_PROVIDERS=./my-providers/comfyui.ts
```

启动日志会出现 `生成来源插件：my-comfyui`。路径写错、导出的不是有效的 provider，服务会拒绝启动并说明是哪个文件，不会悄悄跳过。`pop` CLI 也读同一个变量，看到的模型清单和服务一致。

**插件就是任意代码**，和服务进程同等权限，能读到所有环境变量和数据目录。只加载自己写的或审过的文件。

Docker 下要把插件目录挂进容器，例如在 `docker-compose.yml` 的 `volumes` 里加 `- ./my-providers:/app/my-providers:ro`。

---

## 计费

provider 在 `Job.pricing.chargedPoints` 里报这一单花了多少点。

- **单机版**：所有者不扣站内点数，这个数只用于显示和账本。
- **多用户模式**：成员按这个数扣站内余额。点数怎么换算成你的成本，由你自己定；`qwen-image.ts` 用的是每张图固定点数。

模型清单里的价格（`modelPoints`、`pointRate` 等）决定下单前的报价。报价和实收对不上时，用户会看到"报价 X 点，实收 Y 点"。

---

## 测试

[scripts/check-providers.ts](../scripts/check-providers.ts) 用本地桩验证注册表：只配 Qwen 时网关不被请求、下单和轮询分流正确、`authFor` 不把请求头带给别的源、加载器对错误的路径和导出报错。改 provider 机制后先跑它：

```bash
node scripts/check-providers.ts
```
