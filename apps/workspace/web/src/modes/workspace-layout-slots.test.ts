// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionQueryKey } from "../features/auth";
import { lazyPage } from "./lazy-page";
import { resolveFrame } from "./repository/shell/frame";
import type { WorkspaceShellProps } from "./shell.types";
import {
  WorkspaceHeaderActions,
  WorkspaceHeaderContent,
  WorkspaceLayout,
  useWorkspaceShellOverride,
} from "./workspace-layout";
import { WorkspaceHeaderActionsSlot, WorkspaceHeaderContentSlot } from "./workspace-shell-context";

let shellMounts = 0;
let shellUnmounts = 0;
let lastShellProps: WorkspaceShellProps | undefined;

function SpyShell(props: WorkspaceShellProps) {
  lastShellProps = props;
  useEffect(() => {
    shellMounts += 1;
    return () => {
      shellUnmounts += 1;
    };
  }, []);
  return createElement(
    "div",
    { "data-testid": "shell", "data-content-mode": props.contentMode ?? "default" },
    createElement(
      "header",
      { "data-testid": "header" },
      createElement("span", { "data-testid": "title" }, props.headerTitle),
      createElement("div", { "data-testid": "header-content" }, props.headerContent, createElement(WorkspaceHeaderContentSlot)),
      createElement("div", { "data-testid": "header-actions" }, props.headerActions, createElement(WorkspaceHeaderActionsSlot)),
    ),
    createElement("main", { "data-testid": "main" }, props.children),
  );
}

vi.mock("@tanstack/react-router", () => ({
  useLocation: () => ({ href: "/nodes/doc-1" }),
  useNavigate: () => vi.fn(),
  Link: ({ to, children }: { to: string; children: ReactNode }) =>
    createElement("a", { href: to }, children),
}));
vi.mock("./registry", () => ({
  useModeDefinition: () => ({ Shell: SpyShell }),
}));
vi.mock("../features/shell", () => ({ WorkspaceHeaderSearch: () => null }));
vi.mock("../features/spaces", () => ({ CreateTeamDialog: () => null }));
vi.mock("../shared/ui-mode", () => ({ useUiMode: () => ({ mode: "wiki" }) }));
vi.mock("../shared/i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("../shared/ui", () => ({
  LoadingScreen: () => createElement("div", { "data-testid": "fullscreen-loading" }),
  Spinner: () => createElement("div", { "data-testid": "inline-spinner" }),
  buttonVariants: () => "",
}));

let client: QueryClient;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  shellMounts = 0;
  shellUnmounts = 0;
  lastShellProps = undefined;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(sessionQueryKey, {
    authenticated: true,
    user: { id: "u1", username: "alice", kind: "human" },
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  client.clear();
  vi.unstubAllGlobals();
});

function renderShell(props: Omit<WorkspaceShellProps, "children">, content: ReactNode) {
  return act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(WorkspaceLayout, props, content),
      ),
    );
  });
}

