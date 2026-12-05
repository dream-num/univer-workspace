import {
  dragAndDropFeature,
  hotkeysCoreFeature,
  renamingFeature,
  selectionFeature,
  syncDataLoaderFeature,
  type DragTarget,
  type ItemInstance,
} from "@headless-tree/core";
import { useTree } from "@headless-tree/react";
import { ChevronRightIcon, GlobeIcon, UserIcon, UsersIcon } from "@univerjs/univer-workspace-ui";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  branchCacheKey,
  getScopedTreeCache,
  optimisticMoveInCache,
  optimisticRenameInCache,
  readCachedBranch,
  readStoredExpandedIds,
  removeNodeFromCache,
  writeCachedBranch,
  writeStoredExpandedIds,
} from "./branch-cache.js";
import {
  canDropWorkspaceFileNode,
  dragItemOf,
  groupWorkspaceFileSpaces,
  type WorkspaceFileDropDestination,
} from "./model.js";
import { NodeIcon } from "./NodeIcon.js";
import type {
  WorkspaceFileNode,
  WorkspaceFileSpace,
  WorkspaceFileTreeControls,
  WorkspaceFileTreeProps,
} from "./types.js";
import css from "./WorkspaceFileTree.module.scss";

const SPINNER_DELAY_MS = 180;
const MAX_VISUAL_DEPTH = 10;

const ROOT_ID = "root";
const PERSONAL_SECTION_ID = "section:personal";
const TEAMS_SECTION_ID = "section:teams";

const spaceItemId = (spaceId: string) => `space:${spaceId}`;
const nodeItemId = (nodeId: string) => `node:${nodeId}`;
const emptyStatusId = (key: string) => `status:empty:${key}`;
const errorStatusId = (key: string) => `status:error:${key}`;

type TreeEntry =
  | { readonly kind: "root"; readonly id: string; readonly label: string }
  | {
      readonly kind: "personal-section";
      readonly id: string;
      readonly label: string;
      readonly space: WorkspaceFileSpace;
    }
  | { readonly kind: "teams-section"; readonly id: string; readonly label: string }
  | { readonly kind: "team-space"; readonly id: string; readonly space: WorkspaceFileSpace }
  | {
      readonly kind: "node";
      readonly id: string;
      readonly node: WorkspaceFileNode;
      readonly space: WorkspaceFileSpace;
    }
  | {
      readonly kind: "empty";
      readonly id: string;
      readonly label: string;
      readonly spaceId: string;
      readonly parentNodeId: string | null;
    }
  | {
      readonly kind: "error";
      readonly id: string;
      readonly label: string;
      readonly spaceId: string;
      readonly parentNodeId: string | null;
    };

const labels = {
  "zh-CN": {
    personal: "个人空间",
    teams: "团队空间",
    empty: "暂无文件",
    loadFailed: "文件加载失败",
    retry: "重试",
    collapse: "收起",
    expand: "展开",
    treeLabel: "工作区文件树",
  },
  "en-US": {
    personal: "Personal Space",
    teams: "Team Spaces",
    empty: "No files",
    loadFailed: "Files could not be loaded",
    retry: "Retry",
    collapse: "Collapse",
    expand: "Expand",
    treeLabel: "Workspace file tree",
  },
} as const;

export function WorkspaceFileTree(props: WorkspaceFileTreeProps): ReactElement {
  // Remount internal tree cleanly if storageScope (user/account identity) changes
  // so expansion preferences and cached branches never leak across identities.
  return <ScopedWorkspaceFileTree key={props.storageScope} {...props} />;
}

