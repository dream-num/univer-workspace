import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, ArrowUpDown, FolderUp, Search, Upload, X } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { useNodeEditDialog } from "./node-edit-dialog";
import {
  displayNodeName,
  filterNodes,
  isHtmlViewNode,
  sortNodes,
  type NodeFilter,
  type NodeSort,
} from "./filter-nodes";
import type { components } from "../../../../generated/http/schema.js";
import { NodeIcon } from "./node-icon";
import { CreateNodeDropdown } from "./create-node-dropdown";
import { NodeActionsMenu } from "./node-actions-menu";
import { nodeParentRow } from "./node-parent-row";
import { useImportDocument, useUploadBlob } from "./nodes.commands";
import { isImportableDocument } from "./node-transfers";
import { useI18n } from "../../shared/i18n";
import { formatRelativeDate } from "../../shared/format-relative-date";
import {
  Badge,
  Breadcrumb,
  Button,
  Empty,
  Input,
  Select,
  toast,
} from "../../shared/ui";
import { cn } from "../../shared/utils/cn";

type NodePage = components["schemas"]["NodePage"];
type Node = NodePage["nodes"][number];

const nodeGrid =
  "grid items-center gap-5 grid-cols-[minmax(280px,1fr)_120px_170px_40px] max-[980px]:grid-cols-[minmax(220px,1fr)_150px_40px] max-[720px]:grid-cols-[minmax(160px,1fr)_40px] max-[720px]:gap-3";

/** The compact layout drops the access column and shows denser rows. */
const compactNodeGrid =
  "grid items-center gap-5 grid-cols-[minmax(280px,1fr)_180px_40px] max-[720px]:grid-cols-[minmax(160px,1fr)_40px] max-[720px]:gap-3";

