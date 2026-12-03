import { ExchangeFormat } from "@univerjs-pro/exchange-client";
import {
  IPdfExchangeService,
  UniverPdfsExchangeClientPlugin,
} from "@univerjs-pro/pdfs-exchange-client";
import { UniverInstanceType, type UnitModel } from "@univerjs/core";
import { currentUnit, type WorkspaceExchangeDefinition } from "./shared";

export const PDF_EXCHANGE: WorkspaceExchangeDefinition = {
  unitType: "pdf",
  instanceType: UniverInstanceType.UNIVER_PDF,
  namespace: "pdfs-exchange-client",
  importExtensions: ["pdf"],
  exportFormats: [ExchangeFormat.PDF],
  headlessPlugin: UniverPdfsExchangeClientPlugin,
  placement: { kind: "ribbon", order: 0.3 },
  bind(injector) {
    const service = () => injector.get(IPdfExchangeService);
    return {
      currentUnit: () =>
        currentUnit<UnitModel<{ readonly name?: string }>>(
          injector,
          UniverInstanceType.UNIVER_PDF,
          (unit) => unit.getSnapshot().name
        ),
      importToUnit: (file) => service().importPdfToUnitId(file),
      exportByUnitId: (unitId) => service().exportPdfByUnitId(unitId),
    };
  },
};
