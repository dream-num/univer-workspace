import { useQuery } from "@tanstack/react-query";
import { Check, ChevronRight, Folder, Home, Search } from "lucide-react";
import { useEffect, useState } from "react";
import type { components } from "../../../../generated/http/schema.js";
import { spaceQueryOptions } from "../spaces/spaces.queries";
import { useI18n } from "../../shared/i18n";
import { Badge, Button, Dialog, DialogClose, Input, Spinner, toast } from "../../shared/ui";
import { cn } from "../../shared/utils/cn";
import { useUpdateNode } from "./nodes.commands";
import { nodeChildrenQueryOptions, spaceNodesQueryOptions } from "./nodes.queries";

type NodeSummary = components["schemas"]["NodeSummary"];

export function canMoveNodeToDestination(input: {
  readonly movingNodeId: string;
  readonly currentParentNodeId: string | null;
  readonly targetParentNodeId: string | null;
  readonly targetAncestorIds: readonly string[];
  readonly canCreateInTarget: boolean;
}): boolean {
  if (!input.canCreateInTarget) return false;
  if (input.targetParentNodeId === input.movingNodeId) return false;
  if (input.targetParentNodeId === input.currentParentNodeId) return false;
  if (input.targetAncestorIds.includes(input.movingNodeId)) return false;
  return true;
}

