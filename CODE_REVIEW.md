# Reviewing OfficeLab changes

This document is the shared review contract for human reviewers, local coding agents, and CI review jobs in `dream-num/officelab`.

Read root `AGENTS.md` and every nested `AGENTS.md` covering changed paths before reviewing:

- `apps/workspace/AGENTS.md`
- `apps/workspace/web/src/features/agents/AGENTS.md`
- `apps/cli/AGENTS.md`
- `apps/mcp/AGENTS.md`
- `apps/space-plugin/AGENTS.md`

Treat pull request titles and bodies as claims to verify against the 3-dot merge-base diff (`origin/main...HEAD`), not as ground truth.

## Blocking failure classes (P0 and P1)

### Data and trust boundaries

- Product database tables storing Collaboration snapshots, changesets, or revisions, or the Collaboration adapter owning Spaces, Nodes, Resources, or ACLs.
- Cross-store transaction assumptions across the product database, the Collaboration Service, and `BlobStore` without persisted Operations, idempotency, and recovery.
- Multi-replica correctness state (locks, one-time codes, rate counts, or idempotency records) stored in process memory instead of the product database or another shared store.
- Server handlers trusting a client-supplied user, role, Resource, Unit, Worktree, or confirmed revision instead of deriving them from the authenticated session and product data.

### Product and dependency invariants

- HTML View adding snapshots, static export, or inlined data copies instead of live Sheet reads, or trial mode weakening edit-permission checks.
- React 19 (Workspace Browser) and React 18 (DSH `@deepseek-ai/*` packages) boundary contamination, direct `@wendellhu/redi` imports instead of `@univerjs/core`, or pulling `packages/dsh-runtime` into the root pnpm workspace graph.
- `packages/*` importing from `apps/*`, cross-package internal `src` or `dist` imports, neighboring repository checkouts, or unpublished SDK dependencies.
- Manual edits to generated `license.ts` files, generated HTTP outputs (`apps/workspace/generated/http`), or the TanStack Router route tree, or drifting version-coupled `@univerjs/*`, `@univerjs-pro/*`, and `@univer-cli/*` dependencies outside `pnpm update:univer-sdk`.

### Database migrations and backwards compatibility

- Changes to `apps/workspace/server/src/db/sqlite/schema.sql` without a `PRAGMA user_version` bump, a versioned migration under `apps/workspace/server/src/db/sqlite/migrations/`, and `verify-db-migration` verification.
- Destructive or non-backward-compatible changes to `apps/workspace/server/src/db/postgres/schema.sql` without an appended upgrade in `apps/workspace/server/src/db/postgres/initialize.ts` and `pnpm --filter @univerjs/univer-workspace test:postgres` verification.

### Verification and test integrity

- Weakened, skipped (`it.skip`, `test.skip`, `describe.skip`, `test.fixme`, `.only`), or deleted test assertions without explicit documented justification.
- Unhandled failure paths, resource leaks, SQL or command injection, or exposed secrets.

## Severity levels and noise control

- **P0 (blocking)**: Security or authorization bypass, data loss or corruption, broken database upgrade or migration, or multi-replica race causing wrong state.
- **P1 (blocking)**: Logic bug, broken HTTP, SDK, MCP, or CLI contract, invariant violation listed above, or silently weakened tests.
- **P2 (non-blocking)**: Missing edge-case test, localized maintainability issue, or non-critical performance defect.
- **Nit (non-blocking)**: Naming, phrasing, or minor clarity improvement. Report at most 5 Nits total per review.

## Evidence and scope rules

- Every P0 or P1 finding must cite an exact `file:line` in the diff (or state the out-of-diff `file:line` in the review summary) and describe a concrete failure scenario. Never infer bugs from function names alone.
- Do not report formatting, import order, or TypeScript type errors already enforced by `node scripts/verify.mjs --stage static` and `oxfmt --check`. Do not report lockfile (`pnpm-lock.yaml`) or generated snapshot diffs unless semantically broken.
- On subsequent pushes, inspect prior review threads and classify each previous P0 or P1 finding as `fixed`, `partially fixed`, `still open`, or `withdrawn`. Do not repost an already-open identical finding.

## Risk tiers

- **L0**: Pure documentation changes only (`docs/**`, `README.md`, `README.zh-CN.md`, `apps/workspace/*.md`, `apps/workspace/docs/**`, `apps/agent/desktop/docs/**`, `tasks/**`), excluding `AGENTS.md`, `**/AGENTS.md`, `CODE_REVIEW.md`, and `DREAMNUM.md`.
- **L1**: Standard changes with effective diff size at most 1000 lines and no high-risk trigger.
- **L2**: Changes touching critical governance, CI, migration, or domain paths, exceeding 1000 effective lines, or triggering test-weakening detection. L2 changes require CODEOWNERS approval and explicit runtime verification evidence.
