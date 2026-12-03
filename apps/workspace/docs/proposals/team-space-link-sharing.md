# Team Space Link Sharing（L2）设计方案

状态：Implemented（分支 `feat/team-space-link-sharing`；已通过 Codex Review 并按定稿实施）。

本文定义 Univer Workspace 在 Team Space 中引入节点级 Link Sharing（L2：单节点链接分享 + Team Space 级安全上限）的策略、数据模型、权限解析、HTTP 契约、实时协同失效及各端交互规约。本文不涉及 Personal Space ↔ Team Space 的跨空间 Move 实现，但确保数据模型与权限契约平滑兼容后续 Move 需求。

---

## 1. 背景与目标

当前产品中：

- **Personal Space** 支持 `node_grants`（按人直授）与 `node_link_sharing`（链接分享，登录用户为 `viewer | editor`，匿名与未认领 agent 固定为 `viewer`，沿祖先链继承）。
- **Team Space** 仅支持成员表 `space_members`（`admin | editor | viewer`）和整空间公开开关 `spaces.public_read`。数据库 Trigger、Access Resolver 与 Permissions Policy 均显式禁止对 Team Space 节点写入或读取 `node_link_sharing`。

实际协作中，团队常需要把私有 Team Space 中的**单篇文档或单个子目录**通过链接分享给非团队成员（例如外部审阅、跨部门查看、或分享单个 HTML View 及其源 Sheet），而不希望把整个 Team Space 设为 `public_read` 或把对方拉入整个空间的成员列表。

### 本期目标（L2）

1. 在 Team Space 层级增加 Link Sharing 策略上限 `spaces.link_sharing`（`off | viewer | editor`），**默认 `off`**，确保已有和新建私有 Team Space 默认零暴露变化。
2. 允许 Team Space 的 `owner` 与 `admin` 在空间策略上限内，为空间中的任意 Node 开启、调整或关闭 Link Sharing。
3. 复用现有 `node_link_sharing` 表、`/api/nodes/{nodeId}/link-sharing` 接口、人工浏览器确认流（`exposureGuard`）以及祖先链继承机制，不引入多 Token 链接、密码、有效期或按人直授（`node_grants` 仍仅限 Personal Space）。
4. 补齐非成员通过私有 Team Space 单节点链接进入时的隔离边界：截断目录面包屑（`navigationRootNodeId`）、禁止从 Unit 协作者接口泄露私有团队成员名单、并堵住 `landing = 'checks'` 在 Blob 替换与 User Worktree 路径上的绕过缺口。
5. 为后续“Personal Space → Team Space 跨空间 Move”预留无断链的数据层基础。

### 明确非目标（留待 L3 / L4）

- Team Space 的单节点按人直授（`node_grants` 保持 Personal Space 专属）。
- 区分“仅登录用户可读”与“匿名可读”的受众细分（`audience`）。
- 独立可重置 Share Token、一节点多外链、访问密码、外链过期时间、子树不继承开关。
- 空间级“已外链节点汇总清单与一键批量回收”治理页及实例级全局开关。
- 多副本之间的实时协同强制全集群断连广播（沿用当前单副本主动断开 + 全副本写入/重连重新鉴权的既有模型，见 §4.4）。
- Web Repository mode 的 Space Settings 界面改动（本期 Web 侧仅适配 Wiki mode；公共组件 `ShareDialog` 与 `/confirm/*` 保持通用）。
- `apps/space-plugin`（DSH Desktop 插件）适配（留作后续独立跟进项）。

---

## 2. 策略设计

### 2.1 两层权限天花板（Ceiling）

Team Space 的链接分享遵循“**Space 策略为上限，Node 配置在其范围内生效**”的 Ceiling 模型：

| `spaces.link_sharing`（仅对 Team Space 生效） | 含义 | 允许的 Node 链接写入 | 鉴权时的实际生效裁剪 |
| --- | --- | --- | --- |
| `off`（Team Space 默认） | 禁止通过链接访问本空间节点 | 仅允许关闭（`enabled: false`）；拒绝开启（`403`） | 空间内所有 `node_link_sharing` 均不生效（有效链接角色为 `null`） |
| `viewer` | 允许只读链接分享 | 允许 `enabled: false`，或 `enabled: true, role: 'viewer'`；拒绝 `role: 'editor'`（`403`） | 节点或祖先配置为 `editor` 时按上限裁剪为 `viewer` |
| `editor` | 允许只读与登录编辑链接分享 | 允许 `enabled: false`，或 `enabled: true, role: 'viewer' \| 'editor'` | 按节点/祖先配置生效（匿名与未认领 agent 仍固定降级为 `viewer`） |

