/**
 * /mcp 授权的范围（2026-10-11，共 6 个）。
 *
 * 两处用：同意页把要的范围念给用户听（白话，花钱的那几项点明）；工具回调自家路由时，服务端照这张表放行。
 * 用户定的是「全给或全不给」（同意页没有勾选框），所以发起时默认要全部。
 */
export const MCP_SCOPES = [
  'popxtv:account:read', 'popxtv:project:read', 'popxtv:project:write',
  'popxtv:media:write', 'popxtv:task:write', 'popxtv:export:write',
] as const
export type McpScope = (typeof MCP_SCOPES)[number]

/** 同意页上每一项怎么说（我们自己的话；花钱的明说） */
export const SCOPE_TEXT: Record<McpScope, { title: string; detail: string }> = {
  'popxtv:account:read': { title: '知道你是谁', detail: '账号名、余额和每日花费上限' },
  'popxtv:project:read': { title: '看你的项目', detail: '项目列表、画布上的卡和连线、出过的图和片' },
  'popxtv:project:write': { title: '改你的项目', detail: '建项目、建卡改卡删卡、连线、分组；也能把活交给画布助手去做（会花点数）' },
  'popxtv:media:write': { title: '传素材', detail: '把图、视频、音频传进你的项目' },
  'popxtv:task:write': { title: '出图出片', detail: '提交生成任务，按实际扣你的点数，受每日花费上限约束' },
  'popxtv:export:write': { title: '导出成片', detail: '把片段拼成成片并导出' },
}

export const isScope = (s: string): s is McpScope => (MCP_SCOPES as readonly string[]).includes(s)

/**
 * 工具回调自家路由时，哪个范围放行哪些（方法, 路径）。不在表里的一律 403 —— 授权只认 /mcp，
 * 工具回调也只认这张表，免得「能连 /mcp」变成「能调全站接口」。后面每加一件工具，把它用到的路由补进来。
 */
