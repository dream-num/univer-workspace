import type {
  IssuePageProps,
  IssueListPageProps,
  IssueDetailPageProps,
  WorktreesPageProps,
  SpaceSettingsPageProps,
  FolderPageProps,
  SpacePageProps,
  HomePageProps,
  RecentPageProps,
} from "./page.types";
import type { ComponentType } from "react";
import type { WorkspaceShellProps } from "./shell.types";
import { wikiMode } from "./wiki";

export interface ModeDefinition {
  readonly pages: {
    readonly repositories: ComponentType;
    readonly recent: ComponentType<RecentPageProps>;
    readonly issueList: ComponentType<IssueListPageProps>;
    readonly issueDetail: ComponentType<IssueDetailPageProps>;
    readonly issues: ComponentType<IssuePageProps>;
    readonly worktrees: ComponentType<WorktreesPageProps>;
    readonly trash: ComponentType<SpaceSettingsPageProps>;
    readonly members: ComponentType<SpaceSettingsPageProps>;
    readonly settings: ComponentType<SpaceSettingsPageProps>;
    readonly folder: ComponentType<FolderPageProps>;
    readonly space: ComponentType<SpacePageProps>;
    readonly home: ComponentType<HomePageProps>;
    readonly agents: ComponentType<{ readonly spaceId: string; readonly prompt?: string | undefined }>;
    readonly agentSession: ComponentType<{ readonly sessionId: string }>;
  };
  readonly Shell: ComponentType<WorkspaceShellProps>;
}

export const modes = {
  wiki: wikiMode,
} as const satisfies Record<string, ModeDefinition>;

export function useModeDefinition(): ModeDefinition {
  return modes.wiki;
}

export { WorkspaceLayout } from "./workspace-layout";
export type { WorkspaceShellProps } from "./shell.types";
export type { IssuePageProps, HomeView } from "./page.types";
