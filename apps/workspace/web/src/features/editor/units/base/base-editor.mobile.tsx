import { UniverBasesExchangeClientPlugin } from "@univerjs-pro/bases-exchange-client";

import {
  createCollaborationEditor,
  type CollaborationEditorProps,
} from "../../collaboration-editor";
import { createMobileExchangeFeaturePlugins } from "../../features/exchange-plugins";
import { BASE_EXCHANGE } from "../../features/import-export/definitions/base";
import { createWorkspaceImportExportFeatureForDefinition } from "../../features/import-export/feature";
import { baseEditorDefinition } from "./base-editor";
import { createBaseMobilePresets } from "./base-mobile-presets";

export type BaseEditorProps = CollaborationEditorProps;

/** History and comments keep their desktop plugins; neither has a Mobile variant. */
export default createCollaborationEditor({
  ...baseEditorDefinition,
  mobile: true,
  // See createMobileExchangeFeaturePlugins.
  exchangeProvidedByPreset: true,
  exchangeFeaturePlugins: () =>
    createMobileExchangeFeaturePlugins([
      UniverBasesExchangeClientPlugin,
      createWorkspaceImportExportFeatureForDefinition(BASE_EXCHANGE, { mobile: true }),
    ]),
  createPresets: (container) => createBaseMobilePresets(container),
});
