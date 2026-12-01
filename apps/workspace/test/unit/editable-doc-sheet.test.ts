import { UniverInstanceType } from "@univerjs/core";
import type { IEmbeddedFocusOwner, IEmbedDescriptor } from "@univerjs-pro/embed";
import { describe, expect, it } from "vitest";
import { isEditableDocSheetFocus } from "../../web/src/features/editor/editable-doc-sheet.js";

const sheet = UniverInstanceType.UNIVER_SHEET;
const focus: IEmbeddedFocusOwner = {
  embedId: "block", hostUnitId: "doc", childUnitId: "sheet", childType: sheet, reason: "pointer",
};
const descriptor: IEmbedDescriptor = {
  embedId: "block", hostUnitId: "doc", hostType: UniverInstanceType.UNIVER_DOC, hostAnchorId: "anchor",
  entry: "docs-custom-block", source: { ref: "#unit=sheet&type=sheet", unitType: sheet },
  childType: sheet, mode: "interactive",
};
describe("editing the focused Sheet block", () => {
  it("accepts both persisted and materialized Sheet descriptors", () => {
    expect(isEditableDocSheetFocus("doc", "sheet", focus, descriptor)).toBe(true);
    expect(isEditableDocSheetFocus("doc", "sheet", focus, { ...descriptor, childUnitId: "sheet" })).toBe(true);
  });
  it("requires focus on the exact host, block and source", () => {
    expect(isEditableDocSheetFocus("doc", "sheet", null, descriptor)).toBe(false);
    expect(isEditableDocSheetFocus("other", "sheet", focus, descriptor)).toBe(false);
    expect(isEditableDocSheetFocus("doc", "other", focus, descriptor)).toBe(false);
    expect(isEditableDocSheetFocus("doc", "sheet", { ...focus, embedId: "other" }, descriptor)).toBe(false);
    expect(isEditableDocSheetFocus("doc", "sheet", focus, { ...descriptor, childUnitId: "other" })).toBe(false);
  });
  it("blocks read-only embeds and other surfaces", () => {
    expect(isEditableDocSheetFocus("doc", "sheet", focus, { ...descriptor, mode: "readonly" })).toBe(false);
    expect(isEditableDocSheetFocus("doc", "sheet", focus, { ...descriptor, entry: "slides-floating-object" })).toBe(false);
  });
});
