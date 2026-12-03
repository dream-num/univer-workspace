export {
  currentUnit,
  exchangeIds,
  GRID_EXPORT_FORMATS,
  SPREADSHEET_EXTENSIONS,
  type ExportTargets,
  type WorkspaceExchangeDefinition,
  type WorkspaceExchangeUnitType,
  type WorkspaceUnitExchange,
} from "./definitions/shared";
import { BASE_EXCHANGE } from "./definitions/base";
import { DOC_EXCHANGE } from "./definitions/doc";
import { PDF_EXCHANGE } from "./definitions/pdf";
import { SHEET_EXCHANGE } from "./definitions/sheet";
import { SLIDE_EXCHANGE } from "./definitions/slide";
import type {
  WorkspaceExchangeDefinition,
  WorkspaceExchangeUnitType,
} from "./definitions/shared";

export {
  BASE_EXCHANGE,
  DOC_EXCHANGE,
  PDF_EXCHANGE,
  SHEET_EXCHANGE,
  SLIDE_EXCHANGE,
};

export const WORKSPACE_EXCHANGE_DEFINITIONS: Readonly<
  Record<WorkspaceExchangeUnitType, WorkspaceExchangeDefinition>
> = {
  sheet: SHEET_EXCHANGE,
  doc: DOC_EXCHANGE,
  slide: SLIDE_EXCHANGE,
  base: BASE_EXCHANGE,
  pdf: PDF_EXCHANGE,
};
