# Univer Workspace Metrics API

`apps/metrics-api` 是查询 Univer Workspace 数据库的只读指标服务。它通过
`/metrics-api/...` 返回按 UTC 天分组的时间序列，供内部看板或报表使用。服务只执行
`SELECT` 查询，不运行业务迁移，也不启动 Workspace 的其他模块。文件创建和用户注册来自产品库，
Univer 文件内容编辑来自协同库。

## API

所有端点只接受 `GET`，成功响应为 JSON。

| 端点                                                   | 说明                 |
| ------------------------------------------------------ | -------------------- |
| `GET /metrics-api`                                     | 列出可用指标和端点   |
| `GET /metrics-api/health`                              | 检查服务与数据库连接 |
| `GET /metrics-api/users/registrations?from=...&to=...` | 每天注册的用户数     |
| `GET /metrics-api/documents/created?from=...&to=...`   | 每天新建的文档数     |
| `GET /metrics-api/users/activation?from=...&to=...`    | 每天新用户的激活率   |

`from` 和 `to` 必填，区间为左闭右开 `[from, to)`。每个值可以是：

- Unix 毫秒时间戳；
- 带 `Z` 或时区偏移的 ISO 8601 时间；
- `YYYY-MM-DD` UTC 日期。`from` 从该日 `00:00:00Z` 开始，`to` 包含该日，
  所以 `to=2026-01-02` 的右边界是 `2026-01-03T00:00:00Z`。

时间按 UTC 日历日分组；响应会为区间内每一天返回一个桶，没有数据的日期补 `0`。
`users.registrations` 只统计 `users.kind = 'human'` 的用户；
`documents.created` 统计 `resources` 表中的每一行，包括上传的 Blob 文件。
纯文件夹 Node 没有 Resource，因此不计入文档数。

### 新用户激活率

`users.activation` 按注册日给出新用户队列：

- 新用户：`users.kind = 'human'` 且 `created_at` 在注册日内的用户；
- 新建文件：`resources` 创建者（`nodes.created_by`），以及在 Worktree 中新建的
  `worktree_node_intents`；
- 编辑文件：已完成的 `replace_blob_content` Operation、协同库
  `collaboration_history_records` 中的主干编辑（`start_revision > 1`），以及
  `collaboration_worktree_changesets` 中的草稿编辑；
- 评论和创建纯文件夹不算激活。

`windowDays` 可选，默认 `1`（注册当天 UTC 日内激活），范围为 `1` 到 `365`。
激活窗口从用户注册时间开始，到注册 UTC 日之后第 `windowDays` 天的 `00:00:00Z` 结束。
端点返回每天的新用户数、已激活用户数和 `activationRate`（0 到 1，没有新用户时为 `null`）。
查询时间范围决定注册日队列，队列的激活窗口可以延伸到 `to` 之后。

响应示例：

```json
{
  "metric": "users.activation",
  "from": "2026-01-01T00:00:00.000Z",
  "to": "2026-01-03T00:00:00.000Z",
  "timezone": "UTC",
  "windowDays": 7,
  "summary": {
    "newUsers": 10,
    "activatedUsers": 4,
    "activationRate": 0.4
  },
  "buckets": [
    {
      "date": "2026-01-01",
      "newUsers": 10,
      "activatedUsers": 4,
      "activationRate": 0.4
    }
  ]
}
```

计数类指标的响应示例：

```json
{
  "metric": "users.registrations",
  "from": "2026-01-01T00:00:00.000Z",
  "to": "2026-01-03T00:00:00.000Z",
  "timezone": "UTC",
  "total": 2,
  "buckets": [
    { "date": "2026-01-01", "count": 1 },
    { "date": "2026-01-02", "count": 1 }
  ]
}
```

## 暂未提供的分享指标

以下指标不能从当前数据库还原：

- 分享带来的注册用户数：注册来源只写入现有的 Prometheus counter 和 `workspace.signup`
  日志，没有落库到 `users` 或单独的归因表；
- 分享文件数：`node_link_sharing` 只保存每个 Node 的当前设置和首次创建时间，没有开启、
  关闭和重新开启的历史，无法按天还原准确的分享操作；
- 分享页面的访问人数：分享页访问只写入 Prometheus counter 和 `workspace.share_page`
  日志，且没有访客身份，无法区分独立访客，也会包含链接预览爬虫；