Personal Space 始终拥有固定有效上限 `'editor'`（不依赖持久化值，见 §3.1），且不允许通过 `PATCH /api/spaces/{spaceId}` 修改 `linkSharing`。

**为什么关闭/收紧 Space 策略时不批量删除 `node_link_sharing` 行？**

- 空间管理员误关后再打开时，原有节点的分享配置可保留，避免不可逆破坏；
- 关停瞬间鉴权立即裁剪为 `null`（所有新请求、写入与重连即刻拒绝，本副本在线 Trunk 连接立即断开）；
- 未来执行 Personal → Team 跨空间 Move 时，无论目标空间处于 `off`、`viewer` 还是 `editor`，都不必在 DB 层强删源记录，系统按同一套 Ceiling 规则一致处理。

### 2.2 角色权限矩阵

读取与缩权（关闭/降级）统一按 `owner / admin`（即 `capabilities.share` / `capabilities.renameSpace`）判断；**所有放宽暴露面的写操作**统一由 `exposureGuard` 按 principal 类别与会话类型判断（因此未认领 agent 即使拥有自己的 Team Space，也只能读取或缩权，不能开启或提权）。

| 操作 | Personal Space `owner` | Team Space `owner` | Team Space `admin` | Team Space `editor` / `viewer` | 未认领 agent（作为自身 Personal/Team Space `owner`） |
| --- | --- | --- | --- | --- | --- |
| 修改 `spaces.link_sharing`（放宽） | 不支持（`400`） | 允许（需浏览器真人） | 允许（需浏览器真人） | 拒绝（`403`） | 拒绝（`403 AGENT_NOT_ALLOWED`） |
| 修改 `spaces.link_sharing`（收紧） | 不支持（`400`） | 允许（任意会话） | 允许（任意会话） | 拒绝（`403`） | 允许（自身拥有的 Team Space） |
| 读取 `GET /api/nodes/{nodeId}/link-sharing` | 允许 | 允许 | 允许 | 拒绝（`403`） | 允许（自身拥有的 Space） |
| 开启/提权 `PUT /api/nodes/{nodeId}/link-sharing` | 允许（需浏览器真人） | 允许（需浏览器真人且不超上限） | 允许（需浏览器真人且不超上限） | 拒绝（`403`） | 拒绝（`403 AGENT_NOT_ALLOWED`） |
| 关闭/降权 `PUT /api/nodes/{nodeId}/link-sharing` | 允许（任意会话） | 允许（任意会话） | 允许（任意会话） | 拒绝（`403`） | 允许（自身拥有的 Space） |
| `GET/PUT/DELETE /api/nodes/{nodeId}/grants` | 允许 | 拒绝（`404`） | 拒绝（`404`） | 拒绝（`404`） | 仅自身 Personal Space |

说明：

- **放宽 `spaces.link_sharing` 必须经过 `exposureGuard`**：因为该空间内可能存在此前被压制的 `node_link_sharing` 行，放宽（`off → viewer`、`off → editor`、`viewer → editor`）会立即使这些外链恢复生效或提权。非浏览器人类会话返回 `403 INTERACTIVE_SESSION_REQUIRED` 及确认链接 `/confirm/space-link-sharing?space=<spaceId>&role=<viewer|editor>`；未认领 agent 返回 `403 AGENT_NOT_ALLOWED`。
- **单次 `PATCH /api/spaces/{spaceId}` 同时放宽多项暴露开关**：如果同一次请求同时包含 `publicRead: true` 和放宽 `linkSharing`，非浏览器会话的校验必须保证事务原子回滚（不部分写入），并在确认前拒绝或要求分开提交。
- **创建 Team Space（`POST /api/spaces`）**：保持始终以 `link_sharing = 'off'` 创建，不在 `CreateTeamSpace` 中暴露 `linkSharing` 字段（遵循“先建私有空间，再经浏览器确认放宽”的安全模型）。
- **`exposureGuard` 对比基准**：空间与节点的 guard 均在写事务内比较**该对象自身存储的原始配置**（`before`），不用祖先继承结果替代本节点存储值，避免祖先已有权限掩盖一条将来可独立生效的新授权。

