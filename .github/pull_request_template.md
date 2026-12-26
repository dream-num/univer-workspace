## Summary

<!-- Write the PR title and body in English for open-source collaboration. Keep any extra review notes or follow-up discussion in the language you are working in. -->

- Closes #
- What changed and why:

## Context

<!-- Share the requirement background and the human decisions made in the loop during development. -->

- Background and motivation:
- Human decisions in the loop (scope cuts, tradeoffs, rejected alternatives, or constraints decided during implementation):

## Verification Evidence

<!-- Check every item that applies and attach real command output or visual proof before requesting review. -->

- [ ] Local clean-context review completed (`.agents/skills/review-pr` or manual audit against `CODE_REVIEW.md`)
- [ ] `node scripts/verify.mjs --stage static` and affected test stages passed
- [ ] `/verify-uvw` verification completed when applicable (list feature/journey IDs, verdicts, and evidence summary, or state why N/A)
- [ ] No existing test assertions were weakened or skipped (if modified, justify in Context or a comment)
- [ ] Runtime evidence attached (command output, `verify-db-migration` or Postgres check if schema changed, or UI screenshot if web UI changed)

## Reading Guide

<!-- Required when effective diff size exceeds 500 LOC. List the 1-3 key files or hunks reviewers should inspect first, and include rollback notes for high-risk changes. -->
