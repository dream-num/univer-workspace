# Univer Workspace 架构

Univer Workspace 是仓库 `apps/workspace` 中的一个 private package。React Web 应用、产品 API、
Univer Collaboration Endpoint 和后台任务由同一个 Node 进程部署，共享静态资源目录和
SQLite 数据目录。

## 技术栈

| 关注点         | 选择                                        |
| -------------- | ------------------------------------------- |
| 前端           | React、TypeScript、Vite                     |
| UI             | Base UI、Tailwind CSS、应用 UI Primitive    |
| 路由           | TanStack Router 文件路由                    |
| 服务端状态     | TanStack Query                              |
| Web 本地状态   | React 本地状态                              |
| HTTP           | Express 5                                   |
| 产品实时失效   | 认证 WebSocket、TanStack Query invalidation |
| 产品数据库     | SQLite（`node:sqlite`）或 PostgreSQL（`pg`），各自维护 SQL schema         |
| API 客户端     | `openapi-typescript`、`openapi-fetch`       |
| API 文档       | OpenAPI 3.1、Redocly CLI、Scalar            |
| 单元与集成测试 | Vitest                                      |

OpenAPI 是独立的 HTTP 契约，用于文档、Web API 类型生成和契约检查，不参与 Express
运行时路由。每个服务端业务模块显式注册自己的 Router。

## 目录

```text
apps/workspace/
├── web/
│   ├── index.html
│   └── src/
│       ├── app/
│       │   ├── entry.tsx
│       │   ├── providers.tsx
│       │   └── styles/
│       ├── routes/
│       │   └── TanStack Router 文件路由
│       ├── modes/
│       │   ├── registry.ts / workspace-layout.tsx
│       │   ├── wiki/
│       │   └── repository/
│       ├── features/
│       │   ├── auth/
│       │   ├── nodes/
│       │   ├── editor/
│       │   ├── resources/
│       │   ├── permissions/
│       │   ├── spaces/
│       │   ├── trash/
│       │   ├── views/
│       │   └── worktrees/
│       └── shared/
│           └── api/
├── server/
│   └── src/
│       ├── main.ts
│       ├── app.ts
│       ├── config.ts
│       ├── db/
│       │   ├── index.ts
│       │   ├── product-database.ts
│       │   ├── open-product-database.ts
│       │   └── sqlite/           # 连接、领域 Repository 实现、schema.sql 和历史迁移
│       ├── middleware/
│       │   └── errors.ts
│       ├── modules/
│       │   ├── access/
│       │   ├── identity/
│       │   ├── spaces/
│       │   ├── nodes/
│       │   ├── resources/
│       │   ├── blobs/
│       │   ├── exchange/
│       │   ├── univer-assets/
│       │   ├── operations/
│       │   ├── copies/
│       │   ├── trash/
│       │   ├── permissions/
│       │   ├── worktrees/
│       │   └── views/
│       ├── integrations/
│       │   ├── blob/
│       │   └── univer/
│       └── jobs/
│           └── operation-recovery.ts
├── contracts/
│   └── http/
│       ├── openapi.yaml
│       ├── paths/
│       └── schemas/
├── generated/
│   └── http/
│       ├── openapi.bundled.yaml
│       └── schema.d.ts
├── test/
│   └── integration/
├── docs/
│   ├── adr/
│   ├── architecture.md
│   ├── application-design.md
│   └── data-model.md
├── Dockerfile
├── package.json
├── redocly.yaml
├── tsconfig.web.json
├── tsconfig.server.json
└── vite.config.ts
```

`web` 和 `server` 是同一 package 的两个编译入口：

- Vite 把 Web 应用构建到 `dist/public`。
- TypeScript 把服务端构建到 `dist/server`。
- Node 进程挂载产品 API、Collaboration Endpoint、API 文档和 Web 静态资源。
- Docker 镜像只包含 production dependencies、`dist` 和数据库 schema。

启动入口通过 `logging/startup.ts` 写出阶段 JSON 日志，并以动态 import 标记应用/SDK 模块加载。
阶段日志与应用、HTTP 日志共享 Pino 配置和 `LOG_LEVEL`，使用独立的同步输出保持阶段顺序并在阻塞操作前写出。
普通应用和 HTTP 日志保持异步输出。日志覆盖迁移与监听前初始化，字段与排障查询见应用 README 的 Startup diagnostics。

## Web 应用

`features/html-views` 打开 `.univer.html` Blob，通过私有 `workspace-html-viewer`
与 Agent 共享 SDK `renderHtmlView` 的 React 适配、检查元数据和基础 Univer 工厂。应用各自拥有来源授权
以及路由或 Sidecar 退出保存适配，底层组合三个独立 SDK package：
`binding-engine` 以一个 Engine 管理一个主 Sheet Unit 的加载、坐标读写和同步确认，`html-view` 解析模板，
`html-view-renderer` 管理 iframe、DOM、交互及内置检查面板。宿主负责来源访问检查、身份与引用策略，公共工厂负责 Engine 加载和释放；Renderer 只消费已加载 Engine。
共享 `workspace-html-viewer/engine` 工厂统一基础 Univer 装配、只读写入保护和加载取消生命周期；
宿主注入来源授权结果、身份/license、协同配置与引用 Provider。
设计与当前状态见 [Univer HTML Views](../../../docs/design/html-views/README.md)。

