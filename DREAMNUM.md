# dream-num/univer-workspace

> Owns the Univer Workspace product and its agent-ready CLI for organizing, collaborating on, and automating Univer content.

The repository source is licensed under Apache-2.0. Runtime development credentials,
Pro SDK dependencies, and artifact delivery retain their separately defined policies.

## Responsibilities

### Owns

- The Workspace product model for identity, Spaces, Nodes, Resources, access, sharing, Trash, recent activity,
  Blobs, Univer Assets, product-level Worktrees, Team Space Issues, Space stars, and recoverable cross-system operations. See the
  [application design](apps/workspace/docs/application-design.md).
- The deployable Workspace Browser and Server composition, including the product HTTP contract, authenticated and anonymous read-only
  Collaboration Endpoint integration, local persistence layout, and deployment lifecycle. See the
  [Workspace README](apps/workspace/README.md).
- The Workspace-specific CLI composition and agent workflow over remote Workspace Resources and Worktrees,
  including the agent-installable discovery entry at `skills/univer-workspace-cli/SKILL.md`,
  version-matched operational Skills, CLI-based reference reading and review handoff.
  This repository owns the discovery source; operational Skills remain in the CLI artifact.
  See the [CLI README](apps/cli/README.md).
- The private Node-hosted Workspace Client Core under `packages/client-core`, including shared Workspace HTTP,
  error, storage-neutral authentication protocol, Space/Node model, remote workflow behavior, and worker-backed
  content runtime lifecycle, including Office, Markdown, Typst, rendering, and SVG workflows, and the Sheet Lens
  (outline, read and find) copied from uxl with its source commit recorded in `src/sheet-lens/README.md`. It is bundled into repository
  applications and is not a separately published SDK.
- The private Browser reference-provider policy under `packages/reference-provider`. It is an internal module,
  not a separately provided application or a cross-repository SDK contract.

- The private `packages/workspace-agent-runtime` headless content runtime, extracted from the existing Workspace Agent plugin. It supplies the same Facade worker and Worktree changeset path to that plugin and the isolated Space application. It owns no DSH Agent, conversation, document authority or permission model.

- The private shared HTML View host under `packages/workspace-html-viewer`, consumed by Browser and Agent.
  It owns sandbox rendering and Binding Host lifecycle; applications own source authorization,
  runtime assembly, and leave/save behavior.

- The standalone HTML App HTTP entry at `/apps/{nodeId}/run`, authorized through existing Node/Blob ACLs. It serves self-contained HTML in an opaque-origin CSP sandbox without a Binding Host; live-bound Apps use the existing embedded viewer.

- The private Markdown viewer under `packages/workspace-markdown-viewer`, shared by Browser and Agent.
  It owns read-only GFM rendering and URL presentation policy; applications own authenticated
  content loading and downloads. Markdown remains a Blob Resource, not a new Unit type.

## Provides

- **Univer Workspace** — the deployable Browser and Server application, product HTTP API, authenticated and anonymous read-only
  collaboration entry points, and background recovery processes. Contract: [Workspace README](apps/workspace/README.md)
  and [OpenAPI source](apps/workspace/contracts/http/openapi.yaml).
- **Univer Workspace CLI** — the internally packaged `univer-workspace-cli` application (executables `uvw` and
  `univer-workspace-cli`, one program; gh-style `repo`/`issue`/`pr` commands addressing `owner/slug` and `#N`) for agent-driven remote
  Workspace authoring, inspection, Sheet `outline`/`read`/`find`, rendering, exchange, Worktree, and review workflows, including Blob
  download, ETag-guarded content replacement, and HTML View validation/publication, with browser-approved
  passwordless CLI session handoff for password, Email-code, and external-identity users. Contract:
  [CLI README](apps/cli/README.md) and [release workflow](.github/workflows/release-cli-manual.yml).
  The separate [public promotion workflow](.github/workflows/promote-cli-public.yml) validates one exact
  dropdown-selected insider package version by default (currently `univer-workspace-cli`); explicit default-branch
  publication uploads the original tarball through npm OIDC. The optional latest intent is verified by readback,
  with existing versions retagged only when requested; otherwise new versions use `promoted`. The source is retained
  without rebuilding or promoting dependencies.

