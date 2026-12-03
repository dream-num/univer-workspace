import preview from "./view-preview.webp";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/geist-mono";
import "./theme.css";
import "./pages.css";
import "./shell.css";
import "./repo.css";
import "./home.css";
import "./issues.css";
import "./components.css";
import { lazyPage } from "../lazy-page";
import { RepositoryShell } from "./repository-shell";
import type { ModeDefinition } from "../registry";
import { repositoryMessages } from "./messages";

export const repositoryMode = {
  pages: {
    agents: lazyPage(() => import("./pages/agents"), "RepositoryAgentsPage"),
    agentSession: lazyPage(() => import("./pages/agents"), "RepositoryAgentSessionPage"),
    recent: lazyPage(() => import("./pages/recent"), "RepositoryRecentPage"),
    repositories: lazyPage(() => import("./pages/repositories"), "RepositoryDirectoryPage"),
    issueList: lazyPage(() => import("./pages/issues"), "RepositoryIssueListPage"),
    issueDetail: lazyPage(() => import("./pages/issues"), "RepositoryIssueDetailPage"),
    issues: lazyPage(() => import("./pages/issues"), "RepositoryIssueLayout"),
    worktrees: lazyPage(() => import("./pages/worktrees"), "RepositoryWorktreesPage"),
    trash: lazyPage(() => import("./pages/trash"), "RepositorySpaceTrashPage"),
    members: lazyPage(() => import("./pages/members"), "RepositoryTeamMembersPage"),
    settings: lazyPage(() => import("./pages/settings"), "RepositorySpaceSettingsPage"),
    folder: lazyPage(() => import("./pages/folder"), "RepositoryFolderPage"),
    space: lazyPage(() => import("./pages/space"), "RepositorySpacePage"),
    home: lazyPage(() => import("./pages/home"), "RepositoryHomePage"),
  },
  label: "repositoryTheme",
  description: "repositoryViewDescription",
  shortDescription: "repositoryViewSummary",
  preview,
  Shell: RepositoryShell,
  messages: repositoryMessages,
} as const satisfies ModeDefinition;
