---
name: review-pr
description: Run a clean-context, read-only local pre-PR code review against OfficeLab's AGENTS.md and CODE_REVIEW.md before opening or updating a pull request. Use with any coding agent (Claude Code, Codex, Antigravity, or Pi) to catch invariant violations, test weakening, and missing verification evidence before CI runs.
---

# review-pr

Run this skill in a fresh, isolated context (a clean session or read-only subagent) so authoring history does not bias the review. Do not edit files during the review pass.

## 1. Collect the diff

Fetch the base branch and inspect both committed branch changes and uncommitted working tree edits:

```bash
git fetch origin main
git diff origin/main...HEAD
git status --short
```

## 2. Load repository contracts

Read `CODE_REVIEW.md`, root `AGENTS.md`, and every nested `AGENTS.md` covering changed paths:

- `apps/workspace/AGENTS.md`
- `apps/workspace/web/src/features/agents/AGENTS.md`
- `apps/cli/AGENTS.md`
- `apps/mcp/AGENTS.md`
- `apps/space-plugin/AGENTS.md`

## 3. Audit test changes first

Inspect every modified or deleted `*.test.*` and `*.spec.*` file before reviewing production code. Flag deleted test files, net assertion loss, added `.skip(`, `.only(`, `test.fixme(`, `@ts-ignore`, `@ts-expect-error`, or `eslint-disable` without explicit justification.

## 4. Check invariants in context

Verify changed files against every blocking rule in `CODE_REVIEW.md`. Read surrounding files and callers to confirm each finding. Never guess from diff hunks or function names alone.

## 5. Check verification evidence

Confirm that the author ran the checks matching the scope:

- `node scripts/verify.mjs --stage static` and affected test stages.
- `node scripts/check-agents-md.mjs` when any `AGENTS.md` or referenced path changed.
- `verify-db-migration` and `pnpm --filter @univerjs/univer-workspace test:postgres` when `apps/workspace/server/src/db` changed.
- `/verify-uvw` (`.agents/skills/verify-uvw/SKILL.md`) for Workspace, CLI, MCP, or Browser Agent runtime behavior changes, including journey verdicts and screenshots or recordings for web UI changes.

## 6. Report findings

Group findings strictly by `P0`, `P1`, `P2`, and `Nit` (at most 5 Nits total). Include exact `file:line`, a concrete failure scenario, and a minimal fix for every P0 and P1 finding. Skip formatting, import order, and type errors already covered by `verify.mjs --stage static` and `oxfmt --check`.

## 7. Draft reviewer notes (optional)

Draft concise reviewer notes in the user's current working language so the author can paste them into `## Context` or a follow-up PR comment, covering:

- Requirement background and human decisions made in the loop.
- Any deviations from existing patterns or justified test edits.
- Real verification commands (including `/verify-uvw` results when applicable) and their outcomes.
- Known limits and rollback notes for high-risk changes.