### 2.3 有效角色计算与关键边界

1. **最终角色计算**：
   - 空间有效上限 `space_policy = (space.type === 'personal' ? 'editor' : space.link_sharing)`；
   - 节点沿祖先链（`nodes.parent_id` 向上，排除 Trash）取所有 `enabled = 1` 的 `node_link_sharing` 中最高角色作为 `raw_link_role`；
   - 按 `space_policy` 裁剪得到 `capped_link_role`：
     - `space_policy = 'off'` → `null`；
     - `space_policy = 'viewer'` → `raw_link_role ? 'viewer' : null`；
     - `space_policy = 'editor'` → `raw_link_role`；
   - 匿名访客（`workspace:anonymous`）、handoff 预览读者与未认领 agent（`agent_unclaimed`）固定降级为 `'viewer'`；
   - 登录用户最终角色 = `max(owner / member_role / grant_role, public_read / previewed, effective_link_role)`；
   - 空间所有者为已暂停（banned 或过期）agent 时，对所有者以外的主体所有来源均不生效（沿用现有 `NOT ownerSuspendedSql(...)`）。

2. **只读与编辑链接的实际能力承诺**：
   - 仅凭 Link Sharing 进入的读者，节点树能力维持现有 `linkSharingNodeCapabilities()`（`browseChildren: true`，其余目录结构写操作 `createChildren` / `rename` / `move` / `trash` / `share` 均为 `false`）。
   - **明确现有 `viewer` 的实际暴露范围**：按当前协同与历史实现，持有 `viewer` 角色的读者可打开文档并**读取版本历史**，登录后的 `viewer` 可**发表和编辑自己的评论**；UI 文案与用户预期应如实说明（旧版本内容也在暴露范围内），不承诺“隐藏历史记录”。
   - `editor` 角色额外授予 `ResourceCapabilities.editContent = true`（登录人类或已认领 agent 在不受 `landing = 'checks'` 限制时可编辑内容）。

3. **目录隔离与成员隐私保护（私有 Team Space 必守底线）**：
   - **导航根截断（`navigationRootNodeId`）**：将 `access.service.ts` 中的判断由 `role === "owner" || row.space_type === "team" || readerRole(row) !== null` 修正为 `role === "owner" || row.member_role !== null || readerRole(row) !== null`。非成员仅凭私有 Team Space 的单节点链接进入时，`navigationRootNodeId` 设为最顶层生效共享祖先节点，面包屑在此截断，该节点 `parentNodeId` 遮蔽为 `null`，`GET /api/spaces/{spaceId}` 返回 `404`。
   - **Unit 协作者接口防泄露团队成员名单**：当前 `integrations/univer/content-permissions.ts` 的协作者查询仅校验请求者有 `openContent`，随后把该空间的 `owner` 与全部 `space_members` 作为候选人返回身份与角色。**必须修复**：当目标 Unit 位于 Team Space 且**请求者不具备空间级访问权**（既非 `owner`、非 `space_members` 成员，且空间未开启 `public_read` / 非 previewed）时，协作者列表不得展开并返回 Team Space 的 `owner` 与 `space_members` 名单（仅允许返回请求者本人或空集），防止分享单个文件泄露整个私有团队名单。

