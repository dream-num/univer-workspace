<div align="center">

<h1>OfficeLab</h1>

<p><strong>GitHub for spreadsheets, documents, and slides where AI agents open pull requests.</strong></p>

<p>
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

<p>
  <a href="https://officelab.univer.ai">Try Hosted</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#connect-an-ai-assistant-mcp">MCP setup</a> ·
  <a href="apps/cli/README.md">CLI docs</a> ·
  <a href="apps/workspace/README.md">Self-host</a> ·
  <a href="#community">Community</a>
</p>

<p>
  <a href="https://github.com/dream-num/officelab/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License Apache-2.0"></a>
  <a href="https://www.npmjs.com/package/officelab-cli"><img src="https://img.shields.io/npm/v/officelab-cli?label=officelab%20cli" alt="officelab CLI npm version"></a>
  <a href="https://officelab.univer.ai/mcp"><img src="https://img.shields.io/badge/MCP-officelab.univer.ai%2Fmcp-black" alt="MCP Endpoint"></a>
  <a href="https://discord.gg/z3NKNT6D2f"><img src="https://img.shields.io/badge/Discord-Join-5865F2?logo=discord&logoColor=white" alt="Discord"></a>
</p>

<br />

<img src="docs/images/officelab/home.png" width="840" alt="OfficeLab Home dashboard showing repositories, agent prompt composer, open pull requests drafted by agents, and CLI or MCP setup" />

</div>

---

