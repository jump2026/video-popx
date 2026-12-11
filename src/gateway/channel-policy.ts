/**
 * 按模型定的图片渠道策略：哪几条**不用**，剩下的**先走谁**。
 *
 * 2026-10-13 用户拍板，依据是近 14 天全站的真单（只读统计，审核拦截和我们自己的错不算渠道的账）：
 *
 *   flare / gpt_c  368 单  渠道错 0.6%  [0.2%, 2.1%]   约 2.0 点/张
 *   flare / x08    130 单  渠道错 22.4% [16%, 31%]     约 0.7 点/张，错得快（平均 37 秒报回），换渠道接得住
 *   flare / x03     48 单  渠道错 35.6% [23%, 50%]     约 0.9 点/张，错之前平均先让人等 343 秒
 *
 * 所以：gpt_c 默认、x08 兜底、x03 直接不用。sunburst 样本太少看不出好坏，用户定「也一样」。
 * 代价是用户每张图贵了约 2.5 倍（站内余额按渠道实价扣）—— 近 14 天全部改走 gpt_c，
 * 总花费约从 768 点到 920 点；大部分单早就被健康档挤到 gpt_c 上了。
 *
 * **2026-10-18 用户撤回了上面这条，原话：「恢复去掉他之前的状态，不是要做什么新功能」。**
 * gpt-image-2.5 两个模型的策略整条删掉，回到 10-13 之前：按近 6 小时健康档 + 便宜在前挑渠道，
 * 失败顺着其余渠道一条条换、最后垫网关 auto。表里现在只剩 Qwen 和国际 Seedream 那几条（为了「不垫 auto」那个副作用）。
 *
 * **两件事是故意这么写的：**
 *
 * 一、`deny` 是黑名单，不是「只准 prefer 里那几条」的白名单。上游哪天给这个模型
 *    接进一条新渠道，它照常能用（排在 prefer 后面、按价钱排）；改名或下架了 gpt_c，
 *    模型也不会因为白名单里一条都对不上就整个不能用。用户说的是「x03 不用」，就只写这一条。
 *
 * 二、`deny` 在 `discover()` 的出口上生效（把模型从那条渠道的 `models` 里摘掉），
 *    不是在挑渠道时跳过。下拉、报价、下单、画布 Agent、用户自带的 AI、CLI 读的都是那一份，
 *    摘在源头上三个入口自动一致；只在挑渠道时跳过的话，节点下拉里还会列着 x03、报价也会按它算。
 */
export interface ImageChannelPolicy {
  /** 先走谁。没列进来的渠道排在它们后面，彼此之间照旧便宜的先上 */
  prefer: readonly string[]
  /** 这个模型永远不走的渠道 */
  deny: readonly string[]
}

export const IMAGE_CHANNEL_POLICY: Readonly<Record<string, ImageChannelPolicy>> = {
  /*
   * 自部署的 Qwen 只有这一条路（qwen-image.ts）。登记一条策略是为了它的副作用：
   * 定过策略的模型失败后**不垫网关的 auto 那一档** —— 网关根本没有这个模型，垫了只会多一单必败的 400。
   */
  'qwen-image-2.1': { prefer: ['qwen_local'], deny: [] },
  // 国际 Seedream 同理（byteplus-image.ts）：只有国际这一条路，网关 auto 那档没有它
  'intl-seedream-5-0-260128': { prefer: ['byteplus_image'], deny: [] },
  'intl-seedream-5-0-pro-260628': { prefer: ['byteplus_image_pro'], deny: [] },
}

export const imageChannelPolicy = (modelId: string): ImageChannelPolicy | undefined =>
  IMAGE_CHANNEL_POLICY[modelId]

export const channelDenied = (modelId: string, channelId: string): boolean =>
  IMAGE_CHANNEL_POLICY[modelId]?.deny.includes(channelId) ?? false

/** 排序键：越小越先。没有策略的模型恒为 0，于是排序退回原来的「便宜在前」 */
export function channelRank(modelId: string, channelId: string): number {
  const prefer = IMAGE_CHANNEL_POLICY[modelId]?.prefer
  if (!prefer) return 0
  const i = prefer.indexOf(channelId)
  return i < 0 ? prefer.length : i
}
