import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));

test("keeps SDK service identifiers and Markdown contracts isolated by application host", () => {
  const checks = [
    {
      configPath: resolve(root, "apps/workspace/tsconfig.web.json"),
      fileName: resolve(root, "apps/workspace/web/sdk-type-identity.fixture.ts").replaceAll("\\", "/"),
      source: `import type { Univer } from "@univerjs/core";
import { IRenderManagerService, UniverRenderEnginePlugin } from "@univerjs/engine-render";
import type { UnitComparisonUniverFactory } from "@univerkit/unit-comparison-viewer";
export const factory: UnitComparisonUniverFactory = async () => {
  throw new Error("type-only");
};
export function read(univer: Univer) {
  univer.registerPlugin(UniverRenderEnginePlugin);
  return univer.__getInjector().get(IRenderManagerService);
}`,
    },
    {
      configPath: resolve(root, "packages/dsh-univer-workspace-plugin/tsconfig.json"),
      fileName: resolve(root, "packages/dsh-univer-workspace-plugin/sdk-type-identity.fixture.ts").replaceAll(
        "\\",
        "/",
      ),
      source: `export {
  compileWorkspaceMarkdownFile,
  readWorkspaceMarkdownImage,
  writeWorkspaceMarkdownExport,
} from "@univerjs/univer-workspace-client-core/markdown";
export { materializeWorkspaceDocument } from "@univerjs/univer-workspace-client-core/document-materialize";
import type { Univer } from "@univerjs/core";
import { setDependencies } from "@univerjs/core";
import { IReferencedUnitManagerService, UniverEmbedPlugin } from "@univerjs-pro/embed";
import { IRenderManagerService, UniverRenderEnginePlugin } from "@univerjs/engine-render";
import { ISocketService } from "@univerjs/network";
import type { UnitComparisonUniverFactory } from "@univerkit/unit-comparison-viewer";
class ReferenceConsumer {}
setDependencies(ReferenceConsumer, [IReferencedUnitManagerService]);
export const factory: UnitComparisonUniverFactory = async () => {
  throw new Error("type-only");
};
export function read(univer: Univer) {
  univer.registerPlugin(UniverRenderEnginePlugin);
  univer.registerPlugin(UniverEmbedPlugin);
  return [
    univer.__getInjector().get(IRenderManagerService),
    univer.__getInjector().get(IReferencedUnitManagerService),
    univer.__getInjector().get(ISocketService),
  ];
}`,
    },
  ];
  // Browser and Agent are separate applications with distinct React peer graphs.
  for (const { configPath, fileName, source } of checks) {
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, resolve(configPath, ".."));
    assert.deepEqual(parsed.errors, []);
    const host = ts.createCompilerHost(parsed.options);
    const getSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (file, languageVersion, ...args) =>
      file === fileName
        ? ts.createSourceFile(file, source, languageVersion, true)
        : getSourceFile(file, languageVersion, ...args);
    const program = ts.createProgram({ rootNames: [fileName], options: parsed.options, host });
    const diagnostics = ts.getPreEmitDiagnostics(program);
    assert.equal(
      diagnostics.length,
      0,
      ts.formatDiagnosticsWithColorAndContext(diagnostics, {
        getCurrentDirectory: () => root,
        getCanonicalFileName: (file) => file,
        getNewLine: () => "\n",
      }),
    );
    assert.equal(
      program.getSourceFiles().some((file) => file.fileName.includes("/headless-univer/")),
      false,
      "The public Markdown data contract must not load headless runtime declarations.",
    );
  }
});
