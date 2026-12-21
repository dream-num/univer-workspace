---
name: univer
description: Create, inspect, edit, import, export, and hand off remote Univer Workspace documents (Units) through DSH tools and isolated worktrees. Use proactively for any task involving Workspace documents, spreadsheets or .xlsx/.csv/.tsv data, presentations or .pptx slides, .docx documents, Base databases, Board canvases, cross-Unit content, or exact Univer Facade API authoring; load this before the matching Unit skill.
---

# Univer Workspace documents

Use the structured `univer_*` tools whenever the task creates, reads, changes, converts, or reviews office content. Do not wait for the user to name a tool. Do not invoke a global `univer` CLI, access backend document storage directly, or substitute openpyxl, python-pptx, python-docx, ZIP manipulation, or another writer.

## Start immediately

- Repository pull requests: use `univer_pr_list` to find all visible PRs, including those that only add or delete documents. For a repository name, resolve its `spaceId` with `univer_spaces` first. Omit `spaceId` for the session Space. `state` defaults to `open` (draft, ready and merging) and also accepts `merged`, `discarded` or `all`. Inspect a result with `univer_status(worktreeId=...)`. Listing grants no write access.
- Existing document: discover it with `univer_documents` and open its `resourceId` with `univer_open`; call `univer_status` with that identity before selecting a Unit or continuing a worktree this conversation created.
- New Modern Doc: create an empty draft Worktree, load `univer-doc`, then call
  `univer_compile_markdown` with a session Markdown file. It creates the Doc Unit; no placeholder
  is needed. Use `univer_export_markdown` before editing selected current native blocks.
- Other new document: call `univer_worktree` with `action: "create"` and no `resourceId`, then `univer_unit` with `action: "create"`, the returned `worktreeId`, `name`, and `unitType`. The target `spaceId` defaults to the session's linked Space; set it and `parentNodeId` explicitly when needed.
- Office source (`.xlsx`, `.csv`, `.tsv`, `.docx`, `.pptx`): create an empty draft worktree, then call `univer_import` in that worktree. Import creates the new Unit; no placeholder document is needed.
- `univer_new` and `univer_create` create a document directly in the Space's trunk. Use them only when the user explicitly requests immediate creation outside the review workflow.
- Before authoring content, load the matching Unit skill: `univer-sheet`, `univer-doc`, `univer-slide`, `univer-base`, or `univer-board`.
- For an Embed or a Chart backed by another Unit's data, also load `univer-embed`. For formulas that read another Unit, also load `univer-cross-unit-formula`.

## Mental model

- A document is a Sheet, Doc, Slide, Base, or Board Unit managed by the Univer Workspace backend. Its content is persisted by backend services in databases, not in a local document file.
- `resourceId` identifies the product resource, `unitId` identifies its document content, and `nodeId` identifies its location in a Space. A Worktree can group multiple Units; it is an isolated review scope, not a storage file.
- A new Worktree-local Unit has reserved identities and a target Space/folder. It appears in the formal Space directory only after merge activates it; discard does not publish it.
- Sheet names, pages, paragraphs, tables, ranges, shapes, fields, records, and views live inside a Unit; none substitutes for `unitId`.
- `trunk` is the reviewed main line. A worktree is an isolated scope for agent changes. There is no implicit current worktree.
- Every content write requires the complete address: draft `worktreeId` and `unitId` (plus `unitType` where required by the tool).
- A conversation writes only in Worktrees it created. It can read every Worktree the user can access, including one the same user started in another conversation or client.
- `univer_execute` persists only when Facade mutations occurred. A read-only execution produces no revision.
- Output data from `univer_execute` with an explicit `return` of plain JSON (primitives, arrays, plain objects)—`console.log` is discarded, and non-JSON values (`Map`, `Set`, Facade instances) fail and abort the commit.
- `ready` rejects writes until `reopen`. `merged` and `discarded` are terminal; never reuse them.
- Tool success is not correctness evidence. Read the changed model back and verify task-specific assertions.

## Facade API lookup

Read the matching Unit skill and any relevant module references first. For APIs not covered there:

1. **Locate (`action: "find"`)** — Search with short, single-word noun stems (`border`, `merge`, `freeze`, `split`), one stem per query; each query runs independently (queries are not combined as AND, and `find` is case-insensitive and does not interpret intent). Filter by Unit type (`unit: "sheet" | "doc" | "slide" | "base" | "board"` — never pass a `unitId`) and optionally narrow by `kinds`.
2. **Inspect (`action: "show"`)** — Wait for `find` results, then batch the exact `Class.member` and type symbols it returned in one `univer_api` `show` call (or pass a known `<Class>` to browse its member outline). Look up `univerAPI` methods under `FUniver.<member>`. Do not pass `unit` or `kinds` to `show`.
3. **Verify before calling** — Before running `univer_execute`, verify unfamiliar Facade calls—for both writes and readback checks—against `show` output: method names, parameter shapes, index bases, and `univerAPI.Enum.*` values.

