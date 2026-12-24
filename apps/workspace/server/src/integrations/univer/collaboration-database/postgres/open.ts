import { Pool } from "pg";
import { PostgresS3DatabaseAdapter } from "@univerjs-pro/collaboration-database-postgres-s3";
import type { S3BlobStoreOptions } from "../../../blob/s3-blob-store.js";
import { sheetBlockStorage } from "./sheet-block-storage.js";
import { PostgresWorktreeDatabaseAdapter } from "@univerjs-pro/collaboration-worktree-database-postgres";
import { PostgresHistoryDatabaseAdapter } from "@univerjs-pro/collaboration-history-database-postgres";
import {
  PostgresCommentDatabaseAdapter,
  migratePostgresComment,
} from "@univerjs-pro/collaboration-comment-database-postgres";
import { logger } from "../../../../logging/logger.js";
import type { CollaborationDatabase } from "../collaboration-database.js";

export async function openPostgresCollaborationDatabase(
  connectionString: string,
  storage: S3BlobStoreOptions,
): Promise<CollaborationDatabase> {
  const pool = new Pool({ connectionString });
  pool.on("error", (error) =>
    logger.warn(
      { code: "code" in error ? error.code : undefined },
      "Idle PostgreSQL collaboration connection lost",
    ),
  );
  const resources = new AsyncDisposableStack();
  resources.defer(() => pool.end());
  try {
    const s3 = sheetBlockStorage(storage);
    resources.defer(() => s3.client.destroy());
    const core = await PostgresS3DatabaseAdapter.create({ pool, s3 });
    const worktree = await PostgresWorktreeDatabaseAdapter.create({ pool });
    resources.defer(() => worktree.dispose());
    const history = await PostgresHistoryDatabaseAdapter.create({ pool });
    resources.defer(() => history.dispose());
    // Migrate existing Comment V1 schemas in place before opening the V2 adapter; fresh databases skip this.
    const commentVersion = await pool.query<{ version: number }>(
      "SELECT version FROM collaboration.schema_versions WHERE component = 'comment'",
    );
    if (commentVersion.rows[0] !== undefined && commentVersion.rows[0].version < 2) {
      await migratePostgresComment({ pool });
    }
    const comment = await PostgresCommentDatabaseAdapter.create({ pool });
    resources.defer(() => comment.dispose());
    await ensureMetricsIndexes(pool);
    return { core, worktree, history, comment, close: () => resources.disposeAsync() };
  } catch (error) {
    await resources.disposeAsync();
    throw error;
  }
}

// The SDK owns the collaboration tables. These indexes only accelerate the metrics service and are
// recreated idempotently because SDK migrations may rebuild their tables.
async function ensureMetricsIndexes(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('univer-workspace-collaboration-indexes'), hashtext('collaboration'))",
    );
    await client.query(`
CREATE INDEX IF NOT EXISTS collaboration_history_records_created_at
  ON collaboration.history_records(created_at_ms);
CREATE INDEX IF NOT EXISTS collaboration_worktree_changesets_created_at
  ON collaboration.worktree_changesets(created_at_ms);
`);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
