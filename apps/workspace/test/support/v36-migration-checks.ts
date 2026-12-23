import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SqliteDatabase } from "../../server/src/db/sqlite/connection.js";
import { DROP_V37_SQL } from "./v37-downgrade.js";

const METRIC_INDEXES = [
  ["users_kind_created", "users", ["kind", "created_at"]],
  ["resources_created", "resources", ["created_at"]],
  ["worktree_node_intents_created", "worktree_node_intents", ["created_at"]],
  ["operations_kind_state_created", "operations", ["kind", "state", "created_at"]],
] as const;

export function verifyV36Migration(open: (filename: string) => SqliteDatabase): void {
  const root = mkdtempSync(join(tmpdir(), "workspace-v36-"));
  const schema = readFileSync(
    new URL("../../server/src/db/sqlite/schema.sql", import.meta.url),
    "utf8",
  );
  const fixture = (filename: string, seeded: boolean) => {
    const db = new DatabaseSync(filename);
    db.exec(schema);
    db.exec(DROP_V37_SQL);
    db.exec("PRAGMA user_version = 36");
    if (seeded) {
      db.exec(`
        INSERT INTO users (id, username, display_name, created_at, updated_at) VALUES ('u', 'owner', 'Owner', 1, 2);
        INSERT INTO spaces (id, type, name, slug, owner_user_id, created_at, updated_at, landing) VALUES ('t', 'team', 'Team', 'team', 'u', 1, 2, 'checks');
        INSERT INTO nodes (id, space_id, name, created_by, created_at, updated_at) VALUES ('n', 't', 'Node', 'u', 1, 2);
        INSERT INTO resources (id, node_id, kind, created_at, updated_at) VALUES ('r', 'n', 'univer', 1, 2);
        INSERT INTO operations (id, kind, actor_user_id, step, state, payload_json, attempt_count, next_attempt_at, lease_owner, lease_expires_at, created_at, updated_at)
          VALUES ('pending', 'create_blob_resource', 'u', 'reserved', 'pending', '{"a":1}', 2, 3, 'product-api', 9, 1, 2);
      `);
    }
    return db;
  };
  const snapshot = (db: DatabaseSync) =>
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map(({ name }) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()]);
  const version = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;
  const hasIndex = (db: DatabaseSync, name: string) =>
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?").get(name) !==
    undefined;
  const assertMetricIndexes = (db: DatabaseSync) => {
    for (const [name, table, columns] of METRIC_INDEXES) {
      assert.equal(hasIndex(db, name), true, `${name} must exist`);
      const indexed = db
        .prepare(`PRAGMA index_info(${name})`)
        .all()
        .map(({ name }) => name);
      assert.deepEqual(indexed, columns);
      assert.equal(
        db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ? AND tbl_name = ?")
          .get(name, table) !== undefined,
        true,
      );
    }
  };
  try {
    for (const seeded of [false, true]) {
      const filename = join(root, `case-${seeded}.sqlite`);
      const old = fixture(filename, seeded);
      const before = snapshot(old);
      for (const [name] of METRIC_INDEXES) assert.equal(hasIndex(old, name), false);
      old.close();
      const migrated = open(filename);
      const db = migrated.connection;
      assert.equal(version(db), 37);
      assert.deepEqual(snapshot(db), before);
      assertMetricIndexes(db);
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      migrated.close();
      const backups = () =>
        readdirSync(root).filter((name) => name.startsWith(`case-${seeded}.sqlite.v36-backup-`));
      assert.equal(backups().length, 1);
      const backup = new DatabaseSync(join(root, backups()[0]!), { readOnly: true });
      assert.equal(version(backup), 36);
      assert.deepEqual(snapshot(backup), before);
      for (const [name] of METRIC_INDEXES) assert.equal(hasIndex(backup, name), false);
      backup.close();
      const restarted = open(filename);
      assert.deepEqual(snapshot(restarted.connection), before);
      assert.equal(version(restarted.connection), 37);
      assertMetricIndexes(restarted.connection);
      restarted.close();
      assert.equal(backups().length, 1);
    }
    const filename = join(root, "rollback.sqlite");
    const broken = fixture(filename, true);
    broken.exec("CREATE TABLE users_kind_created (id TEXT)");
    const before = snapshot(broken);
    broken.close();
    assert.throws(() => open(filename), /V36 to V37 migration failed.*rolled back.*backup/);
    const backup = readdirSync(root).find((name) =>
      name.startsWith("rollback.sqlite.v36-backup-"),
    )!;
    for (const name of ["rollback.sqlite", backup]) {
      const db = new DatabaseSync(join(root, name), { readOnly: true });
      assert.equal(version(db), 36);
      assert.deepEqual(snapshot(db), before);
      for (const [index] of METRIC_INDEXES) assert.equal(hasIndex(db, index), false);
      assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      db.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
