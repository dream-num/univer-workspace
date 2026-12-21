import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { expect, it } from "vitest";
import { loadConfig } from "../../server/src/config.js";
import { openCollaborationDatabase } from "../../server/src/integrations/univer/collaboration-database/open-collaboration-database.js";
import { createPostgresTestDatabase } from "../support/postgres/schema.js";

const url = process.env.WORKSPACE_TEST_POSTGRES_URL;

it.skipIf(!url)(
  "opens all four PostgreSQL adapters and preserves Core metadata on restart",
  async () => {
    const database = await createPostgresTestDatabase(url!);
    const resources = new AsyncDisposableStack();
    resources.defer(database.close);
    try {
      const directory = await mkdtemp(join(tmpdir(), "univer-pg-collaboration-"));
      resources.defer(() => rm(directory, { recursive: true, force: true }));
      const config = loadConfig({
        BLOB_STORE: "s3", BLOB_S3_BUCKET: "test-bucket",
        DATABASE_PROVIDER: "postgres",
        DATABASE_URL: database.connectionString,
        COLLABORATION_DATABASE_FILE: join(directory, "unused.sqlite"),
      });
      const open = () =>
        openCollaborationDatabase(config, {
          async read() {
            throw new Error("Only legacy SQLite migrations need product creation facts");
          },
        });
      async function startAndStop() {
        const adapters = await open();
        await adapters.close();
      }
      await Promise.all([startAndStop(), startAndStop()]);
      const client = new Client({ connectionString: database.connectionString });
      await client.connect();
      resources.defer(() => client.end());
      await client.query(`
        INSERT INTO collaboration.units(unit_id, type, head_revision, creator_id, created_at_ms)
        VALUES ('existing-doc', 1, 2, 'author', 1700000000000);
      `);
      const reopened = await open();
      resources.defer(() => reopened.close());
      const versions = await client.query(
        "SELECT component, version FROM collaboration.schema_versions",
      );
      expect(Object.fromEntries(versions.rows.map((row) => [row.component, row.version]))).toEqual({
        "core-s3": 1,
        worktree: 1,
        history: 1,
        comment: 2,
      });
      const record = await reopened.core.getUnit(
        { userID: "author", customData: {}, request: {} },
        "existing-doc",
      );
      expect(record).toMatchObject({
        headRevision: 2,
        creatorID: "author",
        createdAt: 1700000000000,
        metadata: {},
      });
      await reopened.close();
      // Downgrade comment schema to V1 with a seeded comment and verify startup migrates it to V2.
      await client.query(`
        DROP TABLE collaboration.comment_reactions;
        ALTER TABLE collaboration.comments DROP COLUMN reply_to_comment_id;
        ALTER TABLE collaboration.comments DROP COLUMN attachments;
        INSERT INTO collaboration.comments
          (unit_id, thread_id, reply_id, author_user_id, content, mentions, solved, created_at, updated_at, generation)
        VALUES
          ('existing-doc', 'legacy-thread', 'legacy-reply', 'author', 'Legacy comment', ARRAY['viewer'], 0, 1700000000000, 1700000000000, '00000000-0000-4000-8000-000000000001');
        UPDATE collaboration.schema_versions SET version = 1 WHERE component = 'comment';
      `);
      const migrated = await open();
      resources.defer(() => migrated.close());
      const upgradedVersions = await client.query(
        "SELECT component, version FROM collaboration.schema_versions WHERE component = 'comment'",
      );
      expect(upgradedVersions.rows).toEqual([{ component: "comment", version: 2 }]);
      const listedThreads = await migrated.comment.listThreads(
        { unitID: "existing-doc", threadIDs: ["legacy-thread"] },
        { userID: "author", customData: {}, request: { unitID: "existing-doc", threadIDs: ["legacy-thread"] } },
      );
      expect(listedThreads).toMatchObject([
        { replyID: "legacy-reply", content: "Legacy comment", mentions: ["viewer"] },
      ]);
      await migrated.close();
      await client.query("UPDATE collaboration.schema_versions SET version = 99 WHERE component = 'comment'");
      await expect(open()).rejects.toThrow(/version|schema/i);
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await resources.disposeAsync();
    }
  },
);
