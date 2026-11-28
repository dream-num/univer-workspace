import { assertSpaceFilter } from "@univerjs/univer-workspace-client-core/product";
import { z } from "zod";
import { readOnlyAnnotations, type ToolDefinition } from "../definition.js";
import { nodeSchema } from "../schemas.js";
import { repoInput } from "./issue-support.js";
import { spaceFeature } from "./pr-support.js";
import { nodeIdInput, resolveListing, resourceKindInput, unitTypeInput, withListingUrl } from "./space-support.js";

const inputSchema = z.object({
  repo: repoInput.describe(
    `${repoInput.description ?? ""} Or a fork address <owner>/<name>, which lists its upstream with the fork's changes.`,
  ),
  parent: nodeIdInput("the folder to list; omit for the repository root").optional(),
  recursive: z.boolean().optional().describe("Include every descendant."),
  resource_kind: resourceKindInput.optional(),
  unit_type: unitTypeInput.optional(),
});
export const spaceBrowseTool: ToolDefinition = {
  name: "space_browse",
  toolset: "core",
  scope: "read",
  title: "Browse repository files",
  description:
    "List the files and folders (Nodes) of a repository, one directory or recursively, optionally only documents of one type. Each Node has a nodeId and a resource with the resourceId that unit_add, blob_get and issues take.",
  inputSchema,
  outputSchema: z.object({ nodes: z.array(nodeSchema) }),
  annotations: readOnlyAnnotations,
  async run(context, args) {
    const { repo, parent, recursive, resource_kind, unit_type } = inputSchema.parse(args);
    assertSpaceFilter({
      ...(resource_kind === undefined ? {} : { resourceKind: resource_kind }),
      ...(unit_type === undefined ? {} : { unitType: unit_type }),
    });
    const listing = await resolveListing(context, repo);
    const nodes = await spaceFeature(context).browse({
      ...listing,
      ...(resource_kind === undefined ? {} : { resourceKind: resource_kind }),
      ...(unit_type === undefined ? {} : { unitType: unit_type }),
      ...(parent === undefined ? {} : { parentNodeId: parent }),
      ...(recursive === true ? { recursive: true } : {}),
    });
    return {
      output: { nodes: await Promise.all(nodes.map((node) => withListingUrl(context, listing, node))) },
      repo: listing.spaceId,
    };
  },
};
