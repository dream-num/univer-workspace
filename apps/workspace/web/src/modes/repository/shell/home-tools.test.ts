// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLI_GUIDE_URL,
  WorktreeOnboarding,
} from "../../../features/worktrees/worktree-onboarding";
import { LanguageProvider, messages, type AppLanguage } from "../../../shared/i18n";
import { HomeTools } from "./home-tools";

vi.mock("../../../features/account", () => ({
  AccessTokensDialog: () => null,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function renderWithLanguage(language: AppLanguage, element: ReactNode) {
  window.localStorage.setItem("univer-workspace-language", language);
  await act(async () => {
    root.render(createElement(LanguageProvider, null, element));
  });
}

describe("OfficeLab CLI and MCP UI labels", () => {
  it.each([
    ["en-US" as const, "Install OfficeLab CLI"],
    ["zh-CN" as const, "安装 OfficeLab CLI"],
  ])(
    "renders OfficeLab CLI in HomeTools for %s while keeping package install commands unchanged",
    async (language, installLinkText) => {
      await renderWithLanguage(language, createElement(HomeTools));
      const headings = [...container.querySelectorAll("h3")].map((node) =>
        node.textContent?.trim(),
      );
      expect(headings).toContain("OfficeLab CLI");
      expect(headings).not.toContain("Workspace CLI");
      expect(container.querySelector("code")?.textContent).toBe(
        "npm install --global univer-workspace-cli@latest",
      );
      const guideLink = container.querySelector<HTMLAnchorElement>(
        `a[href="${CLI_GUIDE_URL}"]`,
      );
      expect(guideLink?.textContent?.trim()).toBe(installLinkText);
    },
  );

  it.each([
    [
      "en-US" as const,
      "Use OfficeLab with an existing agent such as Claude, Codex, or Kimi Work. Install the CLI and Skill where your agent runs to work on OfficeLab documents.",
      "Sign in with the same OfficeLab account",
      "Install OfficeLab CLI",
      "Authorize OfficeLab CLI",
      "Sign in to Workspace first",
    ],
    [
      "zh-CN" as const,
      "配合 Claude、Codex、Kimi Work 等现有 Agent 软件使用。在 Agent 的运行环境中安装 CLI 和 Skill，即可操作 OfficeLab 文档。",
      "登录同一个 OfficeLab 账号",
      "安装 OfficeLab CLI",
      "授权 OfficeLab CLI",
      "请先登录 Workspace",
    ],
  ])(
    "renders OfficeLab CLI and OfficeLab MCP in WorktreeOnboarding for %s while preserving CLI install commands",
    async (
      language,
      cliDescription,
      connectDescription,
      compactCliLink,
      cliLoginTitle,
      cliLoginSignInFirst,
    ) => {
      await renderWithLanguage(
        language,
        createElement(WorktreeOnboarding, { origin: "https://officelab.example" }),
      );
      const headings = [...container.querySelectorAll("h3")].map((node) =>
        node.textContent?.trim(),
      );
      expect(headings).toEqual(["OfficeLab CLI", "OfficeLab MCP"]);
      expect(container.textContent).toContain(cliDescription);
      expect(container.textContent).toContain(connectDescription);
      expect(container.textContent).toContain(
        "npm install --global univer-workspace-cli@latest",
      );
      expect(container.textContent).toContain(
        "npx skills add dream-num/univer-workspace --skill univer-workspace-cli -g",
      );

      await renderWithLanguage(
        language,
        createElement(WorktreeOnboarding, {
          origin: "https://officelab.example",
          compact: true,
        }),
      );
      expect(
        container.querySelector<HTMLAnchorElement>(`a[href="${CLI_GUIDE_URL}"]`)?.textContent?.trim(),
      ).toBe(compactCliLink);

      expect(messages[language].cliLoginTitle).toBe(cliLoginTitle);
      expect(messages[language].cliLoginSignInFirst).toBe(cliLoginSignInFirst);
    },
  );
});