4. **与 Team Space `landing = 'checks'` 的协同（堵住两处绕过缺口）**：
   - 现有 `landsByChecks` 旨在阻止不拥有该 Team Space 的 agent 绕过 checks 直接修改 Trunk。引入私有 Team Space 非成员外链 `editor` 后，必须同时修补两处现有实现缺口：
     1. **`assertChangesTrunk` 不能依赖 `resolveSpace` 可见性**：当前 `access.service.ts` 的 `assertChangesTrunk(userId, spaceId)` 调用只返回可见空间的 `resolveSpace`，当非成员外链 `editor` 替换 Blob 等内容时 `resolveSpace` 返回 `null` 会直接放行。必须改为直接按已授权资源/节点对应的真实 Space `landing` 与 `owns` 判定（或复用 `resolveResourceContent` 产出的 `landsByChecks`）。
     2. **User Worktree 不得绕过目标 Team Space 的 `landing = 'checks'`**：当前 `worktrees.service.ts` 向 User Worktree 添加已有 Unit 仅检查 `editContent`，且合并时只读 Worktree 自身的 `team_landing`（User Worktree 没有 `team_space_id`）。必须改为在 User Worktree 合入（以及按需在加入阶段提示/校验）时，逐项检查每个目标 Trunk Unit 对应的 `landsByChecks`，阻止不拥有该 Team Space 的 agent 通过 User Worktree 把修改直接合入要求 checks 的 Team Space Trunk。

5. **同空间内文件夹移动（`move`）与继承外链的交互（已定稿：持续发布目录模型）**：
   - 将 Team Space 内已开启 Link Sharing 的文件夹视为管理员授权的**持续发布目录**（与 Google Drive / 飞书共享文件夹一致）：允许具备写入权限的 Team `editor` 向该文件夹新建子节点或移入同空间文件，新内容自动继承该文件夹的链接分享权限，无需每次重复触发管理员确认。
   - **知情提示**：在 Team Space 节点（无 Resource 的文件夹或带子节点的节点）的分享弹窗与 `/confirm/link-sharing` 确认页中，显式告知操作者“本空间内的编辑者向此目录新建或移入的文件将自动继承此链接权限”。
   - **移出缩权失效**：当节点从已开启外链的父目录移出到外链权限更低的目录（导致有效外链角色变窄或失效）时，在移动提交后触发 `invalidateRealtimeNodeAccess()`，断开本副本上不再有权访问的在线 Trunk 协同连接。

6. **与 Team Space `public_read` / `proposals` / Fork / Issue / Trash 的关系**：
   - `public_read` 与 `link_sharing` 正交共存，不互斥。
   - 单节点 Link Sharing 不授予非成员 Space Membership，也不授予创建 Issue、查看/创建 Team Worktree 或 Fork 私有 Team Space 的权限。
   - Trash 中的节点（及其后代）不可通过 Link Sharing 访问；恢复后在空间策略允许下自动恢复。

7. **与 HTML View 的关系**：
   - HTML View 始终读取实时 Sheet 数据，不引入快照或静态副本。
   - 在私有 Team Space 中分享 HTML View 时，外部读者要正常看到实时数据，绑定的源 Sheet 需同样对外可读（同目录继承、单独开启 Link Sharing 或空间开启 `public_read`）。
   - 现有 `SourceSheets` 组件以匿名身份探测源 Sheet 并在不可读时渲染告警，但**不阻塞**分享或确认提交（若未来要将源可读性做成硬前置条件，需另行定义）。

---

## 3. 数据库设计与迁移

### 3.1 Schema 变更（SQLite V36 → V37，PostgreSQL V16 → V17）

总计两处结构变更；**`node_link_sharing` 表列结构零改动**，`node_grants` 及其 Trigger 保持不变。

#### 变更 1：`spaces` 表新增 `link_sharing` 列（仅用于 Team Space，Personal Space 不回填）

- **新库 `schema.sql`**（直接写入 `CREATE TABLE spaces`，严禁把 `ALTER TABLE` 放入会被每次建连执行的 `sqlite/schema.sql`）：

```sql
-- SQLite: apps/workspace/server/src/db/sqlite/schema.sql (inside CREATE TABLE IF NOT EXISTS spaces)
link_sharing TEXT NOT NULL DEFAULT 'off' CHECK (link_sharing IN ('off', 'viewer', 'editor')),
```

```sql
-- PostgreSQL: apps/workspace/server/src/db/postgres/schema.sql (inside CREATE TABLE spaces)
link_sharing TEXT NOT NULL DEFAULT 'off' CHECK (link_sharing IN ('off', 'viewer', 'editor')),
```

- **历史库升级迁移**（仅在升级步骤中执行）：

```sql
-- SQLite v36-to-v37 migration & PostgreSQL UPGRADES v16 -> v17
ALTER TABLE spaces
  ADD COLUMN link_sharing TEXT NOT NULL DEFAULT 'off'
  CHECK (link_sharing IN ('off', 'viewer', 'editor'));
```

