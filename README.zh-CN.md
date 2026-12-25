<div align="center">

<h1>OfficeLab</h1>

<p><strong>面向电子表格、文档与演示文稿的 GitHub，让 AI Agent 通过 Pull Request 参与协同办公。</strong></p>

<p>
  <a href="README.md">English</a> · 简体中文
</p>

<p>
  <a href="https://officelab.univer.ai">在线体验</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#连接-ai-助手mcp">MCP 接入</a> ·
  <a href="apps/cli/README.md">CLI 文档</a> ·
  <a href="apps/workspace/README.zh-CN.md">私有部署</a> ·
  <a href="#社区与交流群">社区与交流群</a>
</p>

<p>
  <a href="https://github.com/dream-num/officelab/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License Apache-2.0"></a>
  <a href="https://www.npmjs.com/package/officelab-cli"><img src="https://img.shields.io/npm/v/officelab-cli?label=officelab%20cli" alt="officelab CLI npm version"></a>
  <a href="https://officelab.univer.ai/mcp"><img src="https://img.shields.io/badge/MCP-officelab.univer.ai%2Fmcp-black" alt="MCP Endpoint"></a>
  <a href="https://discord.gg/z3NKNT6D2f"><img src="https://img.shields.io/badge/Discord-Join-5865F2?logo=discord&logoColor=white" alt="Discord"></a>
</p>

<br />

<img src="docs/images/officelab/home.png" width="840" alt="OfficeLab Home 总览页，展示仓库列表、浏览器内 Agent 任务入口、AI 起草的 Pull Request 以及 CLI 与 MCP 接入配置" />

</div>

---