- 分享注册转化率：依赖分享注册用户数和分享页面访问人数，因此同样无法从数据库计算。

要做这些指标，需要 Workspace 先持久化归因和分享事件；仅凭当前表只能给出近似值或当前快照。

## 配置

| 变量                          | 默认值                                                    | 说明                                                                                       |
| ----------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `HOST`                        | `127.0.0.1`                                               | 监听地址                                                                                   |
| `PORT`                        | `3030`                                                    | 监听端口                                                                                   |
| `LOG_LEVEL`                   | `info`                                                    | Pino 日志级别                                                                              |
| `METRICS_API_TOKEN`           | 未设置                                                    | 设置后所有 `/metrics-api` 请求必须携带 `Authorization: Bearer <token>`；令牌至少 32 个字符 |
| `DATABASE_PROVIDER`           | `sqlite`                                                  | `sqlite` 或 `postgres`                                                                     |
| `DATABASE_FILE`               | `.data/univer-workspace.sqlite`                           | SQLite 产品数据库文件，路径相对于进程工作目录                                              |
| `COLLABORATION_DATABASE_FILE` | 与 `DATABASE_FILE` 同目录的 `univer-collaboration.sqlite` | SQLite 协同数据库文件                                                                      |
| `DATABASE_URL`                | 未设置                                                    | `DATABASE_PROVIDER=postgres` 时的 PostgreSQL 连接 URL                                      |

服务以只读模式打开 SQLite，也只发送查询语句。部署时仍应使用只读数据库账号或只读网络权限。
PostgreSQL 的产品库和协同库在同一个数据库中，激活率会读取 `collaboration` schema。
生产环境应设置 `METRICS_API_TOKEN`，或用网络策略限制访问。
启动时连接数据库失败会每秒重试一次，最多尝试 5 次；仍然失败则启动失败退出。

## 本地运行

在仓库根目录安装依赖后，将 `DATABASE_FILE` 指向 Workspace 的数据文件。通过
`pnpm --filter` 启动时工作目录是 `apps/metrics-api`，因此使用
`../workspace/.data/univer-workspace.sqlite`。协同库默认使用同目录下的
`univer-collaboration.sqlite`：

```bash
DATABASE_FILE="$PWD/apps/workspace/.data/univer-workspace.sqlite" \
  pnpm --filter @univerjs/univer-workspace-metrics-api dev
```

也可以把 [`apps/metrics-api/.env.example`](.env.example) 复制为
`apps/metrics-api/.env`。

```bash
curl 'http://127.0.0.1:3030/metrics-api/users/registrations?from=2026-01-01&to=2026-01-31'
curl 'http://127.0.0.1:3030/metrics-api/documents/created?from=2026-01-01&to=2026-01-31'
curl 'http://127.0.0.1:3030/metrics-api/users/activation?from=2026-01-01&to=2026-01-31&windowDays=7'
```

## 镜像

CI 的 `Deploy Workspace` 工作流在 `BuildDockerImage` 任务中构建并推送
`colla-workspace-metrics-api` 镜像，标签与 Workspace 镜像一致。该步骤只推送镜像，不触发
Metrics API 的 Helm 部署。

```bash
docker build -f apps/metrics-api/Dockerfile -t univer-workspace-metrics-api .
```

使用 SQLite 时，把 Workspace 的数据目录挂载进容器，并指定数据库文件。协同库默认从产品库
所在目录查找：

```bash
docker run --rm -p 3030:3030 \
  -v "$PWD/apps/workspace/.data:/data" \
  -e DATABASE_FILE=/data/univer-workspace.sqlite \
  -e METRICS_API_TOKEN="$METRICS_API_TOKEN" \
  univer-workspace-metrics-api
```

使用 PostgreSQL 时：

```bash
docker run --rm -p 3030:3030 \
  -e DATABASE_PROVIDER=postgres \
  -e DATABASE_URL='postgresql://workspace@db/workspace' \
  -e METRICS_API_TOKEN="$METRICS_API_TOKEN" \
  univer-workspace-metrics-api
```

SQLite 数据库处于 WAL 模式时，执行查询还需要能读取与它同目录的 `-wal` 和 `-shm` 文件。
