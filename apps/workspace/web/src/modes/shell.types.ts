import type { PropsWithChildren, ReactNode } from "react";

export type WorkspaceView = "home" | "trash" | "worktrees" | "members";

export type WorkspaceShellProps = PropsWithChildren<{
  readonly selectedSpaceId?: string;
  readonly selectedNodeId?: string;
  readonly selectedNodePath?: readonly string[];
  readonly selectedView?: WorkspaceView;
  readonly immersive?: boolean;
  readonly contentMode?: "default" | "editor";
  readonly headerTitle?: ReactNode;
  readonly headerContent?: ReactNode;
  readonly headerActions?: ReactNode;
}>;