## Work from an Issue

An Issue is a request recorded by the user's team in a Team Space, addressed by Space and number (`#12`). When the user says "work on #12" or points at an Issue, the Issue is the brief: do not ask them to restate it.

1. Call `univer_issue` with `action: "get"` and the `number` (add `spaceId` when the session is not linked to that Team Space). Read the body and the whole discussion; later comments can change or narrow the request. `univer_issue` with `action: "list"` and `scope: "mine"`, `assignee: "me"` shows what is assigned to the user.
2. `references` lists the files the Issue points at. Open each available Univer file with `univer_open` using its `resourceId`, and pass that `resourceId` to `univer_worktree` `create`. An entry with `available: false` was trashed or became unreadable; say so instead of guessing which file was meant. A reference with `kind: "blob"` is an original file: pass its `resourceId` to `univer_blob`. A reference with `kind: null` is a folder: browse it with `univer_documents` using its `nodeId`.
3. Follow the required workflow below in a **new** Worktree named `#12 <Issue title>`. The Worktree does not link to the Issue itself, so the name is what ties them together for reviewers.
4. When the Worktree is `ready`, report back on the Issue with `univer_issue` `comment`: say what changed and name the Worktree. End the comment with "(Posted by an agent on the user's behalf.)" because the comment appears under the user's name.
5. Leave the Issue open. Closing it (`action: "close"`) is the user's decision, as is merging; do neither unless they ask.

Issue writes are not idempotent. If a `create` or `comment` fails with an unknown result, `get` the Issue before repeating it, or the discussion may end up with a duplicate. Labels, assignees and linked files need triage rights; if `univer_issue` reports access denied, tell the user rather than working around it. Use `create` to record follow-up work you found but were not asked to do. Issues exist only in Team Spaces: `ISSUES_TEAM_SPACE_ONLY` means the session's Space is personal, so pass a Team Space `spaceId`.

## Required workflow

For document deletion, use `univer_unit` with `action: "remove"`, `worktreeId`, and `unitId`. This only records draft intent; use `action: "restore"` to undo it before Ready. Existing documents enter Trash after an approved merge, and canceled new draft Units are never published. Do not use permanent deletion or filesystem operations for this workflow.

1. Discover existing documents through `univer_spaces`, `univer_documents`, and `univer_open`. For an existing scope, call `univer_status` with `resourceId` or `worktreeId`; it is not an unscoped listing tool.
2. Use one Worktree for the ongoing task, including follow-up requests that add another document type. For example, adding a presentation based on a draft spreadsheet belongs in the same Worktree. Continue only a Worktree that `univer_status` marks `createdInThisConversation: true`: reuse it if draft, or call `univer_worktree` with `action: "reopen"` if ready. Never continue another Worktree that touches the same document, even when the same user created it; create a new Worktree instead. Also create a new Worktree for an independent task or after the previous one was merged or discarded. For new documents, omit `resourceId`; for an existing document, supply its `resourceId` when creating the worktree. Continue an existing worktree only after confirming its state.
3. For a new Modern Doc, let `univer_compile_markdown` create the Unit. For other new documents,
   use `univer_unit` or `univer_import`. For an existing document, use its returned Unit identity;
   do not create a duplicate.
4. Load the matching Unit skill before writing Facade code.
5. Resolve unfamiliar Facade usage with `univer_api` following the lookup rules above. Never guess an unfamiliar signature, parameter type, or enum.
6. For Modern Docs, use `univer_compile_markdown`; export selected current blocks with
   `univer_export_markdown` before partial updates. Use `univer_compile_svg` for generated
   Slide page content, or `univer_execute` for direct Facade operations.
7. Read the changed scope with `univer_inspect`; use a fresh read-only `univer_execute` when inspection omits a required model field.
8. For every changed Slide page, call `univer_lint` and resolve or explicitly justify each finding.
9. For visually relevant changes, call `univer_screenshot` with an explicit workspace output directory and the narrowest useful Unit-specific target. Inspect every returned image; screenshots complement rather than replace structural readback or Slide lint.
10. Export with `univer_export` only when requested and only from the verified scope.
11. Mark the worktree `ready` and confirm it with `univer_status`.

`univer_screenshot` returns model-visible PNG evidence and writes the same PNGs under its explicit `output` directory. It requires an image-capable current model route. The DSH client also renders live worktree content and the ready review panel from tool results; that preview remains the user-facing handoff surface because there is no model-facing show/open tool. Claim visual verification only for images actually inspected in the current result.

Merge or discard only when the user explicitly requests that outcome. Both operations change review state and are not routine completion steps.

## Rework after feedback

Continue in the same worktree only for changes to the same task, only when this conversation created it, and only after `univer_status` confirms that it is still `ready` or `draft`.

