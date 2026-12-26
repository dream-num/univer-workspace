# Code Review 试点方案设计

> 状态：已在 PR #752 完成单仓基线落地（默认 `observe` 模式）。文中标注为“规划”的 2 周灰度切换、Branch Ruleset 强门禁、L0 文档自动合入与多仓库推广尚未上线，不属于当前仓库现状。日期 2026-12-25。
>
> 适用仓库：`dream-num/officelab`（公开仓库，默认分支 `main`）。
>
> 约束前提：不锁定 Coding Agent（兼容 Claude Code、Codex、Antigravity、Pi 等），基于原生 GitHub 能力（Actions、Rulesets、CODEOWNERS、Check Runs），不使用 GitHub Copilot。

## 1. 目标与已拍板的设计决策

本方案面向 5 至 10 人核心研发团队，在 AI 辅助开发普及后解决三类高频问题：AI PR 吞吐升高导致的评审过载、隐蔽架构与数据边界回归（含测试被静默削弱或未经实测提 PR），以及评审等待拉长交付周期。

以下核心决策已确认并直接驱动当前实现：

| 决策维度                   | 已确认方案                                                                                                                                                                                 | 依据                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| 试点范围                   | 先在 `dream-num/officelab` 单仓跑通完整闭环，暂不抽离跨仓库 Reusable Workflow；试点稳定后再向组织内其他仓库推广                                                                            | 降低试点初期协同成本，先用真实 PR 数据验证信噪比与团队节奏                                             |
| 内环（本地自审）           | 不锁定 Coding Agent，复用成员已有订阅；通过仓库内统一的 `CODE_REVIEW.md`、`AGENTS.md` 与 `.agents/skills/review-pr/SKILL.md` 标准化本地干净上下文审查                                      | 在提 PR 前消化低级缺陷，避免把噪音带到 PR 评论区，且零额外工具费                                       |
| 外环（CI AI 审查）         | 自研轻量 GitHub Action 编排单路只读 Pi（`@earendil-works/pi-coding-agent@1.8.0`），不做双模型并行；初期配置高性价比快模型                                                                  | 运维面最简、延迟低（单次上限 8 分钟）、不绑定第三方 SaaS，完全掌控 Prompt 与状态机                     |
| 公开仓运行路径与 Fork 安全 | 全部运行在 GitHub 托管 `ubuntu-latest` 上，使用独立月限额 BYOL API Key；同仓成员非 Draft PR 自动触发，外部 Fork PR 零密钥运行基础 CI，仅维护者评论 `/review` 后触发只读审查                | 公开仓绝不暴露自托管 Runner 或高权限密钥，且审查流程绝不执行 PR 内代码                                 |
| 阻断演进（规划）           | 先以 `REVIEW_ENFORCE_MODE=observe` 运行 2 周，通过 PR 评论、Job Summary 与 JSON 工件评估误报率；误报率低于 10% 后再切换为 `enforce` 并加入 Required Check                                  | 用实测数据建立信任，再启用硬阻断；切 `enforce` 后仅 `P0`/`P1` 阻断，`P2` 与 `Nit`（上限 5 条）永不阻断 |
| 防测试削弱与 PR 体积       | 由零依赖确定性脚本 `scripts/pr-guard.mjs` 自动检测测试削弱、高危路径、依赖边界违规与 PR 有效行数；`>500` 行要求 `Reading Guide`，`>1000` 行升格 L2                                         | 用确定性规则兜底测试削弱与已知架构红线，且所有修复由作者本地完成，CI 不自动推送 Commit                 |
| PR 协作语言与上下文        | PR 标题与正文使用英文便于开源协作，附带 `## Context`（需求背景与 human decisions in the loop）与包含 `/verify-uvw` 的 `## Verification Evidence`；可选评审说明保持作者当前语言，不写死中文 | 兼顾开源社区可读性与核心评审者决策透明度，确保代码审查前已完成实证验证                                 |

## 2. 现状基线与补齐的缺口

`dream-num/officelab` 已有较强的工程基础：根级与 5 个子目录 `AGENTS.md` 明确了产品库与协同库边界、多副本无内存状态约束、HTML View 实时读取规则及 React 19 / React 18 隔离；`.github/workflows/agents-md.yml` 自动校验路径引用；`.github/workflows/ci.yml` 已在 `ubuntu-latest` 跑通 6 阶段 `scripts/verify.mjs` 矩阵与 PostgreSQL 17 测试；本地已有 `verify-db-migration` 与 `verify-uvw` 技能。

