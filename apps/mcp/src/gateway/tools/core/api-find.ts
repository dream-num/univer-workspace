import {
  API_REFERENCE_FIND_MATCH_KINDS,
  API_REFERENCE_UNITS,
  renderFindResults,
} from "@univer-cli/api-reference";
import { z } from "zod";
import { readOnlyAnnotations, type ToolDefinition } from "../definition.js";
import { apiReference, formatMcpApiHint } from "./api-reference.js";

const inputSchema = z.object({
  terms: z
    .array(z.string().min(1))
    .min(1)
    .describe("One or more API-name keywords or identifier fragments, searched independently."),
  unit: z
    .enum(API_REFERENCE_UNITS)
    .optional()
    .describe("Limit results to one unit type while keeping the shared APIs."),
  kinds: z
    .array(z.enum(API_REFERENCE_FIND_MATCH_KINDS))
    .min(1)
    .optional()
    .describe(
      "Limit results to one or more symbol kinds (for example class, interface, method, property, enum).",
    ),
});

export const apiFindTool: ToolDefinition = {
  name: "api_find",
  toolset: "core",
  scope: "read",
  title: "Find Facade API symbols",
  description:
    "Search the offline Univer Facade API reference for methods, types, fields and enums by API-name keyword or identifier fragment. Each term is searched on its own. Pass a symbol from the result to api_show for its declaration and documentation.",
  inputSchema,
  outputSchema: z.object({
    text: z.string(),
  }),
  annotations: readOnlyAnnotations,
  async run(_context, args) {
    const { terms, unit, kinds } = inputSchema.parse(args);
    const results = apiReference().find({
      terms,
      ...(unit === undefined ? {} : { unit }),
      ...(kinds === undefined ? {} : { kinds }),
    });
    const text = renderFindResults(results, {
      ...(unit === undefined ? {} : { unit }),
      ...(kinds === undefined ? {} : { kinds }),
      hints: formatMcpApiHint,
    });
    return { output: { text }, text, repo: null };
  },
};
