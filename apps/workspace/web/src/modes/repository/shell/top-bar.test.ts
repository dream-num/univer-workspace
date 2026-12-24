// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type AppLanguage } from "../../../shared/i18n";
import { ThemeProvider } from "../../../shared/theme";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { repositoryMessages } from "../messages";
import type { Frame } from "./frame";
import { TopBar } from "./top-bar";

function resolveHref(
  to: string,
  params?: Record<string, string>,
  search?: Record<string, string | undefined>,
) {
  let resolved = to;
  for (const [key, value] of Object.entries(params ?? {})) {
    resolved = resolved.replace(`$${key}`, encodeURIComponent(value));
  }
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(search ?? {})) {
    if (value !== undefined) query.set(key, value);
  }
  const qs = query.toString();
  return qs ? `${resolved}?${qs}` : resolved;
}

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({
    to,
    params,
    search,
    children,
    ...props
  }: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string | undefined>;
    children: ReactNode;
  }) => createElement("a", { ...props, href: resolveHref(to, params, search) }, children),
  createLink:
    <P extends Record<string, unknown>>(Component: ComponentType<P>) =>
    ({
      to,
      params,
      search,
      ...props
    }: P & {
      to: string;
      params?: Record<string, string>;
      search?: Record<string, string | undefined>;
    }) =>
      createElement(Component, {
        ...(props as unknown as P),
        href: resolveHref(to, params, search),
      }),
}));

vi.mock("../../../features/spaces", () => ({
  spaceQueryOptions: (id: string | undefined) => ({
    queryKey: ["spaces", "detail", id],
    queryFn: () => Promise.resolve(null),
    enabled: false,
  }),
}));

let client: QueryClient;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Element.prototype.scrollIntoView = vi.fn();
  window.localStorage.clear();
  window.localStorage.setItem("univer-workspace-theme", "light");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

async function renderTopBar(
  frame: Exclude<Frame, { kind: "immersive" }>,
  language: AppLanguage = "en-US",
) {
  window.localStorage.setItem("univer-workspace-language", language);
  await act(async () => {
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(
          LanguageProvider,
          { overrides: repositoryMessages },
          createElement(
            QueryClientProvider,
            { client },
            createElement(
              TooltipProvider,
              { delay: 0, closeDelay: 0 },
              createElement(TopBar, {
                frame,
                account: createElement("span", null, "Account"),
              }),
            ),
          ),
        ),
      ),
    );
  });
}

describe("TopBar", () => {
  it("renders the OfficeLab home link with the Univer vane mark", async () => {
    await renderTopBar({ kind: "home" }, "en-US");
    const brand = container.querySelector<HTMLAnchorElement>('header a[aria-label="OfficeLab"]');
    expect(brand).not.toBeNull();
    expect(brand?.getAttribute("href")).toBe("/home");
    expect(brand?.textContent?.trim()).toBe("OfficeLab");
    const icon = brand?.querySelector<SVGSVGElement>("svg.univerjs-icon-univer-cli-icon");
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute("viewBox")).toBe("0 0 20 20");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    const paths = [...(icon?.querySelectorAll("path") ?? [])];
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.every((path) => path.getAttribute("fill") === "currentColor")).toBe(true);
  });

  it.each([
    [
      "zh-CN" as const,
      "基于 Univer Office SDK 构建",
      "https://univer.ai/zh-CN/?utm_source=officelab&utm_medium=powered_by&utm_content=header",
      "用 Univer Office SDK，构建属于自己的 AI 办公环境",
    ],
    [
      "en-US" as const,
      "Built with Univer Office SDK",
      "https://univer.ai/?utm_source=officelab&utm_medium=powered_by&utm_content=header",
      "Build your own AI office environment with Univer Office SDK",
    ],
  ])(
    "renders the %s SDK attribution link and tooltip as a sibling of the home link",
    async (language, copy, href, tooltip) => {
      await renderTopBar({ kind: "home" }, language);
      const brand = container.querySelector<HTMLAnchorElement>('header a[aria-label="OfficeLab"]');
      const sdk = container.querySelector<HTMLAnchorElement>("header a.rd-brand-sdk");
      expect(sdk).not.toBeNull();
      expect(sdk?.textContent).toBe(copy);
      expect(sdk?.getAttribute("href")).toBe(href);
      expect(sdk?.getAttribute("target")).toBe("_blank");
      expect(sdk?.getAttribute("rel")).toBe("noopener noreferrer");
      expect(brand?.contains(sdk)).toBe(false);
      expect(sdk?.parentElement).toBe(brand?.parentElement);
      expect(container.querySelectorAll("a a")).toHaveLength(0);

      await act(async () => {
        sdk?.dispatchEvent(new FocusEvent("focus", { bubbles: true }));
        sdk?.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true, pointerType: "mouse" }));
        sdk?.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
        sdk?.focus();
      });
      await act(() =>
        vi.waitFor(() => {
          expect(document.body.textContent).toContain(tooltip);
        }),
      );
    },
  );

  it.each([
    ["home", { kind: "home" } as const],
    ["global", { kind: "global", view: "issues" } as const],
    ["repository", { kind: "repository", spaceId: "team-1", tab: "files" } as const],
  ])("renders the GitHub capsule outside Main navigation on %s frames", async (_, frame) => {
    await renderTopBar(frame, "en-US");
    const github = container.querySelector<HTMLAnchorElement>("header a.rd-github-pill");
    expect(github).not.toBeNull();
    expect(github?.textContent?.trim()).toBe("GitHub");
    expect(github?.getAttribute("href")).toBe("https://github.com/dream-num/officelab");
    expect(github?.getAttribute("target")).toBe("_blank");
    expect(github?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(github?.querySelector("svg")).not.toBeNull();

    const nav = container.querySelector('header nav[aria-label="Main navigation"]');
    expect(nav).not.toBeNull();
    expect(nav?.contains(github)).toBe(false);
    expect([...(nav?.querySelectorAll("a") ?? [])].map((link) => link.textContent?.trim())).toEqual([
      "Home",
      "Pull requests",
      "Issues",
      "Recent",
    ]);
  });

  it("omits the GitHub capsule, search form, and Main navigation on document frames while keeping brand and SDK links", async () => {
    await renderTopBar({ kind: "document" }, "en-US");
    expect(container.querySelector('header a[aria-label="OfficeLab"]')?.textContent?.trim()).toBe(
      "OfficeLab",
    );
    expect(container.querySelector("header a.rd-brand-sdk")?.textContent).toBe(
      "Built with Univer Office SDK",
    );
    expect(container.querySelector("header a.rd-github-pill")).toBeNull();
    expect(container.querySelector('header form[role="search"]')).toBeNull();
    expect(container.querySelector('header nav[aria-label="Main navigation"]')).toBeNull();
  });
});
