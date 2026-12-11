# PopxTV 架构设计

**版本**: 0.1.0  
**更新**: 2026-09-29

---

## 目录

1. [架构概览](#架构概览)
2. [技术栈](#技术栈)
3. [核心模块](#核心模块)
4. [数据流](#数据流)
5. [设计决策](#设计决策)
6. [扩展点](#扩展点)

---

## 架构概览

PopxTV 是一个**单体应用**，采用**前后端一体**的架构：

```
┌─────────────────────────────────────────────────┐
│                   Browser                       │
│  ┌───────────────────────────────────────────┐ │
│  │  Canvas (Infinite Board)                  │ │
│  │  - Nodes (Text, Image, Video, Script)     │ │
│  │  - Connections                             │ │
│  │  - Agent Chat                              │ │
│  └───────────────────────────────────────────┘ │
│  ┌───────────────────────────────────────────┐ │
│  │  Director Stage (3D)                      │ │
│  │  - Three.js Rendering                     │ │
│  │  - Motion Capture (MediaPipe)             │ │
│  │  - Physics (Ammo.js)                      │ │
│  └───────────────────────────────────────────┘ │
└─────────────────────────────────────────────────┘
                      ▲ │
                      │ ▼
┌─────────────────────────────────────────────────┐
│              HTTP Server (Node.js)              │
│  ┌───────────────────────────────────────────┐ │
│  │  Web Routes (SSR)                         │ │
│  │  - /                                      │ │
│  │  - /films/:id                             │ │
│  │  - /auth/*                                │ │
│  └───────────────────────────────────────────┘ │
│  ┌───────────────────────────────────────────┐ │
│  │  API Routes                               │ │
│  │  - /api/nodes/*                           │ │
│  │  - /api/generation/*                      │ │
│  │  - /api/agent/*                           │ │
│  └───────────────────────────────────────────┘ │
│  ┌───────────────────────────────────────────┐ │
│  │  Domain Logic                             │ │
│  │  - Canvas: 画布和节点管理                │ │
│  │  - Agent: 对话式 AI 助手                 │ │
│  │  - Pipeline: 生成、剪辑、拉片            │ │
│  └───────────────────────────────────────────┘ │
│  ┌───────────────────────────────────────────┐ │
│  │  Data Layer                               │ │
│  │  - SQLite (Better-SQLite3)                │ │
│  │  - File System (产物存储)                │ │
│  └───────────────────────────────────────────┘ │
└─────────────────────────────────────────────────┘
                      ▲ │
                      │ ▼
┌─────────────────────────────────────────────────┐
│            External Services                    │
│  - LLM API (OpenAI Compatible)                  │
│  - Generation Gateway (Images/Videos)           │
│  - OIDC Provider (Authentication)               │
│  - Storage Service (Optional Archive)           │
└─────────────────────────────────────────────────┘
```

### 关键特性

- **单进程**: 所有功能在一个 Node.js 进程中
- **SQLite**: 嵌入式数据库，无需单独部署
- **服务端渲染**: HTML 在服务端生成，无构建步骤
- **TypeScript**: 直接运行（Node.js 24+）

---

## 技术栈

### 后端

| 技术 | 用途 | 说明 |
|------|------|------|
| **Node.js 24+** | 运行时 | 原生支持 TypeScript |
| **TypeScript** | 语言 | 无需编译，直接运行 |
| **Better-SQLite3** | 数据库 | 同步 API，高性能 |
| **FFmpeg** | 视频处理 | 外部工具，剪辑/转码 |

### 前端

| 技术 | 用途 | 说明 |
|------|------|------|
| **Vanilla JS** | 交互逻辑 | 无框架，直接操作 DOM |
| **Three.js** | 3D 渲染 | 导演台场景 |
| **MediaPipe** | 动作捕捉 | 姿态/面部/手部识别 |
| **WebCodecs** | 媒体处理 | 浏览器原生编解码 |

### 外部服务

| 服务 | 用途 | 可替代 |
|------|------|--------|
| **LLM API** | AI 对话 | ✅ OpenAI/Ollama/Azure |
| **Generation Gateway** | 图片/视频生成 | ⚠️ 当前仅 PopX |
| **OIDC** | 用户认证 | ✅ Google/GitHub/Auth0 |
| **Storage** | 产物归档 | ✅ 本地/S3/OSS |

---

## 核心模块

### 1. 数据层 (`src/db/`)

#### Schema

```sql
-- 影片（项目）
CREATE TABLE films (
  id TEXT PRIMARY KEY,
  owner_sub TEXT NOT NULL,
  name TEXT,
  created_at INTEGER,
  updated_at INTEGER
);

-- 画布节点
CREATE TABLE nodes (
  id TEXT PRIMARY KEY,
  film_id TEXT NOT NULL,
  type TEXT NOT NULL,  -- text, image, video, script, group
  x REAL, y REAL,
  width REAL, height REAL,
  data TEXT,  -- JSON
  created_at INTEGER
);

-- 节点连接
CREATE TABLE edges (
  id TEXT PRIMARY KEY,
  film_id TEXT NOT NULL,
  from_node_id TEXT,
  to_node_id TEXT,
  created_at INTEGER
);

-- Agent 会话
CREATE TABLE agent_sessions (
  id TEXT PRIMARY KEY,
  film_id TEXT NOT NULL,
  persona TEXT,  -- 助手名称
  created_at INTEGER
);

-- Agent 消息
CREATE TABLE agent_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT,  -- user, assistant, tool
  content TEXT,
  created_at INTEGER
);

-- 生成产物
CREATE TABLE artifacts (
  id TEXT PRIMARY KEY,
  film_id TEXT NOT NULL,
  type TEXT,  -- image, video, audio
  prompt TEXT,
  file_path TEXT,
  status TEXT,  -- pending, success, failed
  created_at INTEGER
);

-- [更多表...]
```

#### 迁移系统

```typescript
// src/db/migrations.ts
export const migrations = [
  {
    version: 1,
    up: (db) => {
      db.exec(`CREATE TABLE films (...)`);
    },
  },
  {
    version: 2,
    up: (db) => {
      db.exec(`ALTER TABLE films ADD COLUMN ...`);
    },
  },
];
```

### 2. 领域逻辑 (`src/domain/`)

#### Canvas (画布管理)

```typescript
// src/domain/canvas.ts
export class Canvas {
  constructor(
    private db: Database,
    private filmId: string
  ) {}

  // 节点操作
  createNode(type: NodeType, data: any): Node
  updateNode(nodeId: string, updates: Partial<Node>): void
  deleteNode(nodeId: string): void
  listNodes(filter?: NodeFilter): Node[]

  // 连接操作
  connect(fromId: string, toId: string): Edge
  disconnect(edgeId: string): void

  // 布局
  autoLayout(): void
}
```

#### Agent (AI 助手)

```typescript
// src/domain/agent.ts
export class Agent {
  constructor(
    private session: AgentSession,
    private llm: LLMClient,
    private tools: Tool[]
  ) {}

  async chat(userMessage: string): Promise<AgentResponse> {
    // 1. 保存用户消息
    this.saveMessage('user', userMessage);

    // 2. 构建上下文（历史消息 + 画布状态）
    const context = this.buildContext();

    // 3. 调用 LLM
    const response = await this.llm.chat({
      messages: context,
      tools: this.tools,
    });

    // 4. 执行工具调用
    if (response.toolCalls) {
      for (const call of response.toolCalls) {
        await this.executeTool(call);
      }
    }

    // 5. 返回助手回复
    return response;
  }
}
```

**工具（Tools）**：

```typescript
// src/domain/agent-tools.ts
export const tools = [
  {
    name: 'create_node',
    description: '在画布上创建节点',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['text', 'image', 'video'] },
        content: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
      },
    },
    execute: async (params) => {
      return canvas.createNode(params.type, params);
    },
  },
  {
    name: 'generate_image',
    description: '生成图片',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        style: { type: 'string' },
      },
    },
    execute: async (params) => {
      return await pipeline.generateImage(params);
    },
  },
  // ... 更多工具
];
```

#### Pipeline (生成与处理)

```typescript
// src/pipeline/generation.ts
export async function generateImage(
  prompt: string,
  options: ImageOptions
): Promise<Artifact> {
  // 1. 调用生成网关
  const result = await generationGateway.createImage({
    prompt,
    ...options,
  });

  // 2. 下载产物
  const filePath = await downloadArtifact(result.url);

  // 3. 保存记录
  const artifact = db.insertArtifact({
    type: 'image',
    prompt,
    filePath,
    status: 'success',
  });

  // 4. 可选：归档到云存储
  if (storageConfig.enabled) {
    await storage.upload(filePath);
  }

  return artifact;
}
```

```typescript
// src/pipeline/editing.ts
export async function trimVideo(
  inputPath: string,
  startTime: number,
  endTime: number
): Promise<string> {
  const outputPath = generateOutputPath();

  // 使用 FFmpeg
  await execFFmpeg([
    '-i', inputPath,
    '-ss', startTime.toString(),
    '-to', endTime.toString(),
    '-c', 'copy',
    outputPath,
  ]);

  return outputPath;
}
```

### 3. 网关层 (`src/gateway/`)

#### LLM Gateway

```typescript
// src/gateway/llm.ts
export class LLMClient {
  constructor(
    private baseUrl: string,
    private apiKey: string
  ) {}

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        tools: request.tools,
        stream: false,
      }),
    });

    if (!response.ok) {
      throw new Error(`LLM API error: ${response.status}`);
    }

    return await response.json();
  }
}
```

#### Generation Gateway

```typescript
// src/gateway/generation.ts
export class GenerationClient {
  async createImage(params: ImageParams): Promise<GenerationResult> {
    // 调用 PopX 生成网关 API
    const response = await fetch(`${this.baseUrl}/v1/images/generations`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });

    return await response.json();
  }

  async createVideo(params: VideoParams): Promise<GenerationResult> {
    // 类似图片生成
  }
}
```

### 4. Web 层 (`src/web/`)

#### 服务端渲染

```typescript
// src/web/page.ts
export function renderFilmPage(film: Film, user: User): string {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>${escapeHtml(film.name)} - PopxTV</title>
      <link rel="stylesheet" href="/static/canvas.css">
    </head>
    <body>
      <div id="canvas-container"></div>
      <script type="module">
        // 初始化画布
        import { Canvas } from '/static/canvas.js';
        const canvas = new Canvas({
          filmId: '${film.id}',
          nodes: ${JSON.stringify(film.nodes)},
        });
      </script>
    </body>
    </html>
  `;
}
```

#### 前端模块

```typescript
// src/web/canvas.ts (嵌入到页面)
export class Canvas {
  constructor(options) {
    this.filmId = options.filmId;
    this.nodes = new Map();
    this.init();
  }

  init() {
    // 渲染画布
    this.renderCanvas();

    // 绑定事件
    this.bindEvents();

    // 连接 WebSocket（Agent 实时通信）
    this.connectAgent();
  }

  async createNode(type, data) {
    // API 调用
    const response = await fetch(`/api/films/${this.filmId}/nodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, data }),
    });

    const node = await response.json();
    this.renderNode(node);
  }
}
```

---

## 数据流

### 1. 用户创建节点

```
User Action (Browser)
  └─> POST /api/films/:id/nodes
        └─> Canvas.createNode()
              └─> db.insertNode()
              └─> [可选] Agent 自动处理
        └─> Response: { node }
  └─> Canvas.renderNode() (Browser)
```

### 2. Agent 对话

```
User Message (Browser)
  └─> WebSocket /api/agent/:sessionId
        └─> Agent.chat(message)
              ├─> llm.chat(context + tools)
              ├─> [Tool Calls] Canvas.createNode()
              ├─> [Tool Calls] Pipeline.generateImage()
              └─> Return assistant message
        └─> Stream back to browser
  └─> Append to chat UI
```

### 3. 图片生成

```
User/Agent Trigger
  └─> Pipeline.generateImage(prompt, options)
        ├─> generationGateway.createImage()
        │     └─> [External] PopX Generation API
        ├─> downloadArtifact(url)
        ├─> db.insertArtifact()
        └─> [Optional] storage.upload()
  └─> Create image node on canvas
```

### 4. 视频剪辑

```
User Edit Action
  └─> POST /api/editing/trim
        └─> Pipeline.trimVideo(input, start, end)
              ├─> execFFmpeg([...])
              ├─> saveArtifact(output)
              └─> db.insertArtifact()
        └─> Response: { artifact }
  └─> Update preview
```

---

## 设计决策

### 为什么单体架构？

**优点**：
- ✅ 部署简单（单个进程）
- ✅ 开发体验好（无微服务复杂性）
- ✅ 性能高（无网络开销）
- ✅ 事务简单（单数据库）

**权衡**：
- ⚠️ 扩展性受限（垂直扩展）
- ⚠️ 单点故障

**适用场景**：
- 中小规模部署（< 1000 用户）
- 私有部署
- 快速迭代

### 为什么 SQLite？

**优点**：
- ✅ 零配置（嵌入式）
- ✅ 高性能（本地 I/O）
- ✅ 可靠性高（ACID）
- ✅ 易备份（单文件）

**限制**：
- ⚠️ 单写入（多读取）
- ⚠️ 无网络访问

**适用场景**：
- 单机部署
- 读多写少
- < 1TB 数据

### 为什么服务端渲染？

**优点**：
- ✅ 无构建步骤
- ✅ SEO 友好
- ✅ 首屏快
- ✅ 简化部署

**权衡**：
- ⚠️ 交互依赖客户端 JS
- ⚠️ 不适合高度动态的 SPA

### 为什么 TypeScript 直接运行？

Node.js 24+ 原生支持 TypeScript：
```bash
node --env-file-if-exists=.env src/server.ts
```

**优点**：
- ✅ 无构建延迟
- ✅ 开发体验好（热重载）
- ✅ 简化 CI/CD

---

## 扩展点

### 1. 生成服务适配器

当前仅支持 PopX 生成网关，可以扩展：

```typescript
// src/gateway/generation-adapter.ts
export interface GenerationAdapter {
  createImage(params: ImageParams): Promise<GenerationResult>;
  createVideo(params: VideoParams): Promise<GenerationResult>;
}

export class PopXAdapter implements GenerationAdapter {
  // 当前实现
}

export class ReplicateAdapter implements GenerationAdapter {
  async createImage(params: ImageParams): Promise<GenerationResult> {
    // 调用 Replicate API
  }
}

export class ComfyUIAdapter implements GenerationAdapter {
  async createImage(params: ImageParams): Promise<GenerationResult> {
    // 调用本地 ComfyUI
  }
}

// 配置选择
const adapter = createAdapter(process.env.GENERATION_PROVIDER);
```

### 2. 存储适配器

```typescript
// src/gateway/storage-adapter.ts
export interface StorageAdapter {
  upload(localPath: string): Promise<string>;  // 返回 URL
  download(url: string): Promise<string>;  // 返回本地路径
}

export class LocalStorageAdapter implements StorageAdapter {
  // 纯本地存储
}

export class S3Adapter implements StorageAdapter {
  // AWS S3
}

export class OSSAdapter implements StorageAdapter {
  // 阿里云 OSS
}
```

### 3. Agent 工具扩展

```typescript
// src/domain/agent-tools.ts
export function registerTool(tool: Tool): void {
  tools.push(tool);
}

// 第三方插件
registerTool({
  name: 'search_web',
  description: '搜索网页',
  parameters: { /* ... */ },
  execute: async (params) => {
    // 调用搜索 API
  },
});
```

### 4. 认证提供商

```typescript
// src/auth/oidc-adapter.ts
export interface OIDCAdapter {
  getAuthorizationUrl(): string;
  exchangeCode(code: string): Promise<TokenSet>;
  getUserInfo(accessToken: string): Promise<UserInfo>;
}

export class GoogleAdapter implements OIDCAdapter {
  // Google OAuth
}

export class GitHubAdapter implements OIDCAdapter {
  // GitHub OAuth
}

// 工厂函数
export function createOIDCAdapter(provider: string): OIDCAdapter {
  switch (provider) {
    case 'google': return new GoogleAdapter();
    case 'github': return new GitHubAdapter();
    // ...
  }
}
```

---

## 性能考虑

### 1. 数据库优化

```sql
-- 索引
CREATE INDEX idx_nodes_film_id ON nodes(film_id);
CREATE INDEX idx_messages_session_id ON agent_messages(session_id);
CREATE INDEX idx_artifacts_film_id ON artifacts(film_id);

-- WAL 模式（并发读写）
PRAGMA journal_mode=WAL;
```

### 2. 缓存策略

- **静态资源**: 强缓存（max-age=31536000）
- **API 响应**: ETag / Last-Modified
- **产物文件**: CDN 缓存

### 3. 异步处理

长时间任务（生成、剪辑）：
```typescript
// 不阻塞 HTTP 响应
app.post('/api/generate', async (req, res) => {
  const taskId = generateId();
  
  // 立即返回
  res.json({ taskId, status: 'pending' });
  
  // 后台处理
  processGeneration(taskId, req.body).catch(err => {
    log.error('Generation failed', err);
  });
});

// 客户端轮询或 WebSocket 获取结果
```

---

## 未来改进

### 短期
- [ ] 实现本地认证模式（开发用）
- [ ] Replicate 生成适配器
- [ ] S3/OSS 存储适配器

### 中期
- [ ] Redis 缓存层（多实例部署）
- [ ] 任务队列（Bull/BullMQ）
- [ ] 数据库读写分离

### 长期
- [ ] 微服务拆分（可选）
  - Generation Service
  - Agent Service
  - Storage Service
- [ ] 水平扩展支持
- [ ] 分布式存储

---

## 参考资料

- [SQLite 官方文档](https://www.sqlite.org/docs.html)
- [Three.js 文档](https://threejs.org/docs/)
- [MediaPipe 文档](https://google.github.io/mediapipe/)
- [FFmpeg 文档](https://ffmpeg.org/documentation.html)

---

**问题或建议？** 欢迎在 [GitHub Discussions](https://github.com/popx/popxtv/discussions) 讨论。
