import {
  createContext,
  createElement,
  useContext,
  useLayoutEffect,
  type PropsWithChildren,
} from "react";
import { createPortal } from "react-dom";
import type { RepositoryTab } from "./repository/repository-tabs";
import type { RepositoryGlobalView } from "./shell.types";

export interface WorkspaceHeaderSlots {
  readonly contentSlot: HTMLElement | null;
  readonly actionsSlot: HTMLElement | null;
  readonly setContentSlot: (element: HTMLElement | null) => void;
  readonly setActionsSlot: (element: HTMLElement | null) => void;
}

export interface WorkspaceShellOverride {
  readonly headerTitle?: string | undefined;
  readonly selectedSpaceId?: string | undefined;
  readonly repositoryTab?: RepositoryTab | undefined;
  readonly repositoryView?: RepositoryGlobalView | undefined;
}

export const WorkspaceHeaderSlotsContext = createContext<WorkspaceHeaderSlots | null>(null);
export const WorkspaceShellOverrideContext = createContext<
  ((override: WorkspaceShellOverride | null) => void) | null
>(null);

export function useIsInsideWorkspaceShell(): boolean {
  return useContext(WorkspaceHeaderSlotsContext) !== null;
}

/** DOM anchor rendered inside a shell header for page-owned search/filter controls. */
export function WorkspaceHeaderContentSlot() {
  const slots = useContext(WorkspaceHeaderSlotsContext);
  if (!slots) return null;
  return createElement("div", { ref: slots.setContentSlot, className: "contents" });
}

/** DOM anchor rendered inside a shell header for page-owned action controls. */
export function WorkspaceHeaderActionsSlot() {
  const slots = useContext(WorkspaceHeaderSlotsContext);
  if (!slots) return null;
  return createElement("div", { ref: slots.setActionsSlot, className: "contents" });
}

/** Portals page-owned header content (such as search inputs) into the active shell header. */
export function WorkspaceHeaderContent({ children }: PropsWithChildren) {
  const slots = useContext(WorkspaceHeaderSlotsContext);
  if (!slots?.contentSlot) return null;
  return createPortal(children, slots.contentSlot);
}

/** Portals page-owned header actions (such as document sharing controls) into the active shell header. */
export function WorkspaceHeaderActions({ children }: PropsWithChildren) {
  const slots = useContext(WorkspaceHeaderSlotsContext);
  if (!slots?.actionsSlot) return null;
  return createPortal(children, slots.actionsSlot);
}

/** Allows pages with async client-only metadata (e.g. IndexedDB agent sessions) to refine shell title/scope. */
export function useWorkspaceShellOverride(override: WorkspaceShellOverride | null): void {
  const setOverride = useContext(WorkspaceShellOverrideContext);
  const headerTitle = override?.headerTitle;
  const selectedSpaceId = override?.selectedSpaceId;
  const repositoryTab = override?.repositoryTab;
  const repositoryView = override?.repositoryView;
  useLayoutEffect(() => {
    if (!setOverride) return;
    if (
      headerTitle === undefined &&
      selectedSpaceId === undefined &&
      repositoryTab === undefined &&
      repositoryView === undefined
    ) {
      setOverride(null);
      return;
    }
    setOverride({ headerTitle, selectedSpaceId, repositoryTab, repositoryView });
    return () => setOverride(null);
  }, [setOverride, headerTitle, selectedSpaceId, repositoryTab, repositoryView]);
}