describe("WorkspaceLayout header portal slots and lazy pages", () => {
  it("keeps the Shell mounted and portals header controls when switching from document to folder", async () => {
    function DocumentContent() {
      return createElement(
        "div",
        { "data-testid": "editor-body" },
        createElement(
          WorkspaceHeaderActions,
          null,
          createElement("button", { "data-testid": "doc-action" }, "Share"),
        ),
        "Editor",
      );
    }
    function FolderContent() {
      return createElement(
        "div",
        { "data-testid": "folder-body" },
        createElement(
          WorkspaceHeaderContent,
          null,
          createElement("input", { "data-testid": "folder-search" }),
        ),
        "Folder contents",
      );
    }

    await renderShell(
      {
        selectedSpaceId: "space-1",
        selectedNodeId: "doc-1",
        contentMode: "editor",
        headerTitle: "Spec Doc",
      },
      createElement(DocumentContent),
    );

    const shellNode = container.querySelector('[data-testid="shell"]');
    expect(shellMounts).toBe(1);
    expect(shellUnmounts).toBe(0);
    expect(container.querySelector('[data-testid="header-actions"] [data-testid="doc-action"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="title"]')?.textContent).toBe("Spec Doc");

    await renderShell(
      {
        selectedSpaceId: "space-1",
        selectedNodeId: "folder-1",
        contentMode: "default",
        headerTitle: "Projects",
      },
      createElement(FolderContent),
    );

    expect(container.querySelector('[data-testid="shell"]')).toBe(shellNode);
    expect(shellMounts).toBe(1);
    expect(shellUnmounts).toBe(0);
    expect(lastShellProps?.contentMode).toBe("default");
    expect(container.querySelector('[data-testid="title"]')?.textContent).toBe("Projects");
    expect(container.querySelector('[data-testid="header-actions"] [data-testid="doc-action"]')).toBeNull();
    expect(container.querySelector('[data-testid="header-content"] [data-testid="folder-search"]')).not.toBeNull();
  });

  it("renders a preloaded lazyPage synchronously inside WorkspaceLayout without flashing loading UI", async () => {
    function LoadedFolder() {
      return createElement("div", { "data-testid": "preloaded-body" }, "Ready");
    }
    const LazyFolder = lazyPage(async () => ({ LoadedFolder }), "LoadedFolder");
    await LazyFolder.preload();

    await renderShell(
      { selectedSpaceId: "space-1", selectedNodeId: "doc-1", contentMode: "editor", headerTitle: "Doc" },
      createElement("div", null, "Editor"),
    );
    const shellNode = container.querySelector('[data-testid="shell"]');

    await renderShell(
      { selectedSpaceId: "space-1", selectedNodeId: "folder-2", contentMode: "default", headerTitle: "Folder" },
      createElement(LazyFolder, {}),
    );

    expect(container.querySelector('[data-testid="shell"]')).toBe(shellNode);
    expect(shellMounts).toBe(1);
    expect(shellUnmounts).toBe(0);
    expect(container.querySelector('[data-testid="fullscreen-loading"]')).toBeNull();
    expect(container.querySelector('[data-testid="inline-spinner"]')).toBeNull();
    expect(container.querySelector('[data-testid="preloaded-body"]')).not.toBeNull();
  });

  it("keeps the Shell mounted and renders an inline spinner while an unpreloaded lazyPage loads", async () => {
    function DeferredFolder() {
      return createElement("div", { "data-testid": "deferred-body" }, "Loaded");
    }
    let resolveModule!: (mod: { DeferredFolder: typeof DeferredFolder }) => void;
    const LazyFolder = lazyPage(
      () => new Promise<{ DeferredFolder: typeof DeferredFolder }>((resolve) => { resolveModule = resolve; }),
      "DeferredFolder",
    );

    await renderShell(
      { selectedSpaceId: "space-1", selectedNodeId: "doc-1", contentMode: "editor", headerTitle: "Doc" },
      createElement("div", null, "Editor"),
    );
    const shellNode = container.querySelector('[data-testid="shell"]');

    await renderShell(
      { selectedSpaceId: "space-1", selectedNodeId: "folder-3", contentMode: "default", headerTitle: "Folder" },
      createElement(LazyFolder, {}),
    );

    expect(container.querySelector('[data-testid="shell"]')).toBe(shellNode);
    expect(shellMounts).toBe(1);
    expect(shellUnmounts).toBe(0);
    expect(container.querySelector('[data-testid="fullscreen-loading"]')).toBeNull();
    expect(container.querySelector('[data-testid="inline-spinner"]')).not.toBeNull();

    await act(async () => {
      resolveModule({ DeferredFolder });
    });

    expect(container.querySelector('[data-testid="shell"]')).toBe(shellNode);
    expect(shellMounts).toBe(1);
    expect(shellUnmounts).toBe(0);
    expect(container.querySelector('[data-testid="deferred-body"]')).not.toBeNull();
  });

  it("applies and cleans up async shell overrides from pages such as AgentSessionPage", async () => {
    function SessionBody() {
      useWorkspaceShellOverride({
        headerTitle: "Budget Analysis",
        selectedSpaceId: "space-9",
        repositoryTab: "agents",
      });
      return createElement("div", null, "Session");
    }

    await renderShell(
      { repositoryView: "agents", headerTitle: "Agents" },
      createElement(SessionBody),
    );
    expect(container.querySelector('[data-testid="title"]')?.textContent).toBe("Budget Analysis");
    expect(lastShellProps?.selectedSpaceId).toBe("space-9");
    expect(lastShellProps?.repositoryTab).toBe("agents");
    expect(lastShellProps?.repositoryView).toBeUndefined();
    expect(resolveFrame(lastShellProps!)).toEqual({
      kind: "repository",
      spaceId: "space-9",
      tab: "agents",
    });

    await renderShell(
      { repositoryView: "home", headerTitle: "Home" },
      createElement("div", null, "Home"),
    );
    expect(container.querySelector('[data-testid="title"]')?.textContent).toBe("Home");
    expect(lastShellProps?.selectedSpaceId).toBeUndefined();
    expect(resolveFrame(lastShellProps!)).toEqual({ kind: "home" });
  });
});

describe("WorkspaceLayout visitor branding", () => {
  it("shows OfficeLab in the visitor header when headerTitle is omitted and keeps an explicit headerTitle", async () => {
    client.setQueryData(sessionQueryKey, { authenticated: false });

    await renderShell({ selectedSpaceId: "space-1" }, createElement("div", null, "Public space"));

    expect(shellMounts).toBe(0);
    const defaultHeader = container.querySelector("header");
    expect(defaultHeader).not.toBeNull();
    expect(defaultHeader?.textContent).toContain("OfficeLab");
    expect(defaultHeader?.textContent).not.toContain("Univer Workspace");

    await renderShell(
      { selectedSpaceId: "space-1", headerTitle: "Quarterly Report" },
      createElement("div", null, "Public document"),
    );

    const titledHeader = container.querySelector("header");
    expect(titledHeader?.textContent).toContain("Quarterly Report");
    expect(titledHeader?.textContent).not.toContain("OfficeLab");
    expect(titledHeader?.textContent).not.toContain("Univer Workspace");
  });
});