- **Univer Workspace MCP** — the private remote gateway under `apps/mcp`, built on Client Core.
  It exposes identity, repository, repository member, fork, Issue, pull request, Space, Unit, Sheet `outline`/`read`/`find`, Blob, label, merge,
  Link Sharing, Facade API reference, Skills, and SVG resource catalog tools. It authenticates personal access tokens and MCP OAuth access tokens by exchanging
  them at Workspace for short-lived sessions; development session authentication is refused in production.
  It lists `pr_merge` with `core`, and for an agent User also `repo_create`, `repo_edit`, the repository member tools, `space_node` and `blob_upload`. When the connection holds the
  `worktree:merge` scope, it tells the caller to merge its own verified work, and a person or a claimed agent to hand the
  pull request over instead when asked to or when a person must decide; without that scope it leaves merging to the user.
  An unclaimed agent gets `claim` in place of `share` and shows its work with one handoff link. It runs
  apart from Workspace Server and connects to no database. Use is limited to local and internal single-user
  environments until Stage G. Its executor runs resident or, from the same image, on Alibaba Cloud Function Compute
  with HeaderField session affinity; the gateway finds the form through capability discovery.
  Contract: [MCP README](apps/mcp/README.md).

- **Univer Workspace Metrics API** — the private read-only service under `apps/metrics-api`.
  It serves `/metrics-api/...` queries over the Workspace product and collaboration databases for
  daily human registrations, new document Resources, and new-user activation, and ships its own
  Dockerfile. The `Deploy Workspace` workflow builds and pushes its
  `colla-workspace-metrics-api` image. Contract:
  [Metrics API README](apps/metrics-api/README.md).

- **Univer Workspace Agent** — the local browser application for conversations, document references,
  and agent Worktree review, composed from published DSH packages. Each instance has
  one active account for its single operator; switching accounts applies to every open tab.
  DSH owns browser authentication and Session attachments. Its Desktop shell uses
  default-browser OAuth with a one-use `univer-workspace://login` return link and
  backend-owned PKCE/session storage, with an isolated embedded-browser fallback when the
  operating system cannot open the default browser. Contract: [Agent README](apps/agent/README.md).

- **Space Plugin release candidate** — `apps/space-plugin` packages a standard Cordis/DSH
  plugin for the unchanged official DSH Desktop. This is an extension, not an Electron fork,
  a new Agent runtime, a managed Workspace Server, or a public SDK. Its isolated React 18/npm
  graph bundles the private content worker and carries the existing application development
  license and matching Exchange key in Host-only packaged configuration. It does not extend
  their validity. Markdown compilation/export reuse Client Core and the shared content runtime;
  compilation requires an explicit draft Worktree and does not implicitly publish to trunk.
  The current candidate targets DSH 0.2.1-rc.3 on macOS arm64; native acceptance and safe
  recovery after a Server crash in SDK `merging` remain release gates. Contract and install
  requirements: [Space Plugin README](apps/space-plugin/README.md).

## Depends on