function ScopedWorkspaceFileTree(props: WorkspaceFileTreeProps): ReactElement {
  const {
    spaces,
    dataSource,
    storageScope,
    locale,
    selectedSpaceId,
    selectedNodeId,
    selectedNodePath,
    refreshKey,
    onOpenSpace,
    onOpenNode,
    renderSpaceActions,
    renderTeamActions,
    decorateNodeRow,
  } = props;

  const copy = labels[locale];
  const grouped = useMemo(() => groupWorkspaceFileSpaces(spaces), [spaces]);
  const spaceById = useMemo(() => {
    const map = new Map<string, WorkspaceFileSpace>();
    for (const space of spaces) map.set(space.id, space);
    return map;
  }, [spaces]);

  const cache = useMemo(() => getScopedTreeCache(storageScope), [storageScope]);
  const [cacheRevision, setCacheRevision] = useState(0);
  const [errorBranches, setErrorBranches] = useState<ReadonlySet<string>>(() => new Set());
  const [delayedSpinners, setDelayedSpinners] = useState<ReadonlySet<string>>(() => new Set());
  const [hoveredGuideOwner, setHoveredGuideOwner] = useState<string | null>(null);

  const inFlightRef = useRef<Map<string, AbortController>>(new Map());
  const spinnerTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const fetchedThisMountRef = useRef<Set<string>>(new Set());

  // Latest refs for stable headless-tree callbacks.
  const latestRef = useRef({
    grouped,
    spaceById,
    dataSource,
    copy,
    onOpenSpace,
    onOpenNode,
    errorBranches,
  });
  latestRef.current = {
    grouped,
    spaceById,
    dataSource,
    copy,
    onOpenSpace,
    onOpenNode,
    errorBranches,
  };

  const resolveBranchNodes = useCallback(
    (spaceId: string, parentNodeId: string | null): readonly WorkspaceFileNode[] | undefined => {
      const fromExternal = latestRef.current.dataSource.getCachedChildren?.({
        spaceId,
        parentNodeId,
      });
      if (fromExternal !== undefined) {
        writeCachedBranch(cache, spaceId, parentNodeId, fromExternal);
        return fromExternal;
      }
      return readCachedBranch(cache, spaceId, parentNodeId);
    },
    [cache],
  );

  const [expandedItems, setExpandedItems] = useState<string[]>(() =>
    readStoredExpandedIds(storageScope, {
      personalExpanded:
        (grouped.personal !== undefined && selectedSpaceId === grouped.personal.id) ||
        grouped.teams.length === 0,
      teamsExpanded:
        grouped.teams.some((space) => space.id === selectedSpaceId) || grouped.teams.length > 0,
      spaceIds: grouped.teams.map((space) => space.id),
      ...(selectedSpaceId === undefined ? {} : { selectedSpaceId }),
      ...(selectedNodeId === undefined ? {} : { selectedNodeId }),
      ...(selectedNodePath === undefined ? {} : { selectedNodePath }),
    }),
  );

  const selectedItems = useMemo<string[]>(() => {
    if (selectedNodeId !== undefined) return [nodeItemId(selectedNodeId)];
    if (selectedSpaceId !== undefined && grouped.personal?.id === selectedSpaceId) {
      return [PERSONAL_SECTION_ID];
    }
    if (selectedSpaceId !== undefined && grouped.teams.some((s) => s.id === selectedSpaceId)) {
      return [spaceItemId(selectedSpaceId)];
    }
    return [];
  }, [grouped.personal?.id, grouped.teams, selectedNodeId, selectedSpaceId]);

  const [focusedItem, setFocusedItem] = useState<string | null>(() => selectedItems[0] ?? null);

  // Keep roving tabIndex aligned with the active route selection.
  useEffect(() => {
    const activeSelection = selectedItems[0];
    if (activeSelection !== undefined) {
      setFocusedItem(activeSelection);
    }
  }, [selectedItems]);

  const updateExpandedItems = useCallback(
    (updater: string[] | ((prev: string[]) => string[])) => {
      setExpandedItems((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        writeStoredExpandedIds(storageScope, next);
        return next;
      });
    },
    [storageScope],
  );

  const clearSpinnerTimer = useCallback((itemId: string) => {
    const timer = spinnerTimersRef.current.get(itemId);
    if (timer !== undefined) {
      clearTimeout(timer);
      spinnerTimersRef.current.delete(itemId);
    }
    setDelayedSpinners((prev) => {
      if (!prev.has(itemId)) return prev;
      const next = new Set(prev);
      next.delete(itemId);
      return next;
    });
  }, []);

  const fetchBranch = useCallback(
    (
      spaceId: string,
      parentNodeId: string | null,
      ownerItemId: string,
      options: { readonly force?: boolean } = {},
    ) => {
      const key = branchCacheKey(spaceId, parentNodeId);
      if (!options.force && inFlightRef.current.has(key)) return;

      const existingAbort = inFlightRef.current.get(key);
      if (existingAbort !== undefined) {
        existingAbort.abort();
        inFlightRef.current.delete(key);
      }

      const hasCached = resolveBranchNodes(spaceId, parentNodeId) !== undefined;
      const abort = new AbortController();
      inFlightRef.current.set(key, abort);
      fetchedThisMountRef.current.add(key);

      // Show inline spinner on the parent chevron ONLY on cold uncached loads exceeding 180ms.
      if (!hasCached && !spinnerTimersRef.current.has(ownerItemId)) {
        const timer = setTimeout(() => {
          spinnerTimersRef.current.delete(ownerItemId);
          if (inFlightRef.current.get(key) === abort && !abort.signal.aborted) {
            setDelayedSpinners((prev) => {
              if (prev.has(ownerItemId)) return prev;
              const next = new Set(prev);
              next.add(ownerItemId);
              return next;
            });
          }
        }, SPINNER_DELAY_MS);
        spinnerTimersRef.current.set(ownerItemId, timer);
      }

      void latestRef.current.dataSource
        .loadChildren({ spaceId, parentNodeId, signal: abort.signal })
        .then(
          (nodes) => {
            if (abort.signal.aborted || inFlightRef.current.get(key) !== abort) return;
            inFlightRef.current.delete(key);
            clearSpinnerTimer(ownerItemId);
            writeCachedBranch(cache, spaceId, parentNodeId, nodes);
            setErrorBranches((prev) => {
              if (!prev.has(key)) return prev;
              const next = new Set(prev);
              next.delete(key);
              return next;
            });
            setCacheRevision((v) => v + 1);
          },
          () => {
            if (abort.signal.aborted || inFlightRef.current.get(key) !== abort) return;
            inFlightRef.current.delete(key);
            clearSpinnerTimer(ownerItemId);
            if (readCachedBranch(cache, spaceId, parentNodeId) === undefined) {
              setErrorBranches((prev) => {
                if (prev.has(key)) return prev;
                const next = new Set(prev);
                next.add(key);
                return next;
              });
            }
          },
        );
    },
    [cache, clearSpinnerTimer, resolveBranchNodes],
  );

  // Abort all in-flight fetches & clear timers on unmount.
  useEffect(() => {
    const inFlight = inFlightRef.current;
    const timers = spinnerTimersRef.current;
    return () => {
      for (const abort of inFlight.values()) abort.abort();
      inFlight.clear();
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  // Auto-expand selected space & selectedNodePath without collapsing other user-expanded branches.
  useEffect(() => {
    const required: string[] = [];
    if (selectedSpaceId !== undefined) {
      if (grouped.personal?.id === selectedSpaceId) {
        required.push(PERSONAL_SECTION_ID);
      } else if (grouped.teams.some((space) => space.id === selectedSpaceId)) {
        required.push(TEAMS_SECTION_ID, spaceItemId(selectedSpaceId));
      }
    }
    if (selectedNodePath !== undefined) {
      for (const nodeId of selectedNodePath) {
        // Expand ancestor folders; expand selectedNodeId only when known to be an expandable container.
        if (nodeId !== selectedNodeId) {
          required.push(nodeItemId(nodeId));
          continue;
        }
        const cached = cache.nodes.get(nodeId);
        if (cached !== undefined && cached.hasChildren && cached.capabilities.browseChildren) {
          required.push(nodeItemId(nodeId));
        }
      }
    }
    if (required.length === 0) return;
    updateExpandedItems((prev) => {
      const missing = required.filter((id) => !prev.includes(id));
      return missing.length === 0 ? prev : [...prev, ...missing];
    });
  }, [cache, grouped.personal?.id, grouped.teams, selectedNodeId, selectedNodePath, selectedSpaceId, updateExpandedItems]);

  // Compute the list of currently visible/expanded branches that should be loaded or silently revalidated.
  const expandedBranchTargets = useMemo(() => {
    const targets: {
      readonly spaceId: string;
      readonly parentNodeId: string | null;
      readonly ownerItemId: string;
      readonly key: string;
    }[] = [];
    const expandedSet = new Set(expandedItems);

    if (
      grouped.personal !== undefined &&
      grouped.personal.capabilities.browseRoot &&
      expandedSet.has(PERSONAL_SECTION_ID)
    ) {
      targets.push({
        spaceId: grouped.personal.id,
        parentNodeId: null,
        ownerItemId: PERSONAL_SECTION_ID,
        key: branchCacheKey(grouped.personal.id, null),
      });
    }

    if (expandedSet.has(TEAMS_SECTION_ID)) {
      for (const space of grouped.teams) {
        if (space.capabilities.browseRoot && expandedSet.has(spaceItemId(space.id))) {
          targets.push({
            spaceId: space.id,
            parentNodeId: null,
            ownerItemId: spaceItemId(space.id),
            key: branchCacheKey(space.id, null),
          });
        }
      }
    }

    for (const id of expandedItems) {
      if (!id.startsWith("node:")) continue;
      const nodeId = id.slice(5);
      const node = cache.nodes.get(nodeId);
      if (node !== undefined && node.hasChildren && node.capabilities.browseChildren) {
        targets.push({
          spaceId: node.spaceId,
          parentNodeId: node.id,
          ownerItemId: id,
          key: branchCacheKey(node.spaceId, node.id),
        });
      }
    }

    return targets;
  }, [cache, expandedItems, grouped.personal, grouped.teams, cacheRevision]);

  // Trigger cold loads or first-mount SWR for expanded branches.
  useEffect(() => {
    for (const target of expandedBranchTargets) {
      const cached = resolveBranchNodes(target.spaceId, target.parentNodeId);
      if (cached === undefined || !fetchedThisMountRef.current.has(target.key)) {
        fetchBranch(target.spaceId, target.parentNodeId, target.ownerItemId);
      }
    }
  }, [expandedBranchTargets, fetchBranch, resolveBranchNodes]);

  // When parent adapter signals a refreshKey change (e.g. external query invalidation or Agent refresh button),
  // silently revalidate all currently expanded branches via SWR (zero spinner flash!).
  const prevRefreshKeyRef = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === undefined || refreshKey === prevRefreshKeyRef.current) return;
    prevRefreshKeyRef.current = refreshKey;
    for (const target of expandedBranchTargets) {
      fetchBranch(target.spaceId, target.parentNodeId, target.ownerItemId, { force: true });
    }
  }, [expandedBranchTargets, fetchBranch, refreshKey]);

  const resolveDropDestination = useCallback(
    (targetItem: ItemInstance<TreeEntry>): WorkspaceFileDropDestination | null => {
      const entry = targetItem.getItemData();
      if (entry.kind === "personal-section" || entry.kind === "team-space") {
        return {
          spaceId: entry.space.id,
          parentNodeId: null,
          ancestorNodeIds: [],
          canCreateChildren: entry.space.capabilities.createAtRoot,
        };
      }
      if (entry.kind === "node") {
        const ancestors: string[] = [];
        let cursor = targetItem.getParent();
        while (cursor !== undefined) {
          const parentEntry = cursor.getItemData();
          if (parentEntry.kind === "node") ancestors.unshift(parentEntry.node.id);
          cursor = cursor.getParent();
        }
        return {
          spaceId: entry.node.spaceId,
          parentNodeId: entry.node.id,
          ancestorNodeIds: ancestors,
          canCreateChildren: entry.node.capabilities.createChildren,
        };
      }
      return null;
    },
    [],
  );

  const tree = useTree<TreeEntry>({
    rootItemId: ROOT_ID,
    state: {
      expandedItems,
      focusedItem,
      selectedItems,
    },
    setExpandedItems: updateExpandedItems,
    setFocusedItem,
    canReorder: false,
    openOnDropDelay: 500,
    getItemName: (item) => {
      const entry = item.getItemData();
      if (entry.kind === "node") return entry.node.name;
      if (entry.kind === "team-space") return entry.space.name;
      if (entry.kind === "personal-section" || entry.kind === "teams-section") return entry.label;
      if (entry.kind === "empty" || entry.kind === "error") return entry.label;
      return entry.label;
    },
    isItemFolder: (item) => {
      const entry = item.getItemData();
      if (entry.kind === "root" || entry.kind === "personal-section" || entry.kind === "teams-section") {
        return true;
      }
      if (entry.kind === "team-space") return entry.space.capabilities.browseRoot;
      if (entry.kind === "node") {
        return entry.node.hasChildren && entry.node.capabilities.browseChildren;
      }
      return false;
    },
    dataLoader: {
      getItem: (itemId): TreeEntry => {
        const { grouped: g, spaceById: sMap, copy: c } = latestRef.current;
        if (itemId === ROOT_ID) return { kind: "root", id: ROOT_ID, label: c.treeLabel };
        if (itemId === PERSONAL_SECTION_ID && g.personal !== undefined) {
          return {
            kind: "personal-section",
            id: PERSONAL_SECTION_ID,
            label: c.personal,
            space: g.personal,
          };
        }
        if (itemId === TEAMS_SECTION_ID) {
          return { kind: "teams-section", id: TEAMS_SECTION_ID, label: c.teams };
        }
        if (itemId.startsWith("space:")) {
          const sp = sMap.get(itemId.slice(6));
          if (sp !== undefined) return { kind: "team-space", id: itemId, space: sp };
        }
        if (itemId.startsWith("node:")) {
          const node = cache.nodes.get(itemId.slice(5));
          if (node !== undefined) {
            const sp = sMap.get(node.spaceId);
            if (sp !== undefined) return { kind: "node", id: itemId, node, space: sp };
          }
        }
        if (itemId.startsWith("status:empty:")) {
          const key = itemId.slice("status:empty:".length);
          const [spaceId, rawParent] = splitBranchKey(key);
          return { kind: "empty", id: itemId, label: c.empty, spaceId, parentNodeId: rawParent };
        }
        if (itemId.startsWith("status:error:")) {
          const key = itemId.slice("status:error:".length);
          const [spaceId, rawParent] = splitBranchKey(key);
          return { kind: "error", id: itemId, label: c.loadFailed, spaceId, parentNodeId: rawParent };
        }
        return { kind: "root", id: itemId, label: "" };
      },
      getChildren: (itemId): string[] => {
        const { grouped: g, spaceById: sMap, errorBranches: errors } = latestRef.current;
        if (itemId === ROOT_ID) {
          return [
            ...(g.personal === undefined ? [] : [PERSONAL_SECTION_ID]),
            TEAMS_SECTION_ID,
          ];
        }
        if (itemId === PERSONAL_SECTION_ID) {
          if (g.personal === undefined || !g.personal.capabilities.browseRoot) return [];
          return childrenIdsForBranch(g.personal.id, null, true, errors);
        }
        if (itemId === TEAMS_SECTION_ID) {
          return g.teams.map((space) => spaceItemId(space.id));
        }
        if (itemId.startsWith("space:")) {
          const sp = sMap.get(itemId.slice(6));
          if (sp === undefined || !sp.capabilities.browseRoot) return [];
          return childrenIdsForBranch(sp.id, null, true, errors);
        }
        if (itemId.startsWith("node:")) {
          const node = cache.nodes.get(itemId.slice(5));
          if (node === undefined || !node.hasChildren || !node.capabilities.browseChildren) {
            return [];
          }
          return childrenIdsForBranch(node.spaceId, node.id, false, errors);
        }
        return [];
      },
    },
    onPrimaryAction: (item) => {
      const entry = item.getItemData();
      if (entry.kind === "teams-section") {
        if (item.isExpanded()) item.collapse();
        else item.expand();
        return;
      }
      if (entry.kind === "personal-section" || entry.kind === "team-space") {
        latestRef.current.onOpenSpace(entry.space);
        return;
      }
      if (entry.kind === "node") {
        latestRef.current.onOpenNode(entry.node);
      }
    },
    canDrag: (items) =>
      items.length === 1 &&
      items.every((item) => {
        const entry = item.getItemData();
        return entry.kind === "node" && entry.node.capabilities.move;
      }),
    canDrop: (items, target: DragTarget<TreeEntry>) => {
      if (items.length !== 1) return false;
      const draggedEntry = items[0]?.getItemData();
      if (draggedEntry?.kind !== "node") return false;
      const destination = resolveDropDestination(target.item);
      if (destination === null) return false;
      return canDropWorkspaceFileNode(dragItemOf(draggedEntry.node), destination);
    },
    onDrop: async (items, target: DragTarget<TreeEntry>) => {
      const draggedEntry = items[0]?.getItemData();
      if (draggedEntry?.kind !== "node") return;
      const destination = resolveDropDestination(target.item);
      if (destination === null) return;
      const dragItem = dragItemOf(draggedEntry.node);
      if (!canDropWorkspaceFileNode(dragItem, destination)) return;

      const sourceSpaceId = draggedEntry.node.spaceId;
      const sourceParentId = draggedEntry.node.parentNodeId;
      const sourceOwnerId =
        sourceParentId === null
          ? sourceSpaceId === latestRef.current.grouped.personal?.id
            ? PERSONAL_SECTION_ID
            : spaceItemId(sourceSpaceId)
          : nodeItemId(sourceParentId);

      const rollback = optimisticMoveInCache(
        cache,
        dragItem.nodeId,
        destination.spaceId,
        destination.parentNodeId,
      );
      if (!target.item.isExpanded()) target.item.expand();
      setCacheRevision((v) => v + 1);

      try {
        await latestRef.current.dataSource.moveNode({
          nodeId: dragItem.nodeId,
          parentNodeId: destination.parentNodeId,
        });
        // Silently revalidate source and target branches in background.
        fetchBranch(sourceSpaceId, sourceParentId, sourceOwnerId, { force: true });
        fetchBranch(destination.spaceId, destination.parentNodeId, target.item.getId(), {
          force: true,
        });
      } catch {
        rollback?.restore();
        setCacheRevision((v) => v + 1);
      }
    },
    canRename: (item) => {
      if (latestRef.current.dataSource.renameNode === undefined) return false;
      const entry = item.getItemData();
      return entry.kind === "node" && entry.node.capabilities.rename;
    },
    onRename: (item, value) => {
      const renameNode = latestRef.current.dataSource.renameNode;
      const entry = item.getItemData();
      if (renameNode === undefined || entry.kind !== "node") return;
      const trimmed = value.trim();
      if (!trimmed || trimmed === entry.node.name) return;

      const node = entry.node;
      const rollback = optimisticRenameInCache(cache, node.id, trimmed);
      setCacheRevision((v) => v + 1);

      const parentOwnerId =
        node.parentNodeId === null
          ? node.spaceId === latestRef.current.grouped.personal?.id
            ? PERSONAL_SECTION_ID
            : spaceItemId(node.spaceId)
          : nodeItemId(node.parentNodeId);

      void renameNode({ node, name: trimmed }).then(
        () => {
          fetchBranch(node.spaceId, node.parentNodeId, parentOwnerId, { force: true });
        },
        () => {
          rollback?.restore();
          setCacheRevision((v) => v + 1);
        },
      );
    },
    features: [
      syncDataLoaderFeature,
      selectionFeature,
      hotkeysCoreFeature,
      dragAndDropFeature,
      renamingFeature,
    ],
  });

  function childrenIdsForBranch(
    spaceId: string,
    parentNodeId: string | null,
    showEmptyRow: boolean,
    errors: ReadonlySet<string>,
  ): string[] {
    const key = branchCacheKey(spaceId, parentNodeId);
    const nodes = resolveBranchNodes(spaceId, parentNodeId);
    if (nodes === undefined) {
      return errors.has(key) ? [errorStatusId(key)] : [];
    }
    if (nodes.length === 0) {
      return showEmptyRow ? [emptyStatusId(key)] : [];
    }
    return nodes.map((node) => nodeItemId(node.id));
  }

  // Rebuild headless-tree flat item list whenever spaces, cached branches, or error states update.
  useEffect(() => {
    tree.rebuildTree();
  }, [cacheRevision, errorBranches, spaces, tree]);

  const items = tree.getItems();

  return (
    <div
      {...tree.getContainerProps(copy.treeLabel)}
      className={css.tree}
      data-surface="workspace-file-tree"
      onMouseLeave={() => setHoveredGuideOwner(null)}
    >
      {items.map((item) => {
        const entry = item.getItemData();
        if (entry.kind === "root") return null;

        const id = item.getId();
        const expanded = item.isExpanded();
        const isSpinning = delayedSpinners.has(id);
        const isDropTarget = item.isDragTarget();
        const isFocused = item.isFocused();
        const rawLevel = item.getItemMeta().level;
        const visualDepth = computeVisualDepth(entry, rawLevel);
        const clampedDepth = Math.min(visualDepth, MAX_VISUAL_DEPTH);
        const guideOwners = collectGuideOwners(item);
        const rawItemProps = item.getProps();

        if (entry.kind === "personal-section") {
          const isSelected = selectedSpaceId === entry.space.id && selectedNodeId === undefined;
          const controls: WorkspaceFileTreeControls = {
            expand: () => item.expand(),
            refresh: () => fetchBranch(entry.space.id, null, id, { force: true }),
          };
          return (
            <div
              key={item.getKey()}
              {...rawItemProps}
              className={`${css.spaceRow} ${isSelected ? css.selected : ""} ${isDropTarget ? css.dropActive : ""} ${isFocused ? css.focused : ""}`}
              data-depth={0}
              onClick={(event) => {
                rawItemProps.onClick?.(event);
                onOpenSpace(entry.space);
              }}
              onMouseEnter={() => setHoveredGuideOwner(expanded ? id : null)}
            >
              <TreeToggle
                expanded={expanded}
                spinning={isSpinning}
                name={entry.label}
                actionLabel={expanded ? copy.collapse : copy.expand}
                onClick={(event) => {
                  event.stopPropagation();
                  if (expanded) item.collapse();
                  else item.expand();
                }}
              />
              <span className={css.itemLabel}>
                <UserIcon className={css.spaceIcon} />
                <span className={css.itemName} title={entry.label}>
                  {entry.label}
                </span>
                {entry.space.publicRead ? (
                  <GlobeIcon className={css.publicIcon} aria-hidden="true" />
                ) : null}
              </span>
              <span
                className={css.actions}
                onClick={stopPropagation}
                onDoubleClick={stopPropagation}
                onKeyDown={stopPropagation}
              >
                {renderSpaceActions?.(entry.space, controls)}
              </span>
            </div>
          );
        }

        if (entry.kind === "teams-section") {
          return (
            <div
              key={item.getKey()}
              {...rawItemProps}
              className={`${css.sectionRow} ${css.teamsSectionRow} ${isFocused ? css.focused : ""}`}
              onClick={(event) => {
                rawItemProps.onClick?.(event);
                if (expanded) item.collapse();
                else item.expand();
              }}
            >
              <button
                type="button"
                tabIndex={-1}
                className={css.sectionButton}
                aria-expanded={expanded}
              >
                <ChevronRightIcon className={`${css.chevron} ${expanded ? css.expanded : ""}`} />
                <span>{entry.label}</span>
              </button>
              <span
                className={css.actions}
                onClick={stopPropagation}
                onDoubleClick={stopPropagation}
                onKeyDown={stopPropagation}
              >
                {renderTeamActions?.()}
              </span>
            </div>
          );
        }

        if (entry.kind === "team-space") {
          const isSelected = selectedSpaceId === entry.space.id && selectedNodeId === undefined;
          const controls: WorkspaceFileTreeControls = {
            expand: () => item.expand(),
            refresh: () => fetchBranch(entry.space.id, null, id, { force: true }),
          };
          return (
            <div
              key={item.getKey()}
              {...rawItemProps}
              className={`${css.spaceRow} ${isSelected ? css.selected : ""} ${isDropTarget ? css.dropActive : ""} ${isFocused ? css.focused : ""}`}
              data-depth={clampedDepth}
              onClick={(event) => {
                rawItemProps.onClick?.(event);
                onOpenSpace(entry.space);
              }}
              onMouseEnter={() => setHoveredGuideOwner(expanded ? id : null)}
            >
              <TreeToggle
                expanded={expanded}
                spinning={isSpinning}
                name={entry.space.name}
                actionLabel={expanded ? copy.collapse : copy.expand}
                onClick={(event) => {
                  event.stopPropagation();
                  if (expanded) item.collapse();
                  else item.expand();
                }}
              />
              <span className={css.itemLabel}>
                <UsersIcon className={css.spaceIcon} />
                <span className={css.itemName} title={entry.space.name}>
                  {entry.space.name}
                </span>
                {entry.space.publicRead ? (
                  <GlobeIcon className={css.publicIcon} aria-hidden="true" />
                ) : null}
              </span>
              <span
                className={css.actions}
                onClick={stopPropagation}
                onDoubleClick={stopPropagation}
                onKeyDown={stopPropagation}
              >
                {renderSpaceActions?.(entry.space, controls)}
              </span>
            </div>
          );
        }

        if (entry.kind === "empty") {
          return (
            <p
              key={item.getKey()}
              className={css.empty}
              data-depth={clampedDepth}
            >
              {entry.label}
            </p>
          );
        }

        if (entry.kind === "error") {
          const parentOwnerId =
            entry.parentNodeId === null
              ? entry.spaceId === grouped.personal?.id
                ? PERSONAL_SECTION_ID
                : spaceItemId(entry.spaceId)
              : nodeItemId(entry.parentNodeId);
          return (
            <div
              key={item.getKey()}
              className={css.errorRow}
              data-depth={clampedDepth}
            >
              <span className={css.errorText}>{entry.label}</span>
              <button
                type="button"
                className={css.retryButton}
                onClick={() => fetchBranch(entry.spaceId, entry.parentNodeId, parentOwnerId, { force: true })}
              >
                {copy.retry}
              </button>
            </div>
          );
        }

        // Regular node row
        const node = entry.node;
        const canExpand = node.hasChildren && node.capabilities.browseChildren;
        const isSelected = node.id === selectedNodeId;
        const isRenaming = item.isRenaming();
        const parentOwnerId =
          node.parentNodeId === null
            ? node.spaceId === grouped.personal?.id
              ? PERSONAL_SECTION_ID
              : spaceItemId(node.spaceId)
            : nodeItemId(node.parentNodeId);

        const controls: WorkspaceFileTreeControls = {
          expand: () => item.expand(),
          refresh: () => {
            fetchBranch(node.spaceId, node.parentNodeId, parentOwnerId, { force: true });
            if (canExpand || expanded) {
              fetchBranch(node.spaceId, node.id, id, { force: true });
            }
          },
          onRemoved: () => {
            removeNodeFromCache(cache, node.id);
            updateExpandedItems((prev) => prev.filter((itemId) => itemId !== id));
            setCacheRevision((v) => v + 1);
            fetchBranch(node.spaceId, node.parentNodeId, parentOwnerId, { force: true });
          },
          ...(item.canRename()
            ? {
                startRename: () => {
                  // Delay slightly so closing menus restore focus cleanly before focusing inline input.
                  requestAnimationFrame(() => item.startRenaming());
                },
              }
            : {}),
        };

        const renderRow = (actions?: ReactNode): ReactElement => (
          <div
            {...rawItemProps}
            className={`${css.nodeRow} ${isSelected ? css.selected : ""} ${isDropTarget ? css.dropActive : ""} ${isFocused ? css.focused : ""}`}
            data-depth={clampedDepth}
            onClick={(event) => {
              rawItemProps.onClick?.(event);
              if (!isRenaming) onOpenNode(node);
            }}
            onDoubleClick={(event) => {
              if (!canExpand && item.canRename()) {
                event.stopPropagation();
                item.startRenaming();
              }
            }}
            onMouseEnter={() => {
              setHoveredGuideOwner(canExpand && expanded ? id : parentOwnerId);
            }}
          >
            {clampedDepth > 0 &&
              Array.from({ length: clampedDepth }).map((_, index) => {
                const owner = guideOwners[index] ?? "";
                const active = owner !== "" && owner === hoveredGuideOwner;
                return (
                  <span
                    key={index}
                    aria-hidden="true"
                    data-guide-index={index}
                    className={`${css.indentGuide} ${active ? css.indentGuideActive : ""}`}
                  />
                );
              })}

            {canExpand ? (
              <TreeToggle
                expanded={expanded}
                spinning={isSpinning}
                name={node.name}
                actionLabel={expanded ? copy.collapse : copy.expand}
                onClick={(event) => {
                  event.stopPropagation();
                  if (expanded) item.collapse();
                  else item.expand();
                }}
              />
            ) : (
              <span className={css.toggleSpacer} aria-hidden="true" />
            )}

            {isRenaming ? (
              <span
                className={css.renameWrap}
                onClick={stopPropagation}
                onDoubleClick={stopPropagation}
              >
                <NodeIcon resource={node.resource} name={node.name} />
                <input
                  {...item.getRenameInputProps()}
                  className={css.renameInput}
                  autoFocus
                  maxLength={255}
                  onFocus={(event) => {
                    const value = event.currentTarget.value;
                    const dotIndex = value.lastIndexOf(".");
                    event.currentTarget.setSelectionRange(
                      0,
                      dotIndex > 0 ? dotIndex : value.length,
                    );
                  }}
                />
              </span>
            ) : (
              <>
                <span className={css.itemLabel}>
                  <NodeIcon resource={node.resource} name={node.name} />
                  <span className={css.itemName} title={node.name}>
                    {node.name}
                  </span>
                </span>
                <span
                  className={css.actions}
                  onClick={stopPropagation}
                  onDoubleClick={stopPropagation}
                  onKeyDown={stopPropagation}
                >
                  {actions}
                </span>
              </>
            )}
          </div>
        );

        return (
          <div key={item.getKey()} className={css.node}>
            {decorateNodeRow?.(node, controls, renderRow) ?? renderRow()}
          </div>
        );
      })}
    </div>
  );
}

