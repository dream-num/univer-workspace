import type { Context } from "@deepseek-ai/cordis";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { PULL_REQUEST_STATES } from "@univerjs/univer-workspace-client-core/product";
import type { JsonValue } from "../json-value.ts";
import { UniverError } from "./errors.ts";
import { registerUniverTool, renderJson } from "./presentation.ts";
import { resolveTargetSpace, resolveToolScope } from "./tool-scope.ts";

export function registerPrListTool(ctx: Context): () => void {
  return registerUniverTool(
    ctx,
    defineTool({
      name: "univer_pr_list",
      description:
        "List pull requests across one repository, including changes that only add or delete documents. Resolve repository names with univer_spaces first. Inspect a result with univer_status(worktreeId=...).",
      parameters: {
        spaceId: { type: "string", description: "Repository Space ID. Defaults to the session Space." },
        state: {
          type: "string",
          enum: PULL_REQUEST_STATES,
          description: "Defaults to open (draft, ready and merging).",
        },
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            spaceId: { type: "string", required: true },
            prs: { type: "array", required: true, items: { type: "json" } },
          },
        },
        render: renderJson,
      },
      async execute(args, exec) {
        const scope = await resolveToolScope(ctx, exec);
        const spaceId = resolveTargetSpace(scope, args.spaceId);
        const state = PULL_REQUEST_STATES.find((value) => value === (args.state ?? "open"));
        if (!state) throw new UniverError("Invalid pull request state.", "INVALID_REQUEST");
        const service = ctx.get("univerWorkspace")!;
        const prs = await service.listPullRequests(scope.userId, spaceId, state);
        return { spaceId, prs: prs as unknown as JsonValue[] };
      },
    }),
  );
}
