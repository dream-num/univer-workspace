import { randomUUID } from "node:crypto";
import { resolveStoredSpaceAccess, type SpaceLinkSharing } from "../../../modules/access/index.js";
import { spaceDeleteForbidden, spaceNotFound, spaceUpdateForbidden } from "../../../modules/spaces/spaces.errors.js";
import type {
  CreateTeamSpaceInput, DeletedTeamSpace, SpaceListEntry, SpaceListScope, SpaceSettingsPatch, SpacesRepository, SpaceUpdateGuards, UpdatedSpaceSettings,
} from "../../../modules/spaces/spaces.repository.js";
import type { SpaceStar } from "../../../modules/spaces/spaces.types.js";
import { assertTeamSpaceQuota, spaceMemberJoin, visibleSpaceSql } from "../access/access.repository.js";
import type { SqliteDatabase } from "../connection.js";
import { findSpaceView, listSpaceViews } from "./space-views.js";

export class SqliteSpacesRepository implements SpacesRepository {
  constructor(private readonly _database: SqliteDatabase) {}

  async listViews(userId: string, scope: SpaceListScope): Promise<SpaceListEntry[]> {
    return listSpaceViews(this._database, userId, scope);
  }

  async getView(userId: string, spaceId: string): Promise<SpaceListEntry | null> {
    return findSpaceView(this._database, userId, { spaceId });
  }

  async findViewByFullName(userId: string, username: string, slug: string): Promise<SpaceListEntry | null> {
    return findSpaceView(this._database, userId, { username, slug });
  }

  async getStar(userId: string, spaceId: string): Promise<SpaceStar | null> {
    return this._readStar(userId, spaceId);
  }

  async setStar(userId: string, spaceId: string, starred: boolean, createdAt: number): Promise<SpaceStar | null> {
    return this._database.transaction((database) => {
      if (!findSpaceView(this._database, userId, { spaceId })) return null;
      if (starred) {
        database.prepare(`INSERT INTO space_stars (space_id, user_id, created_at)
          VALUES (?, ?, ?) ON CONFLICT (space_id, user_id) DO NOTHING`).run(spaceId, userId, createdAt);
      } else {
        database.prepare("DELETE FROM space_stars WHERE space_id = ? AND user_id = ?").run(spaceId, userId);
      }
      const result = this._readStar(userId, spaceId);
      if (!result) throw spaceNotFound();
      return result;
    });
  }

  async createTeamSpace(input: CreateTeamSpaceInput): Promise<SpaceListEntry | null> {
    return this._database.transaction((database) => {
      assertTeamSpaceQuota(database, input.ownerUserId);
      const insert = database.prepare(`
        INSERT INTO spaces (id, type, name, slug, public_read, proposals, owner_user_id, created_at, updated_at)
        SELECT $id, 'team', $name, $slug, $publicRead, $proposals, $ownerUserId, $createdAt, $createdAt
        WHERE NOT EXISTS (SELECT 1 FROM forks WHERE owner_user_id = $ownerUserId AND name = $slug)
        ON CONFLICT (owner_user_id, slug) WHERE slug IS NOT NULL DO NOTHING
      `);
      let slug = input.slug ?? input.slugBase;
      for (let attempt = 2; ; attempt += 1) {
        const result = insert.run({
          id: input.id, name: input.name, slug, publicRead: Number(input.publicRead), proposals: input.proposals, ownerUserId: input.ownerUserId, createdAt: input.createdAt,
        });
        if (result.changes) break;
        if (input.slugBase === undefined) return null;
        const suffix = `-${attempt}`;
        slug = input.slugBase.slice(0, 100 - suffix.length) + suffix;
      }
      const space = findSpaceView(this._database, input.ownerUserId, { spaceId: input.id });
      if (!space) throw spaceNotFound();
      return space;
    });
  }

  async updateSettings(
    userId: string, spaceId: string, settings: SpaceSettingsPatch, updatedAt: number, guards: SpaceUpdateGuards,
  ): Promise<UpdatedSpaceSettings | null> {
    return this._database.transaction((database) => {
      const before = findSpaceView(this._database, userId, { spaceId });
      if (!before) throw spaceNotFound();
      if (!resolveStoredSpaceAccess(userId, before)?.capabilities.renameSpace) throw spaceUpdateForbidden();
      guards.publicRead(before.publicRead ? "public" : null);
      guards.linkSharing(before.linkSharing === "off" ? null : before.linkSharing);
      if (settings.slug !== undefined && database.prepare(`
        SELECT 1 FROM spaces WHERE owner_user_id = $owner AND slug = $slug AND id <> $spaceId
        UNION ALL SELECT 1 FROM forks WHERE owner_user_id = $owner AND name = $slug
      `).get({ owner: before.ownerUserId, slug: settings.slug, spaceId })) return null;

      const assignments = ["updated_at = ?"];
      const values: (string | number | null)[] = [updatedAt];
      for (const [column, value] of [
        ["name", settings.name], ["description", settings.description], ["public_read", settings.publicRead], ["slug", settings.slug], ["proposals", settings.proposals], ["accept_after_hours", settings.acceptAfterHours], ["landing", settings.landing], ["link_sharing", settings.linkSharing],
      ] as const) {
        if (value === undefined) continue;
        assignments.push(`${column} = ?`);
        values.push(typeof value === "boolean" ? Number(value) : value);
      }
      database.prepare(`UPDATE spaces SET ${assignments.join(", ")} WHERE id = ?`).run(...values, spaceId);
      const after = findSpaceView(this._database, userId, { spaceId });
      if (!after) throw spaceNotFound();
      const accessNarrowed =
        (before.publicRead && !after.publicRead) ||
        linkSharingRank(after.linkSharing) < linkSharingRank(before.linkSharing);
      return { space: after, accessNarrowed };
    });
  }

