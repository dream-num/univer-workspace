/**
 * The Univer Workspace service: the capability plugin's own cordis Service
 * that sibling host plugins (tools, skills, web routes) consume. It mirrors
 * the Service/Provider layering of dsh-univer-office, on the remote-Unit
 * model.
 * @module dsh-univer-workspace-plugin/service
 */

import type {
  PullRequestState,
  WorkspaceWorktree,
} from "@univerjs/univer-workspace-client-core/product";
import type { WorktreeListQuery, WorktreeSummaryPage } from "../shared/state.ts";
import type {
  DownloadedBlob,
  ReplaceBlobInput,
  BlobReplacementResult,
  UploadBlobInput,
  BlobUploadResult,
} from "../provider/blob-api.ts";
import { Service } from "@deepseek-ai/cordis";
import type { Context } from "@deepseek-ai/cordis";
import type {
  CollaborationRuntimeValue,
  CollaborationUnitData,
} from "@univer-cli/univer-collaboration-runtime";
import type { ContentInspectionResult } from "@univer-cli/content-inspection";
import type {
  IssueChange,
  IssueDetailView,
  IssueListView,
  IssueSets,
  IssueSummaryView,
  ListIssuesQuery,
} from "../provider/issues-api.ts";
import type {
  ExportOfficeFileInput,
  ExportedOfficeFile,
  ImportWorktreeOfficeFileInput,
} from "../provider/local-exchange.ts";
import type {
  CreatedDocument,
  CreateWorktreeLocalUnitInput,
  OpenedWorktreeUnit,
  WorktreeStateView,
  WorktreeSummary,
  WorktreeUnitDescriptor,
} from "../provider/workspace-api.ts";
import type { WorkspaceRuntimeScope } from "../runtime/target.js";
import type {
  DocumentListOptions,
  WorkspaceDocument,
  WorkspaceDocumentOpen,
  WorkspaceSpace,
} from "../shared/wire.ts";
import type { DocumentFileState } from "../shared/state.ts";
import type { JsonValue } from "../json-value.ts";

/** The current User's accessible Spaces, with any existing local registrations. */
export interface ReconciledSpaces {
  readonly spaces: readonly WorkspaceSpace[];
}

/** A session's resolved Space scope. */
export interface SpaceScope {
  readonly userId: string;
  readonly spaceId: string;
}

/** Input for creating a Univer document. */
export interface CreateDocumentInput {
  readonly spaceId: string;
  readonly parentNodeId: string | null;
  readonly name: string;
  readonly unitType: "sheet" | "doc" | "slide" | "board" | "base";
  readonly initialData?: JsonValue;
}

/** Input for running the Facade API against a Unit. */
export interface EditUnitInput {
  readonly scope: WorkspaceRuntimeScope;
  readonly unitId: string;
  readonly unitType: "sheet" | "doc" | "slide" | "board" | "base";
  /** Optional expected head revision; omitted means synchronize to the current head. */
  readonly revision?: number;
  readonly code: string;
}

/** Input for the structured, read-only content inspection surface. */
export interface InspectUnitInput {
  readonly scope: WorkspaceRuntimeScope;
  readonly unitId: string;
  readonly unitType: "sheet" | "doc" | "slide" | "base" | "board";
  readonly revision?: number;
  /** Office-style selector, e.g. `'Sheet 1'!A1:D20`; omitted means overview. */
  readonly range?: string;
}

/** The public surface of the Univer Workspace capability service. */
export abstract class UniverWorkspaceService extends Service {
  constructor(ctx: Context) {
    super(ctx, "univerWorkspace");
  }

  /** List accessible Spaces without adding them to the local session list. */
  abstract listSpaces(userId: string): Promise<ReconciledSpaces>;

  /** Explicitly add one accessible Space to the local DSH workspace registry. */
  abstract addSpace(userId: string, spaceId: string): Promise<{ dshWorkspaceId: string; path: string }>;

