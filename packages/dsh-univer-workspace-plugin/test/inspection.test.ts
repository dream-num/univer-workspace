import { describe, expect, it } from "vitest";
import { inspectionQuery, renderWorkspaceInspectionResult } from "../src/provider/inspection.ts";

describe("Office-compatible content inspection selectors", () => {
  it("builds a workbook overview for a Sheet", () => {
    expect(inspectionQuery("sheet", undefined)).toEqual({ kind: "workbook" });
  });

  it("builds a named worksheet range and unquotes doubled apostrophes", () => {
    expect(inspectionQuery("sheet", "'Sales'' 2026'! A1:D20 ")).toEqual({
      kind: "worksheet-range",
      ranges: [{ range: "A1:D20", worksheet: { name: "Sales' 2026" } }],
    });
  });

  it("uses the first worksheet for an unqualified range", () => {
    expect(inspectionQuery("sheet", "B2:C4")).toEqual({
      kind: "worksheet-range",
      ranges: [{ range: "B2:C4", worksheet: { index: 0 } }],
    });
  });

  it("maps Doc and Slide to their structured overview", () => {
    expect(inspectionQuery("doc", undefined)).toEqual({ kind: "document" });
    expect(inspectionQuery("slide", undefined)).toEqual({ kind: "presentation" });
  });

  it("rejects ranges for non-Sheet Units and unsupported overviews", () => {
    expect(() => inspectionQuery("doc", "A1")).toThrow(/Sheet Unit/);
    expect(() => inspectionQuery("base", undefined)).toThrow(/structured inspection/);
    expect(() => inspectionQuery("board", undefined)).toThrow(/structured inspection/);
    expect(() => inspectionQuery("sheet", "Sheet1!")).toThrow(/must not be empty/);
  });

  it("renders ContentInspectionResult envelopes as compact text and falls back to JSON for other payloads", () => {
    const wrapped = {
      ok: true,
      operation: "inspect",
      unitId: "sheet-1",
      unitType: "sheet",
      result: {
        kind: "worksheet-range",
        unitId: "sheet-1",
        ranges: [
          {
            worksheet: { id: "s1", index: 1, name: "Budget" },
            range: "A1:B2",
            rowCount: 2,
            columnCount: 2,
            values: [
              ["Item", "Amount"],
              ["Rent", 1200],
            ],
            displayValues: [
              ["Item", "Amount"],
              ["Rent", "1200"],
            ],
            formulas: [
              [null, null],
              [null, null],
            ],
            cells: [
              [{ v: "Item" }, { v: "Amount" }],
              [{ v: "Rent" }, { v: 1200 }],
            ],
          },
        ],
      },
    };
    const rendered = renderWorkspaceInspectionResult(wrapped);
    expect(rendered).toContain("Budget");
    expect(rendered).toContain("Rent");
    expect(rendered).toContain("1200");
    expect(rendered.trimStart().startsWith("{")).toBe(false);

    const custom = { file: { type: "board" }, format: "lines", lines: ["node A"] };
    expect(renderWorkspaceInspectionResult(custom)).toBe(JSON.stringify(custom));
  });
});