> [!NOTE]
> 寻找原 **Univer Workspace** 仓库？改名前的完整快照已以只读状态归档在 [`archive/univer-workspace`](https://github.com/dream-num/officelab/tree/archive/univer-workspace) 分支。

大多数 AI 办公流程会在两个极端里失效。要么 Agent 在聊天窗口里导出静态的 `.xlsx` 和 `.pptx` 文件，发出去那一刻就与数据源脱节；要么 Agent 直接覆盖共享文档，中间没有任何审阅关卡。

OfficeLab 是基于 [Univer](https://github.com/dream-num/univer) 构建的开源协同办公工作空间。团队用类似 GitHub 仓库的方式管理 Sheet、Doc、Slide、Base、Board 和实时 HTML 页面。AI Agent 通过 MCP 或 `officelab` CLI 接入，在真实公式与文档引擎驱动的隔离 Worktree 中完成修改，并提交 Pull Request 供人工查看结构化差异后再合入。

## Agent 协作闭环如何运转

```mermaid
flowchart LR
    Human(["人或 Issue"]) -->|"交办任务"| Agent["AI Agent (MCP 或 officelab CLI)"]
    Agent -->|"1. 打开 Worktree PR"| WT["隔离 Worktree"]
    WT -->|"2. 执行 Facade API 并渲染"| Verify["读回数据与 PNG 或 PDF"]
    Verify -->|"3. 标记 Ready 或交接"| Review["并排结构化 Diff 审阅"]
    Review -->|"4. 合入主线"| Trunk["正式 Sheet、Doc、Slide 或实时 HTML 页面"]
```

1. **隔离草稿。** 每项任务都在仓库的 Worktree Pull Request 中进行。对 Sheet、Doc、Slide、Base 和 Board 的修改在合入前不会污染主线版本。
2. **真实执行与自检。** Agent 直接调用 Univer Facade API 重算公式，使用 `outline`、`read`、`find` 读回表格区域，编译 Markdown、Typst 和 SVG，并输出 PNG 或 PDF 校验版式后再交接。
3. **人在关键边界决策。** 审阅者并排查看结构化差异，按需继续编辑草稿，并决定合入或丢弃。公开分享、修改仓库可见性以及认领临时访客 Agent，均要求在浏览器交互会话中由人确认。
4. **交付活页面而非死导出。** Agent 可基于表格发布 `.univer.html` 实时页面。底稿单元格一旦更新，所有打开的看板与页面会立即同步刷新。

## 核心能力

| 能力                     | OfficeLab 的实现方式                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| **面向办公文件的仓库**   | 在个人或团队仓库中统一管理电子表格、文档、演示文稿、Markdown 与上传文件，内置 Issues、Pull requests、Pages 与角色权限控制。 |
| **结构化 Pull Request**  | 每个 Agent 任务都在独立 Worktree 中完成。审阅者在合入正式版本前，可以逐元素并排对比单元格、文本与幻灯片的真实差异。         |
| **实时 HTML View**       | 将任意电子表格变成交互式看板、汇报页或公开小应用。页面直接绑定底稿单元格，不复制静态数据，编辑权限者的改动实时写回源表。    |
| **免账号访客 Agent**     | AI Agent 无需先注册账号即可在临时空间创建文件，并返回一个 7 天有效的交接链接。你打开链接直接查看实时成果，一键认领归属。    |
| **完整 Office 兼容能力** | 依托 Univer 公式引擎与服务端转换能力，支持 XLSX、DOCX、PPTX、CSV、PDF 导入导出，以及 Markdown、Typst 与可编辑 SVG 编译。    |

---

## 真实界面一览

### 用结构化 Diff 审阅 AI 修改

Agent 不会静默覆盖正式文档。每次修改都会进入 Pull Request，你可以将正式版本与 AI 改动逐项并排对比，再决定合入、继续编辑或丢弃。

<p align="center">
  <img src="docs/images/officelab/pr-compare.png" width="840" alt="OfficeLab 并排结构化 Pull Request 对比界面，左侧为正式版本 r5，右侧为 AI 改动 r6" />
</p>

### 基于电子表格的 Mini App · [观看演示](https://youtu.be/4PBVltY_WEc)

- Agent 可以生成基于电子表格的 Mini App，例如决策看板、交互式报告和业务看板。
- 网页上的指标、图表和控件通过 [univerkit](https://github.com/dream-num/univerkit) 直接绑定到 Sheet 单元格，支持实时读取、写入和协同更新，不复制静态数据。
- 无编辑权限的公开访客也可以在浏览器本地试算，不会改动原始数据。查看 [HTML View 画廊与原理](docs/html-view-showcase.zh-CN.md) 了解 10 种内置风格与实时同步示例。

<p align="center">
  <a href="https://youtu.be/4PBVltY_WEc">
    <img src="docs/images/workspace-mini-app.png" width="840" alt="基于电子表格的 Mini App 与其关联表格并排显示，指标、图表和控件绑定到单元格，点击观看演示视频" />
  </a>
</p>

<p align="center">
  <img src="docs/images/officelab/html-view-dashboard.png" width="840" alt="绑定 10 个实时表格组件的门店经营看板，包含关键指标卡片、门店排行榜与区域贡献条" />
</p>

### 仓库、任务与在线协同编辑器融为一体

每个仓库将文件树、内联 Pull Request 状态标记，以及 Sheet、Doc、Slide、Base、Board 原生协同编辑器统一在同一个界面里。

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/officelab/repo-overview.png" alt="仓库总览页，包含 Code、Issues、Pull requests、Agents、Pages 与 Settings 标签页以及文件夹内联 PR 标记" />
      <p align="center"><sub>仓库视图与内联 Pull Request 状态标记</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/officelab/sheet-editor.png" alt="协同电子表格编辑器，包含公式栏、编辑历史与一键 Make a page 按钮" />
      <p align="center"><sub>协同电子表格编辑器与一键生成页面入口</sub></p>
    </td>
  </tr>
</table>

---

## 快速开始

### 连接 AI 助手（MCP）

在 Claude Code、Codex、Cursor 或任意支持 Streamable HTTP 的 MCP 客户端中添加托管地址：

```text
https://officelab.univer.ai/mcp
```

常用客户端的一行配置命令：

```bash
# Claude Code
claude mcp add --transport http univer-workspace https://officelab.univer.ai/mcp

# Codex
codex mcp add univer-workspace --url https://officelab.univer.ai/mcp
```

在连接页登录你的账号完成授权，或点击 **Try without signing in** 启动免账号访客 Agent，待其完成文件创建后通过交接链接查看并认领。完整的 OAuth 与客户端授权说明见[AI Agent 登录机制](docs/agent-sign-in.zh-CN.md)。

### 为终端 Agent 安装 `officelab` CLI

让终端里的 Coding Agent 直接操作仓库、Issue、Pull Request、公式计算、页面渲染与 Office 转换：

```bash
npm install --global officelab-cli@latest
npx skills add dream-num/officelab --skill officelab-cli -g
```

使用浏览器确认码登录（Agent 不接触密码），或以访客 Agent 启动：

```bash
officelab auth login    # 浏览器确认授权，访问你的仓库
officelab auth guest    # 免账号临时空间，生成可认领的交接链接
```

### 本地自托管运行

环境要求：Node.js 24 及以上版本、pnpm 11。

```bash
git clone https://github.com/dream-num/officelab.git
cd officelab
pnpm install
cp apps/workspace/.env.example apps/workspace/.env
```

在两个终端中分别启动后端服务（`http://127.0.0.1:3020`）与 Web 前端（`http://127.0.0.1:5173`）：

```bash
pnpm workspace:dev:server
pnpm workspace:dev:web
```

默认使用 SQLite 和 `.data/` 本地文件存储。如需配置 PostgreSQL、S3、Docker 与生产环境部署，请参阅 [Workspace 部署指南](apps/workspace/README.zh-CN.md) 与 [配置文档](apps/workspace/docs/configuration.zh-CN.md)。

---

## 仓库目录结构

| 路径                             | 职责                                                               |
| -------------------------------- | ------------------------------------------------------------------ |
| `apps/workspace`                 | Web 应用、产品 HTTP API、协同服务与数据库迁移                      |
| `apps/cli`                       | `officelab-cli`（`officelab`）命令行程序及版本匹配的 Agent Skills  |
| `apps/mcp`                       | Streamable HTTP MCP 网关、无头执行器池与 Chromium 渲染服务         |
| `apps/metrics-api`               | 只读查询 Workspace 产品库与协同库的指标 API                        |
| `packages/client-core`           | 共享 HTTP 客户端、认证协议与基于 Worker 的内容运行时               |
| `packages/workspace-html-viewer` | 沙箱化 HTML View 宿主与实时表格数据绑定生命周期                    |

## 延伸阅读

- [Agent 交接与协作示例](docs/agent-handoff-showcase.zh-CN.md)：访客 Agent、交接认领链接、Remix 复制与 Pull Request 审阅流程。
- [HTML View 画廊与原理](docs/html-view-showcase.zh-CN.md)：10 套内置风格、实时表格双向绑定与访客试算模式。
- [系统架构](apps/workspace/docs/architecture.md)：产品数据、协同 OT 与对象存储的边界划分。
- [Workspace CLI 参考](apps/cli/README.md)：完整的 `repo`、`issue`、`pr` 与内容命令说明。

## 社区与交流群

加入 [Discord](https://discord.gg/z3NKNT6D2f) 参与讨论，关注 [X](https://twitter.com/univerhq) 或 [YouTube](https://www.youtube.com/@dreamNum) 获取版本动态与演示，也可以扫码加入 OfficeLab 交流群。

<p>
  <img src="docs/images/officelab/group-qrcode.png" width="220" alt="OfficeLab 交流群二维码" />
</p>

## 许可证

OfficeLab 源码基于 [Apache-2.0](LICENSE) 协议开源。OfficeLab 内嵌的 Univer Office SDK 专有组件适用 [Univer Office SDK 指定产品免费许可证](https://univer.ai/legal/free-license-designated-products/)。
