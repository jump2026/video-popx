import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { channelOf, effectiveBaseUrl, effectiveKey, POPXTV_PENDING, type KeyKind } from './credentials.ts'
import { runMode, standalonePassword } from './mode.ts'
import { currentConnection } from './source/config.ts'
import { effectiveOidc } from './setup/state.ts'

function audioCpuAutocast() {
  if (process.env.AUDIO_SEPARATION_AUTOCAST !== undefined) return process.env.AUDIO_SEPARATION_AUTOCAST === '1'
  try { return /\bamx_bf16\b/.test(readFileSync('/proc/cpuinfo', 'utf8')) } catch { return false }
}

/**
 * `型号=256K,另一个=8192` 这种一串，解成 `{ 型号: 256000 }`。token 数一律十进制口径
 * （厂商写的 256K 是 256000，不是 256×1024）。看不懂的项**整条丢掉，不报错** ——
 * 这类覆盖是「部署环境临时补一个数」，写错一项不该让整个服务起不来。
 */
function tokenMap(raw: string | undefined): Record<string, number> {
  return Object.fromEntries(
    (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      .flatMap((s) => {
        const i = s.indexOf('=')
        if (i < 1) return []
        const name = s.slice(0, i).trim().toLowerCase()
        const m = /^(\d+(?:\.\d+)?)\s*([KkMm])?$/.exec(s.slice(i + 1).trim())
        if (!name || !m) return []
        const n = Number(m[1]) * (m[2] ? (m[2].toLowerCase() === 'm' ? 1_000_000 : 1_000) : 1)
        return n > 0 ? [[name, Math.round(n)] as const] : []
      }),
  ) as Record<string, number>
}

function requiredOne(...names: string[]): string {
  for (const name of names) {
    const value = process.env[name]?.trim()
    if (value) return value
  }
  throw new Error(`缺少环境变量 ${names.join(' 或 ')}（检查 .env）`)
}

/**
 * 自定义渠道的 key：环境变量优先，其次后台「AI 渠道」页存的文件（src/credentials.ts）。
 * 这一类选的是 PopxTV 渠道时**一律不给自定义 key**，哪怕环境变量里有 —— 两个渠道互不回退。
 * 两边都没有时报的错要说清去哪儿填 —— 单机版用户多半不会去翻 .env。
 */
function requiredKey(kind: KeyKind, envNames: string[]): string {
  if (channelOf(kind) === 'popxtv') throw new Error(POPXTV_PENDING[kind])
  const key = effectiveKey(kind)
  if (key) return key
  throw new Error(`还没配置${kind === 'generation' ? '图片 / 视频' : '大模型'}自定义渠道的 key：到「后台管理 → AI 渠道」填写，或设环境变量 ${envNames.join(' 或 ')}`)
}

/** 这一类走自定义渠道、而且 key 配了 —— 直连网关 / 中转的那些路只认这个 */
const customReady = (kind: KeyKind) => channelOf(kind) === 'custom' && Boolean(effectiveKey(kind))

function videoGenerationTimeoutMinutes(): number {
  const raw = process.env.VIDEO_GENERATION_TIMEOUT_MINUTES?.trim()
  if (!raw) return 60
  const minutes = Number(raw)
  if (/^\d+$/.test(raw) && Number.isSafeInteger(minutes) && minutes >= 1 && minutes <= 1440) return minutes
  console.warn('[config] VIDEO_GENERATION_TIMEOUT_MINUTES 必须为 1–1440 的整数，已使用默认 60 分钟')
  return 60
}

export const config = {
  /** 单机版（single）还是多用户（multi），判定规则在 src/mode.ts */
  get mode() { return runMode() },
  /** 单机版访问密码（已废弃）。阶段 O1 后单机版改为账号密码登录，此变量仅向后兼容 */
  standalonePassword: standalonePassword(),
  /**
   * 服务端自己的签名密钥（2026-10-11，用户 AI 经 /mcp 连进来那一套用）：签 /mcp 工具回调自家路由的内部请求头、
   * 给 AI 自己的 curl 用的下载 / 上传短链、projectContext。所有进程（含热交接时并存的新老两版）读同一个值。
   * 没配就 /mcp 整个不开（宁可连不上，也不拿一个可预测的值去签）。只从环境变量读，不进仓库、不进日志。
   */
  signingSecret: process.env.POPX_SIGNING_SECRET ?? '',
  /**
   * 图片、视频、音频生成网关。密钥只允许从这里取，业务代码和诊断脚本都不读 env。
   *
   * 生成网关现在签发 gpi_live_… 专用钥匙；部署宿主同时注入的 POPX_API_KEY
   * 是 ai.popx.com 的 sk-… 令牌，两者不能混用。专用变量优先，旧部署仍兼容
   * POPX_API_KEY，避免一次配置迁移让已经在跑的实例直接起不来。
   */
  generation: {
    /** 自定义渠道的地址：环境变量 POPX_API_BASE > 后台填的 > 默认 */
    get baseUrl() {
      return effectiveBaseUrl('generation')
    },
    get configured() {
      return customReady('generation')
    },
    get apiKey() {
      return requiredKey('generation', ['POPX_GENERATION_API_KEY', 'POPX_API_KEY'])
    },
  },
  /**
   * 自部署的 Qwen Image 2.1（ComfyUI 包了一层，`X-API-Key` 鉴权）。不经上面那个网关，
   * 接法见 `src/gateway/qwen-image.ts`。**没配密钥就当它不存在**：模型清单里不出现，一单都下不到它头上。
   */
  qwenImage: {
    // 不给默认地址：这是自部署服务，地址和密钥要一起配（qwenImageConfigured 两样都看）
    baseUrl: process.env.QWEN_IMAGE_BASE?.trim() ?? '',
    get apiKey() {
      return channelOf('generation') === 'custom' ? process.env.QWEN_IMAGE_API_KEY?.trim() ?? '' : ''
    },
  },
  /**
   * Tripo 3D（v3 开放接口，Bearer 鉴权，钥匙是控制台建的 `tsk_` 开头那一把 —— `tcli_` 是 client_id，接口不认）。
   * 不经上面那个网关，接法见 `src/gateway/tripo.ts`。**没配密钥就当它不存在**，和 Qwen 同一条规矩。
   */
  tripo: {
    baseUrl: process.env.TRIPO_BASE_URL?.trim() || 'https://openapi.tripo3d.com/v3',
    get apiKey() {
      return process.env.TRIPO_API_KEY?.trim() ?? ''
    },
  },
  /**
   * 直连 OpenGW 的 Seedance（豆包官方兼容接口 + 素材库，Bearer 鉴权）。不经上面那个网关，
   * 接法见 `src/gateway/direct-seedance.ts`。**没配密钥就当它不存在**，和 Qwen 同一条规矩。
   */
  opengw: {
    baseUrl: process.env.OPENGW_BASE_URL?.trim() || 'https://api.opengw.com',
    get apiKey() {
      return channelOf('generation') === 'custom' ? process.env.OPENGW_API_KEY?.trim() ?? '' : ''
    },
  },
  /**
   * 直连 BytePlus ModelArk 官方海外（「国际」那几条，同在 `src/gateway/direct-seedance.ts`）。
   * **两把钥匙管两件事**：视频生成认 API Key（Bearer）；素材库（人像入库）是管理面接口，
   * 只认 AccessKey ID + Secret Access Key 签名，拿 API Key 去调回「Invalid 'Authorization' header」（10-16 实拉）。
   * 三样不齐就当它不存在。
   */
  byteplus: {
    videoBase: process.env.BYTEPLUS_ARK_BASE?.trim() || 'https://ark.ap-southeast.bytepluses.com',
    assetBase: process.env.BYTEPLUS_ASSET_BASE?.trim() || 'https://ark.ap-southeast-1.byteplusapi.com',
    region: process.env.BYTEPLUS_REGION?.trim() || 'ap-southeast-1',
    get apiKey() {
      return channelOf('generation') === 'custom' ? process.env.BYTEPLUS_ARK_API_KEY?.trim() ?? '' : ''
    },
    get accessKeyId() {
      return channelOf('generation') === 'custom' ? process.env.BYTEPLUS_ACCESS_KEY_ID?.trim() ?? '' : ''
    },
    get secretAccessKey() {
      return channelOf('generation') === 'custom' ? process.env.BYTEPLUS_SECRET_ACCESS_KEY?.trim() ?? '' : ''
    },
    /**
     * 官方开了白名单的自定义推理接入点（2026-10-19：控制台那把「解除限制 seedance 内容预过滤」的 Key 勾了 4 个）。
     * 白名单挂在接入点上，按公共模型名下单走的是普通通道、用不上。写法 `dreamina-seedance-2-5-260628=ep-…`，逗号隔开；
     * 配了的模型下单时 model 填接入点 ID，没配的照旧填模型名。接入点 ID 是账号配置、不是密钥
     */
    get endpoints(): Record<string, string> {
      if (channelOf('generation') !== 'custom') return {}
      return Object.fromEntries((process.env.BYTEPLUS_SEEDANCE_ENDPOINTS ?? '').split(',')
        .map((s) => s.split('=').map((x) => x.trim()))
        .filter((kv): kv is [string, string] => kv.length === 2 && Boolean(kv[0]) && /^ep-[0-9a-z-]+$/.test(kv[1] ?? '')))
    },
  },
  /**
   * 哪些主机的媒体下载走出网代理（2026-10-16）。GW / 国际直连出完的片放在 BytePlus 新加坡的 TOS 上，
   * 这台机器直连跨境：同一条地址取 2 MB，直连 9.4 KB/s、走出网代理是 2.35 MB/s，
   * 一条 17 MB 的 30 秒片直连要收 16 分钟。
   * Node 自带的 fetch 不读环境里的 HTTPS_PROXY（见 net-env.ts），所以光有变量不管用，得按主机显式走。
   * **线上容器的环境里没有 HTTPS_PROXY**（那是开发工作站自己的），所以代理地址写在共用的 `.env` 的 MEDIA_PROXY 里，
   * 子进程每次热交接重读。开发机和线上容器在同一台宿主机上时，同一个代理两边都够得着。
   * 走没走上看线上日志开机那行「[media-proxy] 代理可用 / 不可用」。
   * 只列海外存储，别的请求（网关、云存储、Qwen、LLM）照旧直连。`MEDIA_PROXY_HOSTS` 逗号分隔，
   * 写 `.xxx.com` 是后缀匹配、不带点是整名匹配；给空串等于关掉。
   */
  mediaProxy: {
    url: process.env.MEDIA_PROXY?.trim() || process.env.HTTPS_PROXY?.trim() || process.env.HTTP_PROXY?.trim() || '',
    hosts: (process.env.MEDIA_PROXY_HOSTS ?? '.tos-ap-southeast-1.volces.com')
      .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  },
  port: Number(process.env.PORT ?? 3000),
  dataDir: resolve(process.env.DATA_DIR ?? './data'),
  /** 视频卡本地等待上限（分钟），1–1440；不代表取消源站任务或退款。 */
  videoGenerationTimeoutMinutes: videoGenerationTimeoutMinutes(),
  audioSeparation: {
    python: resolve(process.env.AUDIO_SEPARATION_PYTHON ?? '.tools/audio-separator/bin/python'),
    modelDir: resolve(process.env.AUDIO_SEPARATION_MODEL_DIR ?? '.tools/audio-models'),
    threads: Math.max(1, Math.min(8, Number(process.env.AUDIO_SEPARATION_THREADS) || 4)),
    autocast: audioCpuAutocast(),
  },
  /**
   * 「从链接导入素材」那条路要用的两样外部东西。**两样都是可选的，缺了不影响启动。**
   *
   * B 站和小红书那两支是自己打官方 HTTP 接口的，一个外部程序都不需要 ——
   * 这里这两栏**只服务 YouTube**：
   *
   * - `ytdlpBin`：YouTube 的取流逻辑（签名、n 参数节流）复杂到自己写不现实，
   *   只能靠 yt-dlp。默认值那三个路径是按「本机哪儿可能已经有一份」排的，
   *   找不到就是找不到，报一句中文错，不装作能用。
   * - `youtubeCookies`：一个 Netscape 格式的 cookie 文件路径。
   *   **这台机器的出口 IP 被 YouTube 判成机房网络**（2026-09-16 实测：yt-dlp 四个
   *   player_client 全部 `Sign in to confirm you're not a bot`），不配它 YouTube
   *   这一支必失败。配了也只是「有机会成」，不是保证。
   *
   * 它不是密钥，但**那个文件里是活着的登录态**，和密钥一样：不要提交、不要打进日志。
   */
  linkImport: {
    ytdlpBin: process.env.YTDLP_BIN?.trim() || '',
    youtubeCookies: process.env.YOUTUBE_COOKIES?.trim() || '',
    /*
     * 抖音的 cookie。**正常情况下不用配** —— 免登录那条路已经打通了
     * （`pipeline/douyin-sign.ts` + `pipeline/douyin-identity.ts`）。
     *
     * 留着这一栏是因为免登录那条路有一个会过期的零件：访客票 uifid 要真浏览器去领。
     * 哪天抖音把领票那一下也堵上、而我们一时没跟上，配一份自己的 cookie 还能顶着用。
     * **配了就完全不开浏览器**，直接拿 cookie 里的 uifid 去签名。
     *
     * **要配的话，别用常用的那个号。** 空着这一栏的时候，我们打抖音的身份是服务器
     * 自己领的访客票（票里没有 `sessionid`/`sid_tt`，那就是「没登录」的判据），
     * 平台那边根本没有账号可以关联，更没有账号可以封。
     * 一旦把登录 cookie 填进来，性质就从「匿名访客看了个视频」变成
     * 「某某的账号在机房 IP 上跑自动化」—— 那才是风控真正会盯的形状。
     * 顶着用可以，用个小号，用完清掉。
     */
    douyinCookies: process.env.DOUYIN_COOKIES?.trim() || '',
    /*
     * 领票用的浏览器。抖音的访客票只有浏览器跑完它自己那套 JS 才拿得到，
     * 所以这一步绕不开一个真 chromium（`scripts/shoot.ts` 用的是同一只，
     * 同样走 CDP、同样零依赖，没有引入 playwright）。
     */
    chromium: process.env.LINK_CHROMIUM?.trim() || '/usr/bin/chromium',
    /*
     * 出网走哪个代理（`http://…` / `socks5://…`）。给 yt-dlp 的 `--proxy`，
     * 也给铸票那只 chromium 的 `--proxy-server`。
     *
     * **这台机器上它不是可选项** —— 2026-09-16 量的：直连一个字节都出不去
     * （`curl --noproxy '*'` 空返回），出网只有宿主机上的代理这一个口。
     * 子进程和 chromium 都不会自己用环境里的代理，所以那两个要从这儿显式拿。
     * （这里原先写「Node 自己的 fetch 会读」—— 不对：没开 NODE_USE_ENV_PROXY 时 fetch 是直连的，
     * 10-16 GW 那单就是这样跨境直连收了 17 KB/s，见下面 mediaProxy。直连现在也能出网，只是海外慢。）chromium 还有一条：它不认 URL 里的用户名密码，
     * 凭据得走 CDP 的 Fetch 域现应答，不然是 `ERR_INVALID_AUTH_CREDENTIALS`。
     *
     * 换住宅出口对 **YouTube** 仍是第一出路：yt-dlp 四个 client 全被
     * 「Sign in to confirm you're not a bot」挡回，第三方中转直接回
     * `403 ACCESS_RESTRICTED / DATACENTER_NETWORK` —— 那是真的只看了 IP 段。
     *
     * 但**别把这个结论外推到抖音**，这里曾经写错过一版。同一个出口
     * 那个线上机房出口，带上 uifid 和签名，`aweme/detail` 当场回 200 / 56148 字节。
     * 抖音拦的从来不是 IP 段，也不是「你没登录」，是缺那两样签名参数。
     *
     * **没配就回落到环境里的 `HTTPS_PROXY` / `HTTP_PROXY`**，因为不回落会坏事：
     * chromium 在 Linux 上本来就自己读那两个变量，可它**读不到里面的用户名密码**
     * （凭据得走 CDP 现应答）。于是「没配 LINK_PROXY」的结果不是「不走代理」，
     * 是「走代理但不给密码」—— 铸票那只浏览器停在 `ERR_INVALID_AUTH_CREDENTIALS`，
     * 报错里一个字都看不出跟代理有关。回落到同一个值，两边就一致了。
     */
    proxy: process.env.LINK_PROXY?.trim() ||
      process.env.HTTPS_PROXY?.trim() || process.env.HTTP_PROXY?.trim() || '',
  },
  videoDepth: {
    python: resolve(process.env.VIDEO_DEPTH_PYTHON ?? '.tools/video-depth-runtime/bin/python'),
    repository: resolve(process.env.VIDEO_DEPTH_REPOSITORY ?? '.tools/video-depth-anything'),
    modelDir: resolve(process.env.VIDEO_DEPTH_MODEL_DIR ?? '.tools/video-depth-models'),
    threads: Math.max(1, Math.min(4, Number(process.env.VIDEO_DEPTH_THREADS) || 4)),
    timeoutMs: Math.max(60_000, Number(process.env.VIDEO_DEPTH_TIMEOUT_MS) || 6 * 60 * 60_000),
  },
  deploy: {
    baseUrl: process.env.POPX_OPEN_DEPLOY_BASE_URL ?? 'https://webdev.popx.com/api/opendeploy/v1',
    clientId: process.env.POPX_OPEN_DEPLOY_CLIENT_ID ?? '',
    clientSecret: process.env.POPX_OPEN_DEPLOY_CLIENT_SECRET ?? '',
    region: process.env.POPX_DEPLOY_REGION ?? 'china-mainland',
  },
  oidc: {
    get issuer() { return effectiveOidc().issuer },
    get clientId() { return effectiveOidc().clientId },
    get clientSecret() {
      const secret = effectiveOidc().clientSecret
      if (!secret) throw new Error('缺少 OIDC clientSecret，请检查环境变量或首次安装配置')
      return secret
    },
    get redirectUri() {
      const raw = effectiveOidc().redirectUri
      const pub = (process.env.PUBLIC_ORIGIN ?? '').trim().replace(/\/+$/, '')
      if (!pub || !raw.startsWith('https://')) return raw
      try { return pub + new URL(raw).pathname } catch { return raw }
    },
    get scope() { return effectiveOidc().scope },
    /**
     * 引导用的所有者账号名。只在「还没有任何 owner」时起作用：
     * 第一个用这个用户名登录的人被记为 owner，同时把他的 sub 存下来，
     * 之后一律按 sub 认人 —— 用户名可能被改或被回收，sub 不会。
     */
    ownerUsername: process.env.OWNER_USERNAME ?? '',
  },
  pay: {
    baseUrl: process.env.POPX_OPEN_PAY_BASE_URL ?? 'https://webdev.popx.com/api/openpay/v1',
    clientId: process.env.POPX_OPEN_PAY_CLIENT_ID ?? '',
    get clientSecret() {
      return requiredOne('POPX_OPEN_PAY_CLIENT_SECRET')
    },
    /**
     * 定价规则：成本加成。
     *
     * 所有者定的是「比我的实际消耗多百分之几」，不是一个汇率数字 ——
     * 所以配的就是这两个量，汇率由它们算出来。
     * 这么写的理由：PopX 改点数单价的时候，要改的只有 POINT_COST_YUAN 一个数，
     * 加价规则不用重新换算；反过来存汇率的话，每次调价都得手算一遍，算错了就是收错钱。
     *
     * pointCostYuan —— 所有者买 1 点花多少元。PopX 没有余额或价格接口
     * （/v1/account、/v1/pricing 等全 404），拿不到，只能配。
     */
    pointCostYuan: Number(process.env.POINT_COST_YUAN ?? 0),
    /**
     * 2026-08-28 从 1 调到 10、当天又调到 **25**（都是用户拍板）。
     *
     * 1% 是亏的，这不是估计，是数出来的：成员（剔掉 owner 和 CLI）实际消耗
     * 2469.4 点 = ¥246.69 成本，同期他们烧掉的 **LLM ¥65.97 我们一分没收**
     * （`llm_spend` 那张表，Agent 付过一次费就免费用）。1% 的毛利是 ¥2.47，
     * 净亏 ¥63.50。打平要 **26.7%**（= LLM ÷ 生成成本）。
     *
     * 25 就是冲着那个 26.7 去的 —— 中间在 10 停过一档，那一档的算盘是
     * 「只覆盖正常用的人（四个付费成员是 7–8%），重度用 Agent 的另外治」，
     * 用户否掉了，选择整体打平。**所以现在这个数把重度用 Agent 那种形状也算进去了**：
     * 有位用户烧 ¥50.99 LLM、生成只花 ¥26.32（LLM 是生成成本的 194%）。
     *
     * 但要清楚 25% **仍然不是对每个人都成立** —— 加价加在**点数**上，
     * 而那种人的成本**不在点数上**：可以整天跟莎莎说话、一张图都不出，
     * 加到多少都追不上。25% 是拿正常用的人的毛利去补他，全站平均打平而已。
     * 真要治那一头，得给 Agent 单独计价或者每人每月给额度（`agentAllowed`
     * 现在是「付过一次费就免费无限用」）。
     *
     * 默认值跟着一起改：默认值是新部署没配这个变量时的价，
     * 留着旧数等于让下一个部署从一个已经被推翻的价开张。
     *
     * **2026-09-16 从 25 调到 17.7（用户拍板），同一天 Agent 侧开始真加价。**
     * 25 那一档的算盘是「生成侧一个人扛全站」，代价是数出来的：我们的进货价
     * ¥0.0999/点 正好等于上游零售阶梯最便宜那一档（¥999 / 10000 点），
     * 于是 25% 让我们在**上游 ¥99 档（¥0.12375/点）就已经比他贵 1%**、
     * ¥499 档贵 12.7% —— 用户花超过 ¥99 就该去上游买，我们只在小额段有价。
     *
     * 17.7 是倒推出来的，不是拍的：分位截断正好落 **8.5 点/元**，
     * 而 8.5 由「赠点阶梯的天花板」决定 —— 顶档赠 16% 之后实收 ¥0.10142/点，
     * 比进货价高 1.5%；再往上赠 17.7% 就归零、18% 开始倒贴。
     * 也就是说**基础价同时是低额段的价格和阶梯的落差，这两件事分的是同一份额度**：
     * 想要更大的赠送数字，只能抬基础价，不能再往下挖。
     *
     * 生成侧让掉的那 7 个点从 Agent 侧收回来（model_billing.markup）。
     * 那一列建了但一直没接线，2026-09-16 之前 Agent 的真实加价率是 0。
     */
    markupPercent: Number(process.env.MARKUP_PERCENT ?? 17.7),
    /**
     * 一元换多少点 = 1 /（单点成本 × (1 + 加价)）。公式在文件末尾的 `pointsPerYuanFor`。
     *
     * **这一格只是 env 那一份。** 2026-09-16 之后加价率能在后台改，
     * 真正生效的汇率要问 `domain/finance-policy.ts` 的 `effectivePointsPerYuan()` ——
     * 业务代码一律用那个，这儿只留给 `payReady` 和没有数据库的脚本。
     * 两个都不设（成本和逃生门）→ payReady 为假 → 下单一律 503。
     */
    get pointsPerYuan(): number {
      return pointsPerYuanFor(this.markupPercent)
    },
    /** 一次充值的金额上下限，默认最高 10000；支付渠道仍可施加自身限额 */
    minYuan: Number(process.env.TOPUP_MIN_YUAN ?? 1),
    maxYuan: Number(process.env.TOPUP_MAX_YUAN ?? 10000),
    /**
     * 面额卡印哪几档。这一串以前写死在 `src/web/shop.ts` 的 packAmounts 里，
     * 2026-09-16 挪出来 —— 面额是定价的一部分，不该只有改前端代码才能动。
     * 超出上下限的由服务端筛掉，所以这儿多留几个候选不会出事。
     */
    packYuan: (process.env.TOPUP_PACKS ?? '50,100,300,1000,3000')
      .split(',').map((s) => Number(s.trim())).filter((n) => n > 0),
    /**
     * **首充档**：第一张面额卡，一个账号只买得到一次，买完置灰
     * （2026-09-16 用户拍板：「第一档最低档设计成，同一个账号限购一次，买完置灰」）。
     *
     * 为什么它同时要带一条**专享赠送比例**：光限购是拦不住人的 ——
     * 自定义金额框就在卡下面，输 51 元照样绕过去。限购真正锁住的从来不是
     * 「50 这个数」，是**这个价**。所以 15% 不是促销点缀，它是这条限制的全部内容：
     * 平时 ¥50 按阶梯只赠 6%，首充给 15%，用过就再也拿不到。
     *
     * 15 这个数卡在两条线中间，不是拍的：
     * 赠送比例的毛利是 (1+加价率)/(1+赠送) − 1，加价率 17.7% ——
     * 赠 15% 还剩 2.3% 毛利（¥50 一单赚一块一），**赠到 17.7% 就归零、18% 开始倒贴**；
     * 上限那头是阶梯顶档的 16%，首充不能盖过它，否则大额用户先买一发首充再充大额，
     * 阶梯的「充得越多越划算」当场自相矛盾。
     *
     * floorAfterYuan：用过之后**单笔下限抬到第二档**（2026-09-16 用户追加：
     * 「置灰之后自定义价格也不能低于 100」）。这条才是限购真正生效的地方 ——
     * 没有它，用过首充的人转头在自定义框里输 50，跟没限一样。
     *
     * 三个数配 0 就等于关掉整套（下限退回 minYuan、卡片不再限购）。
     */
    starter: {
      yuan: Number(process.env.TOPUP_STARTER_YUAN ?? 50),
      bonusPercent: Number(process.env.TOPUP_STARTER_BONUS_PERCENT ?? 15),
      floorAfterYuan: Number(process.env.TOPUP_FLOOR_AFTER_STARTER_YUAN ?? 100),
    },
  },
  /**
   * 文本 / 视觉模型中转（ai.popx.com，是个 New API）。逐帧拉片的「理解」那一半走它。
   *
   * 为什么不走 POPX 那个生成网关：它只有 /v1/images/models 和 /v1/videos/models，
   * 一个能读画面的文本模型都没有。
   *
   * **价格一个字都不写死在这儿**，全从中转的 `/api/pricing` + `/api/status` 现取
   * （`gateway/llm.ts` 的 `pricing()`）—— 和「模型/价格一律问网关」是同一条规矩。
   * 这里只配三样中转答不上来的：用哪个模型、按哪个分组的价收、赚多少。
   */
  llm: {
    /** 自定义渠道的地址：环境变量 LLM_BASE_URL > 后台填的 > 默认 */
    get baseUrl() {
      return effectiveBaseUrl('llm')
    },
    get apiKey() {
      return requiredKey('llm', ['LLM_API_KEY'])
    },
    /**
     * 画布助手选择的不是一个虚假的价格标签，而是一把真正绑定中转分组的令牌。
     * New API 的分组由令牌所属账号决定，请求体/header 都不能临时切换；所以每个可选分组
     * 必须在服务端有自己的令牌。界面只拿到分组名，令牌永远不出服务端。
     *
     * LLM_GROUP_KEY_ENVS 支持继续扩：高性价比=LLM_VALUE_API_KEY,特惠=LLM_SPECIAL_API_KEY。
     * 值写环境变量名而不是密钥本身，避免一条进程命令或配置回显把密钥带出来。
     *
     * 〔2026-09-16〕这一格现在是**全站默认线路**，不只是画布助手的默认选项：
     * 不传分组的调用（拉片 / 剧本 / 提示词扩写 / 各种小工具）也走它，
     * 计价、缓存分桶、换线路全跟着它。原来那格 `priceGroup` 已删 —— 它让名字和令牌
     * 各说各话，而中转的报错正文证明 `LLM_API_KEY` 真的绑在 `auto` 上
     * （见 gateway/llm.ts 的 routeFor）。
     */
    agentGroup: process.env.LLM_AGENT_GROUP ?? 'auto',
    get agentGroupKeys(): Record<string, string> {
      const out: Record<string, string> = {}
      // 大模型选的是 PopxTV 渠道：一把直连中转的令牌都不给（环境变量里那几把也不行），否则就成了偷偷直连
      if (channelOf('llm') === 'popxtv') return out
      const put = (name: string, key: string | undefined) => {
        const n = name.trim()
        if (n && key && !out[n]) out[n] = key
      }
      put(this.agentGroup, effectiveKey('llm'))
      // 上游的 default 是独立路由组，必须配一把绑定 default 的令牌；不能拿 auto 冒充。
      put('default', process.env.LLM_DEFAULT_API_KEY)
      put('高可用', process.env.LLM_HIGH_API_KEY)
      put('高性价比', process.env.LLM_VALUE_API_KEY)
      put('特惠', process.env.LLM_SPECIAL_API_KEY)
      for (const part of (process.env.LLM_GROUP_KEY_ENVS ?? '').split(',')) {
        const i = part.indexOf('=')
        if (i < 1) continue
        put(part.slice(0, i), process.env[part.slice(i + 1).trim()])
      }
      /*
       * 这台机器已有一把给 Claude/Codex 用的高可用令牌，且和画布使用同一个中转。
       * 复用现成私有配置，不把密钥抄进仓库或 .env；显式的 LLM_HIGH_API_KEY 永远优先。
       */
      try {
        const sameRelay = new URL(process.env.ANTHROPIC_BASE_URL ?? '').origin === new URL(this.baseUrl).origin
        if (sameRelay) put('高可用', process.env.ANTHROPIC_AUTH_TOKEN)
      } catch { /* 地址不完整就不借用 */ }
      /* POPX_API_KEY 只兼容老部署；新部署应显式使用 LLM_HIGH_API_KEY，避免和生成网关混名。 */
      put('高可用', process.env.POPX_API_KEY)
      return out
    },
    /**
     * **全站默认底座**：拉片的视觉理解、剧本、分镜这些没有「助手」概念的活儿走它。
     *
     * 2026-08-18 用户拍板过「全站文本 / 视觉理解 / 画布 Agent 只用 gpt-5.6-sol」。
     * 2026-08-24 用户把**画布 Agent 那一半**换掉了（见下面 `agents`），
     * 这一格管的是**剩下那一半**，仍然是 gpt-5.6-sol：拉片要看视频帧，
     * 豆包 / DeepSeek 的 vision 一次都没验过，没验过的不往生产路径上换。
     *
     * 渠道仍由中转里这把 token 绑定的分组负责；请求侧不能指定渠道。
     * 遇到未产生输出的 5xx / 网络超时，由 gateway/llm.ts 在同一模型上持续等和重试，
     * 不换模型，也不会把两套工具协议混在一条会话里。
     */
    model: process.env.LLM_MODEL ?? 'gpt-5.6-sol',
    /**
     * 联网搜索（画布 Agent 的 web_search）用哪个模型。**它不跟着助手走**：搜索是上游内置工具，
     * 这台中转上只有 grok 走 /responses 真搜、还吐出处（`scripts/probe-web-search.ts`，2026-10-01：
     * gemini 原生口会搜但出处被剥，chat 口两家都不行）。底座是 doubao / deepseek 的助手照样能用这一件。
     * 线路走全站默认分组（agentGroup）。10-01 同一问逐个跑：grok-4.7 30 秒、成本折 13 点、干净；
     * grok-4.6 28 秒、8.5 点，但正文里漏出一个 `<|eos|>`；grok-4.5 30–50 秒、13 点上下。
     * 收不收用户的钱看后台「模型计费」那张表（model_billing）—— 生产上 4.6 / 4.7 开着收费、4.5 没开。
     */
    searchModel: process.env.LLM_SEARCH_MODEL ?? 'grok-4.7',
    /**
     * 画布 Agent 的**助手**清单 —— 界面上露的是**名字**，底座型号不对外说。
     *
     * 为什么是「选助手」不是「选模型」：用户 2026-08-23 拍过板
     * 「下面的模型显示成莎莎，不管以后我给莎莎换成什么」，加上 agent.ts 规矩 9
     * 「莎莎的底座是哪一家不对外说」。给每个底座起个人格名，这两条就天然守住了 ——
     * 用户认的是「今天让谁干」，底座随时能换而不用他重新认一遍。
     *
     * 2026-08-24 用户拍板的两位：**莎莎取代 gpt-5.6-sol 换成豆包**、
     * **DeepSeek 叫媞米**。两位的 function calling 都是当天带全部 36 件工具
     * 真发过才接进来的（豆包流式 7.8s / DeepSeek 6.6s，各自一发就调对工具）——
     * 别只拿结构化输出的成绩判断一个模型能不能当底座，那是完全不同的一条路
     * （同一天 DeepSeek 在 `text.format.json_schema` strict 上是 0 token，
     * 换成 function calling 就 7/7 全过）。
     *
     * 2026-08-26 莎莎从 `2.0-pro` 换到 **`doubao-seed-2.1-pro`**（用户：「直接接新的正版2.1」）。
     * 换的理由不是「版本号大」，是**分组换了**：中转价目表里 2.0 的
     * `enable_groups` 是 `["三折模型"]`（转售渠道池），2.1 是 `["default"]`（官方直连）。
     * 08-25 日志里那 48 条 `model_not_found`（`No available channel … under group auto`）
     * 全是三折那个池子塌了打的，跟我们的代码无关 —— 但也说明它塌得起。
     *
     * **pro 而不是 turbo**，这一条是实测翻案的（我一开始按速度想选 turbo）：
     * `scripts/probe-tools.ts` 一发带全部 46 件工具 —— turbo 4.4s / pro 11.4s
     * （旧的 2.0-pro 11.0s），三个都一次调对 `list_nodes`，**光看这一发 turbo 完胜**。
     * 但 `scripts/probe-agent-rules.ts` 判的是整条轨迹（7 个多轮场景）：
     * **pro 7/7，turbo 6/7**，turbo 补跑三次 6/7、5/7、5/7，挂的都是「改一镜」那一场。
     *
     * ⚠️ 那个 6/7 **不是判决**：闸是一轮定生死，真实运行有 12 轮自纠，
     * 08-24 的 2.0-pro 同样 6/7、同样挂「改一镜」，拿真实规则重测是 5/5 全救回来。
     * 所以 turbo 大概率也做得成。
     * 选 pro 的理由是**没必要拿它换 7 秒**：pro 同闸 7/7 比旧底座还好一档，
     * turbo 三次重跑还在往下掉；一轮往返中位本来 11.8 秒，7 秒占不到零头。
     * 要翻这条得给 turbo 补一组**真实规则下的自纠率**，不是再跑一遍闸。
     *
     * 2026-08-26 用户拍板：**媞米从 `DeepSeek-V4-Pro` 换成 `doubao-seed-2.1-turbo`。**
     * 和上面那条「选 pro 不选 turbo」不冲突 —— 那条判的是**莎莎（默认底座）**该用哪个，
     * 判据是「没必要拿 7/7 换 7 秒」；媞米是**第二位、要手动选**的那个，
     * 摆一快一稳正好把 turbo 那 4.4s 的长处用在「我就是要快」的场合，
     * 而默认路径一个字没动。turbo 的 function calling 早验过（同一组 46 件工具一发调对）。
     * 顺带修掉一个老坑：DeepSeek 那行在中转价目表里叫小写 `deepseek-v4-pro`，
     * 大小写对不上曾让媞米「发一句话什么都不发生、十分钟后才失败」
     *（`gateway/llm.ts` 的 `pricing()` 已加小写兜底，坑还在但踩不着了）；
     * `doubao-seed-2.1-turbo` 本来就是小写，精确匹配就中，倍率 0.21（pro 是 0.42）。
     *
     * **第一个是默认**：新会话不选就用它。
     *
     * **2026-09-02 起这份只是种子。** 真正生效的清单在库里（`agent_personas`），
     * 后台「成员 → 助手」那一屏能改，改完下一发消息就走新底座、不用重启 ——
     * 原来换一个底座要改 `.env` 再重启，而重启是对所有人发布，代价是把别人正在跑的会话一起掐掉。
     * 这儿这份只在**库里一行都没有**的时候当兜底（`db/index.ts` 的 `agentList()`），
     * 后台存过一次之后就再也读不到它了。所以改这一行不再等于改线上，别只改这儿就以为生效了。
     */
    agents: (process.env.LLM_AGENTS ?? '莎莎:doubao-seed-2.1-pro,媞米:doubao-seed-2.1-turbo')
      .split(',').map((s) => s.trim()).filter(Boolean)
      .map((s) => {
        const i = s.indexOf(':')
        return { name: s.slice(0, i).trim(), model: s.slice(i + 1).trim() }
      })
      .filter((a) => a.name && a.model),
    /*
     * 剧本创作 / 导演分镜那颗「选择剧本模型」下拉原来有一份自己的清单（`screenplayModels`，09-30 起写死
     * 豆包 Seed 2.1 Turbo + DeepSeek V4 Flash）。2026-10-08 用户拍板：三个模式一律用后台「助手」那一批
     * （`agentList()`），收费规矩也同一套，管理员在后台改了底座三处一起变 —— 这份清单和 `SCREENPLAY_MODELS` 一起删了。
     */
    /**
     * **提示词扩写**（卡底行那颗 ✎，tooltip「提示词优化」）用哪个模型。
     *
     * 2026-08-25 用户要求「提示词优化也改成豆包」。**只有这一处能改，别顺手扩大**：
     * 这条路是纯文本进纯文本出（`POST /api/prompt/expand`，一张图都不送），
     * 而同样跑在 `respond()` 上的另外几条 —— `look_at`、文本卡（`pipeline/text.ts`
     * 默认就收画面）、拉片（`breakdown.ts`）—— **都要看画面**，
     * 便宜底座的 vision 我们一次都没验过，照 `model` 那一格同一条判据，不动。
     *
     * 默认跟着**助手表第一位**走（也就是当前的莎莎），而不是把型号写死在这儿 ——
     * 用户以后给莎莎换底座，这颗钮自动跟着换，不用记得回来改第二处。
     * 〔2026-08-26 兑现了一次〕莎莎 `2.0-pro` → `2.1-pro`，这一格一个字没动就跟上了。
     * 助手表要是被配空了就退回全站默认底座。
     */
    expandModel: process.env.LLM_EXPAND_MODEL ?? '',
    /**
     * **中转不报窗口时**，某个型号的上下文窗口是多少 token。写法 `型号=256K,另一个=1M`。
     *
     * 为什么要有这个口子：中转价目表把窗口塞在 `tags` 那串里，而豆包整族**一行都没有标**
     * （2026-08-26 实拉：391 行里 158 行有 tags，doubao 那八行全无）。
     * `gateway/llm.ts` 的 `MODEL_WINDOWS` 已经按厂商公布规格填了豆包 2.1 那几行，
     * 这一格是给**部署环境换了别的型号**时用的 —— 不必改代码。
     *
     * 优先级：中转 `tags` ＞ 这一格 ＞ 代码里那张手抄表 ＞ 同一模型的另一档
     * ＞ 生成的公开规格表（`gateway/model-windows.ts`）。全部顺序见 `resolveWindow`。
     * 官网已核验的型号与中转声明取较小值，避免线路声明过大导致超过官方容量。
     * **只填厂商公布过的数**，别拿它填猜测：猜测那一档是
     * `LLM_CONTEXT_WINDOW_FALLBACK`，它只喂自动压缩、不喂界面上那颗环。
     */
    modelWindows: tokenMap(process.env.LLM_MODEL_WINDOWS),
    /**
     * 某个型号**一发最多吐多少 token**。写法同上：`型号=8192,另一个=64K`。
     *
     * 和窗口是两栏、来源也不同：中转的 `tags` 只标窗口，输出上限它一个字都不报，
     * 因此输出上限从官方核验值及生成的公开规格表取得。查表顺序在
     * `resolveMaxOutput`：这一格 ＞ 官网核验值 ＞ 公开规格表（支持同模型别名）。
     *
     * 什么时候要填它：中转把某个型号的输出上限压得比公开规格更低（那是中转的限制，
     * 公开规格表看不见），症状是「一长就 400 / 半截截断」。填了之后压缩摘要那一发
     * 会自动跟着缩短要求的字数，不会每次都被截断。
     */
    modelMaxOutput: tokenMap(process.env.LLM_MODEL_MAX_OUTPUT),
    /**
     * 毛利倍数。一次拉片的模型成本约一毛钱，倍数低了连「失败重试一次」都覆盖不住 ——
     * 失败也是烧过 token 的。
     */
    margin: Number(process.env.BREAKDOWN_MARGIN ?? 3),
    /**
     * 固定项（点）。覆盖 ffmpeg 的 CPU、一次拉片约 17MB 的产物存储、失败重跑的沉没成本。
     * 跟 token 无关，所以是加在倍数**之后**，不是乘进去。
     */
    fixedPoints: Number(process.env.BREAKDOWN_FIXED_POINTS ?? 1),
    /** 一次最多送几帧。一小时的片子不能变成一发无底洞请求 */
    maxFrames: Number(process.env.BREAKDOWN_MAX_FRAMES ?? 40),
    /**
     * 送去理解的帧缩到多宽。640 宽一帧实测 ≈217 token，1280 宽要 900+ ——
     * 而「这是什么景别、镜头怎么动」这种判断，640 够用。
     */
    frameWidth: Number(process.env.BREAKDOWN_FRAME_WIDTH ?? 640),
  },
  /**
   * 中转没配 → 拉片降级成「只切不认」：场景切分、抽帧、切片、抽音轨照做（零模型成本），
   * 名字给客观值（`S01 · 15.8s`），卡上提示让用户自己的 AI 来命名。
   * 不是拦住不让跑 —— 骨架本身就有用。
   */
  get llmReady() {
    // PopxTV 渠道：连上源站就算配好（凭据失效由调用时的源站错误说清楚，不在这儿装作没配）
    if (channelOf('llm') === 'popxtv') return Boolean(currentConnection())
    return customReady('llm')
  },
  /** 登录配齐了才允许对外监听 —— 生成接口在花真钱 */
  get loginReady() {
    const oidc = effectiveOidc()
    return Boolean(oidc.clientId && oidc.clientSecret && oidc.redirectUri)
  },
  /**
   * 仅表示私有源站连接存在；实际存储能力、scope 和上传确认由源站校验。
   * 归档是加固，不是生成的前置条件；配不上就不该连片子都做不了。
   */
  get storageReady() {
    return Boolean(currentConnection())
  },
  /** Local point sales remain disabled regardless of legacy payment configuration. */
  get payReady() {
    return false // Local point sales are retired, including previously configured deployments.
  },
}

/**
 * 加价率 → 一元换多少点。
 *
 * 单拎成函数是因为**加价率现在有两个来源**：这个文件里的 env（新部署的种子）
 * 和库里那行后台配置（`finance_policy`，所有者在「优惠配置」里改，改完不用重启）。
 * 公式只有一份，谁拿着哪个加价率都按同一套算 —— 两处各写一遍迟早算出两个价。
 *
 * 这儿仍然 import 不了数据层（数据层自己 import 这个文件），
 * 所以「当前生效的是哪个加价率」由 `domain/finance-policy.ts` 的
 * `effectivePointsPerYuan()` 回答，`config.pay.pointsPerYuan` 只代表 env 那一份。
 *
 * POINTS_PER_YUAN 是逃生门：想要「1 元 = 9 点」这种整数汇率时直接写死它，
 * 设了就盖掉加价率 —— **包括后台配的那个**。这条留着是给「先把价钉死、再慢慢调」用的。
 */
export function pointsPerYuanFor(markupPercent: number): number {
  const override = Number(process.env.POINTS_PER_YUAN ?? 0)
  if (override > 0) return override
  const unit = config.pay.pointCostYuan * (1 + (Number.isFinite(markupPercent) ? markupPercent : 0) / 100)
  // 分位截断而不是四舍五入：宁可多收半分钱，也不要算出来比成本还低
  return unit > 0 ? Math.floor(100 / unit) / 100 : 0
}

/* 提示词扩写打给谁（`expandModel()`）搬去 `db/index.ts` 了 —— 它要读助手表才算得对，
   而这儿 import 不了数据层（数据层自己就 import 这个文件）。 */

export const paths = {
  db: () => resolve(config.dataDir, 'popxtv.db'),
  films: () => resolve(config.dataDir, 'films'),
  assets: () => resolve(config.dataDir, 'assets'),
  film: (filmId: string) => resolve(config.dataDir, 'films', filmId),
  artifacts: (filmId: string) => resolve(config.dataDir, 'films', filmId, 'artifacts'),
  out: (filmId: string) => resolve(config.dataDir, 'films', filmId, 'out'),
  /** 用户自己传上来的图。按 sub 分目录 —— `/media` 的权限判断就靠这一层目录名 */
  uploads: (sub: string) => resolve(config.dataDir, 'uploads', sub),
  /** 超管配置的官方风格封面。登录用户均可读取，不能放在某个用户的 uploads 目录。 */
  styles: () => resolve(config.dataDir, 'styles'),
  /**
   * 分享到首页的那份快照，连图一起。
   *
   * 图必须**拷进来**不能引作者的原图：`mediaAllowed` 把 `films/` `assets/` `uploads/`
   * 都按主人判，别人取不到。这一层目录名 `shares` 就是「这些是已经公开的东西」的标记。
   */
  share: (shareId: string) => resolve(config.dataDir, 'shares', shareId),
  /**
   * 一次逐帧拉片切出来的东西（代表帧 / 片段 / 音轨）。
   *
   * 按「一次运行一个目录」分，不跟 `artifacts/` 混：这批文件是 ffmpeg 本地切的，
   * 没经过网关、没有产物行的那套 variant 命名，而且**重跑不删旧的** ——
   * 混在一个目录里第二跑就会覆盖第一跑的帧，而第一跑的节点还在画布上指着它。
   */
  breakdown: (filmId: string, runId: string) =>
    resolve(config.dataDir, 'films', filmId, 'breakdown', runId),
  /**
   * 剪辑（裁剪 / 字幕 / 转场 / 首尾帧）切出来的东西。
   *
   * 和 `breakdown` 同一个理由不进 `artifacts/`：本机 ffmpeg 出的东西，
   * 没经过网关、没有产物行那套 variant 命名。区别是这儿**不按运行分目录** ——
   * 剪辑是一刀一个文件、文件名自带随机后缀（`pipeline/edit.ts` 文件头第 2 条），
   * 本来就不会互相覆盖，再套一层运行目录只是让人多点两次。
   */
  edit: (filmId: string) => resolve(config.dataDir, 'films', filmId, 'edit'),
  /** 派生文件（垫过画幅的参考图之类）。纯缓存，删了会自己重建，不用备份也不用归档 */
  cache: () => resolve(config.dataDir, 'cache'),
}
