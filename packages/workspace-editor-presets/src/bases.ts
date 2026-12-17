import { UniverBasesPlugin } from "@univerjs-pro/bases";
import UniverBasesEnUS from "@univerjs-pro/bases/locale/en-US";
import UniverBasesZhCN from "@univerjs-pro/bases/locale/zh-CN";
import { UniverBaseDashboardPlugin } from "@univerjs-pro/bases-dashboard";
import UniverBaseDashboardEnUS from "@univerjs-pro/bases-dashboard/locale/en-US";
import UniverBaseDashboardZhCN from "@univerjs-pro/bases-dashboard/locale/zh-CN";
import { UniverBaseDashboardUIPlugin } from "@univerjs-pro/bases-dashboard-ui";
import UniverBaseDashboardUIEnUS from "@univerjs-pro/bases-dashboard-ui/locale/en-US";
import UniverBaseDashboardUIZhCN from "@univerjs-pro/bases-dashboard-ui/locale/zh-CN";
import { UniverBasesExchangeClientPlugin } from "@univerjs-pro/bases-exchange-client";
import { UniverBasesHistoryUIPlugin } from "@univerjs-pro/bases-history-ui";
import BasesHistoryUIEnUS from "@univerjs-pro/bases-history-ui/locale/en-US";
import BasesHistoryUIZhCN from "@univerjs-pro/bases-history-ui/locale/zh-CN";
import { UniverBasesThreadCommentUIPlugin } from "@univerjs-pro/bases-thread-comment-ui";
import BasesThreadCommentUIEnUS from "@univerjs-pro/bases-thread-comment-ui/locale/en-US";
import BasesThreadCommentUIZhCN from "@univerjs-pro/bases-thread-comment-ui/locale/zh-CN";
import { UniverBasesUIPlugin } from "@univerjs-pro/bases-ui";
import UniverBasesUIEnUS from "@univerjs-pro/bases-ui/locale/en-US";
import UniverBasesUIZhCN from "@univerjs-pro/bases-ui/locale/zh-CN";
import ChartUIEnUS from "@univerjs-pro/chart-ui/locale/en-US";
import ChartUIZhCN from "@univerjs-pro/chart-ui/locale/zh-CN";
import EngineChartEnUS from "@univerjs-pro/engine-chart/locale/en-US";
import EngineChartZhCN from "@univerjs-pro/engine-chart/locale/zh-CN";
import { IAttachmentIoService } from "@univerjs-pro/resources";
import { UniverProFormulaEnginePlugin } from "@univerjs-pro/engine-formula";
import { IImageIoService, type ILanguagePack } from "@univerjs/core";
import UniverDesignEnUS from "@univerjs/design/locale/en-US";
import UniverDesignZhCN from "@univerjs/design/locale/zh-CN";
import UniverDocsUIEnUS from "@univerjs/docs-ui/locale/en-US";
import UniverDocsUIZhCN from "@univerjs/docs-ui/locale/zh-CN";
import { UniverDrawingPlugin } from "@univerjs/drawing";
import UniverEngineFormulaEnUS from "@univerjs/engine-formula/locale/en-US";
import UniverEngineFormulaZhCN from "@univerjs/engine-formula/locale/zh-CN";
import { UniverRenderEnginePlugin } from "@univerjs/engine-render";
import { mergeLocales, type IPreset, type IPresetPlugin } from "@univerjs/presets";
import { UniverRPCMainThreadPlugin } from "@univerjs/rpc";
import { UniverUIPlugin } from "@univerjs/ui";
import UniverUIEnUS from "@univerjs/ui/locale/en-US";
import UniverUIZhCN from "@univerjs/ui/locale/zh-CN";
import ThreadCommentUIEnUS from "@univerjs/thread-comment-ui/locale/en-US";
import ThreadCommentUIZhCN from "@univerjs/thread-comment-ui/locale/zh-CN";
import { yellowTheme } from "@univerjs/themes";