`features/blobs` 与 Agent 的远程 Blob 预览使用 private `workspace-markdown-viewer`
渲染 Markdown。共享包拥有 GFM、源码切换、链接策略和样式；宿主负责内容请求、认证、取消和下载。
两端继续使用各自的 React runtime。Markdown 读取完整文件，预览与源码均展示全文，不设置预览大小截断。

`features/agents` 的浏览器 Agent 在首次运行时将完整系统消息和模型工具定义保存到 IndexedDB 会话记录的可选 `modelSnapshot`，后续运行只复用；旧记录在首次缺少快照的运行中补写一次。工具调用仍按名称交给实时 MCP 网关，已删除的工具以工具错误结果返回模型。

浏览器 Agent 始终将 provider 实际发送的模型请求记录在独立的 `univer-workspace-agent-trajectory-<userId>` IndexedDB 数据库中，仅保存在当前浏览器。请求按相邻调用的共同消息前缀增量编码，无法逐字还原时保存原始正文；共同前缀短于上一次历史时标为 history rewrite。记录包含重试、响应、用量和耗时，写入前移除当前 provider key，存储失败不影响会话。

应用设置中的 Debug mode 控制会话页的 Trajectory 标签；关闭时不加载视图模块或读取 trajectory 数据。视图位于 `features/agents/ui/trajectory-view.tsx`，通过 React Query 按会话读取 trajectory store，运行中每秒刷新。`trajectory/build.ts` 将展开后的实际 provider 请求构建为 Turn、模型调用与工具树，Context sent 保留完整请求及原始字节；只从会话补充工具耗时、错误状态和 MCP structuredContent，不从 UIMessage 重建模型输入。

`features/agents` 的浏览器 Agent 支持 Skill。gateway 的 `skills_read` 实时发现个人空间和成员仓库根目录的
`.agents/skills/<name>/SKILL.md`，与内置 Skill 合并并给出诊断。每次运行开始时，`drive` 读取目录并写入
用户消息的 `metadata.agentSkills`；模型可见部分变化时才在这条消息末尾追加 `<system-reminder>`，
系统提示词和已发出的历史不变。会话页右侧栏从会话数据展示目录、已使用标记和诊断。输入框开头的 `/name`
展开该 Skill 正文并记录 `agentSkillInvocation`；`disable-model-invocation` 的 Skill 不能被模型读取正文。
设计、架构与执行记录见 [agent-skills.md](./proposals/agent-skills.md)、
[agent-skills-architecture.md](./proposals/agent-skills-architecture.md) 和
[agent-skills-plan.md](./proposals/agent-skills-plan.md)。

`routes` 解析 URL、查询参数与 loader 权限，页面呈现交给 `modes`；`features` 按用户能力组织，
`shared` 保存无业务归属的基础代码。箭头表示高层可使用左侧低层能力：

```text
shared → features → modes → routes → app
```

`features/*/*.queries.ts` 拥有查询 key 与读取；`*.commands.ts` 拥有写请求、
产品结果、缓存失效集合与执行；`*.rules.ts` 保存无 React 依赖的领域判断。mode 只能用来呈现，
不能改变写操作的语义。通知、确认弹窗、表单状态和完成后的页面去向由调用页面控制。
既有不同页面提交的字段保持原样，统一命令执行与缓存规则。

`modes/registry.ts` 的静态 `ModeDefinition` 要求 `label`、`messages`、`Shell` 和 `pages`。
`pages` 包含 home、space、folder、settings、members、trash、worktrees、issues（创建／标签页外壳）、
issueList、issueDetail、repositories、recent；两种 mode 实现同一组 props。`modes/workspace-layout.tsx` 负责 session、
访客外壳与按 mode key 重挂载 Shell；路由中的旧布局入口仅转发，mode 页面不导入 routes。

`shared` 不依赖 features、modes、routes、app；features 不依赖 modes、routes、app；
mode 不依赖 routes 或 app，也不导入另一个 mode。routes 只通过 registry 使用 mode 的组件与类型。
注册表和共用合同可组合各 mode，Feature 继续通过 `index.ts` 暴露供其他 Feature 使用的内容。
这些边界由 `test/unit/web-architecture.test.ts` 扫描静态／动态 import、类型 import 和再导出验证。

