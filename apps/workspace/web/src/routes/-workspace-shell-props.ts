import type { components } from "../../../generated/http/schema.js";
import type { RepositoryTab, SpacePageView, WorkspaceShellProps } from "../modes/registry";
import type { MessageKey } from "../shared/i18n";

export type WorkspaceShellMeta = Omit<WorkspaceShellProps, "children">;

export interface ActiveWorkspaceMatch {
  readonly routeId: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly search: Readonly<Record<string, unknown>>;
}

export function resolveWorkspaceShellProps(input: {
  readonly match: ActiveWorkspaceMatch | undefined;
  readonly mode: string;
  readonly authenticated: boolean;
  readonly nodeDetail?: components["schemas"]["NodeResponse"] | undefined;
  readonly skillDraftTitle: string;
  readonly t: (key: MessageKey) => string;
}): WorkspaceShellMeta {
  const { match, mode, authenticated, nodeDetail, skillDraftTitle, t } = input;
  if (!match) return {};
  const { routeId, params, search } = match;
  const spaceId = readString(params.spaceId) ?? readString(search.spaceId);

  switch (routeId) {
    case "/_workspace/home":
      return {
        selectedView: "home",
        repositoryView: "home",
        headerTitle: t("home"),
      };
    case "/_workspace/issues":
      return {
        repositoryView: "issues",
        headerTitle: t("issues"),
      };
    case "/_workspace/recent":
      return {
        repositoryView: "recent",
        headerTitle: t("recent"),
      };
    case "/_workspace/repositories":
      return {
        repositoryView: "repositories",
        headerTitle: t("allSpaces"),
      };
    case "/_workspace/worktrees": {
      const worktree = readString(search.worktree);
      const unit = readString(search.unit);
      const section = readString(search.section) ?? (unit ? "files" : "overview");
      if (spaceId) {
        return {
          selectedSpaceId: spaceId,
          selectedView: "worktrees",
          repositoryTab: "prs",
          contentMode: worktree && section === "files" ? "editor" : "default",
        };
      }
      return {
        selectedView: "worktrees",
        repositoryView: "worktrees",
        ...(mode === "repository" ? { headerTitle: t("repositoryPullRequests") } : {}),
      };
    }
    case "/_workspace/spaces_/$spaceId/pulls/$number": {
      const unit = readString(search.unit);
      const section = readString(search.section) ?? (unit ? "files" : "overview");
      return {
        ...(spaceId ? { selectedSpaceId: spaceId } : {}),
        selectedView: "worktrees",
        repositoryTab: "prs",
        contentMode: section === "files" ? "editor" : "default",
      };
    }
    case "/_workspace/nodes/$nodeId": {
      if (!nodeDetail) return {};
      const { node, breadcrumbs, space } = nodeDetail;
      const isDocument = node.resource !== null;
      const repositoryBreadcrumbs = breadcrumbs.map((item) => ({
        label: item.name,
        nodeId: item.id,
      }));
      return {
        selectedSpaceId: space.id,
        selectedNodeId: node.id,
        selectedNodePath: [...breadcrumbs.map((item) => item.id), node.id],
        repositoryBreadcrumbs,
        contentMode: isDocument ? "editor" : "default",
        immersive: isDocument && search.view === "immersive",
        ...(isDocument ? {} : { repositoryTab: "files" as const }),
        headerTitle: node.name,
      };
    }
    case "/_workspace/spaces/$spaceId": {
      const view = readSpaceView(search.view) ?? "files";
      return {
        ...(spaceId ? { selectedSpaceId: spaceId } : {}),
        ...(authenticated ? { repositoryTab: view as RepositoryTab } : {}),
      };
    }
    case "/_workspace/spaces_/$spaceId/agents":
      return {
        ...(spaceId ? { selectedSpaceId: spaceId, repositoryTab: "agents" as const } : {}),
        headerTitle: t("agents"),
      };
    case "/_workspace/agents/$sessionId":
      return {
        repositoryView: "agents",
        headerTitle: t("agents"),
      };
    case "/_workspace/drafts/skills/$draftId":
      return {
        repositoryView: "agents",
        headerTitle: skillDraftTitle,
      };
    case "/_workspace/spaces_/$spaceId/members":
      return {
        ...(spaceId
          ? {
              selectedSpaceId: spaceId,
              repositoryTab: "settings" as const,
              repositoryBreadcrumbs: [
                { label: t("spaceSettings"), settingsSpaceId: spaceId },
                { label: t("members") },
              ],
            }
          : {}),
        selectedView: "members",
        ...(mode === "wiki" ? {} : { headerTitle: t("members") }),
      };
    case "/_workspace/spaces_/$spaceId/settings":
      return {
        ...(spaceId
          ? {
              selectedSpaceId: spaceId,
              repositoryTab: "settings" as const,
              repositoryBreadcrumbs: [{ label: t("spaceSettings"), settingsSpaceId: spaceId }],
            }
          : {}),
        ...(mode === "wiki" ? {} : { headerTitle: t("settingsGeneral") }),
      };
    case "/_workspace/spaces_/$spaceId/trash":
      return {
        ...(spaceId
          ? {
              selectedSpaceId: spaceId,
              repositoryTab: "settings" as const,
              repositoryBreadcrumbs: [
                { label: t("spaceSettings"), settingsSpaceId: spaceId },
                { label: t("trash") },
              ],
            }
          : {}),
        selectedView: "trash",
        headerTitle: t("trash"),
      };
    case "/_workspace/spaces_/$spaceId/issues/":
      return {
        ...(spaceId ? { selectedSpaceId: spaceId, repositoryTab: "issues" as const } : {}),
        headerTitle: t("issues"),
      };
    case "/_workspace/spaces_/$spaceId/issues/$number": {
      const number = readString(params.number);
      const crumb = number ? `#${number}` : undefined;
      return {
        ...(spaceId
          ? {
              selectedSpaceId: spaceId,
              repositoryTab: "issues" as const,
              repositoryBreadcrumbs: crumb ? [{ label: t("issues"), issuesSpaceId: spaceId }] : [],
            }
          : {}),
        headerTitle:
          mode === "wiki" && crumb ? `${t("issues")} · ${crumb}` : (crumb ?? t("issues")),
      };
    }
    case "/_workspace/spaces_/$spaceId/issues/labels":
      return {
        ...(spaceId
          ? {
              selectedSpaceId: spaceId,
              repositoryTab: "issues" as const,
              repositoryBreadcrumbs: [{ label: t("issues"), issuesSpaceId: spaceId }],
            }
          : {}),
        headerTitle:
          mode === "wiki" ? `${t("issues")} · ${t("issueLabels")}` : t("issueLabels"),
      };
    case "/_workspace/spaces_/$spaceId/issues/new":
      return {
        ...(spaceId
          ? {
              selectedSpaceId: spaceId,
              repositoryTab: "issues" as const,
              repositoryBreadcrumbs: [{ label: t("issues"), issuesSpaceId: spaceId }],
            }
          : {}),
        headerTitle: mode === "wiki" ? `${t("issues")} · ${t("issueNew")}` : t("issueNew"),
      };
    default:
      return {};
  }
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readSpaceView(value: unknown): SpacePageView | undefined {
  return value === "files" || value === "prs" || value === "apps" ? value : undefined;
}
