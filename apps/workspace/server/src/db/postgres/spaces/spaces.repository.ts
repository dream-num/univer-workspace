import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { resolveStoredSpaceAccess, type SpaceLinkSharing } from "../../../modules/access/index.js";
import { spaceDeleteForbidden, spaceNotFound, spaceUpdateForbidden } from "../../../modules/spaces/spaces.errors.js";
import type {
  CreateTeamSpaceInput, DeletedTeamSpace, SpaceListEntry, SpaceListScope, SpaceSettingsPatch, SpacesRepository, SpaceUpdateGuards, UpdatedSpaceSettings,
} from "../../../modules/spaces/spaces.repository.js";
import type { SpaceStar } from "../../../modules/spaces/spaces.types.js";
import { assertTeamSpaceQuota } from "../access/access.repository.js";
import { withPostgresTransaction } from "../transaction.js";
import { findSpaceView, listSpaceViews, readSpaceStar } from "./space-views.js";

export class PostgresSpacesRepository implements SpacesRepository {
  constructor(private readonly pool: Pool) {}

  listViews(userId: string, scope: SpaceListScope): Promise<SpaceListEntry[]> {
    return listSpaceViews(this.pool, userId, scope);
  }

  getView(userId: string, spaceId: string): Promise<SpaceListEntry | null> {
    return findSpaceView(this.pool, userId, { spaceId });
  }

  findViewByFullName(userId: string, username: string, slug: string): Promise<SpaceListEntry | null> {
    return findSpaceView(this.pool, userId, { username, slug });
  }

  getStar(userId: string, spaceId: string): Promise<SpaceStar | null> {
    return readSpaceStar(this.pool, userId, spaceId);
  }

  setStar(userId: string, spaceId: string, starred: boolean, createdAt: number): Promise<SpaceStar | null> {
    return withPostgresTransaction(this.pool, async (client) => {
      if (!(await findSpaceView(client, userId, { spaceId }))) return null;
      if (starred) {
        await client.query(`
          INSERT INTO space_stars (space_id, user_id, created_at) VALUES ($1, $2, $3)
          ON CONFLICT (space_id, user_id) DO NOTHING`, [spaceId, userId, createdAt]);
      } else {
        await client.query("DELETE FROM space_stars WHERE space_id = $1 AND user_id = $2", [spaceId, userId]);
      }
      const star = await readSpaceStar(client, userId, spaceId);
      if (!star) throw spaceNotFound();
      return star;
    });
  }

  createTeamSpace(input: CreateTeamSpaceInput): Promise<SpaceListEntry | null> {
    return withPostgresTransaction(this.pool, async (client) => {
      await assertTeamSpaceQuota(client, input.ownerUserId);
      let slug = input.slug ?? input.slugBase;
      for (let attempt = 2; ; attempt += 1) {
        const inserted = await client.query(`
          INSERT INTO spaces (id, type, name, slug, public_read, owner_user_id, created_at, updated_at, proposals)
          SELECT $1, 'team', $2, $3::text, $4, $5, $6, $6, $7
          WHERE NOT EXISTS (SELECT 1 FROM forks WHERE owner_user_id = $5 AND lower(name COLLATE "C") = lower($3::text COLLATE "C"))
          ON CONFLICT (owner_user_id, lower(slug COLLATE "C")) WHERE slug IS NOT NULL DO NOTHING`,
          [input.id, input.name, slug, input.publicRead, input.ownerUserId, input.createdAt, input.proposals],
        );
        if (inserted.rowCount) break;
        if (input.slugBase === undefined) return null;
        const suffix = `-${attempt}`;
        slug = input.slugBase.slice(0, 100 - suffix.length) + suffix;
      }
      const space = await findSpaceView(client, input.ownerUserId, { spaceId: input.id });
      if (!space) throw spaceNotFound();
      return space;
    });
  }

