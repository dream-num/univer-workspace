#!/usr/bin/env node
import { createStandardApiReference } from "@univer-cli/api-reference";
import { createApiCommand } from "@univer-cli/api-reference-command";
import type { Config } from "@univer-cli/config";
import { createWorktreeContentInspectionCommand } from "@univer-cli/content-inspection-command";
import { createDaemonClient, createDaemonControl, type JsonValue } from "@univer-cli/daemon";
import { createNodeResourceLibraryFactory } from "@univer-cli/resource-library";
import { createResourcesCommand } from "@univer-cli/resource-library-command";
import type {
  UniverPrintPdfRuntime,
  UniverRenderRuntime,
  UniverRenderRuntimeOptions,
  UniverTextMeasureRuntime,
} from "@univer-cli/univer-render-runtime";
import {
  HeadlessWorkspaceDocumentMaterializer,
  HeadlessWorkspaceTypstMaterializer,
  WorkspaceAssetFeature,
  WorkspaceBlobFeature,
  WorkspaceCompileTypstFeature,
  WorkspaceCompileMarkdownFeature,
  WorkspaceExportMarkdownFeature,
  WorkspaceCompileSvgFeature,
  WorkspaceContentExecutionFeature,
  WorkspaceContentSource,
  WorkspacePrintPdfFeature,
  WorkspaceRenderUnitLoader,
  WorkspaceScreenshotFeature,
  WorkspaceUnitExchangeFeature,
  WorkspaceUnitFeature,
  WorkspaceUnitLayoutLintFeature,
  serializeWorkspaceRuntimeTarget,
  type SheetLensResult,
  type WorkspacePrintPdfApplication,
  type WorkspaceRenderUnitLoadInput,
  type WorkspaceRuntimeScope,
  type WorkspaceScreenshotApplication,
} from "@univerjs/univer-workspace-client-core";
import { isForkAddress, resolveUnitReference } from "@univerjs/univer-workspace-client-core/product";
import type { Command } from "commander";
import { resolveUniverLicense } from "./config.js";
import { createAssetCommand } from "./features/asset/command.js";
import { createBlobCommand } from "./features/blob/command.js";
import { createContentExecuteCommand } from "./features/content/command.js";
import { createWorkspaceDaemonRuntimeOperations } from "./features/content/execution.js";
import { createWorkspaceUnitExchangeCommands } from "./features/exchange/command.js";
import { createHtmlViewCommand } from "./features/html-view/command.js";
import { WorkspaceHtmlViewFeature } from "./features/html-view/html-view.js";
import { createWorkspaceUnitLayoutLintCommand } from "./features/lint/command.js";
import { createWorkspacePrintPdfCommand } from "./features/print-pdf/command.js";
import { createWorkspaceScreenshotCommand } from "./features/screenshot/command.js";
import { createSheetLensCommands } from "./features/sheet-lens/command.js";
import { createSkillsCommand } from "./features/skills/command.js";
import { createSpaceCommand } from "./features/space/command.js";
import { createWorkspaceCompileSvgCommand } from "./features/svg/command.js";
import { createWorkspaceCompileMarkdownCommand } from "./features/markdown/command.js";
import { createWorkspaceExportMarkdownCommand } from "./features/markdown/export-command.js";
import { createWorkspaceCompileTypstCommand } from "./features/typst/command.js";
import { createUnitCommand } from "./features/unit/command.js";
import {
  configureOutput,
  createProductCommands,
  createProductServices,
  createRootCommand,
} from "./product-commands.js";
import { createLifecycleCommands } from "./lifecycle-commands.js";
import { workspaceDaemonIdentity } from "./runtime/daemon-identity.js";
import { createWorkspaceUniverLicenseSource } from "./univer-license.js";
import { WORKSPACE_CLI_VERSION } from "./version.js";

export { DEFAULT_ORIGIN } from "./config.js";

