// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../../shared/i18n";
import { TeamMemberManager } from "./team-member-manager";

const http = vi.hoisted(() => {
  const NativeRequest = globalThis.Request;
  vi.stubGlobal(
    "Request",
    class extends NativeRequest {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(typeof input === "string" ? new URL(input, "http://localhost") : input, init);
      }
    },
  );
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  return { fetch, Request: globalThis.Request };
});
let root: Root;
let container: HTMLDivElement;
let queries: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("Request", http.Request);
  vi.stubGlobal("fetch", http.fetch);
  window.localStorage.setItem("univer-workspace-language", "en-US");
  http.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path === "/api/team-spaces/space-1/members") {
      return Response.json({
        owner: { id: "owner-1", username: "owner", displayName: "Owner", avatarUrl: null },
        members: [],
      });
    }
    throw new Error(`Unexpected request ${request.method} ${path}`);
  });
  queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  queries.clear();
  container.remove();
  vi.unstubAllGlobals();
});

async function render(presentation: "standard" | "compact" = "standard") {
  await act(async () =>
    root.render(
      createElement(
        LanguageProvider,
        null,
        createElement(
          QueryClientProvider,
          { client: queries },
          createElement(TeamMemberManager, {
            presentation,
            spaceId: "space-1",
            spaceName: "Team",
            canManage: true,
            actorRole: "owner",
          }),
        ),
      ),
    ),
  );
}

async function waitFor(check: () => void) {
  for (let attempt = 0; ; attempt++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    try {
      check();
      return;
    } catch (error) {
      if (attempt === 99) throw error;
    }
  }
}

function roleFilterButton(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('[role="group"] button')].find((button) =>
    button.textContent?.startsWith(label),
  );
}
function addButton() {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === "Add",
  );
}
function dialog() {
  return document.querySelector<HTMLElement>('[role="dialog"]');
}
function addMemberRole() {
  return dialog()?.querySelector<HTMLElement>('[aria-label="Access"]')?.textContent?.trim();
}

it("resets the add-member role to viewer when reopening under all roles", async () => {
  await render();
  await waitFor(() => expect(addButton()).toBeDefined());

  await act(async () => roleFilterButton("Can edit")!.click());
  await act(async () => addButton()!.click());
  await waitFor(() => expect(addMemberRole()).toBe("Can edit"));

  await act(async () =>
    dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click(),
  );
  await waitFor(() => expect(dialog()).toBeNull());

  await act(async () => roleFilterButton("All")!.click());
  await act(async () => addButton()!.click());
  await waitFor(() => expect(addMemberRole()).toBe("Can view"));
});
it("resets a manually selected role after closing the compact add-member dialog", async () => {
  await render("compact");
  await waitFor(() => expect(addButton()).toBeDefined());

  await act(async () => addButton()!.click());
  await waitFor(() => expect(addMemberRole()).toBe("Can view"));

  await act(async () => dialog()!.querySelector<HTMLElement>('[aria-label="Access"]')!.click());
  await waitFor(() => expect(document.querySelector('[role="option"]')).not.toBeNull());
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((option) => option.textContent?.includes("Can edit"))!
      .click(),
  );
  await waitFor(() => expect(addMemberRole()).toBe("Can edit"));

  await act(async () =>
    dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click(),
  );
  await waitFor(() => expect(dialog()).toBeNull());

  await act(async () => addButton()!.click());
  await waitFor(() => expect(addMemberRole()).toBe("Can view"));
});