**为何不在 DB 中把 Personal Space 回填为 `'editor'`？**

- 与同表已有的 `proposals`、`landing`、`accept_after_hours` 保持完全一致的存储约定：该列仅作为 Team Space 策略生效，Personal Space 保持默认 `'off'` 而不做历史数据回填；
- 两个后端的 `identity.repository.ts` 各有 4 处创建 Personal Space 的 INSERT（共 8 处），不持久化 Personal 恒定值可避免任何一处开户路径漏写导致新用户个人空间分享静默失效，也无需跨列 Trigger；
- 鉴权 SQL 与 `SpaceView` 统一按 `CASE WHEN space.type = 'personal' THEN 'editor' ELSE space.link_sharing END` 投影 Personal Space 的固定上限 `'editor'`。

#### 变更 2：移除 `node_link_sharing_personal_only_insert` Trigger

```sql
-- SQLite (removed from schema.sql, dropped in v36-to-v37 migration)
DROP TRIGGER IF EXISTS node_link_sharing_personal_only_insert;

-- PostgreSQL (removed from schema.sql, dropped in UPGRADES v16 -> v17)
DROP TRIGGER IF EXISTS node_link_sharing_personal_only_insert ON node_link_sharing;
DROP FUNCTION IF EXISTS node_link_sharing_personal_only_insert();
```

`node_grants_personal_only_insert` Trigger（及 PostgreSQL 对应 Function）保持不变。

### 3.2 Access Resolver SQL 调整要点（SQLite 与 PostgreSQL 对称）

定义空间有效链接上限表达式：

```sql
-- Effective link sharing policy of a space:
-- Personal Space is always 'editor'; Team Space uses space.link_sharing.
CASE WHEN space.type = 'personal' THEN 'editor' ELSE space.link_sharing END
```

在 `nodeAccessQuery` 中：

1. **可见性判定**（保留在 `NOT ownerSuspendedSql(space.owner_user_id)` 内，将 `node_link_sharing` 从 `space.type = 'personal'` 分支提为通用分支）：
   ```sql
   (
     (space.type = 'personal' OR space.link_sharing <> 'off')
     AND EXISTS (
       SELECT 1
       FROM ancestry
       JOIN node_link_sharing AS visible_link_sharing
         ON visible_link_sharing.node_id = ancestry.id
        AND visible_link_sharing.enabled = 1
     )
   )
   ```
2. **按空间上限裁剪 `link_sharing_role`**：
   ```sql
   CASE WHEN space.type = 'personal' THEN 'editor' ELSE space.link_sharing END
   ```
   - `'off'` → `NULL`；
   - `'viewer'` → 若祖先链存在 `enabled = 1` 的行，固定返回 `'viewer'`，否则 `NULL`；
   - `'editor'` → 取祖先链所有 `enabled = 1` 行中的最高角色（`'editor'` 优先于 `'viewer'`）。
3. **`navigation_root_id` 子查询过滤**：
   - `visible_root` 中 `node_link_sharing` 的分支同样加上 `AND (space.type = 'personal' OR space.link_sharing <> 'off')`，避免空间处于 `'off'` 时误取被压制的共享节点作为导航根。
4. **`node_grants` 保持不变**：严格保留在 `space.type = 'personal'` 分支中。

### 3.3 升级路径与 Storage Migration 核对清单

按 `apps/workspace/AGENTS.md` 及现有升级代码路径，以下位置必须同步更新：

1. **SQLite 正常升级（V36 → V37）**：
   - 更新 `sqlite/schema.sql`（`CREATE TABLE spaces` 加列、移除 `node_link_sharing_personal_only_insert`、`PRAGMA user_version = 37`）；
   - 新增 `v36-to-v37` 迁移脚本；
   - 更新 `prepare-current-database.ts`：保留 V36 指纹对 `node_link_sharing_personal_only_insert` **必须存在**的校验；在 V37 指纹中校验该 Trigger **已移除**且 `spaces.link_sharing` 列与约束存在。
2. **SQLite Legacy V0 路径**：
   - 更新 `server/src/db/sqlite/legacy-v0/migrate.ts`：为保留的旧 `spaces` 表手工补 `link_sharing` 列，并更新目标版本断言到 37。