本次试点补齐了 5 处缺口：

1. 独立审查契约 `CODE_REVIEW.md`，固化 P0 至 P2 与 Nit 严重度、禁止误报范围与增量复审状态机。
2. 跨 Agent 本地自审技能 `.agents/skills/review-pr/SKILL.md`（同步建立 `.claude/skills/review-pr` 相对软链）。
3. 路径级所有权 `.github/CODEOWNERS`（仅覆盖高危路径，不设全局 `*`）与结构化 `.github/pull_request_template.md`。
4. 消除 `.github/workflows/ci.yml` 的 Required Status Check 挂起陷阱：顶层 `paths-ignore` 会导致纯文档 PR 跳过整个工作流、使 Ruleset 必需检查永久 `Pending`，现已改为任务级 `changes` 检测加必需汇总任务 `CI Required Gate`。
5. 新增确定性守护 `.github/workflows/pr-guard.yml` 与单路只读 AI 审查 `.github/workflows/ai-code-review.yml`。

## 3. 双环三层架构

```mermaid
flowchart TD
    subgraph INNER["内环：Author 本地侧（不锁定 Coding Agent）"]
        I1["1. 编码与本地验证\nnode scripts/verify.mjs --stage static\n按需运行 /verify-uvw 与 verify-db-migration"]
        I2["2. 干净上下文只读自审\n加载 .agents/skills/review-pr/SKILL.md\n对照 AGENTS.md 与 CODE_REVIEW.md 消化问题"]
        I3["3. 提交 PR\n填写 Summary、Context（背景与人工决策点）\nVerification Evidence（含 /verify-uvw）与 Reading Guide"]
        I1 --> I2 --> I3
    end

    subgraph OUTER["外环：GitHub Actions（ubuntu-latest）"]
        O1["Gate 1: ci.yml + agents-md.yml + lint-workflows.yml\n统一收敛到必需检查 CI Required Gate（纯文档 PR 自动通过）"]
        O2["Gate 2: pr-guard.yml（scripts/pr-guard.mjs）\n统计有效行数 size:S 到 size:XL，判定 L0/L1/L2\n拦截 React 18 跨界依赖，标记测试削弱与缺失验证证据"]
        O3{"Fork 安全分流"}
        O3A["同仓成员非 Draft PR\npull_request 自动触发"]
        O3B["外部 Fork PR\npull_request 不带密钥仅跑基础 CI\n维护者评论 /review 后触发"]
        O4["Gate 3: ai-code-review.yml（scripts/ai-review/run-review.mjs）\n从 origin/main 检出可信脚本与规则到 trusted-base\n将 PR 代码只读检出到 $RUNNER_TEMP/pr-worktree\n调用只读 Pi（read,grep,find,ls）输出评论、摘要与 JSON 指标"]
        O3 --> O3A --> O4
        O3 --> O3B --> O4
    end

    subgraph GOV["合并治理：Branch Ruleset（main）与 CODEOWNERS（规划）"]
        G0["L0（纯文档，排除 AGENTS.md 与 CODE_REVIEW.md）\nObserve 达标后可评估自动合入并定期抽检"]
        G1["L1（常规变更，有效行数 <= 1000 且无高危触发）\n1 名非作者队友审批，推送新 Commit 自动重置旧审批"]
        G2["L2（高危路径、测试削弱或 >1000 有效行）\nCODEOWNERS 审批加显式运行时实证"]
    end

    I3 --> O1
    I3 --> O2
    I3 --> O3
    O1 --> G0
    O2 --> G1
    O4 --> G2
    G1 -. "作者本地修复，CI 不自动推送 Commit" .-> I1
    G2 -. "作者本地修复，CI 不自动推送 Commit" .-> I1
```

## 4. 已落地的仓库交付物清单

