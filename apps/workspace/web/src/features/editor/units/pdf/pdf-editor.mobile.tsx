import { UniverPdfsExchangeClientPlugin } from "@univerjs-pro/pdfs-exchange-client";

import {
  createCollaborationEditor,
  type CollaborationEditorProps,
} from "../../collaboration-editor";
import { PDF_EXCHANGE } from "../../features/import-export/definitions/pdf";
import { createWorkspaceImportExportFeatureForDefinition } from "../../features/import-export/feature";
import { createPdfPresets, pdfEditorDefinition } from "./pdf-editor";

export type PdfEditorProps = CollaborationEditorProps;

/**
 * Touch variant of the PDF editor. SDK 1.3.1 ships no Mobile UI plugin for
 * PDF, so this keeps the desktop composition and only skips the desktop-only
 * Embed UI that the editor factory attaches to non-mobile editors.
 */
export default createCollaborationEditor({
  ...pdfEditorDefinition,
  mobile: true,
  exchangeFeaturePlugins: () => [
    UniverPdfsExchangeClientPlugin,
    createWorkspaceImportExportFeatureForDefinition(PDF_EXCHANGE, { mobile: true }),
  ],
  createPresets: (container) => createPdfPresets(container),
});
