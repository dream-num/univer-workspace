import { describe, expect, it } from "vitest";
import type { components } from "../../../generated/http/schema.js";
import type { MessageKey } from "../shared/i18n";
import { resolveWorkspaceShellProps } from "./-workspace-shell-props";

const t = (key: MessageKey) => key;

function makeNodeDetail(resource: components["schemas"]["NodeResponse"]["node"]["resource"]) {
  return {
    space: { id: "space-1", name: "Team", type: "team" },
    breadcrumbs: [{ id: "parent-1", name: "Docs" }],
    node: { id: "node-1", name: resource ? "Spec" : "Projects", resource },
  } as unknown as components["schemas"]["NodeResponse"];
}

describe("resolveWorkspaceShellProps", () => {
  it("derives editor chrome for document nodes and repository files chrome for folder nodes", () => {
    const doc = resolveWorkspaceShellProps({
      match: {
        routeId: "/_workspace/nodes/$nodeId",
        params: { nodeId: "node-1" },
        search: { view: "immersive" },
      },
      mode: "repository",
      authenticated: true,
      nodeDetail: makeNodeDetail({
        id: "res-1",
        kind: "univer",
        unitId: "unit-1",
        unitType: "doc",
        capabilities: { openContent: true, editContent: true, downloadContent: true },
      }),
      skillDraftTitle: "Skill draft",
      t,
    });
    expect(doc).toEqual({
      selectedSpaceId: "space-1",
      selectedNodeId: "node-1",
      selectedNodePath: ["parent-1", "node-1"],
      repositoryBreadcrumbs: [{ label: "Docs", nodeId: "parent-1" }],
      contentMode: "editor",
      immersive: true,
      headerTitle: "Spec",
    });

    const folder = resolveWorkspaceShellProps({
      match: {
        routeId: "/_workspace/nodes/$nodeId",
        params: { nodeId: "node-1" },
        search: { view: "immersive" },
      },
      mode: "repository",
      authenticated: true,
      nodeDetail: makeNodeDetail(null),
      skillDraftTitle: "Skill draft",
      t,
    });
    expect(folder).toEqual({
      selectedSpaceId: "space-1",
      selectedNodeId: "node-1",
      selectedNodePath: ["parent-1", "node-1"],
      repositoryBreadcrumbs: [{ label: "Docs", nodeId: "parent-1" }],
      contentMode: "default",
      immersive: false,
      repositoryTab: "files",
      headerTitle: "Projects",
    });
  });

  it("derives Space root and Space sub-route tabs and breadcrumbs", () => {
    expect(
      resolveWorkspaceShellProps({
        match: { routeId: "/_workspace/spaces/$spaceId", params: { spaceId: "space-1" }, search: { view: "prs" } },
        mode: "repository",
        authenticated: true,
        skillDraftTitle: "Skill draft",
        t,
      }),
    ).toEqual({ selectedSpaceId: "space-1", repositoryTab: "prs" });

    expect(
      resolveWorkspaceShellProps({
        match: {
          routeId: "/_workspace/spaces_/$spaceId/issues/$number",
          params: { spaceId: "space-1", number: "42" },
          search: {},
        },
        mode: "wiki",
        authenticated: true,
        skillDraftTitle: "Skill draft",
        t,
      }),
    ).toEqual({
      selectedSpaceId: "space-1",
      repositoryTab: "issues",
      repositoryBreadcrumbs: [{ label: "issues", issuesSpaceId: "space-1" }],
      headerTitle: "issues · #42",
    });

    expect(
      resolveWorkspaceShellProps({
        match: {
          routeId: "/_workspace/spaces_/$spaceId/pulls/$number",
          params: { spaceId: "space-1", number: "7" },
          search: { section: "files" },
        },
        mode: "repository",
        authenticated: true,
        skillDraftTitle: "Skill draft",
        t,
      }),
    ).toEqual({
      selectedSpaceId: "space-1",
      selectedView: "worktrees",
      repositoryTab: "prs",
      contentMode: "editor",
    });
  });

  it("derives global and space-scoped worktrees chrome", () => {
    expect(
      resolveWorkspaceShellProps({
        match: { routeId: "/_workspace/worktrees", params: {}, search: {} },
        mode: "wiki",
        authenticated: true,
        skillDraftTitle: "Skill draft",
        t,
      }),
    ).toEqual({ selectedView: "worktrees", repositoryView: "worktrees" });

    expect(
      resolveWorkspaceShellProps({
        match: {
          routeId: "/_workspace/worktrees",
          params: {},
          search: { spaceId: "space-1", worktree: "wt-1", unit: "unit-1" },
        },
        mode: "repository",
        authenticated: true,
        skillDraftTitle: "Skill draft",
        t,
      }),
    ).toEqual({
      selectedSpaceId: "space-1",
      selectedView: "worktrees",
      repositoryTab: "prs",
      contentMode: "editor",
    });
  });
});
