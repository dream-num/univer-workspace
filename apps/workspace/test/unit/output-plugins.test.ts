import type { IPresetPlugin } from "@univerjs/presets";
import { describe, expect, it } from "vitest";

describe("Workspace output plugins", () => {
  it("registers shared exchange before the host plugin and keeps print available", async () => {
    Object.defineProperty(globalThis, "Path2D", {
      configurable: true,
      value: class Path2D {},
    });
    const [
      { UniverDocsExchangeClientPlugin },
      { UniverDocsPrintPlugin },
      { UniverExchangeClientPlugin },
      { createWorkspaceOutputPlugins },
      { WorkspaceOleLinkPlugin },
    ] = await Promise.all([
      import("@univerjs-pro/docs-exchange-client"),
      import("@univerjs-pro/docs-print"),
      import("@univerjs-pro/exchange-client"),
      import("../../web/src/features/editor/features/exchange-plugins.js"),
      import("../../web/src/features/editor/features/ole-link-plugin.js"),
    ]);

    const enabled = createWorkspaceOutputPlugins({
      origin: "https://workspace.example",
      exchangeEnabled: true,
      exchangeProvidedByPreset: false,
      exchangeFeaturePlugins: [UniverDocsExchangeClientPlugin],
      printFeaturePlugins: [UniverDocsPrintPlugin],
    });
    // Converted attachments open through the exchange client, so their link plugin follows it.
    expect(enabled.map(pluginConstructor)).toEqual([
      UniverExchangeClientPlugin,
      WorkspaceOleLinkPlugin,
      UniverDocsExchangeClientPlugin,
      UniverDocsPrintPlugin,
    ]);
    expect(Array.isArray(enabled[0]) ? enabled[0][1] : undefined).toMatchObject({
      exportServerUrl: "https://workspace.example/universer-api/exchange/{type}/export",
    });

    const disabled = createWorkspaceOutputPlugins({
      origin: "https://workspace.example",
      exchangeEnabled: false,
      exchangeProvidedByPreset: false,
      exchangeFeaturePlugins: [UniverDocsExchangeClientPlugin],
      printFeaturePlugins: [UniverDocsPrintPlugin],
    });
    expect(disabled.map(pluginConstructor)).toEqual([UniverDocsPrintPlugin]);

    const presetExchange = createWorkspaceOutputPlugins({
      origin: "https://workspace.example",
      exchangeEnabled: true,
      exchangeProvidedByPreset: true,
      exchangeFeaturePlugins: [],
      printFeaturePlugins: [UniverDocsPrintPlugin],
    });
    expect(presetExchange.map(pluginConstructor)).toEqual([UniverDocsPrintPlugin]);
  }, 15_000);

  it("injects IConfigService after the plugin config argument and sets drawing.config.ole.getLink onReady", async () => {
    const [{ ConfigService, IConfigService, Injector }, { WorkspaceOleLinkPlugin }] =
      await Promise.all([
        import("@univerjs/core"),
        import("../../web/src/features/editor/features/ole-link-plugin.js"),
      ]);

    const configService = new ConfigService();
    configService.setConfig("drawing.config", {
      attachmentIo: { upload: "keep" },
    });
    const injector = new Injector([[IConfigService, { useValue: configService }]]);

    // Mirror PluginService._initPlugin, which passes the plugin options as argument 0.
    const plugin = injector.createInstance(WorkspaceOleLinkPlugin, undefined);
    plugin.onReady();

    const updated = configService.getConfig<{
      attachmentIo?: { upload: string };
      ole?: { getLink?: (unitId: string) => string };
    }>("drawing.config");
    expect(updated?.attachmentIo).toEqual({ upload: "keep" });
    expect(updated?.ole?.getLink?.("unit/123")).toBe("/preview/unit%2F123");

    const customGetLink = (unitId: string) => `/custom/${unitId}`;
    configService.setConfig("drawing.config", {
      ole: { getLink: customGetLink },
    });
    plugin.onReady();
    expect(
      configService.getConfig<{ ole?: { getLink?: (unitId: string) => string } }>("drawing.config")
        ?.ole?.getLink,
    ).toBe(customGetLink);

    injector.dispose();
  });
});

function pluginConstructor(plugin: IPresetPlugin) {
  return Array.isArray(plugin) ? plugin[0] : plugin;
}
