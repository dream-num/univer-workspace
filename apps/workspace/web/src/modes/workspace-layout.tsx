import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { components } from "../../../generated/http/schema.js";
import { sessionQueryOptions } from "../features/auth";
import { readHandoffClaim } from "../features/account/handoff-session";
import { nodeQueryOptions } from "../features/nodes/nodes.queries";
import { VisitorBar } from "./visitor-bar";
import { useModeDefinition } from "./registry";
import type { WorkspaceShellProps as WorkspaceLayoutProps } from "./shell.types";
import {
  WorkspaceHeaderActionsSlot,
  WorkspaceHeaderContentSlot,
  WorkspaceHeaderSlotsContext,
  WorkspaceShellOverrideContext,
  type WorkspaceHeaderSlots,
  type WorkspaceShellOverride,
} from "./workspace-shell-context";
import { BRAND } from "../shared/brand";
import { useI18n } from "../shared/i18n";
import { useUiMode } from "../shared/ui-mode";
import { buttonVariants, LoadingScreen } from "../shared/ui";
import { cn } from "../shared/utils/cn";

export { WorkspaceHeaderSearch } from "../features/shell";
export { CreateTeamDialog } from "../features/spaces";
export {
  WorkspaceHeaderActions,
  WorkspaceHeaderContent,
  useWorkspaceShellOverride,
} from "./workspace-shell-context";
export type { RepositoryTab, RepositoryBreadcrumb } from "./registry";

export function WorkspaceLayout(props: WorkspaceLayoutProps) {
  const { mode } = useUiMode();
  const { Shell } = useModeDefinition();
  const [contentSlot, setContentSlot] = useState<HTMLElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const [override, setOverrideState] = useState<WorkspaceShellOverride | null>(null);

  const setOverride = useCallback((next: WorkspaceShellOverride | null) => {
    setOverrideState((current) => (equalOverride(current, next) ? current : next));
  }, []);

  const slots = useMemo<WorkspaceHeaderSlots>(
    () => ({ contentSlot, actionsSlot, setContentSlot, setActionsSlot }),
    [contentSlot, actionsSlot],
  );

  const effectiveProps: WorkspaceLayoutProps = override
    ? mergeShellOverride(props, override)
    : props;

  const session = useQuery(sessionQueryOptions);
  const node = useQuery({
    ...nodeQueryOptions(effectiveProps.selectedNodeId ?? ""),
    enabled: effectiveProps.selectedNodeId !== undefined,
  });

  if (session.isPending) return <LoadingScreen />;
  if (session.error) throw session.error;
  if (!session.data?.authenticated) {
    return (
      <WorkspaceShellOverrideContext.Provider value={setOverride}>
        <WorkspaceHeaderSlotsContext.Provider value={slots}>
          <VisitorLayout {...effectiveProps} node={node.data} />
        </WorkspaceHeaderSlotsContext.Provider>
      </WorkspaceShellOverrideContext.Provider>
    );
  }
  const detail = node.data;
  const showReaderBar = Boolean(
    detail?.owner &&
    detail.node.accessRole !== "owner" &&
    (detail.node.resource || (detail.owner.kind === "agent" && !detail.owner.claimed)),
  );
  return (
    <WorkspaceShellOverrideContext.Provider value={setOverride}>
      <WorkspaceHeaderSlotsContext.Provider value={slots}>
        <Shell key={mode} {...effectiveProps}>
          {/* A Personal Space has no members, so anyone there but its owner is an outside reader. */}
          {showReaderBar && detail ? (
            <VisitorBar
              offerSignUp={false}
              authenticated
              canClaim={session.data.user?.kind !== "agent"}
              nodeId={detail.node.id}
              owner={detail.owner}
              copyCount={detail.copyCount}
              copyable={Boolean(detail.node.resource)}
            />
          ) : null}
          {effectiveProps.children}
        </Shell>
      </WorkspaceHeaderSlotsContext.Provider>
    </WorkspaceShellOverrideContext.Provider>
  );
}

function mergeShellOverride(
  props: WorkspaceLayoutProps,
  override: WorkspaceShellOverride,
): WorkspaceLayoutProps {
  const next: Record<string, unknown> = { ...props };
  if (override.headerTitle !== undefined) next.headerTitle = override.headerTitle;
  const targetsRepository =
    override.selectedSpaceId !== undefined || override.repositoryTab !== undefined;
  const targetsGlobal = override.repositoryView !== undefined;
  if (targetsRepository && !targetsGlobal) {
    delete next.repositoryView;
  } else if (targetsGlobal && !targetsRepository) {
    delete next.selectedSpaceId;
    delete next.repositoryTab;
  }
  if (override.selectedSpaceId !== undefined) next.selectedSpaceId = override.selectedSpaceId;
  if (override.repositoryTab !== undefined) next.repositoryTab = override.repositoryTab;
  if (override.repositoryView !== undefined) next.repositoryView = override.repositoryView;
  return next as WorkspaceLayoutProps;
}

function equalOverride(
  a: WorkspaceShellOverride | null,
  b: WorkspaceShellOverride | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.headerTitle === b.headerTitle &&
    a.selectedSpaceId === b.selectedSpaceId &&
    a.repositoryTab === b.repositoryTab &&
    a.repositoryView === b.repositoryView
  );
}

function VisitorLayout({
  children,
  headerTitle,
  headerContent,
  headerActions,
  immersive = false,
  selectedNodeId,
  node,
}: WorkspaceLayoutProps & { readonly node: components["schemas"]["NodeResponse"] | undefined }) {
  const { t } = useI18n();
  const location = useLocation();
  const hasUnclaimedHandoff = node?.owner?.kind === "agent" && !node.owner.claimed && Boolean(readHandoffClaim()?.code);
  return (
    <div className="workspace-shell flex h-dvh flex-col overflow-hidden bg-background">
      <header
        style={{ display: immersive ? "none" : undefined }}
        className="flex min-h-16 shrink-0 flex-wrap items-center gap-3 border-b border-border px-4 py-2"
      >
        <span className="min-w-0 flex-1 truncate font-medium">
          {headerTitle ?? BRAND}
        </span>
        {headerContent}
        <WorkspaceHeaderContentSlot />
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Lock className="size-4" aria-hidden="true" />
          {t("readOnlyMode")}
        </span>
        {headerActions}
        <WorkspaceHeaderActionsSlot />
        {!hasUnclaimedHandoff ? (
          <>
            <Link
              to="/login"
              search={{ mode: "register", oauthError: undefined, returnTo: location.href }}
              className={cn(buttonVariants({ size: "sm" }), "no-underline")}
            >
              {t("signUp")}
            </Link>
            <Link
              to="/login"
              search={{ oauthError: undefined, returnTo: location.href }}
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "no-underline")}
            >
              {t("signIn")}
            </Link>
          </>
        ) : null}
      </header>
      {immersive || selectedNodeId ? (
        // The immersive view hides this header, so the bar carries sign-up there.
        <VisitorBar
          offerSignUp={immersive}
          authenticated={false}
          nodeId={selectedNodeId}
          owner={node?.owner}
          copyCount={node?.copyCount}
          copyable={Boolean(node?.node.resource)}
        />
      ) : null}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</main>
    </div>
  );
}