| 路径                                                                                                                                      | 职责                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CODE_REVIEW.md`                                                                                                                          | 人类与 AI 共享的审查契约，定义 P0/P1 阻断类目、P2/Nit 降噪规则、增量复审状态机与 L0/L1/L2 风险分层                                                                                          |
| `.agents/skills/review-pr/SKILL.md`、`.claude/skills/review-pr`                                                                           | 跨 Coding Agent 的本地干净上下文只读自审技能                                                                                                                                                |
| `.github/CODEOWNERS`                                                                                                                      | 仅锁定治理文件、`.agents/` 技能目录与核心高危目录归属 `@dream-num/engineering`，省略全局 `*` 并在末尾排除子目录内的 L0 纯文档（`**/AGENTS.md` 置于排除规则之后以保留嵌套 `AGENTS.md` 归属） |
| `.github/pull_request_template.md`                                                                                                        | 英文 PR 模板，包含 `## Summary`、`## Context`（需求背景与 human decisions in the loop）、`## Verification Evidence`（显式包含 `/verify-uvw`）与 `## Reading Guide`                          |
| `.github/workflows/ci.yml`、`scripts/ci-docs-only.mjs`、`scripts/ci-docs-only.test.mjs`                                                   | 将顶层 `paths-ignore` 改为任务级纯文档判定，输出稳定必需检查 `CI Required Gate`                                                                                                             |
| `.github/workflows/pr-guard.yml`、`scripts/pr-guard.mjs`、`scripts/pr-guard.test.mjs`                                                     | 零依赖 Node 24 确定性 PR 守卫，覆盖有效行数分档、测试削弱检测、高危路径升格、验证证据检查及 React 19 / `@deepseek-ai/*` 边界硬拦截                                                          |
| `.github/workflows/ai-code-review.yml`、`scripts/ai-review/lib.mjs`、`scripts/ai-review/run-review.mjs`、`scripts/ai-review/lib.test.mjs` | 单路只读 Pi AI 审查工作流、纯逻辑解析库、执行入口与单元测试                                                                                                                                 |
| `package.json`、`.gitignore`                                                                                                              | 将 3 个新增测试套件注册到 `test:ci`，并忽略本地 `.review-metrics/` 输出目录                                                                                                                 |

## 5. 关键实现机制与安全边界

### 5.1 `ci.yml` 纯文档跳过与必需门禁

`scripts/ci-docs-only.mjs` 使用 `git diff --name-only -z --end-of-options <base>...<head> --` 提取变更路径，并分别导出两套规则：

- `DOCS_ONLY_PATTERNS`：控制重型 `verify` 矩阵和 `postgres` 任务是否跳过（含 `docs/**`、`README*.md`、`**/AGENTS.md`、`CODE_REVIEW.md` 等）。
- `L0_PURE_DOCS_PATTERNS` 与 `L0_EXCLUDED_PATTERNS`：供 `pr-guard.mjs` 判定 `L0` 风险等级，明确排除 `AGENTS.md`、`**/AGENTS.md`、`CODE_REVIEW.md` 与 `DREAMNUM.md`，防止治理规则被当成普通文档放行。

末尾聚合任务 `CI Required Gate` 使用 `if: always()` 永远运行，纯文档 PR 直接退出 `0`，代码 PR 要求 `verify` 与 `postgres` 同时成功。

### 5.2 `pr-guard.mjs` 确定性规则

`scripts/pr-guard.mjs` 不依赖外部包，也不访问 LLM 密钥，对同仓 PR 与外部 Fork PR 均安全运行：

- **有效行数分档**：排除 `pnpm-lock.yaml`、`*.snap`、`dist/**`、`generated/**` 后计算增删行数，映射到 `size:S`（<=200）、`size:M`（<=500）、`size:L`（<=1000）与 `size:XL`（>1000）。超过 500 行且缺失非注释 `## Reading Guide` 时发出告警；超过 1000 行自动升格 `L2` 并加 `risk:high`。
- **测试削弱检测**：扫描 `**/*.test.*` 与 `**/*.spec.*`，捕获删除测试文件、新增 `.skip(` / `.only(` / `test.fixme(` / `@ts-ignore` / `@ts-expect-error` / `eslint-disable`，以及单文件内断言调用（`expect(`、`assert(...)`）净减少 >= 2，命中后自动打标 `risk:test-weakened` 与 `risk:high`。
- **架构红线硬拦截**：在 `apps/workspace/web/**` 与 `apps/workspace/package.json`（排除 `*.md`）的新增行中检测到 `@deepseek-ai/*` 时直接退出非零阻断合并。
- **实证检查**：当 PR 正文非空时，要求 `## Verification Evidence` 下至少勾选 1 项已完成检查，未勾选时输出告警。

### 5.3 `ai-code-review.yml` 与只读 Pi 隔离

为防止恶意 PR 篡改审查规则、执行任意脚本或窃取密钥，工作流与执行器实施 6 层隔离：

