import type { DatabaseSync } from "node:sqlite";

/** V36 -> V37: add indexes used by daily product metrics; no row is rewritten. */
export function migrateV36ToV37(database: DatabaseSync): void {
  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec(`
CREATE INDEX users_kind_created
  ON users(kind, created_at);
CREATE INDEX resources_created
  ON resources(created_at);
CREATE INDEX worktree_node_intents_created
  ON worktree_node_intents(created_at);
CREATE INDEX operations_kind_state_created
  ON operations(kind, state, created_at);

PRAGMA user_version = 37;`);
    if (database.prepare("PRAGMA foreign_key_check").all().length)
      throw new Error("V37 migration failed foreign_key_check.");
    if (database.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok")
      throw new Error("V37 migration failed integrity_check.");
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
}
