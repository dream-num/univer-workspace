import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const editorSources = {
  base: readEditorSource("base"),
  board: readEditorSource("board"),
  doc: readEditorSource("doc"),
  sheet: readEditorSource("sheet"),
  slide: readEditorSource("slide"),
};
const globalStyles = readFileSync(
  new URL("../../web/src/app/styles/global.css", import.meta.url),
  "utf8"
);
const comparisonUniverSource = readFileSync(
  new URL(
    "../../web/src/features/editor/comparison-univer.ts",
    import.meta.url
  ),
  "utf8"
);
const sheetComparisonPresetSource = readFileSync(
  new URL(
    "../../web/src/features/editor/units/sheet/sheet-comparison-presets.ts",
    import.meta.url
  ),
  "utf8"
);
const sheetMobileEditorSource = readFileSync(
  new URL(
    "../../web/src/features/editor/units/sheet/sheet-editor.mobile.tsx",
    import.meta.url
  ),
  "utf8"
);
const embedProductRuntimeSource = readFileSync(
  new URL(
    "../../web/src/features/editor/embed-product-runtime.ts",
    import.meta.url
  ),
  "utf8"
);

describe("editor integration assets", () => {
  it("loads shared styles before manual Plugin Mode product styles", () => {
    expect(globalStyles).toContain('@import "tailwindcss";');
    expect(globalStyles).toContain(
      '@import "@univerkit/unit-comparison-viewer/styles.css";'
    );
    expect(globalStyles.indexOf('@import "tailwindcss";')).toBeLessThan(
      globalStyles.indexOf(
        '@import "@univerkit/unit-comparison-viewer/styles.css";'
      )
    );
    expectImportsInOrder(editorSources.base, [
      "@univerjs/design/lib/index.css",
      "@univerjs/ui/lib/index.css",
      "@univerjs/docs-ui/lib/index.css",
      "@univerjs-pro/chart-ui/lib/index.css",
      "@univerjs-pro/bases-ui/lib/index.css",
      "@univerjs-pro/bases-dashboard-ui/lib/index.css",
    ]);
    expectImportsInOrder(editorSources.slide, [
      "@univerjs/design/lib/index.css",
      "@univerjs/ui/lib/index.css",
      "@univerjs/docs-ui/lib/index.css",
      "@univerjs/drawing-ui/lib/index.css",
      "@univerjs-pro/chart-ui/lib/index.css",
      "@univerjs-pro/shape-editor-ui/lib/index.css",
      "@univerjs-pro/slides-ui/lib/index.css",
      "@univerjs-pro/slides-chart-ui/lib/index.css",
      "@univerjs-pro/slides-print/lib/index.css",
      "@univerjs-pro/slides-table-ui/lib/index.css",
    ]);
    expectImportsInOrder(editorSources.board, [
      "@univerjs/design/lib/index.css",
      "@univerjs/ui/lib/index.css",
      "@univerjs/docs-ui/lib/index.css",
      "@univerjs/drawing-ui/lib/index.css",
      "@univerjs-pro/chart-ui/lib/index.css",
      "@univerjs-pro/shape-editor-ui/lib/index.css",
      "@univerjs-pro/ink-ui/lib/index.css",
      "@univerjs-pro/docs-latex-ui/lib/index.css",
      "@univerjs-pro/boards-ui/lib/index.css",
      "@univerjs-pro/boards-chart-ui/lib/index.css",
      "@univerjs-pro/boards-mind-ui/lib/index.css",
      "@univerjs-pro/boards-print/lib/index.css",
      "@univerjs-pro/boards-table-ui/lib/index.css",
    ]);
  });

  it("loads Sheet preset styles when comparison is the initial view", () => {
    expect(comparisonUniverSource).toContain('"./units/sheet/sheet-comparison-presets"');
    expectImportsInOrder(sheetComparisonPresetSource, [
      "@univerjs/preset-sheets-core/lib/index.css",
      "@univerjs/preset-sheets-drawing/lib/index.css",
      "@univerjs/preset-sheets-conditional-formatting/lib/index.css",
      "@univerjs/preset-sheets-filter/lib/index.css",
      "@univerjs/preset-sheets-hyper-link/lib/index.css",
      "@univerjs/preset-sheets-data-validation/lib/index.css",
      "@univerjs/preset-sheets-find-replace/lib/index.css",
      "@univerjs/preset-sheets-note/lib/index.css",
      "@univerjs/preset-sheets-sort/lib/index.css",
      "@univerjs/preset-sheets-table/lib/index.css",
      "@univerjs/preset-sheets-advanced/lib/index.css",
    ]);
    expect(sheetComparisonPresetSource).not.toContain("history-ui");
    expect(sheetComparisonPresetSource).not.toContain("thread-comment");
    expect(sheetComparisonPresetSource).not.toContain("collaboration");
  });

  it("loads Sheet preset styles for the host embed runtime", () => {
    // The shared runtime owns the presets but no styles. The Workspace host
    // loads the published Sheet styles next to the re-export so an embedded
    // Sheet renders styled without importing the whole comparison preset.
    expectImportsInOrder(embedProductRuntimeSource, [
      "@univerjs/preset-sheets-core/lib/index.css",
      "@univerjs/preset-sheets-drawing/lib/index.css",
      "@univerjs/preset-sheets-conditional-formatting/lib/index.css",
      "@univerjs/preset-sheets-filter/lib/index.css",
      "@univerjs/preset-sheets-hyper-link/lib/index.css",
      "@univerjs/preset-sheets-data-validation/lib/index.css",
      "@univerjs/preset-sheets-find-replace/lib/index.css",
      "@univerjs/preset-sheets-note/lib/index.css",
      "@univerjs/preset-sheets-sort/lib/index.css",
      "@univerjs/preset-sheets-table/lib/index.css",
      "@univerjs/preset-sheets-advanced/lib/index.css",
      "@univerjs-pro/bases-ui/lib/index.css",
      "@univerjs-pro/bases-dashboard-ui/lib/index.css",
    ]);
    expect(embedProductRuntimeSource).toContain(
      'export { createEmbedProductRuntime } from "@univerjs/univer-workspace-editor-presets/embed-product-runtime";'
    );
    // The host wrapper must not pull in the comparison preset module.
    expect(embedProductRuntimeSource).not.toContain("sheet-comparison-presets");
    // The shared package keeps owning no styles of its own.
    expect(readSharedPreset("sheets")).not.toContain(".css");
    expect(readSharedPreset("embed-product-runtime")).not.toContain(".css");
  });

  it("mirrors the desktop Sheet styles and output wiring in the mobile editor", () => {
    expectImportsInOrder(sheetMobileEditorSource, [
      "@univerjs-pro/sheets-history-ui/lib/index.css",
      "@univerjs/preset-sheets-core/lib/index.css",
      "@univerjs/preset-sheets-drawing/lib/index.css",
      "@univerjs/preset-sheets-conditional-formatting/lib/index.css",
      "@univerjs/preset-sheets-filter/lib/index.css",
      "@univerjs/preset-sheets-hyper-link/lib/index.css",
      "@univerjs/preset-sheets-data-validation/lib/index.css",
      "@univerjs/preset-sheets-find-replace/lib/index.css",
      "@univerjs/preset-sheets-note/lib/index.css",
      "@univerjs/preset-sheets-sort/lib/index.css",
      "@univerjs/preset-sheets-table/lib/index.css",
      "@univerjs/preset-sheets-thread-comment/lib/index.css",
      "@univerjs/preset-sheets-advanced/lib/index.css",
      "@univerjs/preset-sheets-collaboration/lib/index.css",
    ]);
    expect(sheetMobileEditorSource).toContain("exchangeProvidedByPreset: true");
    expect(sheetMobileEditorSource).toContain(
      "UniverSheetsHistoryMobileUIPlugin"
    );
  });

  it("marks every mobile editor so the factory skips desktop-only Embed UI", () => {
    for (const product of ["sheet", "doc", "slide", "board", "base", "pdf"]) {
      expect(readEditorSource(product, ".mobile")).toContain("mobile: true");
    }
    // Exchange-enabled mobile editors pair the shared exchange client and
    // the mobile Workspace import/export UI.
    for (const product of ["sheet", "doc", "slide", "base"]) {
      const source = readEditorSource(product, ".mobile");
      expect(source).toContain("exchangeProvidedByPreset: true");
      expect(source).toContain("createMobileExchangeFeaturePlugins");
      expect(source).toContain(
        `createWorkspaceImportExportFeature("${product}", { mobile: true })`
      );
    }
  });

  it("loads shared Pro styles before Doc feature styles", () => {
    expectImportsInOrder(editorSources.doc, [
      "@univerjs/preset-docs-core/lib/index.css",
      "@univerjs/preset-docs-drawing/lib/index.css",
      "@univerjs/preset-docs-hyper-link/lib/index.css",
      "@univerjs/preset-docs-thread-comment/lib/index.css",
      "@univerjs-pro/chart-ui/lib/index.css",
      "@univerjs-pro/shape-editor-ui/lib/index.css",
      "@univerjs-pro/docs-callout-ui/lib/index.css",
      "@univerjs-pro/docs-chart-ui/lib/index.css",
      "@univerjs-pro/docs-code-ui/lib/index.css",
      "@univerjs-pro/docs-latex-ui/lib/index.css",
      "@univerjs-pro/docs-print/lib/index.css",
      "@univerjs-pro/docs-shape-ui/lib/index.css",
      "@univerjs-pro/docs-table-ui/lib/index.css",
    ]);
  });

  it("loads the public Facade entries for every installed editor feature", () => {
    expectImports(editorSources.doc, [
      "@univerjs-pro/chart-ui/facade",
      "@univerjs-pro/docs-callout/facade",
      "@univerjs-pro/docs-chart/facade",
      "@univerjs-pro/docs-code/facade",
      "@univerjs-pro/docs-exchange-client/facade",
      "@univerjs-pro/docs-latex/facade",
      "@univerjs-pro/docs-shape/facade",
      "@univerjs-pro/docs-table/facade",
      "@univerjs-pro/engine-chart/facade",
    ]);
    expectImports(editorSources.slide, [
      "@univerjs-pro/chart-ui/facade",
      "@univerjs-pro/engine-chart/facade",
      "@univerjs-pro/slides/facade",
      "@univerjs-pro/slides-chart/facade",
      "@univerjs-pro/slides-exchange-client/facade",
      "@univerjs-pro/slides-print/facade",
      "@univerjs-pro/slides-table/facade",
    ]);
    expectImports(editorSources.base, [
      "@univerjs-pro/bases/facade",
      "@univerjs-pro/bases-dashboard/facade",
      "@univerjs-pro/bases-exchange-client/facade",
      "@univerjs-pro/bases-ui/facade",
    ]);
    expectImports(editorSources.board, [
      "@univerjs-pro/boards/facade",
      "@univerjs-pro/boards-chart/facade",
      "@univerjs-pro/boards-mind/facade",
      "@univerjs-pro/boards-table/facade",
      "@univerjs-pro/boards-ui/facade",
      "@univerjs-pro/chart-ui/facade",
      "@univerjs-pro/engine-chart/facade",
    ]);
  });

  it("keeps Base chrome out without clipping product content", () => {
    expect(editorSources.base).toContain("hideCollaborationStatus: true");
    const basesPreset = readSharedPreset("bases");
    expect(basesPreset).toContain("toolbar: false");
    expect(basesPreset).toContain("collaborationStatus: false");
    expect(basesPreset).toContain("footer: false");
    expect(basesPreset).toContain("UniverBaseDashboardPlugin");
    expect(basesPreset).toContain("UniverBaseDashboardUIPlugin");
    expect(readSharedPreset("base-worker-runtime")).toContain(
      "UniverRemoteBaseDashboardPlugin"
    );
    expect(globalStyles).not.toContain('[id^="univer-base-"]');
    expect(globalStyles).not.toContain("margin-bottom: -36px");
  });

  it("registers the supported output plugins for each editor", () => {
    expect(editorSources.sheet).toContain("exchangeProvidedByPreset: true");
    // SDK 1.3 exchange clients are headless; Workspace adds the import/export UI.
    expect(editorSources.sheet).toContain(
      'createWorkspaceImportExportFeature("sheet", { mobile: false })'
    );
    for (const [product, plugin] of [
      ["doc", "UniverDocsExchangeClientPlugin"],
      ["slide", "UniverSlidesExchangeClientPlugin"],
      ["base", "UniverBasesExchangeClientPlugin"],
    ] as const) {
      expect(editorSources[product]).toContain(
        `exchangeFeaturePlugins: () => [\n    ${plugin},\n    createWorkspaceImportExportFeature("${product}", { mobile: false }),\n  ]`
      );
    }
    expect(editorSources.doc).toContain(
      "printFeaturePlugins: () => [UniverDocsPrintPlugin]"
    );
    expect(editorSources.slide).toContain(
      "printFeaturePlugins: () => [UniverSlidesPrintPlugin]"
    );
    expect(editorSources.board).toContain("exchangeEnabled: false");
    expect(editorSources.board).toContain(
      "printFeaturePlugins: () => [UniverBoardsPrintPlugin]"
    );
  });

  it("keeps Board chrome out and contains viewport overscroll", () => {
    expect(editorSources.board).toContain("hideCollaborationStatus: true");
    expect(readSharedPreset("boards")).toContain("header: false");
    expect(readSharedPreset("boards")).toContain("toolbar: false");
    expect(readSharedPreset("boards")).toContain("footer: false");
    expect(globalStyles).toContain("overscroll-behavior: none");
    expect(globalStyles).toContain(".univer-editor-shell");
    expect(globalStyles).toContain("overflow: hidden");
  });
});

function readEditorSource(product: string, variant = ""): string {
  return readFileSync(
    new URL(`../../web/src/features/editor/units/${product}/${product}-editor${variant}.tsx`, import.meta.url),
    "utf8"
  );
}

function expectImports(source: string, specifiers: readonly string[]): void {
  for (const specifier of specifiers) {
    expect(source, `missing side-effect import: ${specifier}`).toContain(
      `import "${specifier}";`
    );
  }
}

function expectImportsInOrder(
  source: string,
  specifiers: readonly string[]
): void {
  expectImports(source, specifiers);
  const indexes = specifiers.map((specifier) =>
    source.indexOf(`import "${specifier}";`)
  );
  expect(indexes, `incorrect import order: ${specifiers.join(" -> ")}`).toEqual(
    [...indexes].sort((left, right) => left - right)
  );
}

function readSharedPreset(product: string): string {
  return readFileSync(new URL(import.meta.resolve(`@univerjs/univer-workspace-editor-presets/${product}`)), "utf8");
}