3. **PostgreSQL 升级（V16 → V17）**：
   - 更新 `postgres/schema.sql` 与 `postgres/initialize.ts` 中的 `UPGRADES`（加列、删 Trigger 与 Function、升级版本与结构指纹）。
4. **Storage Migration（离线单向：SQLite + local → PostgreSQL + S3）**：
   - `server/src/storage-migration/product.ts` 对 `spaces` 已通过 `SELECT *` 复制全列，无需手写列映射；
   - 需更新 `server/src/storage-migration/source.ts` 的源库版本与指纹门槛（V36 → V37）、帮助文案、迁移测试夹具与目标库回读断言（验证 Team Space 历史 `editor` 行在 `viewer`/`off` 上限下原样迁移且有效访问一致）。
5. **文档同步**：同步更新 `apps/workspace/docs/data-model.md`、`apps/workspace/docs/application-design.md` 与 `apps/workspace/README.md` 的数据库版本号与模型说明。

---

## 4. HTTP 契约、实时协同与安全边界

### 4.1 Space 契约变更

在 `apps/workspace/contracts/http/schemas/spaces.yaml` 中新增：

```yaml
SpaceLinkSharing:
  type: string
  enum: [off, viewer, editor]
  description: |
    Maximum Link Sharing level allowed for Nodes in this Space.
    Team Spaces default to `off`. Personal Spaces always report `editor` and cannot be changed.
    `off` blocks all Node Link Sharing in the Space without deleting stored rows.
    `viewer` caps effective Link Sharing access at `viewer`.
    `editor` allows both `viewer` and `editor` Link Sharing (anonymous visitors still only read).
```

- `SpaceView` 增加必需字段 `linkSharing: SpaceLinkSharing`（Personal Space 恒报 `'editor'`，Team Space 报存储值）。
- `PatchSpace` 增加可选字段 `linkSharing: SpaceLinkSharing`（Personal Space 返回 `400 INVALID_INPUT`，`field: "linkSharing"`）。
- `CreateTeamSpace` 不暴露 `linkSharing`（始终以 `'off'` 创建）。

### 4.2 Link Sharing 契约变更

- `NodeCapabilities` **保持结构不变**：
  - `capabilities.share`：`spaceType === "personal" ? role === "owner" : role === "owner" || role === "admin"`；
  - Team Space 即使当前 `linkSharing === 'off'`，owner/admin 的 `capabilities.share` 仍为 `true`，便于在分享弹窗中看到禁用原因、跳转空间设置或清理历史节点配置。
- `Permissions` 策略拆分：
  - `requireNodeGrants(node)`：仅 `spaceType === "personal"` 且 `capabilities.share`（Team Space 访问 `/grants` 仍返回 `404`）；
  - `requireLinkSharing(node)`：任意 `spaceType` 且 `capabilities.share`（用于 `GET/PUT /api/nodes/{nodeId}/link-sharing`）。
- `NodeLinkSharing` 响应扩展：
  - 保持现有 `enabled`、`role` 表示**本节点自身存储的配置**；
  - 新增 `spacePolicy: SpaceLinkSharing`（所属空间的有效上限：Personal 恒为 `'editor'`，Team 为 `spaces.link_sharing`）；
  - 新增 `effectiveLinkRole: LinkSharingRole | null`（**包含祖先链继承、经 `spacePolicy` 裁剪后**的实际链接分享角色，不含匿名身份降级与 `publicRead`）。
  - 这样当父目录开了 `editor`、子文档本节点 `enabled = false` 时，UI / CLI / MCP 不会误报“外链已关闭、仅成员可见”，而是能准确提示“当前仍继承父目录链接分享”。
- `PUT /api/nodes/{nodeId}/link-sharing` 写入校验（写事务内读取当前空间上限）：
  - `enabled === false`：始终允许；
  - `enabled === true` 且超出 `spacePolicy`（`spacePolicy === 'off'`，或 `spacePolicy === 'viewer'` 且 `role === 'editor'`）：返回明确的 `403` 应用错误（如独立错误码 `LINK_SHARING_POLICY_EXCEEDED` 或不与“无权管理”混淆的错误码），以便客户端保留准确的拒绝原因，不被重写成“Only the owner can manage Link Sharing”；
  - 通过上限校验后执行 `exposureGuard`。