明暗主题仅由 `shared/theme.tsx` 管理，UI mode 由 `shared/ui-mode.tsx` 管理；后者接收注册表的合法值，
沿用 localStorage `univer-workspace-layout-theme`，未存储或未知值时默认 repository。`web/index.html`
在首次绘制前设置 html 的 `data-ui-mode`，`app/providers.tsx` 注入 mode 文案覆盖并保持同步，QueryClient
与产品缓存跨 mode 复用。repository 样式和色彩令牌挂在 `:root[data-ui-mode="repository"]` 上，portal
中的弹层同样继承；Wiki 不继承其样式，`modes/repository/css-scope.test.ts` 拒绝未限定作用域的规则。
登录后打开 `/home` 时，只要本地完成标记 `univer-workspace-view-onboarding-complete` 的值不是 `"true"`，就展示视图选择页。
选择页预选浏览器当前有效的 mode（包括旧版自动保存的值），缺失或无效时预选 Repository。
确认选择或在应用设置中切换视图时，Browser 保存 mode 并将完成标记设为 `"true"`，以后在该浏览器中直接进入主页。
直接打开文档或空间链接时，引导延后到访问主页。
两种 mode 的通用 feature 通过呈现参数、布局插槽或无界面的模型 hook（如 `useIssueListModel`）复用。

Repository Shell 由纯函数 `resolveFrame` 在 home、global、repository、document、immersive 五种
外壳之间选择：全局页面共用顶栏 `TopBar`，仓库内页面由外壳渲染 `RepositoryMasthead`（标题与 Tabs），
页面不再各自挂载 Tabs。`/repositories` 是 Repository 目录入口，Wiki 将其导向首页；`/recent`
按 mode 分派，Wiki 保留到首页的跳转。仓库 Pages 按 Space 查询 HTML 页面，Wiki 通过文件树访问页面。
两种模式均通过 `/nodes/$nodeId` 打开文件。注册表仍同步加载。

Repository 首页 Recent、Worktree、Issue 使用独立有限摘要 query（上限分别为 12、100、100），
key 保留既有失效前缀并与 infinite 列表 key 分开，避免返回首页或变更订阅触发已加载多页的顺序重取。
仓库页的 14 天活动图、待合并文件标记和成员数由 `modes/repository/data` 从现有 Worktree、Issue 与成员
接口派生；按时间窗扫描时每个来源最多 5 页，超出时以 `complete: false` 在界面上标明数据不完整。
完整列表保留服务端 cursor；没有服务端全文搜索的 Recent 明示仅搜索已加载内容。
PR 摘要仅依据 `capabilities.review` 提供审阅链接；直接 Worktree 深链按 ID 读取，不依赖首屏列表中
是否存在该任务，再解析仓库上下文并保留返回筛选参数。
模式分层背景见 [UI Mode 解耦](proposals/ui-mode-decoupling.md)。

应用 UI Primitive 提供工作台表单、菜单、弹窗和反馈组件。`shared/ui` 保存统一行为与
视觉封装。Univer 编辑器相关的创建、销毁、协同 Scope 和只读状态全部封装在
`features/editor`：目录根保存跨类型的编辑器框架（Resource 分发、协同 Editor、比较渲染与
快照 adapter），`features/editor/units/<type>/` 保存五类 Unit（sheet、doc、slide、board、base）
各自的编辑器入口与 preset，`features/editor/features/` 保存跨类型共享能力（exchange、
thread comment、license、assets），`features/editor/workarounds/` 集中保存上游 SDK workaround。

Worktree 审阅保留草稿作为默认视图。Browser 草稿视图遵循服务端 `editorMode` 与 `editDraft` 能力开放
实时编辑；独立的嵌入路由订阅 Worktree Change Feed，以刷新状态与权限。Ready 的“继续编辑”入口
遵循 `reopen` 能力，成功后回到草稿视图。Trunk 审阅、Merge Preview 和比较保持只读。
通过开源包 `@univerkit/unit-comparison-viewer`（`dream-num/univerkit`）提供可选的结构化
双栏比较。该 package 只消费已解码的 UnitData 和语义 comparison result，不请求数据或装配 Univer Runtime；Web 通过
`features/editor/comparison-univer.ts` 注入与应用编辑器一致的渲染 preset、locale、theme 和只读
命令边界。Server 在已认证的 `/universer-api/worktrees/:worktreeId/units/:unitId/comparison` 内部端点
物化 Trunk 与 Worktree 状态、解码五类 Unit，并通过对应 History SDK adapter 生成比较结果。该端点
属于 Univer 应用内部集成边界，不进入产品 OpenAPI。

Worktree 审阅 Header 以当前选中文档名为标题。`worktree-review-header.tsx` 接收显示数据、控件与回调，
负责居中与自然换行；查询、权限和操作状态留在 `worktree-review-panel.tsx`。合并状态提示与预览来源
切换属于当前文档内容区，在结构化对比中隐藏预览来源切换。

TanStack Query 管理 Session、Node、Resource、Recent、Trash、Permission、Worktree 和 Operation
等服务端状态。Dialog、表单输入和当前选中项使用 React 本地状态，不引入额外全局状态库。

Worktree 页面使用一条用户级 `/api/worktree-events` WebSocket 接收粗粒度缓存失效信号。
连接通过现有的一次性 Collaboration Session Ticket 认证；首次连接和收到变更信号时使
`worktrees` 及可能被 Worktree 合入改变的 Node、Recent、Owned、Shared Query 失效并重新读取
权威产品 API，不把 WebSocket payload 当作产品数据。

## 服务端

