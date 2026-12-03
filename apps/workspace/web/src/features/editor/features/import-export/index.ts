import type { IPresetPlugin } from "@univerjs/presets";
import {
  WORKSPACE_EXCHANGE_DEFINITIONS,
  type WorkspaceExchangeUnitType,
} from "./definitions";
import { createWorkspaceImportExportFeatureForDefinition } from "./feature";

export { exchangeIds, WORKSPACE_EXCHANGE_DEFINITIONS } from "./definitions";
export type { WorkspaceExchangeUnitType } from "./definitions";
export { createWorkspaceImportExportFeatureForDefinition } from "./feature";

/** Workspace import/export UI for one editor; add it with the headless exchange plugins. */
export function createWorkspaceImportExportFeature(
  unitType: WorkspaceExchangeUnitType,
  options: { readonly mobile: boolean }
): IPresetPlugin {
  return createWorkspaceImportExportFeatureForDefinition(
    WORKSPACE_EXCHANGE_DEFINITIONS[unitType],
    options
  );
}
