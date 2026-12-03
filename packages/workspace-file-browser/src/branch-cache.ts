import type { WorkspaceFileNode } from "./types.js";

const MAX_SCOPED_CACHES = 4;

export interface ScopedTreeCache {
  readonly branches: Map<string, readonly WorkspaceFileNode[]>;
  readonly nodes: Map<string, WorkspaceFileNode>;
}

const scopedCaches = new Map<string, ScopedTreeCache>();

export function branchCacheKey(spaceId: string, parentNodeId: string | null): string {
  return `${spaceId}:${parentNodeId ?? "root"}`;
}

export function getScopedTreeCache(storageScope: string): ScopedTreeCache {
  const existing = scopedCaches.get(storageScope);
  if (existing !== undefined) {
    // Refresh LRU order.
    scopedCaches.delete(storageScope);
    scopedCaches.set(storageScope, existing);
    return existing;
  }
  const created: ScopedTreeCache = {
    branches: new Map(),
    nodes: new Map(),
  };
  scopedCaches.set(storageScope, created);
  if (scopedCaches.size > MAX_SCOPED_CACHES) {
    const oldest = scopedCaches.keys().next().value;
    if (oldest !== undefined) scopedCaches.delete(oldest);
  }
  return created;
}

export function clearScopedTreeCache(storageScope?: string): void {
  if (storageScope === undefined) {
    scopedCaches.clear();
    return;
  }
  scopedCaches.delete(storageScope);
}

export function readCachedBranch(
  cache: ScopedTreeCache,
  spaceId: string,
  parentNodeId: string | null,
): readonly WorkspaceFileNode[] | undefined {
  return cache.branches.get(branchCacheKey(spaceId, parentNodeId));
}

export function writeCachedBranch(
  cache: ScopedTreeCache,
  spaceId: string,
  parentNodeId: string | null,
  nodes: readonly WorkspaceFileNode[],
): void {
  const key = branchCacheKey(spaceId, parentNodeId);
  const previous = cache.branches.get(key);
  cache.branches.set(key, nodes);
  const nextIds = new Set<string>();
  for (const node of nodes) {
    nextIds.add(node.id);
    cache.nodes.set(node.id, node);
  }
  if (previous !== undefined) {
    for (const prev of previous) {
      if (!nextIds.has(prev.id) && cache.nodes.get(prev.id)?.parentNodeId === parentNodeId) {
        removeSubtree(cache, prev.id, spaceId);
      }
    }
  }
}

export function removeNodeFromCache(cache: ScopedTreeCache, nodeId: string): void {
  const existing = cache.nodes.get(nodeId);
  if (existing === undefined) return;
  const parentKey = branchCacheKey(existing.spaceId, existing.parentNodeId);
  const siblings = cache.branches.get(parentKey);
  if (siblings !== undefined) {
    const remaining = siblings.filter((item) => item.id !== nodeId);
    cache.branches.set(parentKey, remaining);
    if (existing.parentNodeId !== null && remaining.length === 0) {
      const parent = cache.nodes.get(existing.parentNodeId);
      if (parent !== undefined) updateParentHasChildren(cache, parent, false);
    }
  }
  removeSubtree(cache, nodeId, existing.spaceId);
}

function removeSubtree(cache: ScopedTreeCache, nodeId: string, spaceId: string): void {
  cache.nodes.delete(nodeId);
  const childKey = branchCacheKey(spaceId, nodeId);
  const children = cache.branches.get(childKey);
  cache.branches.delete(childKey);
  if (children !== undefined) {
    for (const child of children) {
      removeSubtree(cache, child.id, spaceId);
    }
  }
}

export interface CacheRollback {
  readonly restore: () => void;
}

export function optimisticRenameInCache(
  cache: ScopedTreeCache,
  nodeId: string,
  nextName: string,
): CacheRollback | null {
  const existing = cache.nodes.get(nodeId);
  if (existing === undefined) return null;
  const key = branchCacheKey(existing.spaceId, existing.parentNodeId);
  const previousBranch = cache.branches.get(key);
  const updated: WorkspaceFileNode = { ...existing, name: nextName };
  cache.nodes.set(nodeId, updated);
  if (previousBranch !== undefined) {
    cache.branches.set(
      key,
      previousBranch.map((item) => (item.id === nodeId ? updated : item)),
    );
  }
  return {
    restore() {
      cache.nodes.set(nodeId, existing);
      if (previousBranch !== undefined) {
        cache.branches.set(key, previousBranch);
      }
    },
  };
}

