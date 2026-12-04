import type { ExposureGuard, SpaceLanding, SpaceLinkSharing, StoredSpaceAccess } from "../access/index.js";
import type { SpaceProposals, SpaceStar } from "./spaces.types.js";

export interface SpaceListEntry extends StoredSpaceAccess {
  readonly ownerUsername: string;
  readonly description: string;
  readonly slug: string | null;
  readonly proposals: SpaceProposals;
  readonly acceptAfterHours: number | null;
}

export type SpaceListScope = "mine" | "starred" | "explore";

export type CreateTeamSpaceInput = {
  readonly id: string;
  readonly name: string;
  readonly publicRead: boolean;
  readonly proposals: SpaceProposals;
  readonly ownerUserId: string;
  readonly createdAt: number;
} & (
  | { readonly slug: string; readonly slugBase?: never }
  | { readonly slugBase: string; readonly slug?: never }
);

export interface SpaceSettingsPatch {
  readonly name?: string;
  readonly slug?: string;
  readonly description?: string;
  readonly publicRead?: boolean;
  readonly proposals?: SpaceProposals;
  readonly acceptAfterHours?: number | null;
  readonly landing?: SpaceLanding;
  readonly linkSharing?: SpaceLinkSharing;
}

export interface SpaceUpdateGuards {
  readonly publicRead: ExposureGuard<"public">;
  readonly linkSharing: ExposureGuard<"editor" | "viewer">;
}

export interface UpdatedSpaceSettings {
  readonly space: SpaceListEntry;
  readonly accessNarrowed: boolean;
}

export interface DeletedTeamSpace {
  readonly unitIds: readonly string[];
  readonly activeWorktreeIds: readonly string[];
  readonly audienceUserIds: readonly string[];
}

export interface SpacesRepository {
  listViews(userId: string, scope: SpaceListScope): Promise<SpaceListEntry[]>;
  getView(userId: string, spaceId: string): Promise<SpaceListEntry | null>;
  findViewByFullName(userId: string, username: string, slug: string): Promise<SpaceListEntry | null>;
  getStar(userId: string, spaceId: string): Promise<SpaceStar | null>;
  setStar(userId: string, spaceId: string, starred: boolean, createdAt: number): Promise<SpaceStar | null>;
  /**
   * Returns null on an explicit slug conflict. A generated slug is allocated with the insert, and the
   * owner's Team Space quota is checked in the same transaction.
   */
  createTeamSpace(input: CreateTeamSpaceInput): Promise<SpaceListEntry | null>;
  /** Writes only the supplied fields. Returns null on a slug conflict. */
  updateSettings(
    userId: string, spaceId: string, settings: SpaceSettingsPatch, updatedAt: number, guards: SpaceUpdateGuards,
  ): Promise<UpdatedSpaceSettings | null>;
  /**
   * Permanently removes a Team Space and all of its product records, queuing every associated
   * BlobStore object key in `object_deletion_jobs` inside the same transaction.
   */
  deleteTeamSpace(userId: string, spaceId: string, deletedAt: number): Promise<DeletedTeamSpace>;
}