1. **输入隔离**：Workflow 中所有动态参数均通过 `env:` 注入，不在 `run:` 内拼接 `${{ github.event.* }}`；提交哈希校验严格匹配 40 位十六进制 `^[0-9a-f]{40}$`。
2. **代码目录物理分离**：由于 `actions/checkout@v7` 禁止检出到 `$GITHUB_WORKSPACE` 之外，受保护的 `main` 基线检出到 `$GITHUB_WORKSPACE/trusted-base`，审查脚本、`CODE_REVIEW.md` 与 `AGENTS.md` 均从此目录读取；不可信 PR 代码通过禁用 `core.hooksPath`、禁用 smudge filter 与禁用 submodule 的 `git checkout --detach` 检出到 `$RUNNER_TEMP/pr-worktree`，绝不执行 `pnpm install` 或 PR 内任何脚本。
3. **固定版本安装**：通过 `npm install --global --ignore-scripts @earendil-works/pi-coding-agent@1.8.0` 安装固定版本 CLI。
4. **Pi 只读与零插件运行**：调用 `pi --no-approve --no-extensions --no-mcp --no-skills --no-prompt-templates --no-context-files --no-session --tools read,grep,find,ls --mode json`，阻止加载 PR 目录中的扩展、MCP、技能或上下文文件；子进程环境变量通过白名单函数 `buildAllowlistedPiEnv` 构造，排除 `GH_TOKEN`，并设置 `PI_CODING_AGENT_DIR`、`PI_OFFLINE=1`、`PI_SKIP_VERSION_CHECK=1` 与 `PI_TELEMETRY=0`。
5. **稳健 I/O 与失败阻断**：为避开 Linux `MAX_ARG_STRLEN`（128 KiB `E2BIG`），审查提示词通过 `stdin` 流式传入并配合简短 `-p` 指令；stdout 的 JSONL 流仅按 `\n`（LF）切分，避免 Node `readline` 在 U+2028/U+2029 字符处误拆合法 JSON 行；`turn_start` 与每轮 assistant 消息会覆盖当前轮文本并记录末轮 `stopReason`，当 `exitCode !== 0`、末轮 `stopReason !== "stop"` 或存在未恢复流错误时直接进入错误处理，同时 `parseReviewPayload` 强制校验合法 `verdict` 与 `findings` 数组，防止工具中途报错后将前轮任意 JSON 片段误判为无缺陷通过。
6. **精确锚点、并发隔离与 Check Run 绑定**：`parseDiffRightLines` 按 `@@ -oldStart,oldCount +newStart,newCount @@` 精确维护 hunk 剩余行数，避免删除 SQL `--` 注释（`--- `）或新增 `++` 行（`+++ `）破坏行内评论索引；并发控制声明在 `jobs.review.concurrency` 且对非触发事件回退到独立 `ai-review-skip-<run_id>`，防止普通 PR 评论误取消正在运行的审查；审查结果通过 `checks: write` 以独立 Check Run `AI Code Review Gate` 显式写入 PR 的 `HEAD_SHA`（`issue_comment` 触发时任务本身退出 `0`，避免污染 `main`），外部 Fork PR 在 `enforce` 阶段因缺少 `AI Code Review Gate` 而保持等待状态直至维护者评论 `/review`。
7. **防刷屏与容错**：查询该 PR 已有未解决的 AI review threads（标记 `<!-- officelab-ai-review:id=... -->`）供增量复审去重；行号落在 Diff 右侧 hunk 之外的 finding 自动降级到 Review 正文，避免 GitHub API 422 失败；`Nit` 硬截断至最多 5 条；`observe` 模式下缺少密钥、超时或输出畸形均写入 `::warning::`、指标 JSON 与 Job Summary 后退出 `0`，不阻断正常开发。

## 6. 仓库配置与上线步骤（规划）

本 PR 合并到 `main` 后，需在 `dream-num/officelab` 的 GitHub Repository Settings 完成两项配置：

### 6.1 Actions Secrets 与 Variables

| 类型             | 名称                  | 说明                                                              |
| ---------------- | --------------------- | ----------------------------------------------------------------- |
| Secret           | `REVIEW_LLM_API_KEY`  | 为 `officelab` 单独创建的低额度 BYOL 子密钥（建议设硬月消费上限） |
| Variable         | `REVIEW_LLM_BASE_URL` | OpenAI-compatible 网关或模型服务 Base URL                         |
| Variable         | `REVIEW_LLM_MODEL`    | 审查模型标识（试点初期建议使用低成本快模型）                      |
| Variable         | `REVIEW_ENFORCE_MODE` | 初期设为 `observe`；观察 2 周且误报率达标后再改为 `enforce`       |
| Variable（可选） | `REVIEW_LLM_API`      | 默认 `openai-completions`，按模型网关协议覆盖                     |

