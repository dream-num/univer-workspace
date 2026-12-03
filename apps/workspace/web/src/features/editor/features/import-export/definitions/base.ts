import {
  IBaseExchangeService,
  UniverBasesExchangeClientPlugin,
} from "@univerjs-pro/bases-exchange-client";
import {
  BASE_TOOLBAR_EXTRA_ACTIONS,
  IBaseUIStateService,
} from "@univerjs-pro/bases-ui";
import {
  IUniverInstanceService,
  UniverInstanceType,
  type BaseDataModel,
} from "@univerjs/core";
import {
  currentUnit,
  GRID_EXPORT_FORMATS,
  SPREADSHEET_EXTENSIONS,
  type WorkspaceExchangeDefinition,
} from "./shared";

export const BASE_EXCHANGE: WorkspaceExchangeDefinition = {
  unitType: "base",
  instanceType: UniverInstanceType.UNIVER_BASE,
  namespace: "bases-exchange-client",
  importExtensions: SPREADSHEET_EXTENSIONS,
  exportFormats: GRID_EXPORT_FORMATS,
  headlessPlugin: UniverBasesExchangeClientPlugin,
  placement: { kind: "base-toolbar", uiPart: BASE_TOOLBAR_EXTRA_ACTIONS },
  bind(injector) {
    const service = () => injector.get(IBaseExchangeService);
    const base = () =>
      injector
        .get(IUniverInstanceService)
        .getCurrentUnitOfType<BaseDataModel>(UniverInstanceType.UNIVER_BASE);
    return {
      currentUnit: () =>
        currentUnit<BaseDataModel>(injector, UniverInstanceType.UNIVER_BASE, (unit) =>
          unit.getSnapshot().name
        ),
      importToUnit: (file) => service().importBaseToUnitId(file),
      exportByUnitId: (unitId, format, tableId) =>
        service().exportBaseByUnitId(unitId, format, tableId),
      exportTargets() {
        const unit = base();
        if (!unit) return undefined;
        const snapshot = unit.getSnapshot();
        const items = snapshot.tableOrder
          .map((tableId) => snapshot.tables[tableId])
          .filter((table) => table !== undefined)
          .map((table) => ({ label: table.name, value: table.id }));
        const activeTableId = injector.has(IBaseUIStateService)
          ? injector.get(IBaseUIStateService).getState().activeTableId
          : undefined;
        return {
          items,
          selectedId: items.some((item) => item.value === activeTableId)
            ? activeTableId!
            : items[0]?.value ?? "",
        };
      },
    };
  },
};