  /** List a Space's Nodes, with optional hierarchy/search/resource filters. */
  abstract listDocuments(
    userId: string,
    spaceId: string,
    options?: DocumentListOptions,
  ): Promise<readonly WorkspaceDocument[]>;

  /** Open one Resource's editor descriptor. */
  abstract openDocument(userId: string, resourceId: string): Promise<WorkspaceDocumentOpen>;

  /** Read Blob metadata without downloading content. */
  abstract getBlob(userId: string, resourceId: string): Promise<WorkspaceDocument>;

  /** Create and publish a Blob through an Upload Session. */
  abstract uploadBlob(userId: string, input: UploadBlobInput): Promise<BlobUploadResult>;

  /** Download published Blob bytes with their content validator. */
  abstract downloadBlob(userId: string, resourceId: string): Promise<DownloadedBlob>;

  /** Replace published Blob bytes using the downloaded ETag. */
  abstract replaceBlob(userId: string, input: ReplaceBlobInput): Promise<BlobReplacementResult>;

  /** Resolve a trunk Unit id to its Resource/Space descriptor for ACL checks. */
  abstract resolveUnitResource(userId: string, unitId: string): Promise<WorkspaceDocumentOpen>;

  /** Create a Univer document in a Space. */
  abstract createDocument(userId: string, input: CreateDocumentInput): Promise<CreatedDocument>;

  /** Create a User Worktree. */
  abstract createWorktree(
    userId: string,
    input: { name: string; summary: string | null },
  ): Promise<WorktreeSummary>;

  /** Fetch a complete Worktree descriptor after a lifecycle mutation. */
  abstract getWorktreeDetail(userId: string, worktreeId: string): Promise<WorktreeStateView>;

  /** List one page of visible summaries without fetching Unit details. */
  abstract listWorktrees(userId: string, query?: WorktreeListQuery): Promise<WorktreeSummaryPage>;

  /** Add an existing trunk Resource to a Worktree and return its mapped Unit. */
  abstract addWorktreeTrunkUnit(
    userId: string,
    worktreeId: string,
    resourceId: string,
  ): Promise<WorktreeUnitDescriptor>;

  /** Create a new Unit owned by a Worktree. */
  abstract createWorktreeLocalUnit(
    userId: string,
    input: CreateWorktreeLocalUnitInput,
  ): Promise<WorktreeUnitDescriptor>;

  /** Mark a draft Unit for deletion or undo that intent. */
  abstract setWorktreeUnitRemoved(
    userId: string,
    worktreeId: string,
    unitId: string,
    removed: boolean,
  ): Promise<WorktreeUnitDescriptor>;

  /** Open a Worktree Unit. */
  abstract openWorktreeUnit(
    userId: string,
    worktreeId: string,
    unitId: string,
    mode: "draft" | "trunk" | "mergePreview",
  ): Promise<OpenedWorktreeUnit>;

  /** Mark a Worktree ready to merge. */
  abstract markWorktreeReady(userId: string, worktreeId: string): Promise<WorktreeSummary>;

  /** Discard a Worktree. */
  abstract discardWorktree(userId: string, worktreeId: string): Promise<WorktreeSummary>;

  /** Merge a Worktree. */
  abstract mergeWorktree(userId: string, worktreeId: string): Promise<WorktreeSummary>;

  /** Reopen a ready Worktree back to draft. */
  abstract reopenWorktree(userId: string, worktreeId: string): Promise<WorktreeSummary>;

  abstract listPullRequests(
    userId: string,
    spaceId: string,
    state: PullRequestState,
  ): Promise<readonly PullRequestSummary[]>;

  /** List Team Space Issues in one Space, or across the user's Team Spaces when no Space is given. */
  abstract listIssues(userId: string, query: ListIssuesQuery): Promise<IssueListView>;

  /** Read one Issue; `sets` carries the IDs needed for a full-set update. */
  abstract readIssue(
    userId: string,
    spaceId: string,
    number: number,
    options: { readonly timeline: boolean },
  ): Promise<{ readonly view: IssueDetailView; readonly sets: IssueSets }>;