  async updateSettings(
    userId: string, spaceId: string, settings: SpaceSettingsPatch, updatedAt: number, guards: SpaceUpdateGuards,
  ): Promise<UpdatedSpaceSettings | null> {
    try {
      return await withPostgresTransaction(this.pool, async (client) => {
        const before = await findSpaceView(client, userId, { spaceId });
        if (!before) throw spaceNotFound();
        if (!resolveStoredSpaceAccess(userId, before)?.capabilities.renameSpace) throw spaceUpdateForbidden();
        guards.publicRead(before.publicRead ? "public" : null);
        guards.linkSharing(before.linkSharing === "off" ? null : before.linkSharing);
        if (settings.slug !== undefined && (await client.query(
          `SELECT 1 FROM forks WHERE owner_user_id = $1 AND lower(name COLLATE "C") = lower($2::text COLLATE "C")`,
          [before.ownerUserId, settings.slug],
        )).rowCount) return null;

        const assignments = ["updated_at = $2"];
        const values: (string | number | boolean | null)[] = [spaceId, updatedAt];
        for (const [column, value] of [
          ["name", settings.name], ["description", settings.description], ["public_read", settings.publicRead], ["slug", settings.slug], ["proposals", settings.proposals], ["accept_after_hours", settings.acceptAfterHours], ["landing", settings.landing], ["link_sharing", settings.linkSharing],
        ] as const) {
          if (value === undefined) continue;
          values.push(value);
          assignments.push(`${column} = $${values.length}`);
        }
        await client.query(`UPDATE spaces SET ${assignments.join(", ")} WHERE id = $1`, values);
        const after = await findSpaceView(client, userId, { spaceId });
        if (!after) throw spaceNotFound();
        const accessNarrowed =
          (before.publicRead && !after.publicRead) ||
          linkSharingRank(after.linkSharing) < linkSharingRank(before.linkSharing);
        return { space: after, accessNarrowed };
      });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "23505" &&
          "constraint" in error && error.constraint === "spaces_owner_slug") return null;
      throw error;
    }
  }

  async deleteTeamSpace(userId: string, spaceId: string, deletedAt: number): Promise<DeletedTeamSpace> {
    return withPostgresTransaction(this.pool, async (client) => {
      const before = await findSpaceView(client, userId, { spaceId });
      if (!before) throw spaceNotFound();
      if (!resolveStoredSpaceAccess(userId, before)?.capabilities.deleteSpace) throw spaceDeleteForbidden();

      const unitRows = (await client.query<{ readonly unit_id: string }>(`
        SELECT univer.unit_id
        FROM univer_resources AS univer
        JOIN resources AS resource ON resource.id = univer.resource_id
        JOIN nodes AS node ON node.id = resource.node_id
        WHERE node.space_id = $1
      `, [spaceId])).rows;

      const activeWorktreeRows = (await client.query<{ readonly id: string }>(`
        SELECT id FROM worktrees WHERE team_space_id = $1 AND processed_at IS NULL
      `, [spaceId])).rows;

      const audienceRows = (await client.query<{ readonly user_id: string }>(`
        SELECT owner_user_id AS user_id FROM spaces WHERE id = $1
        UNION
        SELECT user_id FROM space_members WHERE space_id = $1
        UNION
        SELECT creator_user_id AS user_id FROM worktrees WHERE team_space_id = $1
      `, [spaceId])).rows;

      const enqueue = async (keys: readonly { readonly object_key: string }[], reason: string) => {
        for (const row of keys) {
          await client.query(`
            INSERT INTO object_deletion_jobs
              (id, object_key, reason, next_attempt_at, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $4, $4)
            ON CONFLICT (object_key) DO NOTHING
          `, [randomUUID(), row.object_key, reason, deletedAt]);
        }
      };

      const affectedWorktreeUnitFilter = `
        target.worktree_id IN (SELECT id FROM worktrees WHERE team_space_id = $1)
        OR EXISTS (
          SELECT 1
          FROM worktree_units AS wu
          JOIN resources AS r ON r.id = wu.resource_id
          JOIN nodes AS n ON n.id = r.node_id
          WHERE n.space_id = $1
            AND wu.worktree_id = target.worktree_id
            AND wu.unit_id = target.unit_id
        )
        OR EXISTS (
          SELECT 1
          FROM worktree_node_intents AS intent
          WHERE intent.target_space_id = $1
            AND intent.worktree_id = target.worktree_id
            AND intent.unit_id = target.unit_id
        )
      `;

      const trunkUnitSubquery = `
        SELECT univer.unit_id
        FROM univer_resources AS univer
        JOIN resources AS resource ON resource.id = univer.resource_id
        JOIN nodes AS node ON node.id = resource.node_id
        WHERE node.space_id = $1
      `;

      await enqueue(
        (await client.query<{ readonly object_key: string }>(`
          SELECT blob.object_key
          FROM blob_resources AS blob
          JOIN resources AS resource ON resource.id = blob.resource_id
          JOIN nodes AS node ON node.id = resource.node_id
          WHERE node.space_id = $1
        `, [spaceId])).rows,
        "blob_resource_deleted",
      );

      await enqueue(
        (await client.query<{ readonly object_key: string }>(`
          SELECT object_key FROM blob_upload_sessions WHERE target_space_id = $1
        `, [spaceId])).rows,
        "blob_upload_abandoned",
      );

      await enqueue(
        (await client.query<{ readonly object_key: string }>(`
          SELECT object_key FROM html_view_drafts WHERE space_id = $1 AND state <> 'published'
        `, [spaceId])).rows,
        "blob_upload_abandoned",
      );

      const skillDraftRows = (await client.query<{ readonly files: unknown }>(`
        SELECT files FROM skill_drafts WHERE space_id = $1 AND state <> 'published'
      `, [spaceId])).rows;
      await enqueue(collectSkillDraftObjectKeys(skillDraftRows), "blob_upload_abandoned");

      await enqueue(
        (await client.query<{ readonly object_key: string }>(`
          SELECT object_key
          FROM univer_assets
          WHERE worktree_id IS NULL AND unit_id IN (${trunkUnitSubquery})
        `, [spaceId])).rows,
        "univer_unit_deleted",
      );

      await enqueue(
        (await client.query<{ readonly object_key: string }>(`
          SELECT target.object_key
          FROM univer_assets AS target
          WHERE target.worktree_id IS NOT NULL AND (${affectedWorktreeUnitFilter})
        `, [spaceId])).rows,
        "worktree_asset_expired",
      );

      await enqueue(
        (await client.query<{ readonly object_key: string }>(`
          SELECT target.object_key
          FROM univer_asset_uploads AS target
          WHERE (target.worktree_id IS NULL AND target.unit_id IN (${trunkUnitSubquery}))
             OR (target.worktree_id IS NOT NULL AND (${affectedWorktreeUnitFilter}))
        `, [spaceId])).rows,
        "univer_asset_upload_abandoned",
      );

      await client.query(`
        DELETE FROM univer_asset_uploads AS target
        WHERE (target.worktree_id IS NULL AND target.unit_id IN (${trunkUnitSubquery}))
           OR (target.worktree_id IS NOT NULL AND (${affectedWorktreeUnitFilter}))
      `, [spaceId]);

      await client.query(`
        DELETE FROM univer_assets AS target
        WHERE (target.worktree_id IS NULL AND target.unit_id IN (${trunkUnitSubquery}))
           OR (target.worktree_id IS NOT NULL AND (${affectedWorktreeUnitFilter}))
      `, [spaceId]);

      await client.query(`
        DELETE FROM worktree_units
        WHERE worktree_id NOT IN (SELECT id FROM worktrees WHERE team_space_id = $1)
          AND (
            resource_id IN (
              SELECT resource.id
              FROM resources AS resource
              JOIN nodes AS node ON node.id = resource.node_id
              WHERE node.space_id = $1
            )
            OR EXISTS (
              SELECT 1
              FROM worktree_node_intents AS intent
              WHERE intent.target_space_id = $1
                AND intent.worktree_id = worktree_units.worktree_id
                AND intent.unit_id = worktree_units.unit_id
            )
          )
      `, [spaceId]);

      await client.query("DELETE FROM worktree_node_intents WHERE target_space_id = $1", [spaceId]);
      await client.query("DELETE FROM worktrees WHERE team_space_id = $1", [spaceId]);
      await client.query("DELETE FROM blob_upload_sessions WHERE target_space_id = $1", [spaceId]);

      const nodeRows = (await client.query<{ readonly id: string }>(`
        WITH RECURSIVE tree(id, depth) AS (
          SELECT id, 0 FROM nodes WHERE space_id = $1 AND parent_id IS NULL
          UNION ALL
          SELECT child.id, tree.depth + 1
          FROM nodes AS child
          JOIN tree ON child.parent_id = tree.id
        )
        SELECT id FROM tree ORDER BY depth DESC
      `, [spaceId])).rows;
      for (const row of nodeRows) {
        await client.query("DELETE FROM nodes WHERE id = $1", [row.id]);
      }

      await client.query("DELETE FROM trash_batches WHERE space_id = $1", [spaceId]);
      await client.query("DELETE FROM html_view_drafts WHERE space_id = $1", [spaceId]);
      await client.query("DELETE FROM skill_drafts WHERE space_id = $1", [spaceId]);
      await client.query("DELETE FROM spaces WHERE id = $1 AND type = 'team'", [spaceId]);

      return {
        unitIds: unitRows.map((row) => row.unit_id),
        activeWorktreeIds: activeWorktreeRows.map((row) => row.id),
        audienceUserIds: audienceRows.map((row) => row.user_id),
      };
    });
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
