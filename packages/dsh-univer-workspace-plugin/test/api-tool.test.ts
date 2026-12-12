import { Context } from "@deepseek-ai/cordis";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import ToolRuntime from "@deepseek-ai/dsh-tools";
import { describe, expect, it } from "vitest";
import { registerApiTool } from "../src/tools/api.ts";

function renderText(
  render: (args: Record<string, unknown>, value: never) => Array<{ type: string; text?: string }>,
  args: Record<string, unknown>,
  value: unknown,
): string {
  const [block] = render(args, value as never);
  return block?.type === "text" && typeof block.text === "string" ? block.text : "";
}

describe("univer_api tool", () => {
  it("supports kinds filtering and renders compact text with univer_api hints", async () => {
    const ctx = new Context();
    new SystemPrompt(ctx, {});
    new ToolRuntime(ctx);
    const dispose = registerApiTool(ctx);
    try {
      const tool = ctx.tools.get("univer_api");
      expect(tool).toBeDefined();

      const findArgs = { action: "find", queries: ["FRange"], unit: "sheet", kinds: ["class"] };
      const findValue = await tool!.execute(findArgs, {} as any);
      expect(findValue).toMatchObject({ ok: true, operation: "api" });
      const findText = renderText(tool!.output.render, findArgs, findValue);
      expect(findText).toContain("[class] class FRange");
      expect(findText.trimStart().startsWith("{")).toBe(false);

      const showArgs = { action: "show", queries: ["FRange"] };
      const showValue = await tool!.execute(showArgs, {} as any);
      const showText = renderText(tool!.output.render, showArgs, showValue);
      expect(showText).toContain("declare class FRange");
      expect(showText).toContain('univer_api(action: "show", queries: ["FRange.<member>"])');
      expect(showText.length).toBeLessThan(15_000);

      const missingArgs = { action: "show", queries: ["NoSuchSymbolAnywhere"] };
      const missingValue = await tool!.execute(missingArgs, {} as any);
      const missingText = renderText(tool!.output.render, missingArgs, missingValue);
      expect(missingText).toContain("Not found: NoSuchSymbolAnywhere");
      expect(missingText).toContain('univer_api(action: "find"');

      // Type-alias member lookups should point to full docs only when the alias has docs/references.
      const typeMemberWithDocs = {
        ok: true,
        operation: "api",
        result: [
          {
            status: "not-found",
            symbol: "ICellData.v",
            owner: "ICellData",
            reason: "type-member-unsupported",
            ownerTypeAlias: {
              kind: "type",
              name: "ICellData",
              definition: "{ v?: string | number }",
              doc: { summary: "Cell value payload." },
            },
          },
        ],
      };
      const withDocsText = renderText(
        tool!.output.render,
        { action: "show", queries: ["ICellData.v"] },
        typeMemberWithDocs,
      );
      expect(withDocsText).toContain("Not found: ICellData.v");
      expect(withDocsText).toContain('Full docs: call univer_api(action: "show", queries: ["ICellData"])');
      expect(withDocsText).not.toContain("List all:");

      const typeMemberWithoutDocs = {
        ok: true,
        operation: "api",
        result: [
          {
            status: "not-found",
            symbol: "PlainAlias.foo",
            owner: "PlainAlias",
            reason: "type-member-unsupported",
            ownerTypeAlias: {
              kind: "type",
              name: "PlainAlias",
              definition: "string | number",
            },
          },
        ],
      };
      const withoutDocsText = renderText(
        tool!.output.render,
        { action: "show", queries: ["PlainAlias.foo"] },
        typeMemberWithoutDocs,
      );
      expect(withoutDocsText).toContain("Not found: PlainAlias.foo");
      expect(withoutDocsText).not.toContain("Full docs:");
      expect(withoutDocsText).not.toContain("List all:");

      // Legacy replayed envelopes without v2 fields fall back cleanly to JSON.
      const legacy = {
        ok: true,
        operation: "api",
        result: [{ status: "found", kind: "class", query: "FRange" }],
      };
      expect(tool!.output.render({ action: "show", queries: ["FRange"] }, legacy)).toEqual([
        { type: "text", text: JSON.stringify(legacy) },
      ]);

      await expect(
        tool!.execute({ action: "find", queries: ["FRange"], kinds: ["not-a-kind"] }, {} as any),
      ).rejects.toThrow(/must be one of.*"class"/i);
    } finally {
      dispose();
    }
  });
});