### 4.3 `exposureGuard` 与确认流

- 在 `server/src/modules/access/exposure.ts` 中新增变体，**统一使用 `role` 字段**（不可用 `level`，以复用现有 `LevelOf` 类型推导与 `widens()` 排名比较，避免 `viewer → editor` 被误判为同级跳过确认）：
  ```ts
  | { readonly kind: "space-link-sharing"; readonly spaceId: string; readonly role: GrantRole }
  ```
- 确认路由：`/confirm/space-link-sharing?space=<spaceId>&role=<viewer|editor>`；
- `workspace_exposure_refusals_total` 指标增加 `space-link-sharing` 序列初始化；
- `workspace.link_sharing` loop metrics 事件增加 `space_type: "personal" | "team"`。

### 4.4 实时协同连接失效（对齐现有多副本边界）

- 修改 Team Space 的 `publicRead`（关闭）或 `linkSharing`（收紧：`editor → viewer/off`、`viewer → off`）时，调用与单节点 Link Sharing 相同的 `invalidateRealtimeNodeAccess()`，立即断开**本副本**上已登记的 Trunk 协同连接；
- **明确边界**：沿用仓库既有架构（见 `apps/workspace/README.md`），其他副本上已建立的连接会保持到断线，但任何副本上的新连接、重连与写入均重新鉴权并立即拒绝。不伪造跨副本强制推送中断的承诺。

---

## 5. 各端交互与实施入口清单

### 5.1 Workspace Browser（Web）

1. **Team Space Settings（本期仅做 Wiki mode，不做 Repository mode Settings）**：
   - 在 Wiki mode 的 Team Space Settings 中新增 Link Sharing 上限选择器（`Off` / `Viewer` / `Editor`），仅 `owner` 和 `admin` 可修改，独立 PATCH `{ linkSharing }` 保存。
2. **节点分享弹窗（`apps/workspace/web/src/features/permissions/share-dialog.tsx` & `packages/workspace-file-browser/src/ShareDialog.tsx`）**：
   - `Team Space` 下隐藏 Direct Grants 区块，不请求 `/grants` 和 `/users/search`；给出轻提示引导前往空间成员管理；
   - 根据 `spacePolicy` 和 `effectiveLinkRole` 清晰展示状态：
     - `spacePolicy === 'off'`：说明空间已关闭链接分享（附空间 Settings 跳转），禁用开启，允许关闭残留行；
     - `spacePolicy === 'viewer'`：禁用 `editor` 选项，若历史存的是 `editor` 则提示“受空间策略限制当前仅生效为只读”；
     - 若本节点 `enabled === false` 但 `effectiveLinkRole !== null`：提示“当前正继承上级文件夹的链接分享权限”；
   - 保留沉浸视图链接切换与 HTML View `SourceSheets` 告警。
3. **浏览器人工确认页（`confirm-request.ts` & `confirm-page.tsx`）**：
   - 复用 `/confirm/link-sharing`，补充空间名称、`effectiveLinkRole` 继承提示，并在 Team Space 文件夹/父节点场景下显式说明“空间内编辑者后续新建或移入的文件也将继承该链接权限”；
   - 新增 `/confirm/space-link-sharing?space=<spaceId>&role=<viewer|editor>` 面板，展示当前与目标策略差异，并说明放宽后空间内此前曾开启的节点外链可能恢复生效。

### 5.2 Client Core / CLI / MCP / Space Plugin

- **`packages/client-core`**：
  - 移除 `share.ts` 的 `teamSpaceRefusal`；
  - 保留服务端区分“角色无权管理”与“超出空间策略上限”的错误原因（不再把所有 `FORBIDDEN` 一律重写为“Only the owner...”）；
  - `describeAccess` 综合 `effectiveLinkRole` 与 `spacePolicy` 描述真实生效状态（不把继承仍生效的子文档误报为“仅仓库成员可见”）；
  - `space.ts` 的 `SpaceView`、`updateSpace` 与共享 `repoEditPatch` 增加 `linkSharing`。
