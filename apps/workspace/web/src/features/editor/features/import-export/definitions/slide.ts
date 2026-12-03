import { ExchangeFormat } from "@univerjs-pro/exchange-client";
import {
  ISlideExchangeService,
  UniverSlidesExchangeClientPlugin,
} from "@univerjs-pro/slides-exchange-client";
import { UniverInstanceType, type UnitModel } from "@univerjs/core";
import { currentUnit, type WorkspaceExchangeDefinition } from "./shared";

export const SLIDE_EXCHANGE: WorkspaceExchangeDefinition = {
  unitType: "slide",
  instanceType: UniverInstanceType.UNIVER_SLIDE,
  namespace: "slides-exchange-client",
  importExtensions: ["ppt", "pptx"],
  exportFormats: [ExchangeFormat.PPTX],
  headlessPlugin: UniverSlidesExchangeClientPlugin,
  placement: { kind: "ribbon", order: 0.3 },
  bind(injector) {
    const service = () => injector.get(ISlideExchangeService);
    return {
      currentUnit: () =>
        currentUnit<UnitModel<{ readonly title?: string }>>(
          injector,
          UniverInstanceType.UNIVER_SLIDE,
          (unit) => unit.getSnapshot().title
        ),
      importToUnit: (file) => service().importSlideToUnitId(file),
      exportByUnitId: (unitId) => service().exportSlideByUnitId(unitId),
    };
  },
};
