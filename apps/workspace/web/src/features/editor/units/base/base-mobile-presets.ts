import { UniverBasesPlugin } from "@univerjs-pro/bases";
import { UniverBaseDashboardPlugin } from "@univerjs-pro/bases-dashboard";
import { UniverBaseDashboardMobileUIPlugin } from "@univerjs-pro/bases-dashboard-ui";
import { UniverBasesMobileUIPlugin } from "@univerjs-pro/bases-ui";
import { UniverChartMobileUIPlugin } from "@univerjs-pro/chart-ui";
import { IAttachmentIoService } from "@univerjs-pro/resources";
import { UniverProFormulaEnginePlugin } from "@univerjs-pro/engine-formula";
import { IImageIoService } from "@univerjs/core";
import { UniverDocsPlugin } from "@univerjs/docs";
import { UniverDocsMobileUIPlugin } from "@univerjs/docs-ui";
import { UniverDrawingPlugin } from "@univerjs/drawing";
import { UniverRenderEnginePlugin } from "@univerjs/engine-render";
import type { IPreset } from "@univerjs/presets";
import { UniverRPCMainThreadPlugin } from "@univerjs/rpc";
import { UniverThreadCommentMobileUIPlugin } from "@univerjs/thread-comment-ui";
import { UniverMobileUIPlugin } from "@univerjs/ui";

import { MAX_UNIVER_IMAGE_BYTES } from "../../features/univer-assets";

/**
 * Mobile counterpart of the Base editor presets, modeled on univer-pro dev
 * examples/src/bases/mobile-collaboration. bases-thread-comment-ui has no
 * Mobile variant; registering the Mobile Docs and ThreadComment UI here
 * satisfies its dependencies so the desktop counterparts are not pulled in
 * implicitly.
 */
export function createBaseMobilePresets(container: HTMLElement): IPreset[] {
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
          UniverMobileUIPlugin,
          {
            container,
            toolbar: false,
            footer: false,
          },
        ],
        [
          UniverRPCMainThreadPlugin,
          {
            workerURL: new Worker(new URL("./base-worker.ts", import.meta.url), {
              type: "module",
            }),
          },
        ],
        [
          UniverDrawingPlugin,
          {
            allowImageSize: MAX_UNIVER_IMAGE_BYTES,
            // The collaboration plugin owns the remote image service.
            override: [[IImageIoService, null]],
          },
        ],
        UniverDocsPlugin,
        UniverDocsMobileUIPlugin,
        UniverThreadCommentMobileUIPlugin,
        UniverBasesPlugin,
        [
          UniverBaseDashboardPlugin,
          {
            notExecuteCalculation: true,
          },
        ],
        [
          UniverBasesMobileUIPlugin,
          {
            override: [[IAttachmentIoService, null]],
            workbench: {
              collaborationStatus: false,
              footer: false,
            },
          },
        ],
        UniverChartMobileUIPlugin,
        UniverBaseDashboardMobileUIPlugin,
      ],
    },
  ];
}
