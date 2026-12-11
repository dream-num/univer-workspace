---
name: sheet
description: "Create, import, read, write, format, calculate, export, and verify remote Workspace Sheet Units."
---

# Workspace Sheet unit reference

`outline`, `read`, and `find` accept only Sheet Units. Use `inspect` for Doc, Slide, Base, and Board Units.

Reads target one remote Unit in either trunk or an explicit Worktree. Edits target a draft by Worktree and Unit ID. `execute` provides `univerAPI`, `api` (the same object), and `workbook` (an `FWorkbook` bound to the selected Unit). Examples from `api show` use `univerAPI`. Never redeclare these injected variables. `execute` is ESM and has no `require`.

When a task involves a specialized module (charts, pivot tables, conditional formatting, rich text, etc.), check **Module references** at the bottom and load the matching guide before writing code or calling `api find`.

## Read a sheet

1. Run `outline` on the Unit for a map of sheets, regions, headers, column types, formulas, errors, and objects.
2. Zoom with `outline`, setting `at` to a returned ref such as `s2.t1`. Run `read` on its printed range for cells, or `find` with terms to locate values or formulas. Use these operations before screenshots or custom statistics scripts.
3. Follow a continuation whenever output ends with one. Omitted is not absent. Never sum one page as if it were the whole range.
4. Change cells with `execute` in the task's Worktree. Await calculation when formulas are involved.
5. Read back only the cells the answer depends on and that your `execute` script did not already return. Use `read` JSON fields `type`, `value`, and `formula` for exact evidence, not display text.

Region kinds and bounds are heuristics for where to read, not business meaning. Watch `subtotals:` to avoid double counting, `frozen`, `merged`, `errors`, and `via=name` for defined-name references.

Refs are content-derived and bound to the revision on the first output line. Run `outline` again after structural edits. A large sheet appears as one `block` with a `note:` line. Read it in pages or locate cells with `find`.

`uncached=N` means formulas lack stored results. Trigger calculation with `execute` in a Worktree using the recalculation recipe below, then read that Worktree again; trunk shows the calculated values only after the Worktree is merged. Reading does not calculate formulas.

Read [Sheet reading operations](references/reading.md) for options, refs, continuations, and JSON fields. The `core` Skill binds these operations to your entry.

## Workspace target

Create an empty Sheet Unit or import workbook data into the selected Worktree:

Run `unit create` with type `sheet`, a name, and the destination Space in the selected Worktree, or run `import` with the workbook source and type `sheet`. Follow the `core` Skill for source handling.

Both commands return server-owned `unitId`, `resourceId`, and `nodeId`. Use the returned `unitId`
for every content command; never reuse an imported workbook's internal id as the Workspace address.
For original-file preservation without an editable Sheet Unit, read the [Blob Skill](../blob/SKILL.md).
Blob Resources have no `unitId` and cannot use this Skill's commands.

## Facade model

Four-level hierarchy (most reads and edits happen on `FRange`):

`api` (`FUniver`) → `workbook` (`FWorkbook`) → `sheet` (`FWorksheet`) → `range` (`FRange`)

- **Sheets**: `getActiveSheet()`, `getSheetByName("Sheet1")`, `getSheets()`, `getSheetName()` (`FWorksheet` has no `getName()`), `insertSheet(name)`, and `deleteSheet(sheetOrId)` (pass an `FWorksheet` instance or `sheetId`, never a sheet name).
- **Indexing & bounds (1-based A1 vs 0-based numeric)**:
  - **Prefer 1-based A1 strings** (``sheet.getRange(`A1:E${lastRow + 1}`)``) to avoid off-by-one shifts.
  - **Every numeric worksheet API is 0-based**: `getRange(row, col, numRows, numCols)` (`"B3:D9"` = `getRange(2, 1, 7, 3)`), `getLastRow()` / `getLastColumn()` (0-based last stored index, so row count = `getLastRow() + 1`), and row/column mutations (`deleteRows`, `insertRowsBefore`, `hideRows`).
  - **Grid capacity**: read bounds with `getMaxRows()` / `getMaxColumns()` (`FWorksheet` has no `getRowCount()`). `getRange(...)` throws `Range is out of bounds` past capacity—clamp reads to capacity, and call `setRowCount(n)` / `setColumnCount(n)` before writing beyond it.
- **Merges & structural batching**:
  - Merge / unmerge with `range.merge()` and `range.breakApart()` (no `unmerge()`). `sheet.getMergedRanges()` returns `FRange[]` directly (`r.getA1Notation()`).
  - Merge contiguous row deletions into bottom-up `deleteRows(start, count)` calls instead of deleting one row per loop iteration; for many scattered deletions or shifting a subset of columns, rewrite via `getCellDataGrid()` + `clear().setValues(kept)` (see [Rows and outline](references/rows-and-outline.md)).

## Values

Cells are structured `ICellData`: `{ v, t, f?, si?, s?, p? }` — raw stored `v` (also cached formula result), type `t` (`1` text, `2` number, `3` boolean `1`/`0`, `4` forced text), formula `f` / shared-formula `si`, style `s` (workbook style ID when read; inline `IStyleData` when writing; `s.n.pattern` formats display without changing `v`), and rich text `p` (overrides displayed `v`).