  /** Open an Issue. */
  abstract createIssue(
    userId: string,
    spaceId: string,
    input: IssueChange & { readonly title: string },
  ): Promise<IssueSummaryView>;

  /** Change an Issue's text, state, or whole label/assignee/file sets. */
  abstract updateIssue(
    userId: string,
    spaceId: string,
    number: number,
    change: IssueChange,
  ): Promise<IssueSummaryView>;

  /** Comment on an Issue. */
  abstract commentOnIssue(
    userId: string,
    spaceId: string,
    number: number,
    body: string,
  ): Promise<{ readonly id: string }>;

  /** A Space's Issue labels, for resolving names to IDs. */
  abstract listIssueLabels(
    userId: string,
    spaceId: string,
  ): Promise<readonly { readonly id: string; readonly name: string }[]>;

  /** Collaboration state for one document (trunk viewer + related worktrees). */
  abstract getFileState(userId: string, resourceId: string): Promise<DocumentFileState>;

  /** Collaboration state for one worktree key (first unit anchors the viewer). */
  abstract getWorktreeFileState(userId: string, worktreeId: string): Promise<DocumentFileState>;

  /** Drive a review transition from the browser surfaces. */
  abstract transitionWorktree(
    userId: string,
    worktreeId: string,
    action: "ready" | "reopen" | "merge" | "discard",
  ): Promise<WorktreeSummary>;

  /** Read one Unit's data with the Facade API. */
  abstract readUnit(userId: string, input: EditUnitInput): Promise<CollaborationRuntimeValue>;

  /** Read current native content with its authoritative same-lease revision metadata. */
  abstract readUnitWithRevision(
    userId: string,
    input: EditUnitInput,
  ): Promise<{ readonly value: CollaborationRuntimeValue; readonly revision: number }>;

  /** Inspect stable structured Unit content with the SDK inspection contract. */
  abstract inspectUnit(userId: string, input: InspectUnitInput): Promise<ContentInspectionResult>;

  /** Export synchronized UnitData for inspection, markdown, HTML view, and render tools. */
  abstract exportUnitData(
    userId: string,
    input: {
      readonly scope: WorkspaceRuntimeScope;
      readonly unitId: string;
      readonly unitType: "sheet" | "doc" | "slide" | "board" | "base";
      readonly revision?: number;
    },
  ): Promise<CollaborationUnitData>;

  /** Upload an Office file and create a new Unit inside a draft Worktree on the server. */
  abstract importWorktreeOfficeFile(
    userId: string,
    input: ImportWorktreeOfficeFileInput,
  ): Promise<WorktreeUnitDescriptor>;

  /** Export a Worktree or Trunk Unit to Office bytes on the server. */
  abstract exportOfficeFile(
    userId: string,
    input: ExportOfficeFileInput,
  ): Promise<ExportedOfficeFile>;

  /** Execute a write in Worktree scope and commit the resulting changeset. */
  abstract editUnit(
    userId: string,
    input: EditUnitInput,
  ): Promise<{ committed: boolean; value: CollaborationRuntimeValue; revision?: number }>;

  /**
   * Resolve a session's Space scope from its working directory. The dsh
   * workspace registry canonicalizes the path; the space-links table then
   * yields `{ userId, spaceId }`.
   */
  abstract resolveSpaceForSession(cwd: string): Promise<SpaceScope | undefined>;
}

declare module "@deepseek-ai/cordis" {
  interface Context {
    univerWorkspace: UniverWorkspaceService;
  }
}

export interface PullRequestSummary {
  readonly number: number | null;
  readonly worktreeId: string;
  readonly name: string;
  readonly state: WorkspaceWorktree["state"];
  readonly creator: NonNullable<WorkspaceWorktree["creator"]> | null;
  readonly visibility: NonNullable<WorkspaceWorktree["visibility"]> | null;
  readonly url: string;
}
