import { createContext, useContext } from "react";
import type { WorkspaceShellProps } from "./shell.types";

export type WorkspaceShellConfig = Omit<WorkspaceShellProps, "children">;

export interface WorkspaceShellHostController {
  readonly register: (ownerId: symbol, config: WorkspaceShellConfig) => void;
  readonly unregister: (ownerId: symbol) => void;
}

export const WorkspaceShellHostContext = createContext<WorkspaceShellHostController | null>(null);

export function useIsInsideWorkspaceShell(): boolean {
  return useContext(WorkspaceShellHostContext) !== null;
}
