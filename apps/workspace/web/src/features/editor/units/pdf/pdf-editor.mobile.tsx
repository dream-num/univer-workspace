import { UniverPdfsPlugin } from "@univerjs-pro/pdfs";
import { UniverPdfsExchangeClientPlugin } from "@univerjs-pro/pdfs-exchange-client";
import { UniverPdfsMobilePrintPlugin } from "@univerjs-pro/pdfs-print";
import { UniverPdfsMobileUIPlugin } from "@univerjs-pro/pdfs-ui";
import { UniverDocsPlugin } from "@univerjs/docs";
import { UniverDocsMobileUIPlugin } from "@univerjs/docs-ui";
import { UniverRenderEnginePlugin } from "@univerjs/engine-render";
import type { IPreset } from "@univerjs/presets";
import { UniverMobileUIPlugin } from "@univerjs/ui";

import {
  createCollaborationEditor,
  type CollaborationEditorProps,
} from "../../collaboration-editor";
import { createWorkspaceImportExportFeature } from "../../features/import-export";
import { pdfEditorDefinition } from "./pdf-editor";
import thumbnailWorkerURL from "./pdf-worker?worker&url";

export type PdfEditorProps = CollaborationEditorProps;

export function createPdfMobilePresets(container: HTMLElement): IPreset[] {
  return [
    {
      plugins: [
        UniverRenderEnginePlugin,
        [UniverMobileUIPlugin, { container, footer: false }],
        UniverDocsPlugin,
        [UniverDocsMobileUIPlugin, { footer: false }],
        UniverPdfsPlugin,
        [UniverPdfsMobileUIPlugin, { thumbnailWorkerURL }],
      ],
    },
  ];
}

/**
 * Touch variant of the PDF editor, modeled on univer-pro examples/src/pdfs/mobile.
 */
export default createCollaborationEditor({
  ...pdfEditorDefinition,
  mobile: true,
  exchangeFeaturePlugins: () => [
    UniverPdfsExchangeClientPlugin,
    createWorkspaceImportExportFeature("pdf", { mobile: true }),
  ],
  printFeaturePlugins: () => [UniverPdfsMobilePrintPlugin],
  createPresets: (container) => createPdfMobilePresets(container),
});
