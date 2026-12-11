/**
 * Build the stable content-inspection selectors shared by the host tool and
 * the headless runtime.  Keeping this adapter free of Cordis/Node services
 * makes the Office-compatible range grammar directly unit-testable.
 * @module dsh-univer-workspace-plugin/provider/inspection
 */

import {
  renderContentInspection,
  type ContentInspectionQuery,
  type ContentInspectionResult,
} from "@univer-cli/content-inspection";

export type InspectableUnitType = "sheet" | "doc" | "slide" | "base" | "board";

const CONTENT_INSPECTION_KINDS = new Set<string>([
  "workbook",
  "worksheet",
  "worksheet-range",
  "document",
  "paragraph",
  "presentation",
  "slide",
  "base",
  "board",
  "board-element",
]);

function isContentInspectionResult(value: unknown): value is ContentInspectionResult {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { kind?: unknown }).kind === "string" &&
    CONTENT_INSPECTION_KINDS.has((value as { kind: string }).kind) &&
    typeof (value as { unitId?: unknown }).unitId === "string"
  );
}

/**
 * Render a structured content-inspection result (wrapped in a tool envelope or bare)
 * as compact model-facing text, falling back to JSON for non-SDK inspection payloads
 * or legacy replayed turns.
 */
export function renderWorkspaceInspectionResult(value: unknown): string {
  const candidate =
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { ok?: unknown }).ok === true &&
    (value as { operation?: unknown }).operation === "inspect"
      ? (value as { result?: unknown }).result
      : value;
  if (isContentInspectionResult(candidate)) {
    try {
      return renderContentInspection(candidate);
    } catch {
      // Fall back to JSON if a legacy/replayed payload does not match the v2 schema.
    }
  }
  return JSON.stringify(value ?? {});
}

/**
 * Convert an Office-style optional range into the public SDK query model.
 * `'Sheet 1'!A1:D20` selects a named worksheet (quote names containing spaces); an unqualified range selects
 * worksheet index zero.  Non-Sheet Units expose only their overview query.
 */
export function inspectionQuery(
  unitType: InspectableUnitType,
  range: string | undefined,
): ContentInspectionQuery {
  if (range !== undefined) {
    if (unitType !== "sheet") {
      throw new Error("range inspection requires a Sheet Unit");
    }
    const trimmed = range.trim();
    if (trimmed === "") throw new Error("inspection range must not be empty");
    const split = trimmed.lastIndexOf("!");
    const worksheet =
      split < 0 ? { index: 0 as const } : { name: unquoteSheetName(trimmed.slice(0, split)) };
    const address = split < 0 ? trimmed : trimmed.slice(split + 1).trim();
    if (address === "") throw new Error("inspection range must not be empty");
    return { kind: "worksheet-range", ranges: [{ range: address, worksheet }] };
  }
  if (unitType === "sheet") return { kind: "workbook" };
  if (unitType === "doc") return { kind: "document" };
  if (unitType === "slide") return { kind: "presentation" };
  throw new Error(`Unit type ${unitType} does not support structured inspection`);
}

function unquoteSheetName(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    const unquoted = trimmed.slice(1, -1).replace(/''/gu, "'");
    if (unquoted === "") throw new Error("inspection worksheet name must not be empty");
    return unquoted;
  }
  if (trimmed === "") throw new Error("inspection worksheet name must not be empty");
  return trimmed;
}