export function optimisticMoveInCache(
  cache: ScopedTreeCache,
  nodeId: string,
  targetSpaceId: string,
  targetParentNodeId: string | null,
): CacheRollback | null {
  const existing = cache.nodes.get(nodeId);
  if (existing === undefined) return null;
  const sourceKey = branchCacheKey(existing.spaceId, existing.parentNodeId);
  const targetKey = branchCacheKey(targetSpaceId, targetParentNodeId);
  const prevSourceBranch = cache.branches.get(sourceKey);
  const prevTargetBranch = cache.branches.get(targetKey);
  const prevSourceParent =
    existing.parentNodeId === null ? undefined : cache.nodes.get(existing.parentNodeId);
  const prevTargetParent =
    targetParentNodeId === null ? undefined : cache.nodes.get(targetParentNodeId);

  const moved: WorkspaceFileNode = {
    ...existing,
    spaceId: targetSpaceId,
    parentNodeId: targetParentNodeId,
  };
  cache.nodes.set(nodeId, moved);

  if (prevSourceBranch !== undefined) {
    const remaining = prevSourceBranch.filter((item) => item.id !== nodeId);
    cache.branches.set(sourceKey, remaining);
    if (prevSourceParent !== undefined && remaining.length === 0) {
      updateParentHasChildren(cache, prevSourceParent, false);
    }
  }
  if (prevTargetBranch !== undefined) {
    const withoutMoved = prevTargetBranch.filter((item) => item.id !== nodeId);
    cache.branches.set(targetKey, [...withoutMoved, moved]);
  }
  if (prevTargetParent !== undefined && !prevTargetParent.hasChildren) {
    updateParentHasChildren(cache, prevTargetParent, true);
  }

  return {
    restore() {
      cache.nodes.set(nodeId, existing);
      if (prevSourceBranch !== undefined) cache.branches.set(sourceKey, prevSourceBranch);
      if (prevTargetBranch !== undefined) cache.branches.set(targetKey, prevTargetBranch);
      if (prevSourceParent !== undefined) updateParentHasChildren(cache, prevSourceParent, prevSourceParent.hasChildren);
      if (prevTargetParent !== undefined) updateParentHasChildren(cache, prevTargetParent, prevTargetParent.hasChildren);
    },
  };
}

function updateParentHasChildren(
  cache: ScopedTreeCache,
  parent: WorkspaceFileNode,
  hasChildren: boolean,
): void {
  const nextParent: WorkspaceFileNode = { ...parent, hasChildren };
  cache.nodes.set(parent.id, nextParent);
  const grandparentKey = branchCacheKey(parent.spaceId, parent.parentNodeId);
  const siblings = cache.branches.get(grandparentKey);
  if (siblings !== undefined) {
    cache.branches.set(
      grandparentKey,
      siblings.map((item) => (item.id === parent.id ? nextParent : item)),
    );
  }
}

export function readStoredExpandedIds(
  storageScope: string,
  defaults: {
    readonly personalExpanded: boolean;
    readonly teamsExpanded: boolean;
    readonly spaceIds: readonly string[];
    readonly selectedSpaceId?: string;
    readonly selectedNodeId?: string;
    readonly selectedNodePath?: readonly string[];
  },
): string[] {
  const expanded = new Set<string>();
  const unifiedKey = `workspace-file-tree:${storageScope}:expanded-items`;

  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(unifiedKey);
      if (raw !== null) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === "string") expanded.add(item);
          }
          addSelectionExpansions(expanded, defaults);
          return [...expanded];
        }
      }
    } catch {
      // Fall back to legacy per-section keys or defaults below.
    }
  }

  // Migrate legacy section/space localStorage keys if present.
  const legacyPersonal = readLegacyBoolean(`workspace-file-tree:${storageScope}:personal`);
  const legacyTeams = readLegacyBoolean(`workspace-file-tree:${storageScope}:teams`);
  if (legacyPersonal ?? defaults.personalExpanded) expanded.add("section:personal");
  if (legacyTeams ?? defaults.teamsExpanded) expanded.add("section:teams");

  for (const spaceId of defaults.spaceIds) {
    const legacySpace = readLegacyBoolean(`workspace-file-tree:${storageScope}:space:${spaceId}`);
    if (legacySpace ?? defaults.selectedSpaceId === spaceId) {
      expanded.add(`space:${spaceId}`);
    }
  }

  addSelectionExpansions(expanded, defaults);
  return [...expanded];
}

export function writeStoredExpandedIds(storageScope: string, ids: readonly string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      `workspace-file-tree:${storageScope}:expanded-items`,
      JSON.stringify(ids),
    );
  } catch {
    // Expansion persistence is optional; the in-memory state remains authoritative.
  }
}

function addSelectionExpansions(
  expanded: Set<string>,
  defaults: {
    readonly personalExpanded: boolean;
    readonly selectedSpaceId?: string;
    readonly selectedNodeId?: string;
    readonly selectedNodePath?: readonly string[];
    readonly spaceIds: readonly string[];
  },
): void {
  if (defaults.selectedSpaceId !== undefined) {
    if (defaults.spaceIds.includes(defaults.selectedSpaceId)) {
      expanded.add("section:teams");
      expanded.add(`space:${defaults.selectedSpaceId}`);
    } else {
      expanded.add("section:personal");
    }
  }
  for (const nodeId of defaults.selectedNodePath ?? []) {
    // Only auto-expand ancestors; avoid adding leaf documents to expandedItems.
    if (nodeId !== defaults.selectedNodeId) {
      expanded.add(`node:${nodeId}`);
    }
  }
}

function readLegacyBoolean(key: string): boolean | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? undefined : value === "true";
  } catch {
    return undefined;
  }
}
