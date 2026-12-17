import { createBaseEditorPresets, baseEditorLocales } from "@univerjs/univer-workspace-editor-presets/bases";
import { UniverBasesPlugin } from "@univerjs-pro/bases";
import UniverBasesEnUS from "@univerjs-pro/bases/locale/en-US";
import UniverBasesZhCN from "@univerjs-pro/bases/locale/zh-CN";
import { UniverBasesExchangeClientPlugin } from "@univerjs-pro/bases-exchange-client";
import { createWorkspaceImportExportFeature } from "../../features/import-export";
import { UniverBasesHistoryUIPlugin } from "@univerjs-pro/bases-history-ui";
import BasesHistoryUIEnUS from "@univerjs-pro/bases-history-ui/locale/en-US";
import BasesHistoryUIZhCN from "@univerjs-pro/bases-history-ui/locale/zh-CN";
import { UniverBasesThreadCommentUIPlugin } from "@univerjs-pro/bases-thread-comment-ui";
import BasesThreadCommentUIEnUS from "@univerjs-pro/bases-thread-comment-ui/locale/en-US";
import BasesThreadCommentUIZhCN from "@univerjs-pro/bases-thread-comment-ui/locale/zh-CN";
import { UniverBasesUIPlugin } from "@univerjs-pro/bases-ui";
import UniverBasesUIEnUS from "@univerjs-pro/bases-ui/locale/en-US";
import UniverBasesUIZhCN from "@univerjs-pro/bases-ui/locale/zh-CN";
import { UniverProFormulaEnginePlugin } from "@univerjs-pro/engine-formula";
import { IImageIoService, type ILanguagePack } from "@univerjs/core";
import UniverDesignEnUS from "@univerjs/design/locale/en-US";
import UniverDesignZhCN from "@univerjs/design/locale/zh-CN";
import { UniverDrawingPlugin } from "@univerjs/drawing";
import UniverEngineFormulaEnUS from "@univerjs/engine-formula/locale/en-US";
import UniverEngineFormulaZhCN from "@univerjs/engine-formula/locale/zh-CN";
import { UniverRenderEnginePlugin } from "@univerjs/engine-render";
import { mergeLocales, type IPreset, type IPresetPlugin } from "@univerjs/presets";
import { UniverRPCMainThreadPlugin } from "@univerjs/rpc";
import { UniverUIPlugin } from "@univerjs/ui";
import UniverUIEnUS from "@univerjs/ui/locale/en-US";
import UniverUIZhCN from "@univerjs/ui/locale/zh-CN";
import ThreadCommentUIEnUS from "@univerjs/thread-comment-ui/locale/en-US";
import ThreadCommentUIZhCN from "@univerjs/thread-comment-ui/locale/zh-CN";
import { yellowTheme } from "@univerjs/themes";

import "@univerjs-pro/bases/facade";
import "@univerjs-pro/bases-dashboard/facade";
import "@univerjs-pro/bases-exchange-client/facade";
import "@univerjs-pro/bases-ui/facade";
import "@univerjs-pro/bases-history-ui/lib/index.css";
import "@univerjs-pro/bases-thread-comment-ui/lib/index.css";
import "@univerjs/design/lib/index.css";
import "@univerjs/ui/lib/index.css";
import "@univerjs/docs-ui/lib/index.css";
import "@univerjs-pro/chart-ui/lib/index.css";
import "@univerjs-pro/bases-ui/lib/index.css";
// Workaround for @univerjs-pro/bases-dashboard-ui@1.7.0-alpha.1 missing lib/index.css.
import "../../workarounds/bases-dashboard-ui-styles.css";
import "@univerjs/thread-comment-ui/lib/index.css";

import {
  createCollaborationEditor,
  type CollaborationEditorProps,
  type ICollaborationEditorDefinition,
} from "../../collaboration-editor";
import { getThreadCommentCollaborationPlugins } from "../../features/thread-comment-features";
import { MAX_UNIVER_IMAGE_BYTES } from "../../features/univer-assets";

export type BaseEditorProps = CollaborationEditorProps;

export { baseEditorLocales } from "@univerjs/univer-workspace-editor-presets/bases";

export { createBaseComparisonPresets } from "@univerjs/univer-workspace-editor-presets/bases";

export const baseEditorDefinition: ICollaborationEditorDefinition = {
  label: "base",
  history: {
    createPlugin: (containerId) => [
      UniverBasesHistoryUIPlugin,
      {
        historyServerUrl: "/universer-api/history",
        univerContainerId: containerId,
      },
    ],
    locales: {
      "zh-CN": BasesHistoryUIZhCN,
      "en-US": BasesHistoryUIEnUS,
    },
  },
  theme: yellowTheme,
  hideCollaborationStatus: true,
  locales: baseEditorLocales,
  collaborationFeaturePlugins: () =>
    getThreadCommentCollaborationPlugins(UniverBasesThreadCommentUIPlugin),
  exchangeFeaturePlugins: () => [
    UniverBasesExchangeClientPlugin,
    createWorkspaceImportExportFeature("base", { mobile: false }),
  ],
  createPresets: (container) => createBaseEditorPresets(container,
    new Worker(new URL("./base-worker.ts", import.meta.url), { type: "module" })),
  load: (univerAPI, unitId) =>
    univerAPI.getCollaboration().loadBaseAsync(unitId),
};

export default createCollaborationEditor(baseEditorDefinition);
