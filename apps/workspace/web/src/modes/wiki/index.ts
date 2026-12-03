import preview from "./view-preview.webp";
import { lazyPage } from "../lazy-page";
import { WikiRepositoriesPage } from "./pages/repositories";
import { WikiShell } from "./wiki-shell";
import type { ModeDefinition } from "../registry";

export const wikiMode = {
  pages: {
    agents: lazyPage(() => import("./pages/agents"), "WikiAgentsPage"),
    agentSession: lazyPage(() => import("./pages/agents"), "WikiAgentsPage"),
    recent: WikiRepositoriesPage,
    repositories: WikiRepositoriesPage,
    issueList: lazyPage(() => import("./pages/issues"), "WikiIssueListPage"),
    issueDetail: lazyPage(() => import("./pages/issues"), "WikiIssueDetailPage"),
    issues: lazyPage(() => import("./pages/issues"), "WikiIssueLayout"),
    worktrees: lazyPage(() => import("./pages/worktrees"), "WikiWorktreesPage"),
    trash: lazyPage(() => import("./pages/trash"), "WikiSpaceTrashPage"),
    members: lazyPage(() => import("./pages/members"), "WikiTeamMembersPage"),
    settings: lazyPage(() => import("./pages/settings"), "WikiSpaceSettingsPage"),
    folder: lazyPage(() => import("./pages/folder"), "WikiFolderPage"),
    space: lazyPage(() => import("./pages/space"), "WikiSpacePage"),
    home: lazyPage(() => import("./pages/home"), "WikiHomePage"),
  },
  label: "wikiTheme",
  description: "wikiViewDescription",
  shortDescription: "wikiViewSummary",
  preview,
  Shell: WikiShell,
  messages: {},
} as const satisfies ModeDefinition;
