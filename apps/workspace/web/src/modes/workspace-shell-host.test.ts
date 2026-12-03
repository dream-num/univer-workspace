// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionQueryKey } from "../features/auth";
import { lazyPage } from "./lazy-page";
import type { WorkspaceShellProps } from "./shell.types";
import { WorkspaceLayout, WorkspaceShellHost } from "./workspace-layout";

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
      createElement("div", { "data-testid": "header-content" }, props.headerContent),
      createElement("div", { "data-testid": "header-actions" }, props.headerActions),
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

function renderHost(active: boolean, content: ReactNode) {
  return act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(WorkspaceShellHost, { active }, content),
      ),
    );
  });
}

describe("WorkspaceShellHost", () => {
  it("keeps the Shell mounted when switching between a document and a folder page", async () => {
    function FolderPage() {
      return createElement(
        WorkspaceLayout,
        {
          selectedSpaceId: "space-1",
          selectedNodeId: "folder-1",
          selectedNodePath: ["folder-1"],
          contentMode: "default",
          headerTitle: "Projects",
          headerContent: createElement("input", { "data-testid": "folder-search" }),
        },
        createElement("div", { "data-testid": "folder-body" }, "Folder contents"),
      );
    }

    await renderHost(
      true,
      createElement(
        WorkspaceLayout,
        {
          selectedSpaceId: "space-1",
          selectedNodeId: "doc-1",
          selectedNodePath: ["folder-1", "doc-1"],
          contentMode: "editor",
          headerTitle: "Spec Doc",
          headerActions: createElement("button", { "data-testid": "doc-action" }, "Share"),
        },
        createElement("div", { "data-testid": "editor-body" }, "Editor"),
      ),
    );

    const shellNode = container.querySelector('[data-testid="shell"]');
    expect(shellMounts).toBe(1);
    expect(shellUnmounts).toBe(0);
    expect(container.querySelector('[data-testid="title"]')?.textContent).toBe("Spec Doc");
    expect(container.querySelector('[data-testid="doc-action"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="editor-body"]')).not.toBeNull();

    // Switch to a different root component (FolderPage) that renders WorkspaceLayout inside it.
    await renderHost(true, createElement(FolderPage));

    expect(container.querySelector('[data-testid="shell"]')).toBe(shellNode);
    expect(shellMounts).toBe(1);
    expect(shellUnmounts).toBe(0);
    expect(lastShellProps?.contentMode).toBe("default");
    expect(lastShellProps?.selectedNodeId).toBe("folder-1");
    expect(container.querySelector('[data-testid="title"]')?.textContent).toBe("Projects");
    expect(container.querySelector('[data-testid="folder-search"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="doc-action"]')).toBeNull();
    expect(container.querySelector('[data-testid="folder-body"]')).not.toBeNull();
  });

  it("renders a preloaded lazyPage synchronously without flashing a loading screen", async () => {
    function LoadedFolder() {
      return createElement(
        WorkspaceLayout,
        { selectedSpaceId: "space-1", selectedNodeId: "folder-2", headerTitle: "Preloaded Folder" },
        createElement("div", { "data-testid": "preloaded-body" }, "Ready"),
      );
    }
    const LazyFolder = lazyPage(async () => ({ LoadedFolder }), "LoadedFolder");
    await LazyFolder.preload();

    await renderHost(
      true,
      createElement(
        WorkspaceLayout,
        { selectedSpaceId: "space-1", selectedNodeId: "doc-1", contentMode: "editor", headerTitle: "Doc" },
        createElement("div", null, "Editor"),
      ),
    );
    const shellNode = container.querySelector('[data-testid="shell"]');

    await renderHost(true, createElement(LazyFolder, {}));

    expect(container.querySelector('[data-testid="shell"]')).toBe(shellNode);
    expect(shellMounts).toBe(1);
    expect(shellUnmounts).toBe(0);
    expect(container.querySelector('[data-testid="fullscreen-loading"]')).toBeNull();
    expect(container.querySelector('[data-testid="inline-spinner"]')).toBeNull();
    expect(container.querySelector('[data-testid="title"]')?.textContent).toBe("Preloaded Folder");
    expect(container.querySelector('[data-testid="preloaded-body"]')).not.toBeNull();
  });

  it("keeps the Shell mounted and uses an inline spinner while an unpreloaded lazyPage loads", async () => {
    function DeferredFolder() {
      return createElement(
        WorkspaceLayout,
        { selectedSpaceId: "space-1", selectedNodeId: "folder-3", headerTitle: "Deferred Folder" },
        createElement("div", { "data-testid": "deferred-body" }, "Loaded"),
      );
    }
    let resolveModule!: (mod: { DeferredFolder: typeof DeferredFolder }) => void;
    const LazyFolder = lazyPage(
      () => new Promise<{ DeferredFolder: typeof DeferredFolder }>((resolve) => { resolveModule = resolve; }),
      "DeferredFolder",
    );

    await renderHost(
      true,
      createElement(
        WorkspaceLayout,
        {
          selectedSpaceId: "space-1",
          selectedNodeId: "doc-1",
          contentMode: "editor",
          headerTitle: "Doc",
          headerActions: createElement("button", { "data-testid": "stale-action" }, "Share"),
        },
        createElement("div", null, "Editor"),
      ),
    );
    const shellNode = container.querySelector('[data-testid="shell"]');

    await renderHost(true, createElement(LazyFolder, {}));

    expect(container.querySelector('[data-testid="shell"]')).toBe(shellNode);
    expect(shellMounts).toBe(1);
    expect(shellUnmounts).toBe(0);
    expect(container.querySelector('[data-testid="fullscreen-loading"]')).toBeNull();
    expect(container.querySelector('[data-testid="inline-spinner"]')).not.toBeNull();
    // Stale document header controls are cleared immediately while suspended.
    expect(container.querySelector('[data-testid="stale-action"]')).toBeNull();

    await act(async () => {
      resolveModule({ DeferredFolder });
    });

    expect(container.querySelector('[data-testid="shell"]')).toBe(shellNode);
    expect(shellMounts).toBe(1);
    expect(shellUnmounts).toBe(0);
    expect(container.querySelector('[data-testid="title"]')?.textContent).toBe("Deferred Folder");
    expect(container.querySelector('[data-testid="deferred-body"]')).not.toBeNull();
  });

  it("unmounts the Shell cleanly when leaving workspace routes", async () => {
    await renderHost(
      true,
      createElement(
        WorkspaceLayout,
        { selectedSpaceId: "space-1", headerTitle: "Doc" },
        createElement("div", null, "Editor"),
      ),
    );
    expect(shellMounts).toBe(1);
    expect(shellUnmounts).toBe(0);

    await renderHost(false, createElement("div", { "data-testid": "login" }, "Sign in"));
    expect(shellUnmounts).toBe(1);
    expect(container.querySelector('[data-testid="shell"]')).toBeNull();
    expect(container.querySelector('[data-testid="login"]')).not.toBeNull();
  });
});