  async deleteTeamSpace(userId: string, spaceId: string, deletedAt: number): Promise<DeletedTeamSpace> {
    return this._database.transaction((database) => {
      const before = findSpaceView(this._database, userId, { spaceId });
      if (!before) throw spaceNotFound();
      if (!resolveStoredSpaceAccess(userId, before)?.capabilities.deleteSpace) throw spaceDeleteForbidden();

      const unitRows = database.prepare(`
        SELECT univer.unit_id
        FROM univer_resources AS univer
        JOIN resources AS resource ON resource.id = univer.resource_id
        JOIN nodes AS node ON node.id = resource.node_id
        WHERE node.space_id = ?
      `).all(spaceId) as unknown as Array<{ readonly unit_id: string }>;

      const activeWorktreeRows = database.prepare(`
        SELECT id FROM worktrees WHERE team_space_id = ? AND processed_at IS NULL
      `).all(spaceId) as unknown as Array<{ readonly id: string }>;

      const audienceRows = database.prepare(`
        SELECT owner_user_id AS user_id FROM spaces WHERE id = ?
        UNION
        SELECT user_id FROM space_members WHERE space_id = ?
        UNION
        SELECT creator_user_id AS user_id FROM worktrees WHERE team_space_id = ?
      `).all(spaceId, spaceId, spaceId) as unknown as Array<{ readonly user_id: string }>;

      const enqueueDeletion = database.prepare(`
        INSERT INTO object_deletion_jobs
          (id, object_key, reason, next_attempt_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (object_key) DO NOTHING
      `);
      const enqueue = (keys: Array<{ readonly object_key: string }>, reason: string) => {
        for (const row of keys) {
          enqueueDeletion.run(randomUUID(), row.object_key, reason, deletedAt, deletedAt, deletedAt);
        }
      };

      const affectedWorktreeUnitFilter = `
        target.worktree_id IN (SELECT id FROM worktrees WHERE team_space_id = $spaceId)
        OR EXISTS (
          SELECT 1
          FROM worktree_units AS wu
          JOIN resources AS r ON r.id = wu.resource_id
          JOIN nodes AS n ON n.id = r.node_id
          WHERE n.space_id = $spaceId
            AND wu.worktree_id = target.worktree_id
            AND wu.unit_id = target.unit_id
        )
        OR EXISTS (
          SELECT 1
          FROM worktree_node_intents AS intent
          WHERE intent.target_space_id = $spaceId
            AND intent.worktree_id = target.worktree_id
            AND intent.unit_id = target.unit_id
        )
      `;

      const trunkUnitSubquery = `
        SELECT univer.unit_id
        FROM univer_resources AS univer
        JOIN resources AS resource ON resource.id = univer.resource_id
        JOIN nodes AS node ON node.id = resource.node_id
        WHERE node.space_id = $spaceId
      `;

      enqueue(
        database.prepare(`
          SELECT blob.object_key
          FROM blob_resources AS blob
          JOIN resources AS resource ON resource.id = blob.resource_id
          JOIN nodes AS node ON node.id = resource.node_id
          WHERE node.space_id = ?
        `).all(spaceId) as unknown as Array<{ readonly object_key: string }>,
        "blob_resource_deleted",
      );

      enqueue(
        database.prepare(`
          SELECT object_key FROM blob_upload_sessions WHERE target_space_id = ?
        `).all(spaceId) as unknown as Array<{ readonly object_key: string }>,
        "blob_upload_abandoned",
      );

      enqueue(
        database.prepare(`
          SELECT object_key FROM html_view_drafts WHERE space_id = ? AND state <> 'published'
        `).all(spaceId) as unknown as Array<{ readonly object_key: string }>,
        "blob_upload_abandoned",
      );

      const skillDraftRows = database.prepare(`
        SELECT files FROM skill_drafts WHERE space_id = ? AND state <> 'published'
      `).all(spaceId) as unknown as Array<{ readonly files: string }>;
      enqueue(collectSkillDraftObjectKeys(skillDraftRows), "blob_upload_abandoned");

      enqueue(
        database.prepare(`
          SELECT object_key
          FROM univer_assets
          WHERE worktree_id IS NULL AND unit_id IN (${trunkUnitSubquery})
        `).all({ spaceId }) as unknown as Array<{ readonly object_key: string }>,
        "univer_unit_deleted",
      );

      enqueue(
        database.prepare(`
          SELECT target.object_key
          FROM univer_assets AS target
          WHERE target.worktree_id IS NOT NULL AND (${affectedWorktreeUnitFilter})
        `).all({ spaceId }) as unknown as Array<{ readonly object_key: string }>,
        "worktree_asset_expired",
      );

      enqueue(
        database.prepare(`
          SELECT target.object_key
          FROM univer_asset_uploads AS target
          WHERE (target.worktree_id IS NULL AND target.unit_id IN (${trunkUnitSubquery}))
             OR (target.worktree_id IS NOT NULL AND (${affectedWorktreeUnitFilter}))
        `).all({ spaceId }) as unknown as Array<{ readonly object_key: string }>,
        "univer_asset_upload_abandoned",
      );

      database.prepare(`
        DELETE FROM univer_asset_uploads AS target
        WHERE (target.worktree_id IS NULL AND target.unit_id IN (${trunkUnitSubquery}))
           OR (target.worktree_id IS NOT NULL AND (${affectedWorktreeUnitFilter}))
      `).run({ spaceId });

      database.prepare(`
        DELETE FROM univer_assets AS target
        WHERE (target.worktree_id IS NULL AND target.unit_id IN (${trunkUnitSubquery}))
           OR (target.worktree_id IS NOT NULL AND (${affectedWorktreeUnitFilter}))
      `).run({ spaceId });

      database.prepare(`
        DELETE FROM worktree_units
        WHERE worktree_id NOT IN (SELECT id FROM worktrees WHERE team_space_id = $spaceId)
          AND (
            resource_id IN (
              SELECT resource.id
              FROM resources AS resource
              JOIN nodes AS node ON node.id = resource.node_id
              WHERE node.space_id = $spaceId
            )
            OR EXISTS (
              SELECT 1
              FROM worktree_node_intents AS intent
              WHERE intent.target_space_id = $spaceId
                AND intent.worktree_id = worktree_units.worktree_id
                AND intent.unit_id = worktree_units.unit_id
            )
          )
      `).run({ spaceId });

      database.prepare("DELETE FROM worktree_node_intents WHERE target_space_id = ?").run(spaceId);
      database.prepare("DELETE FROM worktrees WHERE team_space_id = ?").run(spaceId);
      database.prepare("DELETE FROM blob_upload_sessions WHERE target_space_id = ?").run(spaceId);

      const nodeRows = database.prepare(`
        WITH RECURSIVE tree(id, depth) AS (
          SELECT id, 0 FROM nodes WHERE space_id = ? AND parent_id IS NULL
          UNION ALL
          SELECT child.id, tree.depth + 1
          FROM nodes AS child
          JOIN tree ON child.parent_id = tree.id
        )
        SELECT id FROM tree ORDER BY depth DESC
      `).all(spaceId) as unknown as Array<{ readonly id: string }>;
      const removeNode = database.prepare("DELETE FROM nodes WHERE id = ?");
      for (const row of nodeRows) removeNode.run(row.id);

      database.prepare("DELETE FROM trash_batches WHERE space_id = ?").run(spaceId);
      database.prepare("DELETE FROM html_view_drafts WHERE space_id = ?").run(spaceId);
      database.prepare("DELETE FROM skill_drafts WHERE space_id = ?").run(spaceId);
      database.prepare("DELETE FROM spaces WHERE id = ? AND type = 'team'").run(spaceId);

      return {
        unitIds: unitRows.map((row) => row.unit_id),
        activeWorktreeIds: activeWorktreeRows.map((row) => row.id),
        audienceUserIds: audienceRows.map((row) => row.user_id),
      };
    });
  }

