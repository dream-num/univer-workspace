import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SqliteDatabase } from "../../server/src/db/sqlite/connection.js";
import { DROP_V37_SQL, withoutV37Columns } from "./v37-downgrade.js";

export function verifyV36Migration(open: (filename: string) => SqliteDatabase): void {
  const root = mkdtempSync(join(tmpdir(), "workspace-v36-"));
  const schema = readFileSync(new URL("../../server/src/db/sqlite/schema.sql", import.meta.url), "utf8");
  const fixture = (filename: string, seeded: boolean) => {
    const db = new DatabaseSync(filename);
    db.exec(schema);
    db.exec(DROP_V37_SQL);
    db.exec("PRAGMA user_version = 36");
    if (seeded) {
      db.exec(`
        INSERT INTO users (id, username, display_name, created_at, updated_at) VALUES ('u', 'owner', 'Owner', 1, 2);
        INSERT INTO users (id, username, display_name, created_at, updated_at) VALUES ('v', 'member', 'Member', 1, 2);
        INSERT INTO spaces (id, type, name, owner_user_id, created_at, updated_at) VALUES ('p', 'personal', 'Personal', 'u', 1, 2);
        INSERT INTO spaces (id, type, name, slug, owner_user_id, created_at, updated_at, landing) VALUES ('t', 'team', 'Team', 'team', 'u', 1, 2, 'checks');
        INSERT INTO nodes (id, space_id, parent_id, name, created_by, created_at, updated_at)
          VALUES ('pr', 'p', NULL, 'Personal', 'u', 1, 2),
                 ('pd', 'p', 'pr', 'Personal Doc', 'u', 1, 2),
                 ('tr', 't', NULL, 'Team', 'u', 1, 2),
                 ('td', 't', 'tr', 'Team Doc', 'u', 1, 2);
        INSERT INTO node_link_sharing (node_id, enabled, role, created_by, updated_by, created_at, updated_at)
          VALUES ('pd', 1, 'viewer', 'u', 'u', 3, 3);
      `);
    }
    return db;
  };
  const snapshot = (db: DatabaseSync) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
    .map(({ name }) => [name, withoutV37Columns(String(name), db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all())]);
  const version = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;
  const hasColumn = (db: DatabaseSync) => db.prepare("SELECT 1 FROM pragma_table_info('spaces') WHERE name = 'link_sharing'").get() !== undefined;
  const hasLegacyTrigger = (db: DatabaseSync) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'node_link_sharing_personal_only_insert'").get() !== undefined;
  const linkSharings = (db: DatabaseSync) => db.prepare("SELECT id, link_sharing FROM spaces ORDER BY id").all().map((row) => `${row.id}:${row.link_sharing}`);
  try {
    for (const seeded of [false, true]) {
      const filename = join(root, `case-${seeded}.sqlite`);
      const old = fixture(filename, seeded);
      const before = snapshot(old);
      assert.equal(hasColumn(old), false);
      assert.equal(hasLegacyTrigger(old), true);
      if (seeded) {
        assert.throws(
          () => old.exec("INSERT INTO node_link_sharing (node_id, enabled, role, created_by, updated_by, created_at, updated_at) VALUES ('td', 1, 'viewer', 'u', 'u', 4, 4)"),
          /personal-space node/,
        );
      }
      old.close();
      const migrated = open(filename);
      const db = migrated.connection;
      assert.equal(version(db), 37);
      assert.equal(hasColumn(db), true);
      assert.equal(hasLegacyTrigger(db), false);
      assert.deepEqual(snapshot(db), before);
      if (seeded) {
        assert.deepEqual(linkSharings(db), ["p:off", "t:off"]);
        db.exec("UPDATE spaces SET link_sharing = 'viewer' WHERE id = 't'");
        db.exec("UPDATE spaces SET link_sharing = 'editor' WHERE id = 't'");
        assert.deepEqual(linkSharings(db), ["p:off", "t:editor"]);
        assert.throws(() => db.exec("UPDATE spaces SET link_sharing = 'admin' WHERE id = 't'"), /CHECK constraint failed/);
        assert.throws(() => db.exec("UPDATE spaces SET link_sharing = NULL WHERE id = 't'"), /NOT NULL constraint failed/);
        db.exec("INSERT INTO node_link_sharing (node_id, enabled, role, created_by, updated_by, created_at, updated_at) VALUES ('td', 1, 'viewer', 'u', 'u', 4, 4)");
        assert.throws(
          () => db.exec("INSERT INTO node_grants (node_id, user_id, role, granted_by, created_at, updated_at) VALUES ('td', 'v', 'viewer', 'u', 4, 4)"),
          /personal-space node/,
        );
        db.exec("DELETE FROM node_link_sharing WHERE node_id = 'td'");
        db.exec("UPDATE spaces SET link_sharing = 'off' WHERE id = 't'");
        assert.deepEqual(snapshot(db), before);
      }
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      migrated.close();
      const backups = () => readdirSync(root).filter((name) => name.startsWith(`case-${seeded}.sqlite.v36-backup-`));
      assert.equal(backups().length, 1);
      const backup = new DatabaseSync(join(root, backups()[0]!), { readOnly: true });
      assert.equal(version(backup), 36);
      assert.equal(hasColumn(backup), false);
      assert.equal(hasLegacyTrigger(backup), true);
      assert.deepEqual(snapshot(backup), before);
      backup.close();
      const restarted = open(filename);
      assert.deepEqual(snapshot(restarted.connection), before);
      assert.equal(version(restarted.connection), 37);
      restarted.close();
      assert.equal(backups().length, 1);
    }
    const filename = join(root, "rollback.sqlite");
    const broken = fixture(filename, true);
    broken.exec("PRAGMA foreign_keys = OFF; INSERT INTO spaces (id, type, name, owner_user_id, created_at, updated_at) VALUES ('orphan', 'team', 'Orphan', 'missing', 1, 2)");
    const before = snapshot(broken);
    broken.close();
    assert.throws(() => open(filename), /V36 to V37 migration failed.*rolled back.*backup/);
    const backup = readdirSync(root).find((name) => name.startsWith("rollback.sqlite.v36-backup-"))!;
    for (const name of ["rollback.sqlite", backup]) {
      const db = new DatabaseSync(join(root, name), { readOnly: true });
      assert.equal(version(db), 36);
      assert.equal(hasColumn(db), false);
      assert.equal(hasLegacyTrigger(db), true);
      assert.deepEqual(snapshot(db), before);
      assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      db.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
