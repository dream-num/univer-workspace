import { DatabaseSync } from "node:sqlite";

// The SDK owns the collaboration tables. These indexes only accelerate the metrics service and are
// recreated idempotently because SDK migrations may rebuild their tables.
export function ensureCollaborationMetricsIndexes(filename: string): void {
  if (filename === ":memory:") return;
  const database = new DatabaseSync(filename);
  try {
    database.exec("PRAGMA busy_timeout = 5000");
    database.exec(`
CREATE INDEX IF NOT EXISTS collaboration_history_records_created_at
  ON collaboration_history_records(created_at_ms);
CREATE INDEX IF NOT EXISTS collaboration_worktree_changesets_created_at
  ON collaboration_worktree_changesets(created_at_ms);
`);
  } finally {
    database.close();
  }
}