/** Growing layouts embed the browser in a naturally growing card instead of a fixed-height pane. */
export function NodeBrowser(props: {
  readonly page: NodePage;
  readonly canCreateAtRoot?: boolean;
  readonly actions?: ReactNode;
  readonly searchQuery?: string;
  /** Renders the search box in the toolbar when provided. */
  readonly onSearchChange?: (value: string) => void;
  /** Clears a search controlled by the page header without adding a card search box. */
  readonly onClearSearch?: () => void;
  readonly searchPlaceholder?: string;
  readonly showParentRow?: boolean;
  /** Display name of the Space for the parent row; defaults to the API name. */
  readonly spaceName?: string | undefined;
  /** Hides the access column and tightens rows for the compact layout. */
  readonly compact?: boolean;
  readonly className?: string;
}) {
  const edit = useNodeEditDialog();
  const [typeFilter, setTypeFilter] = useState<NodeFilter>("all");
  const [sort, setSort] = useState<NodeSort>("modified-desc");
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const { language, t } = useI18n();
  const parentNodeId = props.page.parentNode?.id ?? null;
  const canCreate =
    props.page.parentNode?.capabilities.createChildren ??
    props.canCreateAtRoot ??
    false;

  const uploadBlob = useUploadBlob({
    noWritableSpace: t("noWritableSpace"),
    failed: t("fileUploadFailed"),
    readResponseError: true,
  });
  const importDocument = useImportDocument({
    noWritableSpace: t("noWritableSpace"),
    failed: t("fileImportFailed"),
    requireUnitId: true,
  });

  const normalizedSearch = (props.searchQuery ?? "").trim().toLocaleLowerCase();
  const nodeGridClass = props.compact ? compactNodeGrid : nodeGrid;
  const rowHeightClass = props.compact ? "min-h-10 max-[720px]:min-h-12" : "min-h-13.5";
  const searchLabel = props.searchPlaceholder ?? t("searchNodes");
  const parentRow = props.showParentRow ? nodeParentRow(props.page, props.spaceName) : undefined;
  const filteredNodes = filterNodes(props.page.nodes, typeFilter, normalizedSearch);
  const visibleNodes = props.compact ? filteredNodes : sortNodes(filteredNodes, sort, language);
  const itemCount =
    typeFilter !== "all" || normalizedSearch
      ? t("filteredItemsCount", { count: visibleNodes.length, total: props.page.nodes.length })
      : t("itemsCount", { count: props.page.nodes.length });
  const filtering = typeFilter !== "all" || Boolean(normalizedSearch);
  const compact = props.compact === true;
  const rowClass = compact
    ? "group relative border-t border-border px-4 text-muted-foreground transition-colors first:border-t-0 focus-within:z-10"
    : "group relative rounded-lg px-3 text-muted-foreground transition-colors max-[720px]:px-2.5 focus-within:z-10";
  const rowHoverClass = compact
    ? "hover:bg-accent data-popup-open:bg-accent"
    : "hover:bg-muted/70 data-popup-open:bg-muted/70";
  const rowLinkClass = cn(
    "absolute inset-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
    compact ? "focus-visible:ring-inset" : "rounded-lg",
  );
  const canClearFilters =
    typeFilter !== "all" ||
    Boolean(normalizedSearch && (props.onClearSearch || props.onSearchChange));

  const typeOptions: readonly { readonly label: string; readonly value: NodeFilter }[] = [
    { label: t("allTypes"), value: "all" },
    { label: t("group"), value: "group" },
    { label: t("doc"), value: "doc" },
    { label: t("sheet"), value: "sheet" },
    { label: t("slide"), value: "slide" },
    { label: t("board"), value: "board" },
    { label: t("base"), value: "base" },
    { label: t("htmlApp"), value: "html" },
    { label: t("file"), value: "blob" },
  ];

  const toggleNameSort = () => {
    setSort((current) => (current === "name-asc" ? "name-desc" : "name-asc"));
  };

  const toggleModifiedSort = () => {
    setSort((current) => (current === "modified-desc" ? "modified-asc" : "modified-desc"));
  };

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (compact || !canCreate || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (compact || !canCreate || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (compact || !canCreate) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (compact || !canCreate) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length === 0) return;
    for (const file of files) {
      if (isImportableDocument(file.name)) {
        importDocument.mutate(
          { spaceId: props.page.space.id, parentNodeId, file },
          {
            onSuccess: () => toast.success(t("fileImported")),
            onError: (error) =>
              toast.error(error instanceof Error ? error.message : t("fileImportFailed")),
          },
        );
      } else {
        uploadBlob.mutate(
          { spaceId: props.page.space.id, parentNodeId, file },
          {
            onSuccess: () => toast.success(t("fileUploaded")),
            onError: (error) =>
              toast.error(error instanceof Error ? error.message : t("fileUploadFailed")),
          },
        );
      }
    }
  };

  const spaceRootLabel =
    props.page.space.type === "personal" ? t("personalSpace") : props.page.space.name;

  const folderBreadcrumb =
    parentNodeId && !props.showParentRow ? (
      <Breadcrumb
        items={[
          ...(props.page.navigationRootNodeId === null
            ? [
                {
                  label: spaceRootLabel,
                  link: (
                    <Link to="/spaces/$spaceId" params={{ spaceId: props.page.space.id }}>
                      {spaceRootLabel}
                    </Link>
                  ),
                },
              ]
            : []),
          ...props.page.breadcrumbs.map((item, index) => ({
            label: item.name,
            link:
              index === props.page.breadcrumbs.length - 1
                ? undefined
                : (
                    <Link to="/nodes/$nodeId" params={{ nodeId: item.id }}>
                      {item.name}
                    </Link>
                  ),
          })),
        ]}
      />
    ) : null;

  return (
    <>
      <div
        className={cn(
          compact ? "grid gap-3" : "relative flex h-full min-h-0 flex-col",
          props.className,
        )}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {dragActive ? (
          <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-xl border-2 border-dashed border-brand-500 bg-brand-50/85 backdrop-blur-[1px]">
            <div className="flex flex-col items-center gap-2 text-brand-700">
              <Upload className="size-6" aria-hidden="true" />
              <span className="text-sm font-medium">{t("dropFilesToUpload")}</span>
            </div>
          </div>
        ) : null}

        {/* Folder breadcrumb bar (clean separate row so it never collides with search/filter controls) */}
        {!compact && folderBreadcrumb ? (
          <div className="flex shrink-0 items-center border-b border-border/70 bg-surface/25 px-6 py-2 max-[720px]:px-4">
            {folderBreadcrumb}
          </div>
        ) : null}

        {/* Toolbar */}
        <div
          className={cn(
            "flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2",
            !compact && "min-h-13 border-b border-border px-6 py-2.5 max-[720px]:px-4",
          )}
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-2">
            {compact ? folderBreadcrumb : null}

            {props.onSearchChange ? (
              <div className={cn("relative w-full min-w-40", compact ? "max-w-xs" : "max-w-64")}>
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-subtle-foreground"
                  aria-hidden="true"
                />
                <Input
                  aria-label={searchLabel}
                  className={cn("pr-8 pl-8.5 text-sm", compact ? "h-8" : "h-8.5")}
                  placeholder={searchLabel}
                  value={props.searchQuery ?? ""}
                  onChange={(event) => props.onSearchChange?.(event.target.value)}
                />
                {normalizedSearch ? (
                  <button
                    type="button"
                    aria-label={t("clearSearch")}
                    className="absolute top-1/2 right-2 grid size-5 -translate-y-1/2 cursor-pointer place-items-center rounded text-subtle-foreground hover:bg-accent hover:text-foreground"
                    onClick={() => props.onSearchChange?.("")}
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            ) : null}

            {!compact ? (
              <Select<NodeFilter>
                size="sm"
                className="w-32"
                aria-label={t("allTypes")}
                value={typeFilter}
                options={typeOptions}
                onValueChange={setTypeFilter}
              />
            ) : null}

            <p className={cn("m-0 text-xs text-muted-foreground tnum", compact && !filtering && "hidden")}>
              {itemCount}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {props.actions}
            {canCreate ? (
              <CreateNodeDropdown
                spaceId={props.page.space.id}
                parentNodeId={parentNodeId}
                variant={compact ? "secondary" : "primary"}
              />
            ) : null}
          </div>
        </div>

        {/* File list */}
        <div
          className={cn(
            compact ? "overflow-hidden rounded-md border border-border bg-background" : "contents",
          )}
        >
          {props.page.nodes.length === 0 ? (
            <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-6">
              <Empty
                title={t("groupEmpty")}
                description={canCreate && !compact ? t("emptyFolderHint") : undefined}
              >
                {canCreate && !compact ? (
                  <div className="mt-4">
                    <CreateNodeDropdown
                      spaceId={props.page.space.id}
                      parentNodeId={parentNodeId}
                      variant="primary"
                    />
                  </div>
                ) : null}
              </Empty>
            </div>
          ) : (
            <>
              <div
                className={cn(
                  nodeGridClass,
                  "shrink-0 border-b border-border text-[12px] font-medium text-muted-foreground",
                  compact ? "h-10 bg-surface px-4" : "h-10 bg-surface/40 px-6 max-[720px]:px-4",
                )}
              >
                {compact ? (
                  <Select<NodeFilter>
                    borderless
                    aria-label={t("allTypes")}
                    className="-ml-2 w-max max-w-full justify-self-start"
                    value={typeFilter}
                    options={typeOptions}
                    onValueChange={setTypeFilter}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={toggleNameSort}
                    className="group/col inline-flex w-max cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {t("name")}
                    {sort === "name-asc" ? (
                      <ArrowUp className="size-3 text-foreground" aria-hidden="true" />
                    ) : sort === "name-desc" ? (
                      <ArrowDown className="size-3 text-foreground" aria-hidden="true" />
                    ) : (
                      <ArrowUpDown
                        className="size-3 opacity-0 transition-opacity group-hover/col:opacity-60"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                )}
                {props.compact ? null : (
                  <span className="max-[980px]:hidden">{t("access")}</span>
                )}
                {compact ? (
                  <span className="max-[720px]:hidden">{t("lastModified")}</span>
                ) : (
                  <button
                    type="button"
                    onClick={toggleModifiedSort}
                    className="group/col inline-flex w-max cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground max-[720px]:hidden"
                  >
                    {t("lastModified")}
                    {sort === "modified-desc" ? (
                      <ArrowDown className="size-3 text-foreground" aria-hidden="true" />
                    ) : sort === "modified-asc" ? (
                      <ArrowUp className="size-3 text-foreground" aria-hidden="true" />
                    ) : (
                      <ArrowUpDown
                        className="size-3 opacity-0 transition-opacity group-hover/col:opacity-60"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                )}
                <span aria-hidden="true" />
              </div>
              <div className={cn(!compact && "min-h-0 flex-1 overflow-y-auto px-3 py-2 max-[720px]:px-1.5")}>
                {parentRow ? (
                  <div
                    className={cn(
                      nodeGridClass,
                      rowHeightClass,
                      rowClass,
                      compact ? "hover:bg-accent" : "hover:bg-muted/70",
                    )}
                  >
                    <Link
                      {...(parentRow.nodeId === undefined
                        ? {
                            to: "/spaces/$spaceId",
                            params: { spaceId: props.page.space.id },
                            search: {},
                          }
                        : {
                            to: "/nodes/$nodeId",
                            params: { nodeId: parentRow.nodeId },
                          })}
                      aria-label={t("repositoryGoToParent", { name: parentRow.label })}
                      className={rowLinkClass}
                    />
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="grid size-5 shrink-0 place-items-center">
                        <FolderUp className="size-4" aria-hidden="true" />
                      </span>
                      <span className="truncate text-sm font-medium text-foreground">..</span>
                    </div>
                    {props.compact ? null : (
                      <span aria-hidden="true" className="max-[980px]:hidden" />
                    )}
                    <span className="text-sm max-[720px]:hidden">{t("parentDirectory")}</span>
                    <span aria-hidden="true" />
                  </div>
                ) : null}
                {visibleNodes.length === 0 ? (
                  <Empty className="mt-16" title={t("noMatchingNodes")}>
                    {canClearFilters ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="mt-3"
                        onClick={() => {
                          setTypeFilter("all");
                          if (props.onClearSearch) props.onClearSearch();
                          else props.onSearchChange?.("");
                        }}
                      >
                        {t("clearFilters")}
                      </Button>
                    ) : null}
                  </Empty>
                ) : (
                  visibleNodes.map((node) => {
                    const htmlApp = isHtmlViewNode(node);
                    const label = displayNodeName(node);
                    const roleText = accessRoleLabel(node.accessRole, t);
                    const relativeTime = formatRelativeDate(node.updatedAt, language);
                    return (
                      <NodeActionsMenu
                        key={node.id}
                        node={node}
                        onEdit={() => edit.onEdit(node)}
                      >
                        {(actions) => (
                          <div
                            className={cn(
                              nodeGridClass,
                              rowHeightClass,
                              rowClass,
                              rowHoverClass,
                            )}
                          >
                            <Link
                              to="/nodes/$nodeId"
                              params={{ nodeId: node.id }}
                              aria-label={label}
                              className={rowLinkClass}
                            />
                            <div className="flex min-w-0 items-center gap-3">
                              <NodeIcon
                                name={node.name}
                                kind={node.resource ? "resource" : "group"}
                                resourceKind={node.resource?.kind}
                                unitType={
                                  node.resource?.kind === "univer"
                                    ? node.resource.unitType
                                    : null
                                }
                                mediaType={
                                  node.resource?.kind === "blob"
                                    ? node.resource.mediaType
                                    : null
                                }
                                variant="list"
                              />
                              <div className="grid min-w-0 gap-0.5">
                                <span className="flex min-w-0 items-center gap-2">
                                  <span
                                    className={cn(
                                      "truncate text-sm text-foreground",
                                      compact ? "font-normal group-hover:underline" : "font-medium",
                                    )}
                                    title={node.name}
                                  >
                                    {label}
                                  </span>
                                  {htmlApp ? (
                                    <Badge variant="outline" className="shrink-0 text-[11px]">
                                      {t("htmlApp")}
                                    </Badge>
                                  ) : null}
                                </span>
                                {!compact ? (
                                  <span className="hidden truncate text-xs text-subtle-foreground max-[720px]:block">
                                    {roleText} · {relativeTime}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            {props.compact ? null : (
                              <span className="truncate text-sm max-[980px]:hidden">
                                {roleText}
                              </span>
                            )}
                            <time
                              className="truncate text-sm max-[720px]:hidden"
                              dateTime={node.updatedAt}
                              title={new Date(node.updatedAt).toLocaleString(language)}
                            >
                              {relativeTime}
                            </time>
                            <div className="relative z-10 flex items-center justify-end opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-[720px]:opacity-100">
                              {actions}
                            </div>
                          </div>
                        )}
                      </NodeActionsMenu>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {edit.dialog}
    </>
  );
}

function accessRoleLabel(
  role: Node["accessRole"],
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (role === "owner") return t("accessOwner");
  if (role === "admin") return t("accessAdmin");
  if (role === "editor") return t("accessEditor");
  return t("accessViewer");
}
