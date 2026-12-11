import { renderShowResults } from "@univer-cli/api-reference";
import { z } from "zod";
import { pageText } from "../../paging.js";
import { readOnlyAnnotations, type ToolDefinition } from "../definition.js";
import { apiReference, formatMcpApiHint } from "./api-reference.js";

const inputSchema = z.object({
  symbols: z
    .array(z.string().min(1))
    .min(1)
    .describe(
      "Exact API symbols: a class (FRange), a member (FRange.setValues), a type, or a type member (ICellData.v).",
    ),
  cursor: z
    .string()
    .optional()
    .describe(
      "The cursor of a truncated result. Repeat the call with the same symbols to continue.",
    ),
});

interface ApiShowPage {
  readonly text: string;
  readonly truncated?: boolean;
  readonly cursor?: string;
}

export const apiShowTool: ToolDefinition = {
  name: "api_show",
  toolset: "core",
  scope: "read",
  title: "Show Facade API details",
  description:
    "Show exact declarations, JSDoc, overloads and related types for Univer Facade API symbols from the offline reference. A class result shows a compact member outline; pass Class.member for full member documentation. If a large batch exceeds one page, the result has truncated: true and a cursor: call api_show again with the same symbols and that cursor to continue. An unknown symbol is reported inline with suggestions.",
  inputSchema,
  outputSchema: z.object({
    text: z.string(),
    truncated: z.boolean().optional(),
    cursor: z.string().optional(),
  }),
  annotations: readOnlyAnnotations,
  async run(_context, args) {
    const { symbols, cursor } = inputSchema.parse(args);
    const rendered = renderShowResults(apiReference().show(symbols), {
      hints: formatMcpApiHint,
    });
    const output = pageText("api_show", { symbols }, cursor, rendered, (text) => ({
      text,
    })) as ApiShowPage;
    const text =
      output.truncated && output.cursor !== undefined
        ? `${output.text}\n\n[truncated; call api_show with ${JSON.stringify({ symbols, cursor: output.cursor })} to continue]`
        : output.text;
    return { output, text, repo: null };
  },
};