- [`dream-num/univer`](https://github.com/dream-num/univer) — owns the core Unit model, Facade APIs, mutations,
  rendering, and `@univerjs/*` packages composed by both applications. Contract: [repository boundary](AGENTS.md).
- [`dream-num/univer-pro`](https://github.com/dream-num/univer-pro) — owns the Univer Pro content, Office exchange,
  collaboration client, and UI packages consumed by the Browser and CLI. Contract: [repository boundary](AGENTS.md).
- [`dream-num/univer-collaboration-sdk`](https://github.com/dream-num/univer-collaboration-sdk) — owns collaboration
  Service, revision, changeset, Thread Comment, Worktree, persistence, Endpoint, and Transport contracts used by Workspace.
  Contract: [repository boundary](AGENTS.md).
- [`dream-num/univer-cli-sdk`](https://github.com/dream-num/univer-cli-sdk) — owns the target-neutral headless,
  execution, inspection, rendering, daemon, and Commander capabilities composed by Workspace CLI.
  Contract: [repository boundary](AGENTS.md).
- [`dream-num/univerkit`](https://github.com/dream-num/univerkit) — open-source (Apache-2.0)
  application components repository that owns HTML binding syntax and runtime APIs
  (`@univerkit/html-view`, `@univerkit/html-view-renderer`, `@univerkit/binding-engine`) and the
  read-only Unit comparison viewer (`@univerkit/unit-comparison-viewer`). CLI and Agent consume the
  published HTML parser; Browser and Agent compose HTML page execution through their shared private
  viewer and Binding Engine factory, and consume `@univerkit/unit-comparison-viewer` in separate
  React/Univer peer contexts with host-injected Univer runtimes.
  Contract: [HTML Views integration](docs/design/html-views/README.md).
- [`dream-num/univer-protocol`](https://github.com/dream-num/univer-protocol) — owns the protocol types consumed by
  collaboration and content workflows. Contract: [repository boundary](AGENTS.md).
- [`dream-num/univer-cloud`](https://github.com/dream-num/univer-cloud) — owns the Univer License Derivatives
  `enroll` and `refresh` APIs and the shared License issuance policy consumed by Workspace for automatic
  local runtime licensing. Contract: derivative License protocol in univer-cloud.
- [`dream-num/helm-chart-private`](https://github.com/dream-num/helm-chart-private) — receives deployment handoff
  events for Workspace container images. Contract: [deployment workflow](.github/workflows/push.yml).

## Authoritative sources

- **Repository purpose and development entry points:** [README.md](README.md)
- **Repository responsibilities and dependency boundaries:** [AGENTS.md](AGENTS.md)
- **Workspace runtime, configuration, persistence, and deployment:** [Workspace README](apps/workspace/README.md)
- **Product HTTP contract:** [OpenAPI source](apps/workspace/contracts/http/openapi.yaml)
- **Code and system architecture:** [Architecture](apps/workspace/docs/architecture.md)
- **Application module boundaries:** [Application design](apps/workspace/docs/application-design.md)
- **Product data model and persistence semantics:** [Data model](apps/workspace/docs/data-model.md)
- **Accepted architectural decisions:** [ADR directory](apps/workspace/docs/adr)
- **CLI user and distribution contract:** [CLI README](apps/cli/README.md)

## Deployment and data classification

- Several MCP gateway replicas share executor session epochs in a Redis that only the gateway opens
  (`MCP_GATEWAY_EPOCH_STORE=redis`). It holds a counter per sha256-hashed routing key and no user, Unit, or
  document data; losing it only forces Session renewals after platform 401s and never causes a wrong write.

- Workspace product metadata and authentication state are stored in the configured SQLite or PostgreSQL product database. Univer snapshot,
  changeset, revision, and Thread Comment data are stored separately in component-owned tables in the Collaboration
  SQLite file or the PostgreSQL `collaboration` schema. Both databases follow `DATABASE_PROVIDER`. PostgreSQL deployments use the SDK’s PG+S3 Core adapter: Sheet block payloads live in the bucket under `sheet-blocks/` within the Workspace prefix, and PostgreSQL holds the block ledger and snapshot references. Thread Comment anchors remain in Unit data while bodies, replies, and solved state use the Comment Adapter.
- Workspace upgrades the SQLite Collaboration file through the published Core, Worktree, and History migrations.
  Workspace owns the offline startup boundary: consistent backup, migration on a copy, validation,
  and atomic replacement before Services start. Rollback requires the matching pre-upgrade backups;
  old and new SDK writers must never share the file. History segment indexing and catch-up belong to the SDK.
- Uploaded Resource bytes and embedded Univer Asset bytes use local disk by default or a configured S3-compatible
  bucket. Switching stores on an existing deployment requires copying objects under their original keys. Database rows
  retain their identities, metadata, and recovery state. The [offline cutover command](apps/workspace/docs/storage-migration.md) migrates SQLite and local files to PostgreSQL and S3 together during one outage.
  Blob content replacement preserves Resource identity
  and publishes directly; it does not use Worktree review, except a replacement through a fork, which waits as a
  draft attached to the fork's Worktree until that pull request merges. Sessions issued by token exchange (the MCP gateway)
  cannot create, replace or rename a Blob into a `.univer.html` page; they submit HTML View drafts instead.
- Link Sharing and Space public read admit anonymous viewers without creating Users or Login Sessions.
  An unclaimed agent also gets at most viewer access from a link. A banned or expired agent's Space admits nobody but the agent and the human who claimed it.
  An unclaimed agent's handoff link admits a signed-out visitor as a viewer of everything that agent owns, private Spaces
  included, for 7 days or until a person takes the agent; the visitor's browser holds the link's code in a cookie, and no
  User or Login Session is created.
  Product writes and Worktree access still require authentication; HTML source permissions remain independent.
- Space stars are protected product User-Space relations, not memberships or access grants. The authenticated
  `GET/PUT/DELETE /api/spaces/{spaceId}/star` contract returns only the caller's state and an aggregate count;
  `SpaceView.owner` projects the existing owner's ID and username. Product V10 adds stars through the backed-up
  V9 → V10 startup migration; V11 adds the plain-text `SpaceView.description` (at most 350 characters, editable by
  users who can rename the Space) through a backed-up V10 → V11 startup migration; V12 adds the Team Space `slug` (addressed as `owner/slug`, with every
  Personal Space as `owner/personal`) and the repository-level Worktree `number` shared with Issues in a Team Space,
  through a backed-up V11 → V12 startup migration that backfills nothing. V14 adds an optional verified Email address on Users
  (`users.email`) and single-use Email login codes through a backed-up V13 → V14 startup migration. Old and new writers must not
  share the product file.
- `GET /api/spaces` lists only Spaces the caller owns or has joined, and every `SpaceView` carries
  `affiliation` (`owner`, `member`, or `none`). Public Spaces the caller has not joined are listed only by
  `GET /api/spaces/explore`; starred Spaces by `GET /api/spaces/starred`, filtered by current access. Listing
  never grants or reveals more than `GET /api/spaces/{spaceId}`. Sidebar pins are protected product User-Space
  preferences, not memberships or access grants: `GET/PUT/DELETE /api/spaces/pins` read, replace, and reset the
  caller's ordered list. Product V15 adds them, with a `space_stars(user_id)` index, through a backed-up
  V14 → V15 startup migration that backfills nothing.
- Product V18 adds MCP OAuth clients, OAuth grants with their retired refresh tokens, and personal access tokens,
  plus the `login_sessions` columns that tie a session issued by token exchange to its token, through a backed-up
  V17 → V18 startup migration that backfills nothing. Workspace issues and stores these tokens itself; the
  database keeps only their hashes, and the plaintext is returned once at creation or issuance. Revoking a token
  deletes the sessions issued for it. `POST /api/auth/agent-token` issues the Browser Agents module, from an
  interactive session cookie, a one-hour `uvw_at_` grant for the first-party `univer-workspace-agents` client bound to the
  same-origin `/mcp` resource, with only `read` or `read write`, and returns no refresh token.
- Product V19 adds HTML View drafts through a backed-up V18 → V19 startup migration that backfills nothing.
  A draft is a `.univer.html` create or revision, or a replacement of another Blob made through a fork, whose bytes
  wait in the BlobStore; only its author can publish
  or reject it, from an interactive session, at `/api/html-view-drafts`. Publishing adopts the stored bytes in one
  transaction; rejected, expired and stale drafts release them. Pending drafts expire after 7 days.
- Product V21 adds `users.kind` (`human` or `agent`) and the `agents` and `node_reports` tables through a backed-up
  V20 → V21 startup migration that backfills nothing. `POST /api/agents` and `POST /api/auth/guest` need no
  credentials: each creates an agent User with its own Personal Space, and returns a personal access token or sets
  a login session cookie. Creation is limited per source IP; agent records do not store it (see Product V35).
  `POST /api/nodes/{nodeId}/reports` accepts abuse reports without credentials under its own per-source-IP
  limit, and `db:ban-agent` bans an agent. Agents cannot create Team Spaces, make a Space public or become Team Space members, and an
  unclaimed agent keeps at most 20 files. `GET /api/nodes/{nodeId}` shows every reader of a Personal Space Node,
  signed in or not, its owner's display name, whether the owner is an agent, and whether a human claimed it; never
  the owner's ID, username or Email.
- Product V22 keeps the V21 structure. A backed-up V21 → V22 startup migration, and on PostgreSQL the
  product schema version 1 → 2 upgrade, rewrites only a stored display name that holds an email address,
  nothing visible, a control, a line or paragraph separator, U+2800 or U+1D159 (these become spaces), a
  default-ignorable character (bidi controls, Hangul fillers, zero-width spaces), another format character
  except a prepended concatenation mark such as U+0600, an unpaired surrogate or U+FFFD. Joiners between two
  non-space characters, a zero-width joiner after a virama, variation selectors after a character and
  England, Scotland or Wales flag tags stay, while a zero-width non-joiner after a virama at the end of a name
  is removed; every other name stays byte
  for byte. Typed names that break the rule are refused; provider, Email sign-in and agent names are
  reduced to it. A Personal Space still named `<display name> 的个人空间`
  follows its owner's rename.
- Product V23 (PostgreSQL product schema version 3) adds the `executor_access` table through a backed-up
  V22 → V23 startup migration that backfills nothing. Only the operator command `db:executor-access` grants or
  revokes a User's use of the shared MCP executor; no HTTP route writes it. The session and the token exchange report
  the grant, and an MCP deployment with `MCP_EXECUTOR_ALLOWED_USER_IDS=workspace` follows it without a restart.
  Deployments upgrade Workspace and grant the users who use the executor today before switching MCP to `workspace`.
- Product V24 (PostgreSQL product schema version 4) adds the copy source, `nodes.copied_from_node_id`, through a
  backed-up V23 → V24 startup migration that backfills nothing. PostgreSQL upgrades in place in one transaction and
  takes no in-app backup. `POST /api/nodes/{nodeId}/copies` copies a Sheet, Doc, Slide or Blob file the requester can
  open, with its embedded images, to the root of the requester's Personal Space or into a draft pull request, as one
  recoverable `copy_node` Operation. The copy records only its source Node, which `GET /api/nodes/{nodeId}` returns to
  the copy's owner and editors and to no other reader, because a link-shared source's Node ID is its access link. It
  does not take over the source's permissions, sharing settings, comments or history.
- Product V25 (PostgreSQL product schema version 5) keeps the V24 structure. A backed-up V24 → V25 startup step
  runs the V22 display-name repair again over every User and Personal Space. A database whose V22 ran the earlier
  rule deployed from 47dc9277 converges to the current rule; after the current V22 the step changes nothing. Joiners
  that earlier rule removed from legitimate names come back only from that environment's backup taken before V22.
- Product V35 (PostgreSQL product schema version 15) adds the `source_rate_events` table through a backed-up
  V34 → V35 startup migration that backfills nothing. Every per-source hourly limit (agent creation, Email code
  requests and checks, anonymous client metadata fetches, Node reports) counts there, so all replicas share one count
  and a restart keeps it. Each accepted event stores the limit's name, the source bucket (an IPv4 address, an IPv6 `/64`
  prefix, or `unknown`) and the time, and no request content or User. Each counted event deletes the events older than
  one hour.
- Product V36 (PostgreSQL product schema version 16) adds the `sign_in_codes` table through a backed-up V35 → V36
  startup migration that backfills nothing. OAuth authorization codes, consent tokens, agent claim codes and CLI
  browser authorizations live there, so any replica redeems a code another issued. A row stores the SHA-256 hash of
  the code and never the code, the User it acts for, its expiry, and for an OAuth code the authorization request,
  which names the consenting person when the code acts for an agent that person owns; a request that creates an agent, for a guest from the connect page's trial or for a new agent the consenting person owns, includes the
  source IP its creation limit counts. An expired row stays until a later code of the same kind deletes it.
- Login sessions, password hashes, verified Email addresses, Email verification-code hashes, stable GitHub and Discord user identifiers, ACLs (including Unit content edit protection collaborators and policies), personal access token and OAuth grant hashes, sharing state, agent records, abuse reports, per-source rate limit events, sign-in code hashes, and user-authored
  content are protected application data. Access tokens from external OAuth identity providers are used only during
  sign-in and account linking and are not persisted.
- The Browser Agents module keeps agent session records and model request records, which include document content returned by tools, and
  user-supplied model provider keys only in the user's browser: IndexedDB per Workspace user, or `sessionStorage` for a
  key the user chooses not to remember. Model requests go from the browser straight to the provider; no Workspace
  endpoint, log, URL, session record, or model request record receives the key. Model request records use a separate
  browser IndexedDB database per Workspace user and redact the provider key before storage.
- Short-lived pending CLI browser authorizations are bounded rows of `sign_in_codes`; approval issues a separate normal
  persisted login session and does not pass a browser cookie, password, or OAuth access token through the agent.
- OAuth secrets, trusted Bot credentials, registry credentials, production licenses, and deployment credentials are
  environment or build configuration and must not be committed to the repository.
- Workspace derivative License installation state (install ID, install token, installation private key, and cached
  License) lives only in `.data/univer-license-install.json` on the deployment. The product manifest in
  `apps/workspace/server/src/integrations/univer/derivative-manifest.txt` is committed build input and is not a
  secret; release builds populate it with the signed manifest. The browser-facing License is served publicly from
  `GET /api/univer-license` without the server key.
- Stable `vX.Y.Z` tags are immutable source coordinates shared by the stable CLI release and Workspace deployments
  that select a release tag. Tag pushes trigger no CI or publication. CLI releases and deployment require separate manual workflow dispatches.
- Workspace images use either the selected release tag or `sha-<commit>` for an untagged workflow dispatch and are
  handed off to the private deployment repository; database migration and rollout ordering remain part of the
  Workspace application contract.

## Update contract

Update this file in the same change when any of these facts change:

- repository responsibilities or ownership boundaries;
- externally provided applications or their contracts;
- outgoing cross-repository dependencies;
- public APIs, protocols, events, images, artifacts, or deployment handoff;
- persistence layout, protected data classification, or credential handling.

## Agent desktop delivery

`apps/agent/desktop` owns experimental Electron packaging of the existing Agent
for Windows x64, macOS Apple Silicon, and Linux x64. It boots published DSH packages and local plugins from ASAR through Electron's
Node runtime, with native libraries unpacked. A user-installed plugin profile instead
runs the published DSH CLI with standalone Node and composes its browser modules.
Desktop keeps the profile and authored presets in a stable writable DSH_HOME;
account-owned sessions remain isolated. Independent Desktop migration scripts own
runtime-home upgrades. The home stores an independent data schema version, with
explicit ordered transitions and rejection of newer schemas; resource identity
only controls shipped-resource refresh. Staged activation switches data and its
version together, with a recovery journal and retained previous-home backups;
startup only invokes the migration entry point. This does not version DSH's
internal session formats or Workspace server databases.
The Desktop executable exposes a migration-only mode used by the Windows
installer in a confirmed non-admin user context and by normal first launch on
all platforms. Shared progress/failure UI runs before DSH. Silent installation
receives process exit codes; a data-preparation failure after program installation
only permits program-file rollback before registration commit when the migration
runner proves the original home remains active. Unknown outcomes retain both
program trees; a later repair archives owned backups without deleting them.
Existing installation/update mechanisms
remain responsible for application delivery. Standalone Node also serves external
commands; pinned Chromium serves document rendering. The
Electron packaging toolchain shares the repository pnpm workspace and lockfile.
GitHub Releases (`agent-vX.Y.Z`, `agent-vX.Y.Z-{alpha,beta,rc}.N`) are the download and update channel; CI requires
explicit manual dispatch and publication opt-in. Account data stays in the OS
application user-data directory, separate from replaceable runtime resources and
the local `workspace/` working directory.
See the [desktop contract](apps/agent/desktop/README.md).

## Browser HTML navigation

Workspace Browser owns the `window.univerWorkspace` native-preview navigation
interface for `.univer.html` templates. It displays independently authorized
Trunk Sheets, Docs and Slides read-only in an isolated editor frame and supports
bounded cell/paragraph/slide navigation and copying the HTML file link. The
existing SDK `univerBinding` interface still owns cell data operations. No
credentials, permission overrides, arbitrary commands or draft routing are
exposed to templates. Workspace Agent's Sidecar does not yet provide this Browser
navigation interface. See `docs/design/html-views/native-preview.md`.
