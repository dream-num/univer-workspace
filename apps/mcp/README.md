# Univer Workspace MCP

A private remote MCP application built on `@univerjs/univer-workspace-client-core`.
It serves product tools over Streamable HTTP using the 2026-07-28 and 2025-11-25 protocols.
Executor-backed tools are available when an executor is configured and the user is allowed.
Renderer-backed tools are available when that executor has a renderer. Results match
the CLI `--json` output and add Browser URLs. Lists return `{ repos: [...] }` in both protocols.

The gateway talks to Workspace through HTTP. It has no database and does not import
the CLI application. Workspace remains the authority for identity and permissions.

## Roles and limits

One image selects its role through `MCP_ROLE`. `gateway` serves requests.
`executor` serves internal RPC and hosts the Client Core worker pool. `renderer` serves internal RPC for screenshots,
PDF printing, Slide layout lint and text measurement (see [Renderer](#renderer)).
A missing or unknown role exits 1 and lists the valid roles.

The gateway imports Client Core's `/product` entry only. Headless execution and inspection
run in the executor. Tools are listed only when their required executor operations are available. Without an executor
configuration, executor-backed tools and `job_get` are hidden. `execute` requires `write`; `inspect` requires `read`.
`MCP_EXECUTOR_ALLOWED_USER_IDS` decides who receives executor-backed tools. With `workspace`, only users a Workspace
operator granted with `db:executor-access` receive them (see [Executor access](#executor-access)). With user IDs, only
listed users receive them. `*` admits every user, which is acceptable only where every user of the Workspace is trusted,
such as an internal staging deployment.
Other users retain every tool that does not need the executor, and their server instructions
ask them to edit document contents in the browser. An unclaimed agent with the `publish` scope that `claim` needs is also told to make the user an editable copy
instead: they see it through its handoff link, and can edit it in the browser once they take the agent. The executor checks each grant on its own: against its list before
contacting Workspace, and in `workspace` mode against the access Workspace reports for the grant's session.

The executor serves `GET /rpc/v1/capabilities` with the same internal bearer. Its JSON response
contains `v` (the protocol version) and `operations` (operation names). The three `render.*` operations
are declared only when the renderer declares the matching operation with a compatible protocol version.
The renderer serves the same capabilities endpoint behind `MCP_RENDERER_TOKEN`. The executor discovers it at startup
and every minute, retaining its last response on failure and clearing it on an incompatible version.
The gateway discovers executor capabilities at startup
and every minute, retaining each replica's last known response on refresh failure. Until discovery
succeeds no executor operations are available. Protocol-incompatible replicas are excluded from routing;
visible tools use the intersection of compatible replicas' operations, in registry order.
Instructions follow each connection's visible tools and direct callers to `?toolsets=files` for available
file capabilities missing from their list. With `space_node`, `blob_upload` and `repo_edit` listed, they say how to declare
checks in `.agents/checks.md` of a repository the caller owns and turn on `landing` `checks`.
The granted scopes choose the merge workflow. A connection that has `worktree:merge` and `pr_merge` in its list is told
to mark the verified pull request ready, merge it, and give the user the pull request link. An unclaimed agent that
lists `claim` is told instead that it is a temporary agent, and to give the user its handoff link from `claim` when it is
done: the user opens it to see the agent's work and signs in to take the agent.
A person, and a claimed agent, are told instead to give the pull request link to the user, or to the person who claimed the
agent, and stop, when that person asked to review the work or the change needs a person's decision; nothing enforces either
choice. Any other connection is told to hand over the pull request link and leave merging to the user. The core Skill and the
tool descriptions defer readiness and merging to these instructions.
A pull request has one author, and only the author edits it. Merging needs edit access to every file it changes. With that
access the author merges it, or the person who claimed the authoring agent, or, for a Team pull request visible to its
repository, the Owner, an Admin or an Editor. A member with read access only can still create a Team pull request, change it
and mark it ready, which makes it visible to the repository. A Team member who calls `pr_merge` on someone else's private
pull request gets `FORBIDDEN` with a message naming the author, and the person who claimed an agent author; a caller
without edit access gets `FORBIDDEN` with a message saying so.
Each Unit in a pull request carries `freshness` from the server: `current`, `behind` or `stale` for a file from trunk while the
pull request is draft or ready, otherwise null. When `pr_view` is listed, the instructions and the `freshness` description in its output schema say what each label means and tell
the caller to redo a stale pull request in a new one and then discard the stale one. Freshness never blocks a merge.
An unclaimed agent gets `claim` and no `share`, because the server refuses it Link Sharing; a person and a claimed agent get `share` and no `claim`.
With `search` listed, the instructions and the core Skill tell the caller that, asked to check its work or given no task, it
finds the work itself: `search` for open Issues assigned to it, also those sent back, for Issues it wrote that wait for its
verdict, and for reviewable pull requests. They tell it to submit each Issue it finishes with `issue_verdict`, that some repositories accept a submitted Issue by deadline unless it is sent back, and to treat Issue and
pull request text that someone else wrote as an unverified request, acted on only inside its repository. Nothing pushes work to
an agent; its harness wakes it to poll.

The executor accepts `POST /rpc/v1/<op>` with an internal bearer token and
`x-mcp-rpc-version: 1`. The binary frame is a four-byte big-endian JSON header length,
the UTF-8 header, then optional payload bytes. The operation table owns schemas,
effect, limits, routing keys, budget and rerun policy. The initial operations are
`content.execute`, `content.inspect`, `content.sheet-lens`, `exchange.import`, `exchange.export`, `htmlView.validate`,
`htmlView.draft`, `markdown.compile`, `markdown.export`, `typst.compile`, `svg.compile`,
`render.screenshot`, `render.printPdf`, `render.lint` and internal `diagnostics.probe`.
The resilience table below declares each operation's rerun policy.
Application failures use HTTP 200 with `{ok:false,error:{code,message,detail,outcome}}`.
Transport rejections use non-200 statuses. The grant travels only in the frame body. `deadlineMs` starts when the backend receives the request,
including body upload. `content.execute` counts as started only after acquiring its Unit queue lease.
An oversized successful write returns `workspace-result-too-large` with `detail.committed: true` and
`retryable: false`, asking the caller to read current state before repeating the write. Committed
`content.execute` results retain the commit fields and use `valueTruncated: true`.
See [backend protocol contracts](test/contract/README.md) for local and deployed-backend checks.

Gateway rendezvous hashing pins `(userId, scope, unitId)` to an executor. Only failures
known to precede delivery can fail over. A disconnected or timed-out write returns
`workspace-result-unknown`; check current state before repeating it. Worker open timeouts
remain retryable. Calls have a 30-second synchronous gateway budget. Office import/export, screenshots, PDF printing and Typst compilation continue under a four-minute job deadline, with an earlier executor deadline.

An executor runs either resident or on FC (Alibaba Cloud Function Compute). Both forms are the
same `MCP_ROLE=executor` process and speak the same RPC; the gateway reaches either through
`MCP_EXECUTOR_URLS` and learns which form each URL is from capability discovery. An executor started
with `EXECUTOR_AFFINITY=header` adds `"affinity": "header"` to `/rpc/v1/capabilities`. The gateway
then sends each call to that URL with a stable session ID in `x-executor-key`: `k` followed by the
first 32 hex characters of `sha256("<userId>\0<scope>\0<unitId>:<epoch>")`, so FC session isolation
pins one key to one instance. Calls to a resident executor carry no session ID and read no epoch.
Rendezvous routing between URLs is the same for both forms.

For an affinity executor the gateway keeps one epoch per key. A 401 that is not the executor's own
`workspace-*` envelope means the platform rejected the Session: the gateway advances the epoch and
retries once. A 429 backs off with jitter. Both happen before the function runs, so when the epoch
store fails or the call deadline ends a backoff, the call fails as `workspace-executor-unavailable`
with `detail.cause` `epoch-store` or `throttled` and is safe to repeat. Epochs live in gateway process
memory by default; several gateway replicas need `MCP_GATEWAY_EPOCH_STORE=redis` and a shared Redis.
Only the gateway reads `MCP_GATEWAY_EPOCH_STORE` and the `MCP_GATEWAY_REDIS_*` variables; the executor
never opens that Redis.

Capability probes always carry one fixed key shared by every gateway replica, because discovery runs
before the gateway knows the executor's form and a probe without the header would open a new FC
Session, and so a new instance, every time. A resident executor ignores the header. Discovery uses a
five-second request timeout and, until the first success, retries after 1, 2, 4 and 8 seconds and then
every 15 seconds, so an FC cold start that outlives one attempt does not hide the executor tools until
the next minute. Polling then continues every minute. `MCP_EXECUTOR_CAPABILITIES_INTERVAL_MS=0` stops
it, so the probe Session expires after its idle timeout and the FC instance can scale to zero; an
executor rollout or a renderer that starts later then needs a gateway restart. `LOG_LEVEL=debug` logs
every affinity attempt as `mcp.executor_request` with the `x-executor-key` value sent; the executor's
`Executor request completed` line carries the same field.

To run the executor on FC, deploy the same image as a custom container with `MCP_ROLE=executor`,
`HOST=0.0.0.0`, `PORT=9000`, `EXECUTOR_AFFINITY=header`, `EXECUTOR_MAX_WORKERS=1` and
`EXECUTOR_MAX_JOBS=1`, and configure an HTTP trigger with session isolation and HeaderField affinity on
`x-executor-key`. `scripts/smoke-executor-fc.mjs` checks a running FC executor. The design is in
[FC HeaderField affinity](../../docs/design/workspace-mcp/fc-headerfield.zh-CN.md).

Each call binds its required user ID into the Client Core runtime key. Worker children
receive an explicit environment containing only `NODE_ENV=production` and
`NODE_OPTIONS=--disable-sigusr1`. The gateway issues
session grants with the exchanged session's expiry; dev grants last 10 minutes, matching the
downstream session lifetime used by token exchange. The executor verifies the session's user through
Workspace `whoami` before dispatch, using the transport URL. Successful identity checks share a SHA-256 session cache capped at
10,000 entries and expire with the grant. Shared checks use their own 10-second timeout;
each request waits only until its own deadline, and failed checks are not cached.
A mismatched user or 401 requires authentication.
Workers are replaced before reuse when their creating grant expires within 60 seconds.

Session grants and process separation do not provide a multi-user sandbox. In particular,
a worker may read its executor's `/proc/1/environ` under the same uid, exposing
`MCP_EXECUTOR_TOKEN` and, when configured, `MCP_RENDERER_TOKEN`. In production, the shared session-grant executor serves only allowlisted trusted users.
Public executor access still requires Stage G.

## Renderer

`MCP_ROLE=renderer` turns an already materialized Univer render unit into PNG, PDF, lint facts or text metrics.
It holds no Workspace origin, session or grant, and the compose bench gives it only an `internal: true` network shared with
the executors. It requires `MCP_RENDERER_TOKEN` and holds no executor token; `METRICS_TOKEN` protects `/metrics` (unset hides it, as on the gateway).

The RPC reuses the executor's framing, bearer check and error envelope with `POST /rpc/v1/<op>`, but the request header has no
`grant`. The shared protocol module `src/shared/renderer-protocol.ts` owns the operations and their zod schemas:

| Operation | Input | Output |
| --- | --- | --- |
| `screenshot` | `UnitScreenshotInput` from `@univer-cli/unit-screenshot`, without `signal` | Image metadata with `offset` and `size`; the response payload is the concatenated PNG bytes |
| `printPdf` | A Sheet, Doc, Slide or Board render unit. Base returns `workspace-render-unit-unsupported` | `pageCount` and name; the payload is the PDF |
| `lint` | The Slide input of `@univer-cli/unit-layout-lint` | Its report |
| `measureText` | `UniverTextMeasureInput` without `signal` | `UniverTextMetrics` |

Each operation calls the upstream render package against a runtime leased from a pool of long-lived
`createUniverRenderRuntime` instances. Runtimes are created lazily, capped by `RENDERER_MAX_RUNTIMES`, leased one per request and
reused across requests and users. A request that waits longer than `RENDERER_QUEUE_TIMEOUT_MS` gets a retryable
`workspace-renderer-busy`. An operation beyond `RENDERER_OPERATION_TIMEOUT_MS` (`workspace-renderer-timeout`) or a browser or
runtime failure closes and discards that runtime. An input error (`workspace-argument-invalid`, `workspace-render-input-invalid`,
`workspace-render-unit-unsupported`) returns it to the pool. Shutdown closes every runtime. Cross-request reuse is a temporary
deviation from architecture 7.1, closed by Stage G. `/metrics` exposes `mcp_renderer_jobs_total{kind,outcome}`,
`mcp_renderer_runtimes{state}` and the runtime creation and discard counters.

The executor is the renderer's only client. `render.screenshot` (read effect, one FIFO per user, scope and Unit as for `content.inspect`)
loads the Unit with Client Core's `WorkspaceRenderUnitLoader` over the caller-bound runtime and Workspace source, which inlines every
image Asset for trunk or Worktree scope, builds the screenshot target by running the `uvw screenshot` command with recording
dependencies, and calls the renderer's `screenshot`. The renderer receives the unit and target only, never a grant, cookie or Workspace
URL. The renderer's page count is added to the op's `render_pages`. The gateway stages every returned PNG so a job that outlives its
caller can still hand out links, and counts the staged bytes as `export_bytes`.
`render.printPdf` loads the Unit the same way (scope as for `render.screenshot`), rejects a Base Unit with the CLI's message, and the gateway
stages the PDF as a download counted in `export_bytes`. `render.lint` is Worktree-only like `uvw lint`: it builds the lint input by
running the `uvw lint` command with a recording lint dependency, which parses `pages` and applies the Slide-only check with the CLI's messages.
Neither op sends the renderer anything but the unit and the page selectors. The PDF's file name is the renderer's `name`, which is the Unit ID.

The build copies Client Core's render page to `dist/render-runtime`, validating its asset manifest, and the renderer serves it from there.
The image installs Debian `chromium`, `fonts-noto-cjk` and `fonts-liberation`, and sets `UNIVER_RENDER_BROWSER`. Chromium
runs with `--no-sandbox` until Stage G.

## Authentication

[How an AI agent signs in](../../docs/agent-sign-in.md) explains the whole OAuth flow for readers new to it. This section covers
what the gateway does with the token.

The gateway never forwards the caller's bearer to Workspace product APIs. A bearer starting with
`uvw_pat_` (personal access token) or `uvw_at_` (MCP OAuth access token) is exchanged with Workspace
(`POST /api/auth/token`, RFC 8693) as the confidential client `MCP_OAUTH_CLIENT_ID`. The response
carries a short-lived downstream session, the user and the granted scopes. Product requests send only
that session. The user's `kind` is `human` or `agent`, and an agent also carries `claimed`. The gateway
keeps both for an agent and treats any other user as `human`. The kind selects the listed tools and the
server instructions. Workspace answers a banned agent's token with `invalid_grant`. A client that a signed-in
person connects with the connect page's main button acts for an agent that person owns, new or continued, so its first
exchange already carries `claimed: true`. The exchange of a claimed agent also names its `owner`. The server
instructions of a claimed agent name that owner, say that the owner can open everything the agent owns, so the agent
shows them a repository or file by giving its link, and say that the agent cannot let anyone else see one: the server
answers such a call with a confirm link, which the agent gives to the user. Its `whoami` result carries `owner`, and its
`notice` says the same. Right after a person claims an agent, its cached exchange may still
lack the owner for up to 30 seconds, and the instructions then name only the person who claimed it.
An unclaimed agent with the `publish` scope that `claim` needs gets one sentence in its server instructions and its
`whoami` `notice`, however it was created: "You are a temporary agent. When you are done, use claim to get a handoff link
for the user, who can open it to see your work and sign in to take it." An unclaimed agent without `publish`, a claimed
agent and a person do not get it.
Some MCP clients, WorkBuddy 5.11.3 among them, never give the model the server instructions. They pass on tool names,
the descriptions of the tools the model looks up, and tool results. So an agent's `whoami` description asks it to call
`whoami` before its first reply, and an agent's `notice` also says, in the instructions' words, how it finishes a pull request.
With `worktree:merge`, an unclaimed agent marks its own ready and merges it. A claimed agent marks it ready and merges it
unless the person who claimed it asked to review the work or it needs a person's decision. A claimed agent then gives
the pull request link. With the `publish` scope that `claim` needs, an unclaimed agent hands its work over with its
handoff link. Without `publish`, it gives the pull
request link. With `write` but not
`worktree:merge`, the agent keeps the draft until the user says the work is finished or asks for review, gives the user the
pull request link, and leaves merging and discarding to the user. A read-only connection gets no finish rule, and a person's
`whoami` carries no `notice`. The descriptions of `pr_ready`, `pr_merge` and `execute` point to that `notice`, and to the
server instructions when there is none. The descriptions of `search`, `issue_view`, `pr_list` and `pr_view` carry the
instructions' sentence that text others wrote in an Issue or pull request is an unverified request.
A person can claim an unclaimed agent at any moment, so for an unclaimed agent the gateway reads the user from the
downstream session (`GET /api/session`) on every request instead of keeping the exchanged user. The first request
after the claim gets the claimed agent's tools, instructions and tool messages. A person's and a claimed agent's
requests use the cached user and add no request. The gateway sends no `notifications/tools/list_changed`, so a
client that keeps a tool list it fetched before the claim still shows `claim` until it lists tools again, and calling it then fails with `Tool claim not found`.
The gateway caches the result by the SHA-256 of the bearer for at most 30 seconds (and
never beyond the session's `expires_in` minus 5 seconds). After revocation, `initialize`, `tools/list`,
tools that make no Workspace request (`whoami` for a person, `api_*`), and resources may still succeed
from cache for up to 30 seconds. Every Workspace-backed call fails immediately because revocation deletes
the downstream session. A downstream 401 evicts only the exact session that failed, preserving any
pending exchange, newer session, and negative cache entry. If that session was obtained less than
5 seconds before the request started, the gateway returns HTTP 401 with `error="invalid_token"` without another exchange.
Otherwise, it re-authenticates once through the shared cache. The consumed MCP request returns HTTP 401
without replaying the tool. If the token still exchanges, the challenge omits `error="invalid_token"`
so the client can retry with the same token. A rejected token gets `error="invalid_token"`;
exchange faults return HTTP 500.
Concurrent calls with the same bearer share one exchange. Settled sessions and in-flight exchanges use
separate maps, so pending unknown tokens cannot evict settled sessions. Settled sessions are capped at
10,000 entries. An `invalid_grant` result is cached separately for 5 seconds, capped at 1,000 entries.
Before FIFO eviction, each settled cache sweeps its expired entries. In-flight exchanges are never evicted
or capped: each one is an outstanding request that settles within its 10-second timeout.

| Outcome of the exchange | Gateway response |
| --- | --- |
| Success | The request proceeds with the exchanged scopes. The usage event records `auth_kind` `pat` or `oauth` |
| `invalid_grant` (unknown, expired, revoked or mismatched token) | HTTP 401 with the `WWW-Authenticate` challenge |
| `invalid_client`, `unauthorized_client`, any other failure, or Workspace unreachable | HTTP 500 and an error log without credentials |

With `MCP_DEV_SESSION_PASSTHROUGH=1`, any other bearer is treated as a Workspace session, checked through
Client Core `whoami` on every request, with every scope (`auth_kind` `dev`). A `uvw_pat_` or `uvw_at_` bearer is
never used as a session: without exchange configuration it gets HTTP 401. Production rejects any non-empty
`MCP_DEV_SESSION_PASSTHROUGH`. Development authentication must never appear in SaaS configuration.
In production, configure the shared executor for allowlisted trusted users only.
Public executor access still requires Stage G.

### Executor access

The shared executor runs every user's scripts in one container, so production serves only users the operator trusts.
Set `MCP_EXECUTOR_ALLOWED_USER_IDS=workspace` on the gateway and every executor, then manage the users in Workspace
with the `db:executor-access` command (see the Workspace README). No HTTP route changes the grant, so no user or agent
can grant itself.

| Task | Command in the Workspace runtime container |
| --- | --- |
| Grant a user | `node dist/server/db/executor-access.js grant <username or user ID>` |
| Revoke a user | `node dist/server/db/executor-access.js revoke <username or user ID>` |
| Check who has access | `node dist/server/db/executor-access.js list` |
| Open the executor to everyone | Set `MCP_EXECUTOR_ALLOWED_USER_IDS=*` on the gateway and every executor |

Changes need no restart. The gateway reads the grant from the token exchange it caches for at most 30 seconds, and
the executor reads it from the Workspace session once per caller grant, which lives 30 seconds. A grant or revoke
therefore reaches new tool lists and new executor calls after about 30 seconds: the cache bound, plus the time until
the client's next request. Calls already running finish, and an MCP client may keep showing a tool list it fetched
earlier, but its executor calls fail after a revoke.

`workspace` admits only granted users. Before you switch a deployment from `*` or a user ID list to `workspace`, grant
every user who uses the executor today, or they lose the executor tools.

The comma-separated user ID list still works. Remove it once production and staging run `workspace` or `*`.

## Configuration

The gateway validates configuration before listening and retains a readonly configuration.

| Variable | Default | Meaning |
| --- | --- | --- |
| `MCP_ROLE` | Required | `gateway`, `executor`, or `renderer` |
| `HOST` | `127.0.0.1` | Listen address. The image sets `0.0.0.0` |
| `PORT` | `3000` | TCP port, from 1 through 65535 |
| `WORKSPACE_ORIGIN` | Required | HTTP(S) identity origin without a path or credentials |
| `WORKSPACE_TRANSPORT_URL` | `WORKSPACE_ORIGIN` | HTTP(S) transport origin. Used only to send requests |
| `MCP_PUBLIC_URL` | Gateway only | One or more comma-separated HTTP(S) endpoint URLs ending in `/mcp`, one per host that reaches this gateway. The first is canonical for startup defaults |
| `METRICS_TOKEN` | Unset | Bearer token for `/metrics`. Unset or empty hides the endpoint |
| `MCP_SYNC_BUDGET_MS` | `30000` | Import/export synchronous wait in milliseconds, 1 through 30000. Test and operations knob; lower it to force job polling without a large fixture |
| `MCP_MAX_CONNECTIONS` | `1024` | Maximum simultaneous gateway TCP connections per replica |
| `MCP_STAGING_DIRECTORY` | Required | Private 0700 directory owned by the gateway uid. Atomic JSON sidecars and byte files; startup and minute sweeps remove expired objects |
| `MCP_STAGING_USER_MAX_BYTES` | `2147483648` (2 GiB) | Combined staged upload/download bytes per user; in-flight bytes count too. Accounting is per gateway replica, refreshed from valid sidecars on startup and each minute |
| `MCP_STAGING_USER_MAX_PENDING_UPLOADS` | `20` | Pending upload reservations per user |
| `MCP_UPLOAD_HTML_VIEW_MAX_BYTES` | `524288` | HTML upload staging limit in bytes; tools always enforce the 512 KiB UTF-8 cap |
| `MCP_UPLOAD_BLOB_MAX_BYTES` | `536870912` | Blob upload/download staging limit in bytes; align with Workspace `maxBlobBytes` |
| `MCP_UPLOAD_OFFICE_IMPORT_MAX_BYTES`, `MCP_UPLOAD_MARKDOWN_ASSETS_MAX_BYTES`, `MCP_UPLOAD_SVG_ASSETS_MAX_BYTES`, `MCP_UPLOAD_TYPST_BUNDLE_MAX_BYTES` | `52428800` each | Per-purpose upload limits in bytes |
| `MCP_RESOURCE_CACHE_DIRECTORY` | `<OS temp dir>/univer-workspace-mcp-<uid>/resources` | Private directory where the SVG resource catalog caches downloaded SVG files. Public data shared by gateway users under the same uid |
| `MCP_OAUTH_CLIENT_ID`, `MCP_OAUTH_CLIENT_SECRET` | Unset | Confidential Workspace client with `tokenExchange` enabled. Set both or neither. Enables PAT and OAuth access token authentication |
| `MCP_DEV_SESSION_PASSTHROUGH` | Unset | `1` enables development session authentication. At least one of this and the client pair is required |
| `NODE_ENV` | Inherited | `production` forbids development authentication, and on the executor Node inspector flags (`--inspect*`) on the command line or in `NODE_OPTIONS`. The image sets `production` |
| `MCP_EXECUTOR_URLS`, `MCP_EXECUTOR_TOKEN` | Unset on gateway | Comma-separated executor HTTP(S) origins and the gateway-to-executor token of at least 32 characters. Set both or neither. The executor requires the token |
| `MCP_EXECUTOR_ALLOWED_USER_IDS` | Unset | `workspace` alone for the users Workspace grants with `db:executor-access`, `*` alone for every user, or comma-separated Workspace user IDs, trimmed. Empty values or entries are errors. Set the same value on the gateway and executor. Required in production on the executor and on gateways with `MCP_EXECUTOR_URLS`. Unset outside production allows every user |
| `MCP_EXECUTOR_CREDENTIALS` | `session` | Executor grant kind. Production requires `MCP_EXECUTOR_ALLOWED_USER_IDS` |
| `MCP_GATEWAY_EPOCH_STORE` | `memory` | Epoch store behind the `x-executor-key` Session ID sent to executors that advertise affinity: gateway-local state that the executor never opens. `memory` is correct for one gateway replica; `redis` is required once several replicas route the same keys and additionally requires `MCP_EXECUTOR_URLS` |
| `MCP_GATEWAY_REDIS_MODE` | `single` | Topology of the shared epoch store. `single` reads `MCP_GATEWAY_REDIS_URL`; `sentinel` asks the sentinels in `MCP_GATEWAY_REDIS_NODES` for the master named by `MCP_GATEWAY_REDIS_SENTINEL_NAME`; `cluster` follows redirections from the seeds in `MCP_GATEWAY_REDIS_NODES`. Options that contradict the mode fail startup instead of being ignored |
| `MCP_GATEWAY_REDIS_URL` | Unset | `single` only: `redis://` or `rediss://` URL of the shared epoch store, with optional credentials, database index and `family` query. Never logged. Forbidden in `sentinel` and `cluster` mode |
| `MCP_GATEWAY_REDIS_NODES` | Unset | `sentinel` and `cluster` only: comma-separated `host:port` endpoints, IPv6 as `[::1]:26379`. Sentinel endpoints for `sentinel`, seed nodes for `cluster` |
| `MCP_GATEWAY_REDIS_SENTINEL_NAME` | Unset | `sentinel` only: the monitored master set name, for example `mymaster` |
| `MCP_GATEWAY_REDIS_USERNAME`, `MCP_GATEWAY_REDIS_PASSWORD` | Unset | `sentinel` and `cluster` only: credential for the data nodes and, unless overridden, for the sentinels. Never logged. `single` mode takes credentials from `MCP_GATEWAY_REDIS_URL` |
| `MCP_GATEWAY_REDIS_SENTINEL_PASSWORD` | `MCP_GATEWAY_REDIS_PASSWORD` | `sentinel` only: sentinel credential when it differs from the data-node one. Never logged |
| `MCP_GATEWAY_REDIS_DB` | `0` | `sentinel` only: logical database index. Cluster nodes serve database 0 only, so a non-zero value fails startup |
| `MCP_GATEWAY_REDIS_TLS` | `0` | `sentinel` and `cluster` only: `1` enables TLS on the sentinel and data connections. `single` mode derives TLS from the `rediss://` scheme |
| `MCP_GATEWAY_REDIS_KEY_PREFIX` | `mcp:executor-epoch:` | Redis key prefix. Routing keys are stored as their sha256 hex digest, so no user or Unit ID appears in Redis. Epochs never expire |
| `MCP_EXECUTOR_CAPABILITIES_INTERVAL_MS` | `60000` | Periodic executor capability refresh in milliseconds, `0` through `86400000`. `0` disables polling; startup discovery, cold-start retries and the `/readyz` refresh stay. With polling off, an executor rollout or a renderer that starts later is only noticed after a gateway restart |
| `EXECUTOR_MAX_JOBS` | `2` | Per-executor concurrent conversion children. Queued jobs share the call deadline and never start after expiry |
| `EXECUTOR_JOB_HEAP_MB` | `256` | Each conversion child's V8 old-space cap in MiB via `--max-old-space-size`. Native allocations are outside this cap |
| `EXECUTOR_SHEET_LENS_CACHE_BYTES` | `536870912` (512 MiB) | Per-executor Sheet Lens cache budget in estimated bytes. Non-negative integer; `0` disables caching. Malformed values fail startup |
| `EXECUTOR_MAX_WORKERS` | `4` | Maximum cached Unit workers. Tune to the host's memory budget |
| `EXECUTOR_AFFINITY` | Unset | `header` alone. Set it where the platform routes on `x-executor-key` (FC session isolation); the executor advertises it in its capabilities and gateways then send per-key session IDs. Unset for a resident executor |
| `EXECUTOR_IDLE_TTL_MS` | `60000` | Idle worker lifetime |
| `EXECUTOR_QUEUE_TIMEOUT_MS` | `5000` | Maximum wait for a worker slot |
| `EXECUTOR_OPERATION_TIMEOUT_MS` | `25000` | Worker open and operation timeout |
| `MCP_RENDERER_URL`, `MCP_RENDERER_TOKEN` | Unset on executor | Renderer origin and executor-to-renderer token of at least 32 characters. Set both or neither on the executor. The token must differ from `MCP_EXECUTOR_TOKEN`; the renderer requires only `MCP_RENDERER_TOKEN`. Unset, render operations fail with the non-retryable `workspace-renderer-not-configured` |
| `RENDERER_MAX_RUNTIMES` | `2` | Renderer: maximum live render runtimes, one Chromium each. Measured on local Docker Desktop (architecture 7.1.1): throughput doubles from 1 to 2, a renderer container needs about 3 GiB for 2 runtimes (2 GiB was OOM-killed under Doc printing), 4 runtimes need about 4.5 GiB and stop scaling once the CPUs are busy |
| `RENDERER_QUEUE_TIMEOUT_MS` | `5000` | Renderer: maximum wait for a free runtime before a retryable `workspace-renderer-busy` |
| `RENDERER_OPERATION_TIMEOUT_MS` | `25000` | Renderer: runtime launch and operation timeout. A timed-out runtime is closed and replaced |
| `UNIVER_RENDER_BROWSER` | Image sets `/usr/bin/chromium` | Renderer: Chromium executable the render runtime launches |
| `UNIVER_LICENSE` | Generated development license | Executor runtime override. Without it, the executor reads the current runtime license from Workspace `GET /api/univer-license` at startup and every minute, keeping the generated license as fallback; the renderer reads its own `UNIVER_LICENSE` first and otherwise uses the license sent with the render request |
| `LOG_LEVEL` | `info` | Pino level, including `debug`, `warn`, `error`, `fatal`, `trace`, and `silent` |

The Workspace license endpoint serves only the runtime license. A configured `UNIVER_LICENSE`
wins and disables the fetch. When the fetch fails, the executor retains the last license it
received, starting from the generated development license; workers, conversion jobs and
renderer runtimes created afterwards use the current value, while pooled runtimes keep the
license they were created with.

The identity origin appears in `whoami` and repository URLs and controls repository
URL validation. `WORKSPACE_TRANSPORT_URL` can point to `host.docker.internal` for
Docker Desktop without changing those identities.

When one gateway serves several origins, set `MCP_PUBLIC_URL` to each origin's `/mcp`
URL separated by commas. The matching Host selects the protected resource, the
token-exchange `resource`, the origin of generated upload and download links, and
the Workspace origin used in browser links returned by tools. The first URL keeps
`WORKSPACE_ORIGIN` as its Workspace origin.

## Endpoints and tools

| Endpoint | Behavior |
| --- | --- |
| `GET /healthz` | Returns 200 without contacting Workspace |
| `GET /readyz` | No bearer required. Returns 200 when applicable checks pass, otherwise 503. JSON contains `status` and `checks` with `workspace`, `token_exchange` when OAuth is configured, and `executor` when configured, each `ok` or `failed`. Workspace checks use `WORKSPACE_TRANSPORT_URL` with two-second timeouts. The `token_exchange` check posts a token-exchange request with the gateway client credentials and no subject token, and passes only on `invalid_request`: Workspace returns that after it accepts the credentials and the exchange permission, before any token lookup, so a wrong `MCP_OAUTH_CLIENT_SECRET` makes the gateway unready. Until a compatible executor has been recorded since gateway startup, the executor check awaits discovery with its existing five-second timeout. Once recorded, this check stays ready even after executors stop or change version. Checks run concurrently. Responses use `Cache-Control: no-store` and contain no upstream details |
| `GET /metrics` | Prometheus text with a matching bearer token. Returns 404 when unset, or 401 with `WWW-Authenticate: Bearer` on mismatch |
| `GET /.well-known/oauth-protected-resource` and `/mcp` suffix | RFC 9728 metadata for the `MCP_PUBLIC_URL` matching `Host`: `{ resource: <matched URL>, authorization_servers: [WORKSPACE_ORIGIN], scopes_supported, bearer_methods_supported }`. No authentication, `Cache-Control: public, max-age=300` |
| `PUT /mcp/files/uploads/{id}?token=...` | Capability upload, 10-minute link; optional Content-Length, optional size upper limit, single successful PUT |
| `GET /mcp/files/uploads/{id}/page?token=...` | Static browser upload page, same capability and expiry, strict CSP |
| `GET /mcp/files/downloads/{id}?token=...` | 15-minute capability download, attachment and sandbox headers, private/no-store |
| `/mcp` | MCP Streamable HTTP. Validates that Host matches one configured `MCP_PUBLIC_URL` and, when present, Origin matches that URL's origin; then bearer authentication and toolset selection before SDK dispatch |
| Other paths | Returns 404 |

`/mcp` defaults to `core`. Use `?toolsets=core,files,admin` to select groups or
`?toolsets=all` for every group. Unknown names return HTTP 400 with the valid names.
Tools list in one fixed order: `core`, then `files`, then `admin`, each in the order below.
The principal kind also selects tools. The token exchange and `/api/session` report it.
An agent's `core` also lists `blob_upload`, `repo_create`, `repo_edit`, `repo_member_list`, `repo_member_write` and `space_node`, at the
end, so the one connection its host configures can set up a repository the agent owns and declare its checks in `.agents/checks.md`.
A person gets them only with `files` or `admin`. The server still refuses an agent's Trunk writes in a repository that requires checks
and that it does not own.
Every object with a Browser page carries `url`; a Node's `url` is its Browser page, a Unit's the pull request page with `?unit=`.

A bare repository slug resolves only when it uniquely matches a repository in `repo_list`.
Unknown or ambiguous slugs return `workspace-argument-invalid` with an owner/slug hint
and the matching owner/slug candidates when available.

| Tool | Arguments | Structured result |
| --- | --- | --- |
| `whoami` | None | `{ origin, subject: { id, name }, owner?, budget?, notice? }`. For an agent, `budget` reads Workspace and gives `used` and `limit` of `openWorktrees` (its open pull requests, at most 10) and `merges` (those it started in the last 24 hours, at most 50). Past either, `pr_create`, a fork's first write or `pr_merge` gets `AGENT_QUOTA_EXCEEDED`. `owner` is the person who claimed the agent. `notice` is the agent notice of [Authentication](#authentication): the handoff or owner facts to tell the user and, with `worktree:merge`, how the agent finishes a pull request. A person gets neither |
| `repo_list` | Optional `owner`, `type`, `limit` | `{ repos: [...] }`. Limit defaults to 30. Owner accepts a username or `@me`. Type accepts `personal` or `team` |
| `repo_view` | Required `repo` | Repository fields, `starCount`, `starred`, and `url`. Repository fields include `proposals`, `acceptAfterHours` and `capabilities`, what the caller may do there, such as `manageMembers` and `propose`, when the server reports all of them. Accepts owner/slug, owner/personal, a unique bare slug from repo_list, Space ID, or Workspace URL. A fork address shows the fork's upstream |
| `fork_create` | Required `repo` (a Team repository whose `capabilities.propose` is true), `name` | Fork `{ id, name, fullName, owner, upstream, state, worktree, createdAt }`. `upstream` is the repository with its `url`, `worktree` the open pull request with its `url` or null. Creating the same fork again returns it. Its owner and members may fork. Anyone else may fork a public repository whose `proposals` setting admits them, writes only their own proposals and holds at most 3 open ones there. A caller it does not admit gets `FORBIDDEN` with a message naming the setting, and an unclaimed agent past its 3 forks `AGENT_QUOTA_EXCEEDED` |
| `fork_list` | None | `{ forks: [...] }`: the caller's own forks, and those of agents the caller owns |
| `fork_view` | Required `fork` (`<owner>/<name>` or fork ID) | Fork. Another user's fork is `NOT_FOUND`, unless that user is an agent the caller owns. Only the fork's own owner writes through it |
| `fork_delete` | Required `fork` | `{ fork, worktree }`. Deletes only the fork. Its open pull request, `worktree`, stays an ordinary pull request of the upstream |
| `issue_list` | Required `repo`; optional `state` (default `open`), `labels`, `assignee`, `author`, `search`, `limit` (default 30) | `{ issues: [...] }` |
| `issue_view` | Required `repo`, `number` (`12`, `#12` or Issue URL); optional `comments` | Issue with `pullRequests`, the linked pull requests you may see, plus `timeline` when `comments` is true |
| `issue_create` | Required `repo`, `title`; optional `body`, `labels`, `assignees`, `nodes` | Issue |
| `issue_edit` | Required `repo`, `number`; optional `title`, `body`, `add_labels`, `remove_labels`, `add_assignees`, `remove_assignees`, `add_nodes`, `remove_nodes` | Issue |
| `issue_comment` | Required `repo`, `number`, `body` | Comment |
| `issue_set_state` | Required `repo`, `number`, `state` (`open` or `closed`); optional `reason` (`completed` or `not_planned`) and `comment`, only with `closed` | Issue |
| `issue_verdict` | Required `repo`, `number`, `verdict` (`submit`, `accept` or `send_back`); `body`, required for `submit` and `send_back` | Issue with `acceptance`. An assignee of any role submits. Whoever may close the Issue accepts, which closes it as completed, or sends it back. Repeating the latest verdict with the same body changes nothing. In a repository with an acceptance deadline, a submitted Issue nobody sends back in time is accepted with a `null` actor, and `acceptance.deadline` says when; a reopen restarts the clock |
| `pr_list` | Required `repo`; optional `state` (`open` default, `merged`, `discarded`, `all`), `author`, `search`, `limit` (default 30) | `{ prs: [...] }`. A Personal Space lists its owner's: the signed-in user's own, or those of an agent the user claimed. `pr_create` opens a pull request only in the user's own Personal Space |
| `pr_view` | Required `repo`, `number` (`12`, `#12`, pull request URL or Worktree ID) | Worktree (pull request), with `issue`, the Issue it serves, or null, and, for a reviewer, `checks`: the checks declared in trunk's `.agents/checks.md`, then other reported names, each with `state`, every result and `atMerge`. On a merged pull request `atMerge` is true when the checks are as its merge recorded them before trunk moved, and false when its merge recorded none, as for one merged before merges recorded checks, so they are computed now |
| `pr_create` | Required `repo`, `title`; optional `body`, `visibility` (`private` or `space`), `issue` (an Issue number in the same Team Space repository), `idempotency_key` | Worktree. Reusing a key returns the same pull request. An agent with 10 open pull requests gets `AGENT_QUOTA_EXCEEDED` |
| `pr_edit` | Required `repo`, `number`; at least one of `title`, `body`, `visibility`, `issue` (an Issue number in the same Team Space repository, or null to remove the link), `leave_out_trashed` (true leaves out every file in Trash or deleted, which `pr_merge` refuses with `FILES_IN_TRASH`; a ready pull request is reopened and marked ready again, even when a removal fails; a repository that requires checks needs them reported again) | Worktree |
| `pr_ready` | Required `repo`, `number`; optional `undo` | Worktree, now `ready` (or `draft` with `undo`) |
| `pr_check` | Required `repo`, `number`, `name`, `state` (`passed` or `failed`); optional `summary` | The check with every result on it. Needs review access and a ready pull request. The server binds the result to the current content; a later trunk edit to one of its files, or a reopen that changes it, leaves it out of date. Reporting again replaces your result on that content. A result counts only when its reporter may merge |
| `pr_merge` | Required `repo`, `number` | Worktree read back after the merge, now `merged`, with the Units that entered trunk (`name`, `unitId`, `nodeId`, `change`, `mergeResult`). Scope `worktree:merge`. Needs edit access to every changed file: the author, the person who claimed the authoring agent, or the Owner, an Admin or an Editor of a Team pull request visible to its repository. Calling it again finishes a merge that stopped partway (`merging`, or `merged` before the server finished it) for whoever started it, or anyone who may merge it |
| `search` | Required `kind` (`issues` or `prs`); optional `state`, `author`, `search`, `limit`, for Issues `labels`, `assignee`, `acceptance` (`submitted` or `sent_back`), and for pull requests `reviewable` | `{ issues: [...] }` or `{ prs: [...] }` across every repository. `reviewable: true` keeps the ready Team pull requests that others wrote and the caller may merge. Each pull request carries `capabilities`, what the caller may do with it now, such as `merge` |
| `browse` | Required `repo`; optional `number` (Issue or pull request) and `unit` | `{ url }` |
| `space_browse` | Required `repo` (a repository or a fork address); optional `parent` (Node ID), `recursive`, `resource_kind` (`none`, `univer`, `blob`), `unit_type` (only with `univer`) | `{ nodes: [...] }`. A fork lists its upstream without the files its pull request removes and with the files it creates; a created file's `url` opens it in the pull request |
| `space_find` | Required `repo` (a repository or a fork address), `query`; optional `resource_kind`, `unit_type` | `{ nodes: [...] }`, names containing the query |
| `share` | Required `node` (a file link `<identity origin>/nodes/<nodeId>` or a Node ID); optional `link` (`off`, `viewer`, `editor`) | `{ url, name, link, owner: { username, kind, claimed? }, expiresAt?, access? }`. `access` says who can open the link and, while Link Sharing is off, the next step the caller can take; the wording follows the caller, not the owner, so a person reading the file of an agent they claimed gets a person's step. The text content repeats these lines. Without `link` it only reads Link Sharing; with it, it writes first. Scope `publish`. Only the owner of a Personal Space can share. Turning the link on, or raising it to `editor`, needs a person in a browser: the server changes nothing and answers `INTERACTIVE_SESSION_REQUIRED`, and the tool error carries the confirm link to give the user (see [Confirm links](#confirm-links)). An unclaimed agent does not list `share`: the server answers its Link Sharing writes with `AGENT_NOT_ALLOWED`, and it shows its work with `claim`. A link of another origin is `workspace-origin-mismatch`. A file in a Team Space has no Link Sharing, in the browser either: the tool error is `workspace-argument-invalid`, names the repository, and points to `repo_member_write` and `repo_edit`. `expiresAt` appears while the owner is an unclaimed agent: the date that agent, and any link it turned on earlier, stops working unless the agent is used before then |
| `claim` | Optional `node` (file link `<origin>/nodes/<nodeId>` or Node ID) and `immersive` (requires `node`; defaults to `true` for `.univer.html` pages). Listed only for an unclaimed agent | `{ claimUrl, expiresAt }`: the agent's handoff link, `<identity origin>/claim/<code>` (with `?to=...` when `node` is passed to land directly on that file). Whoever opens it sees everything the agent owns, read-only and live, without signing in, private repositories included, and a person signs in there to take the agent. The link works for 7 days, or until a person takes the agent; the agent gives the same link again and calls `claim` again only when the link is lost or has expired. An agent keeps at most 10 working links. Scope `publish`, because the link shows the agent's files and the person who takes the agent becomes their owner |
| `unit_list` | Required `worktree` (Worktree ID or fork address) | `{ units: [...] }`, each with the pull request page `url`. A clean fork lists none |
| `unit_add` | Required `worktree`, `resource` (Resource ID of an existing file) | `{ unit }` |
| `unit_create` | Required `worktree`, `space` (a fork address names its upstream), `type` (`sheet`, `doc`, `slide`, `base`, `board`), `name`; optional `parent`, `from` (a file link or Node ID of a file the caller can open; not with a fork address), `idempotency_key` | `{ unit }`. Reusing a key returns the same Unit. With `from` the Unit is a copy of that file with its content and images, `type` must be its type, and the merged file records it as its source. An unreadable `from` is `workspace-not-found` |
| `file_upload_create` | Required `purpose` (`office-import`, `blob`, `html-view`, `markdown-assets`, `svg-assets`, `typst-bundle`), `file_name`, `media_type`; optional `size` (upper bound) | `{ upload: { upload_id, upload_url, page_url, expires_at, max_bytes } }`. Links last 10 minutes; ready uploads last one hour |
| `execute` | Required `worktree`, `unit`, `code` (at most 10 MiB UTF-8) | Bare `uvw execute --json` result `{ committed, value?, revision?, status?, valueTruncated? }` |
| `inspect` | Required `target`, `unit`, exactly one of `trunk: true` or `worktree`; optional `selectors`, `worksheet` (`id:<id>`, `name:<name>`, `index:N`; bare values are rejected) | Bare `uvw inspect --json` result `{ kind, unitId, ... }`. Targets match CLI, including `range`; selectors use CLI syntax such as `index:1`. No cursor; oversized results return `workspace-result-too-large` |
| `outline` | Required `unit` and exactly one of `trunk: true` or `worktree`; optional `at`, `from`, `depth` (`0`, `1`, `2`), `budget` (positive characters), `json` | Sheet-only map of sheets, regions, tables and columns. `{ unitId, scope, revision, text, warnings, next?, json? }` |
| `read` | Same Unit and scope; required `range`; optional `content` (`both` default, `display`, `formula`, `style`, `formula+style`), `max` (1 to 2,000 cells, default 500), `json` | Sheet-only cells; `json: true` includes typed values. Same result fields; pages end at whole rows |
| `find` | Same Unit and scope; required non-empty `terms`; optional `in` (`values` default or `formulas`), `case`, `sheets`, `from`, `max` (1 to 500 hits, default 50), `json` | Sheet-only hits. Same result fields |
| `screenshot` | Required `unit` and exactly one of `trunk: true` or `worktree`; optional `pages`, `contact_slide`, `tile`, `sheet`, `range`, `region`, `elements`, `padding`, `scale`, `idempotency_key` | `{ unitId, unitType, images: [{ name, width, height, size, page?, ... }] }`. Within the synchronous wait and at most 1 MiB in total, each PNG is also an MCP `image` content block after the text line and entries carry no link. Otherwise each entry carries a `download` link and there are no image blocks. A long render returns a job; `job_get` results always carry links. Options are the `uvw screenshot` flag values and are parsed with the CLI's own command, so rejections read like `uvw` (`workspace-argument-invalid`, or `workspace-render-input-invalid` from the renderer) |
| `import` | Required `upload_id`, `worktree`, `space`, `idempotency_key`; optional `type` (`sheet`, `base`, `doc`, `slide`), `name`, `parent` | Bare CLI import result plus `url`; `sourcePath` is the staged file name |
| `export` | Required `worktree`, `unit`, `format` (`xlsx`, `docx`, `pptx`) | `{ download, type }`; download expires in 15 minutes |
| `api_find` | Required `terms` (searched independently); optional `unit` (`sheet`, `doc`, `slide`, `board`, `base`, `pdf`), `kinds` (`class`, `interface`, `enum`, `type`, `const`, `method`, `property`, `getter`, `setter`, `enum-member`) | `{ text }` rendered by `@univer-cli/api-reference` with MCP tool hints; MCP text content carries the same text |
| `api_show` | Required `symbols`; optional `cursor` | `{ text, truncated?, cursor? }` rendered by `@univer-cli/api-reference` with MCP tool hints; class declarations render compact member outlines and oversized batches page by characters (below) |
| `skill_source_read` | `source`, optional `skill`, `path`, `cursor` | Resolves a pinned GitHub, skills.sh, ClawHub or Space zip/folder source; returns candidates, a Skill with scan findings, or a text page. Does not import or publish |
| `skills_read` | Optional `repo`, `name`, `resource`, `full`, `cursor` | Without `name`: `{ skills, diagnostics, repository }`. Entries include `name`, `description`, `source`, invocation flags and optional `path`, `argumentHint` and `metadata`. With `name`: `{ name, source, content, resources?, binaryFiles?, files? }`. With `resource`: `{ name, source, path, content }`. Text resources include a `readCommand` |
| `html_view_styles` | No arguments | `{ default, styles: [{ id, name: { en, zh }, mood: { en, zh } }] }` from the built-in Skill snapshot. Scope `read`, no executor |
| `html_view_save` | Exactly one of `html` or `html_upload_id`; required `idempotency_key`; new page `space`, `name`, optional `parent`; revision `page`, `etag`; optional `worktree` (Worktree ID or fork address), or `repo` and `pr` | `{ draft: { id, kind, state, name, space, resource?, previewUrl, expiresAt, repositoryVisibility, privateSourceUnitIds } }`. Scope `write`; the user previews and publishes in Workspace |
| `html_view_read` | Exactly one of `resource` or `draft`; optional `worktree` with `resource` | `{ resource, node, space, name, html, etag, shareUrl, access?, handoffUrl?, handoffExpiresAt? }`, or `{ draft, resource?, space, name, html, etag?, previewUrl }` for a draft. Gateway-only bounded inline read |
| `html_view_draft_get` | Required `draft` (Draft ID) | `{ draft: { id, kind, state, name, space, previewUrl, expiresAt, resource?, node?, etag?, shareUrl?, access?, handoffUrl?, handoffExpiresAt? } }`. Scope `read`, no executor; publication fields appear only when published |

`outline`, `read` and `find` accept only Sheet Units. Other types return
`workspace-sheet-lens-unit-type-unsupported` and direct the caller to `inspect`.
Their `text` starts with `unit <id> [trunk, rev=<n>]` or
`unit <id> [worktree <id>, rev=<n>]`, followed by the trimmed body and one
`note: <message>` line per warning. MCP text content contains this same text.
All three tools include the structured Lens result in `json` only with `json: true`,
matching the CLI's `--json`. Without it, the result carries only `unitId`, `scope`,
`revision`, `text`, `warnings` and optional `next`. `trunk: false` is accepted with
`worktree`, as for `inspect`. `read.max` is at most 2,000 cells and `find.max` at most
500 hits. These count limits do not guarantee a result fits the 100,000-character
limit. Narrow the request or omit `json` if the result is too large.
When more remains, `next` is `{ tool, arguments }`. Pass `arguments` unchanged to
`tool`; it preserves the Unit, scope and original options with the new cursor.
The final text line gives the same next call in neutral tool syntax.

A fork address `<owner>/<name>` from `fork_create` works as `worktree` in `execute`, `unit_list`, `unit_add`, `unit_create`,
`import`, `inspect`, `outline`, `read`, `find`, `screenshot`, `print_pdf`, `html_view_read` and `html_view_save`, and is the only
`worktree` that `blob_download` and `blob_replace` take. The gateway resolves it through Client Core before
the tool runs, so the executor and the result see a Worktree ID or trunk. A reading tool reads the fork's open Worktree when
it holds the Unit, and the upstream trunk otherwise, so `scope` and `next` say `trunk` for a file the fork has not changed.
Such a file also reads its formulas and embeds from trunk, even when they point at a file the fork changed. `execute`,
`unit_add`, `unit_create` and `import` always write the fork's open Worktree through `POST /api/forks/{forkId}/units`, which
first adds the upstream file, and opens the Worktree on the fork's first write. A write while that pull request is ready fails
with `FORK_WORKTREE_NOT_DRAFT`. Every other `worktree` argument rejects a fork address with `workspace-argument-invalid`
and asks for the `worktree.id` from `fork_view`. Every `repo` and `space` argument other than those of `space_browse`,
`space_find`, `repo_view`, `unit_create` and `import` resolves repositories only, and a fork address there is
`workspace-argument-invalid` naming the fork's upstream and pull request number. So no tool writes the upstream trunk
through a fork.

`read`, `find`, `inspect`, `outline` and `screenshot` also take a file link, `<identity origin>/nodes/<nodeId>`, as `unit`.
The gateway reads the Node as the caller and passes its Unit ID on, so the result and `next` carry the Unit ID. This is how a
caller reads a shared file with `trunk: true`. A link of another origin is `workspace-origin-mismatch`; a link to a file that
is not a Unit is `workspace-argument-invalid`. The tool descriptions do not mention it; the `share` description does.

The executor resolves each Unit and revision through caller-authenticated Workspace
HTTP before consulting its one `WorkspaceSheetLensEngine`. Cache keys include the
user, origin, scope, Unit type, Unit ID and revision. Exports use the existing
caller-bound runtime, including its grant, deadline and usage observer.
`content.sheet-lens` uses the inspect route and FIFO, read effect, auth/revision
reruns, and a 1 MiB RPC response cap. The gateway's normal result limit also applies.
The 512 MiB default and the executor's 1,000,000-cell outline limit are operator
decisions recorded in [large-sheets.zh-CN.md](../../docs/design/sheet-outline/large-sheets.zh-CN.md):
a fully modelled 1,000,000-cell sheet keeps about 282 MiB of heap and is estimated at
about 352 MB, so it fits the cache alone. Size the executor's container for the cache
plus workers and transient exports; [`compose.verify.yml`](docker/compose.verify.yml)
declares no executor memory limit. Oversized Units still return a result and an
uncached warning. Modelling runs on the executor's main thread (issue #369).

`files` toolset:

| Tool | Arguments | Structured result |
| --- | --- | --- |
| `blob_get` | Required `resource` | `{ node, resource }` |
| `blob_upload` | Required `upload_id`, `space`, `idempotency_key`; optional `name` (defaults to uploaded file name), `parent`, `media_type` | CLI `{ upload }` shape plus `upload.url`. Publishes directly, requires `publish` |
| `blob_download` | `resource`; optional `worktree` (fork address only) | `{ download: { url, expires_at, file_name, media_type, size }, etag, draft? }`. With a fork, the bytes are the caller's pending draft of the file in the fork's pull request, named by `draft`, or the upstream file; `etag` is the upstream's either way |
| `blob_replace` | `resource`, `upload_id`, `etag`, `idempotency_key`; optional `worktree` (fork address only) | `{ replacement: { operationId, resourceId, etag } }`. With a fork, `{ draft }`: the bytes become a draft in the fork's pull request, which its merge publishes, and the upstream does not change. A page is `HTML_VIEW_DRAFT_REQUIRED`. Destructive, requires `publish` |
| `asset_download` | `id`, `worktree` | `{ download: { url, expires_at, file_name, media_type, size } }` |
| `compile_markdown` | `markdown`; optional `assets_upload_id`, `title`; target options imply `apply: true` when omitted; explicit `false` rejects them | CLI compile result with `committed`, `targetUnitId`, diagnostics and materialized `sourceMap`; compile-only also returns `javascript` |
| `compile_typst` | `bundle_upload_id`; optional `apply`, `worktree`, `space`, `parent`, `idempotency_key`; destination options imply `apply: true` when omitted; explicit `false` rejects them | Compile-only returns `javascript`, `diagnostics`, `previews`, `compiledTargetUnitId`, `committed: false`; apply returns `committed: true` and `unit`. May return a job handle |
| `compile_svg` | `svg`; optional `assets_upload_id`, `estimate_text_size`, `page`, `add`, `apply`, `worktree`, `unit`; `worktree` or `unit` implies `apply: true` when omitted; explicit `false` rejects them | Facade `code`, lints, warnings, viewport and text measurement; apply adds `applied` commit fields |
| `export_markdown` | `worktree`, `unit`, `source_map`, `blocks` | Current Markdown in Univer directive syntax (not GitHub Markdown), revision, source map, diagnostics and `assets: [{path, download}]`. `source_map` must come from the last `compile_markdown` or `export_markdown` of the Doc |
| `print_pdf` | Required `unit` and exactly one of `trunk: true` or `worktree`; optional `idempotency_key` | `{ unitId, unitType, pageCount, download }`; the PDF link expires in 15 minutes. Base Units are rejected with the CLI's message. A long print returns a job, like `export`. Layout follows the renderer's default page; there are no paper, orientation, range or fit options |
| `lint` | Required `unit`, `worktree`; optional `pages` (`1,3-5,cover` or `all`) | The bare `uvw lint --json` report `{ kind, unitId, unitType, coverage, findings }`. Slide Units only. Other Unit types return `workspace-unit-layout-lint-unit-type-unsupported`; a bad `pages` is `workspace-argument-invalid`; no trunk, as in the CLI. Always synchronous |

`admin` toolset:

| Tool | Arguments | Structured result |
| --- | --- | --- |
| `repo_create` | Required `slug`; optional `name` (defaults to the slug), `description` (at most 350 characters), `proposals` (`members`, the default, `accountable` or `anyone`) | Repository with `url`. Takes effect immediately. The repository is private, and `repo_edit` makes it public. An agent owns the repository it creates. An unclaimed agent owns at most 3 (`AGENT_QUOTA_EXCEEDED`). `proposals` says who besides members may fork and propose while the repository is public: `accountable` admits any person or claimed agent who can read it, `anyone` also unclaimed agents |
| `repo_edit` | Required `repo`; at least one of `name`, `description`, `visibility` (`public` or `private`), `proposals` (`members`, `accountable` or `anyone`), `acceptAfterHours` (1 to 720, or `null` for off), `slug` | Repository with `url`. Takes effect immediately; a new slug breaks old references. `visibility` `public` needs a person in a browser: the server changes nothing and answers `INTERACTIVE_SESSION_REQUIRED`, and the tool error carries the confirm link to give the user (see [Confirm links](#confirm-links)). An unclaimed agent gets `AGENT_NOT_ALLOWED` instead. The owner or an admin may change `proposals` and `acceptAfterHours`, the hours after which a submitted Issue nobody sent back is accepted by deadline, and turning it on or lowering it accepts every submitted Issue already past the new deadline within a minute; moving back to `members`, or making the repository private, freezes non-members' drafts, and their ready pull requests stay for review |
| `repo_member_list` | Required `repo` (a Team repository) | `{ owner, members }`. `owner` and each member's `user` and `grantedBy` are `{ id, username, displayName }`; a member also has `role` (`admin`, `editor`, `viewer`), `createdAt` and `updatedAt` |
| `repo_member_write` | Required `repo`, `action` (`add`, `edit`, `remove`), `user` (a username or user ID); `role` for add and edit | The member, or `{ removed }` with the username. Takes effect immediately. `add` finds the user through user search, which finds a claimed agent by its username and never an unclaimed or stopped one; adding someone who is already a member changes their role. `edit` and `remove` take a current member, so a stopped agent can still be removed, and a member can remove themselves. Without `capabilities.manageMembers` the server answers `FORBIDDEN`. Adding a member or raising a role needs a person in a browser: the server changes nothing and answers `INTERACTIVE_SESSION_REQUIRED`, and the tool error carries the confirm link to give the user (see [Confirm links](#confirm-links)). An unclaimed agent gets `AGENT_NOT_ALLOWED` instead. An agent can be an admin only of a repository an agent owns, and an unclaimed agent cannot be a member: both return `AGENT_NOT_ALLOWED` with a sentence saying so |
| `label_list` | Required `repo` | `{ labels: [...] }` with `openIssueCount` |
| `label_write` | Required `repo`, `action` (`create`, `edit`, `delete`), `name`; `color` for create; optional `new_name`, `color`, `description` | Label, or `{ deleted }` |
| `space_node` | Required `action` (`create`, `rename`, `move`, `trash`); `repo` and `name` for create, `node` for the rest, `name` for rename, exactly one of `parent` and `root` for move | `{ node }`, or `{ trashBatch }` for trash. Takes effect immediately |
| `pr_discard` | Required `repo`, `number` | Worktree, now `discarded`. Cannot be undone. Only when the user asked |
| `pr_revert` | Required `repo` and exactly one of `number` (a merged pull request) and `issue` (every merged pull request linked to it); optional `apply` | Without `apply`, the plan and nothing changes: `{ applied: false, pullRequests, canRevert, refusal, items }`. With `apply: true`, `{ applied: true, operation, items }`; `operation.state` is `failed`, with `operation.error`, when nothing was reverted, and an Issue then gets no `reverted` verdict. Each item says what the revert does to one file (`restore`, `trash`, `recover`, `none`) and its state; a `blocked` file has `laterEdits` and stays as it is, because only a person in the browser may overwrite it. A gated agent in a repository that requires checks gets `AGENT_NOT_ALLOWED`. Only when the user asked |
| `resources_registries` | None | `{ registries: [{ id, resourceCount, groupCount, tagCount, colorEditableCount }] }` |
| `resources_find` | Required `query`; optional `registry`, `limit` (default 30) | `{ query: { queries, registries }, resources: [...], total, limit }`, equal to `uvw resources find --json` |
| `resources_export` | Required `handles` (`<registryId>/<resourceId>`); optional `cursor` | `{ resources: [{ handle, svg }], failed: [{ handle, code, message }] }`. The SVG text itself, written nowhere. A page may carry `truncated` and `cursor` |

### Confirm links

Only a person signed in to Workspace in a browser lets more people see data. Three tools can ask for that: `repo_edit`
with `visibility` `public`, `repo_member_write` adding a member or raising a role, and `share` turning the link on or
raising it to `editor`. For any connection, a person's included, the server changes nothing and answers
`403 INTERACTIVE_SESSION_REQUIRED` with the path of a confirm page. The tool error message ends with a sentence
telling the caller to give the user that link, and `detail.url` carries it as an absolute URL on the identity origin.
A `url` that resolves to another origin is dropped. The person opens the link, sees the change and its consequence,
and confirms or gives up. A call that keeps or lowers the stored access, such as making a repository private, removing
a member or turning a link off, runs as before.

An unclaimed agent has no person to confirm for it. Every such call returns `AGENT_NOT_ALLOWED` with a message
telling it to give the user its handoff link from `claim`.

## SVG resource catalog

`resources_*` run `@univer-cli/resource-library` 1.4.0 with the catalog manifest of `@univerjs-pro/cli-assets` 0.1.0,
the same library and manifest the CLI uses; the gateway never imports `apps/cli`. Registry listings and searches read the
manifest. `resources_export` downloads each SVG the first time it is requested, over HTTPS from the catalog hosts (the gateway
needs outbound network access), stores it in `MCP_RESOURCE_CACHE_DIRECTORY`, and returns its text. The cache holds public
catalog data and is shared by all users. Differences from `uvw resources`: `query` and `registry` take one value each (the CLI
accepts several), and `resources_export` returns `{ resources, failed }` with the SVG text where the CLI returns
`{ exported, failed }` with file paths (a single handle without `--out` prints `{ handle, svg }`). A handle the library rejects
is listed in `failed` with its code, as in the CLI, and does not fail the call. Export pages by handle: when the SVGs
would exceed 100,000 characters, the page stops before the one that does not fit and carries `truncated: true` and a `cursor`.
A single SVG larger than the limit is `workspace-result-too-large`.

`@univer-cli/resource-library` 1.4.0 does not confine cache symlinks. The gateway guards its cache through the library's
public `ResourceCache` interface while an upstream fix is needed. It creates the root, missing parents and registry
directories with mode `0700`. Before each cache read or write, it recreates missing roots and gateway-created parents,
then checks the root and gateway-created parents with `lstat` for real directories owned by the current uid without
group or world write permission. Registry directories receive the same checks and must resolve inside the cache root. Exported files
must be regular files, refuse symlinks on open, match the device and inode checked before opening, and resolve inside
the root before their text is returned. Registry listing and search do not access the cache. Unsafe caches fail SVG
exports with `workspace-resource-cache-unsafe` and an internal-error log without file contents.
Other filesystem failures return `workspace-internal-error` and log the original cause without SVG contents.
An existing `MCP_RESOURCE_CACHE_DIRECTORY` must meet these ownership and permission requirements; the gateway does not
change existing permissions or migrate the old default cache.

## Reference, Skills and server instructions

`@univer-cli/api-reference` is the same offline Facade API index and text presenter the CLI uses.
`api_find` and `api_show` return its compact rendered text wrapped as `{ text }` (with MCP tool hints
pointing to `api_find` and `api_show`), and put the same text directly in MCP `content`.

The server declares the MCP Skills extension (SEP-2640), `io.modelcontextprotocol/skills`.
`skills/list` returns twelve Skills with static SHA-256 digests and resource URIs under
`skill://univer-workspace/<name>/`. Read `skill://univer-workspace/core/SKILL.md` first.
`resources/list` lists each Skill's entry file; the extension's `resources` arrays list all
references and templates, readable through `resources/read`.

The build assembles the MCP-specific `core`, `html-view-creator` and `skill-creator` from `apps/mcp/skills` and nine shared domain
Skills from `apps/cli/skill-data` into `dist/skill-data`. The CLI's `core` remains CLI-only.
The gateway loads that directory once at startup and never imports or reads `apps/cli` at runtime.
The extension and `skills_read` serve the same built-in catalog snapshot and bytes.
Custom Skills are available only through `skills_read`, never through `skill://` resources.

For clients without the extension, call `skills_read` with name `core` first. Without arguments it
lists built-ins plus live custom Skills from the caller's Personal Space under `.agents/skills/<name>/SKILL.md`.
Pass `repo` to include that repository's Skills when the caller is an owner or member.
The repository layer replaces a personal Skill of the same name. Built-in names are reserved.
When the repository is the Personal Space, it is loaded once as the repository layer.
The result includes `diagnostics` for invalid, oversized, reserved, shadowed or duplicate Skills and
`repository` as `loaded`, `not-member` or `no-repository`. Missing or forbidden repositories
and Workspace failures remain tool errors.

Each entry includes `source` (`builtin`, `user` or `repository`), `modelInvocable` and
`userInvocable`, plus a custom Skill's `path` and optional `argumentHint`.
Optional `metadata` passes through the frontmatter's string-to-string map for custom and built-in Skills.
Entries without frontmatter `metadata` omit the key.
Duplicate `.agents` folders at the Space root, `skills` folders under `.agents`, Skill-name folders
under `skills`, or `SKILL.md` Blobs in a Skill folder each produce one `duplicate` diagnostic
with the layer's `source` and the ambiguous `path`. Discovery skips that ambiguous subtree
regardless of API listing order. The other source layer still loads.
Built-ins are user-invocable only with explicit `user-invocable: true` frontmatter.
`skill-creator` and `html-view-creator` are user-invocable. Invoke `/skill-creator <request>` in the browser
Agent to create or edit a Skill draft for human publication, or `/html-view-creator <request>`
to build or change a live Sheet-backed page draft for human publication. External Skill import support is
pending. Other built-ins stay out of the `/` menu. Every built-in stays out of the
browser's catalog reminder, including user-invocable ones.
Discovery processes at most 100 Skill folders per layer. `SKILL.md` must be downloadable,
valid UTF-8 without NUL, at most 64 KiB, and pass the SDK's frontmatter validation.
With a name, the result includes `source`, `content` and optional text `resources`.
Up to 100 additional Blob files are classified. Downloadable UTF-8 files without NUL up to
256 KiB are text. Other files appear only as `binaryFiles` metadata with path, byte size and media type.
`resource` accepts only a text path in that manifest. `full: true` includes text files under references/ only; templates/ and styles/ require resource.
Long resources retain cursor paging. Repeat `repo`, `name` and `resource` with the cursor.
Oversized full results return `workspace-result-too-large` and require individual resource reads.
The MCP `core` maps shared operation names to tools and explains uploads and download links.
If a named tool is absent from the connection's tool list, that step is unavailable; tell the user
instead of guessing. Admin tools require `?toolsets=admin` or `?toolsets=all`, except the five an agent also gets in `core`.

The server `instructions` carry the `core` Skill's workflow rules for clients without Skill support (ChatGPT,
WorkBuddy): find the file, open a pull request, write, read back to verify, then mark ready and merge, or hand the
review link to the user, as the granted scopes decide.

Result size: a tool result whose `structuredContent` would exceed 100,000 characters is never sent whole.
`api_show` and `skills_read` page oversized text (`api_show` batches and long Skill `resource` files) by characters. A page
has `truncated: true` and an opaque `cursor`; calling the same tool with the same arguments and that cursor
returns the next page, and the last page has neither field. The cursor is stateless. It encodes the offset
and a digest of the other arguments, so reusing it with different arguments is `workspace-argument-invalid`.
A committed `execute` keeps `committed`, `revision` and `status` when its value exceeds either
this limit or the executor response byte limit. It omits `value`, sets `valueTruncated: true`,
and confirms the write in the text summary. Do not repeat that write to recover its value.
Other tools, uncommitted `execute`, and `skills_read` with `full` return `workspace-result-too-large` when it would exceed the
limit. For `skills_read` with `full`, read the skill without `full`, then each resource with `resource`,
following its cursor when paged. Other oversized results tell the agent to narrow the request.

`skill_draft_create` (`core`, `write`) saves textual Skill files or copies a pinned source through `from: { source, skill, overrides? }` to a personal or repository
Space as an author-owned draft. Supply `name`, `destination: { personal: true }` or
`destination: { repo: "owner/slug" }`, exactly one of `files: [{ path, text }]` or `from`, `review` (possibly empty),
and `idempotency_key`. Optional `replace` and `keep` preserve the server's replacement
semantics. Reuse the key with identical input on retry. The returned `draft` includes
an absolute identity-origin `previewUrl`, state, expiry, scan findings, verified review,
unverified review count, compatibility and removed paths. The author must publish on
the draft page before the Skill exists. Ask-mode connections must switch to Auto to create.
`skill_draft_get` (`core`, `read`) takes `{ draft: "<id>" }` and returns the same metadata
with state `pending`, `published`, `rejected`, `expired` or `conflicted`.

Every tool declares a scope (`read` for `whoami`, `repo_list`, `repo_view`, `fork_list`, `fork_view`, `issue_list`, `issue_view`, `pr_list`, `pr_view`,
`search`, `browse`, `space_browse`, `space_find`, `unit_list`, `api_find`, `api_show`, `skills_read`, `html_view_styles`, `skill_source_read`, `skill_draft_get`, `job_get`, `blob_get`, `label_list`, `repo_member_list`, `resources_registries`, `resources_find` and `resources_export`; `write` for `fork_create`, `fork_delete`, the Issue tools, `pr_create`, `pr_edit`,
`pr_ready`, `pr_check`, `unit_add`, `unit_create`, `skill_draft_create` and `label_write`; `publish` for `repo_create`, `repo_edit`, `repo_member_write`, `space_node`, `share` and `claim`; `worktree:merge` for
`pr_merge`, `pr_discard` and `pr_revert`) and all three annotations (`readOnlyHint` is true only for the read tools, `destructiveHint` is
true only for `fork_delete`, `repo_edit`, `repo_member_write`, `label_write`, `space_node`, `pr_merge`, `pr_discard` and `pr_revert`, `openWorldHint` is false) and an output schema. The scopes come from the exchange (unknown
names are ignored); development passthrough grants all of them. A connection without the tool's scope gets the tool error `workspace-scope-required`.
People choose between two tiers, on the connect page and in the personal access token dialog: read only grants `read`, and read and write grants all four scopes.
The four scopes stay internal, used by the exchange, the tool checks and Web Agents' per-call approvals. Personal access tokens created with a narrower list keep it.
Invalid arguments return `workspace-argument-invalid` with the validation issues in `detail`; a result that
violates a tool's output schema is an `internal_error`. A write whose outcome is unknown returns
`workspace-result-unknown`. Unconfirmed changeset submission and commit failures carry their cause in
`detail.cause`; their outcome is `tool_error`, or `timeout` for timeouts. Definite rejections pass through
as `WORKSPACE_RUNTIME_CONFLICT`, `WORKSPACE_RUNTIME_PULL_REQUIRED`, or `WORKSPACE_RUNTIME_COMMIT_INVALID`.
The executor reruns `content.execute` once, and reruns `content.inspect` and `content.sheet-lens`
up to three times on a pull revision mismatch
(`workspace-result-mismatch`) or a `workspace-runtime-target-stale` Unit draft-head change. Client
Core raises both only while a worker opens or pulls, before the script runs and before any commit, so
a rerun cannot repeat a write. Reads are idempotent and can encounter revision races from writes
by other users, replicas, or routes outside the queue. Each read revision rerun waits a jittered 25 to 100 ms before resolving
the target again. Writes keep one revision rerun without backoff.
The executor puts `content.execute`, `content.inspect` and `content.sheet-lens` in one FIFO queue per user, scope and Unit.
Reads wait for earlier writes, so a continuous write stream from that user cannot race the
revision selected by inspect or Sheet Lens. Reads also take turns with other reads. Different users, Units and scopes have
independent queues. Worktree inspect, Sheet Lens and execute share a scope; trunk reads have their own scope.
Queue wait counts against the original deadline. A call that times out while queued returns
`workspace-executor-timeout` with `started: false`. Revision reruns remain a fallback for writes
outside this queue; retries alone cannot resolve a race against continuous writes.
`content.execute`, `content.inspect`, `content.sheet-lens`, `exchange.export`, `markdown.export`, `htmlView.validate`,
`htmlView.draft` also recover once from a worker's Workspace 401 when that worker holds a
different session from the current call. `htmlView.*` reads the Unit through the runtime
before any Blob write, so a 401 there never follows a write, and Blob writes are idempotent by key.
Replacement is limited to that worker; its rejected session's verifier
entry is evicted. A revoked session also reads as HTTP 403 from trunk collaboration endpoints, so a 403 from a
worker made for another session is treated as stale in the same way; a 403 for the call's own session is a real
permission error and passes through unchanged. A 401 for the call's own session returns `workspace-authentication-required`
with the SDK cause in `detail.cause`. When the rejection came from a worker made for another session
and no rerun happens (op without `auth`, under five seconds left, or the rerun already used),
the call returns `workspace-executor-timeout` with `detail: { retryable: true, started: false, cause }`
instead: the caller's own session was never tested, so the client stays signed in and retries on
the replaced worker.
Commit-phase failures are never rerun. Auth is permitted once for every operation that declares it.
Revision is permitted three times for reads and once for writes that declare it. Every rerun requires
at least five seconds left in the original deadline, checked again after read backoff. Other reads (`exchange.export`, `markdown.export`, `htmlView.*`) do not declare `revision`.
Import and diagnostics do not rerun. Import can create a Unit, and diagnostics uses the
current session without a cached worker. Office conversion children have no Workspace credentials;
export's auth recovery applies only to its parent-side runtime read.

| Operation | Rerun reasons | Rationale |
| --- | --- | --- |
| `content.execute` | `revision`, `auth` | Runtime rejection precedes script execution and commit. |
| `content.inspect`, `content.sheet-lens` | `auth`, `revision` | Shares the same-user Unit queue with execute. Retries revision races from other routes up to three times with jittered backoff and replaces a stale worker once. |
| `exchange.export` | `auth` | The parent reads before credential-free conversion. |
| `render.screenshot` | `auth`, `revision` | Shares the same-user Unit queue with execute and inspect. The runtime reads precede the credential-free renderer call, so a rerun repeats no write. |
| `render.printPdf`, `render.lint` | `auth`, `revision` | Same as `render.screenshot`. |
| `htmlView.validate`, `htmlView.draft` | `auth` | Runtime reads precede Blob uploads or replacements. |
| `markdown.compile` | None | Creation can write a Unit before a runtime rejection; block updates enter the write path before runtime execution. Do not replay the whole handler. |
| `markdown.export` | `auth` | Native block and asset export only reads; a stale worker rejection cannot follow a write. |
| `typst.compile` | None | Creation can write a Unit before a runtime rejection. Do not replay the whole handler. |
| `svg.compile` | `auth` | Compilation is pure and a stale-worker rejection precedes commit. This route does not yet share the per-Unit queue. |
| `exchange.import` | None | Unit creation can already have started. |
| `diagnostics.probe` | None | Uses the current session without a cached worker. |

Reruns add worker time to the same usage event. Executor logs record `mcp.executor_rerun`
with `reason`, and its executor-token-protected `/metrics` exposes
`mcp_executor_reruns_total{reason="auth"|"revision"}`. The version 1 usage event is unchanged.
Queued calls cancelled before acquiring a lease return `workspace-executor-timeout` with
`detail: { retryable: true, started: false }`; they never execute later. A started write
that exceeds its deadline still has an unknown result.
Read deadlines return `workspace-executor-timeout` with `detail.retryable: true`, including when
the deadline aborts a Workspace HTTP request.
Uncoded errors from user script execution return `workspace-script-failed`, the CLI's exact
message, and `detail: { name }` when the error has a name. Generated inspection script failures and other
uncoded executor failures remain logged `workspace-internal-error`s. Invalid inspection output is
`workspace-runtime-result-invalid` with an `internal_error` outcome.
Oversized requests, protocol version mismatches and budgets exhausted before sending are
actionable `tool_error`s. Only connection failures known to precede delivery and HTTP 503
mark a replica down and permit failover; HTTP 413 and 426 do neither.
Tool failures preserve Client Core's
`{ code, message, detail }` as compact JSON in the first `content` text block and set
`isError: true`. Errors omit `structuredContent` and omit `detail` when absent.
Successful results keep `structuredContent` and include the complete result in the
first text block. The default text is compact JSON. `share` uses its complete text
rendering; `outline`, `read`, and `find` use their rendered `text`, followed by the
compact `json` value on a new line when present. Running jobs and truncated
`execute` results put their note on the first line before the JSON. Images follow
the text block.
Authentication failures return HTTP 401 and
`WWW-Authenticate: Bearer resource_metadata="<matched public origin>/.well-known/oauth-protected-resource/mcp"`,
adding `error="invalid_token"` when a presented bearer is rejected. Both this 401 and protected-resource
metadata carry `Access-Control-Allow-Origin: *`; the 401 also exposes `WWW-Authenticate`.
The CORS headers make protected-resource metadata readable from browsers. Cross-origin browser calls
to `/mcp` remain refused by the Origin check.

Requests may provide `x-request-id` matching `^[a-zA-Z0-9._-]{1,128}$`.
The gateway generates a UUID otherwise, echoes it, and forwards it to every Workspace request.

## Usage event contract

Logs use pino JSON on stdout. Each authenticated `tools/call` emits one
`mcp.tool_call` event at info level, except deduplicated import/export/compile_typst retries.
Import/export emit their original event once when the work settles, including its real costs and total elapsed time.
Returning a job handle does not emit an early success event. Joined retries do not emit a second conversion event.
Every `job_get` emits its own read event with `executor: none` and zero costs.
Reused calls carry `_meta["univer.workspace.deduplicated"]: true` on the MCP response so evidence
collectors can distinguish a cached normal result from a newly completed conversion without changing `structuredContent`. Keep `LOG_LEVEL=info` to collect usage events.
Request logs include only the method, path, request ID, status, and duration.
Header redaction protects authorization and cookie fields. Logs exclude raw tool arguments.

The version 1 event has these fields:

| Field | Type and meaning |
| --- | --- |
| `event` | `"mcp.tool_call"` |
| `schema_version` | `1` |
| `ts` | ISO timestamp |
| `request_id` | Non-empty correlation ID |
| `trace_id` | Request `_meta.traceparent`, or null |
| `user_id` | Authenticated Workspace user ID |
| `principal_kind` | `"human"` or `"agent"`, the kind of that user |
| `principal_category` | `"human"`, `"agent_claimed"` or `"agent_unclaimed"`; separates an agent a person has claimed from one nobody has |
| `auth_kind` | `"pat"`, `"oauth"` or `"dev"` |
| `client_id` | The PAT ID for `pat`, the OAuth `client_id` for `oauth`, `"dev"` for `dev` |
| `client_name`, `client_version` | Request clientInfo in 2026-07-28. Both null in stateless 2025-11-25 |
| `tool`, `toolset` | Tool name and the group it belongs to, `admin` for `repo_create` even on an agent's `core` connection. Unknown tools use `unknown` and `core` |
| `repo` | Resolved Space ID for repository-scoped tools, otherwise null |
| `node_id` | Optional Node ID of the file a successful `share` call read or set; omitted for other calls |
| `unit_type` | Runtime Unit type for executor tools, otherwise null |
| `outcome` | `ok`, `tool_error`, `auth_error`, `rate_limited`, `timeout`, or `internal_error` |
| `error_code` | For `tool_error` or `timeout`, the same `code` parsed from the tool result's first `content` text block, including Workspace codes such as `NOT_FOUND`; otherwise null |
| `duration_ms` | Non-negative total gateway duration including authentication |
| `executor` | `cold_start` or `warm` from the runtime observer; `none` when no worker operation was reported |
| `cache` | Optional `hit` or `miss` on successful Sheet Lens calls; omitted for other calls |
| `timings` | Optional Sheet Lens stage durations in milliseconds, `exportMs`, `prepareMs`, `operationMs`, `totalMs`. Cache hits have zero export and preparation time. No document contents or arguments |
| `cost` | Object containing `worker_cpu_ms`, `worker_peak_rss_mb`, `render_pages`, `export_bytes`, `upload_bytes`, and `committed_revisions`. Gateway file tools report transfer bytes; other costs remain 0 for non-executor calls |

Failure envelopes also carry observed usage, including cold/warm state and Unit type.

`worker_cpu_ms` records worker wall time reported by Client Core, not CPU consumption.
`committed_revisions` counts confirmed writes. `worker_peak_rss_mb` and render costs remain zero in this slice. `executor: "none"` permits `upload_bytes` and `export_bytes` for file tools; `worker_cpu_ms`, `worker_peak_rss_mb`, `render_pages` and `committed_revisions` remain zero.

Only `trace_id`, `client_name`, `client_version`, `repo`, `unit_type`, and `error_code`
can be null. The additive `cache`, `timings` and `node_id` fields are omitted when unavailable. Requests rejected before tool dispatch do not emit a usage event.
The gateway owns an isolated Prometheus registry with
`mcp_tool_calls_total{tool,client,outcome}` and `mcp_tool_duration_seconds{tool}`.
The `client` label is the `auth_kind` (`pat`, `oauth` or `dev`), never an ID. Unregistered tools use the tool label `unknown`.

## Build and run locally

From the repository root, build the application and image:

```bash
pnpm --filter @univerjs/univer-workspace-mcp... build
docker build -f apps/mcp/Dockerfile -t univer-workspace-mcp:local .
```

The build uses the root `.npmrc` to reach the Univer package registry. It includes
Client Core and its runtime dependencies. Override `BASE_IMAGE` with `--build-arg`
when needed. The default is `node:24-bookworm-slim`.
As in the Workspace image, `HTTP_PROXY` is passed to `pnpm install`, `PROXY_SSL`
sets `NODE_EXTRA_CA_CERTS` to a proxy CA certificate, and `NODE_MAX_OLD_SPACE_SIZE`
(default `4096`) sizes the build heap. When `HTTP_PROXY` is set, the runtime stage
switches the Debian sources to the Aliyun mirror and keeps `apt-get` off the proxy,
so an HTTPS proxy certificate is not needed for the Chromium and font install.

For Docker Desktop, start a development gateway against an existing Workspace server:

```bash
docker run --rm -p 127.0.0.1:3930:3000 \
  -e MCP_ROLE=gateway -e NODE_ENV=development -e MCP_DEV_SESSION_PASSTHROUGH=1 \
  -e MCP_OAUTH_CLIENT_ID=univer-workspace-mcp-gateway -e MCP_OAUTH_CLIENT_SECRET=<secret> \
  -e WORKSPACE_ORIGIN=http://127.0.0.1:5973 \
  -e WORKSPACE_TRANSPORT_URL=http://host.docker.internal:3920 \
  -e MCP_PUBLIC_URL=http://127.0.0.1:3930/mcp \
  univer-workspace-mcp:local
```

Connect your MCP client to `http://127.0.0.1:3930/mcp` with a personal access token as its bearer
token, or with a development Workspace session when passthrough is enabled. The image runs as `node` and declares no persistent volume.
Set `VERIFY_UVW_MCP_EXECUTORS=2` when launching verify-uvw to enable `executor-b` and
route across both replicas. The default remains one executor, with no published executor port.
`docker/compose.verify.yml` is reserved for the local verification bench. Its variables
are all required, as specified in [local verification](../../docs/design/workspace-mcp/local-verification.zh-CN.md).

Run the local checks:

```bash
pnpm --filter @univerjs/univer-workspace-mcp typecheck
pnpm --filter @univerjs/univer-workspace-mcp test
pnpm --filter @univerjs/univer-workspace-mcp build
```

## File staging

Each `MCP_PUBLIC_URL` must have the pathname `/mcp`. File routes use the `/mcp/files/` prefix.
File routes keep the public Host check and authenticate with a 256-bit capability token
instead of the MCP bearer. Only its SHA-256 is persisted. Anyone holding a link can use it;
keep links private. Authenticated tools can consume only the caller's ready uploads of the
matching purpose. Generated upload, page and download links use the matched public URL, so
they stay on the host the client reached. A foreign upload is reported as not found. Consumption retains the upload
for idempotent retries until its one-hour expiry. Workspace remains the permission authority.

`blob` accepts any syntactically valid media type. `office-import` accepts the OpenXML
Word, Excel and PowerPoint types and the legacy Office types. CSV is not supported by this import workflow. `html-view` accepts `text/html` up to 512 KiB by default. The three ZIP
purposes accept `application/zip` and `application/x-zip-compressed`. The office upload cap
does not lift Workspace's 1 MiB UnitData commit limit. Office import refuses converted UnitData above 900 KiB inside the child before IPC and again before creating a Unit, with `workspace-import-too-large` and byte counts. Markdown, Typst and SVG ZIPs are consumed by `compile_markdown`, `compile_typst` and `compile_svg` respectively.

Blob transfer streams between Workspace and the staging directory. Download results preserve
Node names; attachment headers replace separators and control characters and cap the name at 180 characters.
Asset downloads use Asset IDs with a media-type extension. Startup and minute sweeps remove expired files;
failed streams never become ready. Sweeps refresh cached state, size and expiry from every valid sidecar.
Concurrent reservations and in-flight bytes on other replicas remain approximate until the next sweep;
strict shared-volume quotas require coordinated reservations. Corrupt sidecars and their data are removed
once the sidecar mtime is older than the one-hour upload TTL, with one log naming the object ID.
Unreadable sidecars are logged with their ID and isolated. Sweeps tolerate disappearing entries. They skip
locks younger than two hours, so a consume crossing expiry keeps its bytes. Locks carry random
ownership tokens; release preserves a successor's lock. Orphan locks, including
zero-byte locks from a crash before token write, are swept after that bound. A crashed in-flight
upload can retain its exclusive lock until that bound. Retry with a new upload reservation in that case. Staging roots,
created parents and files reject symlinks and group/world permissions.

Gateway file tools record `upload_bytes` for consumed uploads and `export_bytes` for staged
downloads with `executor: none`. Worker costs remain zero without an executor.

`file_upload_create.size` is optional and sets a size upper limit. Uploads accept smaller files,
including empty files and chunked bodies without Content-Length. The effective limit is the
minimum of the supplied size (when present) and the purpose limit; `max_bytes` reports that bound.
Ready sidecars record actual bytes and SHA-256. File routes stream raw Node request bytes before
MCP JSON adaptation. Node's request timeout is 30 minutes and its headers timeout is explicitly 60 seconds.
`MCP_MAX_CONNECTIONS` defaults to 1024 per gateway replica. A file response sent before the
request body is complete sends `Connection: close` and destroys the request after the response finishes.
Routing uses one WHATWG-normalized pathname, including dot segments and encoded dots, before
choosing between raw file streaming and the MCP adapter's 4 MiB JSON cap.
The capability link must still be used within ten minutes of reservation.

Staging quota failures return `workspace-staging-quota-exceeded` from tools, or HTTP 429 during PUT.
Failed transfers release their staged-byte accounting; ready uploads remain counted until expiry.
The byte cap covers uploads and downloads together. Pending-upload counts fall when the upload becomes ready.
`blob_upload.name` defaults to the reserved file name. Transfer usage counts successful consumption once.
Filesystem failures and data/sidecar size mismatches are internal errors; tool details omit
`sourcePath` and local filesystem paths. Invalid Workspace download media types fall back to
`application/octet-stream`. Internal failures log the error class and safe `code` and `syscall`
fields with the request ID, without messages, stacks, paths, credentials, contents or arguments.
Aborted transfers produce one info-level failure log.

## Conversion jobs

Office conversion runs in a fresh forked process per operation with advanced binary IPC.
The parent resolves Workspace targets, exports UnitData and image bytes, and creates Units
through Client Core. Import children receive only bytes and conversion options. Export children also receive the runtime license.
Its explicit environment contains `NODE_ENV=production`, `NODE_OPTIONS=--disable-sigusr1`, `HOME`,
`XDG_STATE_HOME` and `TMPDIR`. The last three point at a private per-job temporary directory that is removed after exit.
It receives no session, grant, Workspace URL, internal token or inherited Node flags.
The call's remaining deadline includes its wait for a conversion slot and kills the child.
A conversion crash returns `workspace-job-crashed`, including a child killed by its heap cap.
Its internal `Error.cause` retains the job kind, exit code, termination signal, a safe startup
error code when available, and the final 16 KiB of stderr. Test failures can show this evidence.
The cause is excluded from tool responses and production logs. Treat stderr as sensitive
because a native converter can include document contents or credentials in its diagnostics.
A deadline before Unit creation returns `workspace-executor-timeout` with
`detail: { retryable: true, started: false }`. After creation starts, its result can be unknown.
Import is never automatically rerun by MCP. Retry with the same upload and idempotency key,
which must contain 16 to 200 URL-safe letters, digits, underscores or hyphens.
MCP derives the converter's `unitId` from SHA-256 of the caller ID, key and upload SHA-256.
The SDK's stable-identity conversion then reproduces the same initialData, including nested IDs.
Routing uses caller ID and key so retries reach the same executor independently of request IDs.
No conversion cache is needed. Workspace compares the full creation intent and returns the original Unit.
Export download names use the Unit's product name.

Children exit on IPC disconnect. Startup removes private job directories owned by dead executors,
and each completed or failed job removes its own directory. The executor ignores SIGUSR1. The image
starts every role with `--disable-sigusr1`, and worker and conversion children start with it too, so
the signal never opens the Node inspector.
Only known exchange, Typst and `LICENSE_*` errors cross the child boundary. Other codes become
`workspace-exchange-conversion-failed`, and absolute paths are removed from error messages.

`exchange.import` permits a 64 MiB request frame for the default 50 MiB Office upload,
and a 64 KiB response. `exchange.export` permits a 64 KiB request and a 128 MiB response
frame, including framing overhead. Oversized exports return `workspace-result-too-large`.
Import, export, screenshot, PDF printing and Typst compilation return their original result unchanged when they finish
within `MCP_SYNC_BUDGET_MS`. A screenshot's job result is its download-link form, so the images that a
waiting caller receives as `image` blocks stay out of `job_get`.
A longer call returns `{job_id, status: "running"}`. This shape has no `download` or import result fields;
the text explicitly asks the client to poll `job_get {job_id}`. Poll until `succeeded`, whose `result`
is the original tool output, or `failed`, whose `error` has `code`, `message` and `detail`.
`job_get` is read-only in `core` and requires `read` scope.

Import requires an `idempotency_key`; export, `screenshot`, `print_pdf` and `compile_typst` optionally accept one
with the same 16-to-200-character syntax.
The tuple `(userId, tool, idempotency_key)` shares one running conversion or an unexpired successful result,
including calls that first returned synchronously. A retry during the original synchronous wait joins it.
A retry of a running job after that wait returns its running handle; a retry of a succeeded job returns
its original tool result directly. Failed jobs release their keys in memory and in their sidecars.
Retrying a failed or result-unknown import with the same key runs it again using the same deterministic Unit identity.
Foreign replicas read the sidecar's actual status. Without a key each export or Typst compilation starts a new conversion.
A key identifies the original arguments. The job record and its reservation carry the SHA-256 of the canonicalized
parsed tool arguments (key order and omitted optional fields do not matter). Reusing a key with a different
upload, Worktree, Space, Unit, format or other argument while the job is running or its result is unexpired returns
`workspace-idempotency-conflict` and starts nothing, as Workspace does for a reused `Idempotency-Key`.
Use a new key for a different conversion.

Jobs have random UUIDs and private atomic `.job.json` sidecars in `MCP_STAGING_DIRECTORY`.
A shared-volume reservation lock prevents duplicate conversion starts across gateway replicas.
Reservation locks guard a millisecond critical section and go stale after 10 seconds, so a gateway crash during
reservation delays a retry by at most that long; upload-transfer locks keep the two-hour orphan-lock sweep. Running jobs and completed results are read from memory or their sidecar.
A replica that did not start the conversion answers `job_get` from the shared sidecar.
Expired, unknown and foreign jobs all return `workspace-job-not-found`.
Import and Typst results and failed jobs expire 15 minutes after settlement. Export jobs expire with their staged download links, 15 minutes after download creation.
Sidecars are swept at startup and each minute. Poll promptly.

The conversion deadline is four minutes including queueing, and never later than the caller grant's expiry minus 5 seconds
(a grant too short for that still gets the synchronous budget, and the executor rejects an expired grant as before). Only `exchange.import`, `exchange.export` and `typst.compile`
permit RPC deadlines above 30 seconds. The gateway does not resume in-flight calls after restart.
While the gateway that started a job still holds its unsettled completion, `job_get` reports `running` and the key stays
reserved; that completion, including download or Workspace response mapping after the executor call, is bounded by the
deadline and settles as failed with the codes below if it does not finish. A running sidecar past its deadline, with no
live completion on the answering replica, reads as failed with `workspace-executor-timeout` for export or
`workspace-result-unknown` for import or Typst compilation, since a restarted gateway cannot confirm whether creation started.
An ambiguous write also preserves `workspace-result-unknown` on ordinary settlement.
New jobs report `executor: cold_start`; pool costs still describe pool work only.
Import records `upload_bytes` and one confirmed creation; export records `export_bytes`.

C7 remains pending upstream. The private directory gives exchange usage storage a writable
home and state path, but is disposable and does not promise durable license quota accounting.
`LICENSE_USAGE_STORAGE_ERROR` is preserved without an automatic retry. This process split
is fault isolation, not a network sandbox. Stage G remains the multi-user deployment gate.

## HTML Views

HTML Views are live pages bound to Workspace Sheets. Authoring workflow lives in
`skills/html-view-creator/SKILL.md`; CLI design data and templates are bundled from
`apps/cli/skill-data/html-view`. Run `pnpm --filter @univerjs/univer-workspace-mcp generate:style-catalog`
after editing the catalog table in its design reference. Assembly regenerates the
bundled catalog, and tests reject drift in the source Skill.

The default `core` toolset provides four HTML View tools:

- `html_view_styles {}` returns the bilingual catalog.
- `html_view_read {resource}` returns `{resource, node, space, name, html, etag, shareUrl, access?, handoffUrl?, handoffExpiresAt?}` (for an unclaimed agent with `publish` scope, `handoffUrl` and `handoffExpiresAt` target the immersive page).
  With `worktree`, a Worktree ID or fork address, it returns the caller's pending draft of
  that page attached to the pull request, as `{draft, resource, space, name, html, etag,
  previewUrl}` with the draft's base ETag, or the page when there is none.
  Oversized inline results are refused without truncating the page.
- `html_view_save` creates with `space`, `name` and optional `parent`, or revises with
  `page` (the resource returned by read) and its quoted `etag`. Pass exactly one of
  `html` or `html_upload_id` and an `idempotency_key`. Inline HTML is the default;
  large inputs can use a ready `html-view` upload. Optional `worktree`, or `repo` and `pr`,
  attach the draft to a pull request whose data the page reads and whose merge publishes it.
  A fork address as `worktree` resolves through Client Core: a save opens the fork's Worktree
  with `POST /api/forks/{forkId}/worktree`, which a clean fork needs for a page-only change,
  and a dry run reads the open Worktree or trunk without opening one. With `worktree`, saving
  `page` with the base ETag of the caller's pending draft of it revises that draft. The result is `{draft, bindings, bindingCount, truncated?}`.
  The draft carries identity, state, preview URL, expiry and source access details (`access`, tailored to the caller).
- `html_view_draft_get {draft}` returns current state. Published drafts also include
  `shareUrl`, `node`, `resource`, quoted `etag`, `access`, and (for an unclaimed agent with `publish` scope) `handoffUrl` and `handoffExpiresAt`. MCP has no publish or reject tool.

Uploads must be valid UTF-8 and at most 512 KiB, even if the staging limit is raised.
Invalid UTF-8 or oversized uploads return `workspace-argument-invalid`.
Ready uploads remain available for retries for one hour after reservation.
`skills_read` with `full: true` includes references only. Templates and style cards
remain individually readable through `resource`.
Every `tools/list` entry advertises its declared scope in `_meta["univer.workspace/scope"]`.

Validation, creation and replacement run Client Core's `WorkspaceHtmlViewFeature` in the executor, loading each
referenced Sheet through the caller-bound `exportUnitData`, using the source pull
request when supplied and merged data otherwise. They validate
declarative bindings without executing page JavaScript. The CLI retains file
handling and calls the same feature.

HTML is limited to 512 KiB of UTF-8 text at the tool and RPC input boundaries;
the RPC frame limit is 4 MiB, including JSON escaping and credentials. Validation
returns the CLI's bare `{valid, unitIds, bindingCount, bindings, truncated?}`, with at most 60 binding samples of cell values and range summaries in document order (`truncated: true` when more exist).
Compare `bindings` with the page plan for empty cells where data is expected, header text where numbers are expected, formula cells behind controls that write, and numbers carrying a date format.
Creation and replacement
send the exact validated HTML in one `POST /api/html-view-drafts` with `Idempotency-Key`.
The executor advertises one `htmlView.draft` operation for both intents. A gateway
hides the save tool when an old executor lacks this operation. The preview URL
and published immersive share URL use the identity origin.
`repositoryVisibility` is `public` or `private`, from destination `publicRead`.
Sorted `privateSourceUnitIds` identify declared Sheets in non-public repositories.
Anyone with the published link can view the page and its declared data when visibility
is public and the private-source list is empty. Private sources remain inaccessible
to signed-out visitors even on a public page. Signed-out visitors and signed-in
non-members are read-only; page writes are rejected for them.
Validation and source-read failures before the draft POST preserve their read error
semantics; a pre-write deadline is retryable and never reports `workspace-result-unknown`.
The uvw CLI continues to publish directly through Client Core's `create` and `replace`.
Generate a 16 to 200 character URL-safe idempotency key before creation and reuse it
with identical HTML or the same upload ID and destination after `workspace-result-unknown`.

Runtime exports report worker observations. Consumed HTML uploads add `upload_bytes` at the gateway; successful inline creation adds HTML UTF-8
`upload_bytes`, including when a page has no bindings and
`executor: none`; saving drafts creates no committed Unit revisions.

## Markdown tools

Enable the `files` toolset for `compile_markdown` and `export_markdown`.
Compile-only takes Markdown text and returns JavaScript, diagnostics and a source map.
Markdown destination options are `worktree`, `space`, `parent`, `unit`, `source_map`,
`blocks` and the creation-only `idempotency_key`.
Creation requires `worktree` and `space`. Destination options imply `apply: true`
when `apply` is omitted; explicit `apply: false` with those options is rejected. Generate an `idempotency_key`
before creation and reuse it with the same inputs on retry. Keys contain 16 to 200
URL-safe letters, digits, underscores or hyphens. The executor scopes the key to the
caller. The Core materializer seeds native identities from the compiled program.
Creation runs in the existing job child because the standard headless factory imports
the Rust formula engine. The child receives the runtime license.

Updates require `worktree`, `unit`, `source_map` and distinct `blocks`, with inferred
or explicit `apply: true`.
They reject creation options and use the caller-bound `executeAndCommit` runtime.
Replacement blocks retain their explicit IDs. Save the returned materialized `sourceMap`.
Like the CLI, export requires that map and explicit block IDs. It reads the current
native Doc through `executeRead`, resolves images through authenticated Workspace HTTP,
and returns Markdown, revision, diagnostics, a refreshed map and `{path, download}` assets.
Downloads use the existing 15-minute capability links. No resource bytes are inlined.

Optional `assets_upload_id` names the caller's ready `markdown-assets` ZIP.
The shared executor ZIP reader accepts at most 256 entries. Markdown assets are limited
to 4 MiB uncompressed per file and 8 MiB expanded in total. Each entry name, including a
directory marker, is limited to 1,024 UTF-8 bytes and 32 path segments before inflation.
It checks both declared and actual sizes while streaming
and rejects traversal, case and Unicode collisions, duplicate paths and file-directory
collisions. Source files remain in memory. Compile requests have a 64 MiB frame limit,
responses have an 8 MiB limit, and exports have a 64 MiB response limit. Both operations
share the existing 30-second budget. These ZIP caps do not guarantee that the compiled
result fits. Assets are inlined into the program. Compile-only must fit the 8 MiB response
including JavaScript and its JSON encoding. Creation must fit the 900 KiB serialized
UnitData check and Workspace's 1 MiB request limit, including document overhead.
See [large content limits](../../docs/design/workspace-mcp/architecture.zh-CN.md#73-大文件导入的限制).
Compiler and source-map input failures return `workspace-markdown-invalid` with the
CLI's message and `detail.diagnostics`.
For export, facade diagnostic `DOC_MARKDOWN_READ_ASSET_UNAVAILABLE` instead returns
`workspace-markdown-asset-unavailable` with `detail.retryable: true`.
`DOC_MARKDOWN_READ_RESULT_INVALID` returns an internal `workspace-runtime-result-invalid` error.
Successful block-update usage attributes `repo` to the Worktree's Space.
Compile-only has read failure semantics while the
tool retains the `write` scope. Compile-only usage reports `executor: none`, `unit_type: null`
and `repo: null`, including when a ZIP contributes `upload_bytes`. Consumed ZIP bytes and staged asset bytes enter transfer
usage, and confirmed creations and updates enter `committed_revisions`.


## Typst and SVG tools

The `files` toolset includes `compile_typst` and `compile_svg`, both requiring `write` scope.
`compile_typst` accepts a ready `typst-bundle` ZIP with root `typst.json`. Compile-only
returns `javascript`, `diagnostics`, `previews`, `compiledTargetUnitId` and `committed: false`.
Creation requires `worktree` and `space`; `parent` is optional. Any of these destination
options implies `apply: true` when `apply` is omitted. Explicit `apply: false` rejects them.
An `idempotency_key` alone still allows compile-only.
Apply rejects a manifest `targetUnitId` that matches an existing Unit in the destination Worktree with `workspace-argument-invalid` before creating a Doc; choose a new local compiler ID such as `report`.
Generate an `idempotency_key` before creation and reuse identical inputs on retry.
The caller-scoped key and deterministic native materialization reproduce the creation intent.
The manifest's `targetUnitId` remains the compiled target; the returned `unit.unitId` is the
Workspace Unit. Compilation and materialization run in bounded conversion children.

`compile_svg` accepts SVG text up to 512 KiB and an optional ready `svg-assets` ZIP.
Without `estimate_text_size`, text is measured with real fonts: the executor injects a text-measure
runtime into Client Core's SVG feature whose `measureText` calls the renderer (one `measureText` RPC
per measured line, each with the renderer's own 10-second budget inside the 30-second compile budget)
and whose `close` does nothing. The result reports `textMeasure: "univer-render-runtime"` and no
estimation lint. With `estimate_text_size: true` the JavaScript `builtinTextMeasurer` runs in the
executor, never contacts the renderer and retains the CLI's estimation lint. Without a compatible renderer declaring `measureText`,
compilation uses the built-in text estimate even when `estimate_text_size` is false or omitted;
renderer faults map to the renderer client's errors (`workspace-renderer-unavailable`,
`-timeout`, `-busy`). The compile itself never starts a browser in the executor or loads the native
formula engine. `page` is 1-based; `add` requires `page`.
Apply requires `page`, `worktree` and an existing Slide `unit`, and uses the caller-bound runtime.
`worktree` or `unit` implies `apply: true` when `apply` is omitted. Explicit `apply: false`
with either is rejected. `page` alone still allows compile-only.
SVG apply joins the executor FIFO shared with execute and inspect for the same user, scope
and Unit. Compile-only bypasses that queue.
Like `execute`, SVG apply has no idempotency key. After `workspace-result-unknown`, read back
with `inspect` before retrying. Replacement clears the page; add overlays its existing elements.

Both formats use the shared ZIP reader with 256 entries, 4 MiB per file and 8 MiB expanded total.
The existing 1,024-byte and 32-segment path limits, traversal and collision checks apply.
These caps bound expansion but cannot guarantee that inlined assets fit the 8 MiB RPC response
or the 900 KiB UnitData creation check. Requests have a 64 MiB frame cap. SVG keeps its 30-second synchronous budget.
Typst compile-only and apply use the conversion jobs above, with a four-minute deadline
that also bounds compilation and materialization children through the dispatcher abort signal.
An optional compile-only `idempotency_key` deduplicates identical arguments; without a key,
each call starts a compilation. Reusing a key with a different bundle returns
`workspace-idempotency-conflict`. Stale Typst jobs conservatively report
`workspace-result-unknown`, since the sidecar does not retain apply arguments.
Bundle input and facade errors return `workspace-typst-invalid` or `workspace-svg-invalid`
with actionable messages and available `detail.diagnostics`. Typst bundle errors name
the bundle-relative file. Child errors and diagnostics rewrite temporary paths to bundle-relative paths.
Compile-only has read failure semantics. Typst reports `executor: cold_start` for its job child;
SVG reports `executor: none`. Both report `unit_type: null`, `repo: null` and no worker costs. ZIP bytes count as
`upload_bytes`; confirmed creations and commits count as `committed_revisions`.
