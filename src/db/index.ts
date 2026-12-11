import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { config, paths } from '../config.ts'
import { channelOf } from '../credentials.ts'
import { storageConnectionIdentity } from '../source/config.ts'
import { cachedSourceModels, matchSourceModel, sourceDefaultModel } from '../source/catalog.ts'
import { recomputeModes } from '../domain/modes.ts'
import { styleContent } from '../domain/style-library.ts'
import { hashImageSide, hashVideoSide, restate, stampSynced } from '../domain/dirty.ts'
import type {
  Artifact,
  ArtifactCandidate,
  ArtifactKind,
  ArtifactStatus,
  Asset,
  AssetKind,
  Canvas,
  Film,
  Folder,
  GraphEdge,
  GraphNode,
  MediaAsset,
  MediaItem,
  MediaFolder,
  NodeRefKind,
  NodeType,
  OfficialStyle,
  Share,
  ShareSnapshot,
  ShareVideo,
  Shot,
  ShotWithArtifacts,
  Skill,
  SkillDraft,
  SkillGuidance,
  SkillKind,
  SkillTextContent,
  SkillVersion,
  VideoTier,
} from '../domain/types.ts'

mkdirSync(config.dataDir, { recursive: true })

export const db = new DatabaseSync(paths.db())
db.exec('PRAGMA journal_mode = WAL')
/*
 * **锁等待。SQLite 和 node:sqlite 的默认值都是 0 —— 一撞锁就当场抛「database is locked」，
 * 一次都不重试。** 这不是超时设置，是「要不要重试」的开关，默认是不要。
 *
 * WAL 下读不挡写，所以撞的只可能是写-写：公网服务正在写，本机一条命令（例行闸、
 * backfill、rename-nodes 之类）同时开了 `BEGIN IMMEDIATE`。这种争用**以毫秒计**，
 * 等一下就过去了，可我们等的是 0 毫秒。
 *
 * 2026-09-16 查 某用户「和媞米对话卡顿」时数出来的账：当天 4 次 `database is locked`，
 * 其中 20:08:46 那次落在 `apply_ops` 上，直接打断了用户一轮对话。
 * 用户看到的是 Agent 突然说不下去，真实原因是本机有人跑了条例行命令。
 *
 * **选值的上限不是「等多久算久」，是 `node:sqlite` 同步这件事** ——
 * 等锁期间**整个事件循环是停的**，所有人的请求、所有 SSE 流一起卡住。
 * 所以不能往大了写：ndjson 心跳是 10 秒一发、中转的静默容忍实测 60 秒，
 * 5 秒卡顿最多让心跳迟到，不会让流被掐。**改大之前先把这两个数重新量一遍。**
 *
 * 下限是「一条语句有多长」：我们没有长事务，单次写是一条 INSERT/UPDATE，微秒级。
 * 5 秒能盖住上万次连续争用。真等满 5 秒说明有东西攥着写锁不放
 * （多半是本机某个 backfill 开了长事务），那是要人看的事故，不该被静静吞掉。
 *
 * 双进程实测（`/tmp/lockprobe`，持锁方 1200ms 后释放）：
 *   timeout=0    → 0ms 当场失败 database is locked
 *   timeout=5000 → 等 931ms，写成功
 */
db.exec('PRAGMA busy_timeout = 5000')
db.exec('PRAGMA foreign_keys = ON')

db.exec(`
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  refImages TEXT NOT NULL DEFAULT '[]',
  ownerSub TEXT,
  filmId TEXT,
  shared INTEGER NOT NULL DEFAULT 0,
  sourceAssetId TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cover TEXT,
  ownerSub TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_folders_owner ON folders(ownerSub);

-- 素材库。上面那张 folders 是**影片**的文件夹（首页项目分组），跟这两张没关系，别看混。
--
-- 为什么要新开表而不是在 artifacts 上加一列「存过没有」：
-- 素材是**跨工程**的，而 artifacts 每一行都挂在某一镜 / 某个资产 / 某张卡上，
-- 列表查询一律带 filmId —— 「这个账号存过的东西」在那张表上问不出来。
-- 而且用户存下来的可以是他自己传的图（uploads/ 底下，压根没有产物行）。
-- 形状照 skill_favorites / share_likes 那两张：一份**挑选的结果**，独立于被挑的东西。
--
-- 归属只有 ownerSub，**没有 filmId 条件** —— 这就是「同账户不同工程共享」那句话的落地：
-- 存在哪部片里存的不影响谁能看见，只影响 srcFilmId 这个溯源字段。
CREATE TABLE IF NOT EXISTS media_folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parentId TEXT REFERENCES media_folders(id) ON DELETE CASCADE,
  ownerSub TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_folders_owner ON media_folders(ownerSub, parentId, name);

-- srcFilmId / srcNodeId **故意不写外键**：片子删了、卡删了，存下来的素材还得在
-- （用户存它就是为了跨工程复用，跟着源一起消失就把这件事废了）。
-- 代价是这两列可能指向已经不存在的行，读的时候当线索、不当保证。
--
-- folderId 上是 SET NULL：删文件夹不该删素材，里面的东西掉回「待分类资产」。
CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  folderId TEXT REFERENCES media_folders(id) ON DELETE SET NULL,
  srcFilmId TEXT,
  srcNodeId TEXT,
  ownerSub TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_assets_owner ON media_assets(ownerSub, folderId, createdAt);
-- 同一个人存同一个文件只留一条，靠这个索引查重（不是唯一索引：
-- ownerSub 可空，SQLite 里 NULL 各不相等，唯一约束在历史数据那批身上不成立）
CREATE INDEX IF NOT EXISTS idx_media_assets_path ON media_assets(ownerSub, path);

/*
 * 官方风格库。它和 assets(kind=style) 分开：后者属于一部项目、可被用户改；
 * 这里是平台配置，所有项目只读引用。封面和提示词在应用到画布时会做快照，
 * 所以超管以后改名或下架不会让已经在做的片子静默变样。
 */
CREATE TABLE IF NOT EXISTS official_styles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL,
  coverPath TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS films (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  logline TEXT NOT NULL DEFAULT '',
  aspectRatio TEXT NOT NULL DEFAULT '16:9',
  imageQuality TEXT NOT NULL DEFAULT '2K',
  resolution TEXT NOT NULL DEFAULT '1080p',
  imageModel TEXT NOT NULL,
  draftVideoModel TEXT NOT NULL,
  finalVideoModel TEXT NOT NULL,
  styleAssetId TEXT REFERENCES assets(id) ON DELETE SET NULL,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS shots (
  id TEXT PRIMARY KEY,
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  shotNumber INTEGER NOT NULL,
  -- 0 = 这一镜还没定时长，不是「零秒」。下单时按模型自己的默认档
  -- （gateway/params.ts 的 videoSecs：>0 才用这个数）。
  -- 原来这儿是 DEFAULT 5 —— 那个 5 谁也没量过，见 shots.create 上面那段
  durationSeconds REAL NOT NULL DEFAULT 0,
  plotDescription TEXT NOT NULL DEFAULT '',
  shotSize TEXT NOT NULL DEFAULT '',
  cameraAngle TEXT NOT NULL DEFAULT '',
  cameraMovement TEXT NOT NULL DEFAULT '',
  characterAction TEXT NOT NULL DEFAULT '',
  emotion TEXT NOT NULL DEFAULT '',
  sceneTags TEXT NOT NULL DEFAULT '',
  lightingAndAtmosphere TEXT NOT NULL DEFAULT '',
  audioEffects TEXT NOT NULL DEFAULT '',
  dialogue TEXT NOT NULL DEFAULT '',
  characterIds TEXT NOT NULL DEFAULT '[]',
  locationId TEXT REFERENCES assets(id) ON DELETE SET NULL,
  propIds TEXT NOT NULL DEFAULT '[]',
  referenceImage TEXT,
  imagePrompt TEXT NOT NULL DEFAULT '',
  motionPrompt TEXT NOT NULL DEFAULT '',
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shots_film ON shots(filmId, shotNumber);

CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  -- 产物要么属于某一镜，要么属于某个资产（角色定妆照），要么属于画布上一个没绑数据的节点。
  -- 三者至少居其一，否则这条产物没有任何入口能找到它。
  shotId TEXT REFERENCES shots(id) ON DELETE CASCADE,
  filmId TEXT REFERENCES films(id) ON DELETE CASCADE,
  assetId TEXT REFERENCES assets(id) ON DELETE CASCADE,
  -- 删节点不删产物：点数已经花掉了，文件也在盘上，留着比抹掉诚实。
  -- （建表顺序在 nodes 之前，SQLite 的外键是用的时候才解析，不要求先建父表）
  nodeId TEXT REFERENCES nodes(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  tier TEXT,
  variant INTEGER NOT NULL,
  status TEXT NOT NULL,
  jobId TEXT,
  model TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL DEFAULT '',
  params TEXT NOT NULL DEFAULT '{}',
  path TEXT,
  points REAL,
  error TEXT,
  selected INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_artifacts_shot ON artifacts(shotId, kind, tier);
CREATE INDEX IF NOT EXISTS idx_artifacts_film ON artifacts(filmId);
CREATE INDEX IF NOT EXISTS idx_artifacts_asset ON artifacts(assetId);
-- idx_artifacts_node 不在这儿建：老库的 artifacts 还没有 nodeId 列，
-- 而加列的迁移在这段之后。建索引要等列到位，见下面的 ALTER。

-- 已经传上开放存储的文件。key 就是文件相对 data/ 的路径
-- （films/<id>/artifacts/01-image-v1.jpg），不另发明一套编号 ——
-- 多一层对照表就多一处会对不上的地方。
--
-- 为什么单开一张表而不是给 artifacts 加一列：拼好的成片 out/*.mp4 根本没有产物行
-- （ffmpeg 产物可再生，从来不入库），而那恰恰是用户最想留住的文件。
-- 按 key 做主键，一张表把产物、定妆照、成片全盖住，
-- /media 判「本地没有能不能回源」也只是一次主键查，不必上网问。
CREATE TABLE IF NOT EXISTS archive_queue (
  path TEXT PRIMARY KEY,
  nextAt INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS storage_objects (
  key TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  uploadedAt INTEGER NOT NULL
);

-- Legacy storage_objects remains untouched. Only source-confirmed mappings authorize eviction.
CREATE TABLE IF NOT EXISTS source_archive_queue (
  identity TEXT NOT NULL,
  path TEXT NOT NULL,
  nextAt INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(identity,path)
);
CREATE TABLE IF NOT EXISTS source_storage_objects (
  identity TEXT NOT NULL,
  key TEXT NOT NULL,
  logicalKey TEXT NOT NULL,
  objectId TEXT,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  state TEXT NOT NULL,
  error TEXT,
  uploadedAt INTEGER NOT NULL,
  localMtimeMs REAL NOT NULL DEFAULT 0,
  localCtimeMs REAL NOT NULL DEFAULT 0,
  current INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(identity, logicalKey)
);
CREATE UNIQUE INDEX IF NOT EXISTS source_storage_current ON source_storage_objects(identity,key) WHERE current=1;


-- 身份。sub 是 PopX 用户库的不可变 _id，用户名会变，所以主键用 sub。
CREATE TABLE IF NOT EXISTS users (
  sub TEXT PRIMARY KEY,
  username TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  picture TEXT NOT NULL DEFAULT '',
  -- owner 用自己的 PopX 点数，不限额；member 必须先充值
  role TEXT NOT NULL DEFAULT 'member',
  -- member 的余额，单位与 PopX 点数一致。owner 不看这个字段。
  credits REAL NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  lastLoginAt INTEGER NOT NULL
);

-- 会话。放数据库而不是内存，部署重启后不用所有人重新登录。
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  createdAt INTEGER NOT NULL,
  expiresAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_sub ON sessions(sub);

-- API 令牌。给「用户把一行提示词粘进自己的 Claude / Codex」那条路用：
-- 他的 AI 没有我们的 Cookie，只能带 Authorization: Bearer。
--
-- **明文存，不做哈希**，这是有意的：上面的 sessions.id 已经是同等效力的明文凭据，
-- 而同一台机器的 .env 里放着上游服务密钥 —— 库真泄漏时令牌不是最弱的一环。
-- 换来的是接入页任何时候都能把那一行完整显示出来，也就是这个功能的形状本身。
-- 兜底不是哈希，是 users.dailyCap（泄漏最多损失一天额度）和随时可点的「重新生成」。
CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY,
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  createdAt INTEGER NOT NULL,
  lastUsedAt INTEGER,
  revokedAt INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tokens_sub ON tokens(sub);

-- ── 连进来的 AI（2026-10-11，远程 MCP + 授权）────────────────────
--
-- 跟 tokens 分开存，理由是 tokens 的形状本身：一人一条、「换一条」就把旧的全吊销 ——
-- 接到 /mcp 的 AI 要是也用它，用户在接入页点一下就把所有连着的 AI 一起切断。
-- 这里一个 AI 一条授权，只认 /mcp、带范围、**只存哈希**（授权发出去以后不用再显示原文，跟 tokens 那条理由相反）。
-- 永不过期，用户在接入页随时撤（用户 10-11 定的）。
CREATE TABLE IF NOT EXISTS agent_grants (
  id TEXT PRIMARY KEY,
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  secretHash TEXT NOT NULL UNIQUE,
  secretHint TEXT NOT NULL,
  client TEXT NOT NULL,
  scopes TEXT NOT NULL,
  targetFilmId TEXT,
  createdAt INTEGER NOT NULL,
  lastUsedAt INTEGER,
  lastIp TEXT,
  revokedAt INTEGER
);
CREATE INDEX IF NOT EXISTS idx_agent_grants_sub ON agent_grants(sub);
-- 一次授权请求：AI 发起 → 用户在自己浏览器点允许 → 页面出一个码 → 用户把码贴回 AI → AI 拿码 + PKCE 原串换授权。
-- 授权方式是用户 10-11 定的（不跳回 127.0.0.1，云端本机一套）。码只存哈希、10 分钟、一次性、错 5 次锁。
CREATE TABLE IF NOT EXISTS agent_grant_requests (
  id TEXT PRIMARY KEY,
  codeChallenge TEXT NOT NULL,
  client TEXT NOT NULL,
  scopes TEXT NOT NULL,
  startIp TEXT,
  csrf TEXT NOT NULL,
  status TEXT NOT NULL,
  sub TEXT,
  codeHash TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  expiresAt INTEGER NOT NULL
);
-- /mcp 写入类工具的回执（2026-10-12，P1b）。写入都带幂等键，同一个键重发回第一次的回执，参数不一样就拒。
-- 花钱的那几件在「已经提交」那一刻就把任务号写进来：断线后用同一个键重发，只会接着等同一单，不会再下一单。
CREATE TABLE IF NOT EXISTS mcp_receipts (
  grantId TEXT NOT NULL,
  key TEXT NOT NULL,
  tool TEXT NOT NULL,
  argsHash TEXT NOT NULL,
  state TEXT NOT NULL,
  result TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY (grantId, key)
);
-- /mcp 的任务号（生成、上传、交给助手）。跑卡那条路到跑完才把产物 id 写到卡上，提交那一刻没有可以回给 AI 的号，
-- 所以在这里记「哪条授权、哪张卡、什么时候提交的」，查的时候对照卡上的运行状态，第一次看到终态就冻结下来。
CREATE TABLE IF NOT EXISTS mcp_tasks (
  id TEXT PRIMARY KEY,
  grantId TEXT NOT NULL,
  sub TEXT NOT NULL,
  kind TEXT NOT NULL,
  filmId TEXT,
  nodeId TEXT,
  submittedAt INTEGER NOT NULL,
  state TEXT NOT NULL,
  data TEXT,
  result TEXT,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_tasks_node ON mcp_tasks(nodeId);

-- ── 后台权限与分组（2026-09-02 用户拍板）─────────────────────────────────
--
-- **为什么不继续往 users.role 上加档位。** role 到这一刻只有 owner / member 两个值，
-- 而它同时在管三件事：能不能进后台、花谁的点数（billing 的默认）、Agent 的作用域。
-- 再往它上面塞一个 'admin' 值，等于让「他能看回收站」和「他的点数怎么算」共用一个字段 ——
-- 上次 billing 就是为了从 role 里拆出来才单开一列的（见那一列的注释）。
-- 所以后台权限单独一张表：**没有行 = 不是管理员**，一行 = 一个管理员。
--
-- 超管（role='owner'，即 OWNER_USERNAME 指定的账号）**不在这张表里**：他天生全通。
-- 这样「谁能发权限」这件事就不可能被写进数据里改掉 —— 表里删光了也还有一个超管。
CREATE TABLE IF NOT EXISTS admins (
  sub TEXT PRIMARY KEY REFERENCES users(sub) ON DELETE CASCADE,
  -- 能进哪几个后台页，逗号分隔的页 key（people/models/agents/review/trash/...）。
  -- 存 key 不存序号：以后插一个页进去，老数据不会整体错位。
  pages TEXT NOT NULL DEFAULT '',
  -- 管得着谁：'all' 全部用户 | 'groups' 指定分组 | 'users' 指定账号
  scope TEXT NOT NULL DEFAULT 'all',
  -- scope='groups' 时是 groupId 列表，'users' 时是 sub 列表，'all' 时空着。逗号分隔
  scopeIds TEXT NOT NULL DEFAULT '',
  grantedAt INTEGER NOT NULL,
  grantedBy TEXT
);

-- 分组。**一套两用**（用户 2026-09-02 拍板）：既是成员看板上带底色的「打组」，
-- 也是上面 admins.scope='groups' 指的那个组。分开两套的话，同一批人要维护两遍，
-- 而两遍迟早会不一致 —— 不一致的那天，出错的是权限那一遍。
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- 卡片底色，形如 '#2b7fff'。空 = 用默认灰
  color TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  createdBy TEXT
);

-- 谁在哪个组。一个人可以在多个组里（他可能既是「外包」又是「重点关注」）
CREATE TABLE IF NOT EXISTS group_members (
  groupId TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  addedAt INTEGER NOT NULL,
  PRIMARY KEY (groupId, sub)
);
CREATE INDEX IF NOT EXISTS idx_group_members_sub ON group_members(sub);

-- 受保护的账号：**别的管理员一律看不见他**（用户 2026-09-02 追加）。
--
-- 跟作用域不是一回事，方向是反的：作用域是「发给管理员的白名单」，这张表是
-- 「盖在所有作用域之上的黑名单」。所以哪怕某个管理员的作用域是 'all'、
-- 或者被超管点名 scope='users' 指到了这个人，只要他在这张表里就仍然看不见 ——
-- 顺序反过来（先点名后保护）会留下一个谁也想不到要去撤的口子。
--
-- 超管不受影响：这张表是他设的，他自己得能看，否则标错了就再也改不回来。
CREATE TABLE IF NOT EXISTS protected_users (
  sub TEXT PRIMARY KEY REFERENCES users(sub) ON DELETE CASCADE,
  markedAt INTEGER NOT NULL,
  markedBy TEXT
);

-- 成员备注名（2026-10-08 用户拍板：管理员共用一份，超管和有「成员」页权限的管理员都能改，用户本人看不到）。
-- 单开一张表、不往 users 上加列：users 那一行登录时会被 OIDC 资料整行覆写，备注放进去迟早被冲掉。
CREATE TABLE IF NOT EXISTS user_remarks (
  sub TEXT PRIMARY KEY REFERENCES users(sub) ON DELETE CASCADE,
  remark TEXT NOT NULL,
  updatedAt INTEGER NOT NULL,
  updatedBy TEXT
);

-- 认证用户（用户口中的「白名单」，2026-09-03 拍板）：**能用被标成「仅认证用户」的模型**。
--
-- 跟上面那张 protected_users 长得像，管的事完全不同，别合并：
-- 那张是「别的管理员看不看得见他」（后台可见性），这张是「他花不花得动某几个模型」（能力）。
-- 也跟 admins 不是一回事 —— 认证用户不进后台、不多任何管理权限，
-- 他多的只有「贵的/受限的那几个模型对他开放」。
--
-- 为什么又是一张表而不是 users 上一列：理由和 admins 那段一模一样 ——
-- users.role 已经同时兼着权限和计费两件事，再塞第三件进去，
-- 下一次要拆的人得同时读懂三条毫不相干的逻辑。
--
-- 超管**不在这张表里**，他天生是认证用户（见 domain/perm.ts 的 isCertified）。
-- 跟「超管不在 admins 表里」是同一条规矩：天生的东西不该由数据来给，
-- 否则表被清空的那一刻，所有者自己也用不了自己标出来的模型。
CREATE TABLE IF NOT EXISTS certified_users (
  sub TEXT PRIMARY KEY REFERENCES users(sub) ON DELETE CASCADE,
  markedAt INTEGER NOT NULL,
  markedBy TEXT
);

-- 登录流程的中间状态：state 防 CSRF，codeVerifier 是 PKCE 的原始随机串，
-- nonce 用来核对 id_token。落库是因为部署可能在用户跳转期间重启。
CREATE TABLE IF NOT EXISTS oauth_flows (
  state TEXT PRIMARY KEY,
  codeVerifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  returnTo TEXT NOT NULL DEFAULT '/',
  createdAt INTEGER NOT NULL,
  expiresAt INTEGER NOT NULL
);

-- 充值单。本地存一份而不是每次都问 PopX，因为「这笔钱有没有变成点数」
-- 是我们自己的账，必须能幂等：credited 从 0 改到 1 成功的那一次才发点。
CREATE TABLE IF NOT EXISTS orders (
  orderId TEXT PRIMARY KEY,
  outTradeNo TEXT NOT NULL UNIQUE,
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  amountYuan REAL NOT NULL,
  -- 下单时锁定的点数，之后改汇率不影响已下的单
  points REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  credited INTEGER NOT NULL DEFAULT 0,
  qrUrl TEXT NOT NULL DEFAULT '',
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  creditedAt INTEGER
);
CREATE INDEX IF NOT EXISTS idx_orders_sub ON orders(sub);

-- 老的 canvas_nodes 表（只存「已有数据摆在哪」，图的形状是推导出来的）已经作废，
-- 被下面这两张表取代。DROP 掉而不是留着：两处都能存位置的话，
-- 下次读到哪一份就成了运气问题。
DROP TABLE IF EXISTS canvas_nodes;

-- 一部片子里的多张画布：film 是工作空间，canvas 是其中的一张画布。
--
-- **nodes / edges 上的 filmId 保留不动**，只多一列 canvasId。
-- 不把 filmId 拆掉的理由：「这部片子的全部节点」是真需求（导出、分享快照、
-- Agent 通览整片），拆了之后每一处都得先查画布再 IN 一串 id；
-- 而 canvas 必属于且只属于一个 film，两列不会打架 —— 前提是写入只有一条路：
-- filmId 一律由 canvasId 反查出来，不许调用方自己传第二遍。
CREATE TABLE IF NOT EXISTS canvases (
  id TEXT PRIMARY KEY,
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  -- 手工排序用。新建的排在末尾，不靠 createdAt 排 —— 那样将来想拖动就没地方记
  sortOrder REAL NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_canvases_film ON canvases(filmId, sortOrder);

-- 节点图。图本身就是数据 —— 节点可以凭空建，边可以手连手删。
--
-- 节点绑定到 shot / asset / film 时只存引用（refKind + refId），
-- 不把分镜字段复制进 data，否则同一个镜头会有两份真相。
CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  x REAL NOT NULL DEFAULT 0,
  y REAL NOT NULL DEFAULT 0,
  -- NULL = 按类型默认尺寸；只有拉伸过的（text / script / group）会写这两列
  w REAL,
  h REAL,
  -- 所属分组。删组时置空而不是级联删除 —— 删个框不该把里面的活儿一起删了
  parentId TEXT REFERENCES nodes(id) ON DELETE SET NULL,
  z INTEGER NOT NULL DEFAULT 0,
  refKind TEXT,
  refId TEXT,
  -- params 走 schema 校验，data 不校验。
  params TEXT NOT NULL DEFAULT '{}',
  data TEXT NOT NULL DEFAULT '{}',
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nodes_film ON nodes(filmId);
CREATE INDEX IF NOT EXISTS idx_nodes_ref ON nodes(refKind, refId);

CREATE TABLE IF NOT EXISTS edges (
  id TEXT PRIMARY KEY,
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  sourceId TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  targetId TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  -- 端口名。一个节点可以有好几个口（video 的首帧 / 尾帧是两个不同的口，接哪个有讲究）。
  -- **口不带类型**：2026-08-06 拆掉了 accepts 白名单，
  -- 现在只校验「这个口存在吗」，拦笔误不拦用法（graph.ts 的 checkPorts 有完整推导）
  sourceHandle TEXT NOT NULL DEFAULT 'out',
  targetHandle TEXT NOT NULL DEFAULT 'in',
  createdAt INTEGER NOT NULL,
  -- 同一对端口之间只允许一条边，重复连接是幂等的
  UNIQUE (sourceId, sourceHandle, targetId, targetHandle)
);
CREATE INDEX IF NOT EXISTS idx_edges_film ON edges(filmId);
CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(targetId);

-- 导演台参考视频。它是画布素材节点和导演台之间的独立关联，不能用普通 graph 边代替：
-- 普通边表示生成数据流，而参考片只供导演台分析审阅，误连不能把源片偷偷送进生成节点。
-- sourcePath 是服务端受权后的相对 data 路径，仅供任务恢复使用，不回传给客户端。
CREATE TABLE IF NOT EXISTS director_reference_videos (
  id TEXT PRIMARY KEY,
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  canvasId TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  nodeId TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  sourceNodeId TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  sourceKind TEXT NOT NULL DEFAULT 'upload',
  ownerSub TEXT NOT NULL,
  sourcePath TEXT NOT NULL,
  sourceSnapshotPath TEXT,
  sourceHash TEXT NOT NULL DEFAULT '',
  sourceName TEXT NOT NULL DEFAULT '',
  media TEXT NOT NULL DEFAULT '{}',
  sourceRevision INTEGER,
  status TEXT NOT NULL DEFAULT 'ready',
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  UNIQUE(ownerSub, filmId, canvasId, nodeId, sourceNodeId)
);
CREATE INDEX IF NOT EXISTS idx_director_reference_videos_scope
  ON director_reference_videos(ownerSub, filmId, canvasId, updatedAt);

-- 导演参考分析任务。分析结果和源片记录分开，允许同一源片按不同时间范围/导演台修订重跑。
-- requestId + requestHash 让断线重试只得到原任务，不会重复跑 ffmpeg；running 在重启后由服务续收。
CREATE TABLE IF NOT EXISTS director_reference_analyses (
  id TEXT PRIMARY KEY,
  referenceVideoId TEXT NOT NULL REFERENCES director_reference_videos(id) ON DELETE CASCADE,
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  canvasId TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  nodeId TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  ownerSub TEXT NOT NULL,
  requestId TEXT NOT NULL,
  requestHash TEXT NOT NULL,
  baseRevision INTEGER,
  sourceIn REAL,
  sourceOut REAL,
  status TEXT NOT NULL DEFAULT 'queued',
  result TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  UNIQUE(ownerSub, requestId)
);
CREATE INDEX IF NOT EXISTS idx_director_reference_analyses_scope
  ON director_reference_analyses(ownerSub, filmId, canvasId, updatedAt);
CREATE INDEX IF NOT EXISTS idx_director_reference_analyses_video
  ON director_reference_analyses(referenceVideoId, updatedAt);

-- 用户确认导入导演台的来源片段。这里只存引用元数据，不写入动画场景。
CREATE TABLE IF NOT EXISTS director_reference_selections (
  id TEXT PRIMARY KEY,
  referenceVideoId TEXT NOT NULL REFERENCES director_reference_videos(id) ON DELETE CASCADE,
  analysisId TEXT NOT NULL REFERENCES director_reference_analyses(id) ON DELETE CASCADE,
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  canvasId TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  nodeId TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  ownerSub TEXT NOT NULL,
  requestId TEXT NOT NULL,
  requestHash TEXT NOT NULL,
  segmentIds TEXT NOT NULL,
  baseRevision INTEGER,
  sourceHash TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  UNIQUE(ownerSub, requestId)
);
CREATE INDEX IF NOT EXISTS idx_director_reference_selections_scope
  ON director_reference_selections(ownerSub, filmId, canvasId, updatedAt);
CREATE INDEX IF NOT EXISTS idx_director_reference_selections_video
  ON director_reference_selections(referenceVideoId, updatedAt);

-- 阶段 7 参考事件提取任务。任务只能从阶段 6 已确认的 selection 创建，
-- 结果保存为可复核事件和差异草稿；sourcePath 仅供重启恢复，绝不回传。
CREATE TABLE IF NOT EXISTS director_reference_extractions (
  id TEXT PRIMARY KEY,
  referenceVideoId TEXT NOT NULL REFERENCES director_reference_videos(id) ON DELETE CASCADE,
  selectionId TEXT NOT NULL REFERENCES director_reference_selections(id) ON DELETE CASCADE,
  analysisId TEXT NOT NULL REFERENCES director_reference_analyses(id) ON DELETE CASCADE,
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  canvasId TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  nodeId TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  ownerSub TEXT NOT NULL,
  requestId TEXT NOT NULL,
  requestHash TEXT NOT NULL,
  segmentIds TEXT NOT NULL,
  baseRevision INTEGER,
  sourceHash TEXT NOT NULL,
  sourcePath TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  result TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  UNIQUE(ownerSub, requestId)
);
CREATE INDEX IF NOT EXISTS idx_director_reference_extractions_scope
  ON director_reference_extractions(ownerSub, filmId, canvasId, updatedAt);
CREATE INDEX IF NOT EXISTS idx_director_reference_extractions_selection
  ON director_reference_extractions(selectionId, updatedAt);
CREATE INDEX IF NOT EXISTS idx_director_reference_extractions_video
  ON director_reference_extractions(referenceVideoId, updatedAt);

-- 阶段 8 视频动作捕捉任务。动作捕捉只保存到当前工程/导演台，不能跨工程复用。
-- frames 是由浏览器姿态识别器分块上传的稀疏中间结果；sourcePath 永不放在该表，
-- 任务只引用阶段 6 的不可变 selection/sourceHash。重启后 queued/running/streaming
-- 任务回到 queued，由浏览器重新发送尚未确认的分块。
CREATE TABLE IF NOT EXISTS director_motion_capture_tasks (
  id TEXT PRIMARY KEY,
  referenceVideoId TEXT NOT NULL REFERENCES director_reference_videos(id) ON DELETE CASCADE,
  selectionId TEXT NOT NULL REFERENCES director_reference_selections(id) ON DELETE CASCADE,
  analysisId TEXT NOT NULL REFERENCES director_reference_analyses(id) ON DELETE CASCADE,
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  canvasId TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  nodeId TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  ownerSub TEXT NOT NULL,
  requestId TEXT NOT NULL,
  requestHash TEXT NOT NULL,
  segmentIds TEXT NOT NULL DEFAULT '[]',
  baseRevision INTEGER,
  sourceHash TEXT NOT NULL DEFAULT '',
  numActors INTEGER NOT NULL DEFAULT 1,
  sampleRate INTEGER NOT NULL DEFAULT 15,
  options TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued',
  cursor INTEGER NOT NULL DEFAULT 0,
  frames TEXT NOT NULL DEFAULT '[]',
  result TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  UNIQUE(ownerSub, requestId)
);
CREATE INDEX IF NOT EXISTS idx_director_motion_capture_scope
  ON director_motion_capture_tasks(ownerSub, filmId, canvasId, nodeId, updatedAt);
CREATE INDEX IF NOT EXISTS idx_director_motion_capture_reference
  ON director_motion_capture_tasks(referenceVideoId, updatedAt);

-- 每个分块/完成操作的幂等凭据。cursor 和 payloadHash 一起锁定重试内容；
-- requestId 全局按账号唯一，避免同一个请求号被另一项捕捉任务占用。
CREATE TABLE IF NOT EXISTS director_motion_capture_requests (
  taskId TEXT NOT NULL REFERENCES director_motion_capture_tasks(id) ON DELETE CASCADE,
  ownerSub TEXT NOT NULL,
  requestId TEXT NOT NULL,
  kind TEXT NOT NULL,
  cursor INTEGER NOT NULL,
  frameCount INTEGER NOT NULL DEFAULT 0,
  payloadHash TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  PRIMARY KEY(ownerSub, requestId)
);
CREATE INDEX IF NOT EXISTS idx_director_motion_capture_requests_task
  ON director_motion_capture_requests(taskId, createdAt);

-- 首页那面墙。一行 = 作者按下「分享到首页」时存下的一份**快照**（domain/types.ts 的 Share）。
--
-- 为什么不是「给 films 加一列 shared」：那样墙上挂的就是活项目，
-- 作者接着改，别人看到的东西就跟着变；分享出去的应该是按下那一刻的样子。
-- 单独一张表还顺手解决了「作者删了源项目」——filmId 置空，这块照样在墙上。
--
-- snapshot 存 JSON 文本：它是一份**不再解释**的死数据，
-- 拆成表就等于承诺「以后改了 nodes 表结构要一起迁移」，而快照恰恰不该跟着迁。
CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  filmId TEXT REFERENCES films(id) ON DELETE SET NULL,
  ownerSub TEXT,
  title TEXT NOT NULL,
  logline TEXT NOT NULL DEFAULT '',
  cover TEXT,
  snapshot TEXT NOT NULL,
  nodeCount INTEGER NOT NULL DEFAULT 0,
  shotCount INTEGER NOT NULL DEFAULT 0,
  copies INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shares_owner ON shares(ownerSub);
CREATE INDEX IF NOT EXISTS idx_shares_film ON shares(filmId);

-- 墙上那颗 ♡。一人一块最多一行，主键就是那条「一人只能点一次」。
--
-- 为什么不是 shares 上一个计数器列：计数器答不了「**我**点过没有」，
-- 而那颗心是亮是暗每次刷新都要答。一行一个人之后两个问题用同一张表回答，
-- 数是 COUNT 出来的，不会跟明细对不上。同 skill_favorites 的形状。
--
-- ON DELETE CASCADE：这块从墙上撤了，赞跟着没。这跟「撤下不删盘上的图」不冲突 ——
-- 图是**别人复制走的项目正指着**的东西，赞只指着这一块，块没了它没有意义。
CREATE TABLE IF NOT EXISTS share_likes (
  shareId TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  sub TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  PRIMARY KEY (shareId, sub)
);
CREATE INDEX IF NOT EXISTS idx_share_likes_sub ON share_likes(sub, createdAt);

-- 花钱请求的「这一下只能算一次」。
--
-- 为的是重启无感：容器一重启就是 30 秒打不开，用户点的那一下会失败。
-- 前端要能自己悄悄重发，可**重发花钱的请求是有代价的** —— 网络错误分不清
-- 「没送到」还是「送到了但回包丢了」，盲目重试就是重复下单重复扣费。
-- 客户端给每一次「用户点了一下」配一个 key，重发时带同一个，服务端认 key 不认次数。
--
-- **必须落库，不能放内存**：这道闸的全部意义就是「重启前后算同一次」，
-- 而内存活不过重启 —— 请求恰好在重启前一刻落地的话，内存版会当成新的再跑一遍。
CREATE TABLE IF NOT EXISTS idem (
  key TEXT NOT NULL,
  sub TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  -- 主键带上 sub：key 是客户端自己随机生成的，撞不上是常态，但**万一**撞上
  -- （或者有人故意拿别人的 key 来占位），受害的是另一个人点的那一下被吞掉。
  -- 加一列的成本是零，那就别留这个口子。
  PRIMARY KEY (key, sub)
);
CREATE INDEX IF NOT EXISTS idx_idem_created ON idem(createdAt);

-- 画布写请求的回放凭据。浏览器遇到断连 / 502 / 503 / 504 会用同一个
-- idempotency-key 重发原请求；节点 id 又是请求体里预先生成的。只记 key 的话，
-- 第二发仍会拿同一个 id INSERT，最终把第一次已经成功的操作报成 nodes.id 撞主键。
--
-- undo 是第一次成功时算出的逆操作。graph 不存：大画布一份能有几百 KB，
-- 每次拖卡都存整图会把库迅速撑大；重发时现读最新 graph 反而更诚实。
CREATE TABLE IF NOT EXISTS graph_replays (
  key TEXT NOT NULL,
  sub TEXT NOT NULL,
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  requestHash TEXT NOT NULL,
  undo TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '[]',
  createdAt INTEGER NOT NULL,
  PRIMARY KEY (key, sub)
);
CREATE INDEX IF NOT EXISTS idx_graph_replays_created ON graph_replays(createdAt);

-- 画布里那个 Agent 的会话。一行 = 右栏那一条对话。
--
-- 为什么会话要落库而不是留在内存：它花过的钱和摆过的节点都是**真的**，
-- 用户第二天回来要看得见「上次那次它干了什么」。容器一重启就没了的东西
-- 不配记账（同 idem 那条）。
--
-- filmId 可以为空：Agent 能自己「创建画布」，会话先于画布存在。
CREATE TABLE IF NOT EXISTS agent_sessions (
  id TEXT PRIMARY KEY,
  ownerSub TEXT NOT NULL,
  filmId TEXT REFERENCES films(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  -- idle | running | stopped | error。running 是**抢占的依据**：
  -- 同一个人同时只跑一条
  status TEXT NOT NULL DEFAULT 'idle',
  -- high | balanced | low，即「Agent 自主程度」
  autonomy TEXT NOT NULL DEFAULT 'balanced',
  -- 允不允许它自己下单花钱（界面上叫「自动生成图片/视频」）。0 = 每次都问。
  -- **默认 1**，是用户 2026-08-14 拍的板。
  -- 兜底还在两处：每日花费上限，以及关掉之后每一单都发确认卡（卡上印预估点数）。
  autoSpend INTEGER NOT NULL DEFAULT 1,
  rounds INTEGER NOT NULL DEFAULT 0,
  -- 这条会话到现在为止烧掉的点数（文本轮的账；生成的账仍然记在 artifacts 上）
  points REAL NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_sessions_owner ON agent_sessions(ownerSub, updatedAt);
CREATE INDEX IF NOT EXISTS idx_agent_sessions_film ON agent_sessions(filmId, updatedAt);

-- 会话里的每一条。**items 存的是中转回包里那些 output 项的原文**，
-- 因为 Responses API 的下一轮要求把它们原封不动搬回去 ——
-- 少一个 reasoning 项模型就断片（gateway/llm.ts converse 的注释里有实测）。
-- 我们自己渲染只用得着 role/text，但重建对话必须靠 items。
CREATE TABLE IF NOT EXISTS agent_messages (
  id TEXT PRIMARY KEY,
  sessionId TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  -- 会话可切换工程；消息保留写入时的工程，重建上下文时按当前工程筛选。
  filmId TEXT,
  seq INTEGER NOT NULL,
  -- user | assistant | tool | summary（summary = 压缩上下文时生成的那一段）
  role TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL DEFAULT '[]',
  points REAL NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(sessionId, seq);

-- 任务台账（Agent 的 task_create / task_update）。
--
-- **content 是一段会被整体覆写的自由文本，不是字段。**
-- 每次更新把全文重写一遍，靠「（当前有效）」「（v2）」这种标注表达哪个产物算数，
-- 旧的不删、标成废弃留在文本里。不要把它拆成结构化列 —— 拆了就再也表达不了
-- 「这一版替换了谁、为什么」这种只有一句话能说清的东西。
--
-- **挂 filmId 不挂 sessionId。** 这张台账的全部意义是「新开一条会话还接得上」，
-- 挂在会话上等于跟着会话一起丢，那就白做了。
CREATE TABLE IF NOT EXISTS agent_tasks (
  id TEXT PRIMARY KEY,
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  ownerSub TEXT,
  subject TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  -- planned | in_progress | completed
  status TEXT NOT NULL DEFAULT 'planned',
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_tasks_film ON agent_tasks(filmId, updatedAt);

-- Agent 文件工作区：项目内的虚拟文件系统（vfs）。
--
-- 两个目录 anchors/（锚点清单）+ story_boards/（分镜表），
-- 一个故事一份 md、两份靠**同名**配对，Agent 用 read_file / write_file 读写。
--
-- **为什么挂 filmId。** 一个项目一套文件，film 就是那一层
-- （台账 agent_tasks 和游标 films.progressCursor 都挂在这儿）。
-- 挂上去之后「一个工程里两个故事」自然成立 —— 两个故事就是两组同名 md，
-- 各自带各自的锚点（含 S 系风格锚），互不覆盖。这是这张表存在的**主要理由**：
-- shots 是 film 级单例、镜号是全局序号，两个故事塞进去必然打架。
--
-- **整体覆写，不做差量。** write_file 每次重写全文，
-- 旧版本靠正文里的「（v2，替换 i-xxx）」「v1（已废弃）」这类标注留档，不靠版本表。
-- 所以这里没有 version 列。
--
-- path 存相对路径原文（anchors/snow_store.md），主键是 (filmId, path)：
-- 同一部片里路径唯一，写同一个 path 就是覆盖。
--
-- 注意：这一整段建表 SQL 在 TS 里是个模板字符串，**注释里不能出现反引号** ——
-- 2026-08-26 加这张表时就是这么劈开文件的，演练当场炸在这一行。同 CLAUDE.md 那条坑，
-- 只是那条坑当时只列了四个前端文件，没提这里。
CREATE TABLE IF NOT EXISTS agent_files (
  filmId TEXT NOT NULL REFERENCES films(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY (filmId, path)
);
CREATE INDEX IF NOT EXISTS idx_agent_files_film ON agent_files(filmId, updatedAt);

-- Skill —— 一条可复用的做法（domain/types.ts 的 Skill）。
--
-- graph / params 存 JSON 文本。graph 是 GraphOp[] 原文，理由和 shares.snapshot 一样：
-- 它是一份**给别人照着摆**的数据，拆成表就等于承诺以后 nodes 表改结构要跟着迁，
-- 而这份图纸恰恰不该跟着迁 —— 一条 2026 年存的 Skill 明年还得能落地。
--
-- slug 是全局唯一而不是按人唯一：斜杠菜单和输入框里那枚芯片认的就是它，
-- 两个人各有一条 /pixar 的话，芯片上写着同一个名字指向两条不同的图，那就是个坑。
-- 撞了在建的时候加后缀（skills.claimSlug）。
CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  ownerSub TEXT,
  -- workflow = 节点图；guidance = 会话级专业规则，不摆节点
  kind TEXT NOT NULL DEFAULT 'workflow',
  name TEXT NOT NULL,
  blurb TEXT NOT NULL DEFAULT '',
  -- 三字段契约：使用场景 / 要你给什么 / 产出什么。空字符串 = 没写，前端不渲染那一行。
  -- 新库直接建出来，老库走下面的 ALTER —— 两处都要有，别只改一处。
  scenario TEXT NOT NULL DEFAULT '',
  needs TEXT NOT NULL DEFAULT '',
  yields TEXT NOT NULL DEFAULT '',
  cover TEXT,
  category TEXT NOT NULL DEFAULT '通用技能',
  -- image | video | guidance，封面右上那枚角标。跟 yields 不是一回事：这个是枚举，那个是一句话
  output TEXT NOT NULL DEFAULT 'image',
  prompt TEXT NOT NULL DEFAULT '',
  graph TEXT NOT NULL DEFAULT '[]',
  params TEXT NOT NULL DEFAULT '{}',
  guidance TEXT,
  -- private | public
  visibility TEXT NOT NULL DEFAULT 'private',
  version INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  builtin INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_skills_owner ON skills(ownerSub, updatedAt);
CREATE INDEX IF NOT EXISTS idx_skills_public ON skills(visibility, category, uses);

-- 会话级官方指导。工作流 Skill 仍是单条消息附件；只有 kind=guidance 的 Skill 才进这里。
-- 独立成关联表而不是塞进 agent_sessions 的 JSON，是为了让会话或 Skill 删除时自动收干净，
-- 也让断线、服务重启和确认卡续跑都从同一个持久状态恢复，不再靠聊天历史里的提示文字猜。
CREATE TABLE IF NOT EXISTS agent_session_guidance (
  sessionId TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  skillId TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  enabledAt INTEGER NOT NULL,
  PRIMARY KEY (sessionId, skillId)
);
CREATE INDEX IF NOT EXISTS idx_agent_session_guidance_session
  ON agent_session_guidance(sessionId, enabledAt);

-- 改之前那一版。最新的永远在 skills 表里，这儿存的全是旧的（同 git 的 HEAD 与历史）。
CREATE TABLE IF NOT EXISTS skill_versions (
  id TEXT PRIMARY KEY,
  skillId TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'workflow',
  name TEXT NOT NULL,
  blurb TEXT NOT NULL DEFAULT '',
  scenario TEXT NOT NULL DEFAULT '',
  needs TEXT NOT NULL DEFAULT '',
  yields TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL DEFAULT '',
  graph TEXT NOT NULL DEFAULT '[]',
  params TEXT NOT NULL DEFAULT '{}',
  guidance TEXT,
  note TEXT NOT NULL DEFAULT '',
  createdAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_skill_versions ON skill_versions(skillId, version);

-- 谁用过。**一人一行**，所以大库卡片上那个 👥 数得出「多少人用过」而不是「点了多少下」——
-- 卡片上写的是人数，总次数记在 n 上。
CREATE TABLE IF NOT EXISTS skill_uses (
  skillId TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  sub TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  firstAt INTEGER NOT NULL,
  lastAt INTEGER NOT NULL,
  PRIMARY KEY (skillId, sub)
);

-- 收藏。Skill 面板和大库都有个「收藏」页签，就是这张表。
CREATE TABLE IF NOT EXISTS skill_favorites (
  skillId TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  sub TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  PRIMARY KEY (skillId, sub)
);
CREATE INDEX IF NOT EXISTS idx_skill_fav_sub ON skill_favorites(sub, createdAt);

-- 文字型 Skill 的草稿（独立于正式 Skill）。
-- Skill 助手每问一轮、每写一版都落这儿；用户点「保存」才写进 skills。
-- content 是一整份文字型 Skill（SkillTextContent 的 JSON），访谈还没写出东西时为 NULL。
-- skillId 不为空 = 改已有那一条的草稿；transcript 是助手和他的往返，下一轮接着问靠它。
-- 新表，所有列随表一起建，索引写在这里不会碰上「新列索引得在 ALTER 之后」那个坑。
CREATE TABLE IF NOT EXISTS skill_drafts (
  id TEXT PRIMARY KEY,
  ownerSub TEXT NOT NULL,
  sessionId TEXT,
  skillId TEXT REFERENCES skills(id) ON DELETE SET NULL,
  -- create | update | test
  mode TEXT NOT NULL DEFAULT 'create',
  content TEXT,
  transcript TEXT NOT NULL DEFAULT '[]',
  -- interview | draft | applied
  status TEXT NOT NULL DEFAULT 'interview',
  version INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_skill_drafts_session ON skill_drafts(sessionId, updatedAt);
CREATE INDEX IF NOT EXISTS idx_skill_drafts_owner ON skill_drafts(ownerSub, updatedAt);

-- 文本模型（中转）的花费流水。**一次请求一行。**
--
-- 为什么要单开一张表，而不是接着用 agent_sessions.points：
--
-- 1. **那是计数器，这是账。** 会话删掉、片子删掉，计数器跟着没；
--    而这笔钱是真花出去的，账不能跟着消失。所以这张表不挂任何外键，
--    ref 只是一根**弱引用**（会话 id / Skill id），指向的东西没了也不影响这一行。
-- 2. **口径不一样。** 会话上那个数是「折成点数是多少」，给所有者看个大概；
--    对账要的是 yuan（我们真付给中转的钱）和 token 明细 ——
--    中转的账单按 token 出，只有这几栏能跟它逐条对上。
-- 3. **不是每一发都挂在会话上。** Skill 优化那一路不带 sessionId 时，
--    原来那笔钱谁也不知道花在哪儿了（addSpend 那句被 if 挡住，直接丢）。
--
-- **这笔钱不扣用户的点**：Agent 付过一次费就免费用（server.ts 的 agentAllowed），
-- 成本由部署所有者承担。所以它不进 artifacts、不进「今日花费」、不受每日上限管，
-- 用户那一侧一个字都看不到（点数在接口层就不下发了）。这张表只给所有者的成员页看。
CREATE TABLE IF NOT EXISTS llm_spend (
  id TEXT PRIMARY KEY,
  sub TEXT NOT NULL,
  -- agent | skill_optimize | prompt_expand | prompt_translate | compose_prompts | look | session_title。将来多一条路就多一个值，别把它并进 agent
  kind TEXT NOT NULL,
  -- 会话 id / Skill id / 节点 id。弱引用，允许指向已经被删掉的东西
  ref TEXT,
  model TEXT NOT NULL,
  inputTokens INTEGER NOT NULL DEFAULT 0,
  outputTokens INTEGER NOT NULL DEFAULT 0,
  cachedTokens INTEGER NOT NULL DEFAULT 0,
  cacheWriteTokens INTEGER NOT NULL DEFAULT 0,
  -- 我们真花的钱（人民币）。对中转账单就看这一栏
  yuan REAL NOT NULL DEFAULT 0,
  -- 同一发折成点数是多少。留着是为了跟界面上曾经显示的数对得上，不是收费依据
  points REAL NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_llm_spend_sub ON llm_spend(sub, createdAt);
CREATE TABLE IF NOT EXISTS llm_attribution (
  spendId TEXT PRIMARY KEY,
  filmId TEXT,
  project TEXT NOT NULL DEFAULT '',
  sessionId TEXT,
  assistant TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_llm_attribution_film ON llm_attribution(filmId);


/*
 * 模型的**展示配置**：昵称、描述、顺序、藏不藏、哪一条是默认。
 *
 * 这是一层**覆盖层，不是模型表**。网关报什么就有什么，这张表只按 id 贴一层皮 ——
 * 上游 2026-09-01 一天之内把 doubao-seedance-2-0-* 改名成 ark-doubao-*、老 id 直接消失，
 * 要是把清单存成主数据，那一刻整个下拉就烂了。所以这里没有 label、没有价钱、没有能力，
 * 一栏都不许有：那些永远现问网关。
 *
 * nickname 只改**给人看的那个名字**，下单、扣费、日志、账单一律走 modelId。
 * 形状是 modelKey + modelName + description + 数组顺序，同一个模型在不同场景里
 * 顺序可以不一样。现在只用 video / image 两个场景，scene 这一列是为将来留的。
 *
 * hidden 是黑名单而不是白名单：上游一周加好几个模型，白名单会让新模型静静地永远不出现。
 * 所以没配过的自动出现，要藏得显式藏。
 *
 * defaultSlot：**列上留着三个槽，后台只给两个**：
 * image 和 draft。final 那格在库里合法（CLI 的 --final-model 走的是影片自己的字段，
 * 不经这儿），但后台不再写它 —— 用户 2026-09-01 第二次说「草稿/成片不知道什么意思」，
 * 第一次是 2026-08-14 指着画布浮层说的，那次的处置是把卡上那颗删掉（nodeTypes.ts 的 tier）。
 * 同一个词被否两回，后台就不该再摆出来。一个模型一颗「默认」，草稿和成片都用它
 * （见 defaultModels）—— 要给成片单配一个模型是 CLI 的事，不是这一屏的事。
 */
CREATE TABLE IF NOT EXISTS model_prefs (
  -- 'video' | 'image'
  scene TEXT NOT NULL,
  -- 网关的模型 id。**唯一的真身**，永远不改
  modelId TEXT NOT NULL,
  -- 越小越靠前。没配过的行不存在，读的时候排在配过的后面
  sort INTEGER NOT NULL DEFAULT 0,
  -- 空串 = 没起昵称，显示网关报的 label
  nickname TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  -- 1 = 谁都调不动它：不进任何清单，下单那一步直接拒
  hidden INTEGER NOT NULL DEFAULT 0,
  -- '' | 'image' | 'draft' | 'final'。同一个槽只该有一行，写的时候先清同槽
  defaultSlot TEXT NOT NULL DEFAULT '',
  -- 资质胶囊的文案（「官方」「渠道I」那颗）。**空 = 自动推断**，写了字就以它为准。
  -- 自动推断是「网关报的 channelLabel，且名字里没写过它」（canvas.ts 的 modelChan）——
  -- 那条规则挡不住一件事：所有者把 label 改成「MiniMax H3 官方 · 768P」之后，
  -- 「名字里写过了」成立，胶囊就自己消失了，而他没有任何地方能把它标回来。
  -- 这一列就是那个地方。'-' 是唯一的哨兵值：**明确不标**（自动推断出来的也不画）。
  badge TEXT NOT NULL DEFAULT '',
  -- 青色角标（如 NEW）。空 = 不画。文案自由，写 NEW / 限免 / Beta 都行
  tag TEXT NOT NULL DEFAULT '',
  -- 1 = **仅认证用户可用**。非认证账号在三个入口都调不动它（见 domain/models.ts
  -- 的 assertUsable），清单里照旧看得见、带一颗金宝石，选中会说「仅供认证用户」。
  -- 跟 hidden 是两件事：hidden 是「谁都调不动」，这一栏是「谁调得动」。
  certified INTEGER NOT NULL DEFAULT 0,
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY (scene, modelId)
);

/**
 * **画布右栏那两位助手（莎莎 / 媞米）各自的底座型号。**
 *
 * 原来这份清单只在 LLM_AGENTS 这个环境变量里，于是「给莎莎换个模型」
 * 是一件要改 .env 再重启容器的事 —— 而重启是**对所有人发布**，
 * 换一个模型的代价是把别人正在跑的会话一起掐掉。搬进库之后，
 * 后台改完写库，下一发消息就按新的底座走，一次重启都不用。
 *
 * 环境变量没作废，它变成**种子和兜底**：这张表是空的（全新部署、或者所有者
 * 从没进过后台）就照 config.llm.agents 走，行为跟以前一模一样。
 * 所以这次迁移**不预填**任何行 —— 预填等于把当天 .env 里的值冻进库里，
 * 以后改 .env 反而不生效了，那是「装了新版就行为变了」，正是迁移最该避免的。
 *
 * slot 是位次，**0 就是默认那位**（新会话不选助手时跑的就是它，
 * 提示词扩写那颗 ✎ 也跟着它走）。名字做成可改的一层是有意的：
 * 用户 2026-08-23 拍板「下面的模型显示成莎莎，不管以后我给莎莎换成什么」——
 * 名字对外稳定、型号对内可换，这张表就是那条规矩的存放处。
 */
CREATE TABLE IF NOT EXISTS agent_personas (
  -- 位次，0 = 默认那位
  slot INTEGER PRIMARY KEY,
  -- 稳定身份。增删中间一位时不能拿 slot 当身份，否则后面所有会话都会被搬错
  id TEXT NOT NULL DEFAULT '',
  -- 对外的名字（莎莎 / 媞米）。会话里存的是型号不是它，改名不影响任何在跑的会话
  name TEXT NOT NULL,
  -- 中转分组。它决定实际使用哪一把服务端令牌，不是单纯的展示/计价标签
  groupName TEXT NOT NULL DEFAULT '',
  -- 中转价目表里那一行的型号名
  model TEXT NOT NULL,
  -- 最近一次保存前探通的入口：responses | chat。空表示还没探过
  wire TEXT NOT NULL DEFAULT '',
  -- 资质胶囊文案。空 = 不画；与模型卡的 badge 同口径
  badge TEXT NOT NULL DEFAULT '',
  -- 青色角标文案。空 = 不画
  tag TEXT NOT NULL DEFAULT '',
  -- 1 = 仅认证用户可用
  certified INTEGER NOT NULL DEFAULT 0,
  updatedAt INTEGER NOT NULL
);
`)

/* Graph replay notes were added after the first idempotency deployment.  Keep
 * them with the undo token so a browser retry still surfaces the same model
 * adaptation warning instead of silently returning a cleaned-up graph. */
const graphReplayColumns = new Set(
  (db.prepare('PRAGMA table_info(graph_replays)').all() as { name: string }[]).map((c) => c.name),
)
if (!graphReplayColumns.has('notes')) db.exec("ALTER TABLE graph_replays ADD COLUMN notes TEXT NOT NULL DEFAULT '[]'")

/*
 * **这一发等了多久、重了几次、走的哪条线。**
 *
 * 2026-09-16 之前这张表只有 token 和钱，于是「Agent 怎么这么慢」永远查不动：
 * 同一发 45 秒，可能是模型本身慢、可能是在重试圈里退避等掉了 30 秒、
 * 也可能是主线路塌了换了一条 —— 事后从库里分不出来，只能翻日志拍脑袋。
 * 那天翻 某用户 那次 1761 秒也是这么翻的，翻完仍然不知道 1761 秒里几秒在等。
 *
 * **它只记录，不判断。** 慢到多少算慢、几发算该换线，等有了数再由用户定，
 * 不在这儿预设阈值 —— 凭空定的阈值会误杀，那正是上一次被指出来的问题。
 *
 * 默认值就是老行为的样子：latencyMs=0 表示「那时候没记」，
 * attempts 默认 1（历史记录绝大多数确实是一发过），routeGroup 空串表示不知道。
 * 判据是 PRAGMA table_info，幂等；不记 user_version（那个只留给数据迁移）。
 *
 * **一整轮 Agent 任务在模型上总共等了多久**，靠这三列 JOIN 归属表现算，不另存一份：
 *
 *     SELECT a.sessionId, COUNT(*) 发数, SUM(s.attempts) 实发,
 *            ROUND(SUM(s.latencyMs)/1000.0) 总等秒, ROUND(MAX(s.latencyMs)/1000.0) 最慢一发秒
 *     FROM llm_spend s JOIN llm_attribution a ON a.spendId = s.id
 *     WHERE a.sessionId IS NOT NULL AND s.latencyMs > 0
 *     GROUP BY a.sessionId ORDER BY 总等秒 DESC LIMIT 20
 *
 * `SUM(attempts) > COUNT(*)` 的那些行就是「有一段是白等的」。
 * 这也是「10 分钟的总死线该不该缩」唯一能拿来说话的数 —— 缩之前先看它，别拍。
 */
const llmSpendColumns = new Set(
  (db.prepare('PRAGMA table_info(llm_spend)').all() as { name: string }[]).map((c) => c.name),
)
// 进 sendWithRetry 到拿到回包的墙钟毫秒，**含重试和退避的等待**
if (!llmSpendColumns.has('latencyMs')) db.exec('ALTER TABLE llm_spend ADD COLUMN latencyMs INTEGER NOT NULL DEFAULT 0')
// 一共发了几发。> 1 就说明这一发的耗时里有一段是白等的
if (!llmSpendColumns.has('attempts')) db.exec('ALTER TABLE llm_spend ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1')
// 最后跑成的那一发走的中转分组。和 pricing 的 groupRatio 是同一个口径，能拿来对账
if (!llmSpendColumns.has('routeGroup')) db.exec("ALTER TABLE llm_spend ADD COLUMN routeGroup TEXT NOT NULL DEFAULT ''")
// Keep the old non-null amount column and all historical rows intact. A separate
// flag distinguishes missing provider prices from an explicitly quoted zero.
if (!llmSpendColumns.has('costKnown')) db.exec('ALTER TABLE llm_spend ADD COLUMN costKnown INTEGER NOT NULL DEFAULT 1')

/*
 * 官方风格库早期试作版已经在部分工作区建过同名表，但字段叫
 * blurb / cover / published / sortOrder。CREATE TABLE IF NOT EXISTS 不会补字段，
 * 更不能在补字段之前创建依赖 enabled / sort 的索引，否则旧库会在启动阶段直接
 * `no such column: enabled`。先逐列扩表，并且只在本次真正新增列时搬一次旧值；
 * 之后后台改 enabled 不会又被遗留的 published 覆盖。
 */
const officialStyleColumns = new Set(
  (db.prepare('PRAGMA table_info(official_styles)').all() as { name: string }[]).map((c) => c.name),
)
const addOfficialStyleColumn = (name: string, sql: string) => {
  const added = !officialStyleColumns.has(name)
  if (added) {
    db.exec(`ALTER TABLE official_styles ADD COLUMN ${name} ${sql}`)
    officialStyleColumns.add(name)
  }
  return added
}
const addedDescription = addOfficialStyleColumn('description', `TEXT NOT NULL DEFAULT ''`)
const addedCoverPath = addOfficialStyleColumn('coverPath', `TEXT NOT NULL DEFAULT ''`)
const addedTags = addOfficialStyleColumn('tags', `TEXT NOT NULL DEFAULT '[]'`)
const addedEnabled = addOfficialStyleColumn('enabled', 'INTEGER NOT NULL DEFAULT 1')
const addedSort = addOfficialStyleColumn('sort', 'INTEGER NOT NULL DEFAULT 0')
addOfficialStyleColumn('content', `TEXT NOT NULL DEFAULT '{}'`)
if (addedDescription && officialStyleColumns.has('blurb')) {
  db.exec(`UPDATE official_styles SET description = blurb WHERE description = ''`)
}
if (addedCoverPath && officialStyleColumns.has('cover')) {
  db.exec(`UPDATE official_styles SET coverPath = COALESCE(cover, '') WHERE coverPath = ''`)
}
if (addedEnabled && officialStyleColumns.has('published')) {
  db.exec('UPDATE official_styles SET enabled = CASE WHEN published = 1 THEN 1 ELSE 0 END')
}
if (addedSort && officialStyleColumns.has('sortOrder')) {
  db.exec('UPDATE official_styles SET sort = CAST(sortOrder AS INTEGER)')
}
// tags 没有等价的旧字段；老预设从空标签开始最诚实。变量保留用于说明本次迁移确实覆盖它。
void addedTags
db.exec('CREATE INDEX IF NOT EXISTS idx_official_styles_order ON official_styles(enabled, sort, createdAt)')

/* 助手从固定两位扩成可增删列表：老库补稳定 id、分组和最近探通的入口。 */
const personaColumns = new Set(
  (db.prepare('PRAGMA table_info(agent_personas)').all() as { name: string }[]).map((c) => c.name),
)
if (!personaColumns.has('id')) db.exec(`ALTER TABLE agent_personas ADD COLUMN id TEXT NOT NULL DEFAULT ''`)
if (!personaColumns.has('groupName')) db.exec(`ALTER TABLE agent_personas ADD COLUMN groupName TEXT NOT NULL DEFAULT ''`)
if (!personaColumns.has('wire')) db.exec(`ALTER TABLE agent_personas ADD COLUMN wire TEXT NOT NULL DEFAULT ''`)
if (!personaColumns.has('badge')) db.exec(`ALTER TABLE agent_personas ADD COLUMN badge TEXT NOT NULL DEFAULT ''`)
if (!personaColumns.has('tag')) db.exec(`ALTER TABLE agent_personas ADD COLUMN tag TEXT NOT NULL DEFAULT ''`)
if (!personaColumns.has('certified')) db.exec(`ALTER TABLE agent_personas ADD COLUMN certified INTEGER NOT NULL DEFAULT 0`)
// 2026-09-23：每位助手一颗自己颜色的球（前端 mascot.ts）。空 = 用默认那档。新列走 ALTER，不进建表段（CLAUDE.md「加字段先演练」）
if (!personaColumns.has('color')) db.exec(`ALTER TABLE agent_personas ADD COLUMN color TEXT NOT NULL DEFAULT ''`)
// 同日第二轮：造型 + 各时机挑哪个形态 / 表情（JSON，形状见 canvas.ts 的 MASCOT_DEFAULT_MOODS）。空 = 全用默认
if (!personaColumns.has('mascot')) db.exec(`ALTER TABLE agent_personas ADD COLUMN mascot TEXT NOT NULL DEFAULT ''`)
db.prepare(`UPDATE agent_personas SET id = 'agent-' || slot WHERE id = ''`).run()
db.prepare(`UPDATE agent_personas SET groupName = ? WHERE groupName = ''`).run(config.llm.agentGroup)
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_personas_id ON agent_personas(id)')

/**
 * 增量迁移。分镜表是会长字段的东西 —— 每加一列就在这里补一行，
 * 老库直接 ALTER，不用导出重建，用户手上已经在跑的片子不受影响。
 * ADD COLUMN 必须带默认值，否则已有行会是 NULL 而类型上说好了是 string。
 */
const shotColumns = new Set(
  (db.prepare('PRAGMA table_info(shots)').all() as { name: string }[]).map((c) => c.name),
)
for (const [col, type] of [
  ['cameraAngle', `TEXT NOT NULL DEFAULT ''`],
  ['cameraMovement', `TEXT NOT NULL DEFAULT ''`],
  ['propIds', `TEXT NOT NULL DEFAULT '[]'`],
  ['referenceImage', 'TEXT'],
  // 下面这批全部有默认值，所以老库里已有的行拿到的是「空引用 / 从没同步过」——
  // 正是它们的真实状态，不用回填。
  ['imageToVideoMotionPrompt', `TEXT NOT NULL DEFAULT ''`],
  ['plotDescriptionEntityRefs', `TEXT NOT NULL DEFAULT '[]'`],
  ['finalImagePromptEntityRefs', `TEXT NOT NULL DEFAULT '[]'`],
  ['finalVideoPromptEntityRefs', `TEXT NOT NULL DEFAULT '[]'`],
  ['dialogueLines', `TEXT NOT NULL DEFAULT '[]'`],
  ['voiceover', `TEXT NOT NULL DEFAULT ''`],
  ['propTags', `TEXT NOT NULL DEFAULT ''`],
  ['textHash', `TEXT NOT NULL DEFAULT ''`],
  ['payloadHash', `TEXT NOT NULL DEFAULT ''`],
  ['imagePromptState', `TEXT NOT NULL DEFAULT 'none'`],
  ['videoPromptState', `TEXT NOT NULL DEFAULT 'none'`],
  // 2026-08-30：付费档「智能合成」进来了，这一格记「这一行的提示词是拼的还是模型写的」。
  // 默认 assemble —— 老库里已经在跑的每一行本来就是拼出来的，那就是它们的真实状态，不用回填
  ['promptMode', `TEXT NOT NULL DEFAULT 'assemble'`],
  // 2026-08-30 同一轮：付费档那份成品提示词会过期，这一格记「上次合成时输入长什么样」。
  // 空 = 这一列加进来之前合成的老行，按「不知道」处理（dirty.ts 的 composeStale 上写了为什么不能当过期）
  ['composeHash', `TEXT NOT NULL DEFAULT ''`],
  // 2026-08-30 第二轮：merge 档要认出「这段成品被人手改过」，靠的是产出那一侧的哈希。
  // 空 = 没跑过合成、或者是这一列加进来之前合成的老行 —— 后者按「认不出手编」处理，
  // 也就是 merge 会把它当普通行重算。宁可多算一次，也不能把「不知道」当成「手编过」而永远跳过它
  ['composeOutHash', `TEXT NOT NULL DEFAULT ''`],
] as const) {
  if (!shotColumns.has(col)) db.exec(`ALTER TABLE shots ADD COLUMN ${col} ${type}`)
}

/**
 * agent_sessions.ctxTokens —— 上一轮的输入 token 数（那颗上下文余量环靠它）。
 * **写在 ALTER 段里，不塞进建表那段 db.exec**：老库已经建过表了，塞进去不会执行。
 * 不建索引 —— 它永远只按主键取（agentSessions.get），加索引是白占空间。
 */
const agentSessionColumns = new Set(
  (db.prepare('PRAGMA table_info(agent_sessions)').all() as { name: string }[]).map((c) => c.name),
)
if (!agentSessionColumns.has('ctxTokens')) {
  db.exec('ALTER TABLE agent_sessions ADD COLUMN ctxTokens INTEGER NOT NULL DEFAULT 0')
}
if (!agentSessionColumns.has('ctxWindow')) {
  db.exec('ALTER TABLE agent_sessions ADD COLUMN ctxWindow INTEGER NOT NULL DEFAULT 0')
}
/**
 * agent_sessions.model —— 这条会话让**哪位助手**跑（`config.llm.agents` 里的 model）。
 *
 * 空字符串 = 用默认那位（清单第一个），**不是**「没选」。老会话全都是空，
 * 于是它们跟着默认走 —— 换默认底座那天，老会话也一起换，这是想要的：
 * 用户认的是「莎莎」这个名字，不是型号。
 *
 * 存**型号**不存名字：名字是展示层的东西，用户可以改（改一次全部老会话就成孤儿），
 * 而型号是真正要发给中转的那个串。名字→型号的映射走 `agentList()`，
 * 型号不在清单里了（下架、改名）就退回默认，见 `agentModelOf()`。
 *
 * **这条退回在后台能改底座之后成了个坑**：所有者把媞米从 A 换成 B，
 * 库里那些写着 A 的会话谁都对不上，于是全部退回默认 —— 用户眼里是
 * 「我那几条媞米的会话一夜之间变成莎莎了」。
 * 处置**不是**给会话加一列存名字（那要迁移、要回填、还得再挑一个真相源），
 * 而是 `agentPersonas.save()` 在同一个事务里把这一列从旧型号改写成新型号 ——
 * 助手搬家，她的会话跟着搬。所以这一列的语义没变，仍然是「发给中转的那个串」。
 */
if (!agentSessionColumns.has('model')) {
  db.exec(`ALTER TABLE agent_sessions ADD COLUMN model TEXT NOT NULL DEFAULT ''`)
}
/**
 * 同一个型号可以分别挂在高可用/自动路由下成为两位助手，只有 model 已经分不清。
 * 空仍表示跟默认助手走，兼容从没选过助手的老会话。
 */
if (!agentSessionColumns.has('groupName')) {
  db.exec(`ALTER TABLE agent_sessions ADD COLUMN groupName TEXT NOT NULL DEFAULT ''`)
}
for (const a of config.llm.agents) {
  db.prepare(`UPDATE agent_sessions SET groupName = ? WHERE model = ? AND groupName = ''`)
    .run(config.llm.agentGroup, a.model)
}
db.exec(`
  UPDATE agent_sessions
  SET groupName = COALESCE((
    SELECT p.groupName FROM agent_personas p WHERE p.model = agent_sessions.model LIMIT 1
  ), groupName)
  WHERE model <> '' AND groupName = ''
`)
/**
 * agent_sessions.canvasId —— 这条会话现在站在**哪一张画布**上。
 *
 * 跟 filmId 一样是「绑定」不是「归属」：一部片有好几张画布之后，
 * 「加一张图卡」这句话必须落在人正看着的那一张上，否则她写对了内容、写错了地方。
 *
 * NULL = 还没绑过 → 退回这部片的第一张（`canvases.defaultId`）。老会话全是 NULL，
 * 于是它们接着在主画布上干活，跟多画布之前一模一样 —— 这是想要的。
 *
 * ADD COLUMN 带 REFERENCES 时 SQLite 要求默认值是 NULL，正好。
 * 不建索引：它只跟着主键一起取（agentSessions.get），加索引白占空间。
 */
if (!agentSessionColumns.has('canvasId')) {
  db.exec('ALTER TABLE agent_sessions ADD COLUMN canvasId TEXT REFERENCES canvases(id) ON DELETE SET NULL')
}
/**
 * agent_messages.folded —— **这一条已经被摘要吃掉了，重建对话时跳过它。**
 *
 * 压缩上下文就是这么落地的：
 * 把早期几轮交给模型压成一段 role='summary' 的摘要，然后把被压掉的那些标 folded=1。
 * **原文不删** —— 界面上那些话还要照原样显示，人得看得见自己说过什么；
 * 折叠只影响「下一轮送给模型的 input」。
 */
const agentMsgColumns = new Set(
  (db.prepare('PRAGMA table_info(agent_messages)').all() as { name: string }[]).map((c) => c.name),
)
if (!agentMsgColumns.has('folded')) {
  db.exec('ALTER TABLE agent_messages ADD COLUMN folded INTEGER NOT NULL DEFAULT 0')
}
/**
 * 消息的工程归属。会话可以通过 open_film 切换工程，但旧消息必须留在原工程，
 * 否则下一轮会把另一部片子的节点、文件和工具结果一起送给模型。NULL 表示
 * 迁移前没有绑定工程的历史消息；新写入的消息会按当前会话工程写入。
 */
if (!agentMsgColumns.has('filmId')) {
  db.exec('ALTER TABLE agent_messages ADD COLUMN filmId TEXT')
  // 老库无法恢复曾经发生过的切换，只能把仍与会话当前工程一致的历史归档到该工程；
  // 没绑定工程的会话保留 NULL，后续按未归档消息处理。
  db.exec(`
    UPDATE agent_messages
    SET filmId = (SELECT filmId FROM agent_sessions WHERE agent_sessions.id = agent_messages.sessionId)
    WHERE filmId IS NULL
  `)
}
// Must run after the ALTER above: on an upgraded database the table exists
// without filmId, so creating this index in the initial schema batch would
// abort startup before migrations get a chance to add the column.
db.exec('CREATE INDEX IF NOT EXISTS idx_agent_messages_scope ON agent_messages(sessionId, filmId, seq)')

const artifactColumns = new Set(
  (db.prepare('PRAGMA table_info(artifacts)').all() as { name: string }[]).map((c) => c.name),
)
/** 谁花的这笔钱。NULL = 本机 CLI（只有所有者有 shell），充值结算要靠它 */
if (!artifactColumns.has('userId')) db.exec('ALTER TABLE artifacts ADD COLUMN userId TEXT')
/**
 * 画布上哪个节点跑出来的。
 * ADD COLUMN 带 REFERENCES 时 SQLite 要求默认值是 NULL —— 正好是我们要的：
 * 老库里的产物都是 CLI 或旧接口跑的，本来就不属于任何节点。
 */
if (!artifactColumns.has('nodeId')) {
  db.exec('ALTER TABLE artifacts ADD COLUMN nodeId TEXT REFERENCES nodes(id) ON DELETE SET NULL')
}
db.exec('CREATE INDEX IF NOT EXISTS idx_artifacts_node ON artifacts(nodeId, kind, tier)')
/**
 * 这笔点数扣过了没有。
 *
 * 必须有这一列：`resumeUnfinished()` 重启后凭 jobId 重收同一个任务，会再走一次落盘，
 * 没有幂等标记就是同一笔钱扣两遍。和 orders.credited 是同一个套路。
 */
if (!artifactColumns.has('settled')) {
  db.exec('ALTER TABLE artifacts ADD COLUMN settled INTEGER NOT NULL DEFAULT 0')
}
/**
 * 这笔点数退过了没有。
 *
 * **生成失败不该由用户买单。** 网关对失败的任务照样报 `chargedPoints`，
 * 我们原来照单扣给用户 —— 而上游对失败的调用是半小时内退给部署方的，
 * 等于钱退到了所有者那儿，用户那边却一直少着。有位用户五镜 Seedance 全失败、
 * 白扣 160 点，就是这么来的。
 *
 * 为什么是「先扣再退」而不是「失败干脆不扣」：`points` 那一列记的是
 * **网关真收了多少**，它得留着，不然对不上上游账单；退款是独立的一笔，
 * 两列各说各的事。好处是历史行不用特殊处理 —— 对着老数据跑同一段退款代码就补齐了。
 */
if (!artifactColumns.has('refunded')) {
  db.exec('ALTER TABLE artifacts ADD COLUMN refunded INTEGER NOT NULL DEFAULT 0')
}
/**
 * **上游真收了多少**，对账基准。`points` 记的是我们向用户收的。
 *
 * 这一列出现之前，两件事是同一个数：`points` 写的是 `chargedPoints(job)`，
 * 而 `settle()` 扣的就是它 —— 于是「上游收的」和「用户被扣的」没法不一样。
 * 后台能给每颗画布工具配倍率 / 一口价之后它们必须分得开，否则跟上游对账的基准就没了。
 *
 * **方向是反着走的**：语义改在 `points` 那一列上（改成「向用户收的」），
 * 新列拿去装上游那个数。因为 `points` 的二十来个读者（账单、CSV、财务页、
 * 数据分析、日限 `spentSince`、工程累计、CLI、后台工程页）要的**本来就是**
 * 「用户被扣了多少」—— 反过来加一列 `userPoints` 的话，那二十处得逐个改，
 * 漏一处就是账面上少收或多收，而且从代码上看不出来。
 *
 * **NULL = 跟 points 一样**，所以历史行天然成立，一行都不用回填 ——
 * 老数据本来就是「上游收多少扣多少」。
 *
 * 形状照 Agent 那两本账（domain/agent-billing.ts:76-85）：
 * `agent_charges.points` 是收的（含加价），`llm_spend` 是成本，故意不同口径。
 */
if (!artifactColumns.has('upstreamPoints')) {
  db.exec('ALTER TABLE artifacts ADD COLUMN upstreamPoints REAL')
}

/**
 * 归属。在这之前 films / assets 没有主人，任何登录用户都能看、改、删所有人的东西 ——
 * 浏览器里这是慢性病，发出 API 令牌之后就成了「别人的 AI 能删你的片子」。
 *
 * 不写回填脚本：owner 可能还没登录过，那时根本没有 sub 可填。
 * 约定 **NULL 一律视为属于 owner**，判定集中在 server.ts 的 `mine()` 一处。
 * 不加 REFERENCES：用户行没有删除路径，加了反而多一条能把片子带走的级联。
 */
for (const table of ['films', 'assets'] as const) {
  const cols = new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name),
  )
  if (!cols.has('ownerSub')) db.exec(`ALTER TABLE ${table} ADD COLUMN ownerSub TEXT`)
  // 索引写在 ALTER 之后，不能进上面那段建表 exec —— 老库还没有这一列，
  // 顺序反了就是启动即 no such column（加 artifacts.nodeId 那次栽过）
  db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_owner ON ${table}(ownerSub)`)
}

/**
 * 资产默认属于项目，跨项目只能先明确发布到共享库，再导入成目标项目自己的副本。
 *
 * 历史资产原来只有 ownerSub，不能把它们粗暴全归到账号级共享库，否则新项目仍会
 * 看见整墙旧人物。filmId 由 v6 按最早一次真实引用回填；没有任何引用的老资产继续
 * 留空，只在全局资产管理面可见，不会自动进入任一项目。sourceAssetId 只记显式导入
 * 的出处，不加外键：源资产以后删掉，已导入的项目副本也必须继续存在。
 */
const assetColumns = new Set(
  (db.prepare('PRAGMA table_info(assets)').all() as { name: string }[]).map((c) => c.name),
)
if (!assetColumns.has('filmId')) db.exec('ALTER TABLE assets ADD COLUMN filmId TEXT')
if (!assetColumns.has('shared')) db.exec('ALTER TABLE assets ADD COLUMN shared INTEGER NOT NULL DEFAULT 0')
if (!assetColumns.has('sourceAssetId')) db.exec('ALTER TABLE assets ADD COLUMN sourceAssetId TEXT')
db.exec('CREATE INDEX IF NOT EXISTS idx_assets_film ON assets(filmId, kind, name)')
db.exec('CREATE INDEX IF NOT EXISTS idx_assets_shared ON assets(ownerSub, shared, kind, name)')

/**
 * 项目归到哪个文件夹、封面用哪张（项目管理页）。
 *
 * `folderId` 用 **ON DELETE SET NULL**，不是 CASCADE —— 删文件夹确实会连带删片，
 * 但**放在 `folders.remove` 里显式做**：
 * 走 SQL 级联的话，删文件夹会绕过 `isFilmRunning` 那道闸，
 * 把正在跑的片子连库带行删掉，而网关那边的任务还在扣钱、回来找不到主。
 * 破坏性的动作要在代码里看得见。
 *
 * `ALTER ... REFERENCES` 要求默认值是 NULL，正好是我们要的：老库里的片子都还没归档。
 */
const filmColumns = new Set(
  (db.prepare('PRAGMA table_info(films)').all() as { name: string }[]).map((c) => c.name),
)
if (!filmColumns.has('folderId')) {
  db.exec('ALTER TABLE films ADD COLUMN folderId TEXT REFERENCES folders(id) ON DELETE SET NULL')
}
if (!filmColumns.has('cover')) db.exec('ALTER TABLE films ADD COLUMN cover TEXT')
/**
 * 分镜进度游标，一行自由文本（`3/3（全部完成，Shot02已修订）`）。
 *
 * 分镜表是 shots 那一堆行、没有「表头」，最贴近的对应物就是 films 这一行 ——
 * 所以游标落在这儿，而不是新开一份文件。
 *
 * **为什么不算出来**：「做完了几镜」确实能从产物算，但「用户要求返工 Shot02」算不出来，
 * 而后者才是断了之后接得上的那一半。所以是自由文本，不是进度百分比。
 */
if (!filmColumns.has('progressCursor')) {
  db.exec(`ALTER TABLE films ADD COLUMN progressCursor TEXT NOT NULL DEFAULT ''`)
}
/**
 * 软删除。`deletedAt = 0` = 活着的（老库里每一行都是这一档，所以默认值就是它）。
 *
 * 用户 2026-09-02 定的口径：**他在自己账号里删掉的工程，只是他看不见了，
 * 库里那一行连同分镜、节点、边、产物记录永久保留，管理员还查得到。**
 * 所以删片这件事从 `DELETE FROM films` 改成在这一列上盖个戳。
 *
 * **为什么不能继续用真删。** 挂在 films 上的九条外键里有七条是 `ON DELETE CASCADE`
 *（shots / artifacts / canvases / nodes / edges / agent_tasks / agent_files）——
 * 真删一行就是把这部片的全部历史一起抹掉，「永久保留」在那条路上做不到。
 *
 * `deletedBy` 记的是**按下删除的那个人**，不是片主：所有者也删得动别人的片
 *（`mine()` 让他管得了每一部），出了事要分得开「他自己删的」和「后台删的」。
 *
 * 索引写在 ALTER 之后（老库还没这一列，顺序反了就是启动即 no such column）。
 * 单列索引够用：活着的那档是 `deletedAt = 0`，回收站那档是 `deletedAt > 0`，
 * 两条都直接落在这一列上。
 */
if (!filmColumns.has('deletedAt')) {
  db.exec('ALTER TABLE films ADD COLUMN deletedAt INTEGER NOT NULL DEFAULT 0')
}
if (!filmColumns.has('deletedBy')) db.exec('ALTER TABLE films ADD COLUMN deletedBy TEXT')
db.exec('CREATE INDEX IF NOT EXISTS idx_films_folder ON films(folderId)')
db.exec('CREATE INDEX IF NOT EXISTS idx_films_deleted ON films(deletedAt)')
/*
 * 最后活动（2026-10-12，管理后台「工程」页）：updatedAt 答不了「这部片最近一次有人动是什么时候」——
 * 改画布只刷 nodes.updatedAt，后台列工程时自动补封面反倒会刷 films.updatedAt（列一次全站都成了「刚刚」）。
 * 写入点集中在 touchFilmActivity：节点增改移删、连线、助手消息、生成下单和收尾。历史值在 v7 那段回填。
 * 索引写在 ALTER 之后（加 artifacts.nodeId 那次的坑）。
 */
if (!filmColumns.has('lastActivityAt')) db.exec('ALTER TABLE films ADD COLUMN lastActivityAt INTEGER NOT NULL DEFAULT 0')
if (!filmColumns.has('lastActivityKind')) db.exec("ALTER TABLE films ADD COLUMN lastActivityKind TEXT NOT NULL DEFAULT ''")

db.exec('CREATE INDEX IF NOT EXISTS idx_films_activity ON films(lastActivityAt)')

const userColumns = new Set(
  (db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => c.name),
)
/** 每日花费上限，0 = 不限（默认）。令牌泄漏时这是损失的封顶，由用户自己在接入页开 */
if (!userColumns.has('dailyCap')) {
  db.exec('ALTER TABLE users ADD COLUMN dailyCap REAL NOT NULL DEFAULT 0')
}
/**
 * 看过欢迎页的时刻，0 = 还没看过。
 *
 * 记在账号上而不是 localStorage：这东西只该出现一次，而「一次」是对人说的，
 * 不是对浏览器说的 —— 换台机器又弹一遍，那就是没记住。
 * 老用户默认是 0，第一次进来会看到一次，然后再也不会。这个代价可以接受。
 */
if (!userColumns.has('welcomedAt')) {
  db.exec('ALTER TABLE users ADD COLUMN welcomedAt INTEGER NOT NULL DEFAULT 0')
}
/**
 * 所有者自己报的 PopX 点数基准，以及报的时刻。0 = 还没报过。
 *
 * 为什么要人自己报：**接进来的那把 API 密钥问不出余额**。2026-08-09 逐条试过了 ——
 * /v1/account、/v1/balance、/v1/credits、/v1/user、/v1/me、/v1/billing、/v1/wallet、
 * /v1/points、/v1/usage、/v1/quota、/v1/dashboard/billing/credit_grants、/v1/subscription、
 * /v1/key/info、/v1/token/info 等 19 条全回 404「API 路径不存在」；
 * 网关自己的 SPA 包里也只出现 /v1/images/{models,channels,jobs} 和 /v1/videos/{models,jobs}。
 * 控制台上那个余额走的是 /api/billing/account，它认的是**浏览器登录会话**，
 * 拿 Bearer / X-API-Key / 不带认证去问一律 401「需要登录后才能访问」。
 * 任务回执里也没有余额，只有这一笔的 chargedPoints。
 *
 * 所以剩余点数只能是「基准 − 从报数那一刻起我们自己记下的花费」，是个**估算**，
 * 显示的时候必须说清楚这一点：真数永远以 PopX 控制台为准。
 * 存两列不是一列，就是为了那个「从哪一刻起」—— 少了它，之前花掉的会被再减一遍。
 */
if (!userColumns.has('popxBaseline')) {
  db.exec('ALTER TABLE users ADD COLUMN popxBaseline REAL NOT NULL DEFAULT 0')
}
if (!userColumns.has('popxBaselineAt')) {
  db.exec('ALTER TABLE users ADD COLUMN popxBaselineAt INTEGER NOT NULL DEFAULT 0')
}

/**
 * 计费口径：`popx`（花部署绑定的那个 PopX 账户）还是 `credits`（走内部余额）。
 *
 * **为什么单开一列，而不是继续看 `role`。** `role === 'owner'` 到 2026-08-28 为止
 * 同时兼着两件不相干的事：一是**计费身份**（不扣内部余额、不受余额闸管、
 * 看不到充值页），二是**管理权限和可见范围**（看全站的片子和媒体、成员总账、
 * 审核队列、PopX 对账）。所有者提出「我这个号也走消耗，不然我看不到正常 UI」——
 * 定价的人是唯一撞不上定价界面的人，我们刚做完的那个「还差多少点」他一次都见不到。
 *
 * 但把他降成 member 会连第二件一起改掉：媒体 403、画布只剩自己的片子、
 * 成员页和审核队列 403，最阴的是 `orphans`（`run.ts` / `server.ts` 那三处）——
 * `ownerSub` 为空的老数据是靠「谁是 owner」认领的，跟钱毫无关系，也会跟着坏。
 * 所以拆成两列：**`role` 只管权限，`billing` 只管钱**。
 * 用户原话是「只改充值这条路线，别改他别的权限」。
 *
 * 默认 `credits`、建列之后把已有的 owner 拨回 `popx` —— 这样迁移完的行为
 * 和迁移前**一模一样**，谁也不会因为装了新版就突然被余额闸挡住。
 * 那一句 UPDATE 放在 `has('billing')` 这道守卫里面，所以只可能跑一次，
 * 不用记 `user_version`（这是列迁移天然幂等的好处，别把它挪出去）。
 */
/*
 * PopxTV 昵称（2026-10-13 用户要的）：用户自己改的显示名。**不能存进 name** —— name 每次登录都被 PopX 账号资料覆盖（upsert）。
 * 读出来的时候 users.get / list / owner 把 name 换成「昵称优先」，原来那份挪到 accountName（见 asUser），
 * 于是 TV Show、工程页、CLI 这些现成取 u.name 的地方不用逐处改就显示昵称；直接 JOIN users 拼名字的 SQL 另外改（finance / usage-analysis）。
 * 空串 = 没设。不回填，不动 user_version。
 */
if (!userColumns.has('nickname')) db.exec("ALTER TABLE users ADD COLUMN nickname TEXT NOT NULL DEFAULT ''")
if (!userColumns.has('billing')) {
  db.exec(`ALTER TABLE users ADD COLUMN billing TEXT NOT NULL DEFAULT 'credits'`)
  const back = db.prepare(`UPDATE users SET billing='popx' WHERE role='owner'`).run()
  if (back.changes) console.log(`[db] 计费口径：${back.changes} 个所有者按老行为记成 popx`)
}

/**
 * 分享的审核状态。
 *
 * **老库里已经挂在墙上的那些默认 `approved`** —— 它们本来就是公开的，
 * 加一道闸不该把人家已经发出去的东西悄悄撤下来。新投的稿由 `shares.put` 显式写状态。
 */
const shareColumns = new Set(
  (db.prepare('PRAGMA table_info(shares)').all() as { name: string }[]).map((c) => c.name),
)
if (!shareColumns.has('status')) {
  db.exec(`ALTER TABLE shares ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'`)
}
if (!shareColumns.has('reviewedBy')) db.exec('ALTER TABLE shares ADD COLUMN reviewedBy TEXT')
if (!shareColumns.has('reviewedAt')) {
  db.exec('ALTER TABLE shares ADD COLUMN reviewedAt INTEGER NOT NULL DEFAULT 0')
}
/*
 * 发布面板（2026-10-13 用户拍板）：作者 / 管理员自己挑展示哪几条视频、封面、开不开放模板；管理员能代发。
 * videos = 选中的那几条，按播放顺序（JSON：[{path,title,kind:'cut'|'video',nodeId}]，path 落在 shares/<id>/）；
 * template = 别人能不能「用这个模板」复制整张画布；publishedBy = 代发的管理员（作者本人发的是 NULL）。
 * 老的 12 条：videos 空（墙上照旧播 hls 目录里那份）、template 开（原来就能复制）。幂等加列，不回填，不动 user_version。
 */
if (!shareColumns.has('videos')) db.exec(`ALTER TABLE shares ADD COLUMN videos TEXT NOT NULL DEFAULT '[]'`)
if (!shareColumns.has('template')) db.exec('ALTER TABLE shares ADD COLUMN template INTEGER NOT NULL DEFAULT 1')
if (!shareColumns.has('publishedBy')) db.exec('ALTER TABLE shares ADD COLUMN publishedBy TEXT')
if (!shareColumns.has('reviewNote')) {
  db.exec(`ALTER TABLE shares ADD COLUMN reviewNote TEXT NOT NULL DEFAULT ''`)
}
// 索引写在 ALTER 之后，同上：进建表那段 exec 就是老库启动即 no such column
db.exec('CREATE INDEX IF NOT EXISTS idx_shares_status ON shares(status, updatedAt)')

/**
 * Skill 的三字段契约。
 *
 * 老库里那 17 条内置 Skill 是 `seedBuiltins` 上架的，这三栏拿到的是空字符串 ——
 * **那正是它们的真实状态**（上架时还没有这三栏），不回填假话。
 * 要补就等下一次 `seedBuiltins` 给新 slug 写，或者用户自己在详情里改。
 *
 * 这三栏没有索引 —— 没有任何查询按它们过滤，`list()` 的搜索走的是 name/slug/blurb。
 * 真要加索引也得写在这几条 ALTER **之后**（上面 shares 那段就是这条规矩的由来）。
 */
const skillColumns = new Set(
  (db.prepare('PRAGMA table_info(skills)').all() as { name: string }[]).map((c) => c.name),
)
const skillVersionColumns = new Set(
  (db.prepare('PRAGMA table_info(skill_versions)').all() as { name: string }[]).map((c) => c.name),
)
for (const col of ['scenario', 'needs', 'yields'] as const) {
  if (!skillColumns.has(col)) db.exec(`ALTER TABLE skills ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`)
  if (!skillVersionColumns.has(col)) {
    db.exec(`ALTER TABLE skill_versions ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`)
  }
}
if (!skillColumns.has('kind')) db.exec(`ALTER TABLE skills ADD COLUMN kind TEXT NOT NULL DEFAULT 'workflow'`)
if (!skillColumns.has('guidance')) db.exec('ALTER TABLE skills ADD COLUMN guidance TEXT')
if (!skillVersionColumns.has('kind')) {
  db.exec(`ALTER TABLE skill_versions ADD COLUMN kind TEXT NOT NULL DEFAULT 'workflow'`)
}
if (!skillVersionColumns.has('guidance')) db.exec('ALTER TABLE skill_versions ADD COLUMN guidance TEXT')

/**
 * 模型的三样**标记**（2026-09-03）：资质胶囊、角标、仅认证用户可用。
 *
 * 建表那段已经写了这三列，这里是给老库补的 —— 纯 DDL，靠 `PRAGMA table_info`
 * 判，天然幂等，不记 `user_version`（同 billing 那段的理由）。
 *
 * **三列都不回填。** 默认值就是「跟迁移前一模一样」：badge 空 = 照旧自动推断，
 * tag 空 = 不画，certified 0 = 谁都能用。装了新版不会有任何一个模型突然被锁上，
 * 也不会有任何一颗胶囊突然出现或消失。
 *
 * 没有索引，也不该有：这三栏只在 `modelPrefs.map()` 一次全读的时候用到，
 * 全表几十行。真要加也得写在这几条 ALTER **之后**（shares.status 那段的由来）。
 */
const prefColumns = new Set(
  (db.prepare('PRAGMA table_info(model_prefs)').all() as { name: string }[]).map((c) => c.name),
)
if (!prefColumns.has('badge')) db.exec(`ALTER TABLE model_prefs ADD COLUMN badge TEXT NOT NULL DEFAULT ''`)
if (!prefColumns.has('tag')) db.exec(`ALTER TABLE model_prefs ADD COLUMN tag TEXT NOT NULL DEFAULT ''`)
if (!prefColumns.has('certified')) {
  db.exec('ALTER TABLE model_prefs ADD COLUMN certified INTEGER NOT NULL DEFAULT 0')
}
/*
 * 「AI 默认」两列（2026-10-08，用户 10-07 拍板）：用户自己的 AI（令牌那一路）在用户没指定时用哪个模型、
 * 视频用哪档清晰度。和 defaultSlot 分开存：那一颗管网页和画布 Agent，这一颗只管令牌建的片，
 * 两边可以是同一个模型，单列装不下。不回填：0 / 空 = 没配，令牌建片照旧跟后台默认。
 */
if (!prefColumns.has('aiDefault')) db.exec('ALTER TABLE model_prefs ADD COLUMN aiDefault INTEGER NOT NULL DEFAULT 0')
if (!prefColumns.has('aiResolution')) db.exec(`ALTER TABLE model_prefs ADD COLUMN aiResolution TEXT NOT NULL DEFAULT ''`)

/**
 * 多画布：给 nodes / edges 各加一列 canvasId，并把老数据收进每部片的第一张画布。
 *
 * 要点是「有几部片就建几张画布」，一部片一张，名字「画布 1」：
 * 迁移完的行为和迁移前一模一样，老用户打开片子看到的还是那张图。
 * 回填**不**挂在下面那道 `has` 守卫里，理由写在它自己那段注释上。
 *
 * 索引写在 ALTER **之后**。写进上面建表那段 `db.exec` 就是老库启动即
 * `no such column` —— artifacts.nodeId 那次把公网跑崩就是这么来的。
 *
 * 空片子（一个节点都没有）也建一张：不然它在下拉里是空的，
 * 用户点进去看到「没有画布」，而实际上他有一张白画布。
 */
const nodeColumns = new Set(
  (db.prepare('PRAGMA table_info(nodes)').all() as { name: string }[]).map((c) => c.name),
)
const edgeColumns = new Set(
  (db.prepare('PRAGMA table_info(edges)').all() as { name: string }[]).map((c) => c.name),
)
if (!nodeColumns.has('canvasId')) {
  db.exec('ALTER TABLE nodes ADD COLUMN canvasId TEXT REFERENCES canvases(id) ON DELETE CASCADE')
}
if (!edgeColumns.has('canvasId')) {
  db.exec('ALTER TABLE edges ADD COLUMN canvasId TEXT REFERENCES canvases(id) ON DELETE CASCADE')
}
db.exec('CREATE INDEX IF NOT EXISTS idx_nodes_canvas ON nodes(canvasId)')
db.exec('CREATE INDEX IF NOT EXISTS idx_edges_canvas ON edges(canvasId)')

/* Stage 6 reference records were introduced after the first deployment.  Keep
 * these guards even though fresh databases get the columns above: CREATE TABLE
 * IF NOT EXISTS cannot alter a table already created by an earlier revision. */
const directorReferenceVideoColumns = new Set(
  (db.prepare('PRAGMA table_info(director_reference_videos)').all() as { name: string }[]).map((c) => c.name),
)
if (!directorReferenceVideoColumns.has('sourceHash')) {
  db.exec("ALTER TABLE director_reference_videos ADD COLUMN sourceHash TEXT NOT NULL DEFAULT ''")
}
if (!directorReferenceVideoColumns.has('sourceRevision')) {
  db.exec('ALTER TABLE director_reference_videos ADD COLUMN sourceRevision INTEGER')
}
if (!directorReferenceVideoColumns.has('sourceKind')) {
  db.exec("ALTER TABLE director_reference_videos ADD COLUMN sourceKind TEXT NOT NULL DEFAULT 'upload'")
}
if (!directorReferenceVideoColumns.has('sourceSnapshotPath')) {
  db.exec('ALTER TABLE director_reference_videos ADD COLUMN sourceSnapshotPath TEXT')
}

const directorReferenceAnalysisColumns = new Set(
  (db.prepare('PRAGMA table_info(director_reference_analyses)').all() as { name: string }[]).map((c) => c.name),
)
for (const [name, definition] of [
  ['sourcePath', 'TEXT'], ['sourceHash', "TEXT NOT NULL DEFAULT ''"], ['sourceName', "TEXT NOT NULL DEFAULT ''"],
  ['sourceNodeId', "TEXT NOT NULL DEFAULT ''"], ['sourceKind', "TEXT NOT NULL DEFAULT 'upload'"],
] as const) {
  if (!directorReferenceAnalysisColumns.has(name)) db.exec(`ALTER TABLE director_reference_analyses ADD COLUMN ${name} ${definition}`)
}

/* 回填写成**幂等**的，不靠上面那道 `has` 守卫：
 * ALTER 和回填不在同一个事务里，万一加完列就崩了，
 * 靠守卫的版本第二次启动会直接跳过回填 —— 那就是一库没有画布的节点。
 * 判据改成数据本身「这部片有没有画布」「这个节点有没有归属」，跑几遍都一样。
 * 稳定之后这两条查询都命中索引、扫 0 行，不值得为它记 user_version。 */
{
  const t = Date.now()
  const naked = db
    .prepare('SELECT id FROM films WHERE id NOT IN (SELECT filmId FROM canvases)')
    .all() as { id: string }[]
  const mk = db.prepare(
    `INSERT INTO canvases (id, filmId, name, sortOrder, createdAt, updatedAt)
     VALUES (?, ?, ?, 0, ?, ?)`,
  )
  if (naked.length) {
    // node:sqlite 没有 better-sqlite3 那个 db.transaction() 包装，写法跟 films.remove 一致
    db.exec('BEGIN')
    try {
      for (const f of naked) mk.run(randomUUID(), f.id, '画布 1', t, t)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  /* 没归属的节点/边收进本片 sortOrder 最小的那张画布。
   * 子查询按 (sortOrder, createdAt, id) 排，三个键是为了定死顺序 ——
   * 只按 sortOrder 排的话，回填出来的几张同为 0 的画布谁在前是随机的，
   * 而这决定了老节点落到哪张画布上，重跑一次可能换一张。 */
  const pick = `(SELECT c.id FROM canvases c WHERE c.filmId = nodes.filmId
                 ORDER BY c.sortOrder, c.createdAt, c.id LIMIT 1)`
  const movedN = db
    .prepare(`UPDATE nodes SET canvasId = ${pick} WHERE canvasId IS NULL`)
    .run().changes
  db.prepare(
    `UPDATE edges SET canvasId = (SELECT c.id FROM canvases c WHERE c.filmId = edges.filmId
       ORDER BY c.sortOrder, c.createdAt, c.id LIMIT 1) WHERE canvasId IS NULL`,
  ).run()
  if (naked.length || movedN) {
    console.log(`[db] 多画布：新建 ${naked.length} 张「画布 1」，收进 ${movedN} 个节点`)
  }
}

/**
 * 数据迁移的记账本。
 *
 * 上面那些全是 DDL，靠 `PRAGMA table_info` 一问就知道跑没跑过，天然幂等。
 * 改数据的不行 —— 「这些坐标放大过了吗」没法从数据本身看出来，
 * 跑第二遍就是再放大一倍。所以从这里开始用 `user_version` 记账。
 */
const SCHEMA_VERSION = 7
const dbVersion = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version

/**
 * v1：老坐标等比放大一次。
 *
 * 出画面的三种节点（image / video / upload）从 260×250 改成了 622×350
 * （高恒定 350、宽 = 350 × 宽高比）。
 * 老库里的 x/y 是按小卡片排出来的，直接换上新尺寸，整张图就是一堆互相压着的方块。
 *
 * 为什么是等比放大而不是重新 relayout：库里已经有手摆过的位置
 * （video-clip 有 x=-420、x=1392.009 这种不在任何列上的值），
 * relayout 会把这些全冲掉。放大保留相对关系，而且除以同一个系数就能回去。
 *
 * 系数 = 新列距 / 老列距。横向 (622+90)/(260+90)，纵向 (350+60)/(250+60)，
 * 90 / 60 是 graph.ts 里的 COL_GAP / ROW_GAP。取整是因为坐标本来就该落在整数上，
 * 放大之后留一串小数只会让后面读库的人以为这是谁精调过的位置。
 */
if (dbVersion < 1) {
  const moved = db.prepare('UPDATE nodes SET x = ROUND(x * ?), y = ROUND(y * ?)').run(
    (622 + 90) / (260 + 90),
    (350 + 60) / (250 + 60),
  )
  if (moved.changes) console.log(`[db] 节点坐标按新尺寸放大：${moved.changes} 个`)
}

/**
 * v2：端口去类型化 —— 老边上的 `ref` / `first` / `last` 全改成 `in`，并补上 `params.modeType`。
 *
 * 为什么必须迁：`nodeTypes.ts` 里每种节点现在只声明一个 `in` 口，
 * 而 `checkPorts()` 拦的是「连到不存在的口上」。老库里 86 条 `ref` + 22 条 `first`
 * 一条都进不去 —— 不迁的话，用户打开老片子，画布能画出来，但**动任何一条边就报错**，
 * 撤销也回不去（逆操作里的 `addEdge` 带着老口名）。
 *
 * 顺序是这次唯一要小心的东西。首帧尾帧不再写在口名上，改由入边顺序认
 * （`modes.ts` 的 `framesOf`），而顺序取 `createdAt` —— 所以 `first` 那条边
 * 必须排在 `last` 前面。真库里 22 条 `first`、0 条 `last`，天然没这问题，
 * 但代码不能建立在「刚好没有」上：真碰上顺序反了的，把 `first` 的时间戳往前挪一毫秒。
 *
 * `modeType` 是照 `modes.ts` 同一份规则算的（那个模块特意不碰数据库，就是为了能在这儿用）。
 * 老节点没存过这个字段，传 undefined 进去等于「随便，你挑」，结果和纯推导一样。
 */
if (dbVersion < 2) {
  const order = db
    .prepare(`SELECT targetId, id, targetHandle, createdAt FROM edges WHERE targetHandle IN ('first','last') ORDER BY targetId, createdAt`)
    .all() as { targetId: string; id: string; targetHandle: string; createdAt: number }[]
  const byTarget = new Map<string, typeof order>()
  for (const e of order) byTarget.set(e.targetId, [...(byTarget.get(e.targetId) ?? []), e])
  let reordered = 0
  for (const [, list] of byTarget) {
    const f = list.find((e) => e.targetHandle === 'first')
    const l = list.find((e) => e.targetHandle === 'last')
    if (!f || !l || f.createdAt < l.createdAt) continue
    db.prepare('UPDATE edges SET createdAt = ? WHERE id = ?').run(l.createdAt - 1, f.id)
    reordered++
  }
  const rewired = db.prepare(`UPDATE edges SET targetHandle = 'in' WHERE targetHandle <> 'in'`).run()
  if (rewired.changes) {
    console.log(`[db] 边的入口统一成 in：${rewired.changes} 条` + (reordered ? `，其中 ${reordered} 条首帧提到了尾帧前面` : ''))
  }

  const rows = db.prepare('SELECT id, type, params FROM nodes').all() as {
    id: string
    type: string
    params: string
  }[]
  const graph = {
    // `json()` 那个助手在这一段下面才声明，这儿只能自己解一次
    nodes: rows.map((r) => {
      let params: Record<string, unknown> = {}
      try {
        params = JSON.parse(r.params) as Record<string, unknown>
      } catch {}
      return { id: r.id, type: r.type, params }
    }),
    edges: db.prepare('SELECT sourceId, targetId FROM edges').all(),
  } as unknown as { nodes: GraphNode[]; edges: GraphEdge[] }
  const changes = recomputeModes(graph.nodes.map((n) => n.id), graph)
  const setParams = db.prepare('UPDATE nodes SET params = ? WHERE id = ?')
  for (const c of changes) {
    const n = graph.nodes.find((x) => x.id === c.id)!
    setParams.run(JSON.stringify({ ...n.params, modeType: c.to }), c.id)
  }
  if (changes.length) console.log(`[db] 补上生成模式：${changes.length} 个节点`)
}

/**
 * v3：`modeType` 的 `videoEdit` 改名 `videoEdit2video`。
 *
 * 不只是改名，是**换了一档能力**（2026-08-21）：
 * 老的是 0 图 + 1 片、片只出个 `sourceJobId` 当底子改；新的是 1 图 + 1 片、
 * 两样都当参考素材真送出去。所以不能不迁 —— 留着老串，`modeSpec()` 查不到，
 * 下拉里这一行画不出来，用户看见的是一张「模式那格空着」的卡。
 *
 * 迁完老节点（0 图 1 片）不再满足新的 `images:[1,1]`，下次动它的边时
 * `recomputeModes` 会把它落到 `mixed2video`。**这是正确处置，不特殊照顾** ——
 * 那正是「一片零图」在新表里该归的档，而且 `mixed2video` 照样把那条片子当参考送。
 * 这儿不主动调 `recomputeModes`：用户没碰过的卡，模式不该在他打开片子时自己变。
 *
 * 本机生产库 0 行（查过），这条是给别的环境和已经导出的项目文件留的。
 * `json_valid` 那道守卫不能省：v2 那段读 params 用了 try/catch，
 * 说明历史上认为可能有解不开的行，而 `json_extract` 碰上非法 JSON 是**整条语句抛错**，
 * 那就成了「装了新版起不来」。
 */
if (dbVersion < 3) {
  const renamed = db
    .prepare(
      `UPDATE nodes SET params = json_set(params, '$.modeType', 'videoEdit2video')
        WHERE json_valid(params) AND json_extract(params, '$.modeType') = 'videoEdit'`,
    )
    .run()
  if (renamed.changes) console.log(`[db] 视频编辑改名 videoEdit2video：${renamed.changes} 个节点`)
}

/**
 * v4：把已经「同步」的那些行**重新盖一次戳**。
 *
 * 2026-08-31 改了提示词的段名和次序（图 10 段 / 视频 11 段），
 * 静帧那侧多读了运镜 / 对白 / 声音 / 秒数，
 * 视频那侧多读了角色 / 场景 / 道具 / 景别 / 光影 / 视觉风格 ——
 * `dirty.ts` 的两个哈希函数跟着加了字段。
 *
 * **不迁的话，线上每一行都会当场变脏**：戳记是老函数算的，此刻的哈希是新函数算的，
 * 两个数永远对不上。本机生产库里 201 行图已同步、72 行视频已同步（查过），
 * 用户第二天打开会看见满屏「产物已过期」—— 而那是假的，行一个字都没改。
 *
 * 只重盖 `*PromptState = 'synced'` 的那些：那是**存下来的**判决，不用重算就知道
 * 「它在老函数下是同步的」。`none` 的行不动 —— 它们本来就脏，盖了反而是撒谎。
 *
 * 顺序不能反：`hashVideoSide` 把 `textHash` 算了进去（视频跟着首帧走那一层），
 * 所以图那侧的新戳要先落库，视频那侧再拿新的 `textHash` 去算。
 *
 * 幂等：跑第二遍时这些行的戳和新哈希已经一致，算出来还是同一个数。
 * 但它改的是数据不是结构，所以照旧记 `user_version`。
 */
if (dbVersion < 4) {
  const rows = db
    .prepare(
      `SELECT * FROM shots WHERE imagePromptState = 'synced' OR videoPromptState = 'synced'`,
    )
    .all() as Record<string, unknown>[]
  const arr = (v: unknown): unknown[] => {
    try {
      const p: unknown = JSON.parse(String(v ?? '[]'))
      return Array.isArray(p) ? p : []
    } catch {
      return []
    }
  }
  const setText = db.prepare('UPDATE shots SET textHash = ? WHERE id = ?')
  const setPayload = db.prepare('UPDATE shots SET payloadHash = ? WHERE id = ?')
  let img = 0
  let vid = 0
  for (const r of rows) {
    const shot = {
      ...r,
      characterIds: arr(r.characterIds),
      propIds: arr(r.propIds),
      dialogueLines: arr(r.dialogueLines),
    } as unknown as Shot
    if (r.imagePromptState === 'synced') {
      shot.textHash = hashImageSide(shot)
      setText.run(shot.textHash, String(r.id))
      img++
    }
    if (r.videoPromptState === 'synced') {
      setPayload.run(hashVideoSide(shot), String(r.id))
      vid++
    }
  }
  if (img || vid) console.log(`[db] 提示词分段改版，重盖同步戳：静帧 ${img} 行、视频 ${vid} 行`)
}

/**
 * v5：把「建片时冻进去的默认模型」退成空串，让后台那颗默认真的能生效。
 *
 * 建片曾经把 `defaultModels()` 的结果写死进 films 三列，而卡片没自己选模型时
 * 回退到 `film.imageModel`。于是后台改了默认，已有的片一辈子跟不上 ——
 * 用户报的「图片和视频选择默认后，新建卡依然没生效」就是这个。
 * 现在空串 = 跟随后台（`withFilmDefaults`），这一版把存量退回去。
 *
 * **只退等于硬编码常量的那些。** 那三个值意味着「建片时后台还没配过默认」，
 * 也就是没有任何人做过选择。真从 CLI 挑过别的模型的片子（生产库里 68 部有 16 部）
 * 一个字都不动。代价是：有人**手动**挑中了恰好等于常量的那一个，会被一起退成跟随 ——
 * 存下来的数据分不开这两种，而退成跟随正是后台配置的本意，所以认这个代价。
 *
 * 幂等靠 user_version：跑第二遍会把「后来手动选回常量」的片子也退掉，那不对。
 */
if (dbVersion < 5) {
  /* 写死字面量、不引 FILM_DEFAULT_MODELS：这条迁移退的是**当时**冻进去的那三个值，
     常量哪天改了，历史数据里的还是这三个 */
  const cols = [
    ['imageModel', 'gemini-3-pro-image'],
    ['draftVideoModel', 'veo-3.1-lite-generate-preview'],
    ['finalVideoModel', 'doubao-seedance-2-0-260128'],
  ] as const
  let n = 0
  for (const [col, val] of cols) {
    n += db.prepare(`UPDATE films SET ${col} = '' WHERE ${col} = ?`).run(val).changes as number
  }
  if (n) console.log(`[db] 影片默认模型退回「跟随后台」：${n} 列`)
}

/**
 * v6：给历史资产补项目来源。只补元数据，不改任何项目里的卡、分镜和参考图。
 *
 * 一件资产可能已经被多个历史项目共用；来源取最早出现真实引用的项目，其余引用原样
 * 留着，读取时仍可继续工作。之后外部修改会检查全部引用项目，多项目共用就硬拦，
 * 从而避免在 B 项目清空参考图却把 A 项目的人设一起清掉。
 */
if (dbVersion < 6) {
  const first = new Map<string, { filmId: string; at: number }>()
  const take = (assetId: unknown, filmId: unknown, at: unknown) => {
    const aid = String(assetId ?? '')
    const fid = String(filmId ?? '')
    const time = Number(at ?? 0)
    if (!aid || !fid) return
    const old = first.get(aid)
    if (!old || time < old.at) first.set(aid, { filmId: fid, at: time })
  }
  const nodeRefs = db.prepare(
    `SELECT refId AS assetId, filmId, createdAt FROM nodes
     WHERE refKind = 'asset' AND refId IS NOT NULL`,
  ).all() as { assetId: string; filmId: string; createdAt: number }[]
  for (const r of nodeRefs) take(r.assetId, r.filmId, r.createdAt)

  const oldShots = db.prepare(
    'SELECT filmId, characterIds, locationId, propIds, createdAt FROM shots',
  ).all() as { filmId: string; characterIds: string; locationId: string | null; propIds: string; createdAt: number }[]
  const ids = (raw: string): string[] => {
    try {
      const v: unknown = JSON.parse(raw)
      return Array.isArray(v) ? v.map(String) : []
    } catch {
      return []
    }
  }
  for (const r of oldShots) {
    for (const id of [...ids(r.characterIds), ...ids(r.propIds)]) take(id, r.filmId, r.createdAt)
    take(r.locationId, r.filmId, r.createdAt)
  }
  const styles = db.prepare(
    'SELECT id AS filmId, styleAssetId AS assetId, createdAt FROM films WHERE styleAssetId IS NOT NULL',
  ).all() as { filmId: string; assetId: string; createdAt: number }[]
  for (const r of styles) take(r.assetId, r.filmId, r.createdAt)

  const setFilm = db.prepare('UPDATE assets SET filmId = ? WHERE id = ? AND filmId IS NULL')
  let filled = 0
  for (const [assetId, src] of first) filled += Number(setFilm.run(src.filmId, assetId).changes)
  if (filled) console.log(`[db] 资产项目隔离：按最早引用补了 ${filled} 个来源项目`)
}

/*
 * v7：回填最后活动（列在上面加）。每部片取三样里最新的：节点最后改动、助手最后一条消息、生成记录最后更新；都没有就是建片时刻。
 * 记下是哪一类赢的，后台「最后活动」那列要写「改画布 / 助手对话 / 出图 …」。整表各扫一遍，只跑一次。
 */
if (dbVersion < 7) {
  const best = new Map<string, { at: number; kind: string }>()
  const take = (filmId: unknown, at: unknown, kind: string) => {
    const id = String(filmId ?? ''), t = Number(at ?? 0)
    if (!id || !t) return
    const old = best.get(id)
    if (!old || t > old.at) best.set(id, { at: t, kind })
  }
  for (const r of db.prepare('SELECT id, createdAt FROM films').all() as { id: string; createdAt: number }[]) take(r.id, r.createdAt, 'created')
  for (const r of db.prepare('SELECT filmId, MAX(updatedAt) AS at FROM nodes GROUP BY filmId').all() as { filmId: string; at: number }[]) take(r.filmId, r.at, 'canvas')
  for (const r of db.prepare('SELECT filmId, MAX(createdAt) AS at FROM agent_messages WHERE filmId IS NOT NULL GROUP BY filmId').all() as { filmId: string; at: number }[]) take(r.filmId, r.at, 'agent')
  for (const r of db.prepare('SELECT filmId, kind, MAX(updatedAt) AS at FROM artifacts WHERE filmId IS NOT NULL GROUP BY filmId').all() as { filmId: string; kind: string; at: number }[]) take(r.filmId, r.at, String(r.kind || 'image'))
  const set = db.prepare('UPDATE films SET lastActivityAt = ?, lastActivityKind = ? WHERE id = ?')
  let filled = 0
  for (const [id, v] of best) filled += Number(set.run(v.at, v.kind, id).changes)
  if (filled) console.log(`[db] 最后活动：回填 ${filled} 部片`)
}

if (dbVersion < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)

/*
 * 记一笔「这部片刚有人动过」（见 films.lastActivityAt）。同一部片同一类 20 秒内只写一次：
 * 拖动、生成轮询都会密集打进来，每下都 UPDATE 一行 films 没必要。单行按主键更新，不读不扫
 */
const touchFilmStmt = db.prepare(
  'UPDATE films SET lastActivityAt = ?, lastActivityKind = ? WHERE id = ? AND (lastActivityAt < ? OR lastActivityKind != ?)',
)
export function touchFilmActivity(filmId: string | null | undefined, kind: string) {
  if (!filmId) return
  const t = Date.now()
  try { touchFilmStmt.run(t, kind, filmId, t - 20_000, kind) } catch { /* 记不上不挡正事 */ }
}

const now = () => Date.now()
const json = <T,>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

// ---------------------------------------------------------------- assets

type AssetRow = Omit<Asset, 'refImages'> & { refImages: string }

const toAsset = (r: AssetRow): Asset => ({ ...r, refImages: json<string[]>(r.refImages, []) })

export interface AssetReference {
  filmId: string
  title: string
  source: boolean
  shots: number
  cards: number
  style: boolean
}

/**
 * 「谁的东西」。`sub` 不给、`orphans` 也不给 = 不过滤。
 *
 * `orphans` 只给所有者用：`ownerSub IS NULL` 的行是发出令牌之前建的，那时还没有这一列，
 * 一律算他的。member 拿不到这个开关，所以看不见那些老数据 —— 这正是要的。
 *
 * **只给 `orphans` 不给 `sub` = 只看那些老数据。** 这一档是为「无主的片子」留的：
 * 它名下该看见哪些资产，答案是老数据那一批，而不是「全库」——
 * 早先那里落到了 `{}`（不过滤），于是打开那部片，画布上摆的是**所有人**的资产
 * （真库里数出来 79 个，别人的角色、场景全在里面）。宁可少给不可错给。
 */
export interface Scope {
  sub?: string
  /**
   * 一批人的工程（管理员管着一个分组时就是这个）。**和 `sub` 互斥**，同时给以这个为准。
   * 空数组 = 一个人都管不着，读出来是空列表（不是「不过滤」——那会把权限判反）。
   */
  subs?: string[]
  orphans?: boolean
  /** 资产查询所属的项目。不给表示账号级管理面；给了默认只看本项目资产和既有引用。 */
  filmId?: string
  /** 只有显式打开共享库时才给 true；普通项目查询永远不带。 */
  includeShared?: boolean
  /**
   * 删除态，**只有 films 认这一格**（别的表没有软删）。
   * 不给 = 只看活着的，这是所有用户面路径要的那一档；
   * `'only'` = 只看删掉的（后台回收站），`'all'` = 连删掉的一起（管理员按 id 查一部片）。
   */
  deleted?: 'all' | 'only'
}

/**
 * 多人作用域拼成的 `IN (...)`。
 *
 * **为什么这里敢把值拼进 SQL**（别处一律用 `?`）：占位符个数随人数变，
 * 而所有调用方的实参都是写死的 `[kind, scope.sub]` 这种定长数组 ——
 * 改成动态拼参数就得把十来处调用一起改，那才是真风险。
 * 代价用两道闸封住：① 值只可能来自我们自己 users 表里的 sub / 超管发权限时选的 id；
 * ② 下面这条白名单，形状不对的当场丢掉。丢完一个不剩就返回 `0`（谁都匹配不上），
 * **不是**返回空串 —— 空串会被上面 `filter(Boolean)` 吞掉，变成「不过滤」，权限当场判反。
 */
const SAFE_ID = /^[A-Za-z0-9_.:@-]+$/
const inList = (subs: string[]): string => {
  const ok = subs.filter((s) => SAFE_ID.test(s))
  return ok.length ? `ownerSub IN (${ok.map((s) => `'${s}'`).join(',')})` : '0'
}

const ownedBy = (s: Scope): string =>
  s.subs ? (s.orphans ? `(${inList(s.subs)} OR ownerSub IS NULL)` : inList(s.subs))
    : s.sub ? (s.orphans ? '(ownerSub = ? OR ownerSub IS NULL)' : 'ownerSub = ?')
      : s.orphans ? 'ownerSub IS NULL' : ''

/** films 的删除态条件（其余表没有 `deletedAt` 这一列，别往它们身上拼） */
const notDeleted = (s: Scope): string =>
  s.deleted === 'all' ? '' : s.deleted === 'only' ? 'deletedAt > 0' : 'deletedAt = 0'

/** 同一条判据的行内版，给已经拿到行、只需要判一下的地方（`films.resolve`） */
const inScope = (f: Film, s: Scope): boolean =>
  s.deleted === 'all' || (s.deleted === 'only' ? f.deletedAt > 0 : f.deletedAt === 0)

export const assets = {
  /**
   * 作用域规则见 Scope；不传 filmId = 账号资产管理面；带 filmId = 当前项目。
   * 项目面只返回：本项目创建的资产，以及历史上已经被本项目真实引用的资产。
   * shared 也不会自己混进来，只有 includeShared=true 的显式共享库查询才会出现。
   */
  list(kind?: AssetKind, scope: Scope = {}): Asset[] {
    const where = [kind ? 'kind = ?' : '', ownedBy(scope)].filter(Boolean)
    const args = [kind, scope.sub].filter((v) => v != null) as string[]
    const rows = db
      .prepare(
        `SELECT * FROM assets ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY ${kind ? 'name' : 'kind, name'}`,
      )
      .all(...(args as never[])) as AssetRow[]
    const list = rows.map(toAsset)
    if (!scope.filmId) return list
    const linked = new Set(
      db.prepare(
        `SELECT refId AS id FROM nodes WHERE filmId = ? AND refKind = 'asset' AND refId IS NOT NULL
         UNION SELECT styleAssetId AS id FROM films WHERE id = ? AND styleAssetId IS NOT NULL`,
      ).all(scope.filmId, scope.filmId).map((r) => String((r as { id: string }).id)),
    )
    const rowsOfShots = db.prepare(
      'SELECT characterIds, locationId, propIds FROM shots WHERE filmId = ?',
    ).all(scope.filmId) as { characterIds: string; locationId: string | null; propIds: string }[]
    for (const r of rowsOfShots) {
      for (const id of json<string[]>(r.characterIds, [])) linked.add(id)
      for (const id of json<string[]>(r.propIds, [])) linked.add(id)
      if (r.locationId) linked.add(r.locationId)
    }
    return list.filter((a) =>
      a.filmId === scope.filmId || linked.has(a.id) || (scope.includeShared === true && a.shared === 1),
    )
  },
  /** 共享库是独立入口；默认项目查询从不调用这一支。 */
  shared(kind?: AssetKind, scope: Scope = {}): Asset[] {
    const base = { ...scope }
    delete base.filmId
    delete base.includeShared
    return assets.list(kind, base).filter((a) => a.shared === 1)
  },
  /** 每个人名下几个资产。`ownerSub` 为空的是历史数据，归所有者，用空串当键 */
  countByOwner(): Record<string, number> {
    const rows = db
      .prepare("SELECT COALESCE(ownerSub,'') AS k, COUNT(*) AS n FROM assets GROUP BY k")
      .all() as { k: string; n: number }[]
    return Object.fromEntries(rows.map((r) => [r.k, r.n]))
  },
  get(id: string): Asset | null {
    const r = db.prepare('SELECT * FROM assets WHERE id = ?').get(id) as AssetRow | undefined
    return r ? toAsset(r) : null
  },
  /** 名字是分镜引用资产的钥匙；项目作用域内允许不同项目各有一个「林夏」。 */
  byName(name: string, scope: Scope = {}): Asset | null {
    const hits = assets.list(undefined, scope).filter((a) => a.name === name)
    if (scope.filmId) {
      hits.sort((a, b) => Number(b.filmId === scope.filmId) - Number(a.filmId === scope.filmId))
    }
    return hits[0] ?? null
  },
  create(input: Partial<Asset> & { kind: AssetKind; name: string }): Asset {
    const a: Asset = {
      id: input.id ?? randomUUID(),
      kind: input.kind,
      name: input.name,
      description: input.description ?? '',
      refImages: input.refImages ?? [],
      ownerSub: input.ownerSub ?? null,
      filmId: input.filmId ?? null,
      shared: input.shared === 1 ? 1 : 0,
      sourceAssetId: input.sourceAssetId ?? null,
      createdAt: now(),
      updatedAt: now(),
    }
    db.prepare(
      `INSERT INTO assets (id,kind,name,description,refImages,ownerSub,filmId,shared,sourceAssetId,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      a.id, a.kind, a.name, a.description, JSON.stringify(a.refImages), a.ownerSub,
      a.filmId, a.shared, a.sourceAssetId,
      a.createdAt, a.updatedAt,
    )
    return a
  },
  update(id: string, patch: Partial<Asset>): Asset {
    const cur = assets.get(id)
    if (!cur) throw new Error(`资产 ${id} 不存在`)
    const next = { ...cur, ...patch, id: cur.id, updatedAt: now() }
    db.prepare(
      `UPDATE assets SET kind=?, name=?, description=?, refImages=?, filmId=?, shared=?, sourceAssetId=?, updatedAt=? WHERE id=?`,
    ).run(next.kind, next.name, next.description, JSON.stringify(next.refImages),
      next.filmId, next.shared, next.sourceAssetId, next.updatedAt, id)
    return next
  },
  /** 资产在哪些项目里有来源或真实引用。用于返回溯源，也用于修改硬闸。 */
  references(id: string): AssetReference[] {
    const a = assets.get(id)
    if (!a) return []
    const out: AssetReference[] = []
    const allFilms = db.prepare('SELECT id,title FROM films ORDER BY createdAt,id').all() as { id: string; title: string }[]
    for (const f of allFilms) {
      const shotRows = db.prepare(
        `SELECT characterIds,locationId,propIds FROM shots WHERE filmId = ?
         AND (characterIds LIKE ? OR locationId = ? OR propIds LIKE ?)`,
      ).all(f.id, `%${id}%`, id, `%${id}%`) as { characterIds: string; locationId: string | null; propIds: string }[]
      const shotsN = shotRows.filter((s) =>
        json<string[]>(s.characterIds, []).includes(id) || s.locationId === id || json<string[]>(s.propIds, []).includes(id),
      ).length
      const cards = Number((db.prepare(
        `SELECT COUNT(*) AS n FROM nodes WHERE filmId = ? AND refKind = 'asset' AND refId = ?`,
      ).get(f.id, id) as { n: number }).n)
      const style = Boolean(db.prepare('SELECT 1 FROM films WHERE id = ? AND styleAssetId = ?').get(f.id, id))
      const source = a.filmId === f.id
      if (source || shotsN || cards || style) out.push({
        filmId: f.id, title: f.title, source, shots: shotsN, cards, style,
      })
    }
    return out
  },
  /**
   * 外部入口修改资产前统一过这一道。来源不是当前项目，或还有别的项目引用时一律拒绝。
   * 内部生成落盘仍可用 update；调用方必须在下单前先检查，不能生成完才发现写不回去。
   */
  mutationBlock(id: string, filmId: string): string | null {
    const a = assets.get(id)
    if (!a) return '资产不存在'
    const refs = assets.references(id)
    if (a.filmId && a.filmId !== filmId) {
      const src = refs.find((r) => r.filmId === a.filmId)
      return `这是项目「${src?.title ?? a.filmId}」的资产，当前项目只能解除引用，不能修改源资产`
    }
    const other = refs.filter((r) => r.filmId !== filmId && (r.source || r.shots || r.cards || r.style))
    if (other.length) {
      return `该资产还被其他项目引用：${other.map((r) => r.title).join('、')}。先解除那些项目的引用，不能跨项目改源资产`
    }
    return null
  },
  /** 从共享库显式导入：复制成目标项目自己的资产，不和源资产共用可变记录。 */
  importShared(id: string, filmId: string, ownerSub: string | null): Asset {
    const src = assets.get(id)
    if (!src || src.shared !== 1) throw new Error('该资产没有发布到共享资产库')
    // 发令牌前的 NULL 行归所有者。这里也要先归一，否则所有者登录后的新项目
    // （ownerSub 有值）反而导不进自己早年的共享资产。
    const owner = db.prepare("SELECT sub FROM users WHERE role = 'owner' ORDER BY createdAt LIMIT 1")
      .get() as { sub: string } | undefined
    const srcOwner = src.ownerSub ?? owner?.sub ?? null
    const targetOwner = ownerSub ?? owner?.sub ?? null
    if (srcOwner !== targetOwner) throw new Error('该共享资产不属于这个账号')
    const scope: Scope = { filmId, ...(ownerSub ? { sub: ownerSub } : { orphans: true }) }
    if (assets.byName(src.name, scope)) throw new Error(`当前项目已经有一个叫「${src.name}」的资产`)
    return assets.create({
      kind: src.kind, name: src.name, description: src.description, refImages: [...src.refImages],
      ownerSub, filmId, shared: 0, sourceAssetId: src.id,
    })
  },
  remove(id: string) {
    db.prepare('DELETE FROM assets WHERE id = ?').run(id)
  },
}

// ---------------------------------------------------------------- 官方风格库

type OfficialStyleRow = Omit<OfficialStyle, 'tags' | 'enabled' | 'content'> & { tags: string; enabled: number; content: string }

const toOfficialStyle = (r: OfficialStyleRow): OfficialStyle => ({
  id: r.id,
  name: r.name,
  category: r.category,
  description: r.description,
  prompt: r.prompt,
  coverPath: r.coverPath,
  tags: json<unknown[]>(r.tags, []).filter((x): x is string => typeof x === 'string' && Boolean(x.trim())),
  content: styleContent(json(r.content, {}), r.coverPath),
  enabled: Number(r.enabled) === 1,
  sort: r.sort,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
})

/**
 * 官方预设只由超管路由写，这一层只负责原子数据操作。
 * `list(false)` 是用户视图，只发启用项；管理页必须看得到下架项才能重新打开。
 */
export const officialStyles = {
  list(includeDisabled = false): OfficialStyle[] {
    const rows = db.prepare(
      `SELECT * FROM official_styles ${includeDisabled ? '' : 'WHERE enabled = 1 '}ORDER BY sort, createdAt`,
    ).all() as unknown as OfficialStyleRow[]
    return rows.map(toOfficialStyle)
  },
  get(id: string): OfficialStyle | null {
    const row = db.prepare('SELECT * FROM official_styles WHERE id = ?').get(id) as unknown as OfficialStyleRow | undefined
    return row ? toOfficialStyle(row) : null
  },
  create(input: Pick<OfficialStyle, 'name' | 'category' | 'description' | 'prompt' | 'coverPath' | 'tags'> &
    Partial<Pick<OfficialStyle, 'id' | 'enabled' | 'sort' | 'content'>>): OfficialStyle {
    const at = now()
    const row: OfficialStyle = {
      id: input.id ?? randomUUID(), name: input.name, category: input.category,
      description: input.description, prompt: input.prompt, coverPath: input.coverPath,
      tags: [...new Set(input.tags.map((x) => x.trim()).filter(Boolean))],
      content: styleContent(input.content, input.coverPath),
      enabled: input.enabled ?? true, sort: input.sort ?? officialStyles.list(true).length,
      createdAt: at, updatedAt: at,
    }
    db.prepare(`INSERT INTO official_styles
      (id,name,category,description,prompt,coverPath,tags,enabled,sort,createdAt,updatedAt,content)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      row.id, row.name, row.category, row.description, row.prompt, row.coverPath,
      JSON.stringify(row.tags), row.enabled ? 1 : 0, row.sort, row.createdAt, row.updatedAt,
      JSON.stringify(row.content),
    )
    return row
  },
  update(id: string, patch: Partial<Pick<OfficialStyle,
    'name' | 'category' | 'description' | 'prompt' | 'coverPath' | 'tags' | 'enabled' | 'sort' | 'content'>>,
  ): OfficialStyle {
    const cur = officialStyles.get(id)
    if (!cur) throw new Error(`官方风格 ${id} 不存在`)
    const next: OfficialStyle = {
      ...cur, ...patch, id: cur.id, createdAt: cur.createdAt, updatedAt: now(),
      content: styleContent(patch.content ?? cur.content, patch.coverPath ?? cur.coverPath),
      tags: patch.tags
        ? [...new Set(patch.tags.map((x) => x.trim()).filter(Boolean))]
        : cur.tags,
    }
    db.prepare(`UPDATE official_styles SET
      name=?, category=?, description=?, prompt=?, coverPath=?, tags=?, enabled=?, sort=?, updatedAt=?, content=? WHERE id=?`).run(
      next.name, next.category, next.description, next.prompt, next.coverPath, JSON.stringify(next.tags),
      next.enabled ? 1 : 0, next.sort, next.updatedAt, JSON.stringify(next.content), next.id,
    )
    return next
  },
  reorder(ids: string[]): OfficialStyle[] {
    db.prepare('BEGIN').run()
    try {
      const set = db.prepare('UPDATE official_styles SET sort=?, updatedAt=? WHERE id=?')
      const at = now()
      ids.forEach((id, i) => set.run(i, at, id))
      db.prepare('COMMIT').run()
    } catch (err) {
      db.prepare('ROLLBACK').run()
      throw err
    }
    return officialStyles.list(true)
  },
  remove(id: string): OfficialStyle | null {
    const cur = officialStyles.get(id)
    if (cur) db.prepare('DELETE FROM official_styles WHERE id = ?').run(id)
    return cur
  },
}

// ---------------------------------------------------------------- 素材库

/**
 * 素材库 —— 用户主动存下来的图和片，**跟上面 assets 不是一回事**
 * （那边是角色 / 场景 / 道具 / 风格这类创作元素，理由写在 domain/types.ts 两个接口的注释里）。
 *
 * 两张表的作用域都走 `ownedBy(scope)`，跟 assets 共用同一套 —— 也就是**按人、不按片**。
 * 这是「同账户不同工程共享、但不能跨账号」这句话唯一的落地点：
 * 查询里从头到尾没有 filmId，存的时候在哪部片存的只落进 srcFilmId 当线索。
 *
 * 两张表都没有 JSON 列，但**行类型还是得单写**：node:sqlite 返回的是
 * Record<string, SQLOutputValue>，而 interface 没有隐式索引签名、断言不过去
 * （上面 AssetRow 写成 type 而不是 interface，也是这个原因）。
 * MediaAssetRow 顺带把 kind 放宽成 string —— 库里存的确实可能是任何字符串，
 * 收窄成那两个字面量是**读出来之后**的事，不是库能保证的事。
 */
type MediaFolderRow = Omit<MediaFolder, never>
type MediaAssetRow = Omit<MediaAsset, 'kind' | 'items' | 'tags'> & { kind: string; items: string | null; tags: string | null }

/*
 * 2026-10-11 把「一件素材 = 一个文件」改成「一件素材 = 一包条目」，外加标签。
 * 加两列，不迁移老数据：items 为空的老行读出来就是「只装 kind + path 那一条」的包，
 * kind / path 永远是主条目，list_media / look_at / pop media / skill.md 那几处老读法一个字不用改。
 * 判据是 PRAGMA table_info，幂等；不记 user_version（那个只留给数据迁移）。
 */
const mediaAssetColumns = new Set(
  (db.prepare('PRAGMA table_info(media_assets)').all() as { name: string }[]).map((c) => c.name),
)
if (!mediaAssetColumns.has('items')) db.exec('ALTER TABLE media_assets ADD COLUMN items TEXT')
if (!mediaAssetColumns.has('tags')) db.exec('ALTER TABLE media_assets ADD COLUMN tags TEXT')
/* 自建标签。默认那五个（角色 / 场景 / 物品 / 风格 / 音效）写在代码里不进表（isDefault） */
db.exec(`CREATE TABLE IF NOT EXISTS media_tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  ownerSub TEXT,
  createdAt INTEGER NOT NULL
)`)
db.exec('CREATE INDEX IF NOT EXISTS idx_media_tags_owner ON media_tags(ownerSub, name)')

const MEDIA_KINDS = new Set(['image', 'video', 'audio', 'text'])
const mediaKind = (k: string): MediaAsset['kind'] => (MEDIA_KINDS.has(k) ? k as MediaAsset['kind'] : 'image')

/** 一包里的主条目：第一条图片 / 视频，没有就第一条 */
export function mediaPrimary(items: MediaItem[]): MediaItem | null {
  return items.find((i) => i.kind === 'image' || i.kind === 'video') ?? items[0] ?? null
}

const parseList = <T>(raw: string | null): T[] | null => {
  if (!raw) return null
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v as T[] : null } catch { return null }
}

const toMediaAsset = (r: MediaAssetRow): MediaAsset => {
  const kind = mediaKind(r.kind)
  const items = (parseList<MediaItem>(r.items) ?? [{ kind, path: r.path, name: r.name }])
    .filter((i) => i && MEDIA_KINDS.has(i.kind))
  return { ...r, kind, items, tags: (parseList<string>(r.tags) ?? []).filter((t) => typeof t === 'string') }
}

export const mediaFolders = {
  list(scope: Scope = {}): MediaFolder[] {
    const own = ownedBy(scope)
    return db
      .prepare(
        `SELECT * FROM media_folders ${own ? `WHERE ${own}` : ''}
         ORDER BY parentId IS NOT NULL, name`,
      )
      .all(...((scope.sub ? [scope.sub] : []) as never[])) as MediaFolderRow[]
  },
  get(id: string): MediaFolder | null {
    return (db.prepare('SELECT * FROM media_folders WHERE id = ?').get(id) as MediaFolderRow) ?? null
  },
  /** 同一个人底下同名的文件夹只留一个（重名会让面包屑读不出是哪一个） */
  byName(name: string, parentId: string | null, scope: Scope = {}): MediaFolder | null {
    const own = ownedBy(scope)
    return (db
      .prepare(
        `SELECT * FROM media_folders
          WHERE name = ? AND parentId IS ?${own ? ` AND ${own}` : ''}`,
      )
      .get(name, parentId, ...(scope.sub ? [scope.sub] : [])) as MediaFolderRow) ?? null
  },
  create(input: { name: string; parentId?: string | null; ownerSub?: string | null }): MediaFolder {
    const f: MediaFolder = {
      id: randomUUID(),
      name: input.name,
      parentId: input.parentId ?? null,
      ownerSub: input.ownerSub ?? null,
      createdAt: now(),
      updatedAt: now(),
    }
    db.prepare(
      `INSERT INTO media_folders (id,name,parentId,ownerSub,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?)`,
    ).run(f.id, f.name, f.parentId, f.ownerSub, f.createdAt, f.updatedAt)
    return f
  },
  update(id: string, patch: Partial<Pick<MediaFolder, 'name' | 'parentId'>>): MediaFolder {
    const cur = mediaFolders.get(id)
    if (!cur) throw new Error(`素材文件夹 ${id} 不存在`)
    const next = { ...cur, ...patch, id: cur.id, updatedAt: now() }
    db.prepare('UPDATE media_folders SET name=?, parentId=?, updatedAt=? WHERE id=?')
      .run(next.name, next.parentId, next.updatedAt, id)
    return next
  },
  /** 里面的素材不删，folderId 上的 SET NULL 会把它们放回「待分类资产」 */
  remove(id: string) {
    db.prepare('DELETE FROM media_folders WHERE id = ?').run(id)
  },
}

/** 自建标签。默认标签不在表里（见上面建表那段） */
export const mediaTags = {
  list(scope: Scope = {}): { id: string; name: string; createdAt: number }[] {
    const own = ownedBy(scope)
    return db.prepare(`SELECT id, name, createdAt FROM media_tags ${own ? `WHERE ${own}` : ''} ORDER BY createdAt`)
      .all(...((scope.sub ? [scope.sub] : []) as never[])) as { id: string; name: string; createdAt: number }[]
  },
  create(name: string, ownerSub: string | null): { id: string; name: string; createdAt: number } {
    const t = { id: randomUUID(), name, createdAt: now() }
    db.prepare('INSERT INTO media_tags (id,name,ownerSub,createdAt) VALUES (?,?,?,?)').run(t.id, t.name, ownerSub, t.createdAt)
    return t
  },
}

export const mediaAssets = {
  /**
   * `folderId` 三档，别看混：
   * 不传 = 整个库（搜索用的就是这一档，跨文件夹搜）；
   * 传 `null` = 「待分类资产」那一堆；传 id = 那个文件夹里的。
   *
   * 默认按存进来的时间倒序 —— 刚存的在最上面。
   */
  list(
    scope: Scope = {},
    opts: { folderId?: string | null; kind?: MediaAsset['kind']; query?: string; tags?: string[]; limit?: number; offset?: number } = {},
  ): MediaAsset[] {
    const where = [ownedBy(scope)]
    const args: unknown[] = scope.sub ? [scope.sub] : []
    if (opts.folderId !== undefined) {
      where.push('folderId IS ?')
      args.push(opts.folderId)
    }
    // 按标签筛：挂了其中**任一个**就算
    if (opts.tags?.length) {
      where.push(`EXISTS (SELECT 1 FROM json_each(COALESCE(media_assets.tags, '[]')) WHERE value IN (${opts.tags.map(() => '?').join(',')}))`)
      args.push(...opts.tags)
    }
    if (opts.kind) {
      where.push('kind = ?')
      args.push(opts.kind)
    }
    if (opts.query?.trim()) {
      /* instr() avoids LIKE wildcard semantics and keeps the search index
         independent from user supplied `%`/`_` characters. The library is
         tiny compared with a model request, and this lets list_media filter
         before it serializes rows for the Agent. */
      where.push('(instr(lower(name), lower(?)) > 0 OR instr(lower(path), lower(?)) > 0)')
      args.push(opts.query.trim(), opts.query.trim())
    }
    const w = where.filter(Boolean)
    return db
      .prepare(
        `SELECT * FROM media_assets ${w.length ? `WHERE ${w.join(' AND ')}` : ''}
         ORDER BY createdAt DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...([...args, opts.limit ?? 500, opts.offset ?? 0] as never[]))
      .map((r) => toMediaAsset(r as MediaAssetRow))
  },
  /** 面板底下那行「共 N 件」用的，跟分页无关，所以单独数一次 */
  count(scope: Scope = {}, folderId?: string | null, kind?: MediaAsset['kind'], query?: string): number {
    const where = [ownedBy(scope)]
    const args: unknown[] = scope.sub ? [scope.sub] : []
    if (folderId !== undefined) {
      where.push('folderId IS ?')
      args.push(folderId)
    }
    if (kind) {
      where.push('kind = ?')
      args.push(kind)
    }
    if (query?.trim()) {
      where.push('(instr(lower(name), lower(?)) > 0 OR instr(lower(path), lower(?)) > 0)')
      args.push(query.trim(), query.trim())
    }
    const w = where.filter(Boolean)
    const r = db
      .prepare(`SELECT COUNT(*) AS n FROM media_assets ${w.length ? `WHERE ${w.join(' AND ')}` : ''}`)
      .get(...(args as never[])) as { n: number }
    return r.n
  },
  get(id: string): MediaAsset | null {
    const r = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(id) as
      MediaAssetRow | undefined
    return r ? toMediaAsset(r) : null
  },
  /**
   * 存过没有。**同一个文件存两次不该长出两行** —— 用户点第二次的时候
   * 想要的是「已经在库里了」这句话，不是一份副本（他也分不清哪份是哪份）。
   */
  byPath(path: string, scope: Scope = {}): MediaAsset | null {
    const own = ownedBy(scope)
    const r = db
      .prepare(`SELECT * FROM media_assets WHERE path = ?${own ? ` AND ${own}` : ''}`)
      .get(path, ...(scope.sub ? [scope.sub] : [])) as MediaAssetRow | undefined
    return r ? toMediaAsset(r) : null
  },
  create(
    input: Pick<MediaAsset, 'kind' | 'name' | 'path'> & Partial<MediaAsset>,
  ): MediaAsset {
    const items = input.items?.length ? input.items : [{ kind: input.kind, path: input.path, name: input.name }]
    const head = mediaPrimary(items)!
    const m: MediaAsset = {
      id: input.id ?? randomUUID(),
      kind: head.kind,
      name: input.name,
      path: head.path ?? '',
      items,
      tags: input.tags ?? [],
      folderId: input.folderId ?? null,
      srcFilmId: input.srcFilmId ?? null,
      srcNodeId: input.srcNodeId ?? null,
      ownerSub: input.ownerSub ?? null,
      createdAt: now(),
      updatedAt: now(),
    }
    db.prepare(
      `INSERT INTO media_assets (id,kind,name,path,folderId,srcFilmId,srcNodeId,ownerSub,createdAt,updatedAt,items,tags)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      m.id, m.kind, m.name, m.path, m.folderId, m.srcFilmId, m.srcNodeId, m.ownerSub,
      m.createdAt, m.updatedAt,
      // 单条目的包不写 items：跟老行长一个样，老读法看到的就是一个文件
      items.length > 1 || items[0].kind === 'text' ? JSON.stringify(items) : null,
      m.tags.length ? JSON.stringify(m.tags) : null,
    )
    return m
  },
  /** 改名 / 挪文件夹 / 换标签 / 往包里加条目。kind / path 跟着主条目走 */
  update(id: string, patch: Partial<Pick<MediaAsset, 'name' | 'folderId' | 'tags' | 'items'>>): MediaAsset {
    const cur = mediaAssets.get(id)
    if (!cur) throw new Error(`素材 ${id} 不存在`)
    const next = { ...cur, ...patch, id: cur.id, updatedAt: now() }
    const head = mediaPrimary(next.items) ?? { kind: cur.kind, path: cur.path }
    next.kind = head.kind
    next.path = head.path ?? ''
    const many = next.items.length > 1 || next.items[0]?.kind === 'text'
    db.prepare('UPDATE media_assets SET name=?, folderId=?, kind=?, path=?, items=?, tags=?, updatedAt=? WHERE id=?')
      .run(next.name, next.folderId, next.kind, next.path, many ? JSON.stringify(next.items) : null,
        next.tags.length ? JSON.stringify(next.tags) : null, next.updatedAt, id)
    return next
  },
  /**
   * **只删这一行，盘上的文件一个字节都不动。**
   * 素材库存的是路径不是副本，那个文件还是某条产物的成品、或者用户上传的原件，
   * 把它删了等于把画布上那张卡也弄花。
   */
  remove(id: string) {
    db.prepare('DELETE FROM media_assets WHERE id = ?').run(id)
  },
  /** 每个人存了几件，/account 那屏要用 */
  countByOwner(): Record<string, number> {
    const rows = db
      .prepare("SELECT COALESCE(ownerSub,'') AS k, COUNT(*) AS n FROM media_assets GROUP BY k")
      .all() as { k: string; n: number }[]
    return Object.fromEntries(rows.map((r) => [r.k, r.n]))
  },
}

// ---------------------------------------------------------------- films

/**
 * 建片时不指定模型会得到的那三个。
 *
 * 抽成常量不是为了「写死模型」—— 调用方随时能传别的，`checkModels()` 会拿网关实时清单校验。
 * 是为了让「不指定会得到什么」只有一个出处：报价接口（`POST /api/quote`）得按同一套算，
 * 两边各写一份的话，报出去的价和真跑起来的价迟早对不上。
 *
 * **这三个是兜底，不是存进影片里的值。** 影片那三列存空串 = 「跟随后台默认」，
 * 读的时候才由 `withFilmDefaults()` 现填（见那里的注释）。
 */
export const FILM_DEFAULT_MODELS = {
  imageModel: 'gemini-3-pro-image',
  draftVideoModel: 'veo-3.1-lite-generate-preview',
  finalVideoModel: 'doubao-seedance-2-0-260128',
}

// ---------------------------------------------------------------- 模型展示配置

/** 三个场景。'audio' 2026-09-22 补进来（domain/models.ts 的 Scene 上写了为什么），列本来就是 TEXT，不用迁移 */
export type ModelScene = 'video' | 'image' | 'audio'

export interface ModelPref {
  scene: ModelScene
  modelId: string
  sort: number
  nickname: string
  description: string
  hidden: boolean
  /** 'audio' = 音频卡不选模型时用它（defaultAudioModel）。'final' 是后台改口径之前的死数据，不再读 */
  defaultSlot: '' | 'image' | 'draft' | 'final' | 'audio'
  /** 资质胶囊文案。`''` = 自动推断，`'-'` = 明确不标（见建表处那段） */
  badge: string
  /** 角标文案（青色 NEW 那颗）。空 = 不画 */
  tag: string
  /** 仅认证用户可用 */
  certified: boolean
  /** 用户自己的 AI（令牌建片）没指定时用它。每个场景最多一条 */
  aiDefault: boolean
  /** 视频那条 AI 默认用哪档清晰度（`480p` 之类）。空 = 不管，跟片子 */
  aiResolution: string
  updatedAt: number
}

const prefRow = (r: Record<string, unknown>): ModelPref => ({
  scene: String(r.scene) as ModelScene,
  modelId: String(r.modelId),
  sort: Number(r.sort),
  nickname: String(r.nickname ?? ''),
  description: String(r.description ?? ''),
  hidden: Number(r.hidden) === 1,
  defaultSlot: String(r.defaultSlot ?? '') as ModelPref['defaultSlot'],
  badge: String(r.badge ?? ''),
  tag: String(r.tag ?? ''),
  certified: Number(r.certified) === 1,
  aiDefault: Number(r.aiDefault) === 1,
  aiResolution: String(r.aiResolution ?? ''),
  updatedAt: Number(r.updatedAt),
})

export const modelPrefs = {
  list(scene?: ModelScene): ModelPref[] {
    const rows = scene
      ? db.prepare('SELECT * FROM model_prefs WHERE scene = ? ORDER BY sort').all(scene)
      : db.prepare('SELECT * FROM model_prefs ORDER BY scene, sort').all()
    return (rows as Record<string, unknown>[]).map(prefRow)
  },
  /** 一次全读进来给合并层用。键是 `scene:modelId` —— 两个场景可以给同一个模型起不同的昵称 */
  map(): Map<string, ModelPref> {
    const m = new Map<string, ModelPref>()
    for (const p of modelPrefs.list()) m.set(`${p.scene}:${p.modelId}`, p)
    return m
  },
  patch(
    scene: ModelScene,
    modelId: string,
    patch: Partial<Pick<ModelPref,
      'sort' | 'nickname' | 'description' | 'hidden' | 'defaultSlot' | 'badge' | 'tag' | 'certified' | 'aiDefault' | 'aiResolution'>>,
  ): ModelPref {
    const cur = (db.prepare('SELECT * FROM model_prefs WHERE scene = ? AND modelId = ?')
      .get(scene, modelId) as Record<string, unknown> | undefined)
    const base: ModelPref = cur ? prefRow(cur) : {
      scene, modelId, sort: 9999, nickname: '', description: '', hidden: false, defaultSlot: '',
      badge: '', tag: '', certified: false, aiDefault: false, aiResolution: '', updatedAt: 0,
    }
    const next: ModelPref = { ...base, ...patch, updatedAt: now() }
    /*
     * 一个槽只能有一条。先清同槽再写，不然「换默认」会留下两条都标着 draft，
     * 而 defaults() 读的是第一条 —— 那就成了「点了没反应」。
     */
    if (next.defaultSlot) {
      db.prepare(`UPDATE model_prefs SET defaultSlot = '' WHERE defaultSlot = ? AND NOT (scene = ? AND modelId = ?)`)
        .run(next.defaultSlot, scene, modelId)
    }
    // AI 默认同理，每个场景一条（换一个就把原来那条摘掉）
    if (next.aiDefault) {
      db.prepare(`UPDATE model_prefs SET aiDefault = 0 WHERE scene = ? AND aiDefault = 1 AND modelId <> ?`)
        .run(scene, modelId)
    }
    db.prepare(`
      INSERT INTO model_prefs
        (scene, modelId, sort, nickname, description, hidden, defaultSlot, badge, tag, certified, aiDefault, aiResolution, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(scene, modelId) DO UPDATE SET
        sort = excluded.sort, nickname = excluded.nickname, description = excluded.description,
        hidden = excluded.hidden, defaultSlot = excluded.defaultSlot,
        badge = excluded.badge, tag = excluded.tag, certified = excluded.certified,
        aiDefault = excluded.aiDefault, aiResolution = excluded.aiResolution,
        updatedAt = excluded.updatedAt
    `).run(next.scene, next.modelId, next.sort, next.nickname, next.description,
      next.hidden ? 1 : 0, next.defaultSlot, next.badge, next.tag, next.certified ? 1 : 0,
      next.aiDefault ? 1 : 0, next.aiResolution, next.updatedAt)
    return next
  },
  /** 整段重排。发的是完整 id 数组而不是「上移一格」—— 两个标签页同时开着时增量会错位 */
  reorder(scene: ModelScene, ids: string[]): void {
    const tx = db.prepare('BEGIN')
    tx.run()
    try {
      ids.forEach((id, i) => {
        db.prepare(`
          INSERT INTO model_prefs (scene, modelId, sort, updatedAt) VALUES (?, ?, ?, ?)
          ON CONFLICT(scene, modelId) DO UPDATE SET sort = excluded.sort, updatedAt = excluded.updatedAt
        `).run(scene, id, i, now())
      })
      db.prepare('COMMIT').run()
    } catch (err) {
      db.prepare('ROLLBACK').run()
      throw err
    }
  },
  /** 上游清单里已经没有的 id。留着不删（上游可能只是临时抽了），后台标出来让人自己决定 */
  remove(scene: ModelScene, modelId: string): void {
    db.prepare('DELETE FROM model_prefs WHERE scene = ? AND modelId = ?').run(scene, modelId)
  },
}

// ---------------------------------------------------------------- 助手底座

/** 一位助手：稳定身份 + 对外名字 + 对内的分组/型号线路。见 agent_personas 建表处那段 */
export interface Persona {
  slot: number
  id: string
  name: string
  groupName: string
  model: string
  wire: string
  badge: string
  tag: string
  certified: boolean
  /** 这位助手那颗球（莎莎的脸，mascot.ts）的颜色，#rrggbb；空 = 前端默认 */
  color: string
  /** 那颗球的造型和各时机的形态，JSON 串；空 = 前端默认（服务端只校形状，不懂语义） */
  mascot: string
  updatedAt: number
}

/**
 * 读一次缓存起来。`agentOf()` 在列会话、拼每一轮请求的路上都要调，
 * 一次一条 SQL 谈不上慢，但一屏几十条会话就是几十条 —— 而这张表一天改不了一次。
 * 只有本进程的 `save()` 能让它失效：库是单进程独占的，没有别人在写。
 */
let personaCache: Persona[] | null = null

export const agentPersonas = {
  /** Record only this saved route's successful test; do not rewrite or migrate other sessions. */
  recordWire(id: string, model: string, groupName: string, wire: string): boolean {
    const result = db.prepare('UPDATE agent_personas SET wire = ?, updatedAt = ? WHERE id = ? AND model = ? AND groupName = ?')
      .run(wire, now(), id, model, groupName)
    personaCache = null
    return Number(result.changes) === 1
  },
  /** 空数组 = 从没在后台配过，调用方该退回 `config.llm.agents`（建表处写了为什么不预填） */
  list(): Persona[] {
    if (personaCache) return personaCache
    const rows = db.prepare('SELECT * FROM agent_personas ORDER BY slot').all() as Record<string, unknown>[]
    personaCache = rows.map((r) => ({
      slot: Number(r.slot), id: String(r.id), name: String(r.name), groupName: String(r.groupName),
      model: String(r.model), wire: String(r.wire), badge: String(r.badge ?? ''), tag: String(r.tag ?? ''),
      certified: Number(r.certified) === 1, color: String(r.color ?? ''), mascot: String(r.mascot ?? ''), updatedAt: Number(r.updatedAt),
    }))
    return personaCache
  },

  /**
   * 整表重写（发的是完整清单，理由同 modelPrefs.reorder：增量在两个标签页之间会错位）。
   *
   * **顺带把在跑的会话迁过去。** 会话里存的是型号，而 `agentOf()` 找不到型号时
   * 退回清单第一位 —— 也就是说所有者把媞米的底座一换，所有正在用媞米的会话
   * 会**悄悄变成莎莎**：名字换了、性格换了、上下文还是原来那条。
   * 所以这儿按「旧型号 → 新型号」把那些会话改过去，一位助手换了底座，
   * 跟着他的会话就跟着走。这是这次改动里唯一会动别人数据的一句，
   * 所以它和写表在同一个事务里 —— 半截提交比不提交更难查。
   *
   * 同一分组不许重复型号；同型号跨分组是两条真实线路，可以并存。
   * 身份迁移按稳定 id 做，不再让增删位次把后面人的会话搬错。
   */
  save(next: { id: string; name: string; groupName: string; model: string; wire: string; badge?: string; tag?: string; certified?: boolean; color?: string; mascot?: string }[]): Persona[] {
    const ids = next.map((a) => a.id)
    const dupId = ids.find((id, i) => ids.indexOf(id) !== i)
    if (dupId) throw new Error(`助手身份重复（${dupId}）`)
    const routes = next.map((a) => `${a.groupName}\u0000${a.model}`)
    const dupRoute = routes.find((r, i) => routes.indexOf(r) !== i)
    if (dupRoute) {
      const [groupName, model] = dupRoute.split('\u0000')
      throw new Error(`同一分组不能重复配置同一个模型（${groupName} / ${model}）`)
    }
    /*
     * **拿 agentList() 当基准，不是 list()。** 头一回在后台按保存时这张表是空的，
     * 而在跑的会话里存着的是**环境变量那份**的型号 —— 用 list() 的话 before 是空数组，
     * 一条都搬不动，于是第一次改底座正好是最容易把人搬丢的那一次。
     */
    const before = agentList()
    const at = now()
    const tx = db.prepare('BEGIN')
    tx.run()
    try {
      db.prepare('DELETE FROM agent_personas').run()
      next.forEach((a, i) => {
        db.prepare(`
          INSERT INTO agent_personas (slot, id, name, groupName, model, wire, badge, tag, certified, color, mascot, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(i, a.id, a.name, a.groupName, a.model, a.wire, a.badge ?? '', a.tag ?? '', a.certified ? 1 : 0, a.color ?? '', a.mascot ?? '', at)
      })
      let moved = 0
      const fallback = next[0] ?? {
        model: config.llm.model,
        groupName: config.llm.agentGroup,
      }
      const beforeDefault = before[0]
      /* 空 model 的老会话跟默认助手走。默认路由变了，它们也必须丢掉上一底座的
         窗口实测值，否则下一发会按旧窗口压缩。 */
      if (!beforeDefault || beforeDefault.model !== fallback.model || beforeDefault.groupName !== fallback.groupName) {
        db.prepare(`UPDATE agent_sessions SET ctxWindow = 0, ctxTokens = 0 WHERE model = ''`).run()
      }

      // 先按旧路由快照具体会话 id，再逐 id 更新。直接按 model/group 更新会在两位
      // 助手交换底座时级联：第一轮 A→B 后，第二轮 B→A 会把刚搬过的 A 再搬一次。
      const migrations = before.flatMap((old) => {
        const to = next.find((a) => a.id === old.id) ?? fallback
        return (to.model === old.model && to.groupName === old.groupName) ? [] : [{ old, to }]
      })
      const pending = migrations.flatMap(({ old, to }) => {
        const rows = db.prepare('SELECT id FROM agent_sessions WHERE model = ? AND groupName = ?')
          .all(old.model, old.groupName) as { id: string }[]
        return rows.map((row) => ({ id: row.id, to }))
      })
      for (const { id, to } of pending) {
        const result = db.prepare(`
          UPDATE agent_sessions SET model = ?, groupName = ?, ctxWindow = 0, ctxTokens = 0
          WHERE id = ?
        `).run(to.model, to.groupName, id)
        moved += Number(result.changes ?? 0)
      }
      /* 还可能有清单里从未出现过的历史型号（例如中转下架后重启过几次）。
         agentOf() 会把它们当默认助手，但保留旧型号和窗口会让上下文继续沿用错误
         的线路；统一迁到当前默认路由并清掉测量值。 */
      const knownRoutes = new Set([
        ...next.map((a) => `${a.groupName}\u0000${a.model}`),
        `${fallback.groupName}\u0000${fallback.model}`,
      ])
      const orphanRows = db.prepare("SELECT id, model, groupName FROM agent_sessions WHERE model <> ''")
        .all() as { id: string; model: string; groupName: string }[]
      for (const row of orphanRows) {
        if (knownRoutes.has(`${row.groupName}\u0000${row.model}`)) continue
        const result = db.prepare(`
          UPDATE agent_sessions SET model = ?, groupName = ?, ctxWindow = 0, ctxTokens = 0
          WHERE id = ?
        `).run(fallback.model, fallback.groupName, row.id)
        moved += Number(result.changes ?? 0)
      }
      db.prepare('COMMIT').run()
      if (moved) console.log(`[db] 助手换底座：${moved} 条会话跟着搬过去了`)
    } catch (err) {
      db.prepare('ROLLBACK').run()
      throw err
    }
    personaCache = null
    return agentPersonas.list()
  },
}

/**
 * **当前生效的助手清单。** 后台配过就听库里的，没配过退回 `LLM_AGENTS`。
 * 所有想知道「现在有哪几位、各自跑什么底座」的地方都该走这儿，
 * 别再直接读 `config.llm.agents` —— 那是种子，不是现值。
 */
export function agentList(): { id: string; name: string; groupName: string; model: string; wire: string; badge: string; tag: string; certified: boolean; color: string; mascot: string }[] {
  const rows = agentPersonas.list()
  const list = rows.length
    ? rows.map((r) => ({ id: r.id, name: r.name, groupName: r.groupName, model: r.model, wire: r.wire, badge: r.badge, tag: r.tag, certified: r.certified, color: r.color, mascot: r.mascot }))
    : config.llm.agents.map((r, i) => ({
      id: `env-${i}`, name: r.name, groupName: config.llm.agentGroup, model: r.model, wire: '', badge: '', tag: '', certified: false, color: '', mascot: '',
    }))
  if (channelOf('llm') !== 'popxtv') return list
  const models = cachedSourceModels()
  return list.map((r) => ({ ...r, model: matchSourceModel(models, r.model) ?? (!rows.length && !process.env.LLM_AGENTS ? sourceDefaultModel('chat') : null) ?? r.model, groupName: config.llm.agentGroup, wire: '' }))
}

/**
 * 提示词扩写这一发实际打给谁。
 *
 * 三档兜底：`LLM_EXPAND_MODEL` 显式指定 → 助手表第一位（当前的莎莎）→ 全站默认底座。
 * 中间那档是重点：用户给莎莎换底座时这颗钮自动跟着换，
 * 不用记得回来改第二处 —— 也就不会出现「换完发现 ✎ 还在用老模型」。
 *
 * **2026-09-02 从 `config.ts` 搬到这儿**：助手清单挪进库之后，这个函数要读库才算得对，
 * 而 `config.ts` 不能 import 数据层（数据层自己就 import config，会成环）。
 * 搬过来只换了取清单那一句，三档兜底一个字没动。
 */
export const expandModel = (): string =>
  config.llm.expandModel || agentList()[0]?.model || config.llm.model

/**
 * 建片时不指定模型会得到的那三个 —— 后台配过就听后台的，没配过退回常量。
 *
 * **不校验这三个 id 还在不在**：这是同步函数，问网关是异步的。配的时候只能从活清单里挑，
 * 之后上游把它撤了的话，`checkModels()` 会在建片那一步照旧报出来，和今天一样。
 */
export function defaultModels(): typeof FILM_DEFAULT_MODELS {
  const out = { ...FILM_DEFAULT_MODELS }
  for (const p of modelPrefs.list()) {
    if (p.hidden || !p.defaultSlot) continue
    if (p.defaultSlot === 'image') out.imageModel = p.modelId
    /*
     * 视频只有**一个**默认，草稿和成片都用它。后台那颗「默认」写的就是这个槽。
     * 不再读 'final'：那一槽只可能是后台改口径之前留下的死数据
     * （生产库里 2026-09-01 就有一行），读了等于让一个界面上看不见的值在背后生效。
     * 想给成片单配一个模型，走 pop film set --final-model（那是影片自己的字段）。
     */
    if (p.defaultSlot === 'draft') { out.draftVideoModel = p.modelId; out.finalVideoModel = p.modelId }
  }
  return out
}

/**
 * **用户自己的 AI**（令牌那一路）没指定时用的模型和清晰度 —— 后台「模型」页那颗「AI 默认」。
 *
 * 2026-10-07 用户拍板：用户的 AI 默认用 gpt-image-2.5-flare + Seedance 2.5（官方 ark）480p，
 * 只对令牌建的片，网页和画布 Agent 照旧跟 defaultModels()。是默认不是强制：用户点名了别的照办。
 * 配在后台、不写进代码：上游 2026-09-01 一天改过四个 id，写死的那天就是 400。
 *
 * 停用的、仅认证用户的都不算 —— 前者谁都调不动，后者会让没认证的人建出一部跑不动的片。
 * 哪一项没配就回 undefined，调用方不填，等于照旧跟后台默认。
 */
export function aiDefaults(): { imageModel?: string; videoModel?: string; resolution?: string } {
  const ok = (p: ModelPref) => p.aiDefault && !p.hidden && !p.certified
  const image = modelPrefs.list('image').find(ok)
  const video = modelPrefs.list('video').find(ok)
  return {
    imageModel: image?.modelId,
    videoModel: video?.modelId,
    resolution: video?.aiResolution || undefined,
  }
}

/**
 * 音频卡不选模型时用哪个：后台「模型 → 音频」那颗「默认」写的槽。
 * **没配就回 null**，调用方回落到网关报的 `modelDefault`（`/v1/audio/models` 的 default，今天是 music-3.0）——
 * 不像图片 / 视频那样有 FILM_DEFAULT_MODELS 兜底，音频模型 2026-09-21 才上，没有「当时冻进去的值」可退。
 * 三处读它：画布 node-specs 的 audioModelDefault、`/api/models` 的 isDefault、run.ts 的 runAudio。
 * hidden 那一判只是保险：PATCH 那条闸在停用时已经把 defaultSlot 清掉了。
 */
export function defaultAudioModel(): string | null {
  const p = modelPrefs.list('audio').find((x) => x.defaultSlot === 'audio' && !x.hidden)
  return p ? p.modelId : null
}

// ---------------------------------------------------------------- 文件夹

/**
 * 文件夹只有一层，所以这一整套都很短 —— 没有树、没有路径、没有「移动文件夹」。
 * 理由写在 `domain/types.ts` 的 `Folder` 上。
 */
export const folders = {
  list(scope: Scope = {}): Folder[] {
    const own = ownedBy(scope)
    return db
      .prepare(`SELECT * FROM folders ${own ? `WHERE ${own}` : ''} ORDER BY createdAt DESC`)
      .all(...(scope.sub ? [scope.sub] : [])) as unknown as Folder[]
  },
  get(id: string): Folder | null {
    return (db.prepare('SELECT * FROM folders WHERE id = ?').get(id) as Folder | undefined) ?? null
  },
  /**
   * 重名**不拦**，只用来给新建时挑名字。
   *
   * 点一次「新建文件夹」就多一个「未命名文件夹」，连点两次是两个同名的。
   * 不拦：文件夹是给人自己分类的，
   * 拦了反而要在那个「不弹框、直接建」的路径上凭空长出一个错误提示。
   */
  byName(name: string, scope: Scope = {}): Folder | null {
    const own = ownedBy(scope)
    return (db
      .prepare(`SELECT * FROM folders WHERE name = ?${own ? ` AND ${own}` : ''}`)
      .get(name, ...(scope.sub ? [scope.sub] : [])) as Folder | undefined) ?? null
  },
  create(input: Partial<Folder> & { name: string }): Folder {
    const f: Folder = {
      id: input.id ?? randomUUID(),
      name: input.name,
      cover: input.cover ?? null,
      ownerSub: input.ownerSub ?? null,
      createdAt: now(),
      updatedAt: now(),
    }
    db.prepare('INSERT INTO folders (id,name,cover,ownerSub,createdAt,updatedAt) VALUES (?,?,?,?,?,?)')
      .run(f.id, f.name, f.cover, f.ownerSub, f.createdAt, f.updatedAt)
    return f
  },
  update(id: string, patch: Partial<Folder>): Folder {
    const cur = folders.get(id)
    if (!cur) throw new Error(`文件夹 ${id} 不存在`)
    const n = { ...cur, ...patch, id: cur.id, updatedAt: now() }
    db.prepare('UPDATE folders SET name=?, cover=?, updatedAt=? WHERE id=?')
      .run(n.name, n.cover, n.updatedAt, id)
    return n
  },
  /** 里面有几部片。项目页要在卡上显示「N 个项目」，删之前也要拿它算清楚删掉多少。**删掉的不算** */
  countFilms(id: string): number {
    return (db.prepare('SELECT COUNT(*) n FROM films WHERE folderId = ? AND deletedAt = 0')
      .get(id) as { n: number }).n
  },
  /**
   * 删文件夹。**`films` 传进来的那几部会被一起删掉**。
   *
   * 谁被删由调用方决定而不是这里现查：路由要先对每一部跑 `isFilmRunning`，
   * 有在跑的就整单拒绝。放在一个事务里，是为了不出现「删了三部，第四部炸了」的半截状态。
   */
  remove(id: string, filmIds: string[] = [], by?: string | null) {
    db.exec('BEGIN')
    try {
      // 跟单删一部片同一条口径：盖戳，不 DELETE（`films.remove` 上面那段）
      const del = db.prepare('UPDATE films SET deletedAt = ?, deletedBy = ? WHERE id = ? AND deletedAt = 0')
      const t = now()
      for (const f of filmIds) del.run(t, by ?? null, f)
      db.prepare('DELETE FROM folders WHERE id = ?').run(id)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  },
}

// ---------------------------------------------------------------- 影片

/**
 * 把「空串 = 跟随后台默认」现填成真模型 id。**所有读影片的路径都要过这里。**
 *
 * 2026-09-01 修的 bug：后台选了默认模型，新建的素材卡照旧用老模型。
 * 根因是建片那一刻把 `defaultModels()` 的结果**冻进了 films 三列**，
 * 而卡片没自己选模型时是回退到 `film.imageModel` 的（`domain/run.ts:720`）——
 * 于是后台那颗默认只对「改完之后新建的片」有效，对已有的片一辈子不生效。
 * 生产库里 68 部片有 52 部原样带着硬编码常量，也就是说这三列从来没人真的选过。
 *
 * 现在冻的只有**明确选过**的（CLI `pop film set --image-model` / Agent `update_film`），
 * 没选过的存空串，每次读都现问后台。代价是读影片要多一次 `model_prefs` 查询，
 * 所以列表路径只算一次、整批填（别在 map 里逐行调 `defaultModels()`，那是 68 次查询）。
 */
function withFilmDefaults<T extends Film | null>(row: T): T
function withFilmDefaults(rows: Film[]): Film[]
function withFilmDefaults(x: Film | Film[] | null): Film | Film[] | null {
  if (!x) return x
  const dm = defaultModels()
  const fill = (f: Film): Film => ({
    ...f,
    imageModel: f.imageModel || dm.imageModel,
    draftVideoModel: f.draftVideoModel || dm.draftVideoModel,
    finalVideoModel: f.finalVideoModel || dm.finalVideoModel,
  })
  return Array.isArray(x) ? x.map(fill) : fill(x)
}

export const films = {
  /**
   * 作用域规则见 `Scope`；不传 = 不过滤（CLI 走这条）。
   * **删掉的片子默认不在里面** —— 要回收站那一档得显式给 `deleted: 'only'`。
   *
   * 回收站按 `deletedAt` 排：那一屏问的是「最近谁删了什么」，
   * 而 `updatedAt` 是内容最后一次改动的时刻，删这个动作不写它。
   */
  list(scope: Scope = {}): Film[] {
    const where = [ownedBy(scope), notDeleted(scope)].filter(Boolean)
    return withFilmDefaults(db
      .prepare(`SELECT * FROM films ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY ${scope.deleted === 'only' ? 'deletedAt' : 'updatedAt'} DESC`)
      .all(...(scope.sub ? [scope.sub] : [])) as unknown as Film[])
  },
  /** 某个文件夹里的片子。`null` = 还没归档的那些（项目页根目录列的就是它） */
  inFolder(folderId: string | null, scope: Scope = {}): Film[] {
    const where = [
      folderId === null ? 'folderId IS NULL' : 'folderId = ?',
      ownedBy(scope),
      notDeleted(scope),
    ].filter(Boolean)
    const args = [...(folderId === null ? [] : [folderId]), ...(scope.sub ? [scope.sub] : [])]
    return withFilmDefaults(db
      .prepare(`SELECT * FROM films WHERE ${where.join(' AND ')} ORDER BY updatedAt DESC`)
      .all(...(args as never[])) as unknown as Film[])
  },
  /** 每个人名下几部片，口径同 `assets.countByOwner`。**删掉的不算** —— 成员表那一栏问的是「他手上有几部」 */
  countByOwner(): Record<string, number> {
    const rows = db
      .prepare("SELECT COALESCE(ownerSub,'') AS k, COUNT(*) AS n FROM films WHERE deletedAt = 0 GROUP BY k")
      .all() as { k: string; n: number }[]
    return Object.fromEntries(rows.map((r) => [r.k, r.n]))
  },
  /** 回收站那一栏：每个人删掉过几部。只有后台看得到，所以不进 `countByOwner` */
  deletedCountByOwner(): Record<string, number> {
    const rows = db
      .prepare("SELECT COALESCE(ownerSub,'') AS k, COUNT(*) AS n FROM films WHERE deletedAt > 0 GROUP BY k")
      .all() as { k: string; n: number }[]
    return Object.fromEntries(rows.map((r) => [r.k, r.n]))
  },
  /**
   * 按 id 读一行。**它不过删除态** —— 删掉的片子照样读得出来。
   *
   * 故意的：内部机器（`run.ts` / `graph.ts` / `pipeline`）全靠这一条把 filmId 换成画幅、
   * 模型、主人，让它开始返回 null 等于给每一条产物路径凭空加一种失败。
   * 「谁能看见删掉的片子」是**门口**的事，判在 `films.resolve` 和 server 的 `myFilm` 上。
   */
  get(id: string): Film | null {
    return withFilmDefaults(films.raw(id))
  },
  /**
   * 原样读，空串不填。**只有 `update` 的写回路径能用它** ——
   * 别处拿到空串会当成「没配模型」，而那正是要现填的那一档。
   *
   * 有它是因为 `update` 是「整行读出来、盖上补丁、整行写回去」：
   * 走 `get` 的话，改一次片名就把当时算出来的默认模型冻进库里，
   * 这个 bug 会以「改过名的片不跟随默认」的形状原地复活。
   */
  raw(id: string): Film | null {
    return (db.prepare('SELECT * FROM films WHERE id = ?').get(id) as Film | undefined) ?? null
  },
  /**
   * 限定作用域再按片名找 —— 两个人各有一部《雨夜》是合法的，不限定就会串台。
   *
   * 删掉的那部也不认：删完再建一部同名的是合法的（他那边看不见旧的），
   * 而那时按名字找到的必须是新的这一部。
   */
  byTitle(title: string, scope: Scope = {}): Film | null {
    const where = ['title = ?', ownedBy(scope), notDeleted(scope)].filter(Boolean)
    return withFilmDefaults((db
      .prepare(`SELECT * FROM films WHERE ${where.join(' AND ')}`)
      .get(title, ...(scope.sub ? [scope.sub] : [])) as Film | undefined) ?? null)
  },
  /**
   * 传 id 或标题都能解析到影片，CLI 和 Claude 用起来更自然。
   *
   * **id 那一支也过删除态**（`get` 自己不过，见它上面那段）：
   * 这一条是三个入口共同的门，删掉的片子在门后面就该找不到了 ——
   * 不判的话，用户揣着旧 id 还能把删掉的工程打开，「他自己看不见」就没落地。
   */
  resolve(idOrTitle: string, scope: Scope = {}): Film | null {
    const byId = films.get(idOrTitle)
    if (byId) return inScope(byId, scope) ? byId : null
    return films.byTitle(idOrTitle, scope)
  },
  create(input: Partial<Film> & { title: string }): Film {
    /*
     * 模型三列**不填默认**，留空串 = 「跟随后台默认」（见 withFilmDefaults）。
     * 这里曾经写 `input.imageModel ?? dm.imageModel`，那一句就是
     * 「后台改了默认，已有的片不跟随」的来源 —— 冻在库里的值没人看得见、也没界面能改。
     * 只有调用方**明确传了**才落值：CLI `pop film set --image-model`、Agent `update_film`、
     * 以及 share 导入（分享出去的片该按原来的模型复现）。
     */
    const f: Film = {
      id: input.id ?? randomUUID(),
      title: input.title,
      logline: input.logline ?? '',
      aspectRatio: input.aspectRatio ?? '16:9',
      imageQuality: input.imageQuality ?? '2K',
      resolution: input.resolution ?? '1080p',
      imageModel: input.imageModel ?? '',
      draftVideoModel: input.draftVideoModel ?? '',
      finalVideoModel: input.finalVideoModel ?? '',
      styleAssetId: input.styleAssetId ?? null,
      folderId: input.folderId ?? null,
      cover: input.cover ?? null,
      progressCursor: input.progressCursor ?? '',
      ownerSub: input.ownerSub ?? null,
      // 建出来的片子当然是活的。这两列不进 INSERT，让库里的默认值说话
      deletedAt: 0,
      deletedBy: null,
      createdAt: now(),
      updatedAt: now(),
    }
    db.prepare(
      `INSERT INTO films (id,title,logline,aspectRatio,imageQuality,resolution,imageModel,
        draftVideoModel,finalVideoModel,styleAssetId,folderId,cover,progressCursor,ownerSub,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      f.id, f.title, f.logline, f.aspectRatio, f.imageQuality, f.resolution, f.imageModel,
      f.draftVideoModel, f.finalVideoModel, f.styleAssetId, f.folderId, f.cover, f.progressCursor,
      f.ownerSub, f.createdAt, f.updatedAt,
    )
    /* 建片就配一张画布。**不留给 canvases.defaultId 现建** ——
     * 那样一部还没有任何节点的新片在下拉里是空的，用户点进去看到「没有画布」，
     * 而他实际上有一张白画布可以画。这里建了，那个兜底就只兜真的意外。 */
    canvases.create(f.id, '画布 1')
    touchFilmActivity(f.id, 'created')
    /* 返回值要现填 —— 调用方（建完就报价、建完就打印）拿到空串会当成「没有模型」 */
    return withFilmDefaults(f)
  },
  /**
   * 只写封面，**不碰 updatedAt**（2026-10-12）。后台列工程时给没封面的片自动挑一张，原来走 update，
   * 于是管理员列一次全站，所有片的「最近更新」都成了那一刻
   */
  setCover(id: string, cover: string | null) {
    db.prepare('UPDATE films SET cover = ? WHERE id = ?').run(cover, id)
  },
  /** 补丁里没提的列**原样保留**（含空串那档），所以底子是 `raw` 不是 `get` —— 见 `films.raw` */
  update(id: string, patch: Partial<Film>): Film {
    const cur = films.raw(id)
    if (!cur) throw new Error(`影片 ${id} 不存在`)
    const n = { ...cur, ...patch, id: cur.id, updatedAt: now() }
    db.prepare(
      `UPDATE films SET title=?,logline=?,aspectRatio=?,imageQuality=?,resolution=?,imageModel=?,
        draftVideoModel=?,finalVideoModel=?,styleAssetId=?,folderId=?,cover=?,progressCursor=?,
        updatedAt=? WHERE id=?`,
    ).run(
      n.title, n.logline, n.aspectRatio, n.imageQuality, n.resolution, n.imageModel,
      n.draftVideoModel, n.finalVideoModel, n.styleAssetId, n.folderId, n.cover, n.progressCursor,
      n.updatedAt, id,
    )
    return withFilmDefaults(n)
  },
  /**
   * 删片 —— **软删**：盖个 `deletedAt` 戳，行和它底下的分镜、节点、边、产物记录一个都不动。
   *
   * 用户那边的效果和真删一样（列表里没有了、按 id 也打不开，见 `resolve`），
   * 差别在后台：这一部连同全部历史留着，管理员在回收站里看得到（`list({ deleted: 'only' })`）。
   *
   * `by` 是**按下删除的人**，不是片主。`AND deletedAt = 0` 让重复删不改戳：
   * 第一次删的时刻才是有意义的那个数。
   */
  remove(id: string, by?: string | null) {
    db.prepare('UPDATE films SET deletedAt = ?, deletedBy = ? WHERE id = ? AND deletedAt = 0')
      .run(now(), by ?? null, id)
  },
  /**
   * 恢复 —— 软删的逆动作，**只有超管按得动**（用户 2026-09-02 拍板：
   * 「后台超管 具备恢复能力，而不是帮用户恢复」）。
   * 抹掉两个戳，片子就回到**片主自己**的账号里；分镜、节点、边、产物一个不动 ——
   * 它们从头到尾就没动过，这也正是当初非软删不可的理由。
   *
   * 三件不显然的事，都是「删掉之后世界还在往前走」带来的：
   *
   * 1. **重名要现改**。删完片主可以再建一部同名的（`byTitle` 过删除态，见它上面那段），
   *    原样恢复回去就是同一个账号里两部《XX》—— 而 CLI、技能、莎莎全按名字找片，
   *    两部同名等于从此随机开错一部。撞上就缀「（恢复）」，缀到不撞为止，
   *    新名字回给调用方**让它说出来** —— 悄悄改名比撞名更难查。
   * 2. **不碰 `updatedAt`**。恢复不是内容改动，而影片墙按 `updatedAt` 排：
   *    回到它原来的位置才是「恢复」，插到最前面是假装它刚被人改过。
   * 3. **文件夹不用管**。`films.folderId` 上是 ON DELETE SET NULL，
   *    跟着文件夹一起被删的那些，删文件夹那一刻就已经置空了，恢复出来落在根目录。
   *
   * 返回 `null` = 这一行不存在，或者它本来就活着（重复按恢复不该报错，但也不该假装做了事）。
   */
  restore(id: string): { film: Film; renamedFrom: string | null } | null {
    const cur = films.raw(id)
    if (!cur || cur.deletedAt === 0) return null
    const owner = cur.ownerSub ?? ''
    const taken = db.prepare(
      "SELECT 1 FROM films WHERE deletedAt = 0 AND title = ? AND COALESCE(ownerSub,'') = ? LIMIT 1")
    let title = cur.title
    for (let n = 1; taken.get(title, owner); n++) title = `${cur.title}（恢复${n > 1 ? ' ' + n : ''}）`
    db.prepare('UPDATE films SET deletedAt = 0, deletedBy = NULL, title = ? WHERE id = ?').run(title, id)
    return {
      film: withFilmDefaults({ ...cur, title, deletedAt: 0, deletedBy: null }),
      renamedFrom: title === cur.title ? null : cur.title,
    }
  },
  /**
   * 真删，分镜 / 节点 / 边 / 产物行跟着级联走。**只有「这一行本来就不该存在」时才用** ——
   * 现在唯一的调用方是 `share.ts` 导入失败时的回滚（片子行是在事务外建的，
   * 回滚带不走它，留一部空片在人家项目页上比报错还费解）。
   * 用户删工程走的是上面那条软删，不要拿这条去实现它。
   */
  purge(id: string) {
    db.prepare('DELETE FROM films WHERE id = ?').run(id)
  },
}

// ---------------------------------------------------------------- shots

/** 存成 JSON 文本的那几列。列进来的都会自动 `JSON.stringify` / `JSON.parse`，别再各写一遍 */
const SHOT_JSON = [
  'characterIds', 'propIds', 'plotDescriptionEntityRefs',
  'finalImagePromptEntityRefs', 'finalVideoPromptEntityRefs', 'dialogueLines',
] as const

type ShotRow = Omit<Shot, (typeof SHOT_JSON)[number]> & Record<(typeof SHOT_JSON)[number], string>

const toShot = (r: ShotRow): Shot => {
  const out = { ...r } as unknown as Shot
  for (const k of SHOT_JSON) (out[k] as unknown) = json<unknown[]>(r[k], [])
  return out
}

/**
 * 一行一列，**顺序无关**。
 *
 * 原来这里是一份字段名数组配两处按位置写死的 `run()` 实参，
 * 边上留着一句「改这里必须同步改下面两处」—— 那不是文档，那是个等着被踩的雷：
 * 这一轮要加 11 列，按位置对 29 个实参，错一个就是把台词写进哈希列，而类型检查一声不吭。
 * 现在从这张表现算出列名和实参，两处 `run()` 都没有手写实参了。
 */
const SHOT_FIELDS = [
  'shotNumber', 'durationSeconds', 'plotDescription', 'shotSize', 'cameraAngle',
  'cameraMovement', 'characterAction', 'emotion', 'sceneTags', 'lightingAndAtmosphere',
  'audioEffects', 'dialogue', 'characterIds', 'locationId', 'propIds', 'referenceImage',
  'imagePrompt', 'motionPrompt', 'imageToVideoMotionPrompt', 'plotDescriptionEntityRefs',
  'finalImagePromptEntityRefs', 'finalVideoPromptEntityRefs', 'dialogueLines', 'voiceover',
  'propTags', 'textHash', 'payloadHash', 'imagePromptState', 'videoPromptState',
  'promptMode', 'composeHash', 'composeOutHash',
] as const

const isJsonCol = (f: string): f is (typeof SHOT_JSON)[number] =>
  (SHOT_JSON as readonly string[]).includes(f)

/** 按 `SHOT_FIELDS` 的顺序把一行摊平成绑定参数，JSON 列顺手序列化 */
const shotBinds = (s: Shot): (string | number | null)[] =>
  SHOT_FIELDS.map((f) => (isJsonCol(f) ? JSON.stringify(s[f]) : (s[f] as string | number | null)))

export const shots = {
  list(filmId: string): Shot[] {
    const rows = db
      .prepare('SELECT * FROM shots WHERE filmId = ? ORDER BY shotNumber')
      .all(filmId) as ShotRow[]
    return rows.map(toShot)
  },
  get(id: string): Shot | null {
    const r = db.prepare('SELECT * FROM shots WHERE id = ?').get(id) as ShotRow | undefined
    return r ? toShot(r) : null
  },
  /** 在影片内按镜号找，Claude 和 CLI 说「第 7 镜」时用 */
  byNumber(filmId: string, shotNumber: number): Shot | null {
    const r = db
      .prepare('SELECT * FROM shots WHERE filmId = ? AND shotNumber = ?')
      .get(filmId, shotNumber) as ShotRow | undefined
    return r ? toShot(r) : null
  },
  /**
   * 建一镜。
   *
   * **没写时长就是 0（未定），不要兜成 5。** 这是 2026-08-18 才拆掉的一条写死规则：
   * 原来这儿是 `?? 5`，于是任何不填时长的入口（AI 写分镜、加一镜、整表写入）
   * 出来的片子都是一镜五秒 —— 生产库里 143 行分镜有 60 行是 5，
   * 而所有由 Agent 写出来的片子**整片每一镜都是 5**，只有拉片切出来的才有变化。
   * 那个 5 没有依据 —— 一镜几秒是**内容**说的，不是数据库说的。
   *
   * 0 往下走会被 `gateway/params.ts` 的 videoSecs 接住，换成这个模型自己的默认档，
   * 所以「不定」不会变成「零秒下单」，也不会凭空多花钱。
   */
  create(filmId: string, input: Partial<Shot>): Shot {
    const maxRow = db
      .prepare('SELECT COALESCE(MAX(shotNumber),0) AS n FROM shots WHERE filmId = ?')
      .get(filmId) as { n: number }
    const s = restate({
      id: input.id ?? randomUUID(),
      filmId,
      shotNumber: input.shotNumber ?? maxRow.n + 1,
      durationSeconds: input.durationSeconds ?? 0,
      plotDescription: input.plotDescription ?? '',
      shotSize: input.shotSize ?? '',
      cameraAngle: input.cameraAngle ?? '',
      cameraMovement: input.cameraMovement ?? '',
      characterAction: input.characterAction ?? '',
      emotion: input.emotion ?? '',
      sceneTags: input.sceneTags ?? '',
      lightingAndAtmosphere: input.lightingAndAtmosphere ?? '',
      audioEffects: input.audioEffects ?? '',
      dialogue: input.dialogue ?? '',
      characterIds: input.characterIds ?? [],
      locationId: input.locationId ?? null,
      propIds: input.propIds ?? [],
      referenceImage: input.referenceImage ?? null,
      imagePrompt: input.imagePrompt ?? '',
      motionPrompt: input.motionPrompt ?? '',
      imageToVideoMotionPrompt: input.imageToVideoMotionPrompt ?? '',
      plotDescriptionEntityRefs: input.plotDescriptionEntityRefs ?? [],
      finalImagePromptEntityRefs: input.finalImagePromptEntityRefs ?? [],
      finalVideoPromptEntityRefs: input.finalVideoPromptEntityRefs ?? [],
      dialogueLines: input.dialogueLines ?? [],
      voiceover: input.voiceover ?? '',
      propTags: input.propTags ?? '',
      // 新建的行从没同步过，两个哈希都是空的 —— `restate` 会把状态算成 none
      textHash: input.textHash ?? '',
      payloadHash: input.payloadHash ?? '',
      imagePromptState: 'none',
      videoPromptState: 'none',
      // 新建的行还没跑过合成，躺的是「料」不是「成品」
      promptMode: input.promptMode ?? 'assemble',
      // 同上：没跑过合成，也就没有「上次合成时的输入」可记
      composeHash: input.composeHash ?? '',
      composeOutHash: input.composeOutHash ?? '',
      createdAt: now(),
      updatedAt: now(),
    })
    db.prepare(
      `INSERT INTO shots (id,filmId,${SHOT_FIELDS.join(',')},createdAt,updatedAt)
       VALUES (${new Array(SHOT_FIELDS.length + 4).fill('?').join(',')})`,
    ).run(s.id, s.filmId, ...shotBinds(s), s.createdAt, s.updatedAt)
    return s
  },
  update(id: string, patch: Partial<Shot>): Shot {
    const cur = shots.get(id)
    if (!cur) throw new Error(`镜头 ${id} 不存在`)
    // 两个状态不收调用方的：它们是从内容算出来的结论，不是可以随手填的字段
    const n = restate({
      ...cur, ...patch,
      id: cur.id, filmId: cur.filmId,
      imagePromptState: cur.imagePromptState, videoPromptState: cur.videoPromptState,
      updatedAt: now(),
    })
    db.prepare(
      `UPDATE shots SET ${SHOT_FIELDS.map((f) => `${f}=?`).join(',')}, updatedAt=? WHERE id=?`,
    ).run(...shotBinds(n), n.updatedAt, id)
    return n
  },
  /**
   * 产物跑出来了，把这一刻盖成「已同步」。
   * 单拎一个方法而不是让调用方自己算哈希 —— 算错了不会报错，只会安静地一直标脏。
   */
  markSynced(id: string, side: 'image' | 'video'): Shot | null {
    const cur = shots.get(id)
    if (!cur) return null
    const n = stampSynced(cur, side)
    return shots.update(id, { textHash: n.textHash, payloadHash: n.payloadHash })
  },
  remove(id: string) {
    db.prepare('DELETE FROM shots WHERE id = ?').run(id)
  },
  /** 删除或插入后重排镜号，保证连续 */
  renumber(filmId: string) {
    const rows = db
      .prepare('SELECT id FROM shots WHERE filmId = ? ORDER BY shotNumber')
      .all(filmId) as { id: string }[]
    const stmt = db.prepare('UPDATE shots SET shotNumber = ? WHERE id = ?')
    rows.forEach((r, i) => stmt.run(i + 1, r.id))
  },
}

// ---------------------------------------------------------------- 身份

export interface User {
  sub: string
  username: string
  /** **显示名**：昵称优先，没设就是 PopX 账号资料里的名字（asUser 换算的，库里 name 列存的是后者） */
  name: string
  /** PopX 账号资料里的名字（登录时刷新）。后台要能同时看到「原账号名 / 昵称 / 备注」 */
  accountName: string
  /** 用户自己在账号面板里改的昵称，空串 = 没设 */
  nickname: string
  picture: string
  role: 'owner' | 'member'
  credits: number
  /** 每日花费上限，**0 = 不限**（默认）。令牌泄漏时这是损失的封顶 */
  dailyCap: number
  /** 看过欢迎页的时刻，0 = 还没看过 */
  welcomedAt: number
  /** 所有者自己在 PopX 控制台看到的剩余点数，0 = 还没报过。为什么只能靠报，见建表那段 */
  popxBaseline: number
  /** 上一句那个数是什么时候报的。剩余 = 基准 − 这一刻之后我们记下的花费 */
  popxBaselineAt: number
  /**
   * 钱从哪儿出。**跟 `role` 是两件事**，别拿 role 判钱（理由见建列那段）。
   * `popx` = 花部署绑定的 PopX 账户，不扣内部余额、不受余额闸管、没有充值这件事；
   * `credits` = 跟普通成员一样走内部余额。所有者可以是 `credits`
   * （他要看见用户看见的界面），那本余额对他是**配额不是钱** ——
   * 真金白银照旧从 PopX 账户出，内部这本账只是他给自己上的一道闸。
   */
  billing: 'popx' | 'credits'
  createdAt: number
  lastLoginAt: number
}

const SESSION_DAYS = 30

/** 库里那一行 → User：name 换成昵称优先，原名挪进 accountName（为什么这么做见 nickname 那段迁移） */
const asUser = (r: Record<string, unknown> | undefined): User | null => {
  if (!r) return null
  const nickname = String(r.nickname ?? '')
  return { ...(r as unknown as User), nickname, accountName: String(r.name ?? ''), name: nickname || String(r.name ?? '') }
}

export const users = {
  get(sub: string): User | null {
    return asUser(db.prepare('SELECT * FROM users WHERE sub = ?').get(sub) as Record<string, unknown> | undefined)
  },
  list(): User[] {
    return (db.prepare('SELECT * FROM users ORDER BY lastLoginAt DESC').all() as Record<string, unknown>[]).map((r) => asUser(r)!)
  },
  owner(): User | null {
    return asUser(db.prepare(`SELECT * FROM users WHERE role='owner' LIMIT 1`).get() as Record<string, unknown> | undefined)
  },
  /** 改昵称。空串 = 清掉，退回账号名。校验在调用方（server.ts 的 PUT /api/me/nickname） */
  setNickname(sub: string, nickname: string): User | null {
    db.prepare('UPDATE users SET nickname = ? WHERE sub = ?').run(nickname, sub)
    return users.get(sub)
  },
  /**
   * 登录成功后落库。
   *
   * 角色只在**首次见到这个 sub** 时判定，之后不再改：
   * 已经有 owner 了就谁也升不上去，避免用户名被回收后别人顶替成所有者。
   */
  upsert(claims: { sub: string; username: string; name: string; picture: string }, ownerUsername: string): User {
    const existing = users.get(claims.sub)
    if (existing) {
      db.prepare('UPDATE users SET username=?, name=?, picture=?, lastLoginAt=? WHERE sub=?')
        .run(claims.username, claims.name, claims.picture, now(), claims.sub)
      // 别 {...existing, ...claims}：claims.name 是账号名，会把昵称盖掉
      return users.get(claims.sub)!
    }
    const isOwner = Boolean(ownerUsername) && claims.username === ownerUsername && !users.owner()
    const u: User = {
      ...claims,
      accountName: claims.name,
      nickname: '',
      role: isOwner ? 'owner' : 'member',
      // 新所有者从 popx 开张（跟他之前的行为一致）；要走消耗自己 `pop user billing` 切
      billing: isOwner ? 'popx' : 'credits',
      credits: 0,
      dailyCap: 0,
      welcomedAt: 0,
      popxBaseline: 0,
      popxBaselineAt: 0,
      createdAt: now(),
      lastLoginAt: now(),
    }
    db.prepare(
      `INSERT INTO users (sub,username,name,picture,role,billing,credits,createdAt,lastLoginAt)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).run(u.sub, u.username, u.name, u.picture, u.role, u.billing, u.credits, u.createdAt, u.lastLoginAt)
    return u
  },
  /** 充值 / 扣费。返回新余额；owner 不走这里 */
  addCredits(sub: string, delta: number, kind = 'adjustment', ref = ''): number {
    if (!Number.isFinite(delta)) throw Error('点数必须为有限数值')
    db.exec('SAVEPOINT credit_change')
    try {
      if (!users.get(sub)) throw Error('用户不存在')
      db.prepare('UPDATE users SET credits = credits + ? WHERE sub = ?').run(delta, sub)
      const balance = users.get(sub)!.credits
      db.prepare('INSERT INTO credit_ledger VALUES (?,?,?,?,?,?,?)').run(randomUUID(), sub, kind, ref, delta, balance, now())
      db.exec('RELEASE credit_change')
      return balance
    } catch (e) { db.exec('ROLLBACK TO credit_change'); db.exec('RELEASE credit_change'); throw e }
  },
  /**
   * 切计费口径。**只动钱，一个权限都不动**（`role` 那一列碰都不碰）。
   *
   * 切到 `credits` 之前先看一眼余额：0 余额 + credits 口径 = 当场把自己锁在门外，
   * 而所有者没有「去充值」这条路（付给自己还要被支付通道抽一道），
   * 所以逃生门是 `pop user grant`。CLI 那边切之前会提醒，这里不拦 ——
   * 库层拦「你余额不够」属于把策略写进存储层，下次想做「先切后发点」就得绕过它。
   */
  setBilling(sub: string, billing: 'popx' | 'credits'): void {
    db.prepare('UPDATE users SET billing = ? WHERE sub = ?').run(billing, sub)
  },
  /** 每日上限。0 = 不限。负数一律当 0 —— 负上限没有语义，只会变成永久锁死 */
  setCap(sub: string, cap: number): number {
    const v = Number.isFinite(cap) && cap > 0 ? cap : 0
    db.prepare('UPDATE users SET dailyCap = ? WHERE sub = ?').run(v, sub)
    return v
  },
  /** 记下「欢迎页看过了」。只写一次，重复调不会把时间往后推 */
  markWelcomed(sub: string): void {
    db.prepare('UPDATE users SET welcomedAt = ? WHERE sub = ? AND welcomedAt = 0').run(now(), sub)
  },
  /**
   * 对一次 PopX 点数的账。`points` 是他此刻在 PopX 控制台上看到的**剩余**点数。
   *
   * 时刻一起写：从这一刻起我们自己记的花费才算数。传 0 = 撤掉这个基准，回到不显示。
   * 每次对账都覆盖，不累加 —— 覆盖才是「以控制台为准」这件事本身。
   */
  setPopxBaseline(sub: string, points: number): { baseline: number; at: number } {
    const v = Number.isFinite(points) && points > 0 ? points : 0
    const at = v > 0 ? now() : 0
    db.prepare('UPDATE users SET popxBaseline = ?, popxBaselineAt = ? WHERE sub = ?').run(v, at, sub)
    return { baseline: v, at }
  },
}

// ---------------------------------------------------------------- API 令牌

export interface ApiToken {
  id: string
  sub: string
  createdAt: number
  lastUsedAt: number | null
  revokedAt: number | null
}

export const tokens = {
  /**
   * 发一条新令牌，**同时吊销这个人之前的所有令牌**。
   *
   * 一人一条是有意的：接入页要展示的是「那一行」，不是一张列表。
   * 用户点「重新生成」的语义就是「刚才那条不算数了」，多留一条只会让他以为撤销失败。
   */
  issue(sub: string): ApiToken {
    tokens.revokeAll(sub)
    const t: ApiToken = {
      id: `popxtv_${randomBytes(16).toString('hex')}`,
      sub,
      createdAt: now(),
      lastUsedAt: null,
      revokedAt: null,
    }
    db.prepare('INSERT INTO tokens (id,sub,createdAt,lastUsedAt,revokedAt) VALUES (?,?,?,?,?)')
      .run(t.id, t.sub, t.createdAt, t.lastUsedAt, t.revokedAt)
    return t
  },
  /** 这个人当前有效的那条；没有就是 null（接入页据此显示「还没生成」） */
  current(sub: string): ApiToken | null {
    return (db
      .prepare('SELECT * FROM tokens WHERE sub = ? AND revokedAt IS NULL ORDER BY createdAt DESC LIMIT 1')
      .get(sub) as ApiToken | undefined) ?? null
  },
  /**
   * 拿令牌认人，顺手记一次 `lastUsedAt`。
   *
   * 已吊销的直接当不存在 —— 和「令牌不对」回同样的 401，不告诉对方「这条曾经有效」。
   */
  user(id: string | undefined): User | null {
    if (!id) return null
    const r = db.prepare('SELECT sub, revokedAt FROM tokens WHERE id = ?').get(id) as
      | { sub: string; revokedAt: number | null }
      | undefined
    if (!r || r.revokedAt !== null) return null
    db.prepare('UPDATE tokens SET lastUsedAt = ? WHERE id = ?').run(now(), id)
    return users.get(r.sub)
  },
  revokeAll(sub: string): number {
    const r = db.prepare('UPDATE tokens SET revokedAt = ? WHERE sub = ? AND revokedAt IS NULL')
      .run(now(), sub)
    return Number(r.changes)
  },
}

// ---------------------------------------------------------------- 连进来的 AI（/mcp 授权）

export interface AgentGrant {
  id: string; sub: string; secretHint: string; client: string; scopes: string[]
  targetFilmId: string | null; createdAt: number; lastUsedAt: number | null; lastIp: string | null; revokedAt: number | null
}
export interface AgentGrantRequest {
  id: string; client: string; scopes: string[]; startIp: string | null; csrf: string
  status: 'pending' | 'approved' | 'denied' | 'redeemed' | 'locked'; sub: string | null; attempts: number; createdAt: number; expiresAt: number
}
const sha256hex = (s: string) => createHash('sha256').update(s).digest('hex')
const grantOf = (r: Record<string, unknown>): AgentGrant => ({
  id: String(r.id), sub: String(r.sub), secretHint: String(r.secretHint), client: String(r.client),
  scopes: String(r.scopes).split(' ').filter(Boolean), targetFilmId: (r.targetFilmId as string | null) ?? null,
  createdAt: Number(r.createdAt), lastUsedAt: (r.lastUsedAt as number | null) ?? null, lastIp: (r.lastIp as string | null) ?? null,
  revokedAt: (r.revokedAt as number | null) ?? null,
})
/** 码用的字母表：去掉 I L O U，读错、抄错的少（Crockford 那一套的思路） */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const normalizeCode = (c: string) => c.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
export const GRANT_SECRET_PREFIX = 'popxmcp_'
export const GRANT_REQUEST_TTL_MS = 10 * 60_000
export const GRANT_CODE_MAX_ATTEMPTS = 5

export const agentGrants = {
  /** 发一条授权；原文只在这一刻出现一次，库里只留哈希和末四位 */
  create(sub: string, client: string, scopes: string[]): { grant: AgentGrant; secret: string } {
    const secret = GRANT_SECRET_PREFIX + randomBytes(32).toString('base64url')
    const id = 'grt_' + randomBytes(9).toString('base64url')
    db.prepare('INSERT INTO agent_grants (id,sub,secretHash,secretHint,client,scopes,createdAt) VALUES (?,?,?,?,?,?,?)')
      .run(id, sub, sha256hex(secret), secret.slice(-4), client.slice(0, 80), scopes.join(' '), now())
    return { grant: agentGrants.get(id)!, secret }
  },
  get(id: string): AgentGrant | null {
    const r = db.prepare('SELECT * FROM agent_grants WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return r ? grantOf(r) : null
  },
  /** 拿原文认授权；撤了的当不存在（同 tokens.user，不告诉对方「这条曾经有效」）。顺手记最后使用时间和来源 IP */
  bySecret(secret: string | undefined, ip?: string | null): AgentGrant | null {
    if (!secret || !secret.startsWith(GRANT_SECRET_PREFIX)) return null
    const r = db.prepare('SELECT * FROM agent_grants WHERE secretHash = ?').get(sha256hex(secret)) as Record<string, unknown> | undefined
    if (!r || r.revokedAt !== null) return null
    db.prepare('UPDATE agent_grants SET lastUsedAt = ?, lastIp = ? WHERE id = ?').run(now(), ip ?? null, r.id as string)
    return grantOf(r)
  },
  list(sub: string): AgentGrant[] {
    return (db.prepare('SELECT * FROM agent_grants WHERE sub = ? AND revokedAt IS NULL ORDER BY createdAt DESC').all(sub) as Record<string, unknown>[]).map(grantOf)
  },
  revoke(sub: string, id: string): boolean {
    return Number(db.prepare('UPDATE agent_grants SET revokedAt = ? WHERE id = ? AND sub = ? AND revokedAt IS NULL').run(now(), id, sub).changes) > 0
  },
  setTarget(id: string, filmId: string | null): void {
    db.prepare('UPDATE agent_grants SET targetFilmId = ? WHERE id = ?').run(filmId, id)
  },
}

export const agentGrantRequests = {
  /** AI 发起一次授权：记下 PKCE 挑战、它自报的名字、要的范围；回请求 id（给用户的链接就用它） */
  create(r: { client: string; scopes: string[]; codeChallenge: string; startIp: string | null }): AgentGrantRequest {
    db.prepare('DELETE FROM agent_grant_requests WHERE expiresAt < ?').run(now() - 86_400_000)
    const id = randomBytes(16).toString('base64url')
    db.prepare('INSERT INTO agent_grant_requests (id,codeChallenge,client,scopes,startIp,csrf,status,createdAt,expiresAt) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, r.codeChallenge, r.client.slice(0, 80), r.scopes.join(' '), r.startIp, randomBytes(16).toString('base64url'), 'pending', now(), now() + GRANT_REQUEST_TTL_MS)
    return agentGrantRequests.get(id)!
  },
  get(id: string): AgentGrantRequest | null {
    const r = db.prepare('SELECT * FROM agent_grant_requests WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!r) return null
    return { id: String(r.id), client: String(r.client), scopes: String(r.scopes).split(' ').filter(Boolean), startIp: (r.startIp as string | null) ?? null,
      csrf: String(r.csrf), status: r.status as AgentGrantRequest['status'], sub: (r.sub as string | null) ?? null, attempts: Number(r.attempts),
      createdAt: Number(r.createdAt), expiresAt: Number(r.expiresAt) }
  },
  /** 用户在同意页点了允许 / 拒绝。允许回一次性的码（原文只此一次），拒绝回 null。状态不对、过期、csrf 不对都抛 */
  decide(id: string, sub: string, csrf: string, allow: boolean): string | null {
    db.exec('BEGIN IMMEDIATE')
    try {
      const r = agentGrantRequests.get(id)
      if (!r || r.status !== 'pending' || r.expiresAt < now()) throw new Error('这次授权请求已失效，回到 AI 那边重新发起')
      const a = Buffer.from(r.csrf), b = Buffer.from(csrf)
      if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error('页面已过期，刷新后再点')
      let code: string | null = null
      if (allow) {
        const bytes = randomBytes(8)
        const raw = Array.from(bytes, (x) => CODE_ALPHABET[x % 32]).join('')
        code = raw.slice(0, 4) + '-' + raw.slice(4, 8)
        db.prepare("UPDATE agent_grant_requests SET status='approved', sub=?, codeHash=? WHERE id=?").run(sub, sha256hex(normalizeCode(code)), id)
      } else {
        db.prepare("UPDATE agent_grant_requests SET status='denied', sub=? WHERE id=?").run(sub, id)
      }
      db.exec('COMMIT')
      return code
    } catch (e) { db.exec('ROLLBACK'); throw e }
  },
  /**
   * AI 拿用户贴回来的码 + 它自己留着的 PKCE 原串换授权。一个事务里核：批准过、没过期、没锁、码对、PKCE 对；
   * 码或原串不对都记一次，第 5 次锁死这次请求（码只有 40 位，不能让人拿着请求 id 慢慢试）。成功即作废这次请求，一次性
   */
  redeem(id: string, code: string, verifier: string): { grant: AgentGrant; secret: string } | { error: string } {
    db.exec('BEGIN IMMEDIATE')
    try {
      const row = db.prepare('SELECT * FROM agent_grant_requests WHERE id = ?').get(id) as Record<string, unknown> | undefined
      const fail = (error: string) => { db.exec('COMMIT'); return { error } }
      if (!row || row.status === 'redeemed') return fail('这次授权请求不存在或已经用过了，重新发起')
      if (row.status === 'locked') return fail('码错太多次，这次请求已锁定，重新发起')
      if (row.status === 'denied') return fail('用户点了拒绝')
      if (row.status !== 'approved') return fail('用户还没点允许')
      if (Number(row.expiresAt) < now()) return fail('码已过期（10 分钟），重新发起')
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      if (sha256hex(normalizeCode(code)) !== row.codeHash || challenge !== row.codeChallenge) {
        const attempts = Number(row.attempts) + 1
        db.prepare("UPDATE agent_grant_requests SET attempts=?, status=CASE WHEN ? >= ? THEN 'locked' ELSE status END WHERE id=?")
          .run(attempts, attempts, GRANT_CODE_MAX_ATTEMPTS, id)
        return fail(attempts >= GRANT_CODE_MAX_ATTEMPTS ? '码错太多次，这次请求已锁定，重新发起' : '码不对，核对后再贴一次')
      }
      db.prepare("UPDATE agent_grant_requests SET status='redeemed' WHERE id=?").run(id)
      const out = agentGrants.create(String(row.sub), String(row.client), String(row.scopes).split(' ').filter(Boolean))
      db.exec('COMMIT')
      return out
    } catch (e) { db.exec('ROLLBACK'); throw e }
  },
}

export interface McpReceipt { grantId: string; key: string; tool: string; argsHash: string; state: 'pending' | 'submitted' | 'done'; result: unknown; createdAt: number; updatedAt: number }
const receiptOf = (r: Record<string, unknown>): McpReceipt => ({
  grantId: String(r.grantId), key: String(r.key), tool: String(r.tool), argsHash: String(r.argsHash),
  state: r.state as McpReceipt['state'], result: r.result ? JSON.parse(String(r.result)) : null,
  createdAt: Number(r.createdAt), updatedAt: Number(r.updatedAt),
})
export const mcpReceipts = {
  get(grantId: string, key: string): McpReceipt | null {
    const r = db.prepare('SELECT * FROM mcp_receipts WHERE grantId=? AND key=?').get(grantId, key) as Record<string, unknown> | undefined
    return r ? receiptOf(r) : null
  },
  /** 占住这个键。已经有了就回已有的那条（调用方据此判重放 / 冲突 / 还在跑），没有就新建一条 pending 回 null */
  claim(grantId: string, key: string, tool: string, argsHash: string): McpReceipt | null {
    const t = now()
    const r = db.prepare("INSERT OR IGNORE INTO mcp_receipts (grantId,key,tool,argsHash,state,result,createdAt,updatedAt) VALUES (?,?,?,?,'pending',NULL,?,?)")
      .run(grantId, key, tool, argsHash, t, t)
    return r.changes ? null : mcpReceipts.get(grantId, key)
  },
  set(grantId: string, key: string, state: McpReceipt['state'], result: unknown): void {
    db.prepare('UPDATE mcp_receipts SET state=?, result=?, updatedAt=? WHERE grantId=? AND key=?').run(state, JSON.stringify(result ?? null), now(), grantId, key)
  },
  /** 这一发确定什么都没做成（路由明确拒了），放掉这个键，让 AI 改了参数能用同一个键重来 */
  release(grantId: string, key: string): void {
    db.prepare("DELETE FROM mcp_receipts WHERE grantId=? AND key=? AND state='pending'").run(grantId, key)
  },
}

export interface McpTask { id: string; grantId: string; sub: string; kind: string; filmId: string | null; nodeId: string | null; submittedAt: number; state: string; data: any; result: any; updatedAt: number }
const taskOf = (r: Record<string, unknown>): McpTask => ({
  id: String(r.id), grantId: String(r.grantId), sub: String(r.sub), kind: String(r.kind), filmId: (r.filmId as string | null) ?? null,
  nodeId: (r.nodeId as string | null) ?? null, submittedAt: Number(r.submittedAt), state: String(r.state),
  data: r.data ? JSON.parse(String(r.data)) : null, result: r.result ? JSON.parse(String(r.result)) : null, updatedAt: Number(r.updatedAt),
})
export const mcpTasks = {
  create(t: { grantId: string; sub: string; kind: string; filmId: string | null; nodeId: string | null; data?: unknown; id?: string }): McpTask {
    const id = t.id ?? 'tsk_' + randomBytes(12).toString('base64url')
    const at = now()
    db.prepare("INSERT INTO mcp_tasks (id,grantId,sub,kind,filmId,nodeId,submittedAt,state,data,result,updatedAt) VALUES (?,?,?,?,?,?,?,'submitted',?,NULL,?)")
      .run(id, t.grantId, t.sub, t.kind, t.filmId, t.nodeId, at, JSON.stringify(t.data ?? null), at)
    return mcpTasks.get(id)!
  },
  get(id: string): McpTask | null {
    const r = db.prepare('SELECT * FROM mcp_tasks WHERE id=?').get(id) as Record<string, unknown> | undefined
    return r ? taskOf(r) : null
  },
  /** 同一个人的任务才认（授权可以换，人不能换） */
  mine(id: string, sub: string): McpTask | null {
    const t = mcpTasks.get(id)
    return t && t.sub === sub ? t : null
  },
  finish(id: string, state: string, result: unknown): void {
    db.prepare('UPDATE mcp_tasks SET state=?, result=?, updatedAt=? WHERE id=?').run(state, JSON.stringify(result ?? null), now(), id)
  },
}

export const sessions = {
  create(sub: string): string {
    const id = randomUUID() + randomUUID().replaceAll('-', '')
    const exp = now() + SESSION_DAYS * 86400_000
    db.prepare('INSERT INTO sessions (id,sub,createdAt,expiresAt) VALUES (?,?,?,?)').run(id, sub, now(), exp)
    return id
  },
  /** 取会话对应的用户，顺手清掉过期会话 */
  user(id: string | undefined): User | null {
    if (!id) return null
    const r = db.prepare('SELECT sub, expiresAt FROM sessions WHERE id = ?').get(id) as
      | { sub: string; expiresAt: number }
      | undefined
    if (!r) return null
    if (r.expiresAt < now()) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
      return null
    }
    return users.get(r.sub)
  },
  destroy(id: string) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
  },
}

export interface Order {
  orderId: string
  outTradeNo: string
  sub: string
  amountYuan: number
  points: number
  status: string
  credited: number
  qrUrl: string
  createdAt: number
  updatedAt: number
  creditedAt: number | null
}

// Append-only balance events; existing balances become an explicit opening balance.
db.exec("CREATE TABLE IF NOT EXISTS credit_ledger(id TEXT PRIMARY KEY,sub TEXT NOT NULL,kind TEXT NOT NULL,ref TEXT NOT NULL,delta REAL NOT NULL,balance REAL NOT NULL,createdAt INTEGER NOT NULL)")
db.exec("CREATE INDEX IF NOT EXISTS credit_ledger_user_time ON credit_ledger(sub,createdAt)")
db.exec("INSERT INTO credit_ledger SELECT 'opening:'||sub,sub,'opening','',credits,credits," + Date.now() + " FROM users WHERE NOT EXISTS(SELECT 1 FROM credit_ledger l WHERE l.sub=users.sub)")
db.exec("CREATE TABLE IF NOT EXISTS topup_requests(sub TEXT NOT NULL,id TEXT NOT NULL,amount REAL NOT NULL,state TEXT NOT NULL,orderId TEXT,createdAt INTEGER NOT NULL,PRIMARY KEY(sub,id))")

// Financial operations retain policy snapshots and reconciliation state across releases.
db.exec("CREATE TABLE IF NOT EXISTS finance_policy(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,enabled INTEGER NOT NULL,rules TEXT NOT NULL,updatedAt INTEGER NOT NULL,updatedBy TEXT NOT NULL)")
db.exec("CREATE TABLE IF NOT EXISTS finance_audit(id TEXT PRIMARY KEY,kind TEXT NOT NULL,actor TEXT NOT NULL,ref TEXT NOT NULL,payload TEXT NOT NULL,createdAt INTEGER NOT NULL)")
db.exec("CREATE INDEX IF NOT EXISTS finance_audit_time ON finance_audit(createdAt)")
db.exec("CREATE TABLE IF NOT EXISTS topup_quotes(sub TEXT NOT NULL,requestId TEXT NOT NULL,quote TEXT NOT NULL,createdAt INTEGER NOT NULL,PRIMARY KEY(sub,requestId))")
db.exec("CREATE TABLE IF NOT EXISTS order_pricing(orderId TEXT PRIMARY KEY,quote TEXT NOT NULL,createdAt INTEGER NOT NULL)")
db.exec("CREATE TABLE IF NOT EXISTS payment_checks(orderId TEXT PRIMARY KEY,lastCheckedAt INTEGER NOT NULL,nextAt INTEGER NOT NULL,failures INTEGER NOT NULL,outcome TEXT NOT NULL)")
db.exec("CREATE TABLE IF NOT EXISTS payment_reconcile(id INTEGER PRIMARY KEY CHECK(id=1),lease TEXT NOT NULL DEFAULT '',leaseUntil INTEGER NOT NULL DEFAULT 0,lastRunAt INTEGER NOT NULL DEFAULT 0,checked INTEGER NOT NULL DEFAULT 0,credited INTEGER NOT NULL DEFAULT 0,unknown INTEGER NOT NULL DEFAULT 0,errors INTEGER NOT NULL DEFAULT 0)")
db.exec("INSERT OR IGNORE INTO payment_reconcile(id) VALUES (1)")

/* 免费莎莎的每日体验次数。按账号落库，重启或换设备也不能把额度重置。 */
db.exec("CREATE TABLE IF NOT EXISTS agent_free_usage(ownerSub TEXT NOT NULL,day TEXT NOT NULL,turns INTEGER NOT NULL DEFAULT 0,updatedAt INTEGER NOT NULL,PRIMARY KEY(ownerSub,day))")
db.exec("CREATE INDEX IF NOT EXISTS agent_free_usage_day ON agent_free_usage(day)")

export const agentFreeUsage = {
  reserve(ownerSub: string, day: string, limit: number): { ok: boolean; used: number; limit: number } {
    db.exec('SAVEPOINT agent_free_usage')
    try {
      const old = db.prepare('SELECT turns FROM agent_free_usage WHERE ownerSub=? AND day=?').get(ownerSub, day) as { turns: number } | undefined
      const used = Number(old?.turns ?? 0)
      if (used >= limit) {
        db.exec('RELEASE agent_free_usage')
        return { ok: false, used, limit }
      }
      const next = used + 1
      if (old) db.prepare('UPDATE agent_free_usage SET turns=?,updatedAt=? WHERE ownerSub=? AND day=?').run(next, Date.now(), ownerSub, day)
      else db.prepare('INSERT INTO agent_free_usage(ownerSub,day,turns,updatedAt) VALUES (?,?,?,?)').run(ownerSub, day, next, Date.now())
      db.exec('RELEASE agent_free_usage')
      return { ok: true, used: next, limit }
    } catch (error) {
      db.exec('ROLLBACK TO agent_free_usage')
      db.exec('RELEASE agent_free_usage')
      throw error
    }
  },
  /** 回滚一次尚未启动的请求。仅用于请求在运行闸门前被拒绝的情况。 */
  release(ownerSub: string, day: string): boolean {
    db.exec('SAVEPOINT agent_free_usage_release')
    try {
      const changed = db.prepare(
        'UPDATE agent_free_usage SET turns=turns-1,updatedAt=? WHERE ownerSub=? AND day=? AND turns>0',
      ).run(Date.now(), ownerSub, day).changes
      db.exec('RELEASE agent_free_usage_release')
      return Number(changed) > 0
    } catch (error) {
      db.exec('ROLLBACK TO agent_free_usage_release')
      db.exec('RELEASE agent_free_usage_release')
      throw error
    }
  },
}

// Legacy rate columns are retained for old databases; prices always come from upstream.
db.exec(`CREATE TABLE IF NOT EXISTS model_billing (
  modelId TEXT PRIMARY KEY, chargeEnabled INTEGER NOT NULL DEFAULT 0,
  inputRate REAL NOT NULL DEFAULT 0, outputRate REAL NOT NULL DEFAULT 0,
  markup REAL NOT NULL DEFAULT 1, updatedAt INTEGER NOT NULL, updatedBy TEXT NOT NULL
)`)
if (!db.prepare('PRAGMA table_info(model_billing)').all().some(c => c.name === 'revision')) {
  db.exec('ALTER TABLE model_billing ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
}
/**
 * markup 是**倍率**不是百分比：1 = 照进货价收、1.05 = 加 5%。
 * 列在建表时就有（DEFAULT 1），但 2026-09-16 之前类型里没有、list() 不 SELECT、
 * 计费也不读 —— 是条死列，Agent 的真实加价率一直是 0。
 */
export interface ModelBillingPolicy { modelId: string; chargeEnabled: boolean; markup: number; revision: number; updatedAt: number; updatedBy: string }
/** 老快照里没有这一格，读出来是 undefined；算成 NaN 会把用户余额扣成 NaN，所以兜底回 1 */
export const billingMarkup = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) && n >= 1 && n <= 3 ? n : 1 }
export const modelBilling = {
  list(): ModelBillingPolicy[] {
    return db.prepare('SELECT modelId,chargeEnabled,markup,revision,updatedAt,updatedBy FROM model_billing ORDER BY modelId').all()
      .map(r => ({ ...r, chargeEnabled: Boolean(r.chargeEnabled), markup: billingMarkup(r.markup) })) as unknown as ModelBillingPolicy[]
  },
  get(modelId: string): ModelBillingPolicy {
    return modelBilling.list().find(p => p.modelId.toLowerCase() === modelId.toLowerCase()) ?? { modelId, chargeEnabled: false, markup: 1, revision: 0, updatedAt: 0, updatedBy: '' }
  },
  patch(modelId: string, chargeEnabled: boolean, markup: number, revision: number, by: string): ModelBillingPolicy {
    if (!modelId.trim() || modelId.length > 200 || typeof chargeEnabled !== 'boolean' || !Number.isSafeInteger(revision) || revision < 0) throw Error('收费配置无效')
    // 上限 3 倍是防手滑多打一个 0，不是定价判断；下限 1 是「不许亏着卖」
    if (!Number.isFinite(markup) || markup < 1 || markup > 3 || Math.abs(Math.round(markup * 1000) - markup * 1000) > 1e-7) throw Error('加价倍率需在 1–3 之间，最多三位小数')
    db.exec('SAVEPOINT model_billing_change')
    try {
      const old = modelBilling.get(modelId)
      if (old.revision !== revision) throw Error('收费配置已被修改，请刷新后重试')
      db.prepare(`INSERT INTO model_billing(modelId,chargeEnabled,markup,updatedAt,updatedBy,revision) VALUES(?,?,?,?,?,?)
        ON CONFLICT(modelId) DO UPDATE SET chargeEnabled=excluded.chargeEnabled,markup=excluded.markup,updatedAt=excluded.updatedAt,updatedBy=excluded.updatedBy,revision=excluded.revision`)
        .run(modelId, chargeEnabled ? 1 : 0, markup, Date.now(), by, revision + 1)
      const result = modelBilling.get(modelId)
      db.prepare('INSERT INTO finance_audit VALUES (?,?,?,?,?,?)').run(randomUUID(), 'agent_billing_policy', by, modelId, JSON.stringify({ before: old, after: result }), Date.now())
      db.exec('RELEASE model_billing_change')
      return result
    } catch (e) { db.exec('ROLLBACK TO model_billing_change'); db.exec('RELEASE model_billing_change'); throw e }
  },
}

/**
 * 画布动词条上那几颗的**覆盖层**（2026-09-16）。
 *
 * 跟 `model_prefs` 是同一种表、同一条口径：**名册在代码里**
 * （`src/domain/canvas-tools.ts`），这张表只存所有者改过的那几样 ——
 * 排第几、叫什么、说明写什么、挂什么角标、还摆不摆。
 * 没配过的行压根不存在，所以名册里新加一颗不会因为库里没有它就不出现。
 *
 * 主键是 (grp, toolId) 而不是 toolId：「下载」「预览」在图片条、视频条、音频条上
 * 各有一颗，tooltip 都不一样（「把这张图存到本地」 / 「把这段视频存到本地」 /
 * 「下载音频」）—— 拿 toolId 当主键会让三条挤成一行，改一处三处一起变。
 */
db.exec(`CREATE TABLE IF NOT EXISTS canvas_tool_prefs (
  grp TEXT NOT NULL, toolId TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL DEFAULT '', tip TEXT NOT NULL DEFAULT '',
  -- 角标。名册里一颗默认值都没有，所以空着就是不挂，没有「明确不挂」那个哨兵值
  tag TEXT NOT NULL DEFAULT '',
  -- 这颗前面那条竖线。-1 = 照名册（默认），0 = 明确不画，1 = 明确画。
  -- 三态而不是布尔：拖乱了之后所有者要能自己把分组线补回来，而「没配过」
  -- 和「配成不画」必须分得开 —— 分不开的话名册哪天改了默认，他配过的那份会被悄悄顶掉
  sep INTEGER NOT NULL DEFAULT -1,
  hidden INTEGER NOT NULL DEFAULT 0,
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY (grp, toolId)
)`)
/*
 * 耗点那两列。**这张表上一轮（c45974c）刚建，线上库里已经有它了** ——
 * 所以只能 ALTER，改上面那段 CREATE 是没用的（IF NOT EXISTS 不会重建）。
 * 判据是 PRAGMA table_info，天然幂等，不记 user_version（那个只留给数据迁移）。
 *
 * 默认 '' + 0 就是「按上游」，也就是**今天的行为**：所有者没碰后台，账单一分不变。
 * 这一条是整个功能的安全网，算法在 domain/tool-pricing.ts。
 */
const toolPrefColumns = new Set(
  (db.prepare('PRAGMA table_info(canvas_tool_prefs)').all() as { name: string }[]).map((c) => c.name),
)
if (!toolPrefColumns.has('priceMode')) {
  // '' 按上游 / 'x' 上游×倍率 / 'flat' 一口价
  db.exec("ALTER TABLE canvas_tool_prefs ADD COLUMN priceMode TEXT NOT NULL DEFAULT ''")
}
if (!toolPrefColumns.has('priceValue')) {
  // 'x' 时是倍率，'flat' 时是点数。REAL 因为两者都能带小数
  db.exec('ALTER TABLE canvas_tool_prefs ADD COLUMN priceValue REAL NOT NULL DEFAULT 0')
}

export interface CanvasToolPref {
  grp: string; toolId: string; sort: number
  label: string; tip: string; tag: string; sep: number; hidden: boolean; updatedAt: number
  /** '' 按上游 / 'x' 上游×倍率 / 'flat' 一口价 —— 解释权在 domain/tool-pricing.ts */
  priceMode: string
  priceValue: number
}

const toolRow = (r: Record<string, unknown>): CanvasToolPref => ({
  grp: String(r.grp), toolId: String(r.toolId), sort: Number(r.sort),
  label: String(r.label ?? ''), tip: String(r.tip ?? ''), tag: String(r.tag ?? ''),
  sep: r.sep == null ? -1 : Number(r.sep),
  hidden: Number(r.hidden) === 1, updatedAt: Number(r.updatedAt),
  priceMode: String(r.priceMode ?? ''), priceValue: Number(r.priceValue ?? 0),
})

export const canvasToolPrefs = {
  list(grp?: string): CanvasToolPref[] {
    const rows = grp
      ? db.prepare('SELECT * FROM canvas_tool_prefs WHERE grp = ? ORDER BY sort').all(grp)
      : db.prepare('SELECT * FROM canvas_tool_prefs ORDER BY grp, sort').all()
    return (rows as Record<string, unknown>[]).map(toolRow)
  },
  /** 一次全读进来给合并层用。键是 `grp:toolId` */
  map(): Map<string, CanvasToolPref> {
    const m = new Map<string, CanvasToolPref>()
    for (const p of canvasToolPrefs.list()) m.set(`${p.grp}:${p.toolId}`, p)
    return m
  },
  patch(
    grp: string, toolId: string,
    patch: Partial<Pick<CanvasToolPref,
      'sort' | 'label' | 'tip' | 'tag' | 'sep' | 'hidden' | 'priceMode' | 'priceValue'>>,
  ): CanvasToolPref {
    const cur = db.prepare('SELECT * FROM canvas_tool_prefs WHERE grp = ? AND toolId = ?')
      .get(grp, toolId) as Record<string, unknown> | undefined
    const base: CanvasToolPref = cur ? toolRow(cur)
      : { grp, toolId, sort: 9999, label: '', tip: '', tag: '', sep: -1, hidden: false, updatedAt: 0,
          priceMode: '', priceValue: 0 }
    const next: CanvasToolPref = { ...base, ...patch, updatedAt: now() }
    db.prepare(`
      INSERT INTO canvas_tool_prefs
        (grp, toolId, sort, label, tip, tag, sep, hidden, priceMode, priceValue, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(grp, toolId) DO UPDATE SET
        sort = excluded.sort, label = excluded.label, tip = excluded.tip,
        tag = excluded.tag, sep = excluded.sep, hidden = excluded.hidden,
        priceMode = excluded.priceMode, priceValue = excluded.priceValue,
        updatedAt = excluded.updatedAt
      /* sep 跟 hidden 一样明着转一次：node:sqlite 绑不了布尔，直接抛
         「Provided value cannot be bound to SQLite parameter 7」——
         类型上拦得住，但调用方一旦从 JS 那侧进来（路由是现解析的 JSON）就拦不住了 */
    `).run(next.grp, next.toolId, next.sort, next.label, next.tip, next.tag,
      Number(next.sep), next.hidden ? 1 : 0, next.priceMode, Number(next.priceValue), next.updatedAt)
    return next
  },
  /** 整段重排。发完整 id 数组 —— 两个标签页同时开着时增量会错位（同 modelPrefs.reorder） */
  reorder(grp: string, ids: string[]): void {
    db.prepare('BEGIN').run()
    try {
      ids.forEach((id, i) => {
        db.prepare(`
          INSERT INTO canvas_tool_prefs (grp, toolId, sort, updatedAt) VALUES (?, ?, ?, ?)
          ON CONFLICT(grp, toolId) DO UPDATE SET sort = excluded.sort, updatedAt = excluded.updatedAt
        `).run(grp, id, i, now())
      })
      db.prepare('COMMIT').run()
    } catch (err) {
      db.prepare('ROLLBACK').run()
      throw err
    }
  },
}

export function creditTransaction(claim: () => boolean, sub: string, delta: number, kind: string, ref: string): boolean {
  db.exec('BEGIN IMMEDIATE')
  try {
    const accepted = claim()
    if (accepted) users.addCredits(sub, delta, kind, ref)
    db.exec('COMMIT')
    return accepted
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export const orders = {
  create(o: Omit<Order, 'createdAt' | 'updatedAt' | 'creditedAt' | 'credited'>): Order {
    const row: Order = { ...o, credited: 0, createdAt: now(), updatedAt: now(), creditedAt: null }
    db.prepare(
      `INSERT INTO orders (orderId,outTradeNo,sub,amountYuan,points,status,credited,qrUrl,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,0,?,?,?)`,
    ).run(row.orderId, row.outTradeNo, row.sub, row.amountYuan, row.points, row.status, row.qrUrl, row.createdAt, row.updatedAt)
    return row
  },
  get(orderId: string): Order | null {
    return (db.prepare('SELECT * FROM orders WHERE orderId = ?').get(orderId) as Order | undefined) ?? null
  },
  listByUser(sub: string): Order[] {
    return db.prepare('SELECT * FROM orders WHERE sub = ? ORDER BY createdAt DESC LIMIT 20').all(sub) as unknown as Order[]
  },
  /** 还没入账、也没过期的单，服务重启后接着轮询 */
  open(): Order[] {
    return db
      .prepare(`SELECT * FROM orders WHERE credited = 0 AND status != 'failed'`)
      .all() as unknown as Order[]
  },
  setStatus(orderId: string, status: string) {
    db.prepare('UPDATE orders SET status = ?, updatedAt = ? WHERE orderId = ?').run(status, now(), orderId)
  },
  /**
   * 入账。返回 true 表示「这一次调用才是真正入账的那次」，调用方据此发点。
   *
   * 幂等全靠这条 UPDATE 的 WHERE credited = 0：
   * SQLite 单连接串行执行，轮询和前端查询同时命中也只有一个能改到行。
   * 千万别写成先 SELECT 再 UPDATE —— 那中间就有窗口能发两次点。
   */
  claimCredit(orderId: string): boolean {
    const r = db
      .prepare(`UPDATE orders SET credited = 1, status = 'credited', creditedAt = ?, updatedAt = ?
                WHERE orderId = ? AND credited = 0`)
      .run(now(), now(), orderId)
    return Number(r.changes) === 1
  },
  /**
   * 这个人**充过钱吗** —— 画布 Agent 现阶段的门槛。
   *
   * 口径是「有过一笔真的入了账的单」，不是「现在还有余额」：
   * 余额花光了不该把人关在门外，那是催充值不是产品。
   * 用户 2026-08-13 的原话：「按照有付过费的会员先免费使用」。
   */
  hasPaid(sub: string): boolean {
    const r = db.prepare('SELECT 1 FROM orders WHERE sub = ? AND credited = 1 LIMIT 1').get(sub)
    return Boolean(r)
  },
  /**
   * 首充档用掉了没有。
   *
   * 判据是**已到账的那张单、它自己那份报价单上标着 starter**，不是「充过 50 元」——
   * 首充档金额是配置，改一次配置就会让一批老订单凭空变成／不再是首充。
   * 报价单在下单当时就连同 order_pricing 一起落库了，是那一刻的事实。
   *
   * credited=1 才算：没付的单不该占掉名额。代价是两个标签页同时付两笔 ¥50
   * 有可能都拿到首充价（多送约 ¥1），而 topup_requests 那道幂等已经挡住了常见的连点。
   */
  starterUsed(sub: string): boolean {
    const r = db.prepare(`SELECT 1 FROM orders o JOIN order_pricing p ON p.orderId = o.orderId
                          WHERE o.sub = ? AND o.credited = 1 AND json_extract(p.quote, '$.starter') = 1 LIMIT 1`).get(sub)
    return Boolean(r)
  },
}

// ---------------------------------------------------------------- 画布 Agent

export interface AgentSession {
  id: string
  ownerSub: string
  filmId: string | null
  title: string
  status: 'idle' | 'running' | 'stopped' | 'error'
  autonomy: 'high' | 'balanced' | 'low'
  autoSpend: number
  rounds: number
  points: number
  /**
   * 上一轮真送进模型的输入 token 数（中转回包里的 usage.inputTokens 原样）。
   * 输入区那颗「上下文余量」环靠它现算：环 = ctxTokens / 自动压缩阈值；
   * 阈值由服务端按当前模型窗口的 60% 及输出余量计算后下发，前端不自行猜。
   * 0 = 这条会话还没跑过（或还没记上）→ **环不画**，不编一个数。
   */
  ctxTokens: number
  /**
   * 上一轮真回包给出的上下文窗口（token）。**按会话存**，2026-08-24 起这不再是
   * 「以防万一」而是每天都在用的：两位助手的窗口本来就不一样，
   * 拿默认那位的窗口去算另一位的压缩阈值，会在错误的时机压掉上下文。
   */
  ctxWindow: number
  /**
   * 这条会话让**哪位助手**跑 —— 存的是型号，空 = 默认那位。
   * 名字↔型号的映射走 `agentList()`（库里的 agent_personas，环境变量只是种子），
   * 解析仍走 `agentOf()`（domain/agent.ts）。
   */
  model: string
  /** 中转令牌绑定的分组；和 model 一起才能唯一确定这位助手。 */
  groupName: string
  /**
   * 这条会话站在哪一张画布上。**null = 还没绑过**，按这部片的第一张算
   * （`canvases.defaultId`）。绑定跟着用户的视线走：浏览器每一轮把眼前那张的 id
   * 带上来，她也能自己 `switch_canvas` 换过去（换了浏览器跟着跳）。
   */
  canvasId: string | null
  createdAt: number
  updatedAt: number
}

export interface AgentMessage {
  id: string
  sessionId: string
  /** 写入时所在工程；NULL = 会话尚未绑定工程。 */
  filmId: string | null
  seq: number
  role: 'user' | 'assistant' | 'tool' | 'summary'
  /** 1 = 已经被摘要吃掉，重建对话时跳过（原文照旧留着给界面显示） */
  folded: number
  text: string
  /** Responses API 的 output 项原文（JSON 文本），重建对话靠它 */
  items: string
  points: number
  createdAt: number
}

export const agentSessions = {
  /** `model` 空 = 跟默认那位助手走（清单第一个），**不是**「没选」——老会话全是空 */
  create(ownerSub: string, filmId: string | null, title = '', model = '', groupName = ''): AgentSession {
    const row: AgentSession = {
      id: randomUUID(), ownerSub, filmId, title, status: 'idle', autonomy: 'balanced',
      // autoSpend 跟建表默认值一致（1 = 默认开），改这个数的时候上面那段注释一起看
      autoSpend: 1, rounds: 0, points: 0, ctxTokens: 0, ctxWindow: 0, model, groupName,
      // 建会话这一刻不绑画布：绑了也是猜。第一轮浏览器会把眼前那张带上来
      canvasId: null,
      createdAt: now(), updatedAt: now(),
    }
    db.prepare(
      `INSERT INTO agent_sessions (id,ownerSub,filmId,title,status,autonomy,autoSpend,rounds,points,model,groupName,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(row.id, row.ownerSub, row.filmId, row.title, row.status, row.autonomy,
      row.autoSpend, row.rounds, row.points, row.model, row.groupName, row.createdAt, row.updatedAt)
    return row
  },
  get(id: string): AgentSession | null {
    return (db.prepare('SELECT * FROM agent_sessions WHERE id = ?').get(id) as AgentSession | undefined) ?? null
  },
  listByFilm(ownerSub: string, filmId: string): AgentSession[] {
    return db.prepare(
      'SELECT * FROM agent_sessions WHERE ownerSub = ? AND filmId = ? ORDER BY updatedAt DESC LIMIT 50',
    ).all(ownerSub, filmId) as unknown as AgentSession[]
  },
  /** 进程重启后认领没跑完的会话；同一进程内再由 AgentRunRegistry 保证只认一次。 */
  listRunning(): AgentSession[] {
    return db.prepare(
      `SELECT * FROM agent_sessions WHERE status = 'running' ORDER BY updatedAt`,
    ).all() as unknown as AgentSession[]
  },
  patch(id: string, p: Partial<Pick<AgentSession, 'title' | 'status' | 'autonomy' | 'autoSpend' | 'filmId' | 'canvasId' | 'ctxTokens' | 'ctxWindow' | 'model' | 'groupName'>>) {
    const set: string[] = []
    const vals: unknown[] = []
    for (const [k, v] of Object.entries(p)) {
      if (v === undefined) continue
      set.push(`${k} = ?`)
      vals.push(v)
    }
    if (!set.length) return
    set.push('updatedAt = ?')
    vals.push(now(), id)
    db.prepare(`UPDATE agent_sessions SET ${set.join(', ')} WHERE id = ?`).run(...(vals as never[]))
  },
  /**
   * 跑完一轮记账。轮数和点数都是**累加**，别用赋值 —— 同一条会话会跑很多轮。
   *
   * 累加要 `ROUND(…, 2)`：不然三轮 2.3 + 2.4 + 3 在浮点里是 7.699999999999999，
   * 那个数会一路显示到用户眼前的「本次会话已花」上。
   */
  addSpend(id: string, rounds: number, points: number) {
    db.prepare(
      'UPDATE agent_sessions SET rounds = rounds + ?, points = ROUND(points + ?, 2), updatedAt = ? WHERE id = ?',
    ).run(rounds, points, now(), id)
  },
  /* 这儿曾经有个 `preempt(ownerSub, keepId)`：一个人再开一条会话说话，就把他别的
   * 正在跑的会话全标停。2026-09-01 拆掉了（见 server.ts 拆掉抢占的那处注释）。
   * **别再加回来**：同一个人可以同时跑好几条，剩下的互斥只有
   * 「同一条会话只能有一个执行者」那一道（`agentRuns.start` 回 null）。 */
  remove(id: string) {
    db.prepare('DELETE FROM agent_sessions WHERE id = ?').run(id)
  },
}

/**
 * 一条会话当前启用的官方指导 Skill。这里只存身份；规则正文每轮从 skills 表读取，
 * 因而正常消息、确认卡、插话、断线恢复和服务重启走的是同一份状态。
 */
export const agentSessionGuidance = {
  ids(sessionId: string): string[] {
    return (db.prepare(
      'SELECT skillId FROM agent_session_guidance WHERE sessionId = ? ORDER BY enabledAt, skillId',
    ).all(sessionId) as unknown as { skillId: string }[]).map((r) => r.skillId)
  },
  add(sessionId: string, skillId: string): boolean {
    return Number(db.prepare(
      'INSERT OR IGNORE INTO agent_session_guidance (sessionId,skillId,enabledAt) VALUES (?,?,?)',
    ).run(sessionId, skillId, now()).changes) === 1
  },
  remove(sessionId: string, skillId: string): boolean {
    return Number(db.prepare(
      'DELETE FROM agent_session_guidance WHERE sessionId = ? AND skillId = ?',
    ).run(sessionId, skillId).changes) === 1
  },
  replace(sessionId: string, skillIds: readonly string[]): void {
    const ids = [...new Set(skillIds)]
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('DELETE FROM agent_session_guidance WHERE sessionId = ?').run(sessionId)
      const insert = db.prepare(
        'INSERT INTO agent_session_guidance (sessionId,skillId,enabledAt) VALUES (?,?,?)',
      )
      const at = now()
      for (const id of ids) insert.run(sessionId, id, at)
      db.prepare('UPDATE agent_sessions SET updatedAt = ? WHERE id = ?').run(at, sessionId)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  },
}

export const agentMessages = {
  /** Search the current session/project, including folded originals. Return bounded excerpts only. */
  searchConversation(sessionId: string, filmId: string | null, query: string, beforeSeq: number, limit: number) {
    return db.prepare(`SELECT seq, role, createdAt, folded, length(text) AS chars,
      substr(text, max(1, instr(lower(text), lower(?)) - 80), 360) AS excerpt
      FROM agent_messages WHERE sessionId = ? AND filmId IS ? AND seq < ?
      AND instr(lower(text), lower(?)) > 0 AND trim(text) != ''
      AND text NOT LIKE 'search_conversation →%' AND text NOT LIKE 'read_conversation →%'
      ORDER BY seq DESC LIMIT ?`).all(query, sessionId, filmId, beforeSeq, query, limit) as unknown as {
        seq: number; role: string; createdAt: string; folded: number; chars: number; excerpt: string
      }[]
  },
  conversationExcerpt(sessionId: string, filmId: string | null, seq: number, offset: number, length: number) {
    return db.prepare(`SELECT seq, role, createdAt, length(text) AS chars, substr(text, ?, ?) AS text
      FROM agent_messages WHERE sessionId = ? AND filmId IS ? AND seq = ?`)
      .get(offset + 1, length, sessionId, filmId, seq) as {
        seq: number; role: string; createdAt: string; chars: number; text: string
      } | undefined
  },
  /**
   * 这条会话**曾经**显式加载过工具没有。纯读，不改 schema。
   *
   * 为什么要跨用户消息看：`toolAccess` 是每条用户消息重建一次的，工具表会缩回
   * 基础 6 件，于是模型每说一句话就得再调一次 `load_tools` —— 前缀跟着变，
   * 缓存每条消息作废一次。查到一次就把这条会话钉在全量，churn 归零。
   * 只看 assistant：`function_call` 落在它身上（tool 那行是结果文本，不作数）。
   */
  everLoadedTools(sessionId: string): boolean {
    return Boolean(db.prepare(
      `SELECT 1 FROM agent_messages WHERE sessionId = ? AND role = 'assistant'
       AND items LIKE '%"load_tools"%' LIMIT 1`).get(sessionId))
  },
  /**
   * 这条会话里用户说过的每一句原话，按时间排。**只喂工具预选**，不进提示词。
   *
   * 为什么要全部而不是最后一条：预选是拿正则去撞用户原话的，换一句话就换一组工具，
   * 而 `tools` 在 prompt 前缀里 —— 2026-09-16 拿库里 123 条多轮会话数过，
   * **77.9% 的衔接处工具表都在变**（1217 次衔接换了 948 次），等于绝大多数消息
   * 一开口就先把缓存作废一次。改成喂全部历史之后，预选集只增不减，同一口径
   * 重算是 **13.6%**，而且一次多余的往返都不用花。
   *
   * 不截断：全库最长的一条会话也才 12 万字符，跑 7 条正则是微秒级；
   * 截断反而会把关键词切掉，让预选静默漏工具。
   */
  userTexts(sessionId: string): string[] {
    return (db.prepare(
      `SELECT text FROM agent_messages WHERE sessionId = ? AND role = 'user' ORDER BY seq`)
      .all(sessionId) as { text: unknown }[])
      .map((r) => String(r.text ?? '')).filter(Boolean)
  },
  /** 默认按会话当前工程写入；传 filmId 可在切换工程的边界明确指定归属。 */
  add(sessionId: string, role: AgentMessage['role'], text: string, items: unknown[] = [], points = 0, filmId?: string | null): AgentMessage {
    const scopedFilmId = filmId === undefined
      ? ((db.prepare('SELECT filmId FROM agent_sessions WHERE id = ?').get(sessionId) as { filmId: string | null } | undefined)?.filmId ?? null)
      : filmId
    const seq = Number(
      (db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM agent_messages WHERE sessionId = ?')
        .get(sessionId) as { n: number }).n,
    )
    const row: AgentMessage = {
      id: randomUUID(), sessionId, filmId: scopedFilmId, seq, role, text, items: JSON.stringify(items), points, folded: 0, createdAt: now(),
    }
    db.prepare(
      'INSERT INTO agent_messages (id,sessionId,filmId,seq,role,text,items,points,createdAt) VALUES (?,?,?,?,?,?,?,?,?)',
    ).run(row.id, row.sessionId, row.filmId, row.seq, row.role, row.text, row.items, row.points, row.createdAt)
    touchFilmActivity(row.filmId, 'agent')
    return row
  },
  /** 默认只返回当前工程；传 null 可读取未归档工程消息。 */
  list(sessionId: string, filmId?: string | null): AgentMessage[] {
    const scopedFilmId = filmId === undefined
      ? ((db.prepare('SELECT filmId FROM agent_sessions WHERE id = ?').get(sessionId) as { filmId: string | null } | undefined)?.filmId ?? null)
      : filmId
    return db.prepare('SELECT * FROM agent_messages WHERE sessionId = ? AND filmId IS ? ORDER BY seq')
      .all(sessionId, scopedFilmId) as unknown as AgentMessage[]
  },
  /**
   * 只给右栏展示的有界窗口。模型重建上下文仍走上面的 list()，两件事不能混：
   * 人翻历史不该让浏览器一次吃完整会话，模型也不能因为 UI 分页就丢上下文。
   */
  displayPage(sessionId: string, beforeSeq: number | null, rowLimit: number, charLimit: number, filmId?: string | null): {
    items: AgentMessage[]
    hasEarlier: boolean
    beforeSeq: number | null
    chars: number
  } {
    const scopedFilmId = filmId === undefined
      ? ((db.prepare('SELECT filmId FROM agent_sessions WHERE id = ?').get(sessionId) as { filmId: string | null } | undefined)?.filmId ?? null)
      : filmId
    /* 只有工具行要 items（回放从里面摘产物、提示词卡、失败原因，server.ts 那段全都限在 role='tool'）；
       用户和助手那几行的 items 是模型的原样回包（推理、正文），六千条的会话加起来上千万字，
       一次给全量之后每打开一次都要从盘上读一遍 —— 不读，回空数组 */
    const cols = `id, sessionId, filmId, seq, role, text, points, createdAt, folded,
      CASE WHEN role = 'tool' THEN items ELSE '[]' END AS items`
    const rows = (beforeSeq
      ? db.prepare(
        `SELECT ${cols} FROM agent_messages
         WHERE sessionId = ? AND filmId IS ? AND seq < ? AND TRIM(text) != ''
         ORDER BY seq DESC LIMIT ?`,
      ).all(sessionId, scopedFilmId, beforeSeq, rowLimit)
      : db.prepare(
        `SELECT ${cols} FROM agent_messages
         WHERE sessionId = ? AND filmId IS ? AND TRIM(text) != ''
         ORDER BY seq DESC LIMIT ?`,
      ).all(sessionId, scopedFilmId, rowLimit)) as unknown as AgentMessage[]

    const picked: AgentMessage[] = []
    let chars = 0
    for (const row of rows) {
      const n = row.text.length
      // 单条再长也至少给它自己一页；否则游标会停在原地，用户永远翻不过这一条。
      if (picked.length && chars + n > charLimit) break
      picked.push(row)
      chars += n
    }
    picked.reverse()
    const first = picked[0]?.seq ?? null
    const hasEarlier = first !== null && Boolean(db.prepare(
      `SELECT 1 FROM agent_messages
       WHERE sessionId = ? AND filmId IS ? AND seq < ? AND TRIM(text) != '' LIMIT 1`,
    ).get(sessionId, scopedFilmId, first))
    return { items: picked, hasEarlier, beforeSeq: first, chars }
  },
  /**
   * 把 seq <= upTo 的那些标成「已被摘要吃掉」。**原文不删**：
   * 界面上还要照原样显示，折叠只影响下一轮送给模型的 input（见 historyInput）。
   */
  fold(sessionId: string, upTo: number, filmId?: string | null): number {
    const scopedFilmId = filmId === undefined
      ? ((db.prepare('SELECT filmId FROM agent_sessions WHERE id = ?').get(sessionId) as { filmId: string | null } | undefined)?.filmId ?? null)
      : filmId
    const r = db.prepare('UPDATE agent_messages SET folded = 1 WHERE sessionId = ? AND filmId IS ? AND seq <= ? AND folded = 0')
      .run(sessionId, scopedFilmId, upTo)
    return Number(r.changes ?? 0)
  },
}

// ---------------------------------------------------------------- 任务台账

/**
 * 一条任务台账 —— Agent 干活时的「这一轮在做什么、当前有效的是哪个产物、下一步是什么」。
 *
 * **`content` 是一段会被整体覆写的自由文本**，每次更新重写全文，
 * 靠「（当前有效）」「（v2）」这种标注表达哪个产物算数，旧的标成废弃留在文本里。
 *
 * **和分镜表的分工是硬的**：逐镜的东西（秒数、情节、景别、首帧、视频）一律在 shots 表里，
 * 台账只写「这一轮要干什么、哪个成片当前有效、下一步」，引用而不誊抄。
 * 把逐镜的 node_key 全塞进台账，等于在已经有分镜表的情况下再养出第二套
 * （用户 2026-08-25 明确否掉了这条路）。
 */
export interface AgentTask {
  id: string
  filmId: string
  ownerSub: string | null
  /** 一句话主题 */
  subject: string
  /** 自由文本，整体覆写 */
  content: string
  status: 'planned' | 'in_progress' | 'completed'
  createdAt: number
  updatedAt: number
}

/**
 * 一部片一条台账线。`current()` 给的是**最近更新的那条**，
 * 因为它每轮都要塞进系统提示（instructions），拿全部只会把上下文撑大。
 */
/** Agent 文件工作区里的一份文件。整体覆写，没有版本列 —— 理由见建表那段注释 */
export interface AgentFile {
  filmId: string
  /** 相对路径原文，例 anchors/snow_store.md */
  path: string
  content: string
  createdAt: number
  updatedAt: number
}

export const agentFiles = {
  /**
   * 列这部片下的全部文件。**只回路径和大小，不回正文**。
   */
  list(filmId: string): { path: string; size: number; updatedAt: number }[] {
    return db.prepare(
      'SELECT path, LENGTH(content) AS size, updatedAt FROM agent_files WHERE filmId = ? ORDER BY path',
    ).all(filmId) as unknown as { path: string; size: number; updatedAt: number }[]
  },
  read(filmId: string, path: string): AgentFile | null {
    return (db.prepare('SELECT * FROM agent_files WHERE filmId = ? AND path = ?')
      .get(filmId, path) as AgentFile | undefined) ?? null
  },
  /**
   * 写一份。已有就更新（createdAt 保持不动），没有就新建。
   *
   * `append` 是 2026-08-26 补的第三个参数（入参形状 `{file_path, content, append}`）。
   * **默认仍是整体覆写**。
   *
   * 拼接放在 SQL 的 upsert 里而不是「先 read 再 write」，是为了让追加也只有一条语句 ——
   * 读-改-写那种写法在两条会话同时往一份文件追加时会丢掉一次。
   * `agent_files.content` 指的是冲突到的**旧行**，`excluded.content` 是这次要写的。
   */
  write(filmId: string, path: string, content: string, append = false): AgentFile {
    const t = now()
    db.prepare(
      'INSERT INTO agent_files (filmId,path,content,createdAt,updatedAt) VALUES (?,?,?,?,?)'
      + ' ON CONFLICT(filmId,path) DO UPDATE SET'
      + ' content = CASE WHEN ? = 1 THEN agent_files.content || excluded.content ELSE excluded.content END,'
      + ' updatedAt = excluded.updatedAt',
    ).run(filmId, path, content, t, t, append ? 1 : 0)
    return agentFiles.read(filmId, path)!
  },
}

export const agentTasks = {
  get(id: string): AgentTask | null {
    return (db.prepare('SELECT * FROM agent_tasks WHERE id = ?').get(id) as AgentTask | undefined) ?? null
  },
  /** 这部片最近动过的那条台账。没有就是 null —— 还没开工 */
  current(filmId: string): AgentTask | null {
    return (db.prepare('SELECT * FROM agent_tasks WHERE filmId = ? ORDER BY updatedAt DESC LIMIT 1')
      .get(filmId) as AgentTask | undefined) ?? null
  },
  list(filmId: string): AgentTask[] {
    return db.prepare('SELECT * FROM agent_tasks WHERE filmId = ? ORDER BY updatedAt DESC')
      .all(filmId) as unknown as AgentTask[]
  },
  create(input: { filmId: string; ownerSub: string | null; subject: string; content: string }): AgentTask {
    const t: AgentTask = {
      // id 前缀 task_…，日志里一眼认得出这是台账不是别的 id
      id: 'task_' + randomUUID().replace(/-/g, '').slice(0, 20),
      filmId: input.filmId,
      ownerSub: input.ownerSub,
      subject: input.subject,
      content: input.content,
      status: 'planned',
      createdAt: now(),
      updatedAt: now(),
    }
    db.prepare(
      'INSERT INTO agent_tasks (id,filmId,ownerSub,subject,content,status,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)',
    ).run(t.id, t.filmId, t.ownerSub, t.subject, t.content, t.status, t.createdAt, t.updatedAt)
    return t
  },
  /** 只覆盖传进来的那几格。`content` 传了就是整体覆写 */
  update(id: string, patch: Partial<Pick<AgentTask, 'subject' | 'content' | 'status'>>): AgentTask {
    const cur = agentTasks.get(id)
    if (!cur) throw new Error(`台账 ${id} 不存在`)
    const n = { ...cur, ...patch, updatedAt: now() }
    db.prepare('UPDATE agent_tasks SET subject=?,content=?,status=?,updatedAt=? WHERE id=?')
      .run(n.subject, n.content, n.status, n.updatedAt, id)
    return n
  },
}

// ---------------------------------------------------------------- 中转花费流水

export interface LlmSpend {
  filmId?: string | null
  sessionId?: string | null
  assistant?: string
  id: string
  sub: string
  /** `look` = 画布 Agent 的 look_at 看了一眼画面（全站唯一送像素给模型的第二条路） */
  kind: 'audio_edit_plan' | 'video_edit_plan' | 'director_scene' | 'director_edit' | 'agent' | 'skill_optimize' | 'prompt_expand' | 'prompt_translate' | 'compose_prompts' | 'look' | 'session_title'
  ref: string | null
  model: string
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  cacheWriteTokens: number
  yuan: number | null
  points: number
  /**
   * 这一发的耗时 / 发数 / 线路。**可选** —— 只有画布 Agent 那条路拿得到
   * （`llm.ts` 的 `LlmTiming`），其余七处调用点照旧不传，落默认值。
   */
  latencyMs?: number
  attempts?: number
  routeGroup?: string
  createdAt: number
}

/** 一个人的中转账：总额、笔数、最后一次是什么时候 */
export interface LlmSpendTotal {
  yuan: number | null
  points: number
  calls: number
  lastAt: number | null
}

const EMPTY_TOTAL: LlmSpendTotal = { yuan: 0, points: 0, calls: 0, lastAt: null }

/**
 * 文本模型的花费流水（建表那段有「为什么单开一张表」）。
 *
 * **这是成本账，不是收入账。** 这里每一行都是部署所有者付给中转的钱，
 * 跟用户的点数余额没有任何关系 —— 别在任何地方拿它去扣用户。
 */
export const llmSpend = {
  /**
   * 记一发。**只在真烧了 token 的时候调**：中转有时回 200 但 usage 全 0
   * （`llm.ts` 的 unbilled），那一发没花钱，记进来会把账做虚。
   */
  add(row: Omit<LlmSpend, 'id' | 'createdAt'>): LlmSpend {
    const full: LlmSpend = { ...row, id: randomUUID(), createdAt: now() }
    db.exec('SAVEPOINT llm_record')
    try {
    db.prepare(
      `INSERT INTO llm_spend
       (id,sub,kind,ref,model,inputTokens,outputTokens,cachedTokens,cacheWriteTokens,yuan,points,latencyMs,attempts,routeGroup,createdAt,costKnown)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(full.id, full.sub, full.kind, full.ref, full.model, full.inputTokens, full.outputTokens,
      full.cachedTokens, full.cacheWriteTokens, full.yuan ?? 0, full.points,
      full.latencyMs ?? 0, full.attempts ?? 1, full.routeGroup ?? '', full.createdAt, full.yuan === null ? 0 : 1)
    const sid = row.sessionId ?? (['agent','session_title'].includes(row.kind) ? row.ref : null)
    const session = sid ? db.prepare('SELECT * FROM agent_sessions WHERE id=? AND ownerSub=?').get(sid,row.sub) : null
    const filmId = row.filmId !== undefined ? row.filmId : session?.filmId ? String(session.filmId) : row.kind === 'compose_prompts' ? row.ref : null
    const film = filmId ? db.prepare('SELECT title FROM films WHERE id=?').get(filmId) : null
    const persona = session ? agentList().find(p=>p.model===session.model && p.groupName===session.groupName) : null
    db.prepare('INSERT INTO llm_attribution(spendId,filmId,project,sessionId,assistant) VALUES (?,?,?,?,?)')
      .run(full.id,filmId || null,String(film?.title || ''),session ? String(session.id) : null,row.assistant ?? persona?.name ?? '')
    db.exec('RELEASE llm_record')
    return full
    } catch(error) { db.exec('ROLLBACK TO llm_record');db.exec('RELEASE llm_record');throw error }
  },
  /**
   * 按人汇总。**一次查全部人**，别在用户列表里一人一条 SQL ——
   * 那是 N+1，用户一多整张成员表就卡在这儿（artifacts 那几个汇总也是这么写的）。
   */
  totals(since = 0): Record<string, LlmSpendTotal> {
    const rows = db.prepare(
      `SELECT sub, CASE WHEN MIN(costKnown)=0 THEN NULL ELSE SUM(yuan) END AS yuan, SUM(points) AS points, COUNT(*) AS calls, MAX(createdAt) AS lastAt
       FROM llm_spend WHERE createdAt >= ? GROUP BY sub`,
    ).all(since) as unknown as { sub: string; yuan: number | null; points: number; calls: number; lastAt: number }[]
    const out: Record<string, LlmSpendTotal> = {}
    for (const r of rows) {
      out[r.sub] = {
        // 一分钱要到小数点后四位：单发常常只有几厘，取两位会把整列压成 0
        yuan: r.yuan === null ? null : Math.round(r.yuan * 10000) / 10000,
        points: Math.round(r.points * 100) / 100,
        calls: Number(r.calls),
        lastAt: r.lastAt ?? null,
      }
    }
    return out
  },
  /** 一个人的账。列表里没有的（一发都没跑过）回零，不回 undefined */
  byUser(sub: string, since = 0): LlmSpendTotal {
    return llmSpend.totals(since)[sub] ?? EMPTY_TOTAL
  },
  /** 最近这些笔。所有者要往回翻「这钱花在哪儿了」时用，默认一页 50 */
  recent(sub?: string, limit = 50): LlmSpend[] {
    const rows = (sub
      ? db.prepare('SELECT * FROM llm_spend WHERE sub = ? ORDER BY createdAt DESC LIMIT ?').all(sub, limit)
      : db.prepare('SELECT * FROM llm_spend ORDER BY createdAt DESC LIMIT ?').all(limit))
    return rows.map(row => ({ ...row, yuan: row.costKnown === 0 ? null : row.yuan })) as unknown as LlmSpend[]
  },
}

// ---------------------------------------------------------------- 幂等键

export const idem = {
  /**
   * 认领「这一下」。**返回 true 的那次才可以真的去花钱**，false 就是重发，直接回旧答复。
   *
   * 跟 `orders.claimCredit` / `artifacts.claimSettle` 同一招：靠一条语句的原子性，
   * 绝不先 SELECT 再 INSERT —— 那中间的窗口正好够两个重发都挤进去。
   * `INSERT OR IGNORE` 撞主键时 changes 是 0，这就是判据。
   */
  claim(key: string, sub: string): boolean {
    const r = db.prepare('INSERT OR IGNORE INTO idem (key, sub, createdAt) VALUES (?, ?, ?)').run(key, sub, now())
    return Number(r.changes) === 1
  },
  /**
   * 清掉过期的键。**一小时**：重启也就 30 秒，前端重发窗口 90 秒，
   * 一小时够宽了；再长下去这张表只会白占地方。开机扫一次就行，不用定时器。
   */
  prune(): number {
    const r = db.prepare('DELETE FROM idem WHERE createdAt < ?').run(now() - 3600_000)
    return Number(r.changes)
  },
}

interface GraphReplay {
  key: string
  sub: string
  filmId: string
  requestHash: string
  undo: string
  notes: string
  createdAt: number
}

export const graphReplays = {
  get(key: string, sub: string): GraphReplay | null {
    return (db.prepare('SELECT * FROM graph_replays WHERE key = ? AND sub = ?').get(key, sub) as
      | GraphReplay
      | undefined) ?? null
  },
  /** 必须和画布修改处在同一个事务里：要么节点和回放凭据一起成，要么一起不成。 */
  store(key: string, sub: string, filmId: string, requestHash: string, undo: unknown[], notes: string[] = []): void {
    db.prepare(
      'INSERT INTO graph_replays (key,sub,filmId,requestHash,undo,notes,createdAt) VALUES (?,?,?,?,?,?,?)',
    ).run(key, sub, filmId, requestHash, JSON.stringify(undo), JSON.stringify(notes), now())
  },
  prune(): number {
    const r = db.prepare('DELETE FROM graph_replays WHERE createdAt < ?').run(now() - 3600_000)
    return Number(r.changes)
  },
}

// ---------------------------------------------------------------- 画布

export const canvases = {
  list(filmId: string): Canvas[] {
    return db
      .prepare(
        'SELECT * FROM canvases WHERE filmId = ? ORDER BY sortOrder, createdAt, id',
      )
      .all(filmId) as unknown as Canvas[]
  },
  get(id: string): Canvas | null {
    return (db.prepare('SELECT * FROM canvases WHERE id = ?').get(id) as unknown as Canvas) ?? null
  },
  /**
   * 这部片的「第一张」。**排序键三个**（sortOrder, createdAt, id）——
   * 只按 sortOrder 排的话，同为 0 的几张谁在前是 SQLite 的心情，
   * 而这决定了没指定画布的新节点落到哪儿，同一次操作两次调用可能换一张。
   *
   * 没有就现建一张：迁移已经给存量片各补了一张，这里兜的是**迁移之后新建的片**
   * （films.create 会跟着建，但 CLI / 老快照导入这类路子未必经过它）。
   * 一张都没有的片子在下拉里是空的，用户点进去看到「没有画布」，
   * 而他实际上有一张白画布 —— 那是显示和事实对不上，不是空状态。
   */
  defaultId(filmId: string): string {
    const r = db
      .prepare(
        'SELECT id FROM canvases WHERE filmId = ? ORDER BY sortOrder, createdAt, id LIMIT 1',
      )
      .get(filmId) as { id: string } | undefined
    return r ? r.id : canvases.create(filmId).id
  },
  /** 新的排在末尾。名字空着就按现有张数取「画布 N」，重名不拦 */
  create(filmId: string, name?: string): Canvas {
    const top = (db
      .prepare('SELECT COALESCE(MAX(sortOrder), -1) AS s, COUNT(*) AS n FROM canvases WHERE filmId = ?')
      .get(filmId) as { s: number; n: number })
    const c: Canvas = {
      id: randomUUID(),
      filmId,
      name: (name ?? '').trim() || `画布 ${top.n + 1}`,
      sortOrder: top.s + 1,
      createdAt: now(),
      updatedAt: now(),
    }
    db.prepare(
      `INSERT INTO canvases (id, filmId, name, sortOrder, createdAt, updatedAt)
       VALUES (?,?,?,?,?,?)`,
    ).run(c.id, c.filmId, c.name, c.sortOrder, c.createdAt, c.updatedAt)
    return c
  },
  rename(id: string, name: string): Canvas | null {
    db.prepare('UPDATE canvases SET name = ?, updatedAt = ? WHERE id = ?').run(name.trim(), now(), id)
    return canvases.get(id)
  },
  /**
   * 删一张。**最后一张不给删** —— 一部片没有画布，画布页就没有能打开的东西，
   * 而「删空了自动补一张」等于把删除变成清空，用户以为删掉了其实换了一张同名的。
   * 上面的节点和边靠外键 ON DELETE CASCADE 一起走。
   */
  remove(id: string): { ok: boolean; reason?: string } {
    const c = canvases.get(id)
    if (!c) return { ok: false, reason: '画布不存在' }
    const n = (db.prepare('SELECT COUNT(*) AS n FROM canvases WHERE filmId = ?').get(c.filmId) as { n: number }).n
    if (n <= 1) return { ok: false, reason: '这是最后一张画布，删不得' }
    db.prepare('DELETE FROM canvases WHERE id = ?').run(id)
    return { ok: true }
  },
  /** 这张画布上有几个节点。删之前要告诉用户会连带删掉多少 */
  nodeCount(id: string): number {
    return (db.prepare('SELECT COUNT(*) AS n FROM nodes WHERE canvasId = ?').get(id) as { n: number }).n
  },
}

// ---------------------------------------------------------------- 节点图

type NodeRow = Omit<GraphNode, 'params' | 'data'> & { params: string; data: string }
const toNode = (r: NodeRow): GraphNode => ({
  ...r,
  params: json<Record<string, unknown>>(r.params, {}),
  data: json<Record<string, unknown>>(r.data, {}),
})

/** 顺序即下面 UPDATE 的绑定顺序，加字段要同时改两处 */
const NODE_FIELDS = [
  'type', 'name', 'x', 'y', 'w', 'h', 'parentId', 'z', 'refKind', 'refId', 'params', 'data',
] as const

export const nodes = {
  /**
   * 每个模型被几张卡点名用着 —— 后台停用之前要看得见这个数。
   *
   * 只数**卡上显式选了模型**的（params.model 那一格），没选的跟着影片默认走，
   * 不在这儿算。所以这个数是「停用它会让几张卡下不了单」的下界，不是全部影响面；
   * 界面上照这个口径写，别让人以为 0 就等于没人用。
   *
   * 走 json_extract 而不是读出来在 JS 里数：节点表是这个库里最大的一张。
   */
  countByModel(): Record<string, number> {
    const rows = db
      .prepare(
        `SELECT json_extract(params, '$.model') AS m, COUNT(*) AS n FROM nodes
         WHERE m IS NOT NULL AND m != '' GROUP BY m`,
      )
      .all() as { m: string; n: number }[]
    return Object.fromEntries(rows.map((r) => [r.m, r.n]))
  },
  /**
   * 不给 canvasId = **整部片的节点**，给了 = 那一张画布上的。
   *
   * 两种口径都是真需求，所以做成一个可选参数而不是两个函数：
   * 画布在画的是一张（多画布之后「整片」会把别的画布的卡片也摆进来），
   * 而导出、分享快照、Agent 通览整片要的就是全部。
   * 默认留给整片，是为了让三十来处老调用一行不改还是对的。
   */
  list(filmId: string, canvasId?: string | null): GraphNode[] {
    return (
      canvasId
        ? db
            .prepare('SELECT * FROM nodes WHERE filmId = ? AND canvasId = ? ORDER BY z, createdAt')
            .all(filmId, canvasId)
        : db.prepare('SELECT * FROM nodes WHERE filmId = ? ORDER BY z, createdAt').all(filmId)
    ).map((r) => toNode(r as NodeRow))
  },
  get(id: string): GraphNode | null {
    const r = db.prepare('SELECT * FROM nodes WHERE id = ?').get(id) as NodeRow | undefined
    return r ? toNode(r) : null
  },
  /** 找绑在某条领域数据上的节点。生成完了要知道该刷新画布上的哪一个 */
  byRef(filmId: string, refKind: NodeRefKind, refId: string): GraphNode | null {
    const r = db
      .prepare('SELECT * FROM nodes WHERE filmId = ? AND refKind = ? AND refId = ?')
      .get(filmId, refKind, refId) as NodeRow | undefined
    return r ? toNode(r) : null
  },
  count(filmId: string, canvasId?: string | null): number {
    return (
      canvasId
        ? (db.prepare('SELECT COUNT(*) AS n FROM nodes WHERE filmId = ? AND canvasId = ?')
            .get(filmId, canvasId) as { n: number })
        : (db.prepare('SELECT COUNT(*) AS n FROM nodes WHERE filmId = ?').get(filmId) as { n: number })
    ).n
  },
  /**
   * 卡片上还写着「运行中」的节点。**跨重启找僵尸用的**（见 run.ts 的 unstickRuns）。
   *
   * 「正在跑」这件事分两处记：内存里的 `runningNodes`（进程一死就没了）
   * 和节点自己 `data.run.status`（写在库里，进程死了它还在）。
   * 后者没人负责改回来，于是重启一次就留下一批永远转圈的卡。
   */
  running(filmId?: string): GraphNode[] {
    // 带 filmId 的那一支是给「画布正开着的那部片」用的：它每 4 秒轮一次，
    // 全库扫一遍没必要（见 run.ts 的 reapFilmSoon）
    const where = `json_extract(data,'$.run.status') = 'running'`
    const rows = filmId
      ? db.prepare(`SELECT * FROM nodes WHERE filmId = ? AND ${where}`).all(filmId)
      : db.prepare(`SELECT * FROM nodes WHERE ${where}`).all()
    return (rows as NodeRow[]).map(toNode)
  },
  create(filmId: string, input: Partial<GraphNode> & { type: NodeType }): GraphNode {
    const top = db
      .prepare('SELECT COALESCE(MAX(z),0) AS z FROM nodes WHERE filmId = ?')
      .get(filmId) as { z: number }
    /* 没指定就落在本片第一张画布上。画布 Agent、CLI 和手动操作都依赖这一默认值；
     * 脚本卡第三阶段会显式传自己的 canvasId，不会误落到第一张。 */
    const n: GraphNode = {
      id: input.id ?? randomUUID(),
      filmId,
      canvasId: input.canvasId ?? canvases.defaultId(filmId),
      type: input.type,
      name: input.name ?? '',
      x: input.x ?? 0,
      y: input.y ?? 0,
      w: input.w ?? null,
      h: input.h ?? null,
      parentId: input.parentId ?? null,
      // 新建的永远在最上层，否则新节点可能生在别人底下，看着像没建出来
      z: input.z ?? top.z + 1,
      refKind: input.refKind ?? null,
      refId: input.refId ?? null,
      params: input.params ?? {},
      data: input.data ?? {},
      createdAt: now(),
      updatedAt: now(),
    }
    db.prepare(
      `INSERT INTO nodes (id,filmId,canvasId,${NODE_FIELDS.join(',')},createdAt,updatedAt)
       VALUES (${new Array(NODE_FIELDS.length + 5).fill('?').join(',')})`,
    ).run(
      n.id, n.filmId, n.canvasId, n.type, n.name, n.x, n.y, n.w, n.h, n.parentId, n.z, n.refKind, n.refId,
      JSON.stringify(n.params), JSON.stringify(n.data), n.createdAt, n.updatedAt,
    )
    touchFilmActivity(n.filmId, 'canvas')
    return n
  },
  /**
   * 整行覆盖式更新。params / data 传进来是什么就存什么 ——
   * 要合并请调用方自己先合并，这里不猜：字段删除和字段未提供在 JSON 里长得一样。
   */
  update(id: string, patch: Partial<GraphNode>): GraphNode {
    const cur = nodes.get(id)
    if (!cur) throw new Error(`节点 ${id} 不存在`)
    /* canvasId 和 filmId 一样锁住：整行覆盖式更新里混进「换画布」会让边和节点分家
     * （边的画布是跟着源节点定的）。要挪画布走 nodes.moveToCanvas。 */
    const n = { ...cur, ...patch, id: cur.id, filmId: cur.filmId, canvasId: cur.canvasId, updatedAt: now() }
    db.prepare(
      `UPDATE nodes SET ${NODE_FIELDS.map((f) => `${f}=?`).join(',')}, updatedAt=? WHERE id=?`,
    ).run(
      n.type, n.name, n.x, n.y, n.w, n.h, n.parentId, n.z, n.refKind, n.refId,
      JSON.stringify(n.params), JSON.stringify(n.data), n.updatedAt, id,
    )
    // 生成跑起来、跑完会改 data.run —— 那是系统在动，不算「改画布」（生成那头 artifacts 会记）
    if (JSON.stringify(cur.data?.run ?? null) === JSON.stringify(n.data?.run ?? null)) touchFilmActivity(cur.filmId, 'canvas')
    return n
  },
  /** 拖动结束一次性存所有挪过的节点，不是一节点一请求 */
  move(filmId: string, moves: { id: string; x: number; y: number }[]): number {
    const stmt = db.prepare('UPDATE nodes SET x=?, y=?, updatedAt=? WHERE id=? AND filmId=?')
    let saved = 0
    for (const m of moves) saved += Number(stmt.run(m.x, m.y, now(), m.id, filmId).changes)
    if (saved) touchFilmActivity(filmId, 'canvas')
    return saved
  },
  /** 置顶。多选拖动时保持相对层级，所以按传入顺序依次抬 */
  raise(filmId: string, ids: string[]) {
    const top = (db.prepare('SELECT COALESCE(MAX(z),0) AS z FROM nodes WHERE filmId = ?')
      .get(filmId) as { z: number }).z
    const stmt = db.prepare('UPDATE nodes SET z=? WHERE id=? AND filmId=?')
    ids.forEach((id, i) => stmt.run(top + 1 + i, id, filmId))
  },
  /**
   * 把几个节点挪到另一张画布。**边跟着走**：一条边的两头都进了新画布才挪它，
   * 只挪了一头的边留在原处 —— 那种边在两张画布上都画不出来，
   * 但它还在库里，把两头都挪过去之后自己会归位（这一句就是那个「之后」）。
   */
  moveToCanvas(ids: string[], canvasId: string): number {
    if (!ids.length) return 0
    const marks = ids.map(() => '?').join(',')
    db.exec('BEGIN')
    try {
      const n = Number(
        db.prepare(`UPDATE nodes SET canvasId = ?, updatedAt = ? WHERE id IN (${marks})`)
          .run(canvasId, now(), ...ids).changes,
      )
      db.prepare(
        `UPDATE edges SET canvasId = ?
          WHERE sourceId IN (SELECT id FROM nodes WHERE canvasId = ?)
            AND targetId IN (SELECT id FROM nodes WHERE canvasId = ?)`,
      ).run(canvasId, canvasId, canvasId)
      db.exec('COMMIT')
      return n
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  },
  remove(id: string) {
    // 边靠外键级联删；子节点的 parentId 靠外键置空 —— 都在建表时声明了
    const film = (db.prepare('SELECT filmId FROM nodes WHERE id = ?').get(id) as { filmId: string } | undefined)?.filmId
    db.prepare('DELETE FROM nodes WHERE id = ?').run(id)
    touchFilmActivity(film, 'canvas')
  },
  clear(filmId: string) {
    db.prepare('DELETE FROM nodes WHERE filmId = ?').run(filmId)
  },
}

export const edges = {
  /** 口径同 nodes.list：不给 canvasId 就是整部片的边 */
  list(filmId: string, canvasId?: string | null): GraphEdge[] {
    return (
      canvasId
        ? db.prepare('SELECT * FROM edges WHERE filmId = ? AND canvasId = ?').all(filmId, canvasId)
        : db.prepare('SELECT * FROM edges WHERE filmId = ?').all(filmId)
    ) as unknown as GraphEdge[]
  },
  /** 上游有谁。执行一个节点时要先把入边上的产物取齐 */
  incoming(nodeId: string): GraphEdge[] {
    return db
      .prepare('SELECT * FROM edges WHERE targetId = ?')
      .all(nodeId) as unknown as GraphEdge[]
  },
  outgoing(nodeId: string): GraphEdge[] {
    return db
      .prepare('SELECT * FROM edges WHERE sourceId = ?')
      .all(nodeId) as unknown as GraphEdge[]
  },
  /**
   * 重复连同一对端口返回已有那条，不报错 —— 手连边点两下是常事。
   *
   * `createdAt` 可以指定，唯一的用途是**成批重建一张图时保住入边顺序**
   * （复制别人分享的项目走这条）：首帧尾帧、拼片先后全靠 `createdAt` 排
   * （`modes.ts` 的 `framesOf`），而一批边在同一毫秒内建完的话它们的时间戳是**相等的**，
   * 顺序就成了 SQLite 的心情。手连一条边的地方不要传，让它取当下。
   */
  create(filmId: string, e: {
    id?: string
    sourceId: string; targetId: string; sourceHandle?: string; targetHandle?: string
    createdAt?: number
  }): GraphEdge {
    /* 边的画布**跟着源节点定**，不让调用方传 —— 传了就有「边在 A 画布、
     * 两头节点在 B 画布」这种对不上的状态，而它从任何一张画布上看都是隐形的。 */
    /*
     * 同一个目标的一批边必须有严格递增的时间。`nodeInputs` 用它当拼片 / 参考图顺序，
     * 而 Date.now() 只有毫秒精度：Agent 一批 addEdge 常常全拿到同一个数，排序就退化成
     * SQLite 恰好吐出来的顺序。显式传 createdAt 的快照 / 撤销仍原样保留；普通新边则
     * 至少排在这个目标现有的最后一条之后。
     */
    const latest = db.prepare('SELECT COALESCE(MAX(createdAt),0) AS t FROM edges WHERE targetId = ?')
      .get(e.targetId) as { t: number }
    const row: GraphEdge = {
      id: e.id ?? randomUUID(),
      filmId,
      canvasId: nodes.get(e.sourceId)?.canvasId ?? canvases.defaultId(filmId),
      sourceId: e.sourceId,
      targetId: e.targetId,
      sourceHandle: e.sourceHandle ?? 'out',
      targetHandle: e.targetHandle ?? 'in',
      createdAt: e.createdAt ?? Math.max(now(), latest.t + 1),
    }
    db.prepare(
      `INSERT INTO edges (id,filmId,canvasId,sourceId,targetId,sourceHandle,targetHandle,createdAt)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(sourceId,sourceHandle,targetId,targetHandle) DO NOTHING`,
    ).run(row.id, row.filmId, row.canvasId, row.sourceId, row.targetId, row.sourceHandle, row.targetHandle, row.createdAt)
    touchFilmActivity(row.filmId, 'canvas')
    return (db.prepare(
      'SELECT * FROM edges WHERE sourceId=? AND sourceHandle=? AND targetId=? AND targetHandle=?',
    ).get(row.sourceId, row.sourceHandle, row.targetId, row.targetHandle) as unknown as GraphEdge)
  },
  remove(id: string) {
    db.prepare('DELETE FROM edges WHERE id = ?').run(id)
  },
}

// ---------------------------------------------------------------- 首页分享

/** 墙上列表不驮快照：一份快照是几十 KB 的 JSON，列一屏 20 块就是一兆多的白跑 */
const SHARE_COLS =
  'id,filmId,ownerSub,title,logline,cover,nodeCount,shotCount,copies,' +
  'status,reviewedBy,reviewedAt,reviewNote,createdAt,updatedAt,videos,template,publishedBy,' +
  '(SELECT COUNT(*) FROM share_likes l WHERE l.shareId = shares.id) AS likes'
/** 库里那一行 → Share：videos 是 JSON 文本，template 是 0/1 */
const asShare = (r: Record<string, unknown> | undefined): Share | null =>
  r ? { ...(r as unknown as Share), videos: json<ShareVideo[]>(String(r.videos ?? '[]'), []), template: Number(r.template ?? 1) !== 0, publishedBy: (r.publishedBy as string | null) ?? null } : null

export const shares = {
  /**
   * 全部，新的在前。**不分作用域** —— 分享出来的东西就是给所有人看的。
   *
   * 审核状态不在这儿过滤：墙要的是「通过的 + 我自己的」，管理台要的是「全部」，
   * 两种口径差在调用方一句 filter，塞进 SQL 反而要多开一个参数。
   */
  list(): Share[] {
    return (db.prepare(`SELECT ${SHARE_COLS} FROM shares ORDER BY updatedAt DESC`).all() as Record<string, unknown>[])
      .map((r) => asShare(r)!)
  },
  get(id: string): Share | null {
    return asShare(db.prepare(`SELECT ${SHARE_COLS} FROM shares WHERE id = ?`).get(id) as Record<string, unknown> | undefined)
  },
  /** 快照本体。只有「复制到我这儿」那一步要，所以单独取 */
  snapshotOf(id: string): ShareSnapshot | null {
    const r = db.prepare('SELECT snapshot FROM shares WHERE id = ?').get(id) as
      { snapshot: string } | undefined
    return r ? json<ShareSnapshot | null>(r.snapshot, null) : null
  },
  /** 这部片最近的一条（永久删除时报一声「首页上还挂着」用） */
  byFilm(filmId: string): Share | null {
    return asShare(db.prepare(`SELECT ${SHARE_COLS} FROM shares WHERE filmId = ? ORDER BY updatedAt DESC`).get(filmId) as Record<string, unknown> | undefined)
  },
  /** 这部片发过的全部（10-13 起一部片可以有好几条作品：已上架的不改，要换就撤掉再发一条新的） */
  listByFilm(filmId: string): Share[] {
    return (db.prepare(`SELECT ${SHARE_COLS} FROM shares WHERE filmId = ? ORDER BY createdAt DESC`).all(filmId) as Record<string, unknown>[])
      .map((r) => asShare(r)!)
  },
  /**
   * 发布一条新的（2026-10-13 起**每次都是新的一条**）。用户拍板：已上架的作品不改 ——「要么撤掉要么上新，不存在替换」。
   * 所以没有覆盖更新这条路了（原来 put 走同一个 id、更新就打回 pending）；还没上架的那条要重发，调用方先建新的再删旧的。
   */
  create(s: {
    id: string
    filmId: string
    ownerSub: string | null
    title: string
    logline: string
    cover: string | null
    snapshot: ShareSnapshot | null
    nodeCount: number
    shotCount: number
    videos: ShareVideo[]
    template: boolean
    publishedBy: string | null
    status: Share['status']
    reviewedBy?: string | null
    reviewNote?: string
  }): Share {
    const t = now()
    db.prepare(
      `INSERT INTO shares (id,filmId,ownerSub,title,logline,cover,snapshot,nodeCount,shotCount,copies,status,
        reviewedBy,reviewedAt,reviewNote,videos,template,publishedBy,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?)`,
    ).run(
      s.id, s.filmId, s.ownerSub, s.title, s.logline, s.cover, JSON.stringify(s.snapshot ?? null), s.nodeCount, s.shotCount,
      s.status, s.reviewedBy ?? null, s.reviewedBy ? t : 0, (s.reviewNote ?? '').slice(0, 200),
      JSON.stringify(s.videos), s.template ? 1 : 0, s.publishedBy, t, t,
    )
    return shares.get(s.id)!
  },

  /**
   * 审。**「更新分享」会把状态打回 pending**（上面那条 UPDATE 里写着），
   * 否则就是一个后门：先投一块干净的过审，再更新成别的东西，墙上换了内容却还挂着通过。
   */
  review(id: string, status: Share['status'], by: string, note = ''): Share | null {
    db.prepare('UPDATE shares SET status=?, reviewedBy=?, reviewedAt=?, reviewNote=? WHERE id=?')
      .run(status, by, now(), note.slice(0, 200), id)
    return shares.get(id)
  },
  /** 被复制次数 +1，返回新的数 */
  countCopy(id: string): number {
    db.prepare('UPDATE shares SET copies = copies + 1 WHERE id = ?').run(id)
    return shares.get(id)?.copies ?? 0
  },
  /**
   * 点赞 / 取消，返回这一下之后的状态。**同一下按两次就是一来一回**，不会加两个。
   *
   * 用 `INSERT … ON CONFLICT DO NOTHING` 的返回行数判「本来有没有」，而不是先查后写：
   * 先查后写在两个标签页同时按的时候会双双认为「还没点过」，然后一个插入一个撞主键报错。
   */
  toggleLike(id: string, sub: string): { liked: boolean; likes: number } {
    const ins = db
      .prepare('INSERT INTO share_likes (shareId,sub,createdAt) VALUES (?,?,?) ON CONFLICT DO NOTHING')
      .run(id, sub, now())
    // changes = 0 说明这一行本来就在 —— 那这一下的意思是「取消」
    const liked = Number(ins.changes) > 0
    if (!liked) db.prepare('DELETE FROM share_likes WHERE shareId = ? AND sub = ?').run(id, sub)
    return { liked, likes: shares.get(id)?.likes ?? 0 }
  },
  /**
   * 这个人点过赞的那些 id。墙上一次要判二三十块「我点过没有」，
   * 一块一问就是 N 次查询，一次全取回来在内存里 has 更省。
   */
  likedBy(sub: string): Set<string> {
    const rows = db.prepare('SELECT shareId FROM share_likes WHERE sub = ?').all(sub) as
      unknown as { shareId: string }[]
    return new Set(rows.map((r) => r.shareId))
  },

  /**
   * 撤下。**只删这一行，不删 `data/shares/<id>/` 里的图** ——
   * 已经复制走的项目正指着那些文件，删了就是把别人画布上的图抽走。
   * 跟「删片不删盘上的产物」是同一条规矩。
   */
  remove(id: string) {
    db.prepare('DELETE FROM shares WHERE id = ?').run(id)
  },
}

// ---------------------------------------------------------------- skills

/**
 * `users` 不是列，是**现数的** —— 一人一行的 `skill_uses` 一个 COUNT 就出来了。
 * 存成列的话就要在两处维护同一个数，而这个数只有列表和详情看，现数够快。
 */
const SKILL_COLS = `id,slug,ownerSub,kind,name,blurb,scenario,needs,yields,cover,category,output,
  prompt,graph,params,guidance,visibility,version,uses,builtin,createdAt,updatedAt,
  (SELECT COUNT(*) FROM skill_uses u WHERE u.skillId = skills.id) AS users`

type SkillRow = Omit<Skill, 'graph' | 'params' | 'guidance'> & {
  graph: string
  params: string
  guidance: string | null
}

const skillKindOf = (k: unknown): SkillKind => (k === 'guidance' || k === 'text' ? k : 'workflow')
const toSkill = (r: SkillRow): Skill => ({
  ...r,
  kind: skillKindOf(r.kind),
  output: (['guidance', 'video', 'audio', 'text'] as const).find((o) => o === r.output) ?? 'image',
  graph: json<unknown[]>(r.graph, []),
  params: json<Record<string, unknown>>(r.params, {}),
  guidance: r.guidance ? json<SkillGuidance | null>(r.guidance, null) : null,
})

export const skills = {
  /**
   * 一个人在面板里该看见的：**自己的 + 内置的 + 别人公开的**，各自的理由不一样 ——
   * 自己的是他的东西，内置的是我们上架的货，公开的是别人发布出来的。
   * 内置的 `ownerSub` 是 null（同 films 那条老规矩），所以不能拿 `ownerSub IS NULL`
   * 当「无主历史数据」处理，这张表从第一天就有 ownerSub。
   */
  list(sub: string | null, opt: { q?: string; category?: string; limit?: number; kinds?: SkillKind[] } = {}): Skill[] {
    const where = ['(builtin = 1 OR visibility = ' + "'public'" + (sub ? ' OR ownerSub = ?' : '') + ')']
    const args: unknown[] = sub ? [sub] : []
    // 只列这几种（2026-10-01 图纸型下线：调用方传 ['text','guidance']）。在 SQL 里筛，不在 LIMIT 之后筛 —— 否则藏掉的老图纸会把名额吃掉
    if (opt.kinds?.length) { where.push(`kind IN (${opt.kinds.map(() => '?').join(',')})`); args.push(...opt.kinds) }
    if (opt.q) {
      where.push('(name LIKE ? OR slug LIKE ? OR blurb LIKE ?)')
      const like = `%${opt.q}%`
      args.push(like, like, like)
    }
    if (opt.category && opt.category !== '推荐') {
      where.push('category = ?')
      args.push(opt.category)
    }
    const rows = db
      .prepare(
        `SELECT ${SKILL_COLS} FROM skills WHERE ${where.join(' AND ')}
         ORDER BY builtin DESC,
           CASE WHEN kind = 'guidance' AND slug = 'film-director' THEN 0
                WHEN kind = 'guidance' AND slug IN ('cully-hill-boys', 'popxtv-cully-hill-boys') THEN 1
                WHEN kind = 'guidance' THEN 2 ELSE 3 END,
           uses DESC, updatedAt DESC LIMIT ?`,
      )
      .all(...(args as never[]), (opt.limit ?? 50) as never) as SkillRow[]
    return rows.map(toSkill)
  },
  /** 「我的」页签：只有自己写的，草稿也在里面 */
  mine(sub: string | null, kinds?: SkillKind[]): Skill[] {
    const k = kinds?.length ? ` AND kind IN (${kinds.map(() => '?').join(',')})` : ''
    const rows = db
      .prepare(
        `SELECT ${SKILL_COLS} FROM skills WHERE ownerSub ${sub ? '= ?' : 'IS NULL'} AND builtin = 0${k}
         ORDER BY updatedAt DESC`,
      )
      .all(...((sub ? [sub] : []) as never[]), ...((kinds ?? []) as never[])) as SkillRow[]
    return rows.map(toSkill)
  },
  /** 「收藏」页签 */
  favorites(sub: string, kinds?: SkillKind[]): Skill[] {
    const k = kinds?.length ? ` AND kind IN (${kinds.map(() => '?').join(',')})` : ''
    const rows = db
      .prepare(
        `SELECT ${SKILL_COLS} FROM skills
         WHERE id IN (SELECT skillId FROM skill_favorites WHERE sub = ?)${k} ORDER BY updatedAt DESC`,
      )
      .all(sub, ...((kinds ?? []) as never[])) as SkillRow[]
    return rows.map(toSkill)
  },
  /** 这个人收藏了哪些（一次拉全，列表逐行判心形用它，别一行一个查询） */
  favSet(sub: string): Set<string> {
    const rows = db.prepare('SELECT skillId FROM skill_favorites WHERE sub = ?').all(sub) as
      { skillId: string }[]
    return new Set(rows.map((r) => r.skillId))
  },
  toggleFav(id: string, sub: string): boolean {
    const has = db.prepare('SELECT 1 FROM skill_favorites WHERE skillId = ? AND sub = ?').get(id, sub)
    if (has) {
      db.prepare('DELETE FROM skill_favorites WHERE skillId = ? AND sub = ?').run(id, sub)
      return false
    }
    db.prepare('INSERT INTO skill_favorites (skillId,sub,createdAt) VALUES (?,?,?)').run(id, sub, now())
    return true
  },
  get(id: string): Skill | null {
    const r = db.prepare(`SELECT ${SKILL_COLS} FROM skills WHERE id = ?`).get(id) as SkillRow | undefined
    return r ? toSkill(r) : null
  },
  /** 芯片和 `/` 菜单认的是 slug。前面那个斜杠调用方自己剥 */
  bySlug(slug: string): Skill | null {
    const r = db.prepare(`SELECT ${SKILL_COLS} FROM skills WHERE slug = ?`).get(slug) as
      SkillRow | undefined
    return r ? toSkill(r) : null
  },
  /**
   * 占一个没人用过的 slug。撞了就 `-2`、`-3` 往后数 ——
   * 让它报错也是一种做法，但那意味着用户「保存为 Skill」时要自己想一个没人用过的名字，
   * 而他根本看不见别人的 slug。
   */
  claimSlug(base: string): string {
    const clean = base.replace(/[^a-z0-9-]/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
      .toLowerCase().slice(0, 48) || 'skill'
    if (!skills.bySlug(clean)) return clean
    for (let i = 2; i < 200; i++) if (!skills.bySlug(`${clean}-${i}`)) return `${clean}-${i}`
    return `${clean}-${now()}`
  },
  create(s: Omit<Skill, 'users' | 'uses' | 'version' | 'createdAt' | 'updatedAt'>): Skill {
    db.prepare(
      `INSERT INTO skills (id,slug,ownerSub,kind,name,blurb,scenario,needs,yields,cover,category,output,
        prompt,graph,params,guidance,visibility,version,uses,builtin,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,0,?,?,?)`,
    ).run(
      s.id, s.slug, s.ownerSub, s.kind, s.name, s.blurb, s.scenario, s.needs, s.yields,
      s.cover, s.category, s.output, s.prompt,
      JSON.stringify(s.graph), JSON.stringify(s.params), s.guidance ? JSON.stringify(s.guidance) : null,
      s.visibility, s.builtin, now(), now(),
    )
    return skills.get(s.id)!
  },
  /**
   * 改。**改之前那一版先压进 `skill_versions`**，再把新的写上去，`version` +1。
   *
   * 为什么要留历史：一条 Skill 是会被反复调的（`POST /api/skills/:id/optimize`
   * 就是让模型重写提示词），而「上一版跑出来的效果更好」是常事。
   * 没有历史，用户唯一的回退办法是自己记得原文。
   */
  update(
    id: string,
    patch: Partial<
      Pick<
        Skill,
        'name' | 'blurb' | 'scenario' | 'needs' | 'yields' | 'cover' | 'category' | 'output'
        | 'kind' | 'prompt' | 'graph' | 'params' | 'guidance' | 'visibility'
      >
    >,
    note = '',
  ): Skill | null {
    const cur = skills.get(id)
    if (!cur) return null
    db.exec('BEGIN')
    try {
      db.prepare(
        `INSERT INTO skill_versions
           (id,skillId,version,kind,name,blurb,scenario,needs,yields,prompt,graph,params,guidance,note,createdAt)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        randomUUID(), id, cur.version, cur.kind, cur.name, cur.blurb,
        cur.scenario, cur.needs, cur.yields, cur.prompt,
        JSON.stringify(cur.graph), JSON.stringify(cur.params),
        cur.guidance ? JSON.stringify(cur.guidance) : null, note.slice(0, 200), now(),
      )
      const next = { ...cur, ...patch }
      db.prepare(
        `UPDATE skills SET kind=?,name=?,blurb=?,scenario=?,needs=?,yields=?,cover=?,category=?,output=?,
          prompt=?,graph=?,params=?,guidance=?,visibility=?,version=version+1,updatedAt=? WHERE id=?`,
      ).run(
        next.kind, next.name, next.blurb, next.scenario, next.needs, next.yields,
        next.cover, next.category, next.output, next.prompt,
        JSON.stringify(next.graph), JSON.stringify(next.params),
        next.guidance ? JSON.stringify(next.guidance) : null, next.visibility, now(), id,
      )
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
    return skills.get(id)
  },
  /** 历史，新的在前。不含当前那一版（它在 skills 表里） */
  versions(skillId: string): SkillVersion[] {
    const rows = db
      .prepare('SELECT * FROM skill_versions WHERE skillId = ? ORDER BY version DESC')
      .all(skillId) as (Omit<SkillVersion, 'graph' | 'params' | 'guidance'> & {
        graph: string
        params: string
        guidance: string | null
      })[]
    return rows.map((r) => ({
      ...r,
      kind: skillKindOf(r.kind),
      graph: json<unknown[]>(r.graph, []),
      params: json<Record<string, unknown>>(r.params, {}),
      guidance: r.guidance ? json<SkillGuidance | null>(r.guidance, null) : null,
    }))
  },
  remove(id: string) {
    db.prepare('DELETE FROM skills WHERE id = ? AND builtin = 0').run(id)
  },
  /**
   * 下架一条**内置**的。`remove` 故意只删 builtin = 0（用户删不了我们上架的货），
   * 这条是给 seedBuiltins 收回自己上过架的内置项用的 —— 2026-09-23 撤掉三条
   * MV 导演（RHYTHM / URBAN / PERFORMANCE）时加的。
   * 收藏和会话导演表都 ON DELETE CASCADE，跟着一起清。回 true = 真删了一行。
   */
  removeBuiltin(id: string): boolean {
    return db.prepare('DELETE FROM skills WHERE id = ? AND builtin = 1').run(id).changes > 0
  },
  /**
   * 用过一次。
   *
   * 两个数一起动：总次数 `uses` +1，人头表按 (skill, 人) 累加。
   * **同一个人反复用不涨人数** —— 大库卡片上那个 👥 才有意义。
   */
  reportUse(id: string, sub: string): { users: number; uses: number } {
    db.exec('BEGIN')
    try {
      db.prepare('UPDATE skills SET uses = uses + 1 WHERE id = ?').run(id)
      db.prepare(
        `INSERT INTO skill_uses (skillId,sub,n,firstAt,lastAt) VALUES (?,?,1,?,?)
         ON CONFLICT(skillId,sub) DO UPDATE SET n = n + 1, lastAt = excluded.lastAt`,
      ).run(id, sub, now(), now())
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
    const s = skills.get(id)
    return { users: s?.users ?? 0, uses: s?.uses ?? 0 }
  },
  /** 内置那批上架用：有就跳过，没有才建。启动时跑，不能每次重启都覆盖用户改过的 */
  hasSlug(slug: string): boolean {
    return !!db.prepare('SELECT 1 FROM skills WHERE slug = ?').get(slug)
  },
  countBuiltin(): number {
    return (db.prepare('SELECT COUNT(*) AS n FROM skills WHERE builtin = 1').get() as { n: number }).n
  },
}

type SkillDraftRow = Omit<SkillDraft, 'content' | 'transcript'> & { content: string | null; transcript: string }
const toSkillDraft = (r: SkillDraftRow): SkillDraft => ({
  ...r,
  mode: r.mode === 'update' || r.mode === 'test' ? r.mode : 'create',
  status: r.status === 'draft' || r.status === 'applied' ? r.status : 'interview',
  content: r.content ? json<SkillTextContent | null>(r.content, null) : null,
  transcript: json<SkillDraft['transcript']>(r.transcript, []),
})

/** 文字型 Skill 的草稿（skill_drafts 那张表的注释）。只认本人：每个方法都带 ownerSub，别人的 id 拿来也是查无此稿 */
export const skillDrafts = {
  create(d: { ownerSub: string; sessionId: string | null; skillId: string | null; mode: SkillDraft['mode']; content?: SkillTextContent | null }): SkillDraft {
    const id = randomUUID()
    db.prepare(
      `INSERT INTO skill_drafts (id,ownerSub,sessionId,skillId,mode,content,transcript,status,version,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,'[]',?,?,?,?)`,
    ).run(id, d.ownerSub, d.sessionId, d.skillId, d.mode, d.content ? JSON.stringify(d.content) : null,
      d.content ? 'draft' : 'interview', d.content ? 1 : 0, now(), now())
    return skillDrafts.get(id, d.ownerSub)!
  },
  get(id: string, ownerSub: string): SkillDraft | null {
    const r = db.prepare('SELECT * FROM skill_drafts WHERE id = ? AND ownerSub = ?').get(id, ownerSub) as SkillDraftRow | undefined
    return r ? toSkillDraft(r) : null
  },
  /** 这条会话里还没保存掉的最近一份（Skill 助手接着问、接着改的那一份） */
  openForSession(sessionId: string, ownerSub: string): SkillDraft | null {
    const r = db.prepare(
      `SELECT * FROM skill_drafts WHERE sessionId = ? AND ownerSub = ? AND status != 'applied'
       ORDER BY updatedAt DESC LIMIT 1`,
    ).get(sessionId, ownerSub) as SkillDraftRow | undefined
    return r ? toSkillDraft(r) : null
  },
  /** 写一版内容：版本 +1、状态进 draft */
  writeContent(id: string, ownerSub: string, content: SkillTextContent): SkillDraft | null {
    db.prepare(
      `UPDATE skill_drafts SET content = ?, status = 'draft', version = version + 1, updatedAt = ?
       WHERE id = ? AND ownerSub = ? AND status != 'applied'`,
    ).run(JSON.stringify(content), now(), id, ownerSub)
    return skillDrafts.get(id, ownerSub)
  },
  setTranscript(id: string, ownerSub: string, transcript: SkillDraft['transcript']) {
    db.prepare('UPDATE skill_drafts SET transcript = ?, updatedAt = ? WHERE id = ? AND ownerSub = ?')
      .run(JSON.stringify(transcript.slice(-80)), now(), id, ownerSub)
  },
  /** 改 / 测哪一条（Skill 助手问清楚之后定下来） */
  setTarget(id: string, ownerSub: string, skillId: string, mode: SkillDraft['mode']) {
    db.prepare('UPDATE skill_drafts SET skillId = ?, mode = ?, updatedAt = ? WHERE id = ? AND ownerSub = ?').run(skillId, mode, now(), id, ownerSub)
  },
  /** 保存掉了：记下写进了哪一条 Skill，之后这份草稿不再接受改动 */
  markApplied(id: string, ownerSub: string, skillId: string) {
    db.prepare(`UPDATE skill_drafts SET status = 'applied', skillId = ?, updatedAt = ? WHERE id = ? AND ownerSub = ?`)
      .run(skillId, now(), id, ownerSub)
  },
}

export const oauthFlows = {
  create(f: { state: string; codeVerifier: string; nonce: string; returnTo: string }) {
    // 10 分钟够走完跳转授权，久了就是异常
    db.prepare(
      'INSERT INTO oauth_flows (state,codeVerifier,nonce,returnTo,createdAt,expiresAt) VALUES (?,?,?,?,?,?)',
    ).run(f.state, f.codeVerifier, f.nonce, f.returnTo, now(), now() + 600_000)
    db.prepare('DELETE FROM oauth_flows WHERE expiresAt < ?').run(now())
  },
  /** 取一次就删 —— 授权码和 state 都是一次性的，防重放 */
  take(state: string): { codeVerifier: string; nonce: string; returnTo: string } | null {
    const r = db.prepare('SELECT * FROM oauth_flows WHERE state = ?').get(state) as
      | { codeVerifier: string; nonce: string; returnTo: string; expiresAt: number }
      | undefined
    db.prepare('DELETE FROM oauth_flows WHERE state = ?').run(state)
    if (!r || r.expiresAt < now()) return null
    return { codeVerifier: r.codeVerifier, nonce: r.nonce, returnTo: r.returnTo }
  },
}

// ---------------------------------------------------------------- artifacts

type ArtifactRow = Omit<Artifact, 'params' | 'selected' | 'settled' | 'refunded' | 'archive'>
  & { params: string; selected: number; settled: number; refunded: number }
const toArtifact = (r: ArtifactRow): Artifact => ({
  ...r,
  params: json<Record<string, unknown>>(r.params, {}),
  selected: r.selected === 1,
  // 这两列一直在 SELECT * 里跟着出来，只是没进过类型。2026-09-03 补上：
  // 失败卡要照直说「扣了没有、退了没有」，那两句必须是数出来的，不能按错误类别猜
  settled: r.settled === 1,
  refunded: r.refunded === 1,
  ...(r.path ? { archive: fileArchiveStatus(r.path) } : {}),
})

/** 候选元数据来自历史 params，逐项校验后再给接口和切主图使用。 */
export function artifactCandidates(a: Artifact | null | undefined): ArtifactCandidate[] {
  const raw = a?.params?.candidates
  if (!Array.isArray(raw)) return []
  const seen = new Set<number>()
  return raw.flatMap((value) => {
    if (!value || typeof value !== 'object') return []
    const row = value as Record<string, unknown>
    const index = Number(row.index)
    const path = typeof row.path === 'string' ? row.path : ''
    if (!Number.isInteger(index) || index < 0 || !path || seen.has(index)) return []
    seen.add(index)
    return [{
      index, path,
      mimeType: typeof row.mimeType === 'string' ? row.mimeType : 'image/png',
      width: Math.max(0, Math.floor(Number(row.width) || 0)),
      height: Math.max(0, Math.floor(Number(row.height) || 0)),
      size: typeof row.size === 'string' ? row.size : '',
      availableActions: Array.isArray(row.availableActions)
        ? row.availableActions.filter((x): x is string => typeof x === 'string' && Boolean(x))
        : [],
      actionable: row.actionable === true || (Array.isArray(row.availableActions) && row.availableActions.length > 0),
    }]
  }).sort((x, y) => x.index - y.index)
}

/** Presentation slots are separate from upstream candidate identity. Missing arrivals append, never reshuffle. */
export function artifactCandidateOrder(a: Artifact | null | undefined): number[] {
  const indexes = artifactCandidates(a).map(c => c.index)
  const stored = Array.isArray(a?.params.candidateDisplayOrder) ? a.params.candidateDisplayOrder : []
  const order = [...new Set([...stored.filter((i): i is number => typeof i === 'number' && indexes.includes(i)), ...indexes])]
  const main = artifactCandidates(a).find(c => c.path === a?.path)?.index ?? Number(a?.params.selectedCandidate)
  const at = order.indexOf(main)
  if (at > 0) [order[0], order[at]] = [order[at]!, order[0]!]
  return order
}

/**
 * 版本与「选中」的作用域。
 *
 * 挂在镜头或资产上的产物照旧按 (shotId, assetId, kind, tier) 算 ——
 * 这条不能动：同一镜头的产物可能来自 CLI、旧接口、画布三条路，
 * 要是画布跑的那批另起一套版本号，第 3 镜就会有两个 v1，选中也会互相顶。
 *
 * 只有既不属于镜头也不属于资产的游离产物才按节点算。
 * 不能无脑加一条 `AND nodeId IS ?`：那样同一镜的版本号会因为「哪个节点跑的」而分裂。
 */
const artifactScope = (a: { shotId: string | null; assetId: string | null; nodeId: string | null }) =>
  a.shotId || a.assetId
    ? { sql: 'shotId IS ? AND assetId IS ?', args: [a.shotId, a.assetId] }
    : { sql: 'shotId IS NULL AND assetId IS NULL AND nodeId IS ?', args: [a.nodeId] }

export const artifacts = {
  create(input: {
    shotId?: string | null
    filmId?: string | null
    /** 挂在资产上的产物（角色定妆照） */
    assetId?: string | null
    /** 画布上跑出它的节点。绑了镜头的节点两个都填 */
    nodeId?: string | null
    kind: ArtifactKind
    tier?: VideoTier | null
    model: string
    prompt: string
    params: Record<string, unknown>
    /** 谁触发的；不传即本机 CLI */
    userId?: string | null
  }): Artifact {
    if (!input.shotId && !input.assetId && !input.nodeId) {
      throw new Error('产物必须挂在某一镜、某个资产或某个节点上')
    }
    const scope = artifactScope({
      shotId: input.shotId ?? null,
      assetId: input.assetId ?? null,
      nodeId: input.nodeId ?? null,
    })
    const prev = db
      .prepare(
        `SELECT COALESCE(MAX(variant),0) AS v FROM artifacts
         WHERE ${scope.sql} AND kind=? AND tier IS ?`,
      )
      .get(...(scope.args as never[]), input.kind, input.tier ?? null) as { v: number }
    const a: Artifact = {
      id: randomUUID(),
      shotId: input.shotId ?? null,
      filmId: input.filmId ?? null,
      assetId: input.assetId ?? null,
      nodeId: input.nodeId ?? null,
      kind: input.kind,
      tier: input.tier ?? null,
      variant: prev.v + 1,
      status: 'pending',
      jobId: null,
      model: input.model,
      prompt: input.prompt,
      params: input.params,
      path: null,
      points: null,
      /* NULL = 跟 points 一样。只有配过价、两个数真不一样时 persist() 才写它 */
      upstreamPoints: null,
      // 新建那一刻两件都还没发生。真值由 claimSettle / claimRefund 那两条 UPDATE 写
      settled: false,
      refunded: false,
      error: null,
      selected: false,
      userId: input.userId ?? null,
      createdAt: now(),
      updatedAt: now(),
    }
    db.prepare(
      `INSERT INTO artifacts (id,shotId,filmId,assetId,nodeId,kind,tier,variant,status,jobId,model,prompt,
        params,path,points,error,selected,userId,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)`,
    ).run(
      a.id, a.shotId, a.filmId, a.assetId, a.nodeId, a.kind, a.tier, a.variant, a.status, a.jobId,
      a.model, a.prompt, JSON.stringify(a.params), a.path, a.points, a.error, a.userId,
      a.createdAt, a.updatedAt,
    )
    touchFilmActivity(a.filmId, a.kind)
    return a
  },
  get(id: string): Artifact | null {
    const r = db.prepare('SELECT * FROM artifacts WHERE id = ?').get(id) as ArtifactRow | undefined
    return r ? toArtifact(r) : null
  },
  patch(id: string, patch: Partial<Pick<Artifact,
    'status' | 'jobId' | 'path' | 'points' | 'upstreamPoints' | 'error' | 'nodeId'>>) {
    const sets: string[] = []
    const vals: unknown[] = []
    for (const [k, v] of Object.entries(patch)) {
      sets.push(`${k}=?`)
      vals.push(v as never)
    }
    if (!sets.length) return
    sets.push('updatedAt=?')
    vals.push(now(), id)
    db.prepare(`UPDATE artifacts SET ${sets.join(',')} WHERE id=?`).run(...(vals as never[]))
    // 生成收尾（成了 / 败了）也算这部片有动静；轮询里只改 jobId、points 的那些不算
    if (patch.status) {
      const r = db.prepare('SELECT filmId, kind FROM artifacts WHERE id = ?').get(id) as { filmId: string | null; kind: string } | undefined
      if (r) touchFilmActivity(r.filmId, r.kind)
    }
  },
  /**
   * 某个模型历次成功交付的记录，新的在前。
   *
   * 只有一个用途：判断它到底兑不兑现声明的那些能力。**声明和兑现是两回事**，
   * 两个方向都出现过 ——
   *   声明多于兑现：网关 schema 说图片有 1K/2K/4K 三档，实测 gemini_y 三档都回 ~1.05 MP。
   *   兑现多于声明：`capabilities.generateAudio` 说 Veo 3.1 Lite 不出同期声，
   *     实测它回来的 mp4 带一条 8 秒 AAC，逐秒响度 -21/-19/-34/-23 dB，跟着剧情起伏。
   * 所以能力只能量，不能读。
   *
   * **兑现是「模型 + 渠道」的属性，不是模型的属性。** 同一个 nanopro，渠道Y 上请 2K/4K
   * 回来的都是 1376x768，而 gpt-image-2 在 x03 上是真给 2048x1152 和 3840x2160 的 ——
   * 不按渠道分开问，就会拿一条渠道的短板去判另一条渠道的死刑。传了 `channel`
   * 就只算那条渠道的记录（限额也在 SQL 里就分好，免得被跑得多的那条挤出窗口）。
   */
  deliveredBy(
    model: string,
    kind: ArtifactKind = 'image',
    limit = 60,
    channel?: string | null,
  ): Artifact[] {
    const rows = db
      .prepare(
        `SELECT * FROM artifacts WHERE kind=? AND model=? AND status='completed'
         ${channel ? `AND json_extract(params,'$.channel')=?` : ''}
         ORDER BY createdAt DESC LIMIT ?`,
      )
      .all(...([kind, model, ...(channel ? [channel] : []), limit] as never[])) as ArtifactRow[]
    return rows.map(toArtifact)
  },
  /**
   * 某个模型历次下单的**成败**记录，新的在前。成功失败都要。
   *
   * `deliveredBy` 只看成功的那些，因为它问的是「回来的东西对不对」。
   * 这一条问的是另一件事：**这一单网关收不收**。答案只写在失败的那几行里，
   * 成功的行里根本没有这个信息，所以不能复用上面那条。
   *
   * 真实来历：网关的 `/v1/videos/models` 把 `first_last_frame` 列进 minimax-h3-2k
   * 的 modes，实际下单四次全被 400 unsupported_parameter 顶回来（2026-08-07）。
   * 声明和受理是两回事，跟 `deliveredBy` 那两个方向并列的第三种走样。
   */
  ordersBy(model: string, kind: ArtifactKind = 'video', limit = 120): Artifact[] {
    const rows = db
      .prepare(
        `SELECT * FROM artifacts WHERE kind=? AND model=?
         ORDER BY createdAt DESC LIMIT ?`,
      )
      .all(kind, model, limit) as ArtifactRow[]
    return rows.map(toArtifact)
  },
  /**
   * 近一段时间每条渠道的成败记录，**全站一起算**（用户拍的板，2026-08-18：
   * 「根据近期用户尝试成功的渠道优先为其他用户或当前用户所有的任务优先」）。
   *
   * 为什么必须跨用户：一条中转渠道是死是活跟谁在用没关系。只按自己那几单算，
   * 新用户第一单永远是拿最便宜那条去试雷，而别人十分钟前刚在这条上失败三次。
   *
   * 返回两张表：
   *   - `byModel`：`模型\n渠道` → {ok,bad}。判「这条渠道现在还给不给这个模型出图」要用它，
   *     因为渠道活着但不接某个模型是常态（库里 28 次 `invalid_channel`）。
   *   - `byChannel`：渠道 → {ok,bad}。这个模型还没有记录时的兜底。
   *
   * 算的是**实际服务方** `servedBy`，拿不到才退回请求的那条 `channel`
   * （`noteRouting` 那段：交给 auto 路由的单子只有 servedBy 说得清是谁给的）。
   * 没有渠道名的（auto 且网关没报 routing）不进统计 —— 记到一个假的 key 上，
   * 会让排序按一条不存在的渠道做决定。
   */
  channelHealth(sinceMs: number, notChannelsFault: (error: string) => boolean = () => false): {
    byModel: Map<string, { ok: number; bad: number }>
    byChannel: Map<string, { ok: number; bad: number }>
  } {
    const rows = db
      .prepare(
        `SELECT model, status, error, params FROM artifacts
         WHERE createdAt >= ? AND status IN ('completed','failed')`,
      )
      .all(sinceMs) as { model: string | null; status: string; error: string | null; params: string }[]
    const byModel = new Map<string, { ok: number; bad: number }>()
    const byChannel = new Map<string, { ok: number; bad: number }>()
    const bump = (m: Map<string, { ok: number; bad: number }>, k: string, ok: boolean) => {
      const cur = m.get(k) ?? { ok: 0, bad: 0 }
      if (ok) cur.ok++
      else cur.bad++
      m.set(k, cur)
    }
    for (const r of rows) {
      let p: Record<string, unknown> = {}
      try {
        p = JSON.parse(r.params || '{}') as Record<string, unknown>
      } catch {
        continue
      }
      const ch = String(p.servedBy || p.channel || '')
      if (!ch || ch === 'auto') continue
      // 不是渠道的错的失败（审核拦截之类）不进账：既不算它好也不算它坏，见调用方 healthOf
      if (r.status === 'failed' && notChannelsFault(r.error ?? '')) continue
      const ok = r.status === 'completed'
      bump(byChannel, ch, ok)
      if (r.model) bump(byModel, `${r.model}\n${ch}`, ok)
    }
    return { byModel, byChannel }
  },
  /**
   * 往 params 里并进几个键。
   *
   * 目前唯一的用途是记「这一单实际回来的尺寸」（`delivered`）—— 它是判断某个模型
   * 到底兑不兑现 aspectRatio / imageSize 的唯一依据，而那件事不能写死在代码里。
   * 走 params 而不是新开一列：加列要停机演练，
   * 而这本来就是「这一单怎么下的、回来了什么」的一部分。
   */
  mergeParams(id: string, extra: Record<string, unknown>) {
    const cur = artifacts.get(id)
    if (!cur) return
    db.prepare('UPDATE artifacts SET params=?, updatedAt=? WHERE id=?').run(
      JSON.stringify({ ...(cur.params ?? {}), ...extra }),
      now(),
      id,
    )
  },
  /** 采用某一版；同作用域（镜头/资产，或游离产物的节点）下其余版本自动取消选中 */
  select(id: string) {
    const a = artifacts.get(id)
    if (!a) throw new Error(`产物 ${id} 不存在`)
    // 三样都没有 = 节点被删后留下的孤儿。按作用域找会匹配到库里所有孤儿，
    // 选中一张就把别人全取消 —— 这种只改自己这一行。
    if (!a.shotId && !a.assetId && !a.nodeId) {
      return void db.prepare('UPDATE artifacts SET selected=1 WHERE id=?').run(id)
    }
    const scope = artifactScope(a)
    db.prepare(
      `UPDATE artifacts SET selected = CASE WHEN id = ? THEN 1 ELSE 0 END
       WHERE ${scope.sql} AND kind=? AND tier IS ?`,
    ).run(id, ...(scope.args as never[]), a.kind, a.tier)
  },
  /**
   * 同一次 MJ / NIJI 任务里切主图。只换这条 artifact 的 path 和选择下标，
   * 不新建 variant、不改 selected、不碰 points，因而不会造成二次计费或断开节点连线。
   */
  selectCandidate(id: string, index: number): Artifact {
    const a = artifacts.get(id)
    if (!a) throw new Error(`产物 ${id} 不存在`)
    if (a.kind !== 'image' || a.status !== 'completed') throw new Error('只有已完成的图片产物能切主图')
    const hit = artifactCandidates(a).find((c) => c.index === index)
    if (!hit) throw new Error(`候选 ${index} 不存在`)
    const order = artifactCandidateOrder(a)
    const at = order.indexOf(hit.index)
    if (at > 0) [order[0], order[at]] = [order[at]!, order[0]!]
    const params = { ...(a.params ?? {}), selectedCandidate: hit.index, candidateDisplayOrder: order }
    const ownTransaction = !db.isTransaction
    if (ownTransaction) db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('UPDATE artifacts SET path=?, params=?, updatedAt=? WHERE id=?').run(
        hit.path, JSON.stringify(params), now(), id,
      )
      /*
       * 镜头卡的引用每次都从 selected artifact 现取 path，会自然跟着上面的 UPDATE。
       * 定妆照不同：资产把当前主图路径实存在 refImages 里，所以必须在同一事务内替换；
       * 不然画布已经显示候选 3，下一张图仍拿候选 1 当角色锚。
       */
      if (a.assetId) {
        const asset = assets.get(a.assetId)
        if (asset) {
          const refs = asset.refImages.map((p) => p === a.path ? hit.path : p)
          if (!refs.includes(hit.path)) refs.push(hit.path)
          assets.update(asset.id, { refImages: [...new Set(refs)].slice(-8) })
        }
      }
      if (ownTransaction) db.exec('COMMIT')
    } catch (err) {
      if (ownTransaction && db.isTransaction) db.exec('ROLLBACK')
      throw err
    }
    return artifacts.get(id)!
  },
  /**
   * 按落盘路径倒查是哪一条产物。下载时给文件起名用的 ——
   * 盘上是 `a3f9c1....png`，用户下下来想看到的是「雨夜-第1镜-静帧.png」。
   *
   * 没建索引：这条只在点下载时走一次，而 artifacts 是几百行的量级。
   * 等它变成几十万行再说，那时全表扫描才开始值得一个索引。
   */
  byPath(path: string): Artifact | null {
    const r = db.prepare(
      `SELECT DISTINCT a.* FROM artifacts a
       LEFT JOIN json_each(CASE WHEN json_valid(a.params) THEN a.params ELSE '{}' END, '$.candidates') c
       WHERE a.path = ? OR json_extract(c.value, '$.path') = ?
       LIMIT 1`,
    ).get(path, path) as
      | ArtifactRow
      | undefined
    return r ? toArtifact(r) : null
  },
  forShot(shotId: string): Artifact[] {
    const rows = db
      .prepare('SELECT * FROM artifacts WHERE shotId = ? ORDER BY kind, tier, variant')
      .all(shotId) as ArtifactRow[]
    return rows.map(toArtifact)
  },
  forAsset(assetId: string): Artifact[] {
    const rows = db
      .prepare('SELECT * FROM artifacts WHERE assetId = ? ORDER BY variant')
      .all(assetId) as ArtifactRow[]
    return rows.map(toArtifact)
  },
  /**
   * 一批资产的定妆照，按 assetId 分好组。
   *
   * 资产列表要给每一个都带上「这次跑到哪儿了」，一个一个 `forAsset` 就是 N+1 ——
   * 而这条列表是别人的 AI 轮询得最勤的一条（它就是靠它判断定妆照出没出来）。
   *
   * 空数组直接回空 Map：`IN ()` 在 SQLite 里是语法错。
   */
  forAssets(ids: string[]): Map<string, Artifact[]> {
    const out = new Map<string, Artifact[]>()
    if (!ids.length) return out
    const rows = db
      .prepare(
        `SELECT * FROM artifacts WHERE assetId IN (${ids.map(() => '?').join(',')}) ` +
          `ORDER BY createdAt, variant`,
      )
      .all(...(ids as never[])) as ArtifactRow[]
    for (const r of rows) {
      const a = toArtifact(r)
      const bucket = out.get(a.assetId!)
      if (bucket) bucket.push(a)
      else out.set(a.assetId!, [a])
    }
    return out
  },
  /**
   * 这部片出过的东西，新的在前。给画布 ＋菜单的「从生成历史选择」用。
   *
   * **图和视频都列**（2026-08-15 改的）。原来这儿写死 `kind = 'image'`，理由是
   * 「素材节点拿着的是一张图，视频列出来点了没有东西可建」——
   * 那句话在写下的时候是对的，现在**过期了**：素材节点从收视频那一轮起就两样都收
   * （`nodeTypes.ts` 的 upload：「图和视频都收……收视频只是把 sniffImage 换成认视频魔数」），
   * 画布上也早就按 `isVidPath` 分叉，视频路径走的是视频节点同一条播放条
   * （`canvas.ts` 的 nodeBody upload 分支）。也就是说挑一段视频回来，
   * 建出来的卡是能放的 —— 挡着它反倒成了「明明支持却挑不到」。
   *
   * 拉片（`kind='breakdown'`）照旧不列：那一条**本来就没有文件**，搬不回画布。
   * 现在的判据是 path 非空 + 成功，`breakdown` 自然落在外面，不用单独写一条。
   *
   * 也**只列有 path 的成功产物**：跑砸的那些 path 是空的，
   * 摆进来是一格永远加载不出来的破图。要看全部（含跑砸的）那是账本 `ledger()`。
   */
  history(filmId: string, limit = 120): Artifact[] {
    const rows = db
      .prepare(
        `SELECT * FROM artifacts
         WHERE filmId = ? AND kind IN ('image','video') AND status = 'completed' AND path IS NOT NULL
         ORDER BY createdAt DESC, variant DESC LIMIT ?`,
      )
      .all(filmId, limit) as ArtifactRow[]
    return rows.map(toArtifact)
  },
  /**
   * 这部片的**全部**出品流水，图和视频都算，新的在前。给画布底部条那颗「生成历史」用。
   *
   * 和上面 `history()` 的分工是「这份是账本，那份是货架」：
   * 货架只能摆能搬回画布的东西（所以只有图）；账本要对得上钱，
   * 跑砸的那些也得在 —— 一次失败的重跑照样可能已经扣了点，
   * 账本上没有它，人就会拿着扣费记录来问「这笔是哪儿来的」。
   *
   * 所以这里**不筛 status、不筛 path**，只按时间倒着列。
   */
  ledger(filmId: string, limit = 200): Artifact[] {
    const rows = db
      .prepare(
        `SELECT * FROM artifacts WHERE filmId = ?
         ORDER BY createdAt DESC, variant DESC LIMIT ?`,
      )
      .all(filmId, limit) as ArtifactRow[]
    return rows.map(toArtifact)
  },
  /**
   * 把一份**已经出好的**产物再挂一份到新节点上 —— 复制 / 创建副本用。
   *
   * 非有不可，因为画布上一个节点的画面不在节点行里，在 `artifacts` 里按 `nodeId` 索引
   * （`nodeArtifact()`）。只复制节点行的话，副本落地就是一张空卡：
   * 参数、提示词、名字全在，画面没了，人会以为复制失败。
   *
   * `points` 写 0 不写原值：复制没有再花一分钱。照抄原值的话这部片的总账会随
   * ⌘D 一路虚涨，而账是用来对扣费的 —— 那比少显示一个数字严重得多。
   * `path` 是同一份文件（两行指同一张图）：这是引用不是拷贝，所以**删副本不能删文件**
   * ——`artifacts` 本来就没有删文件这条路，保持原样即可。
   * `jobId` 也不带：那是网关任务号，带过来会让「收任务」把同一个任务收两遍。
   */
  copyToNode(src: Artifact, nodeId: string, filmId: string | null): Artifact {
    const scope = artifactScope({ shotId: null, assetId: null, nodeId })
    const prev = db
      .prepare(
        `SELECT COALESCE(MAX(variant),0) AS v FROM artifacts
         WHERE ${scope.sql} AND kind=? AND tier IS ?`,
      )
      .get(...(scope.args as never[]), src.kind, src.tier) as { v: number }
    const a: Artifact = {
      ...src,
      id: randomUUID(),
      shotId: null,
      assetId: null,
      nodeId,
      filmId: filmId ?? src.filmId,
      variant: prev.v + 1,
      jobId: null,
      points: 0,
      selected: false,
      createdAt: now(),
      updatedAt: now(),
    }
    db.prepare(
      `INSERT INTO artifacts (id,shotId,filmId,assetId,nodeId,kind,tier,variant,status,jobId,model,prompt,
        params,path,points,error,selected,userId,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)`,
    ).run(
      a.id, a.shotId, a.filmId, a.assetId, a.nodeId, a.kind, a.tier, a.variant, a.status, a.jobId,
      a.model, a.prompt, JSON.stringify(a.params), a.path, a.points, a.error, a.userId,
      a.createdAt, a.updatedAt,
    )
    return a
  },
  /**
   * 把删节点时被外键置空的产物重新挂回原节点。
   *
   * `artifacts.nodeId` 是 `ON DELETE SET NULL`：删卡不删花钱产出的文件是对的，
   * 但 Ctrl+Z 重建同 id 节点之后，SQLite 不会替我们猜那些孤儿原来属于谁。
   * 所以 removeNode 的逆操作会带回删前那批 artifact id，并在 addNode 落地后走这里复挂。
   *
   * 只认同一部片、且此刻仍是孤儿的行。若产物后来已经被别处接走，不从新归属手里抢回来。
   */
  restoreNodeBindings(ids: readonly string[], nodeId: string, filmId: string): number {
    if (!ids.length) return 0
    const put = db.prepare(
      'UPDATE artifacts SET nodeId = ?, updatedAt = ? WHERE id = ? AND filmId = ? AND nodeId IS NULL',
    )
    let restored = 0
    for (const id of ids) restored += Number(put.run(nodeId, now(), id, filmId).changes)
    return restored
  },
  /** 某个节点跑出来的全部产物（含绑了镜头的） */
  forNode(nodeId: string): Artifact[] {
    const rows = db
      .prepare('SELECT * FROM artifacts WHERE nodeId = ? ORDER BY kind, tier, variant')
      .all(nodeId) as ArtifactRow[]
    return rows.map(toArtifact)
  },
  /** 当前采用的那一版；没有显式选中时退回最新一条成功的 */
  selected(shotId: string, kind: ArtifactKind, tier: VideoTier | null): Artifact | null {
    const r = db
      .prepare(
        `SELECT * FROM artifacts WHERE shotId=? AND kind=? AND tier IS ? AND status='completed'
         ORDER BY selected DESC, variant DESC LIMIT 1`,
      )
      .get(shotId, kind, tier) as ArtifactRow | undefined
    return r ? toArtifact(r) : null
  },
  /**
   * 这个节点自己跑出来的「当前版」。
   *
   * **不能筛 shotId。** 原来这儿写着 `shotId IS NULL`，理由是「绑了镜头的节点要走
   * selected()」—— 但那个判断在调用方（`refKind === 'shot'` 那两支），
   * 到得了这儿的节点一定没绑镜头。而产物上的 shotId 是**运行时从上游继承来的**：
   * `shotOf()` 认的是 `n.refKind` **或者任意一条上游带来的镜头**，
   * 所以一个没绑镜头的视频节点，只要上游那张静帧绑着第 4 镜，
   * 跑出来的产物就会被盖上 shotId=第4镜。
   *
   * 于是这个节点掉进两条查询中间的缝里：卡片走这儿（要求 shotId 为空，查不到），
   * 也走不了 `selected()`（那条要求节点自己 refKind==='shot'）。
   * 画面明明在盘上、HTTP 也取得回来，卡片却一直写着「还没有视频」，
   * 刷新没用 —— 因为库里就查不出来。2026-08-11 用户报的就是这个：
   * 一个节点为此重跑了三次（v1/v2/v3 全部 completed，105 点），
   * 每一次都在卡片上消失。
   *
   * 顺带解开的还有两处：`outputFiles()` 也走这儿 —— 所以这些视频对下游是不存在的，
   * 「按连线把片段拼起来」自然拼不到它们（`clipFile()` 同一个函数）。
   *
   * assetId 仍然要筛：定妆照那批在资产墙上有自己的出口，节点卡片不抢那一份。
   */
  selectedForNode(nodeId: string, kind: ArtifactKind, tier: VideoTier | null): Artifact | null {
    const r = db
      .prepare(
        `SELECT * FROM artifacts
         WHERE nodeId=? AND assetId IS NULL AND kind=? AND tier IS ?
           AND status='completed' AND path IS NOT NULL
         ORDER BY selected DESC, variant DESC LIMIT 1`,
      )
      .get(nodeId, kind, tier) as ArtifactRow | undefined
    return r ? toArtifact(r) : null
  },
  /**
   * 这部片子**最近跑出来的一张图**，项目卡封面的最后一档回落。
   *
   * 为什么要有它：封面原来只有「第一镜选中的静帧」这一条回落，而那条只认**镜头**。
   * 画布优先之后，一部片子可以一个镜头都没有、画布上却摆着几十张图 ——
   * 2026-08-16 数了线上 18 个项目，7 个没封面，其中 5 个是零镜头，
   * 「拉片测试」更极端：库里 51 张图，卡上还是个占位图标。那不是没东西可显示，
   * 是这条链根本没往画布看。
   *
   * 排除 assetId：角色定妆照在资产墙上有自己的出口，不该跑出来当片子的脸。
   * 取最近而不是最早：项目卡本来就是按 updatedAt 排的，封面跟着「现在长什么样」走；
   * 想钉死某一张，卡片 ⋯ 菜单里的「修改封面」写进 films.cover，那一档优先级最高。
   */
  latestImage(filmId: string): string | null {
    const r = db
      .prepare(
        `SELECT path FROM artifacts
         WHERE filmId=? AND assetId IS NULL AND kind='image'
           AND status='completed' AND path IS NOT NULL
         ORDER BY createdAt DESC LIMIT 1`,
      )
      .get(filmId) as { path?: string } | undefined
    return r?.path ?? null
  },
  /**
   * 实际花费（网关返回的真实扣点，不是估算）。
   * 不传 filmId 就是全局总账 —— 角色定妆照不属于任何影片，只在总账里。
   */
  spend(filmId?: string): { points: number; images: number; videos: number } {
    const sql = `SELECT COALESCE(SUM(CASE WHEN refunded = 1 THEN 0 ELSE points END),0) AS points,
              COALESCE(SUM(CASE WHEN kind='image' AND status='completed' THEN 1 ELSE 0 END),0) AS images,
              COALESCE(SUM(CASE WHEN kind='video' AND status='completed' THEN 1 ELSE 0 END),0) AS videos
       FROM artifacts`
    const r = filmId
      ? db.prepare(`${sql} WHERE filmId = ?`).get(filmId)
      : db.prepare(sql).get()
    return r as unknown as { points: number; images: number; videos: number }
  },
  /**
   * 某个用户累计花掉的真实点数，充值结算的依据。
   *
   * **退过款的不算。** 这一列是给用户看的「你花了多少」，也是每日上限的分母 ——
   * 一笔已经退回他账上的钱要是还挂在这儿，他既看着像花了、又占着当天的额度，
   * 等于退了个寂寞。
   */
  spendByUser(sub: string): number {
    const r = db
      .prepare('SELECT COALESCE(SUM(points),0) AS p FROM artifacts WHERE userId = ? AND refunded = 0')
      .get(sub) as { p: number }
    return r.p
  },
  /**
   * 某个用户最近一次真花钱的那笔，给所有者的成员面板用。
   *
   * 判断「这个人在干什么」不能看影片 —— 影片是流程第二步才出现的东西，
   * 而人在第一步（建资产、出定妆照）就已经在花钱了。有人建了 4 个资产花掉 14 点、
   * 一部片都还没建，在所有按影片算的视图里他是隐形的。产物才是每一次花钱的落点，
   * 不管它挂在镜头上、节点上还是资产上，所以「最后活动」看这张表最准。
   */
  lastByUser(sub: string): { kind: string; createdAt: number; assetId: string | null; filmId: string | null } | null {
    return (db
      .prepare(
        `SELECT kind, createdAt, assetId, filmId FROM artifacts
          WHERE userId = ? AND points > 0 ORDER BY createdAt DESC LIMIT 1`,
      )
      .get(sub) ?? null) as { kind: string; createdAt: number; assetId: string | null; filmId: string | null } | null
  },
  /** 某个用户从 `since` 起花掉的点数，每日上限据此判定。退过款的不算，理由同上 */
  spentSince(sub: string, since: number): number {
    const r = db
      .prepare(
        'SELECT COALESCE(SUM(points),0) AS p FROM artifacts WHERE userId = ? AND createdAt >= ? AND refunded = 0',
      )
      .get(sub, since) as { p: number }
    return r.p
  },
  /**
   * 认领这一笔的扣款权。**只有返回 true 的那次调用才可以真扣钱。**
   *
   * 幂等全靠这一条语句的 WHERE，和 `orders.claimCredit` 是同一招：
   * 绝不能先 SELECT 再 UPDATE。`resumeUnfinished()` 重启后凭 jobId 重收同一个任务，
   * 会再走一次落盘 —— 没有这道闸就是同一笔钱扣两遍。
   */
  claimSettle(id: string): boolean {
    const r = db.prepare('UPDATE artifacts SET settled = 1 WHERE id = ? AND settled = 0').run(id)
    return Number(r.changes) === 1
  },
  /**
   * 认领这一笔的**退款**权。同一招，反过来用：只有返回 true 的那次才可以真退钱。
   *
   * `settled = 1` 这个条件不能少 —— 没扣过的当然也退不了，
   * 少了它，所有者那些 `settled=0` 的失败产物会被凭空退出一笔钱来。
   */
  claimRefund(id: string): boolean {
    const r = db
      .prepare('UPDATE artifacts SET refunded = 1 WHERE id = ? AND settled = 1 AND refunded = 0')
      .run(id)
    return Number(r.changes) === 1
  },
  /** 该退没退的（失败、扣过、还没退）。退款功能上线之前的老账靠它补齐 */
  owedRefunds(sub?: string): Artifact[] {
    const where = `status = 'failed' AND settled = 1 AND refunded = 0 AND points > 0`
    const rows = (sub
      ? db.prepare(`SELECT * FROM artifacts WHERE ${where} AND userId = ? ORDER BY createdAt`).all(sub)
      : db.prepare(`SELECT * FROM artifacts WHERE ${where} ORDER BY createdAt`).all()) as ArtifactRow[]
    return rows.map(toArtifact)
  },
  /** Completed images can still have missing candidates; keep this separate from generation status. */
  pendingCandidates(): Artifact[] {
    return (db.prepare("SELECT * FROM artifacts WHERE status='completed' AND kind='image' AND jobId IS NOT NULL AND json_extract(params, '$.candidateDeliveryPending')=1").all() as ArtifactRow[]).map(toArtifact)
  },
  /** 未达终态的任务，服务重启后据此恢复轮询，避免重复创建重复扣点 */
  unfinished(): Artifact[] {
    const rows = db
      .prepare(`SELECT * FROM artifacts WHERE status IN ('pending','running') AND jobId IS NOT NULL`)
      .all() as ArtifactRow[]
    return rows.map(toArtifact)
  },
  /**
   * 下单太久还没回来的。**这一条故意不带 `jobId IS NOT NULL`**，和 `unfinished()` 差的就是它。
   *
   * 没有 jobId 的那种比有 jobId 的更该判死：有 jobId 至少还能再去问网关一次，
   * 没有的连问都没处问 —— 而它恰好被 `unfinished()` 那条 WHERE 滤掉，
   * 巡检永远碰不到它；`unstickRuns()` 那边又写着「pending/running 的留给巡检」，
   * 于是两边都以为对方会管，卡片永远停在「运行中」。
   */
  staleUnfinished(before: number): Artifact[] {
    const rows = db
      .prepare(
        `SELECT * FROM artifacts WHERE status IN ('pending','running') ` +
          `AND createdAt < ? ORDER BY createdAt`,
      )
      .all(before) as ArtifactRow[]
    return rows.map(toArtifact)
  },
  /**
   * 已经出好并落盘的定妆照。开机补挂 `refImages` 用（见 generate.ts 的 backfillPortraits）。
   * `assetId` 非空就是定妆照 —— 只有 generatePortrait 会填这一列。
   */
  portraitsCompleted(): Artifact[] {
    const rows = db
      .prepare(
        `SELECT * FROM artifacts WHERE assetId IS NOT NULL AND kind = 'image' ` +
          `AND status = 'completed' AND path IS NOT NULL ORDER BY createdAt`,
      )
      .all() as ArtifactRow[]
    return rows.map(toArtifact)
  },
}

// ---------------------------------------------------------------- 云端副本

/** Public archive status is independent from generation status and settlement. */
export function fileArchiveStatus(key: string) {
  const identity = storageConnectionIdentity()
  const r = identity ? db.prepare('SELECT objectId,state,error,size FROM source_storage_objects WHERE identity=? AND key=? AND current=1').get(identity,key) as { objectId: string | null; state: string; error: string | null; size: number } | undefined : undefined
  return { objectId: r?.objectId ?? null, state: r?.state ?? (config.storageReady ? 'pending' : 'disabled'),
    error: r?.error ?? null, ...(r ? { size: r.size } : {}), localAvailable: existsSync(resolve(config.dataDir,key)) }
}

/** Backend-only mapping; identities hash BaseURL + Key + instance + workspace, never store credentials. */
export interface StoredFile {
  key: string; logicalKey: string; objectId: string | null; sha256: string; size: number
  state: string; error: string | null; uploadedAt: number; localMtimeMs: number; localCtimeMs: number
}
const storageColumns = 'key,logicalKey,objectId,sha256,size,state,error,uploadedAt,localMtimeMs,localCtimeMs'
export const storedFiles = {
  /** Atomic current-version switch; history and failed/deleting records stay available for compensation. */
  record(identity: string, row: StoredFile) {
    if (identity !== storageConnectionIdentity()) throw new Error('源站连接已变化，归档映射未发布')
    db.exec('SAVEPOINT source_storage_record')
    try {
      db.prepare('UPDATE source_storage_objects SET current=0 WHERE identity=? AND key=?').run(identity, row.key)
      db.prepare('INSERT INTO source_storage_objects(identity,' + storageColumns + ',current) VALUES (?,?,?,?,?,?,?,?,?,?,?,1) '
        + 'ON CONFLICT(identity,logicalKey) DO UPDATE SET objectId=COALESCE(excluded.objectId,source_storage_objects.objectId),state=excluded.state,error=excluded.error,uploadedAt=excluded.uploadedAt,localMtimeMs=excluded.localMtimeMs,localCtimeMs=excluded.localCtimeMs,current=1')
        .run(identity, row.key, row.logicalKey, row.objectId, row.sha256, row.size, row.state, row.error, row.uploadedAt, row.localMtimeMs, row.localCtimeMs)
      db.exec('RELEASE source_storage_record')
    } catch (error) { db.exec('ROLLBACK TO source_storage_record'); db.exec('RELEASE source_storage_record'); throw error }
  },
  status(key: string): StoredFile | null {
    const identity = storageConnectionIdentity()
    if (!identity) return null
    return db.prepare('SELECT ' + storageColumns + ' FROM source_storage_objects WHERE identity=? AND key=? AND current=1').get(identity, key) as unknown as StoredFile ?? null
  },
  get(key: string): StoredFile | null {
    const r = this.status(key)
    return r?.state === 'ready' && r.objectId ? r : null
  },
  has(key: string): boolean { return !!this.get(key) },
  keys(): Set<string> { return new Set(this.all().map(r => r.key)) },
  all(): StoredFile[] {
    const identity = storageConnectionIdentity()
    return identity ? db.prepare('SELECT ' + storageColumns + " FROM source_storage_objects WHERE identity=? AND current=1 AND state='ready' AND objectId IS NOT NULL").all(identity) as unknown as StoredFile[] : []
  },
  versions(key: string): StoredFile[] {
    const identity = storageConnectionIdentity()
    return identity ? db.prepare('SELECT ' + storageColumns + ' FROM source_storage_objects WHERE identity=? AND key=?').all(identity, key) as unknown as StoredFile[] : []
  },
  update(identity: string, logicalKey: string, state: string, error: string | null = null) {
    db.prepare('UPDATE source_storage_objects SET state=?,error=? WHERE identity=? AND logicalKey=?').run(state, error, identity, logicalKey)
  },
  under(prefix: string): StoredFile[] { return this.all().filter(r => r.key.startsWith(prefix)) },
  total(): { files: number; bytes: number } { const all = this.all(); return { files: all.length, bytes: all.reduce((n,r) => n + r.size, 0) } },
}

/** 分镜表视图：每镜带上当前采用的静帧、草稿视频、成片视频和全部变体 */
export function shotsWithArtifacts(filmId: string): ShotWithArtifacts[] {
  return shots.list(filmId).map((s) => ({
    ...s,
    image: artifacts.selected(s.id, 'image', null),
    draft: artifacts.selected(s.id, 'video', 'draft'),
    final: artifacts.selected(s.id, 'video', 'final'),
    variants: artifacts.forShot(s.id),
  }))
}

export type { ArtifactStatus }

/* ────────────────────────────────────────────────── 后台权限与分组
 *
 * 建表那段写了「为什么不往 users.role 上加档位」。这里只说读写口径：
 *
 * - **超管不进 admins 表**。`role === 'owner'` 就是全通，表里有没有他都一样。
 *   所以别写 `admins.get(me.sub)` 来判「他是不是管理员」——
 *   那样超管会被判成不是。判权限一律走 `src/domain/perm.ts`，那儿只有一个入口。
 * - **没有行 = 没权限**。撤权限就是删行，不留 `enabled=0` 那种半死不活的状态：
 *   留着它，下次读的人就得记得多判一个条件，而忘了判的那次是权限泄漏。
 */

/** 一个管理员的权限。超管不在表里，见上面那段 */
export interface AdminGrant {
  sub: string
  /** 能进哪几个后台页。空数组 = 一个都进不去（行还在，便于看出「发过又收了」） */
  pages: string[]
  /** 管得着谁 */
  scope: 'all' | 'groups' | 'users'
  /** scope='groups' 时是 groupId 列表，'users' 时是 sub 列表，'all' 时空 */
  scopeIds: string[]
  grantedAt: number
  grantedBy: string | null
}

interface AdminRow {
  sub: string
  pages: string
  scope: string
  scopeIds: string
  grantedAt: number
  grantedBy: string | null
}

/** 逗号分隔列 ↔ 数组。空串要变成空数组：`''.split(',')` 给的是 `['']`，那一格会被当成 id */
const splitIds = (s: string): string[] => (s || '').split(',').map((x) => x.trim()).filter(Boolean)

const toGrant = (r: AdminRow): AdminGrant => ({
  sub: r.sub,
  pages: splitIds(r.pages),
  scope: r.scope === 'groups' || r.scope === 'users' ? r.scope : 'all',
  scopeIds: splitIds(r.scopeIds),
  grantedAt: r.grantedAt,
  grantedBy: r.grantedBy,
})

export const admins = {
  /** 这个人有没有被发过后台权限。**超管这里返回 null**，判权限别只看这个 */
  get(sub: string): AdminGrant | null {
    const r = db.prepare('SELECT * FROM admins WHERE sub = ?').get(sub) as AdminRow | undefined
    return r ? toGrant(r) : null
  },
  list(): AdminGrant[] {
    return (db.prepare('SELECT * FROM admins ORDER BY grantedAt DESC').all() as unknown as AdminRow[]).map(toGrant)
  },
  /** 发权限 / 改权限。同一个人重发就是覆盖，不叠加 —— 界面上那排勾选本来就是全量提交的 */
  set(
    sub: string,
    g: { pages: string[]; scope: 'all' | 'groups' | 'users'; scopeIds: string[] },
    by?: string | null,
  ): AdminGrant {
    db.prepare(
      `INSERT INTO admins (sub,pages,scope,scopeIds,grantedAt,grantedBy) VALUES (?,?,?,?,?,?)
       ON CONFLICT(sub) DO UPDATE SET pages=excluded.pages, scope=excluded.scope,
         scopeIds=excluded.scopeIds, grantedAt=excluded.grantedAt, grantedBy=excluded.grantedBy`,
    ).run(sub, g.pages.join(','), g.scope, g.scopeIds.join(','), now(), by ?? null)
    return admins.get(sub)!
  },
  /** 撤权限 = 删行 */
  remove(sub: string): void {
    db.prepare('DELETE FROM admins WHERE sub = ?').run(sub)
  },
}

export interface Group {
  id: string
  name: string
  /** 卡片底色，形如 '#2b7fff'；空 = 默认灰 */
  color: string
  sort: number
  createdAt: number
  createdBy: string | null
}

export const groups = {
  list(): Group[] {
    return db.prepare('SELECT * FROM groups ORDER BY sort, createdAt').all() as unknown as Group[]
  },
  get(id: string): Group | null {
    return (db.prepare('SELECT * FROM groups WHERE id = ?').get(id) as Group | undefined) ?? null
  },
  create(name: string, color: string, by?: string | null): Group {
    const g: Group = {
      id: randomUUID(),
      name,
      color,
      sort: groups.list().length,
      createdAt: now(),
      createdBy: by ?? null,
    }
    db.prepare('INSERT INTO groups (id,name,color,sort,createdAt,createdBy) VALUES (?,?,?,?,?,?)')
      .run(g.id, g.name, g.color, g.sort, g.createdAt, g.createdBy)
    return g
  },
  update(id: string, patch: { name?: string; color?: string; sort?: number }): Group | null {
    const g = groups.get(id)
    if (!g) return null
    db.prepare('UPDATE groups SET name=?, color=?, sort=? WHERE id=?')
      .run(patch.name ?? g.name, patch.color ?? g.color, patch.sort ?? g.sort, id)
    return groups.get(id)
  },
  /**
   * 删组。组没了，组员关系跟着没（FK CASCADE），
   * **但引用了这个组的管理员权限不会自动改** —— 那条 scopeIds 里会留一个死 id。
   * 死 id 的读法是「匹配不上任何人」，也就是权限自动收紧，不是放宽。故意不清：
   * 清了的话，一个只管 A 组的管理员会在 A 组被删的瞬间静默变成「管得着所有人」还是
   * 「谁都管不着」—— 取决于清完留的是空列表还是删行，两种都得靠猜。
   * 留着死 id，读出来永远是「谁都管不着」。
   */
  remove(id: string): void {
    db.prepare('DELETE FROM groups WHERE id = ?').run(id)
  },
  /** 组里有谁（sub 列表） */
  membersOf(id: string): string[] {
    return (db.prepare('SELECT sub FROM group_members WHERE groupId = ?').all(id) as unknown as { sub: string }[])
      .map((r) => r.sub)
  },
  /** 这个人在哪几个组里 */
  groupsOf(sub: string): string[] {
    return (db.prepare('SELECT groupId FROM group_members WHERE sub = ?').all(sub) as unknown as { groupId: string }[])
      .map((r) => r.groupId)
  },
  /** 一次加一批人（框选加组就是这个）。已经在组里的原样跳过，不报错 */
  addMembers(id: string, subs: string[]): void {
    const st = db.prepare('INSERT OR IGNORE INTO group_members (groupId,sub,addedAt) VALUES (?,?,?)')
    db.prepare('BEGIN').run()
    try {
      for (const s of subs) st.run(id, s, now())
      db.prepare('COMMIT').run()
    } catch (e) {
      db.prepare('ROLLBACK').run()
      throw e
    }
  },
  removeMembers(id: string, subs: string[]): void {
    const st = db.prepare('DELETE FROM group_members WHERE groupId = ? AND sub = ?')
    for (const s of subs) st.run(id, s)
  },
  /** 一次把所有组的成员读出来，给成员看板用（别在渲染里对每个组各查一次） */
  memberMap(): Record<string, string[]> {
    const rows = db.prepare('SELECT groupId, sub FROM group_members').all() as unknown as {
      groupId: string
      sub: string
    }[]
    const m: Record<string, string[]> = {}
    for (const r of rows) (m[r.groupId] ??= []).push(r.sub)
    return m
  },
}

/**
 * 受保护的账号：别的管理员看不见他。建表那段写了为什么是「盖在作用域之上的黑名单」。
 *
 * 只有超管改得动（闸在路由上，这里不判权限 —— 判权限一律走 `src/domain/perm.ts`）。
 */
export const protectedUsers = {
  list(): string[] {
    return (db.prepare('SELECT sub FROM protected_users').all() as unknown as { sub: string }[])
      .map((r) => r.sub)
  },
  has(sub: string): boolean {
    return !!db.prepare('SELECT sub FROM protected_users WHERE sub = ?').get(sub)
  },
  /** on=true 标上，on=false 取消。幂等，重复标不会报错 */
  set(sub: string, on: boolean, by?: string) {
    if (on) {
      db.prepare('INSERT OR IGNORE INTO protected_users (sub,markedAt,markedBy) VALUES (?,?,?)')
        .run(sub, Date.now(), by ?? null)
    } else {
      db.prepare('DELETE FROM protected_users WHERE sub = ?').run(sub)
    }
  },
}

/** 成员备注名：后台各页共用一份。空串 = 删掉这条备注（不存空行） */
export const userRemarks = {
  map(): Map<string, string> {
    return new Map((db.prepare('SELECT sub, remark FROM user_remarks').all() as unknown as { sub: string; remark: string }[])
      .map((r) => [r.sub, r.remark]))
  },
  set(sub: string, remark: string, by?: string) {
    const v = remark.trim()
    if (!v) { db.prepare('DELETE FROM user_remarks WHERE sub = ?').run(sub); return }
    db.prepare(`INSERT INTO user_remarks (sub, remark, updatedAt, updatedBy) VALUES (?, ?, ?, ?)
      ON CONFLICT(sub) DO UPDATE SET remark = excluded.remark, updatedAt = excluded.updatedAt, updatedBy = excluded.updatedBy`)
      .run(sub, v, Date.now(), by ?? null)
  },
}

/**
 * 认证用户：能用「仅认证用户可用」的那几个模型。建表那段写了它跟上面那张表的区别。
 *
 * 同样只有超管改得动（闸在路由上），也同样**不判权限** ——
 * 「谁算认证用户」这个判断只有一个出处：`domain/perm.ts` 的 `isCertified`，
 * 因为超管天生算、而他不在这张表里，直接问 `has()` 会把所有者判成外人。
 */
export const certifiedUsers = {
  list(): string[] {
    return (db.prepare('SELECT sub FROM certified_users').all() as unknown as { sub: string }[])
      .map((r) => r.sub)
  },
  has(sub: string): boolean {
    return !!db.prepare('SELECT sub FROM certified_users WHERE sub = ?').get(sub)
  },
  /** on=true 标上，on=false 取消。幂等，重复标不会报错 */
  set(sub: string, on: boolean, by?: string) {
    if (on) {
      db.prepare('INSERT OR IGNORE INTO certified_users (sub,markedAt,markedBy) VALUES (?,?,?)')
        .run(sub, Date.now(), by ?? null)
    } else {
      db.prepare('DELETE FROM certified_users WHERE sub = ?').run(sub)
    }
  },
}

// ---------------------------------------------------------------- 音色收藏

/**
 * 音色弹窗里那颗 ★ 和「收藏音色」页签。
 *
 * **一人一份**：收藏是个人偏好，不是所有者配的清单，所以按 sub 存，不进 model_prefs 那类覆盖表。
 * 存的只是上游音色 id；清单里已经没有的 id 读出来由调用方滤掉，这儿不删（上游可能只是临时抽了）。
 * 建表 IF NOT EXISTS，天然幂等，不记 user_version（那个只留给数据迁移）。
 */
db.exec(`CREATE TABLE IF NOT EXISTS voice_favorites (
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  voiceId TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  PRIMARY KEY (sub, voiceId)
)`)

export const voiceFavorites = {
  list(sub: string): string[] {
    return (db.prepare('SELECT voiceId FROM voice_favorites WHERE sub = ? ORDER BY createdAt').all(sub) as unknown as { voiceId: string }[])
      .map((r) => r.voiceId)
  },
  /** on=true 收藏，on=false 取消。幂等 */
  set(sub: string, voiceId: string, on: boolean): void {
    if (on) {
      db.prepare('INSERT OR IGNORE INTO voice_favorites (sub, voiceId, createdAt) VALUES (?, ?, ?)').run(sub, voiceId, Date.now())
    } else {
      db.prepare('DELETE FROM voice_favorites WHERE sub = ? AND voiceId = ?').run(sub, voiceId)
    }
  },
}

// ---------------------------------------------------------------- 可信产出（国际 BytePlus 原始产出）

/**
 * BytePlus 国际账号的**原始模型产出**（2026-10-19，官方人像指南 seedance-portrait-asset-guide）：
 * 同账号 Seedance 2.x 出的视频、它的官方尾帧、Seedream 5.0 文生图，30 天内原样喂回国际 Seedance 不触发真人检测；
 * 裁过、压过的不算，转存「可能」失效。所以按**内容哈希**记 —— 尾帧拷进编辑目录、卡片建副本，字节没动就还认得出来。
 * upstreamUrl 是上游给的原链接（约 24 小时有效），没过期时优先送它，过期了送我们存的原字节（domain/trusted.ts）。
 * 建表 IF NOT EXISTS，天然幂等，不记 user_version。
 */
db.exec(`CREATE TABLE IF NOT EXISTS trusted_outputs (
  sha256 TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL,
  upstreamUrl TEXT,
  urlExpiresAt INTEGER,
  generatedAt INTEGER NOT NULL,
  artifactId TEXT,
  createdAt INTEGER NOT NULL
)`)

export interface TrustedOutput {
  sha256: string
  path: string
  provider: string
  kind: string
  upstreamUrl: string | null
  urlExpiresAt: number | null
  generatedAt: number
  artifactId: string | null
  createdAt: number
}

export const trustedOutputs = {
  get(sha256: string): TrustedOutput | null {
    return (db.prepare('SELECT * FROM trusted_outputs WHERE sha256 = ?').get(sha256) as TrustedOutput | undefined) ?? null
  },
  /** 同一份内容登记第二次只刷新上游链接（重启续收会再走一遍 persist），生成时间保留第一次的 */
  put(r: Omit<TrustedOutput, 'createdAt'>): void {
    db.prepare(`INSERT INTO trusted_outputs (sha256,path,provider,kind,upstreamUrl,urlExpiresAt,generatedAt,artifactId,createdAt)
      VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(sha256) DO UPDATE SET
        upstreamUrl = COALESCE(excluded.upstreamUrl, trusted_outputs.upstreamUrl),
        urlExpiresAt = COALESCE(excluded.urlExpiresAt, trusted_outputs.urlExpiresAt)`)
      .run(r.sha256, r.path, r.provider, r.kind, r.upstreamUrl, r.urlExpiresAt, r.generatedAt, r.artifactId, Date.now())
  },
}

// ---------------------------------------------------------------- 官方人像素材库（国际 BytePlus 的 asset://）

/**
 * 国际 Seedance 认的另外两条正路（2026-10-19，官方人像指南）：**预置数字角色**和**授权真人素材**，
 * 都是国际账号素材库里的 `asset://<素材ID>`。素材库要 AK/SK 才调得动、我们没有，所以由超管在后台登记：
 * 贴素材 ID、传一份预览（卡上显示、本地校验时长 / 尺寸用），出片时预览换成 `asset://` 送出去（domain/portraits.ts）。
 *
 * `kind`：preset = 预置数字角色，谁都看得见；authorized = 授权真人素材，只给认证用户（用户 10-19 拍板）、可设到期。
 * 一个人像下面挂几条素材（正脸、侧脸、一段声音…），画布上一条一张卡；卡上存的是 `portrait_assets.id`，不存素材 ID。
 * 建表 IF NOT EXISTS，天然幂等，不记 user_version。
 */
db.exec(`CREATE TABLE IF NOT EXISTS portraits (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  description TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  expiresAt INTEGER,
  createdBy TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
)`)
db.exec(`CREATE TABLE IF NOT EXISTS portrait_assets (
  id TEXT PRIMARY KEY,
  portraitId TEXT NOT NULL,
  assetId TEXT NOT NULL,
  mediaType TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  previewPath TEXT NOT NULL,
  durationSeconds REAL,
  sort INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL
)`)
db.exec('CREATE INDEX IF NOT EXISTS portrait_assets_portrait ON portrait_assets(portraitId, sort)')

export type PortraitKind = 'preset' | 'authorized'
export type PortraitMedia = 'image' | 'video' | 'audio'
export interface PortraitAsset {
  id: string
  portraitId: string
  assetId: string
  mediaType: PortraitMedia
  label: string
  previewPath: string
  durationSeconds: number | null
  sort: number
}
export interface Portrait {
  id: string
  kind: PortraitKind
  name: string
  tags: string[]
  description: string
  enabled: boolean
  sort: number
  expiresAt: number | null
  createdBy: string | null
  createdAt: number
  updatedAt: number
  assets: PortraitAsset[]
}

type PortraitRow = Omit<Portrait, 'tags' | 'enabled' | 'assets'> & { tags: string; enabled: number }

const portraitAssetsOf = (portraitId: string): PortraitAsset[] =>
  db.prepare('SELECT id, portraitId, assetId, mediaType, label, previewPath, durationSeconds, sort FROM portrait_assets WHERE portraitId = ? ORDER BY sort, createdAt')
    .all(portraitId) as unknown as PortraitAsset[]

const toPortrait = (r: PortraitRow): Portrait => ({
  ...r,
  tags: (() => { try { const t = JSON.parse(r.tags); return Array.isArray(t) ? t.map(String) : [] } catch { return [] } })(),
  enabled: Boolean(r.enabled),
  assets: portraitAssetsOf(r.id),
})

export const portraits = {
  list(): Portrait[] {
    return (db.prepare('SELECT * FROM portraits ORDER BY kind, sort, createdAt').all() as unknown as PortraitRow[]).map(toPortrait)
  },
  get(id: string): Portrait | null {
    const r = db.prepare('SELECT * FROM portraits WHERE id = ?').get(id) as unknown as PortraitRow | undefined
    return r ? toPortrait(r) : null
  },
  asset(id: string): PortraitAsset | null {
    return (db.prepare('SELECT id, portraitId, assetId, mediaType, label, previewPath, durationSeconds, sort FROM portrait_assets WHERE id = ?')
      .get(id) as unknown as PortraitAsset | undefined) ?? null
  },
  /** 整条存：人像本身 + 它下面的素材（给了 id 的保留原 id —— 画布上已经放出去的卡认的就是它；没给的新起；清单里没有的删掉） */
  save(p: Omit<Portrait, 'createdAt' | 'updatedAt' | 'assets'> & { assets: (Omit<PortraitAsset, 'id' | 'portraitId' | 'sort'> & { id?: string })[] }): Portrait {
    const t = Date.now()
    db.exec('BEGIN')
    try {
      const cur = db.prepare('SELECT createdAt FROM portraits WHERE id = ?').get(p.id) as { createdAt: number } | undefined
      db.prepare(`INSERT INTO portraits (id, kind, name, tags, description, enabled, sort, expiresAt, createdBy, createdAt, updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, name=excluded.name, tags=excluded.tags, description=excluded.description,
          enabled=excluded.enabled, sort=excluded.sort, expiresAt=excluded.expiresAt, updatedAt=excluded.updatedAt`)
        .run(p.id, p.kind, p.name, JSON.stringify(p.tags), p.description, p.enabled ? 1 : 0, p.sort, p.expiresAt, p.createdBy, cur?.createdAt ?? t, t)
      const keep = new Set<string>()
      for (const [i, a] of p.assets.entries()) {
        const id = a.id && portraitAssetsOf(p.id).some((x) => x.id === a.id) ? a.id : randomUUID()
        keep.add(id)
        db.prepare(`INSERT INTO portrait_assets (id, portraitId, assetId, mediaType, label, previewPath, durationSeconds, sort, createdAt)
          VALUES (?,?,?,?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET assetId=excluded.assetId, mediaType=excluded.mediaType, label=excluded.label,
            previewPath=excluded.previewPath, durationSeconds=excluded.durationSeconds, sort=excluded.sort`)
          .run(id, p.id, a.assetId, a.mediaType, a.label, a.previewPath, a.durationSeconds, i, t)
      }
      for (const old of portraitAssetsOf(p.id)) if (!keep.has(old.id)) db.prepare('DELETE FROM portrait_assets WHERE id = ?').run(old.id)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return portraits.get(p.id)!
  },
  remove(id: string): void {
    db.prepare('DELETE FROM portrait_assets WHERE portraitId = ?').run(id)
    db.prepare('DELETE FROM portraits WHERE id = ?').run(id)
  },
}