`main.ts` 读取配置、创建应用并监听端口；`app.ts` 创建 Express 实例并挂载中间件、业务
Router、Collaboration Endpoint、API 文档和静态资源。

业务代码按 Module 组织。例如：

```text
modules/nodes/
├── nodes.router.ts
├── nodes.service.ts
├── nodes.repository.ts
├── nodes.types.ts
└── index.ts
```

这些文件按需要创建，不要求每个 Module 拥有相同文件：

- Router 只负责 HTTP 输入输出和调用 Module。
- Service 只在存在业务流程、权限组合或 transaction 时创建。
- Module 定义异步 Repository 接口。配额预留、授权码兑换等需要原子性的操作在各自的数据库事务内完成。SQLite 的 SQL、驱动和同步事务实现位于 `db/sqlite/<模块>/`。
- Policy 保存可独立表达和测试的授权规则。
- `index.ts` 是 Module 的公开入口。

不建立全局 `controllers`、`services`、`repositories` 和 `models` 目录。数据库 row、
Express Request/Response 和 Univer SDK class 不进入业务 Module 的公开 Interface。

Univer 集中在 `integrations/univer`，向业务 Module 提供产品语义的 Interface，不对 SDK
方法做一一对应的空壳封装。外部 OAuth Provider 位于 Identity Module，并通过
`GitHubOAuthProvider` / `GoogleOAuthProvider` / `DiscordOAuthProvider` Interface 在测试中替换。
邮箱验证码登录同样属于 Identity Module：一次性验证码保存在产品库（只存 scrypt Hash），
邮件通过 `EmailSender` Interface 发送，SMTP 与 console 实现由配置选择，业务代码不依赖
具体邮件厂商。Identity Router
为部署注册的 OAuth client 提供通用 authorize/token 交接：authorize 复用
`workspace_session`，未登录时回到现有登录流程；token 只兑换一次性、短期、绑定 PKCE
和已注册 redirect URI 的 code。Workspace Session 仍是唯一的身份权威来源，现有登录、
Cookie、OAuth callback 和产品 API 保持原有行为；外部 client 只通过通用 OAuth 协议
接入，代码不感知其业务身份。

跨产品数据库和 Collaboration Service 的写入由 `operations` Module 持久化和恢复，不用
一次 SQLite transaction 假装覆盖两个系统。

`copies` Module 拥有文件复制：一个 `copy_node` Operation 依次复制对象、创建 Unit、发布产品行，并由
`jobs/operation-recovery.ts` 续跑。它通过 `UnitSnapshotStore.materialize` 按固定 Revision 读取来源，通过
`UnitStore` 或 `WorktreeBackend` 创建 Unit，不直接调用 SDK。内容中的 Unit ID 与 Asset ID 替换集中在
`modules/copies/unit-id-remap.ts`：它只替换整串等于来源 ID 的值和键，包括 `resources[].data` 中 JSON 文本里的值和键；
只包含来源 ID 的较长文本保持原样。Sheet、Doc 与 Slide 的图片和附件引用都是这样的整串值。整格文本恰好等于来源 ID 时也会被替换，
这一局限和删除条件写在该文件的注释中。

Collaboration、Worktree、导出与对比共用的 Unit runtime 使用 SDK 1.1.0 的 `worker` 执行模式：changeset
应用与快照物化在 worker 线程池中执行，不占用 HTTP/WebSocket 事件循环。线程池在首次使用时为每个 worker
启动一套 SDK（约一秒），因此 `UnitSnapshotMaterializer` 由 `createCollaborationRuntime` 按需创建一次、
随 runtime 释放，导出与对比共用它，不按请求创建；每个进程只付一次启动成本。
Collaboration Gateway 同时组合 Core、Comment、History 与 Worktree Endpoint。Comment Service 使用
协同库中由 Comment Adapter 独立拥有的表，并通过 Identity
Module 批量解析评论作者资料。五类 Unit 的评论读取、新增、回复、solved 和编辑都要求打开
权限，不要求内容编辑权限；`UnitAction.Comment` 与 `View` 放在同一组。编辑正文由 Comment Service
限定为作者本人，删除还要求评论作者或 Resource Owner/Admin。未登录请求只放行评论列表。Browser 在 Trunk、Worktree
与 Merge Preview Scope 按 Unit 类型注册同一套标准 Thread Comment model、UI 和统一远程 datasource；评论正文
全局共享、不分支，只有 anchor 随 Unit 数据分支与合并（见 application-design.md "评论与 Worktree"）。
无 UI 的 headless runtime（Client Core content worker、DSH worker 与 Viewer）只注册五类 Unit 的评论 model，
使 anchor resource 在 replay 与 export 中保留；SDK 1.1.0 的 headless factory 自带五类 model。