说明：`ai-code-review.yml` 固定从 `main` 的 `trusted-base` 运行审查脚本，因此在配置上述密钥前会以 `observe` 模式安全跳过；补齐配置后新提交的 PR 将自动启用真实审查。

### 6.2 仓库权限前置条件与 `main` 分支 Branch Ruleset 配置

开启 `Require review from Code Owners` 之前，必须先在仓库 **Settings → Collaborators and teams** 中授予 `@dream-num/engineering` Write（或更高）权限，并通过 `gh api "repos/dream-num/officelab/codeowners/errors"` 确认返回空数组 `{"errors":[]}`（未授权写权限的团队会被 GitHub 标记为 `Unknown owner` 并静默忽略整行规则）。

| Ruleset 选项                            | Observe 期（第 1 至 2 周）                                                                                                                                                      | Enforce 期（第 3 周起）                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Require a pull request before merging   | 开启；`Required approvals = 1`；开启 `Dismiss stale pull request approvals when new commits are pushed`、`Require review from Code Owners` 与 `Require conversation resolution` | 保持一致                                                                                                 |
| Require status checks to pass           | 必选 `CI Required Gate`、`AGENTS.md references`、`pr-guard`（暂不将 `AI Code Review Gate` 设为必选）                                                                            | 新增必选 `AI Code Review Gate`（非任务名 `ai-code-review`），同步将 `REVIEW_ENFORCE_MODE` 切为 `enforce` |
| Block force pushes / Restrict deletions | 开启                                                                                                                                                                            | 开启                                                                                                     |
| Allow auto-merge                        | 关闭                                                                                                                                                                            | 评估开启，配合独立受限 GitHub App 为 `L0` 纯文档 PR 放行（严禁使用默认 `GITHUB_TOKEN` 自批）             |

## 7. 团队协作节奏与 4 周验收计划（规划）

### 7.1 团队工作约定

- **Author-Owned 自审**：进入 Ready for Review 前，作者需先用自己常用的 Coding Agent 运行 `.agents/skills/review-pr`，补齐 `## Context` 中的人工决策点与 `## Verification Evidence`（含适用的 `/verify-uvw` 实证）。
- **固定评审窗口**：每日设置两个集中清队列时间窗，目标将常规 L1 PR 首审响应控制在 4 工作小时内，其余时间减少上下文打断。
- **每周拓扑走查与指标复盘**：每周五抽 20 至 30 分钟走查本周改动最大的 1 至 2 个 PR，并汇总 `.review-metrics/` 工件中的耗时、严重度分布与误报反馈。
- **缺陷回流**：每两周将重复出现 >= 2 次的同类缺陷优先固化到自动化测试、`scripts/pr-guard.mjs` 或 `scripts/verify.mjs`，其次才补充 1 行 `CODE_REVIEW.md` 规则，并同步清理过时条文。

### 7.2 试点验收闸口与后续推广

| 阶段                 | 时间         | 核心动作                                                                                                                                                                   | 验收指标                                                                         |
| -------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Phase 1 基线落地     | 第 1 周      | 合入本试点 PR、配置基础 Ruleset、验证 `CI Required Gate` 与 `pr-guard`                                                                                                     | 纯文档 PR 通过 `CI Required Gate` 不挂起；测试削弱与 React 18 跨界依赖被准确识别 |
| Phase 2 Observe 灰度 | 第 2 至 3 周 | 配置限额 BYOL Key 并开启 `observe` 运行，收集团队对 AI 行内评论的采纳与误报反馈                                                                                            | 覆盖 >= 20 个 PR；单次审查均耗时 <= 8 分钟；P0/P1 采纳率 >= 50%；误报率 < 10%    |
| Phase 3 Enforce 切换 | 第 4 周      | 根据 Bad Case 收敛 `CODE_REVIEW.md` 规则，切换 `REVIEW_ENFORCE_MODE=enforce` 并纳入 Required Check                                                                         | 首周零误阻断事故；核心维护者评审耗时可控                                         |
| Phase 4 组织内推广   | 试点稳定后   | 将通用审查编排逻辑抽象为组织级 Reusable Workflow：公开仓沿用 `ubuntu-latest` + BYOL + Fork `/review` 门控模式；私有仓按需对接内网 Runner、统一鉴权网关与离线黄金集回归评估 | 保持单一真源（SSoT），避免各仓复制漂移                                           |
