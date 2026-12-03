import {
  createDocEditorPresets,
  docEditorLocales,
} from "@univerjs/univer-workspace-editor-presets/docs";
import { UniverDocsExchangeClientPlugin } from "@univerjs-pro/docs-exchange-client";
import { UniverDocsHistoryUIPlugin } from "@univerjs-pro/docs-history-ui";
import { UniverDocsPrintPlugin } from "@univerjs-pro/docs-print";
import { defaultTheme } from "@univerjs/themes";

import "@univerjs-pro/chart-ui/facade";
import "@univerjs-pro/docs-callout/facade";
import "@univerjs-pro/docs-chart/facade";
import "@univerjs-pro/docs-code/facade";
import "@univerjs-pro/docs-column/facade";
import "@univerjs-pro/docs-exchange-client/facade";
import "@univerjs-pro/docs-latex/facade";
import "@univerjs-pro/docs-list/facade";
import "@univerjs-pro/docs-quote/facade";
import "@univerjs-pro/docs-shape/facade";
import "@univerjs-pro/docs-table/facade";
import "@univerjs-pro/engine-chart/facade";
import "@univerjs/preset-docs-core/lib/index.css";
import "@univerjs/preset-docs-drawing/lib/index.css";
import "@univerjs/preset-docs-hyper-link/lib/index.css";
import "@univerjs/preset-docs-thread-comment/lib/index.css";
import "@univerjs/find-replace/lib/index.css";
import "@univerjs-pro/chart-ui/lib/index.css";
import "@univerjs-pro/shape-editor-ui/lib/index.css";
import "@univerjs-pro/docs-callout-ui/lib/index.css";
import "@univerjs-pro/docs-chart-ui/lib/index.css";
import "@univerjs-pro/docs-code-ui/lib/index.css";
import "@univerjs-pro/docs-column-ui/lib/index.css";
import "@univerjs-pro/docs-latex-ui/lib/index.css";
import "@univerjs-pro/docs-list-ui/lib/index.css";
import "@univerjs-pro/docs-print/lib/index.css";
import "@univerjs-pro/docs-quote-ui/lib/index.css";
import "@univerjs-pro/docs-shape-ui/lib/index.css";
import "@univerjs-pro/docs-table-ui/lib/index.css";

import {
  createCollaborationEditor,
  type CollaborationEditorProps,
  type ICollaborationEditorDefinition,
} from "../../collaboration-editor";
import { loadDocHistoryLocale } from "../../editor-assets";
import { DOC_EXCHANGE } from "../../features/import-export/definitions/doc";
import { createWorkspaceImportExportFeatureForDefinition } from "../../features/import-export/feature";
import { getDocThreadCommentCollaborationPlugins } from "../../workarounds/doc-thread-comment-delete";

export type DocEditorProps = CollaborationEditorProps;

export {
  createDocComparisonPresets,
  docEditorLocales,
} from "@univerjs/univer-workspace-editor-presets/docs";

export const docEditorDefinition: ICollaborationEditorDefinition = {
  liveSheetReferences: true,
  label: "document",
  history: {
    createPlugin: (containerId) => [
      UniverDocsHistoryUIPlugin,
      {
        historyServerUrl: "/universer-api/history",
        univerContainerId: containerId,
      },
    ],
    loadLocale: loadDocHistoryLocale,
  },
  theme: defaultTheme,
  locales: docEditorLocales,
  collaborationFeaturePlugins: () =>
    getDocThreadCommentCollaborationPlugins(),
  exchangeFeaturePlugins: () => [
    UniverDocsExchangeClientPlugin,
    createWorkspaceImportExportFeatureForDefinition(DOC_EXCHANGE, { mobile: false }),
  ],
  printFeaturePlugins: () => [UniverDocsPrintPlugin],
  createPresets: (container, _license, _collaborationScope, compact) =>
    createDocEditorPresets(container, compact),
  load: (univerAPI, unitId) =>
    univerAPI.getCollaboration().loadDocAsync(unitId),
};

export default createCollaborationEditor(docEditorDefinition);
