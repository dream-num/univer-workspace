import type { IPresetPlugin } from "@univerjs/presets";
import { api } from "../../../../shared/api/client";
import type { WorkspaceExchangeDefinition } from "./definitions/shared";
import { createWorkspaceImportExportPlugin } from "./plugin";

const plugins = new WeakMap<
  WorkspaceExchangeDefinition,
  ReturnType<typeof createWorkspaceImportExportPlugin>
>();

async function resolveUnitNode(unitId: string) {
  const { data } = await api.GET("/api/unit-resources/{unitId}", {
    params: { path: { unitId } },
  });
  return data?.node;
}

/** The server imports into the Personal Space root; open the new Node there. */
async function resolveImportedUnitLink(unitId: string): Promise<string | undefined> {
  const node = await resolveUnitNode(unitId);
  return node ? new URL(`/nodes/${node.id}`, window.location.origin).href : undefined;
}

async function resolveUnitName(unitId: string): Promise<string | undefined> {
  return (await resolveUnitNode(unitId))?.name;
}

/**
 * Workspace import/export UI for one editor definition without pulling sibling
 * products' exchange clients or UI packages into the caller's chunk.
 */
export function createWorkspaceImportExportFeatureForDefinition(
  definition: WorkspaceExchangeDefinition,
  options: { readonly mobile: boolean }
): IPresetPlugin {
  let plugin = plugins.get(definition);
  if (!plugin) {
    plugin = createWorkspaceImportExportPlugin(definition);
    plugins.set(definition, plugin);
  }
  return [
    plugin,
    { mobile: options.mobile, resolveUnitLink: resolveImportedUnitLink, resolveUnitName },
  ];
}
