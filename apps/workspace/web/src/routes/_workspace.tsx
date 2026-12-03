import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Outlet, useChildMatches } from "@tanstack/react-router";
import { sessionQueryOptions } from "../features/auth";
import { nodeQueryOptions } from "../features/nodes";
import { useSkillDraftMessages } from "../features/skill-drafts/messages";
import { ModeOnboarding, WorkspaceLayout } from "../modes/registry";
import { useI18n } from "../shared/i18n";
import { useUiMode } from "../shared/ui-mode";
import { resolveWorkspaceShellProps } from "./-workspace-shell-props";

export const Route = createFileRoute("/_workspace")({
  component: WorkspaceRouteLayout,
});

function WorkspaceRouteLayout() {
  const childMatches = useChildMatches();
  const child = childMatches.at(-1);
  const { mode, needsOnboarding } = useUiMode();
  const { t } = useI18n();
  const skillDraftMessages = useSkillDraftMessages();
  const session = useQuery(sessionQueryOptions);

  const nodeId =
    child?.routeId === "/_workspace/nodes/$nodeId" && typeof child.params.nodeId === "string"
      ? child.params.nodeId
      : undefined;
  const nodeQuery = useQuery({
    ...nodeQueryOptions(nodeId ?? ""),
    enabled: nodeId !== undefined,
  });

  if (child && (child.status === "notFound" || child.status === "error")) {
    return <Outlet />;
  }
  if (child?.routeId === "/_workspace/home" && needsOnboarding) {
    return <ModeOnboarding />;
  }

  const shellProps = resolveWorkspaceShellProps({
    match: child
      ? {
          routeId: child.routeId,
          params: child.params as Readonly<Record<string, unknown>>,
          search: child.search as Readonly<Record<string, unknown>>,
        }
      : undefined,
    mode,
    authenticated: session.data?.authenticated === true,
    nodeDetail: nodeId !== undefined ? nodeQuery.data : undefined,
    skillDraftTitle: skillDraftMessages.title,
    t,
  });

  return (
    <WorkspaceLayout {...shellProps}>
      <Outlet />
    </WorkspaceLayout>
  );
}
