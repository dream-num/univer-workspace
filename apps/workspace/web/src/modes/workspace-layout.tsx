import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import {
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import type { components } from "../../../generated/http/schema.js";
import { sessionQueryOptions } from "../features/auth";
import { readHandoffClaim } from "../features/account/handoff-session";
import { nodeQueryOptions } from "../features/nodes/nodes.queries";
import { VisitorBar } from "./visitor-bar";
import { useModeDefinition } from "./registry";
import type { RepositoryBreadcrumb } from "./repository/repository-tabs";
import type { WorkspaceShellProps as WorkspaceLayoutProps } from "./shell.types";
import {
  WorkspaceShellHostContext,
  type WorkspaceShellConfig,
  type WorkspaceShellHostController,
} from "./workspace-shell-context";
import { useI18n } from "../shared/i18n";
import { useUiMode } from "../shared/ui-mode";
import { buttonVariants, LoadingScreen } from "../shared/ui";
import { cn } from "../shared/utils/cn";

export { WorkspaceHeaderSearch } from "../features/shell";
export { CreateTeamDialog } from "../features/spaces";
export type { RepositoryTab, RepositoryBreadcrumb } from "./registry";

export function WorkspaceShellHost({
  active,
  children,
}: PropsWithChildren<{ readonly active: boolean }>) {
  const [config, setConfig] = useState<WorkspaceShellConfig>({});
  const ownerRef = useRef<symbol | null>(null);

  useLayoutEffect(() => {
    if (active) return;
    ownerRef.current = null;
    setConfig((current) => (Object.keys(current).length === 0 ? current : {}));
  }, [active]);

  const register = useCallback((ownerId: symbol, next: WorkspaceShellConfig) => {
    ownerRef.current = ownerId;
    setConfig((current) => (equalShellConfig(current, next) ? current : next));
  }, []);

  const unregister = useCallback((ownerId: symbol) => {
    if (ownerRef.current !== ownerId) return;
    ownerRef.current = null;
    // Keep space and navigation chrome steady across transitions (including lazy chunk loads);
    // drop page-owned header controls immediately so stale actions are never clickable.
    setConfig((current) => {
      if (current.headerContent === undefined && current.headerActions === undefined) return current;
      const { headerContent: _c, headerActions: _a, ...rest } = current;
      return rest;
    });
  }, []);

  const controller = useMemo<WorkspaceShellHostController>(
    () => ({ register, unregister }),
    [register, unregister],
  );

  if (!active) return <>{children}</>;
  return (
    <WorkspaceShellHostContext.Provider value={controller}>
      <WorkspaceShellFrame {...config}>{children}</WorkspaceShellFrame>
    </WorkspaceShellHostContext.Provider>
  );
}

export function WorkspaceLayout({ children, ...config }: WorkspaceLayoutProps) {
  const host = useContext(WorkspaceShellHostContext);
  const ownerId = useMemo(() => Symbol("WorkspaceLayout"), []);

  useLayoutEffect(() => {
    if (!host) return;
    host.register(ownerId, config);
  });

  useLayoutEffect(() => {
    if (!host) return;
    return () => host.unregister(ownerId);
  }, [host, ownerId]);

  if (host) return <>{children}</>;
  return <WorkspaceShellFrame {...config}>{children}</WorkspaceShellFrame>;
}

function WorkspaceShellFrame(props: WorkspaceLayoutProps) {
  const { mode } = useUiMode();
  const { Shell } = useModeDefinition();
  const session = useQuery(sessionQueryOptions);
  const node = useQuery({ ...nodeQueryOptions(props.selectedNodeId ?? ""), enabled: props.selectedNodeId !== undefined });
  if (session.isPending) return <LoadingScreen />;
  if (session.error) throw session.error;
  if (!session.data?.authenticated) return <VisitorLayout {...props} node={node.data} />;
  const detail = node.data;
  const showReaderBar = Boolean(
    detail?.owner &&
    detail.node.accessRole !== "owner" &&
    (detail.node.resource || (detail.owner.kind === "agent" && !detail.owner.claimed)),
  );
  return (
    <Shell key={mode} {...props}>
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
      {props.children}
    </Shell>
  );
}

function equalShellConfig(a: WorkspaceShellConfig, b: WorkspaceShellConfig): boolean {
  return (
    a.selectedSpaceId === b.selectedSpaceId &&
    a.repositoryTab === b.repositoryTab &&
    a.repositoryHome === b.repositoryHome &&
    a.repositoryView === b.repositoryView &&
    a.selectedNodeId === b.selectedNodeId &&
    a.selectedView === b.selectedView &&
    a.immersive === b.immersive &&
    a.contentMode === b.contentMode &&
    Object.is(a.headerTitle, b.headerTitle) &&
    Object.is(a.headerContent, b.headerContent) &&
    Object.is(a.headerActions, b.headerActions) &&
    equalStringList(a.selectedNodePath, b.selectedNodePath) &&
    equalBreadcrumbs(a.repositoryBreadcrumbs, b.repositoryBreadcrumbs)
  );
}

function equalStringList(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function equalBreadcrumbs(
  a: readonly RepositoryBreadcrumb[] | undefined,
  b: readonly RepositoryBreadcrumb[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (
      !left ||
      !right ||
      left.label !== right.label ||
      left.nodeId !== right.nodeId ||
      left.settingsSpaceId !== right.settingsSpaceId ||
      left.issuesSpaceId !== right.issuesSpaceId
    ) {
      return false;
    }
  }
  return true;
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
          {headerTitle ?? "Univer Workspace"}
        </span>
        {headerContent}
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Lock className="size-4" aria-hidden="true" />
          {t("readOnlyMode")}
        </span>
        {headerActions}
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
