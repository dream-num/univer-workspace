import { assertSpaceFilter } from "@univerjs/univer-workspace-client-core/product";
import { z } from "zod";
import { readOnlyAnnotations, type ToolDefinition } from "../definition.js";
import { nodeSchema } from "../schemas.js";
import { repoInput } from "./issue-support.js";
import { spaceFeature } from "./pr-support.js";
import { resolveListing, resourceKindInput, unitTypeInput, withListingUrl } from "./space-support.js";

const inputSchema = z.object({
  repo: repoInput.describe(
    `${repoInput.description ?? ""} Or a fork address <owner>/<name>, which searches its upstream with the fork's changes.`,
  ),
  query: z.string().describe("Part of the file name; case-insensitive."),
  resource_kind: resourceKindInput.optional(),
  unit_type: unitTypeInput.optional(),
});
export const spaceFindTool: ToolDefinition = {
  name: "space_find",
  toolset: "core",
  scope: "read",
  title: "Find files by name",
  description:
    "Find files and folders (Nodes) whose name contains the query anywhere in a repository. Look here first before creating a new file.",
  inputSchema,
  outputSchema: z.object({ nodes: z.array(nodeSchema) }),
  annotations: readOnlyAnnotations,
  async run(context, args) {
    const { repo, query, resource_kind, unit_type } = inputSchema.parse(args);
    assertSpaceFilter({
      ...(resource_kind === undefined ? {} : { resourceKind: resource_kind }),
      ...(unit_type === undefined ? {} : { unitType: unit_type }),
    });
    const listing = await resolveListing(context, repo);
    const nodes = await spaceFeature(context).find({
      query,
      ...listing,
      ...(resource_kind === undefined ? {} : { resourceKind: resource_kind }),
      ...(unit_type === undefined ? {} : { unitType: unit_type }),
    });
    return {
      output: { nodes: await Promise.all(nodes.map((node) => withListingUrl(context, listing, node))) },
      repo: listing.spaceId,
    };
  },
};