- **Read**: for exploring a Sheet, start with `outline`, `read`, and `find` above (`read` JSON returns `type`, `value`, `display`, and `formula`). Inside an editing script, use `getCellData()` / `getCellDataGrid()` for authoritative `{ v, t, f, s }`, `getRawValues()` for computation/matching, and `getDisplayValues()` for formatted visible text. Avoid `getValue()` / `getValues()` for authoritative reads (formatted dates/currencies coerce to display strings and booleans to `1`/`0`), and never write display text back as `v`.
- **Imported types**:
  - Imported numeric cells (`t: 2`) may store numeric strings such as `{ v: "42", t: 2 }`; `setValues()` normalizes them to numbers (`42`). Coerce with `Number(v)` when computing or comparing across snapshots.
  - After importing `.csv` / `.tsv`, inspect each column's stored `t` and formulas before computing: a single `N/A`, `-`, or `1,234` imports the whole column as text, and leading `=` imports as forced text.
- **Write**: pass explicit `ICellData` in a **non-empty 2D array matching exact range dimensions—even for a single column (`[[cell], ...]`)**; passing a 1D array to `setValues()` silently clears the range to `null`:

```js
{ v: "text", t: 1 }    { v: 42, t: 2 }    { v: 1, t: 3 }   // boolean: 1 true, 0 false
{ v: "00123", t: 4 }   { v: "=A1+B1", t: 4 }               // forced text (IDs, literal formula text)
{ v: 44900, t: 2, s: { n: { pattern: "yyyy-MM-DD" } } }    // date serial + number format
{ v: 0.25,  t: 2, s: { n: { pattern: "0%" } } }            // percent = number + format
```

- **Merge vs replace**: `setValues()` merges into existing cells (`{}` or `{ s }` preserves `v/f/p`, and a new `s` merges into existing styles). Leave a cell blank with `null` or `clearContent()` (never `""`, which writes empty text `t: 1`), or clear one cell explicitly with `{ v: null, f: null, p: null, si: null, custom: null, s: null }`. To replace a whole region cleanly, call `clearContent()` (content only) or `clear()` (content + styles) before `setValues()`.

## Styles

- **Read**: `cell.s` in `getCellDataGrid()` is a workbook style ID string. Read resolved styles on `FRange` with:
  - `getCellStyles(type?)`: 2D array `st[r][c]` of `TextStyleValue | null` (empty cells return `null` even under row/col defaults); read via `st[r][c]?.getValue()` (`IStyleData`) or wrapper getters (`.background?.rgb`, `.color?.rgb`, `.bold`, `.italic`, `.fontSize`, `.numberFormat?.pattern`, `.border`).
  - `getCellStyleData(type?)`: resolved `IStyleData` for the **top-left cell only** (resolves row/col defaults on empty cells).
  - `getBackgrounds()` returns `"#fff"` when unstyled—check `st[r][c]?.background?.rgb` or `getCellStyleData()?.bg?.rgb` for explicit fills.
- **Write**: apply styles via `FRange` setters (`setBackgroundColor`, `setFontColor`, `setFontWeight`, `setFontStyle`, `setFontSize`, `setNumberFormat`, `setBorder`, `setWrap`, `clearFormat`). Non-obvious conventions:
  - `setHorizontalAlignment("left" | "center" | "normal")` (**`"normal"` = right**; `"right"` throws); `setVerticalAlignment("top" | "middle" | "bottom")`.
  - `setTextRotation(deg)` (`-90..90`: **negative = counterclockwise/tilt up**, positive = clockwise/tilt down).
  - Use xlsx-safe colors only (`"#RRGGBB"` or `"rgb(r,g,b)"`—invalid colors can corrupt exported `.xlsx` files permanently).
- **Default layers**: styles inherit `sheet → col → row → theme → cell`. `getCellStyles()` / `getCellStyleData()` return the composed style by default (pass `'cell'` for cell-only style without inheritance). Read or set layer defaults directly on `sheet` with `getDefaultStyle` / `setDefaultStyle`, `getRowDefaultStyle` / `setRowDefaultStyle`, and `getColumnDefaultStyle` / `setColumnDefaultStyle`.

## Formulas

- **Read / write**: `getFormulas()` expands shared formulas (`si`), whereas `getCellDataGrid()` only carries `f` on the anchor cell. Write with `setFormula("=…")` or `{ f: "=…", v: null, p: null }` via `setValues()`. Preserve `si` only when deep-copying an existing shared formula.
- **Recalculate (`FFormula`)**: loading a Worktree or trunk snapshot does not recalculate existing formulas, and **structural edits (`deleteRows`, `insertRowsBefore`) clear cached `v` on affected formula cells**. On `const formula = api.getFormula()`, register `onCalculationResultApplied()` **before** `setFormula()` or `executeCalculation()`, then await it inside the **same `execute`** so cached `v` is persisted before readback or export:

```js
const formula = api.getFormula();
const applied = formula.onCalculationResultApplied(10_000);
formula.executeCalculation();
await applied;
```

- **Audit & `FFormula` helpers**: locate formula errors and cycles with `workbook.getAllFormulaError()`, `range.getFormulaError()`, and `workbook.getCircularReferences()`. `FFormula` (`api.getFormula()`) also provides dependency queries (`getRangeDependents`, `getInRangeFormulas`, `getCellDependencyTree`), scratch evaluation (`executeFormulas`), and reference helpers (`moveFormulaRefOffset`, `buildReference`)—inspect signatures with `api show` for `FFormula.<member>`.
- If only a final value is required and cache freshness cannot be guaranteed, writing the stored value directly is the stronger contract.

## Copy and move

- **Copy values & styles**: use `dst.clear().setValues(src.getCellDataGrid())` (`clear()` prevents merging with existing target styles). **`clearContent()` mutates previously read `getCellDataGrid()` objects in place**—clone with `structuredClone(grid)` whenever reading a range before clearing it. Reuse a template style via `s: srcCell.s` (same-workbook style ID) or `s: srcRange.getCellStyleData()`.
- **Copy/fill formulas**: for adjacent fills, use `await srcRange.autoFill(targetRange, applyType?)` (`targetRange` includes `srcRange`; `applyType`: `"COPY" | "SERIES" | "ONLY_FORMAT" | "NO_FORMAT"`). For non-adjacent formula copies, shift references with `api.getFormula().moveFormulaRefOffset(formula, colOffset, rowOffset, ignoreAbsolute?)` (keeps `$` locked unless `ignoreAbsolute` is `true`).
- **Move a cell block (with formula reference updates)**: execute `await api.executeCommand("sheet.command.move-range", { fromUnitId, toUnitId, fromSubUnitId, toSubUnitId, fromRange: src.getRange(), toRange: dst.getRange() })` (always pass explicit `fromSubUnitId` / `toSubUnitId`—otherwise it targets the active sheet; returns `false` if an overlapping move crosses merged cells), then recalculate formulas.
- **Shift whole rows/columns**: use `moveRows`, `moveColumns`, `insertRowsBefore`, `deleteRows`, or `deleteCells` (see [Rows and outline](references/rows-and-outline.md)).

## Module references

Before calling `api find` for any module below, read only the relevant reference of the `sheet` Skill. The `core` Skill explains how to load it. Loading every reference is unnecessary for ordinary tasks.

| Task                                                        | Read when needed                                                 |
| ----------------------------------------------------------- | ---------------------------------------------------------------- |
| Sheet `outline`, `read`, `find` options and JSON fields     | [Sheet reading operations](references/reading.md)                |
| Rows, columns, bulk delete, resize, hide, freeze, outline   | [Rows and outline](references/rows-and-outline.md)               |
| AutoFilters and multi-key sorting                           | [Filter and sort](references/filter-and-sort.md)                 |
| Conditional formatting rules, priority, and deletion        | [Conditional formatting](references/conditional-formatting.md)   |
| Data validation rules and dropdown lists                    | [Data validation](references/data-validation.md)                 |
| Structured tables (create, theme, filter, table formulas)   | [Tables](references/tables.md)                                   |
| Pivot tables (fields, subtotals, readback)                  | [Pivot tables](references/pivot-tables.md)                       |
| Table slicers and Pivot timelines                           | [Slicers and timelines](references/slicers-and-timelines.md)     |
| Charts (column, line, pie, dual-axis combination, readback) | [Charts](references/charts.md)                                   |
| Sparklines and floating shapes                              | [Sparklines and shapes](references/sparklines-and-shapes.md)     |
| Cell comments, Excel classic notes, and hyperlinks          | [Comments, notes, and links](references/comments-notes-links.md) |
| Workbook defined names and named formulas                   | [Defined names](references/defined-names.md)                     |
| Mixed styling inside one cell (`cell.p`)                    | [Rich text](references/rich-text.md)                             |
| Floating over-grid images                                   | [Over-grid images](references/images.md)                         |

## Verification

- Sheet tab name, Unit display name, Unit id, and resource id are distinct. Use `outline` for Sheet tab names.
- Values, types, and formulas: run `read` with range `s1!A1:C9` and JSON output for the Sheet Unit in its Worktree. Check `type`, `value`, and `formula` after calculation.
- Styles and number formats: use `read` with style content and JSON output. For borders, full styles, or rich text, read back `getCellDataGrid()`, `getCellStyles()`, or `getCellStyleData()` through `execute`.
- Raw cell metadata such as `si` or `custom`: `inspect` with target `range`, range `A1:C9`, and worksheet selector `name:<sheet-name>` for the Sheet Unit in its Worktree. Raw `inspect` with target `range` requires one explicit worksheet selector with a `name:`, `id:`, or 1-based `index:` prefix and accepts multiple A1 ranges within that worksheet.
- Export only after formula and style verification: run `screenshot` for worksheet name `<name>` and range `A1:H40` in the Unit's Worktree, then `export` with format `xlsx` for the same Unit. Follow the `core` Skill for output handling.