History Service 使用协同库中由 History Adapter 独立拥有的派生索引，并通过 Identity Module
批量解析版本作者。现有 Collaboration Runtime 统一装配 History Adapter、Service 和 lifecycle；SDK 1.0.0 的
History Service 自行订阅 Core 创建与提交事件，并在读取时从 Core 创建事实与 changeset 追赶分段索引。
启动入口通过 `integrations/univer/collaboration-database/open-collaboration-database.ts` 打开与产品库同后端的四个 SDK 适配器，再装配 Runtime。SQLite 的备份和旧库迁移位于该目录的 `sqlite/migrations/`；PostgreSQL 适配器共享协同库持有的连接池。Core 使用 SDK 的 `PostgresS3DatabaseAdapter`，由协同工厂创建并释放独立的 S3 客户端，和文件存储共用部署配置。
History Endpoint 复用 Unit 打开权限；恢复版本仍通过普通 Collaboration changeset 写入并
要求内容编辑权限。Browser 按 Unit 类型只为 Trunk Sheet、Doc、Slide、Base 和 Board 注册标准
SDK History UI，Worktree 与 Merge Preview 不注册。

Worktree Service 在 Collaboration 与产品写入均完成后调用专用 Change Feed。Change Feed
不是通用应用 Event Bus；它只向该 Worktree 变更前后可发现的已连接用户发送不含 Worktree
身份或内容的失效信号。实时发送失败不改变已经完成的产品写入，客户端重连后通过首帧统一
失效查询，从产品 API 恢复当前状态。

## 服务观测

`app.ts` 注册 `middleware/logging.ts` 和 `middleware/metrics.ts` 中的请求中间件。
Pino 输出 JSON 日志，HTTP 元数据按白名单记录 request ID、method、URL 路径部分、
statusCode 和耗时。prom-client 按 method、路由模板和 status_code 采集 HTTP 请求数与耗时。
Express 直接使用 `req.route?.path`，标签对应 Router 内注册的模板，例如 `/nodes/:id`。

`integrations/univer/collaboration-gateway.ts` 注册 Transport 观测中间件，在响应完成时
通过 SDK 的 `ctx.route?.path` 读取完整路由模板；路由匹配前结束的请求和未知路径统一归为
`unmatched`。Express 和 SDK 中间件各自在入口开始计时，在响应完成时写入同一个 Histogram。
请求进入 SDK 时标记统计归属，由 SDK 中间件完成采集；Express 中间件负责其余 HTTP 请求。
配置、认证与部署方式见 [观测说明](../../../observability/README.md)。

## 产品数据库

服务端入口将 `config.database` 交给 `openProductDatabase`，等待数据库就绪后，将只读创建信息接口交给历史协同迁移，并将 Repository 集合注入应用。业务 Service、HTTP、后台任务、封禁 Agent 与授予执行层的命令均通过接口访问产品库。启动入口在应用退出或启动失败时关闭产品库。PostgreSQL 的连接池、Repository、可串行化事务和建库入口在 `db/postgres/`。SQLite 的连接、Repository 装配、事务、备份、V0 读取器和迁移均在 `db/sqlite/` 下。

`db/sqlite/schema.sql` 定义完整 V37 结构，`db/sqlite/initialize.ts`
负责在业务 Module 初始化前识别数据库状态：空数据库应用 V37；V37 校验指纹；V36/V35/V34/V33/V32/V31/V30/V29/V28/V27/V26/V25/V24/V23/V22/V21/V20/V19/V18/V17/V16/V15/V14/V13/V12/V11/V10/V9/V8/V7/V6/V5/V4/V3/V2/V1/V0
先生成一致性备份，再调用隔离的一次性迁移器。

