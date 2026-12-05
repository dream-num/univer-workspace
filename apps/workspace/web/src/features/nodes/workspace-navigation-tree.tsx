import {
  WorkspaceFileBrowser,
  type WorkspaceFileBrowserDataSource,
  type WorkspaceFileGrant,
  type WorkspaceFileLinkSharing,
  type WorkspaceFileNode,
  type WorkspaceFileSpace,
  type WorkspaceFileUser,
} from "@univerjs/univer-workspace-file-browser";
import { isCancelledError, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { Ellipsis, FolderOpen, Settings, Users } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { components } from "../../../../generated/http/schema.js";
import { api } from "../../shared/api/client";
import { apiError } from "../../shared/api/errors";
import {
  Button,
  MenuContent,
  MenuItem,
  MenuRoot,
  MenuTrigger,
  Tooltip,
} from "../../shared/ui";
import { useSetNodeGrant, useRemoveNodeGrant, useSetLinkSharing } from "../permissions/permissions.commands";
import { useI18n } from "../../shared/i18n";
import { useCreateTeamSpace } from "../spaces/spaces.commands";
import { useCreateFolder, useCreateUniverResource, useUploadBlob, useImportDocument, useUpdateNode, useTrashNode } from "./nodes.commands";
import { isImportableDocument } from "./node-transfers";
import { nodeChildrenQueryOptions, spaceNodesQueryOptions } from "./nodes.queries";

type Space = components["schemas"]["SpaceView"];
type Node = components["schemas"]["NodeSummary"];

export function WorkspaceNavigationTree(props: {
  readonly personalSpace?: Space | undefined;
  readonly teamSpaces: readonly Space[];
  readonly selectedSpaceId?: string | undefined;
  readonly selectedNodeId?: string | undefined;
  readonly selectedNodePath?: readonly string[] | undefined;
  readonly storageScope: string;
}) {
  const { language, t } = useI18n();
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { mutateAsync: createTeamSpace } = useCreateTeamSpace();
  const { mutateAsync: createFolder } = useCreateFolder(t("noWritableSpace"));
  const { mutateAsync: createResource } = useCreateUniverResource(language, {
    noWritableSpace: t("noWritableSpace"), failed: t("resourceCreationFailed"), continuing: t("resourceCreationContinuing"),
  });
  const { mutateAsync: uploadBlob } = useUploadBlob({
    noWritableSpace: t("noWritableSpace"), failed: "File upload failed.", readResponseError: false,
  });
  const { mutateAsync: importDocument } = useImportDocument({
    noWritableSpace: t("noWritableSpace"), failed: "File import failed.", requireUnitId: false,
  });
  const { mutateAsync: updateNode } = useUpdateNode();
  const { mutateAsync: trashNode } = useTrashNode();
  const { mutateAsync: setGrant } = useSetNodeGrant();
  const { mutateAsync: removeGrant } = useRemoveNodeGrant();
  const { mutateAsync: setLinkSharing } = useSetLinkSharing();
  const spaces = useMemo(
    () =>
      [
        ...(props.personalSpace === undefined ? [] : [props.personalSpace]),
        ...props.teamSpaces,
      ].map(toWorkspaceFileSpace),
    [props.personalSpace, props.teamSpaces],
  );

  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let scheduled = false;
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "invalidate") return;
      if (event.query.queryKey[0] !== "nodes") return;
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        setRefreshKey((value) => value + 1);
      });
    });
  }, [queryClient]);

  const dataSource = useMemo<WorkspaceFileBrowserDataSource>(
    () => ({
      getCachedChildren({ spaceId, parentNodeId }) {
        const page =
          parentNodeId === null
            ? queryClient.getQueryData(spaceNodesQueryOptions(spaceId).queryKey)
            : queryClient.getQueryData(nodeChildrenQueryOptions(parentNodeId).queryKey);
        return page?.nodes.map(toWorkspaceFileNode);
      },
      async loadChildren({ spaceId, parentNodeId, signal }) {
        throwIfAborted(signal);
        const page =
          parentNodeId === null
            ? await fetchJoiningRefetch(() => queryClient.fetchQuery(spaceNodesQueryOptions(spaceId)), signal)
            : await fetchJoiningRefetch(() => queryClient.fetchQuery(nodeChildrenQueryOptions(parentNodeId)), signal);
        throwIfAborted(signal);
        return page.nodes.map(toWorkspaceFileNode);
      },
      async createTeamSpace(input) {
        const data = await createTeamSpace(input);
        return toWorkspaceFileSpace(data);
      },
      async createNode(input) {
        if (input.kind === "folder") {
          await createFolder({ spaceId: input.spaceId, parentNodeId: input.parentNodeId, name: input.name });
        } else {
          const nodeId = await createResource({
            spaceId: input.spaceId, parentNodeId: input.parentNodeId, name: input.name,
            unitType: input.kind, documentMode: input.documentMode,
          });
          await navigate({ to: "/nodes/$nodeId", params: { nodeId } });
        }
      },
      async uploadFile(input) {
        if (isImportableDocument(input.file.name)) await importDocument(input);
        else await uploadBlob(input);
      },
      async renameNode({ node, name }) {
        await updateNode({ nodeId: node.id, body: { name } });
      },
      async moveNode({ nodeId, parentNodeId }) {
        await updateNode({ nodeId, body: { parentNodeId } });
      },
      async trashNode({ node }) {
        await trashNode({
          nodeId: node.id,
          spaceId: node.spaceId,
          beforeInvalidate: async () => {
            if (router.matchRoute(
              { to: "/nodes/$nodeId", params: { nodeId: node.id } },
              { includeSearch: false },
            )) {
              await navigate({ to: "/home", replace: true });
            }
          },
        });
      },
      nodeUrl(node) {
        return new URL(`/nodes/${encodeURIComponent(node.id)}`, window.location.origin).toString();
      },
      sharing: {
        async loadGrants(nodeId) {
          const { data, error } = await api.GET("/api/nodes/{nodeId}/grants", {
            params: { path: { nodeId } },
          });
          if (error) throw apiError(error);
          return data.grants as readonly WorkspaceFileGrant[];
        },
        async searchUsers(query) {
          const { data, error } = await api.GET("/api/users/search", {
            params: { query: { query } },
          });
          if (error) throw apiError(error);
          return data.users as readonly WorkspaceFileUser[];
        },
        async loadLinkSharing(nodeId) {
          const { data, error } = await api.GET("/api/nodes/{nodeId}/link-sharing", {
            params: { path: { nodeId } },
          });
          if (error) throw apiError(error);
          return data as WorkspaceFileLinkSharing;
        },
        async setGrant(input) {
          await setGrant(input);
        },
        async removeGrant(input) {
          await removeGrant(input);
        },
        async setLinkSharing(input) {
          await setLinkSharing(input);
        },
      },
    }),
    [createTeamSpace, createFolder, createResource, uploadBlob, importDocument, updateNode, trashNode, setGrant, removeGrant, setLinkSharing, navigate, queryClient, router],
  );

  return (
    <WorkspaceFileBrowser
      spaces={spaces}
      dataSource={dataSource}
      storageScope={props.storageScope}
      locale={language}
      {...(props.selectedSpaceId === undefined ? {} : { selectedSpaceId: props.selectedSpaceId })}
      {...(props.selectedNodeId === undefined ? {} : { selectedNodeId: props.selectedNodeId })}
      {...(props.selectedNodePath === undefined ? {} : { selectedNodePath: props.selectedNodePath })}
      refreshKey={refreshKey}
      renderSpaceActions={(space) => {
        const showMembers = space.type === "team";
        const showSettings = space.capabilities.renameSpace;
        return (
          <MenuRoot>
            <Tooltip content={t("spaceActions")}>
              <MenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("spaceActions")}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <Ellipsis />
                  </Button>
                }
              />
            </Tooltip>
            <MenuContent align="end" sideOffset={4} className="w-48">
              <MenuItem
                onClick={() => {
                  void navigate({ to: "/spaces/$spaceId", params: { spaceId: space.id } });
                }}
              >
                <FolderOpen />
                {t("openSpaceFiles")}
              </MenuItem>
              {showMembers ? (
                <MenuItem
                  onClick={() => {
                    void navigate({ to: "/spaces/$spaceId/members", params: { spaceId: space.id } });
                  }}
                >
                  <Users />
                  {t("members")}
                </MenuItem>
              ) : null}
              {showSettings ? (
                <MenuItem
                  onClick={() => {
                    void navigate({ to: "/spaces/$spaceId/settings", params: { spaceId: space.id } });
                  }}
                >
                  <Settings />
                  {t("spaceSettings")}
                </MenuItem>
              ) : null}
            </MenuContent>
          </MenuRoot>
        );
      }}
      onOpenSpace={(space) => {
        void navigate({ to: "/spaces/$spaceId", params: { spaceId: space.id } });
      }}
      onOpenNode={(node) => {
        void navigate({ to: "/nodes/$nodeId", params: { nodeId: node.id } });
      }}
    />
  );
}

function toWorkspaceFileSpace(space: Space): WorkspaceFileSpace {
  return {
    id: space.id,
    type: space.type,
    name: space.name,
    publicRead: space.publicRead,
    accessRole: space.accessRole,
    capabilities: space.capabilities,
  };
}

function toWorkspaceFileNode(node: Node): WorkspaceFileNode {
  return {
    id: node.id,
    spaceId: node.spaceId,
    parentNodeId: node.parentNodeId,
    name: node.name,
    resource:
      node.resource === null
        ? null
        : node.resource.kind === "univer"
          ? { id: node.resource.id, kind: node.resource.kind, unitType: node.resource.unitType }
          : { id: node.resource.id, kind: node.resource.kind, mediaType: node.resource.mediaType },
    hasChildren: node.hasChildren,
    accessRole: node.accessRole,
    capabilities: node.capabilities,
  };
}

// An invalidation (for example from the change feed) cancels the shared in-flight fetch and
// starts a new one; join the new fetch instead of reporting the cancellation as a load failure.
async function fetchJoiningRefetch<T>(fetch: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (;;) {
    try {
      return await fetch();
    } catch (error) {
      if (!isCancelledError(error) || signal.aborted) throw error;
    }
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException("The request was aborted.", "AbortError");
}