function TreeToggle({
  expanded,
  spinning,
  name,
  actionLabel,
  onClick,
}: {
  readonly expanded: boolean;
  readonly spinning: boolean;
  readonly name: string;
  readonly actionLabel: string;
  readonly onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
}): ReactElement {
  return (
    <button
      type="button"
      tabIndex={-1}
      className={css.treeToggle}
      aria-label={`${actionLabel} ${name}`}
      aria-expanded={expanded}
      onClick={onClick}
    >
      {spinning ? (
        <span className={css.inlineSpinner} aria-hidden="true" />
      ) : (
        <ChevronRightIcon className={`${css.chevron} ${expanded ? css.expanded : ""}`} />
      )}
    </button>
  );
}

function computeVisualDepth(entry: TreeEntry, rawLevel: number): number {
  if (entry.kind === "personal-section" || entry.kind === "teams-section" || entry.kind === "team-space") {
    return 0;
  }
  if (entry.kind === "node" && entry.space.type === "personal") {
    return rawLevel;
  }
  // Team root nodes sit at rawLevel=2 -> visualDepth=1.
  return Math.max(0, rawLevel - 1);
}

function collectGuideOwners(item: ItemInstance<TreeEntry>): string[] {
  const owners: string[] = [];
  let cursor = item.getParent();
  while (cursor !== undefined) {
    const id = cursor.getId();
    if (id !== ROOT_ID && id !== TEAMS_SECTION_ID) {
      owners.unshift(id);
    }
    cursor = cursor.getParent();
  }
  return owners;
}

function splitBranchKey(key: string): readonly [string, string | null] {
  const separatorIndex = key.indexOf(":");
  if (separatorIndex === -1) return [key, null];
  const spaceId = key.slice(0, separatorIndex);
  const rawParent = key.slice(separatorIndex + 1);
  return [spaceId, rawParent === "root" ? null : rawParent];
}

function stopPropagation(event: { stopPropagation: () => void }): void {
  event.stopPropagation();
}
