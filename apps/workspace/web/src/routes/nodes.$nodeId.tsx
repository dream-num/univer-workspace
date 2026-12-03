import { preloadActiveModePage, useModeDefinition } from "../modes/registry";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useState } from "react";
import type { IMember } from "@univerjs/protocol";
import {
  invalidateProductLists,
  ResourceActions,
  ResourceUnavailablePage,
  isResourceUnavailableError,
  nodeChildrenQueryOptions,
  nodeQueryOptions,
} from "../features/nodes";
import { anonymousUser, redirectToLogin, sessionQueryOptions } from "../features/auth";
import { resourceOpenQueryOptions } from "../features/resources";
import { mySpacesQueryOptions, spaceQueryOptions } from "../features/spaces";
import { WorkspaceLayout } from "./-workspace-layout";
import { SaveMyVersionButton, useFinishPendingCopy } from "../features/nodes/remix";
import { api } from "../shared/api/client";
import { Spinner } from "../shared/ui";
import { parseResourceView } from "../features/resource-view/resource-view";

const ResourceEditor = lazy(() =>
  import("../features/editor").then((module) => ({ default: module.ResourceEditor })),
);
const BlobPreview = lazy(() =>
  import("../features/blobs").then((module) => ({ default: module.BlobPreview })),
);
export const Route = createFileRoute("/nodes/$nodeId")({
  validateSearch: (search: Readonly<Record<string, unknown>>): { unit?: string; view?: "immersive" | undefined; copy?: string } => ({
    ...(parseResourceView(search.view) ? { view: "immersive" as const } : {}),
    ...(typeof search.unit === "string" && search.unit ? { unit: search.unit } : {}),
    ...(typeof search.copy === "string" && search.copy ? { copy: search.copy } : {}),
  }),
  loaderDeps: ({ search }) => ({ unit: search.unit }),
  loader: async ({ context, deps, params, location }) => {
    const session = await context.queryClient.ensureQueryData(sessionQueryOptions);
    if (deps.unit) {
      const { data } = await api.GET("/api/unit-resources/{unitId}", {
        params: { path: { unitId: deps.unit } },
      });
      if (data) {
        await invalidateProductLists(context.queryClient);
        throw redirect({
          to: "/nodes/$nodeId",
          params: { nodeId: data.node.id },
          search: {
            view: parseResourceView(new URLSearchParams(location.searchStr).get("view")),
          },
          replace: true,
        });
      }
    }
    try {
      const [, result] = await Promise.all([
        session.authenticated ? context.queryClient.ensureQueryData(mySpacesQueryOptions) : undefined,
        context.queryClient.ensureQueryData(nodeQueryOptions(params.nodeId)),
      ]);
      const prefetchSpace =
        session.authenticated && result.space?.id
          ? context.queryClient.ensureQueryData(spaceQueryOptions(result.space.id)).catch((error) => {
              // A shared node can be accessible without access to its containing Space.
              if (isResourceUnavailableError(error)) return undefined;
              throw error;
            })
          : undefined;
      if (result.node.resource) {
        await Promise.all([
          prefetchSpace,
          context.queryClient.ensureQueryData(resourceOpenQueryOptions(result.node.resource.id)),
        ]);
      } else {
        await Promise.all([
          prefetchSpace,
          result.node.capabilities.browseChildren
            ? context.queryClient.ensureQueryData(nodeChildrenQueryOptions(params.nodeId))
            : undefined,
          preloadActiveModePage("folder"),
        ]);
      }
    } catch (error) {
      if (isResourceUnavailableError(error)) {
        if (!session.authenticated) redirectToLogin(location.href);
        throw notFound();
      }
      throw error;
    }
  },
  notFoundComponent: ResourceUnavailablePage,
  component: NodePage,
});