V23 新增 `executor_access` 表，记录运维授予共享 MCP 执行层的 User。
V28 新增 `forks` 表，并给 `worktrees` 末尾追加可空 `fork_id` 与部分唯一索引 `worktrees_open_fork`；迁移只追加，不改已有行。PostgreSQL 对应版本 7 升级到版本 8。
V29 给 `spaces` 追加 `proposals` 列（默认 `members`，带 CHECK）；迁移只追加，不改已有行的含义。PostgreSQL 对应版本 8 升级到版本 9。
V30 给 `worktrees` 追加可空的 `issue_id`（指向 `issues`，`ON DELETE SET NULL`）和部分索引 `worktrees_issue`；已有行取 NULL。PostgreSQL 对应版本 9 升级到版本 10。
V31 新增空的 `issue_verdicts` 表与索引 `issue_verdicts_issue`，并给 `spaces` 追加可空的 `accept_after_hours`；已有行取 NULL。PostgreSQL 对应版本 10 升级到版本 11。
V32 新增空的 `worktree_checks` 表，记录 pull request 的检查结果；已有数据不变。PostgreSQL 对应版本 11 升级到版本 12。
V33 给 `spaces` 追加 `landing` 列（默认 `review`，带 CHECK）；已有行取 `review`，行为不变。PostgreSQL 对应版本 12 升级到版本 13。
V34 重建 `operations` 使 `kind` CHECK 接受 `revert_worktrees`，逐行保留全部列；PostgreSQL 对应版本 13 升级到版本 14，只替换这条 CHECK。
V35 新增空的 `source_rate_events` 表与两个索引，按来源限速的计数从此存在产品数据库里，所有副本共用；已有数据不变。PostgreSQL 对应版本 14 升级到版本 15。
V36 新增空的 `sign_in_codes` 表与两个索引，OAuth authorization code、consent token、认领码和 CLI 浏览器授权从此存在产品数据库里，任意副本都能兑换；已有数据不变。PostgreSQL 对应版本 15 升级到版本 16。
V37 给 `users`、`resources`、`worktree_node_intents` 和 `operations` 增加每日指标查询使用的索引，不改写已有行。PostgreSQL 对应版本 16 升级到版本 17。
V24 给 `nodes` 与 `worktree_node_intents` 追加 `copied_from_node_id`，给 `node_link_sharing` 追加 `unverified_role` 与 `making_of_note`，新增 `nodes_copied_from` 部分索引，并重建 `operations` 使 `kind` CHECK 接受 `copy_node`。
PostgreSQL 的 `db/postgres/initialize.ts` 在同一事务内把指纹相符的版本 3 升级到版本 4，结构与全新安装一致。
V25 不改结构，用 V22 的同一修复入口再改写一次显示名与 Personal Space，收敛执行过早期 V22 规则的库；PostgreSQL 对应版本 4 升级到版本 5。
V21 给 `users` 追加 `kind` 列，并新增 `agents` 与 `node_reports` 两张表。V22 不改结构，只改写含邮箱地址、误导字符或没有可见字符的显示名，以及仍为默认名的 Personal Space。
V19 新增 `html_view_drafts` 及到期索引；发布在产品事务中接管草稿 BlobStore key，拒绝、过期和冲突复用对象删除任务。
V18 新增 `oauth_clients`、`oauth_grants`、`oauth_refresh_history`、`personal_access_tokens` 四张表，并在 `login_sessions` 末尾追加
可空的 `issued_for_pat_id`、`issued_for_grant_id`；迁移只追加，不重建表。

认证 Session 的协同票据在 `customData` 中携带 `sessionId` 与 epoch 毫秒的 `sessionExpiresAt`，
不携带 Session secret。匿名票据不包含这两个字段。`integrations/realtime/session-sockets.ts`
统一持有 Session 到协同连接、Worktree 协同连接和 change-feed 连接的索引及每条连接的到期定时器。
连接打开时重新检查 Session 是否仍存在；关闭时移除索引并取消定时器。Identity 与 Token 服务
通过 `app.ts` 注入的同一个删除监听器，在退出、过期清理、PAT 或 OAuth Grant 吊销时关闭对应
Session 的连接，关闭码为 1008。同一用户其他 Session 的连接保留；匿名连接沿用 Node 权限失效机制。

Identity 模块在 `identity.router.ts` 暴露 PAT 管理路由，在 `oauth-authorization-router.ts` 的 `POST /api/auth/token`
增加 RFC 8693 `token-exchange` 分支。后者对静态机密 Client（`tokenExchange: true`）验证密钥，在一个事务内调用
`verifySubjectToken` 与 `issueSession(user, "agent", { ttlMs, issuedFor })`，`ttlMs` 取 10 分钟、Token 剩余有效期与部署 Session 时长的最小值，错误体使用 OAuth 的 `{ error }` 形式。
创建 PAT、批准 CLI 登录、OAuth `authorize` 与 consent、外部身份 link 的发起与回调都经由 `identity.requireInteractiveSession`，
只接受人在 Browser 里登录的 Session（`personInBrowser`），agent、CLI 登录和 token exchange 换出的 Session 都得到 403
`INTERACTIVE_SESSION_REQUIRED`。

V16 的 `login_sessions.write_source`、`worktrees.created_via` 和 `issues.created_via` 是可空来源列，
仅允许 `browser` 或 `agent`，`NULL` 表示未知。迁移不回填已有行，不新增索引。
Identity 在签发 Session 时写入来源，`requireSession` 返回内部 `Principal { user, writeSource, tokenIssued }`，
其中 `user` 带 `kind`，agent 还带认领状态；
登录及 Session JSON 不暴露来源。HTTP Worktree/Issue 创建复制来源，摘要的 `createdVia` 将 `NULL`
映射为 `unknown`。Worktree 创建将来源预留在 Operation payload 中，重试读取首次预留值。

- 应用数据目录为 `.data/`。
- 容器内数据目录为 `/app/univer-workspace/.data`。
- 默认数据库文件为 `.data/univer-workspace.sqlite`。
- 部署和普通重启均保留数据库；V37 不重复备份或迁移。
- 普通进程重启不清理数据库。
- 每个测试使用独立的临时数据库文件或内存数据库。

产品数据库保存产品元数据、`unit_id`、Tree Blob 与 Univer Asset 元数据，不保存对象字节、
snapshot、changeset 或 revision。Tree Blob、内嵌 Asset、草稿文件与 Exchange 临时对象共用
注入的 `BlobStore`。Server 通过 `BLOB_STORE` 选择本地目录（默认）或 S3 兼容存储。
Univer Collaboration Database Adapter
独立管理 snapshot、changeset 与 revision；Comment Database Adapter 在同一文件中独立管理
评论正文、回复和 solved 状态；History Database Adapter 在同一文件中保存可从 Core 创建事实与
changeset 重建的分段索引。SDK 1.0.0 的 Core/Worktree SQLite Adapter 在写入时以当前 Unix 秒覆盖
`changeset.createTime`，并返回实际保存的 changeset；重复提交保留原时间。两者不把协作内容写入产品数据库。

