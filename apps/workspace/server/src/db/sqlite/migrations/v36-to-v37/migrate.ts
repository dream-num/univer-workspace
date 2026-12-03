import type { DatabaseSync } from "node:sqlite";

/** V36 -> V37: add Team Space Link Sharing ceiling column and lift personal-only Link Sharing trigger. */
export function migrateV36ToV37(database: DatabaseSync): void {
  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec(`ALTER TABLE spaces ADD COLUMN link_sharing TEXT NOT NULL DEFAULT 'off' CHECK (link_sharing IN ('off', 'viewer', 'editor'));
DROP TRIGGER IF EXISTS node_link_sharing_personal_only_insert;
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