> [!NOTE]
> Looking for the previous **Univer Workspace** repository? Its final snapshot is archived read-only on the [`archive/univer-workspace`](https://github.com/dream-num/officelab/tree/archive/univer-workspace) branch.

Most AI office workflows break in one of two ways. Either the agent dumps static `.xlsx` and `.pptx` files into chat that immediately go stale, or it writes directly into shared documents with no review gate.

OfficeLab is an open-source collaborative office workspace built on [Univer](https://github.com/dream-num/univer). Teams organize Sheets, Docs, Slides, Bases, Boards, and live HTML pages inside GitHub-style repositories. AI agents connect over MCP or the `officelab` CLI, edit files in isolated Worktrees backed by the real formula and document engine, and submit pull requests for people to diff and merge.

## How the agent loop works

```mermaid
flowchart LR
    Human(["Person or Issue"]) -->|"Assigns task"| Agent["AI Agent (MCP or officelab CLI)"]
    Agent -->|"1. Open Worktree PR"| WT["Isolated Worktree"]
    WT -->|"2. Execute Facade API and render"| Verify["Read back data and PNG or PDF"]
    Verify -->|"3. Mark Ready or Claim"| Review["Side-by-side Structural Diff"]
    Review -->|"4. Merge"| Trunk["Official Sheet, Doc, Slide, or Live HTML Page"]
```

1. **Isolated drafts.** Every task runs in a Worktree pull request against your repository. Changes to Sheets, Docs, Slides, Bases, and Boards stay out of trunk until merged.
2. **Real execution and verification.** Agents call Univer Facade APIs, recalculate formulas, inspect cell ranges with `outline`, `read`, and `find`, compile Markdown, Typst, and SVG, and render PNGs or PDFs before handing off.
3. **Human approval at the boundary.** Reviewers inspect structural diffs side by side, edit the draft directly if needed, and decide what merges. Public sharing, visibility changes, and claiming temporary guest agents require an interactive browser session.
4. **Live outputs instead of dead exports.** Agents publish `.univer.html` pages bound directly to Sheet cells. Updating a cell in the Sheet refreshes every open dashboard immediately.

## What makes OfficeLab different

| Capability                        | How OfficeLab works                                                                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Repositories for office files** | Group spreadsheets, docs, slides, markdown, and uploaded files under Personal or Team repositories with Issues, Pull requests, Pages, and role-based access.                         |
| **Structural pull requests**      | Every agent task runs in an isolated Worktree. Reviewers inspect exact cell, text, and slide diffs side by side before merging to the official version.                              |
| **Live HTML Views**               | Turn any spreadsheet into an interactive dashboard, presentation, or public app. Pages bind directly to Sheet cells with zero copied data, and edits sync in real time.              |
| **Zero-account guest agents**     | An AI agent can start without a user account, build files in a temporary workspace, and return one 7-day handoff link. You inspect the live result and claim ownership in one click. |
| **Real Office fidelity**          | Built on Univer's formula engine and server-side exchange. Import and export XLSX, DOCX, PPTX, CSV, PDF, Markdown, Typst, and editable SVGs.                                         |

---

## See it in action

### Review AI edits with structural diffs

Agents never overwrite official documents silently. Each edit lands in a pull request where you compare the official revision against the agent's changes element by element, then merge, continue editing, or discard.

<p align="center">
  <img src="docs/images/officelab/pr-compare.png" width="840" alt="Side-by-side structural pull request diff comparing official slide revision r5 against agent revision r6" />
</p>

### Spreadsheet-based mini-apps · [Watch the demo](https://youtu.be/4PBVltY_WEc)

- Agents generate spreadsheet-based mini-apps, such as decision-making dashboards, interactive reports, and business dashboards.
- Metrics, charts, and controls bind directly to Sheet cells through [univerkit](https://github.com/dream-num/univerkit), supporting live reads, writes, and collaborative updates with zero copied data.
- Public visitors can interact with a page in a local formula trial without modifying your source data. See the [HTML View gallery](docs/html-view-showcase.md) for ten built-in styles and live sync examples.

<p align="center">
  <a href="https://youtu.be/4PBVltY_WEc">
    <img src="docs/images/workspace-mini-app.png" width="840" alt="A spreadsheet-based mini-app beside its linked spreadsheet, with metrics, charts, and controls bound to cells. Click to watch the demo video." />
  </a>
</p>

<p align="center">
  <img src="docs/images/officelab/html-view-dashboard.png" width="840" alt="Live store operations dashboard bound to 10 Sheet components with KPI cards, store rankings, and regional bars" />
</p>

### Manage repositories, issues, and live editors in one place

Every repository pairs a file tree and active pull request badges with native collaborative editors for Sheets, Docs, Slides, Bases, and Boards.

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/officelab/repo-overview.png" alt="Repository overview with Code, Issues, Pull requests, Agents, Pages, and Settings tabs" />
      <p align="center"><sub>Repository view with inline pull request indicators</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/officelab/sheet-editor.png" alt="Collaborative Univer spreadsheet editor with formulas, edit history, and Make a page button" />
      <p align="center"><sub>Collaborative Sheet editor with one-click page creation</sub></p>
    </td>
  </tr>
</table>

---

## Quick start

### Connect an AI assistant (MCP)

Add the hosted Streamable HTTP MCP server to Claude Code, Codex, Cursor, or any MCP client:

```text
https://officelab.univer.ai/mcp
```

Quick setup commands for common clients:

```bash
# Claude Code
claude mcp add --transport http univer-workspace https://officelab.univer.ai/mcp

# Codex
codex mcp add univer-workspace --url https://officelab.univer.ai/mcp
```

Sign in with your account on the connect page, or click **Try without signing in** to let a temporary guest agent create files and return a live handoff link. See [How an AI agent signs in](docs/agent-sign-in.md) for the full OAuth and client authorization flow.

### Install the `officelab` CLI for coding agents

Give terminal agents direct access to repositories, issues, pull requests, formulas, rendering, and Office conversion:

```bash
npm install --global officelab-cli@latest
npx skills add dream-num/officelab --skill officelab-cli -g
```

Authenticate with browser approval (no passwords stored by the agent) or start as a guest:

```bash
officelab auth login    # Browser approval for your repositories
officelab auth guest    # Zero-account workspace with a shareable claim link
```

### Self-host locally

Requirements: Node.js 24 or newer and pnpm 11.

```bash
git clone https://github.com/dream-num/officelab.git
cd officelab
pnpm install
cp apps/workspace/.env.example apps/workspace/.env
```

Start the API server (`http://127.0.0.1:3020`) and web app (`http://127.0.0.1:5173`) in two terminals:

```bash
pnpm workspace:dev:server
pnpm workspace:dev:web
```

OfficeLab defaults to SQLite and local disk storage under `.data/`. For PostgreSQL, S3, Docker, and production deployments, read the [Workspace deployment guide](apps/workspace/README.md) and [configuration reference](apps/workspace/docs/configuration.md).

---

## Repository structure

| Path                             | Role                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------ |
| `apps/workspace`                 | Web application, HTTP API, collaboration server, and database migrations       |
| `apps/cli`                       | `officelab-cli` (`officelab`) binary and version-matched agent Skills          |
| `apps/mcp`                       | Streamable HTTP MCP gateway, headless execution pool, and Chromium renderer    |
| `apps/metrics-api`               | Read-only metrics API over the Workspace product and collaboration databases   |
| `packages/client-core`           | Shared HTTP client, authentication protocol, and worker-backed content runtime |
| `packages/workspace-html-viewer` | Sandboxed HTML View host and live Sheet binding lifecycle                      |

## Learn more

- [Agent handoff guide](docs/agent-handoff-showcase.md): guest agents, handoff links, remixing, and pull request reviews.
- [HTML Views gallery](docs/html-view-showcase.md): ten built-in styles, live data binding, and visitor trial mode.
- [Architecture](apps/workspace/docs/architecture.md): separation between product data, collaboration OT, and blob storage.
- [Workspace CLI reference](apps/cli/README.md): full `repo`, `issue`, `pr`, and content command reference.

## Community

Join [Discord](https://discord.gg/z3NKNT6D2f), and follow [X](https://twitter.com/univerhq) or [YouTube](https://www.youtube.com/@dreamNum) for releases and demos.

## License

OfficeLab source code is licensed under [Apache-2.0](LICENSE). The proprietary Univer Office SDK components it embeds are covered by the [Univer Office SDK Free License for Designated Products](https://univer.ai/legal/free-license-designated-products/).
