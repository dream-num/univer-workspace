import {
  ICommandService,
  LocaleService,
  LocaleType,
  LogLevel,
  Univer,
  UniverInstanceType,
} from "@univerjs/core";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

describe("Workspace Base presets", () => {
  it("registers Base Dashboard plugins, worker runtime, and localized create-menu labels", async () => {
    vi.stubGlobal("Path2D", class {});
    const container = { id: "test-base-editor" } as HTMLElement;
    const worker = {} as Worker;

    const [
      { baseEditorLocales, createBaseEditorPresets },
      { UniverBaseDashboardPlugin },
      { UniverBaseDashboardUIPlugin },
      { startBaseWorker },
    ] = await Promise.all([
      import("@univerjs/univer-workspace-editor-presets/bases"),
      import("@univerjs-pro/bases-dashboard"),
      import("@univerjs-pro/bases-dashboard-ui"),
      import("@univerjs/univer-workspace-editor-presets/base-worker-runtime"),
    ]);

    const presets = createBaseEditorPresets(container, worker);
    const plugins = presets.flatMap((preset) => preset.plugins);
    expect(plugins).toContainEqual([
      UniverBaseDashboardPlugin,
      { notExecuteCalculation: true },
    ]);
    expect(plugins).toContain(UniverBaseDashboardUIPlugin);

    // Verify locale resolution for Base Dashboard sidebar create menu and Pivot view.
    const localeUniver = new Univer({
      locale: LocaleType.ZH_CN,
      locales: {
        [LocaleType.ZH_CN]: baseEditorLocales["zh-CN"],
        [LocaleType.EN_US]: baseEditorLocales["en-US"],
      },
      logLevel: LogLevel.ERROR,
    });
    try {
      const localeService = localeUniver.__getInjector().get(LocaleService);
      expect(localeService.t("bases-dashboard-ui.dashboard.add")).toBe(
        "添加仪表盘"
      );
      expect(localeService.t("bases-dashboard-ui.dashboard.search")).toBe(
        "搜索数据表和仪表盘"
      );
      expect(localeService.t("bases-dashboard-ui.pivot.name")).toBe("透视视图");

      localeService.setLocale(LocaleType.EN_US);
      expect(localeService.t("bases-dashboard-ui.dashboard.add")).toBe(
        "Add dashboard"
      );
      expect(localeService.t("bases-dashboard-ui.pivot.name")).toBe(
        "Pivot view"
      );
    } finally {
      localeUniver.dispose();
    }

    // Verify worker runtime boots with RemoteBases and RemoteBaseDashboard
    // and registers the remote pivot calculation mutation when a Base loads.
    vi.stubGlobal("postMessage", vi.fn());
    vi.stubGlobal("addEventListener", vi.fn());
    vi.stubGlobal("removeEventListener", vi.fn());
    vi.stubGlobal("self", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      postMessage: vi.fn(),
    });
    const workerUniver = startBaseWorker({ license: "test-license" });
    try {
      const base = workerUniver.createUnit(UniverInstanceType.UNIVER_BASE, {
        id: "base-worker-test",
        name: "Test",
        schemaVersion: 1,
        tables: {},
        tableOrder: [],
        createdAt: 0,
        updatedAt: 0,
      });
      expect(base.getUnitId()).toBe("base-worker-test");
      const commandService = workerUniver
        .__getInjector()
        .get(ICommandService);
      expect(
        commandService.hasCommand(
          "base-dashboard.mutation.request-pivot-calculation"
        )
      ).toBe(true);
    } finally {
      workerUniver.dispose();
    }
  }, 30_000);
});