- **`apps/cli`（`uvw`）**：
  - `uvw share <target> [--link off|viewer|editor]` 自动支持 Team Space 节点；
  - `apps/cli/src/features/repo/command.ts` 的 `REPO_JSON_FIELDS` 白名单、`repo view` 文本输出与 `repo edit --link-sharing <off|viewer|editor>` 同步加入 `linkSharing`。
- **`apps/mcp`**：
  - 更新 `share` 工具描述、`repo_view`（`tools/core/repo-view.ts`）输出 schema 与 `repo_edit`（`tools/admin/repo-edit.ts`）输入 schema。
- **`apps/space-plugin`**：
  - 本期不做改动，留作后续独立跟进项（已知现状：`apps/space-plugin/src/workspace.ts` 的 Team 节点分享分支目前仅展示成员、不读取 link sharing）。

---

## 6. 与后续“跨空间 Move（Personal → Team）”的衔接

1. **不断链**：`node_link_sharing` 绑定稳定 `node_id` 且无 Personal-only Trigger，Move 后节点 ID 不变。
2. **上限自动兜底**：Personal 文档 Move 到 Team Space 时，目标空间的 `spaces.link_sharing` 自动决定其生效上限（原样生效 / 降级 `viewer` / 压制失效），Move 确认弹窗据此给出明确提示。
3. **非目标隔离**：Personal Space 的 `node_grants` 在 Move 到 Team Space 时显式清理；父目录继承的 Link Sharing 随父节点变更自然失效。

---

## 7. 验证计划（实施阶段）

1. **数据库与迁移**：
   - SQLite 三个独立路径：**全新建库 + 二次重启**、**Legacy V0 直升 V37**、**V36 升级 V37**；并通过 `verify-db-migration` 全矩阵（含 V36 保留旧 Trigger 校验与 V37 确认旧 Trigger 已移除）；
   - PostgreSQL：`pnpm --filter @univerjs/univer-workspace test:postgres`（v16 → v17 升级与指纹校验）；
   - Storage Migration（SQLite V37 → PostgreSQL V17）：覆盖 Team Space 历史 `editor` 行在 `viewer`/`off` 上限下的原样迁移与有效访问一致性。
2. **服务端安全与权限集成测试**：
   - 完整角色矩阵（含未认领 agent 拥有 Team Space 时可读/缩权、不可放宽）；
   - Ceiling 裁剪与祖先继承（`off / viewer / editor` 切换、子文档 `enabled=false` 但父目录 `enabled=true` 时 `effectiveLinkRole` 准确返回）；
   - `exposureGuard`：`spaces.link_sharing` 的 `off → viewer`、`off → editor`、`viewer → editor` 均触发确认（防止 `viewer → editor` 漏检），收紧直接通过；同时放宽 `publicRead` 与 `linkSharing` 时事务原子回滚；
   - 目录与成员隔离：非成员通过私有 Team Space 子节点链接访问时，`navigationRootNodeId` 截断、`GET /api/spaces/{spaceId}` 返回 404、**Unit 协作者接口不返回私有 Team Space 成员名单**（覆盖匿名与登录外链读者）；
   - `landing = 'checks'` 防绕过：已认领非成员 agent 持有私有 Team Space 节点的 `editor` 链接时，**编辑器只读、changeset 拒绝、Blob 替换拒绝、User Worktree 合并拒绝**；
   - 同空间移动：Team `editor` 向已共享文件夹新建/移入文件自动继承链接权限；将文件移出共享文件夹（外链缩权）时触发 `invalidateRealtimeNodeAccess()`；
   - 实时协同：本副本收紧 `spaces.link_sharing` 触发 `invalidateRealtimeNodeAccess()`，新连接/重连/写入被拒；
   - `node_grants` 仍严格禁止 Team Space。
3. **契约与端到端**：
   - `pnpm --filter @univerjs/univer-workspace api:verify`；
   - `pnpm verify`；
   - `verify-uvw` 端到端覆盖 Web Wiki mode（Space Settings 切换策略、ShareDialog、`SourceSheets` 告警、匿名打开与面包屑隔离、`/confirm/space-link-sharing`）、`uvw share` / `uvw repo view` / `uvw repo edit`、MCP `share` / `repo_view` / `repo_edit`。
