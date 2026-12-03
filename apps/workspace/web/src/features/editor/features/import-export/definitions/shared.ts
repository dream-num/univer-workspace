import { ExchangeFormat } from "@univerjs-pro/exchange-client";
import {
  IUniverInstanceService,
  UniverInstanceType,
  type IAccessor,
  type Injector,
  type Plugin,
  type PluginCtor,
  type UnitModel,
} from "@univerjs/core";
import type { Observable } from "rxjs";

export type WorkspaceExchangeUnitType = "sheet" | "doc" | "slide" | "base" | "pdf";

export interface ExportTargets {
  readonly items: readonly { readonly label: string; readonly value: string }[];
  readonly selectedId: string;
}

/**
 * One editor's view of the SDK exchange services. Every conversion goes
 * through the Workspace server's `/universer-api/exchange` endpoints that the
 * headless exchange client is configured with, so the server keeps owning the
 * license, the Personal Space import target and export authorization.
 */
export interface WorkspaceUnitExchange {
  currentUnit(): { readonly unitId: string; readonly name: string } | undefined;
  importToUnit(file: File): Promise<string | undefined>;
  exportByUnitId(
    unitId: string,
    format: ExchangeFormat,
    targetId?: string
  ): Promise<File | undefined>;
  /** Worksheets or tables that CSV/TSV can export one at a time. */
  exportTargets?(): ExportTargets | undefined;
}

export interface WorkspaceExchangeDefinition {
  readonly unitType: WorkspaceExchangeUnitType;
  readonly instanceType: UniverInstanceType;
  /**
   * The SDK 1.1 package namespace. `@univerjs/docs`, `@univerjs-pro/bases`
   * and `@univerjs-pro/embed-ui` still dispatch or filter these operation
   * ids, so the Workspace UI registers them under the same names.
   */
  readonly namespace: string;
  readonly importExtensions: readonly string[];
  readonly exportFormats: readonly ExchangeFormat[];
  readonly headlessPlugin: PluginCtor<Plugin>;
  readonly placement:
    | { readonly kind: "ribbon"; readonly order: number }
    | { readonly kind: "base-toolbar"; readonly uiPart: string };
  readonly menuDisabled$?: (accessor: IAccessor) => Observable<boolean>;
  bind(injector: Injector): WorkspaceUnitExchange;
}

export function exchangeIds(definition: WorkspaceExchangeDefinition) {
  const { namespace, unitType } = definition;
  return {
    menu: `${namespace}.operation.exchange`,
    importUnit: `${namespace}.operation.import-${unitType}`,
    exportUnit: `${namespace}.operation.export-${unitType}`,
    exportByFormat: `${namespace}.operation.export-${unitType}-by-format`,
    exportDialog: `${namespace}.dialog.export-format`,
  } as const;
}

export function currentUnit<T extends UnitModel>(
  injector: Injector,
  type: UniverInstanceType,
  name: (unit: T) => string | undefined
) {
  const unit = injector
    .get(IUniverInstanceService)
    .getCurrentUnitOfType<T>(type);
  return unit ? { unitId: unit.getUnitId(), name: name(unit) ?? "" } : undefined;
}

export const SPREADSHEET_EXTENSIONS = ["xls", "xlsx", "csv", "tsv"] as const;
export const GRID_EXPORT_FORMATS = [
  ExchangeFormat.XLSX,
  ExchangeFormat.CSV,
  ExchangeFormat.TSV,
] as const;
