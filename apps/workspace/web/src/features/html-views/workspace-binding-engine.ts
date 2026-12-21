import {
  createWorkspaceHtmlEngine,
  type TranslateHtmlViewWriteError,
} from "@univerjs/univer-workspace-html-viewer/engine";
import { UniverChartEmbedPlugin } from "@univerjs-pro/chart-embed";
import { UniverEmbedPlugin } from "@univerjs-pro/embed";
import { SnapshotService } from "@univerjs-pro/collaboration";
import { IUniverInstanceService, UniverInstanceType, type Univer, type Workbook } from "@univerjs/core";
import { createWorkspaceReferencedUnitProviderRegistration, type WorkspaceReferenceHostContext } from "@univerjs/univer-workspace-reference-provider";
import { withWorkspaceSnapshotServerOverride, loadUniverLicense, resolveCollaborationConfig } from "../editor";
import { api } from "../../shared/api/client";
import { apiError } from "../../shared/api/errors";

import type { components } from "../../../../generated/http/schema";

export type HtmlViewSourceWorktree = Pick<components["schemas"]["WorktreeDetail"], "id" | "state" | "units">;

export class HtmlViewSourceSheetRequiredError extends Error {}
export class HtmlViewUndeclaredSourceError extends Error {}

export type HtmlViewEngine = Awaited<ReturnType<typeof createWorkspaceBindingEngine>>;
export interface HtmlViewCellMeta { readonly formula: boolean; readonly dateFormat: boolean }

/** True when the number format has a date or time token outside quotes, brackets and escapes. */
export const isDateFormat = (pattern: string | undefined) => !!pattern && /[ymdhs]/i.test(pattern.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ""));

export async function createWorkspaceBindingEngine(
  unitId: string,
  user: { id: string; displayName: string; avatarUrl?: string | null; anonymous?: boolean },
  signal: AbortSignal,
  translateError: TranslateHtmlViewWriteError,
  onTrialStarted?: () => void,
  draft = false,
  sourceWorktree?: HtmlViewSourceWorktree,
  /** When set, no Unit outside it loads, neither for the page nor for references inside its Sheets. */
  allowUnit?: (unitId: string) => boolean,
) {
  signal.throwIfAborted();
  if (allowUnit && !allowUnit(unitId)) throw new HtmlViewUndeclaredSourceError();
  const worktree = draft && sourceWorktree?.state !== "merged" ? sourceWorktree : undefined;
  const mappedUnit = worktree?.units.find((unit) => unit.unitId === unitId);
  let canEdit = false;
  let scope: components["schemas"]["CollaborationScope"] = { kind: "trunk" };
  if (mappedUnit && worktree) {
    if (mappedUnit.unitType !== "sheet") throw new HtmlViewSourceSheetRequiredError();
    const opened = await api.POST("/api/worktrees/{worktreeId}/units/{unitId}/open", {
      params: { path: { worktreeId: worktree.id, unitId } },
      body: { mode: "draft" },
      signal,
    });
    if (opened.error) throw apiError(opened.error);
    if (opened.data.unit.unitType !== "sheet" || opened.data.unit.unitId !== unitId)
      throw new HtmlViewSourceSheetRequiredError();
    scope = opened.data.collaborationScope;
  } else {
    const resolved = await api.GET("/api/unit-resources/{unitId}", {
      params: { path: { unitId } }, signal,
    });
    if (resolved.error) throw apiError(resolved.error);
    const opened = await api.POST("/api/resources/{resourceId}/open", {
      params: { path: { resourceId: resolved.data.resource.id } }, signal,
    });
    if (opened.error) throw apiError(opened.error);
    const source = opened.data.resource;
    if (source.kind !== "univer" || source.unitType !== "sheet" || source.unitId !== unitId)
      throw new HtmlViewSourceSheetRequiredError();
    canEdit = !draft && source.editorMode === "edit";
  }
  const collaboration = await resolveCollaborationConfig(scope, unitId);
  const hostContext: WorkspaceReferenceHostContext = worktree
    ? { view: { kind: "worktree", worktreeId: worktree.id }, mappedUnitIds: worktree.units.map((unit) => unit.unitId) }
    : { view: { kind: "trunk" } };
  signal.throwIfAborted();
  const license = await loadUniverLicense();
  signal.throwIfAborted();
  let runtime: Univer | undefined;
  const engine = await createWorkspaceHtmlEngine(
    {
      unitId,
      enableReadOnlyTrial: true,
      ...(onTrialStarted ? { onTrialStarted } : {}),
      translateError,
      canEdit,
      user,
      license,
      collaborationClientConfig: {
        wsSessionTicketUrl: "/universer-api/user/session-ticket",
        authzUrl: "/universer-api/authz",
        ...collaboration.pluginConfig,
        loginUrlKey: "/login",
        sendChangesetTimeout: 200,
        override: withWorkspaceSnapshotServerOverride(collaboration.pluginConfig.override, {
          hostScope: collaboration.hostSnapshotScope,
          origin: location.origin,
          resolveMergePreview: async () => {
            throw new Error("HTML view sources do not use merge previews.");
          },
        }),
      },
      registerEmbed(univer) {
        runtime = univer;
        const references = createWorkspaceReferencedUnitProviderRegistration({
          hostContext,
          resolveSnapshotService: () => univer.__getInjector().get(SnapshotService),
        });
        univer.registerPlugin(UniverEmbedPlugin, {
          resourceRefUnitProviderRegistrations: [allowUnit ? {
            ...references,
            provider: {
              ensureUnit: async (input) => {
                if (!allowUnit(input.ref.unit.selector)) throw new HtmlViewUndeclaredSourceError();
                return references.provider.ensureUnit(input);
              },
            },
          } : references],
        });
        // Referenced charts resolve through the embed runtime, so they must be
        // registered after UniverEmbedPlugin owns the referenced-Unit policy.
        univer.registerPlugin(UniverChartEmbedPlugin);
      },
    },
    signal,
  );
  const loadedWorkbook = () => runtime?.__getInjector().get(IUniverInstanceService).getUnit<Workbook>(unitId, UniverInstanceType.UNIVER_SHEET);
  return Object.assign(engine, {
    /** Formula and number-format facts for diagnostics, read from this engine's loaded workbook. */
    readCellMeta(sheetId: string, row: number, col: number): HtmlViewCellMeta {
      const workbook = loadedWorkbook();
      const cell = workbook?.getSheetBySheetId(sheetId)?.getCellRaw(row, col);
      return { formula: !!(cell?.f || cell?.si), dateFormat: isDateFormat(cell ? workbook?.getStyles().getStyleByCell(cell)?.n?.pattern : undefined) };
    },
    readSheetName(sheetId: string): string | undefined {
      return loadedWorkbook()?.getSheetBySheetId(sheetId)?.getName();
    },
  });
}