1. If it is `ready`, call `univer_worktree` with `action: "reopen"`.
2. If it is already `draft`, continue directly.
3. Make the remaining changes and repeat the complete readback and Unit-specific verification.
4. Mark it `ready` again and confirm the final status.

Never reopen or reuse a merged or discarded worktree; create a new worktree instead.

## Tool map

| Stage            | Tool                                               | Use                                                                                                                |
| ---------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Discover         | `univer_spaces`, `univer_documents`, `univer_open` | Discover remote documents and resolve their identities.                                                            |
| Direct creation  | `univer_new`, `univer_create`                      | Create a typed document immediately in trunk; prefer Worktree-local creation for agent tasks.                      |
| Start            | `univer_status`                                    | Inspect a document or Worktree using an explicit identity.                                                         |
| Start            | `univer_issue`                                     | `list`, `get`, `create`, `update`, `comment`, `close`, or `reopen` Team Space Issues. `get` before working on one. |
| Start            | `univer_worktree`                                  | `create`, `ready`, `reopen`, `merge`, or `discard`.                                                                |
| Start            | `univer_unit`                                      | Create a draft Unit, mark one for deletion with `remove`, or undo its deletion intent with `restore`.              |
| Start            | `univer_import`                                    | Import local xlsx, csv, tsv, docx, or pptx as a new Unit.                                                          |
| Write            | `univer_execute`                                   | Run version-matched Facade JavaScript against one Unit in a draft worktree.                                        |
| Write            | `univer_compile_markdown`                          | Create native Modern Docs or replace selected explicit blocks from session Markdown.                               |
| Read for editing | `univer_export_markdown`                           | Export selected current native Doc blocks, assets, map, and revision.                                              |
| Write            | `univer_compile_svg`                               | Compile workspace SVG into one explicit Slide page with browser text metrics.                                      |
| Verify           | `univer_inspect`                                   | Read structured Unit content from trunk or one worktree.                                                           |
| Verify           | `univer_lint`                                      | Check Slide text off-page, container escape, and text overlap.                                                     |
| Verify           | `univer_screenshot`                                | Render Sheet, Doc, Slide, Base, or Board PNG evidence and return it to an image-capable model.                     |
| Reference        | `univer_api`                                       | Find an unknown name, or show a known class, API, or type.                                                         |
| Assets           | `univer_resources`                                 | List (`registries`), `find`, `read`, or `export` bundled SVG icons, logos, emoji, and illustrations (only `colorEditable: true` resources may be recolored; reuse exported files rather than copying partial paths). |
| Deliver          | `univer_export`                                    | Export Sheet/Base to xlsx/csv/tsv, Doc to docx, or Slide to pptx.                                                  |

## Facade execution

`univer_execute` injects `univerAPI`, `api` (the same object), and one Unit-specific handle:

- Sheet: `workbook`
- Doc: `doc`
- Slide: `presentation`
- Board: `board`

Do not redeclare injected variables. Use `code` only for a small snippet. For multi-line or reusable Facade logic, write a workspace JavaScript body file and pass it as `codeFile`; provide exactly one of `code` or `codeFile`.

Execution is Node ESM: `require` is unavailable, while dynamic `import()` and `Buffer` are available. For an explicit local workspace image, generate its data URI inside the execution instead of putting Base64 in the conversation:

```js
const { readFile } = await import("node:fs/promises");
const bytes = await readFile("/absolute/session/workspace/image.png");
const imageDataUri = `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
```

Read only task assets inside the session workspace. Do not print or return the data URI. Resolve exact Facade methods with `univer_api`, check boolean/null returns, and retain stable IDs needed by later operations.

## Import and export

- Import accepts workspace files only; URL import is unavailable.
- Export Sheet or Base to `.xlsx`, `.csv`, or `.tsv`; Doc to `.docx`; Slide to `.pptx`.
- Board export is unsupported.
- Export uses an explicit Unit and an explicit trunk or worktree scope. Recalculate formulas and finish readback before exporting.

## Unsupported CLI-only capabilities

Do not invent equivalents for CLI maintenance, daemon/configuration, `compile-typst`, optimization, or shell command help. Use the bundled DSH tools for resources and screenshots; if the task requires another missing capability, report that exact gap.

## Failure recovery

Tool failures use `Error [CODE]: message`. Route recovery by the code, not free text.

- For `GATEWAY_UNAVAILABLE` or `GATEWAY_REQUEST_TIMEOUT`, retry one `univer_status` read. After a write timeout, inspect status and content before continuing.
- For `FILE_PERMISSION_DENIED` or `SESSION_SCOPE_DENIED`, use an accessible in-workspace path or ask the user to correct access; do not retry the same path.
- For worktree or Unit state errors, refresh with `univer_status`; reopen `ready` worktrees and replace terminal ones.
- For `WORKTREE_NOT_IN_CONVERSATION`, do not retry. The Worktree belongs to another conversation; create a new Worktree for this conversation's changes.
