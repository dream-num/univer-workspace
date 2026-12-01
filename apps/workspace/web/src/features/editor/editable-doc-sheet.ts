import { UniverInstanceType } from "@univerjs/core";
import { getResourceRefInputUnitSelector, type IEmbeddedFocusOwner, type IEmbedDescriptor } from "@univerjs-pro/embed";

/** A reference in a formula, or another embed of the same Sheet, cannot grant editing. */
export function isEditableDocSheetFocus(
  hostId: string, sourceId: string, focus: IEmbeddedFocusOwner | null,
  descriptor: IEmbedDescriptor | null | undefined,
): boolean {
  return focus?.hostUnitId === hostId && focus.childUnitId === sourceId &&
    focus.childType === UniverInstanceType.UNIVER_SHEET &&
    descriptor?.embedId === focus.embedId && descriptor.hostUnitId === hostId &&
    (descriptor.childUnitId ?? getResourceRefInputUnitSelector(descriptor.source.ref)) === sourceId &&
    descriptor.hostType === UniverInstanceType.UNIVER_DOC &&
    descriptor.childType === UniverInstanceType.UNIVER_SHEET &&
    descriptor.entry === "docs-custom-block" &&
    descriptor.mode === "interactive";
}
