import { beforeEach, describe, expect, it } from "vitest";
import {
  clearScopedTreeCache,
  getScopedTreeCache,
  optimisticMoveInCache,
  optimisticRenameInCache,
  readCachedBranch,
  removeNodeFromCache,
  writeCachedBranch,
} from "../src/branch-cache.js";
import type { WorkspaceFileNode } from "../src/types.js";

const capabilities = {
  browseChildren: true,
  createChildren: true,
  rename: true,
  move: true,
  trash: true,
  share: true,
} as const;

function makeNode(
  id: string,
  overrides: Partial<WorkspaceFileNode> = {},
): WorkspaceFileNode {
  return {
    id,
    spaceId: "space-1",
    parentNodeId: null,
    name: id,
    resource: null,
    hasChildren: false,
    accessRole: "owner",
    capabilities,
    ...overrides,
  };
}

describe("Workspace file tree branch cache", () => {
  beforeEach(() => {
    clearScopedTreeCache();
  });

  it("isolates cached branches per storageScope", () => {
    const scopeA = getScopedTreeCache("user-a");
    const scopeB = getScopedTreeCache("user-b");
    const nodeA = makeNode("node-a");

    writeCachedBranch(scopeA, "space-1", null, [nodeA]);

    expect(readCachedBranch(scopeA, "space-1", null)).toEqual([nodeA]);
    expect(readCachedBranch(scopeB, "space-1", null)).toBeUndefined();
  });

  it("applies optimistic rename and rolls back cleanly", () => {
    const cache = getScopedTreeCache("user-a");
    const doc = makeNode("doc-1", {
      name: "Original",
      resource: { id: "res-1", kind: "univer", unitType: "doc" },
    });
    writeCachedBranch(cache, "space-1", null, [doc]);

    const rollback = optimisticRenameInCache(cache, "doc-1", "Renamed");
    expect(rollback).not.toBeNull();
    expect(readCachedBranch(cache, "space-1", null)?.[0]?.name).toBe("Renamed");
    expect(cache.nodes.get("doc-1")?.name).toBe("Renamed");

    rollback?.restore();
    expect(readCachedBranch(cache, "space-1", null)?.[0]?.name).toBe("Original");
    expect(cache.nodes.get("doc-1")?.name).toBe("Original");
  });

  it("applies optimistic move across folders and rolls back cleanly", () => {
    const cache = getScopedTreeCache("user-a");
    const folderA = makeNode("folder-a", { hasChildren: true });
    const folderB = makeNode("folder-b", { hasChildren: false });
    const doc = makeNode("doc-1", {
      parentNodeId: "folder-a",
      resource: { id: "res-1", kind: "univer", unitType: "sheet" },
    });
    writeCachedBranch(cache, "space-1", null, [folderA, folderB]);
    writeCachedBranch(cache, "space-1", "folder-a", [doc]);
    writeCachedBranch(cache, "space-1", "folder-b", []);

    const rollback = optimisticMoveInCache(cache, "doc-1", "space-1", "folder-b");
    expect(rollback).not.toBeNull();
    expect(readCachedBranch(cache, "space-1", "folder-a")).toEqual([]);
    expect(readCachedBranch(cache, "space-1", "folder-b")?.map((n) => n.id)).toEqual(["doc-1"]);
    expect(cache.nodes.get("folder-a")?.hasChildren).toBe(false);
    expect(cache.nodes.get("folder-b")?.hasChildren).toBe(true);

    rollback?.restore();
    expect(readCachedBranch(cache, "space-1", "folder-a")?.map((n) => n.id)).toEqual(["doc-1"]);
    expect(readCachedBranch(cache, "space-1", "folder-b")).toEqual([]);
    expect(cache.nodes.get("folder-a")?.hasChildren).toBe(true);
    expect(cache.nodes.get("folder-b")?.hasChildren).toBe(false);
  });

  it("removes trashed nodes and their cached subtrees without leaving stale entries", () => {
    const cache = getScopedTreeCache("user-a");
    const folder = makeNode("folder-a", { hasChildren: true });
    const child = makeNode("doc-1", {
      parentNodeId: "folder-a",
      resource: { id: "res-1", kind: "univer", unitType: "doc" },
    });
    writeCachedBranch(cache, "space-1", null, [folder]);
    writeCachedBranch(cache, "space-1", "folder-a", [child]);

    removeNodeFromCache(cache, "folder-a");

    expect(readCachedBranch(cache, "space-1", null)).toEqual([]);
    expect(readCachedBranch(cache, "space-1", "folder-a")).toBeUndefined();
    expect(cache.nodes.get("folder-a")).toBeUndefined();
    expect(cache.nodes.get("doc-1")).toBeUndefined();
  });
});
