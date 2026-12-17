/**
 * The capability plugin's tools sub-plugin: registers every univer_ tool on
 * the tools registry, scoped to the plugin fiber so they disappear on stop.
 * @module dsh-univer-workspace-plugin/tools
 */

import type { Context } from "@deepseek-ai/cordis";
import { registerBlobTool } from "./blob.ts";
import { registerDiscoveryTools } from "./discovery.ts";
import { registerDocumentTools } from "./documents.ts";
import { registerIssueTool } from "./issue.ts";
import { registerPrListTool } from "./pr-list.ts";
import { registerWorktreeTools } from "./worktree.ts";
import { registerEditTool } from "./edit.ts";
import { registerExchangeTools } from "./exchange.ts";
import { registerMarkdownTool } from "./markdown.ts";
import { registerMarkdownExportTool } from "./markdown-export.ts";
import { registerUnitTool } from "./unit.ts";
import { registerApiTool } from "./api.ts";
import { registerResourcesTool } from "./resources.ts";
import { registerHtmlViewTool } from "./html-view.ts";
import { registerRenderTools, registerScreenshotTool } from "./render.ts";

export const name = "univer-workspace-tools";

export const inject = ["tools", "univerWorkspace"];

export interface Config {
  readonly license: string;
  readonly licenseKey: string;
}

/** Register every univer_ tool. */
export function apply(ctx: Context, config: Config): void {
  ctx.effect(() => {
    const disposeBlob = registerBlobTool(ctx);
    const disposeDiscovery = registerDiscoveryTools(ctx);
    const disposeDocuments = registerDocumentTools(ctx);
    const disposeIssue = registerIssueTool(ctx);
    const disposePrList = registerPrListTool(ctx);
    const disposeWorktree = registerWorktreeTools(ctx);
    const disposeEdit = registerEditTool(ctx);
    const disposeExchange = registerExchangeTools(ctx);
    const disposeMarkdown = registerMarkdownTool(ctx, config);
    const disposeMarkdownExport = registerMarkdownExportTool(ctx);
    const disposeUnit = registerUnitTool(ctx);
    const disposeApi = registerApiTool(ctx);
    const disposeResources = registerResourcesTool(ctx);
    const disposeHtmlView = registerHtmlViewTool(ctx);
    // Image results must be durably stored by DSH's attachment service.  Keep
    // the screenshot definition out of the base catalog and let Cordis load
    // it only while `attachments` is provided (the same gate as office).
    const disposeRender = registerRenderTools(ctx, {
      license: config.license,
      includeScreenshot: false,
    });
    const inject = (
      ctx as unknown as {
        inject(deps: readonly string[], callback: (ctx: Context) => void): unknown;
      }
    ).inject.bind(ctx);
    inject(["attachments"], (imageCtx) => {
      registerScreenshotTool(imageCtx, config);
    });
    return () => {
      disposeBlob();
      disposeRender();
      disposeHtmlView();
      disposeResources();
      disposeApi();
      disposeMarkdown();
      disposeMarkdownExport();
      disposeUnit();
      disposeExchange();
      disposeEdit();
      disposeWorktree();
      disposePrList();
      disposeIssue();
      disposeDocuments();
      disposeDiscovery();
    };
  }, "univer-workspace: tools");
}