  private _readStar(userId: string, spaceId: string): SpaceStar | null {
    const row = this._database.connection.prepare(`
      SELECT (SELECT COUNT(*) FROM space_stars WHERE space_id = spaces.id) AS starCount,
             EXISTS (SELECT 1 FROM space_stars WHERE space_id = spaces.id AND user_id = $userId) AS starred
      FROM spaces ${spaceMemberJoin}
      WHERE spaces.id = $spaceId AND ${visibleSpaceSql}
    `).get({ userId, spaceId }) as { starCount: number; starred: number } | undefined;
    return row ? { starred: Boolean(row.starred), starCount: row.starCount } : null;
  }
}

function collectSkillDraftObjectKeys(
  rows: readonly { readonly files: unknown }[],
): Array<{ readonly object_key: string }> {
  const keys: Array<{ readonly object_key: string }> = [];
  for (const row of rows) {
    const parsed: unknown = typeof row.files === "string" ? JSON.parse(row.files) : row.files;
    if (!Array.isArray(parsed)) continue;
    for (const entry of parsed) {
      if (entry && typeof entry === "object" && typeof (entry as { objectKey?: unknown }).objectKey === "string") {
        keys.push({ object_key: (entry as { objectKey: string }).objectKey });
      }
    }
  }
  return keys;
}

function linkSharingRank(value: SpaceLinkSharing): number {
  return value === "editor" ? 2 : value === "viewer" ? 1 : 0;
}