export interface WorkspaceCliProgramOptions {
  readonly renderPageRoot: string;
  readonly config: Config;
  readonly createRenderRuntime?: (
    options: UniverRenderRuntimeOptions,
  ) => Promise<UniverRenderRuntime>;
  readonly createPrintPdfRuntime?: (
    options: UniverRenderRuntimeOptions,
  ) => Promise<UniverPrintPdfRuntime>;
  readonly createLayoutRuntime?: ConstructorParameters<
    typeof WorkspaceUnitLayoutLintFeature
  >[0]["createRuntime"];
  readonly createTextMeasureRuntime?: (
    options: UniverRenderRuntimeOptions,
  ) => Promise<UniverTextMeasureRuntime>;
  readonly daemonEntry: URL;
  readonly env: NodeJS.ProcessEnv;
  readonly fetcher?: typeof fetch;
  readonly resourceCacheRoot: string;
  readonly resourceManifestPath: string;
  readonly socketPath: string;
  readonly skillDataRoot: string;
  readonly write: (text: string) => void;
  readonly writeError?: (text: string) => void;
}

export function createProgram(options: WorkspaceCliProgramOptions): Command {
  const output = {
    writeErr: options.writeError ?? ((text: string) => process.stderr.write(text)),
    writeOut: options.write,
  };
  const program = createRootCommand(output);

  const daemonOptions = {
    entry: options.daemonEntry,
    env: options.env,
    identity: workspaceDaemonIdentity(options.env),
    socketPath: options.socketPath,
  };
  const daemon = createDaemonClient(daemonOptions);
  const runtimeOperations = createWorkspaceDaemonRuntimeOperations(daemon);
  const daemonControl = createDaemonControl(daemonOptions);
  const product = createProductServices(options);
  const { auth, authenticatedHttp, forks, spaces } = product;
  const resolveUnit = async (unit: string) =>
    await resolveUnitReference(spaces, unit, await product.origin());
  const readScope = async (unitId: string, scope: WorkspaceRuntimeScope): Promise<WorkspaceRuntimeScope> =>
    scope.kind === "worktree" && isForkAddress(scope.worktreeId)
      ? await forks.readScope(scope.worktreeId, unitId)
      : scope;
  const resolveReadTarget = async (unitId: string, requested: WorkspaceRuntimeScope) => {
    const source = new WorkspaceContentSource(await auth.authenticatedHttp("client"));
    const scope = await readScope(unitId, requested);
    return scope.kind === "trunk"
      ? await source.resolveTrunkRuntimeTarget({ unitId })
      : await source.resolveRuntimeTarget({ unitId, worktreeId: scope.worktreeId });
  };
  const openResourceLibrary = createNodeResourceLibraryFactory({
    cacheRoot: options.resourceCacheRoot,
    manifestPath: options.resourceManifestPath,
    ...(options.fetcher === undefined ? {} : { downloader: { fetch: options.fetcher } }),
  });
  const contentExecution = new WorkspaceContentExecutionFeature(
    {
      resolveEditableRuntimeTarget: async (input) =>
        await new WorkspaceContentSource(
          await auth.authenticatedHttp("client"),
        ).resolveEditableRuntimeTarget(
          isForkAddress(input.worktreeId)
            ? { unitId: input.unitId, worktreeId: (await forks.writeScope(input.worktreeId, input.unitId)).worktreeId }
            : input,
        ),
    },
    runtimeOperations,
  );
  const units = new WorkspaceUnitFeature(authenticatedHttp);
  const blobs = new WorkspaceBlobFeature(authenticatedHttp);
  const fallbackLicense = resolveUniverLicense(options.env);
  const licenseSource = createWorkspaceUniverLicenseSource({
    env: options.env,
    ...(options.fetcher === undefined ? {} : { fetcher: options.fetcher }),
  });
  const loadLicense = async () =>
    await licenseSource.load(await auth.configuredOrigin());
  const compileMarkdown = new WorkspaceCompileMarkdownFeature({
    materializer: {
      materialize: async (input) =>
        await new HeadlessWorkspaceDocumentMaterializer(
          "Markdown",
          await loadLicense(),
        ).materialize(input),
    },
    units,
    contentExecution,
  });
  const compileTypst = new WorkspaceCompileTypstFeature({
    materializer: new HeadlessWorkspaceTypstMaterializer(),
    units,
  });
  const exportMarkdown = new WorkspaceExportMarkdownFeature({
    assetRequest: async (path) =>
      await (await auth.authenticatedHttp("client")).request(path, { acceptEncoding: "identity" }),
    resolveRuntimeTarget: async (input) =>
      await new WorkspaceContentSource(await auth.authenticatedHttp("client")).resolveRuntimeTarget(
        input,
      ),
    runtime: runtimeOperations,
  });
  const exchange = new WorkspaceUnitExchangeFeature(
    async () => await auth.authenticatedHttp("client"),
  );
  const renderUnitLoader = new WorkspaceRenderUnitLoader({
    runtime: runtimeOperations,
    openSource: async () => new WorkspaceContentSource(await auth.authenticatedHttp("client")),
  });
  const renderUnits = {
    loadUnit: async (input: WorkspaceRenderUnitLoadInput) =>
      await renderUnitLoader.loadUnit(
        input.unitId === undefined ? input : { ...input, scope: await readScope(input.unitId, input.scope) },
      ),
  };
  const screenshotOptions = {
    renderPageRoot: options.renderPageRoot,
    env: options.env,
    loader: renderUnits,
    ...(options.createRenderRuntime === undefined
      ? {}
      : { createRuntime: options.createRenderRuntime }),
  };
  const screenshotBase = new WorkspaceScreenshotFeature({
    ...screenshotOptions,
    license: fallbackLicense,
  });
  const screenshot: WorkspaceScreenshotApplication = {
    loadUnit: async (input) => await screenshotBase.loadUnit(input),
    writeImages: async (input) => await screenshotBase.writeImages(input),
    capture: async (input) =>
      await new WorkspaceScreenshotFeature({
        ...screenshotOptions,
        license: await loadLicense(),
      }).capture(input),
  };
  const printPdf: WorkspacePrintPdfApplication = {
    print: async (input) =>
      await new WorkspacePrintPdfFeature({
        renderPageRoot: options.renderPageRoot,
        license: await loadLicense(),
        env: options.env,
        loader: renderUnits,
        ...(options.createPrintPdfRuntime === undefined
          ? {}
          : { createRuntime: options.createPrintPdfRuntime }),
      }).print(input),
  };
  const layoutLintOptions = {
    renderPageRoot: options.renderPageRoot,
    env: options.env,
    loader: renderUnits,
    ...(options.createLayoutRuntime === undefined
      ? {}
      : { createRuntime: options.createLayoutRuntime }),
  };
  const layoutLintBase = new WorkspaceUnitLayoutLintFeature({
    ...layoutLintOptions,
    license: fallbackLicense,
  });
  const unitLayoutLint: Pick<WorkspaceUnitLayoutLintFeature, "lint" | "loadUnit"> = {
    loadUnit: async (input) => await layoutLintBase.loadUnit(input),
    lint: () => ({
      lint: async (input) => {
        const feature = new WorkspaceUnitLayoutLintFeature({
          ...layoutLintOptions,
          license: await loadLicense(),
        });
        return await feature.lint().lint(input);
      },
    }),
  };
  const compileSvgOptions = {
    contentExecution,
    renderPageRoot: options.renderPageRoot,
    env: options.env,
    ...(options.createTextMeasureRuntime === undefined
      ? {}
      : { createRuntime: options.createTextMeasureRuntime }),
  };
  const compileSvgBase = new WorkspaceCompileSvgFeature({
    ...compileSvgOptions,
    license: fallbackLicense,
  });
  const compileSvg: Pick<WorkspaceCompileSvgFeature, "compile" | "apply"> = {
    apply: async (input) => await compileSvgBase.apply(input),
    compile: async (input) =>
      input.estimateTextSize === true
        ? await compileSvgBase.compile(input)
        : await new WorkspaceCompileSvgFeature({
            ...compileSvgOptions,
            license: await loadLicense(),
          }).compile(input),
  };
  const commands = [
    ...createLifecycleCommands({ config: options.config, control: daemonControl }),
    createApiCommand({ reference: createStandardApiReference() }),
    createResourcesCommand({ openLibrary: openResourceLibrary }),
    createSkillsCommand(options.skillDataRoot),
    ...createProductCommands(product),
    createSpaceCommand(spaces, product.repoContext, forks),
    createUnitCommand(units, forks, product.repoContext, product.origin),
    ...createWorkspaceUnitExchangeCommands(exchange),
    createBlobCommand(blobs, forks),
    createHtmlViewCommand(
      new WorkspaceHtmlViewFeature({
        authenticatedHttp,
        blobs,
        runtime: runtimeOperations,
        configuredOrigin: async () => await auth.configuredOrigin(),
        caller: async () => (await auth.whoami()).subject,
        handoffClaim: async () => await auth.handoffClaim(spaces),
        resolveTrunkRuntimeTarget: async (input) =>
          await new WorkspaceContentSource(await authenticatedHttp()).resolveTrunkRuntimeTarget(
            input,
          ),
      }),
      forks,
      product.repoContext,
    ),
    createAssetCommand(
      new WorkspaceAssetFeature(async () => await auth.authenticatedHttp("client")),
    ),
    createWorkspaceScreenshotCommand({
      env: options.env,
      resolveUnit,
      screenshot,
    }),
    createWorkspacePrintPdfCommand(printPdf),
    createWorkspaceUnitLayoutLintCommand(unitLayoutLint),
    createContentExecuteCommand(contentExecution),
    ...createSheetLensCommands({
      resolveUnit,
      run: async ({ unitId, scope, request }) => {
        const target = await resolveReadTarget(unitId, scope);
        return (await daemon.request("sheet-lens.run", {
          target: serializeWorkspaceRuntimeTarget(target),
          request,
        })) as unknown as SheetLensResult;
      },
    }),
    createWorkspaceCompileTypstCommand(compileTypst),
    createWorkspaceCompileMarkdownCommand(compileMarkdown),
    createWorkspaceExportMarkdownCommand(exportMarkdown),
    createWorkspaceCompileSvgCommand(compileSvg),
    createWorktreeContentInspectionCommand({
      acquireRuntime: async ({ unitId, worktreeID }) => {
        const target = await resolveReadTarget(
          await resolveUnit(unitId),
          worktreeID === undefined ? { kind: "trunk" } : { kind: "worktree", worktreeId: worktreeID },
        );
        return {
          unitId: target.unitId,
          unitType: target.unitType,
          execute: async ({ code }) => {
            const result = await runtimeOperations.executeRead({ code, target });
            if (!isRecord(result) || !("value" in result)) {
              throw codedError("WORKSPACE_RUNTIME_RESULT_INVALID", "Runtime result is invalid");
            }
            return { value: result["value"] as JsonValue };
          },
          // Each daemon RPC owns and closes the underlying pool lease.
          invalidate: async () => undefined,
          release: async () => undefined,
        };
      },
    }),
  ];
  const rank = (command: Command) => HELP_GROUPS.indexOf(helpGroupOf(command.name()));
  for (const command of [...commands].sort((left, right) => rank(left) - rank(right))) {
    configureOutput(command, output);
    command.helpGroup(helpGroupOf(command.name()));
    program.addCommand(command);
  }
  return program;
}

const HELP_GROUPS = ["Core commands:", "Content commands:", "Setup commands:"];
const CORE_COMMANDS = new Set([
  "auth",
  "repo",
  "fork",
  "issue",
  "label",
  "pr",
  "worktree",
  "search",
  "browse",
  "share",
]);
const SETUP_COMMANDS = new Set(["config", "daemon", "skills", "resources", "api"]);

function helpGroupOf(name: string): string {
  if (CORE_COMMANDS.has(name)) return "Core commands:";
  return SETUP_COMMANDS.has(name) ? "Setup commands:" : "Content commands:";
}

function isRecord(value: unknown): value is { readonly [key: string]: JsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}