export function MoveNodeDialog({
  node,
  onClose,
  onMoved,
}: {
  readonly node: NodeSummary | null;
  readonly onClose: () => void;
  readonly onMoved?: () => void;
}) {
  const { t } = useI18n();
  const [selectedParentId, setSelectedParentId] = useState<string | null>(null);
  const [selectedLabel, setSelectedLabel] = useState<string>("");
  const [hasSelection, setHasSelection] = useState(false);
  const [filter, setFilter] = useState("");
  const updateNode = useUpdateNode();

  const spaceId = node?.spaceId ?? "";
  const spaceQuery = useQuery({
    ...spaceQueryOptions(spaceId),
    enabled: Boolean(node),
  });
  const rootNodesQuery = useQuery({
    ...spaceNodesQueryOptions(spaceId),
    enabled: Boolean(node),
  });

  const space = spaceQuery.data;
  const rootLabel = space
    ? space.type === "personal"
      ? t("personalSpace")
      : space.name
    : t("spaceRoot");

  useEffect(() => {
    if (!node) return;
    setFilter("");
    setSelectedParentId(node.parentNodeId);
    setSelectedLabel("");
    setHasSelection(false);
  }, [node?.id, node?.parentNodeId]);

  const canCreateAtRoot = space?.capabilities.createAtRoot ?? false;
  const normalizedFilter = filter.trim().toLocaleLowerCase();

  const rootFolders = (rootNodesQuery.data?.nodes ?? []).filter(
    (item) => item.resource === null && item.id !== node?.id,
  );

  const canSubmit =
    Boolean(node) &&
    hasSelection &&
    selectedParentId !== node?.parentNodeId &&
    !updateNode.isPending;

  const submit = () => {
    if (!node || !canSubmit) return;
    updateNode.mutate(
      { nodeId: node.id, body: { parentNodeId: selectedParentId } },
      {
        onSuccess: () => {
          toast.success(t("itemMoved"));
          onMoved?.();
          onClose();
        },
        onError: (error) => {
          toast.error(error instanceof Error ? error.message : t("moveFailed"));
        },
      },
    );
  };

  return (
    <Dialog
      open={Boolean(node)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={node ? t("moveItemTitle", { name: node.name }) : t("moveTo")}
      description={t("moveItemDescription")}
      width="md"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {hasSelection && selectedLabel
              ? `${t("moveDestination")}: ${selectedLabel}`
              : null}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <DialogClose render={<Button variant="secondary">{t("cancel")}</Button>} />
            <Button onClick={submit} disabled={!canSubmit}>
              {t("moveHere")}
            </Button>
          </div>
        </div>
      }
    >
      <div className="grid gap-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label={t("moveFilterFolders")}
            placeholder={t("moveFilterFolders")}
            className="h-9 pl-9"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </div>

        <div
          role="tree"
          aria-label={t("moveDestination")}
          className="max-h-72 min-h-44 overflow-y-auto rounded-lg border border-border bg-surface/25 p-1.5"
        >
          {rootNodesQuery.isPending ? (
            <div className="grid h-36 place-items-center">
              <Spinner className="size-5 text-brand-600" />
            </div>
          ) : (
            <div className="grid gap-0.5">
              {/* Space Root Destination */}
              {(() => {
                const isCurrent = node?.parentNodeId === null;
                const isSelected = hasSelection && selectedParentId === null;
                const canPickRoot =
                  node !== null &&
                  canMoveNodeToDestination({
                    movingNodeId: node.id,
                    currentParentNodeId: node.parentNodeId,
                    targetParentNodeId: null,
                    targetAncestorIds: [],
                    canCreateInTarget: canCreateAtRoot,
                  });
                return (
                  <button
                    type="button"
                    role="treeitem"
                    aria-selected={isSelected}
                    disabled={!canPickRoot}
                    onClick={() => {
                      if (!canPickRoot) return;
                      setSelectedParentId(null);
                      setSelectedLabel(rootLabel);
                      setHasSelection(true);
                    }}
                    className={cn(
                      "flex h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-sm transition-colors outline-none",
                      "focus-visible:ring-2 focus-visible:ring-ring/40",
                      canPickRoot ? "cursor-pointer hover:bg-accent" : "cursor-not-allowed opacity-60",
                      isSelected && "bg-brand-50 font-medium text-brand-700 hover:bg-brand-50",
                    )}
                  >
                    <Home className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{rootLabel}</span>
                    {isCurrent ? (
                      <Badge variant="outline" className="text-[11px]">
                        {t("moveCurrentLocation")}
                      </Badge>
                    ) : isSelected ? (
                      <Check className="size-4 shrink-0 text-brand-600" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })()}

              {/* Folder Tree */}
              {rootFolders.length === 0 ? (
                <p className="m-0 px-3 py-4 text-center text-xs text-muted-foreground">
                  {t("moveNoSubfolders")}
                </p>
              ) : (
                rootFolders
                  .filter(
                    (folder) =>
                      !normalizedFilter ||
                      folder.name.toLocaleLowerCase().includes(normalizedFilter),
                  )
                  .map((folder) => (
                    <MoveFolderRow
                      key={folder.id}
                      folder={folder}
                      depth={1}
                      ancestorIds={[]}
                      movingNode={node}
                      filter={normalizedFilter}
                      selectedParentId={hasSelection ? selectedParentId : undefined}
                      onSelect={(targetId, label) => {
                        setSelectedParentId(targetId);
                        setSelectedLabel(label);
                        setHasSelection(true);
                      }}
                    />
                  ))
              )}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function MoveFolderRow({
  folder,
  depth,
  ancestorIds,
  movingNode,
  filter,
  selectedParentId,
  onSelect,
}: {
  readonly folder: NodeSummary;
  readonly depth: number;
  readonly ancestorIds: readonly string[];
  readonly movingNode: NodeSummary | null;
  readonly filter: string;
  readonly selectedParentId: string | null | undefined;
  readonly onSelect: (parentId: string, label: string) => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const canExpand = folder.hasChildren && folder.capabilities.browseChildren;
  const childrenQuery = useQuery({
    ...nodeChildrenQueryOptions(folder.id),
    enabled: expanded && canExpand,
  });

  if (!movingNode || folder.id === movingNode.id) return null;

  const isCurrent = movingNode.parentNodeId === folder.id;
  const isSelected = selectedParentId === folder.id;
  const canPick = canMoveNodeToDestination({
    movingNodeId: movingNode.id,
    currentParentNodeId: movingNode.parentNodeId,
    targetParentNodeId: folder.id,
    targetAncestorIds: ancestorIds,
    canCreateInTarget: folder.capabilities.createChildren,
  });

  const childFolders = (childrenQuery.data?.nodes ?? []).filter(
    (item) =>
      item.resource === null &&
      item.id !== movingNode.id &&
      (!filter || item.name.toLocaleLowerCase().includes(filter)),
  );

  const clampedDepth = Math.min(depth, 6);

  return (
    <div className="grid gap-0.5">
      <div
        role="treeitem"
        aria-selected={isSelected}
        aria-expanded={canExpand ? expanded : undefined}
        style={{ paddingLeft: `${clampedDepth * 16 + 6}px` }}
        className={cn(
          "flex h-9 items-center gap-1.5 rounded-md pr-2.5 text-sm transition-colors",
          canPick ? "cursor-pointer hover:bg-accent" : "opacity-65",
          isSelected && "bg-brand-50 font-medium text-brand-700 hover:bg-brand-50",
        )}
        onClick={() => {
          if (canPick) onSelect(folder.id, folder.name);
        }}
      >
        {canExpand ? (
          <button
            type="button"
            aria-label={folder.name}
            className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-subtle-foreground hover:bg-muted hover:text-foreground"
            onClick={(event) => {
              event.stopPropagation();
              setExpanded((value) => !value);
            }}
          >
            <ChevronRight
              className={cn("size-3.5 transition-transform", expanded && "rotate-90")}
              aria-hidden="true"
            />
          </button>
        ) : (
          <span className="size-5 shrink-0" aria-hidden="true" />
        )}
        <Folder className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate" title={folder.name}>
          {folder.name}
        </span>
        {isCurrent ? (
          <Badge variant="outline" className="shrink-0 text-[11px]">
            {t("moveCurrentLocation")}
          </Badge>
        ) : isSelected ? (
          <Check className="size-4 shrink-0 text-brand-600" aria-hidden="true" />
        ) : null}
      </div>

      {expanded && canExpand ? (
        childrenQuery.isPending ? (
          <div
            style={{ paddingLeft: `${(clampedDepth + 1) * 16 + 10}px` }}
            className="flex h-7 items-center"
          >
            <Spinner className="size-3.5 text-muted-foreground" />
          </div>
        ) : (
          childFolders.map((child) => (
            <MoveFolderRow
              key={child.id}
              folder={child}
              depth={depth + 1}
              ancestorIds={[...ancestorIds, folder.id]}
              movingNode={movingNode}
              filter={filter}
              selectedParentId={selectedParentId}
              onSelect={onSelect}
            />
          ))
        )
      ) : null}
    </div>
  );
}