Office Exchange Module 使用已发布的 `@univerjs-pro/exchange-node` 将 Office 字节与 Univer
数据互转。SDK 1.3 起 Collaboration Service 与 Exchange 都校验 license 与 license key，缺失时
降级为免费额度。Server 的 License Provider 按显式环境变量、`.data` 下的衍生品登记状态、内置
License 的顺序提供当前凭据；产品声明已签名时，在后台按 `refreshAfter` 自动登记或续签衍生品
License（`UNIVER_DERIVATIVE_LICENSE_ENABLED=false` 可关闭）。构造
Collaboration Service 时传入当前凭据，后续续签通过 `service.license.update` 更新；Exchange 在
凭据变化后的下一个任务前重新调用 `configureExchange`。Browser 通过 `GET /api/univer-license`
读取当前 License，构建时 `VITE_UNIVER_LICENSE` 仍优先；服务端 License key、安装令牌和私钥
不进入响应。SDK 1.3 的 exchange client 只提供
headless service 与 Facade，不再内置导入/导出菜单、进度提示、导出格式对话框或 Mobile UI 插件；
Browser 在 `web/src/features/editor/features/import-export/` 按 Unit 类型重建这套 UI，沿用 SDK 1.1
的菜单位置、导出格式和 operation id（`@univerjs/docs`、`@univerjs-pro/bases` 与 `embed-ui` 仍按这些
id 分发或过滤），转换仍只经 Server 的 `/universer-api/exchange/**`；导入完成后的链接指向
Personal Space 中新建的 Node。`/universer-api/exchange/**`、Exchange File Upload 和签名下载遵循 Universer
协议形状，不进入产品 OpenAPI。导入为 Unit 时通过 Resource Module 创建 Personal Space
根目录下的正式 Node/Resource/Unit；导出时通过 Collaboration Service 固定当前 Trunk head，
读取包含 Sheet blocks 的恢复材料，再由 `UnitSnapshotMaterializer` 补全 snapshot 后交给 Exchange
Node。导出组装通过公开 SDK 解码 Unit，并以请求用户的 Trunk 权限读取图片 Asset；
只在导出副本内恢复 Base64 图片，母版、背景和序列化 drawing resources 同样处理。
缺失、无权限或无效的图片会使该导出任务失败，不修改协同数据或 Asset 的存储身份。
转换源文件、JSON snapshot
和导出文件是 `BlobStore` 中的临时对象，任务元数据只存在当前进程并在两小时后过期；它们
不写入产品数据库，也不改变 Collaboration Database Adapter 的所有权边界。

## OpenAPI

```text
contracts/http/openapi.yaml + paths + schemas
  ├── Redocly lint
  ├── bundle → generated/http/openapi.bundled.yaml
  ├── openapi-typescript → generated/http/schema.d.ts
  ├── openapi-fetch → React typed client
  └── Scalar → interactive API documentation
```

源契约与生成物分目录，生成物不手工修改。Express 路由和输入校验显式编写，不由 OpenAPI
文件动态驱动。

## 测试

- 跨 Module、数据库 schema、权限和 Collaboration Endpoint 测试放在
  `test/integration`。
- CI 依次执行 OpenAPI 生成检查、typecheck、集成测试、生产构建和生产入口导入检查。

## 约束

- 不为单一 Workspace 应用内的普通 Feature 增加 package；跨应用同步的独立组件必须有明确的 consumer
  和宿主集成边界。
- 不做 SSR。
- 不引入 Redux、Zustand 或 MobX。
- 不使用完整 FSD 七层。
- 不建立 BaseRepository、BaseService、依赖注入容器或 Event Bus。
- 不生成服务端业务代码。
- 目录随真实代码创建，不预先建立空层。

## Space 列表与访问

SQLite 适配器复用 Space 可见性 SQL 和 Membership Join，Access Module 通过 `resolveStoredSpaceAccess` 计算权限；
Spaces Module 的 `mine`、`starred`、`explore`、`pins` 范围各自只做一次列表查询。
`toSpaceView` 统一产生详情与列表，`affiliation` 从所有者和成员事实派生。
Pins 保存在产品库 V16 的 `space_pins`，不进入协同库。其资格校验和完整替换使用同一个产品事务。
列表成员关系不充当访问授权；详情、全名、公开链接和匿名读取继续通过现有 Access Resolver。

## 匿名查看

