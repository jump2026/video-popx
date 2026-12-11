/**
 * 官方人像素材库：国际 Seedance 认的另外两条正路（2026-10-19，官方人像指南）——
 * **预置数字角色**、**授权真人素材**，都是国际账号素材库里的 `asset://<素材ID>`。
 *
 * 卡怎么长：一条素材在画布上是一张普通的素材卡（upload），`params.path` 是后台传的预览，
 * `data.portraitAssetId` 记着它是哪条素材（`portrait_assets.id`，不存素材 ID 本身）。
 * 卡上看、连线、本地校验（时长、尺寸、格式）都对预览做；**真下单那一刻**预览换成 `asset://` 送出去
 * （generate.ts produceVideo 借可信产出那张「文件 → 原样送的地址」表，direct-seedance.ts 照送不入库不转码）。
 *
 * 规矩（下单前拦，不花钱）：只给国际档（`intl-`）视频模型用；只能当参考，不当首帧 / 尾帧；
 * 不进图片模型；提示词里不许写素材 ID（官方要求按「图片 N」指代，我们的 {{Node}} 下单时本来就换成「图 N」）。
 * 预览被换过（卡上的文件不是这条素材登记的那份）、停用、撤下、到期、没认证 → 一律拦下并说清。
 */
import { isCertified, isCertifiedSub } from './perm.ts'
import { applyOps } from './graph.ts'
import { config } from '../config.ts'
import { films, nodes, portraits, type Portrait, type PortraitAsset, type PortraitKind } from '../db/index.ts'
import type { User } from '../db/index.ts'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'

/** 素材 ID 长这样（官方文档和控制台里的样子）：asset-<14 位时间>-<5 位小写字母数字> */
export const ASSET_ID_RE = /^asset-\d{14}-[a-z0-9]{5}$/
/** 提示词里出现素材 ID 就拦（官方要求用「图片 N」指代） */
export const ASSET_ID_IN_TEXT = /asset-\d{14}-[a-z0-9]{5}/

export const PORTRAIT_KIND_CN: Record<PortraitKind, string> = { preset: '官方数字人', authorized: '真人素材' }

export const portraitLive = (p: Portrait, now = Date.now()) => p.enabled && (!p.expiresAt || p.expiresAt > now)

/** 这个人看得见哪些：数字人谁都看得见；真人素材只给认证用户（用户 10-19 拍板「所有认证用户都能用」） */
export function visiblePortraits(u: User | null | undefined, kind?: PortraitKind): Portrait[] {
  const certified = u ? isCertified(u) : true
  return portraits.list()
    .filter((p) => portraitLive(p) && p.assets.length && (!kind || p.kind === kind))
    .filter((p) => p.kind === 'preset' || certified)
}

/** 给用户 / 用户的 AI 看的样子：不带素材 ID（那是我们账号里的东西，下单时服务端自己换） */
export function portraitView(p: Portrait) {
  return {
    id: p.id, kind: p.kind, kindLabel: PORTRAIT_KIND_CN[p.kind], name: p.name, tags: p.tags, description: p.description,
    expiresAt: p.expiresAt,
    assets: p.assets.map((a) => ({ id: a.id, label: a.label, mediaType: a.mediaType, previewPath: a.previewPath, durationSeconds: a.durationSeconds })),
  }
}

export class PortraitError extends Error {}

/**
 * 下单前把一张人像卡认回它的素材：回 `asset://` 和预览的绝对路径。认不回来抛一句说得清的话。
 * `cardPath` 是卡上那份文件（绝对路径），必须就是这条素材登记的预览 —— 换过图的卡不认，免得送出去的人和卡上看到的不是一个。
 */
export function resolvePortraitAsset(assetRowId: string, cardPath: string, userSub: string | null | undefined): { uri: string; preview: string; asset: PortraitAsset; portrait: Portrait } {
  const asset = portraits.asset(assetRowId)
  const portrait = asset ? portraits.get(asset.portraitId) : null
  if (!asset || !portrait) throw new PortraitError('这张人像卡对应的素材已经从库里撤下了，重新从角色库挑一个')
  const what = `「${portrait.name}」（${PORTRAIT_KIND_CN[portrait.kind]}）`
  if (!portrait.enabled) throw new PortraitError(`${what}已经停用，换一个`)
  if (portrait.expiresAt && portrait.expiresAt <= Date.now()) throw new PortraitError(`${what}的授权已到期，找管理员续期`)
  if (portrait.kind === 'authorized' && !isCertifiedSub(userSub)) throw new PortraitError(`${what}只给认证用户用`)
  const preview = resolve(config.dataDir, asset.previewPath)
  if (resolve(cardPath) !== preview) throw new PortraitError(`${what}这张卡上的图被换过了，和登记的素材对不上；重新从角色库放一张`)
  return { uri: `asset://${asset.assetId}`, preview, asset, portrait }
}

/** 把一个人像（或它的几条素材）放到画布上：一条素材一张素材卡，服务端摆位置 */
export function placePortrait(filmId: string, portraitId: string, u: User | null, opts: { assetIds?: string[] | null; canvasId?: string | null } = {}) {
  if (!films.get(filmId)) throw new PortraitError(`影片 ${filmId} 不存在`)
  const p = portraits.get(portraitId)
  if (!p || !visiblePortraits(u).some((x) => x.id === p.id)) throw new PortraitError('没有这个人像（或者你看不见它），先列一遍再挑')
  const want = opts.assetIds?.length ? p.assets.filter((a) => opts.assetIds!.includes(a.id)) : p.assets
  if (!want.length) throw new PortraitError(`「${p.name}」下面没有你要的那几条素材`)
  const ids: string[] = want.map(() => randomUUID())
  applyOps(filmId, want.map((a, i) => ({
    op: 'addNode' as const,
    node: {
      id: ids[i]!, type: 'upload',
      name: want.length > 1 || a.label ? `${p.name}·${a.label || a.mediaType}` : p.name,
      params: { path: a.previewPath },
      data: { portraitAssetId: a.id, portraitId: p.id, portraitKind: p.kind, portraitName: p.name },
    },
  })), { canvasId: opts.canvasId ?? null })
  return ids.map((id) => nodes.get(id)!).map((n) => ({ id: n.id, name: n.name, mediaType: want[ids.indexOf(n.id)]!.mediaType }))
}