function NodePage() {
  const { nodeId } = Route.useParams();
  const { view, copy } = Route.useSearch();
  const query = useQuery(nodeQueryOptions(nodeId));
  const resourceId = query.data?.node.resource?.id;
  const resourceQuery = useQuery({
    ...resourceOpenQueryOptions(resourceId ?? ""),
    enabled: resourceId !== undefined,
  });
  const session = useQuery(sessionQueryOptions);
  useFinishPendingCopy(nodeId, session.data?.authenticated === true, copy);
  const mode = useModeDefinition();
  const { pages } = mode;
  const [folderSearch, setFolderSearch] = useState({ mode, value: "" });
  // 目录与文件共用此路由：跨 Node 导航保留搜索，切换 mode 时清空。
  if (folderSearch.mode !== mode) setFolderSearch({ mode, value: "" });
  const [htmlActionsContainer, setHtmlActionsContainer] = useState<HTMLSpanElement | null>(null);
  const [collaboration, setCollaboration] = useState<{
    nodeId: string;
    members: readonly IMember[];
  }>({ nodeId, members: [] });
  // The shell survives navigation; presence belongs only to the current Node.
  if (collaboration.nodeId !== nodeId) {
    setCollaboration({ nodeId, members: [] });
  }
  const onCollaboratorsChange = useCallback(
    (members: readonly IMember[]) => {
      setCollaboration((current) => (current.nodeId === nodeId ? { nodeId, members } : current));
    },
    [nodeId],
  );

  if (!query.data || !session.data) return null;
  const node = query.data.node;
  const resource = resourceQuery.data?.resource;
  const user = session.data.authenticated ? session.data.user : anonymousUser;
  const selectedNodePath = [...query.data.breadcrumbs.map((item) => item.id), node.id];
  // `/nodes/{id}` already returns the full ancestor chain, including this Node;
  // the shell drops a trailing crumb that repeats the page title.
  const repositoryBreadcrumbs = query.data.breadcrumbs.map((item) => ({
    label: item.name,
    nodeId: item.id,
  }));
  const isEditing = session.data.authenticated && resource?.kind === "univer" && resource.editorMode === "edit";

  if (node.resource === null) {
    return (
      <pages.folder
        detail={query.data}
        searchQuery={folderSearch.value}
        onSearchChange={(value) => setFolderSearch({ mode, value })}
        username={session.data.authenticated ? session.data.user.username : undefined}
      />
    );
  }
  // Resource content and header controls reset when their identity changes.
  return (
    <WorkspaceLayout
      immersive={node.resource !== null && view === "immersive"}
      selectedSpaceId={query.data.space.id}
      repositoryBreadcrumbs={repositoryBreadcrumbs}
      selectedNodeId={node.id}
      selectedNodePath={selectedNodePath}
      contentMode="editor"
      headerTitle={node.name}
      headerActions={
        node.resource && resource ? (
          <ResourceActions
            key={node.id}
            node={node}
            resource={resource}
            authenticated={session.data.authenticated}
            currentUserId={user.id}
            collaborators={collaboration.members}
            htmlActionsRef={setHtmlActionsContainer}
          />
        ) : undefined
      }
    >
      {resource ? (
        <section key={resource.id} className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background">
          <Suspense
            fallback={
              <div className="grid h-full flex-1 place-items-center">
                <Spinner className="size-6 text-brand-600" />
              </div>
            }
          >
            {resource.kind === "blob" ? (
              <BlobPreview
                resource={resource}
                immersive={view === "immersive"}
                actionsContainer={htmlActionsContainer}
                trialAction={<SaveMyVersionButton nodeId={node.id} />}
              />
            ) : (
              <ResourceEditor
                unitId={resource.unitId}
                unitType={resource.unitType}
                user={user}
                readOnly={!isEditing}
                editableDocEmbeds={isEditing}
                onCollaboratorsChange={onCollaboratorsChange}
              />
            )}
          </Suspense>
        </section>
      ) : null}
    </WorkspaceLayout>
  );
}