import "@univerjs-pro/bases/facade";
import "@univerjs-pro/bases-dashboard/facade";
import "@univerjs-pro/bases-exchange-client/facade";
import "@univerjs-pro/bases-ui/facade";
const MAX_UNIVER_IMAGE_BYTES = 20 * 1024 * 1024;
export const baseEditorLocales: Readonly<
  Record<"zh-CN" | "en-US", ILanguagePack>
> = {
  "zh-CN": mergeLocales(
    ChartUIZhCN,
    EngineChartZhCN,
    UniverDesignZhCN,
    UniverUIZhCN,
    UniverDocsUIZhCN,
    UniverEngineFormulaZhCN,
    UniverBasesZhCN,
    UniverBasesUIZhCN,
    UniverBaseDashboardZhCN,
    UniverBaseDashboardUIZhCN,
    ThreadCommentUIZhCN,
    BasesThreadCommentUIZhCN
  ),
  "en-US": mergeLocales(
    ChartUIEnUS,
    EngineChartEnUS,
    UniverDesignEnUS,
    UniverUIEnUS,
    UniverDocsUIEnUS,
    UniverEngineFormulaEnUS,
    UniverBasesEnUS,
    UniverBasesUIEnUS,
    UniverBaseDashboardEnUS,
    UniverBaseDashboardUIEnUS,
    ThreadCommentUIEnUS,
    BasesThreadCommentUIEnUS
  ),
};

export function createBaseEditorPresets(container: HTMLElement, worker: Worker): IPreset[] {
  return [
    {
      plugins: [
        UniverRenderEnginePlugin,
        [
          UniverProFormulaEnginePlugin,
          {
            notExecuteFormula: true,
          },
        ],
        [
          UniverUIPlugin,
          {
            container,
            ribbonType: "grid",
            toolbar: false,
            footer: false,
          },
        ],
        [
          UniverRPCMainThreadPlugin,
          {
            workerURL: worker,
          },
        ],
        [
          UniverDrawingPlugin,
          {
            allowImageSize: MAX_UNIVER_IMAGE_BYTES,
            // The collaboration plugin owns the remote image service. Remove
            // Drawing's local implementation to keep a single registration.
            override: [[IImageIoService, null]],
          },
        ],
        UniverBasesPlugin,
        [
          UniverBaseDashboardPlugin,
          {
            notExecuteCalculation: true,
          },
        ],
        [
          UniverBasesUIPlugin,
          {
            override: [[IAttachmentIoService, null]],
            workbench: {
              collaborationStatus: false,
              footer: false,
            },
          },
        ],
        UniverBaseDashboardUIPlugin,
      ],
    },
  ];
}

export function createBaseComparisonPresets(
  container: HTMLElement,
  options: { collaboration?: boolean; worker?: boolean; onWorker?: (worker: Worker) => void; createWorker?: () => Worker } = {},
): IPreset[] {
  const worker = options.worker === false ? undefined : options.createWorker?.() ?? new Worker(
    new URL("./base-worker.ts", import.meta.url), { type: "module" },
  );
  if (worker) options.onWorker?.(worker);
  return [
    {
      plugins: [
        UniverRenderEnginePlugin,
        [
          UniverProFormulaEnginePlugin,
          {
            notExecuteFormula: true,
          },
        ],
        [
          UniverUIPlugin,
          {
            container,
            ribbonType: "grid",
            header: false,
            toolbar: false,
            footer: false,
            disableAutoFocus: true,
          },
        ],
        ...(worker ? [[UniverRPCMainThreadPlugin, { workerURL: worker }] satisfies IPresetPlugin] : []),
        [
          UniverDrawingPlugin,
          {
            allowImageSize: MAX_UNIVER_IMAGE_BYTES,
            ...(options.collaboration ? { override: [[IImageIoService, null]] } : {}),
          },
        ],
        UniverBasesPlugin,
        [
          UniverBaseDashboardPlugin,
          {
            notExecuteCalculation: worker ? true : undefined,
          },
        ],
        [
          UniverBasesUIPlugin,
          {
            ...(options.collaboration ? { override: [[IAttachmentIoService, null]] } : {}),
            workbench: {
              collaborationStatus: false,
              footer: false,
            },
          },
        ],
        UniverBaseDashboardUIPlugin,
      ],
    },
  ];
}