Node 与 Space 页面复用现有查询、目录与只读编辑器，未登录时使用轻量访客布局，不加载工作台
导航、Space 列表或 Worktree 事件连接。登录入口保留当前 URL（含沉浸视图参数）。
访客布局在每个 Node 页面渲染 `VisitorBar`：作者（`GET /api/nodes/{nodeId}` 的 `owner`）、未认领 agent 的
未验证标记、副本数（`copyCount`）、品牌链接、Remix、“交给我的 Agent”和举报。所有者在 `ShareDialog` 的链接访问状态旁看到同一个副本数。沉浸视图隐藏顶栏，注册、登录和复制链接因此也放进这一栏，并可折叠。
已登录用户读到别人 Personal Space 里的文件时，`WorkspaceLayout` 在 mode Shell 的内容上方渲染同一个 `VisitorBar`，不含注册、登录和复制链接。
“交给我的 Agent”在浏览器内复制 `handToAgentPrompt` 生成的固定英文提示词，只填入当前 origin 和 Node ID，不调用服务端。
未登录访客的 Remix 对话框用同一模板的复制任务：CLI 设置相同，复制步骤为 `uvw unit create --from`，随后合并 PR 并输出认领链接。
Remix 与“保存我的版本”都调用 `features/nodes/copy.ts` 的 `copyToPersonalSpace`：页面先解析全部绑定 Sheet 的 Node，
任一不可读则不创建任何内容；再复制页面和 Sheet，并以 `If-Match` 改写页面副本的绑定。正在进行的复制吸收后续点击，
一次意图只用一个幂等键。注册前请求的复制存放在 sessionStorage，键随注册返回 URL 的 `copy` 参数带回，只有匹配的返回会执行，15 分钟后失效。
身份仍由 Session API 判断；SDK 的访客显示身份不赋予任何权限。服务端在明确开放的读取入口
传入匿名身份，统一由 Access Resolver 根据链接分享和 Space 公开可读判定 viewer 权限。
HTML 与引用来源继续分别鉴权，无专用匿名授权规则。

## HTML native Office preview

The Browser's `features/html-views` owns a narrow template navigation bridge and
one clipped native preview surface per HTML viewer. The shared HTML viewer and
SDK continue to own the binding runtime, sandbox and save lifecycle. Template
messages are pinned to the renderer frame and source generation. Office preview
requests carry Unit identity, geometry and bounded navigation. A separate link
action opens cross-origin HTTP(S) destinations in a new tab while the viewer
has focus and the browser reports transient user activation.

`features/resources/native-unit-open.ts` resolves and opens each target through
existing product APIs. `/preview/$unitId` repeats authorization and mounts the
standard ResourceEditor with the server-selected editor mode in an independent browsing context, isolating
Office UI Facades from the persistent HTML Binding Engine. Target replacement
cancels pending lookup; frame removal disposes the native runtime. All targets
are Trunk; draft selection and editing belong to the existing file/review routes.
`features/editor/preview.ts` is the public navigation-contract entry; actual
Facade navigation stays inside the editor frame. Details and the page interface
are in [native preview](../../../docs/design/html-views/native-preview.md).

## Collaborator presence lifecycle

The editor observes room membership through the published SDK `MemberService`.
SDK 1.0.0-rc.0's `subscribeCollaborators` Facade can dereference `members$` before
the room exists, terminating the observer during editor initialization. The small
`workarounds/collaboration-members.ts` adapter treats an absent room as empty
presence, switches to a replacement room when emitted, and disposes on unmount.
Remove this adapter when the SDK Facade passes the delayed-room and replacement
regressions without it. OT, room creation and transport remain SDK responsibilities.

Native preview chrome offers an authenticated Slides snapshot export, separate from
HTML's sandboxed navigation messages. Only the same-origin parent, current frame
token, Unit and bounded request ID can start it; concurrent requests coalesce and
late completion after disposal is ignored. The host renders progress/errors and a
copy-link action without adding a toolbar inside the native content. Preview
compaction and Slide zoom are local view configuration, not Unit mutations.

内容保护由 `modules/content-permissions` 持久化产品 ACL；
`integrations/univer/content-permissions.ts` 适配公开 SDK Authz 协议并解析权威文件角色。
Trunk 与 Worktree Service 开启 `enableUnitPermissionAnalysis`，在 `commitChangeset` 校验
SDK 生成的权限需求。Browser 为五类 Unit 注册对象权限类型，Worktree 使用 scope Authz URL。

## Modern Markdown authoring

Workspace CLI 的 `compile-markdown`、Workspace Agent 与 Space Plugin 的 `univer_compile_markdown` 通过 private
Client Core 复用 Univer AI SDK 的 `@univer-cli/doc-markdown-facade`。SDK 负责 Markdown/GFM 与
Univer directive 解析、原生 Facade program、diagnostic 和 source map；application 负责本地授权资源
目录、Workspace 身份、Worktree Unit 创建和提交。编译产物沿用 Univer SDK Modern 文档的默认
正文与标题排版，不保存一份 application-specific 默认样式。

创建在临时 headless runtime 中完成，并保存执行后的段落、对象 ID 映射。局部更新使用显式 source
block ID 和上次执行 source map，执行时校验原生对象映射与 block 边界，失败不提交。读取 revision
仅作为元信息返回，不是更新前置条件。原生文档是用户编辑后的权威内容，Markdown 不自动反向同步。
