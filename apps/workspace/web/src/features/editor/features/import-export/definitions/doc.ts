import {
  IDocExchangeService,
  UniverDocsExchangeClientPlugin,
} from "@univerjs-pro/docs-exchange-client";
import { ExchangeDocType, ExchangeFormat } from "@univerjs-pro/exchange-client";
import {
  DocumentFlavor,
  IUniverInstanceService,
  UniverInstanceType,
  type DocumentDataModel,
} from "@univerjs/core";
import { currentUnit, type WorkspaceExchangeDefinition } from "./shared";

export const DOC_EXCHANGE: WorkspaceExchangeDefinition = {
  unitType: "doc",
  instanceType: UniverInstanceType.UNIVER_DOC,
  namespace: "docs-exchange-client",
  importExtensions: ["doc", "docx"],
  exportFormats: [ExchangeFormat.DOCX],
  headlessPlugin: UniverDocsExchangeClientPlugin,
  placement: { kind: "ribbon", order: 0.3 },
  bind(injector) {
    const service = () => injector.get(IDocExchangeService);
    const document = () =>
      injector
        .get(IUniverInstanceService)
        .getCurrentUnitOfType<DocumentDataModel>(UniverInstanceType.UNIVER_DOC);
    return {
      currentUnit: () =>
        currentUnit<DocumentDataModel>(injector, UniverInstanceType.UNIVER_DOC, (unit) =>
          unit.getSnapshot().title
        ),
      importToUnit(file) {
        // Keep the imported document in the current document's layout flavor.
        const flavor = document()?.getDocumentStyle().documentFlavor;
        const docType =
          flavor === DocumentFlavor.MODERN
            ? ExchangeDocType.MODERN
            : flavor === DocumentFlavor.TRADITIONAL
              ? ExchangeDocType.TRADITIONAL
              : undefined;
        return service().importDocToUnitId(
          file,
          docType === undefined ? undefined : { docType }
        );
      },
      exportByUnitId: (unitId) => service().exportDocByUnitId(unitId),
    };
  },
};
