import {
  ISheetExchangeService,
  UniverSheetsExchangeClientPlugin,
} from "@univerjs-pro/sheets-exchange-client";
import {
  IUniverInstanceService,
  UniverInstanceType,
  type Workbook,
} from "@univerjs/core";
import { WorkbookExportPermission } from "@univerjs/sheets";
import { getCurrentRangeDisable$ } from "@univerjs/sheets-ui";
import {
  currentUnit,
  GRID_EXPORT_FORMATS,
  SPREADSHEET_EXTENSIONS,
  type WorkspaceExchangeDefinition,
} from "./shared";

export const SHEET_EXCHANGE: WorkspaceExchangeDefinition = {
  unitType: "sheet",
  instanceType: UniverInstanceType.UNIVER_SHEET,
  namespace: "sheets-exchange-client",
  importExtensions: SPREADSHEET_EXTENSIONS,
  exportFormats: GRID_EXPORT_FORMATS,
  headlessPlugin: UniverSheetsExchangeClientPlugin,
  placement: { kind: "ribbon", order: 0.03 },
  menuDisabled$: (accessor) =>
    getCurrentRangeDisable$(accessor, { workbookTypes: [WorkbookExportPermission] }),
  bind(injector) {
    const service = () => injector.get(ISheetExchangeService);
    const workbook = () =>
      injector
        .get(IUniverInstanceService)
        .getCurrentUnitOfType<Workbook>(UniverInstanceType.UNIVER_SHEET);
    return {
      currentUnit: () =>
        currentUnit<Workbook>(injector, UniverInstanceType.UNIVER_SHEET, (unit) =>
          unit.getSnapshot().name
        ),
      importToUnit: (file) => service().importSheetToUnitId(file),
      exportByUnitId: (unitId, format, sheetId) =>
        service().exportSheetByUnitId(unitId, format, sheetId),
      exportTargets() {
        const unit = workbook();
        if (!unit) return undefined;
        return {
          selectedId:
            unit.getActiveSheet(true)?.getSheetId() ??
            unit.getSheets()[0]?.getSheetId() ??
            "",
          items: unit.getSheets().map((sheet) => ({
            label: sheet.getName(),
            value: sheet.getSheetId(),
          })),
        };
      },
    };
  },
};