const ROUTES: [McpScope, string, RegExp][] = [
  ['popxtv:account:read', 'GET', /^\/api\/me$/],
  /* P1a 只读：片子列表和整片数据（画布轮询的那一份）、模型清单、卡的规格、Skill 目录、媒体文件（签名链接也走这条） */
  ['popxtv:project:read', 'GET', /^\/api\/films$/],
  ['popxtv:project:read', 'GET', /^\/api\/films\/[^/]+$/],
  ['popxtv:project:read', 'GET', /^\/api\/canvases\/[^/]+$/],
  ['popxtv:project:read', 'GET', /^\/api\/models$/],
  ['popxtv:project:read', 'POST', /^\/api\/models\/recommend-video$/], // 推荐视频模型：只读、一单不下（10-14）
  ['popxtv:project:read', 'GET', /^\/api\/node-specs$/],
  ['popxtv:project:read', 'GET', /^\/api\/skills$/],
  ['popxtv:project:read', 'GET', /^\/media\/.+/],
  // 报价不花钱，只是算一下：建卡 / 改卡不跑的时候回给 AI 的预检
  ['popxtv:project:read', 'POST', /^\/api\/films\/[^/]+\/batch-quote$/],
  // 3D 卡按下运行会送什么、几点、哪些参数会被改（不下单，10-27）：建 / 改 3D 卡不跑的时候一起回
  ['popxtv:project:read', 'POST', /^\/api\/model3d\/plan$/],
  // 3D 流水线现状（等交付轮询它）和验收图（白模四视图 PNG，附给 AI 看）：只读（10-27 下午）
  ['popxtv:project:read', 'GET', /^\/api\/model3d\/pipeline$/],
  ['popxtv:project:read', 'GET', /^\/api\/model3d\/sheet$/],
  /* P1b 写与生成：建 / 改项目、画布写入（建卡改卡删卡连线分组都在这一条）、跑卡 / 整组跑 / 取消、分片上传 */
  ['popxtv:project:write', 'POST', /^\/api\/films$/],
  ['popxtv:project:write', 'PATCH', /^\/api\/films\/[^/]+$/],
  ['popxtv:project:write', 'POST', /^\/api\/films\/[^/]+\/graph$/],
  // 打组（manage_group create / bind，10-31）：和画布 Agent、CLI 同一段 group-cards.ts，按名字并、组内排好、框不盖别人
  ['popxtv:project:write', 'POST', /^\/api\/films\/[^/]+\/groups$/],
  ['popxtv:task:write', 'POST', /^\/api\/films\/[^/]+\/nodes\/[^/]+\/run$/],
  ['popxtv:task:write', 'POST', /^\/api\/films\/[^/]+\/run$/],
  ['popxtv:task:write', 'POST', /^\/api\/films\/[^/]+\/nodes\/[^/]+\/cancel$/],
  // 一次做一个 3D 资产（make_3d_asset）：搭卡 + 带 run 就跑整条流水线，花钱那一档，同跑卡
  ['popxtv:task:write', 'POST', /^\/api\/model3d\/make$/],
  ['popxtv:media:write', 'POST', /^\/api\/uploads\/chunk$/],
  // 从链接导入素材（import_from_link，10-28）：解析不花钱也不落盘；开单 / 取消算「传素材」；进度只读。拉片那一档工具自己再要「出图出片」
  ['popxtv:media:write', 'POST', /^\/api\/link-import\/preview$/],
  ['popxtv:media:write', 'POST', /^\/api\/films\/[^/]+\/link-jobs$/],
  ['popxtv:media:write', 'POST', /^\/api\/link-jobs\/[^/]+\/cancel$/],
  ['popxtv:project:read', 'GET', /^\/api\/link-jobs\/[^/]+$/],
  /* P1c 交给画布助手：建会话、设自动生成、发话（detach）、插话、停；看进度是只读；确认花钱的步骤归「出图出片」 */
  ['popxtv:project:read', 'GET', /^\/api\/agent\/sessions\/[^/]+$/],
  ['popxtv:project:write', 'POST', /^\/api\/agent\/sessions$/],
  ['popxtv:project:write', 'PATCH', /^\/api\/agent\/sessions\/[^/]+$/],
  ['popxtv:project:write', 'POST', /^\/api\/agent\/sessions\/[^/]+\/(message|interject|stop)$/],
  ['popxtv:task:write', 'POST', /^\/api\/agent\/sessions\/[^/]+\/confirm$/],
  /* P2：生成预检（不花钱）、按 file_ref 查文件、脚本卡整表存盘（逐行改也落在这一条）、合片导出 */
  ['popxtv:project:read', 'POST', /^\/api\/films\/[^/]+\/generation-preflight$/],
  ['popxtv:project:read', 'GET', /^\/api\/uploads\/info$/],
  ['popxtv:project:write', 'POST', /^\/api\/films\/[^/]+\/nodes\/[^/]+\/script-card$/],
  // 剧本卡（10-20，read_screenplay / read_screenplay_file / write_screenplay_file）：读目录、读一份、整份改写正本
  ['popxtv:project:read', 'GET', /^\/api\/films\/[^/]+\/screenplay\/[^/]+$/],
  ['popxtv:project:read', 'GET', /^\/api\/films\/[^/]+\/screenplay\/[^/]+\/file$/],
  ['popxtv:project:write', 'PUT', /^\/api\/films\/[^/]+\/screenplay\/[^/]+\/file$/],
  ['popxtv:export:write', 'POST', /^\/api\/films\/[^/]+\/assemble$/],
]

/** 不管给了什么范围都不放：令牌和授权管理、后台、改自己的每日上限、支付、旧的安装入口 */
const NEVER: [string | null, RegExp][] = [
  [null, /^\/api\/tokens(\/|$)/], [null, /^\/api\/agent-grants(\/|$)/], [null, /^\/api\/admin\//],
  ['PATCH', /^\/api\/me$/], [null, /^\/api\/(pay|orders|topup)(\/|$)/], [null, /^\/j\//], [null, /^\/skill\.(zip|install\.md)$/],
]

export function routeAllowed(scopes: readonly string[], method: string, path: string): boolean {
  const m = method === 'HEAD' ? 'GET' : method
  if (NEVER.some(([nm, re]) => (!nm || nm === m) && re.test(path))) return false
  return ROUTES.some(([scope, rm, re]) => scopes.includes(scope) && rm === m && re.test(path))
}
