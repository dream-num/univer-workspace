import type { QueryClient } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  useMatches,
} from "@tanstack/react-router";
import { WorkspaceShellHost } from "../modes/workspace-layout";
import { useUiMode } from "../shared/ui-mode";

const WORKSPACE_SHELL_ROUTE_IDS: ReadonlySet<string> = new Set([
  "/home",
  "/issues",
  "/recent",
  "/repositories",
  "/worktrees",
  "/agents/$sessionId",
  "/drafts/skills/$draftId",
  "/nodes/$nodeId",
  "/spaces/$spaceId",
  "/spaces_/$spaceId/agents",
  "/spaces_/$spaceId/members",
  "/spaces_/$spaceId/settings",
  "/spaces_/$spaceId/trash",
  "/spaces_/$spaceId/issues/",
  "/spaces_/$spaceId/issues/$number",
  "/spaces_/$spaceId/issues/labels",
  "/spaces_/$spaceId/issues/new",
  "/spaces_/$spaceId/pulls/$number",
]);

function RootComponent() {
  const matches = useMatches();
  const { needsOnboarding } = useUiMode();
  const leaf = matches.at(-1);
  const hasWorkspaceShell = Boolean(
    leaf &&
    leaf.status === "success" &&
    WORKSPACE_SHELL_ROUTE_IDS.has(leaf.routeId) &&
    !(leaf.routeId === "/home" && needsOnboarding),
  );
  return (
    <WorkspaceShellHost active={hasWorkspaceShell}>
      <Outlet />
    </WorkspaceShellHost>
  );
}

export const Route = createRootRouteWithContext<{
  readonly queryClient: QueryClient;
}>()({
  component: RootComponent,
});
