import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION, type SqliteDatabase } from "../../server/src/db/sqlite/connection.js";
import { DROP_V24_SQL, withoutV24Columns } from "./v24-downgrade.js";

// V21 adds users.kind; compare the columns Users already had.
const USER_COLUMNS = "id, username, display_name, avatar_url, created_at, updated_at, email";

export function verifyV19Migration(open: (filename: string) => SqliteDatabase): void {
  const root = mkdtempSync(join(tmpdir(), "workspace-v19-"));
  const schema = readFileSync(new URL("../../server/src/db/sqlite/schema.sql", import.meta.url), "utf8");
  const fixture = (filename: string, seeded: boolean) => {
    const db = new DatabaseSync(filename);
    db.exec(schema);
    db.exec(DROP_V24_SQL);
    db.exec("DROP TABLE executor_access; DROP TABLE node_reports; DROP TABLE agents; ALTER TABLE users DROP COLUMN kind; DROP TABLE skill_drafts; PRAGMA user_version = 19");
    if (seeded)
      db.exec(`
      INSERT INTO users (id, username, display_name, created_at, updated_at) VALUES ('u', 'owner', 'Owner', 1, 1);
      INSERT INTO spaces (id, type, name, owner_user_id, created_at, updated_at) VALUES ('s', 'personal', 'Personal', 'u', 1, 1);
      INSERT INTO nodes (id, space_id, name, created_by, created_at, updated_at) VALUES ('n', 's', 'Page.univer.html', 'u', 1, 1);
      INSERT INTO resources (id, node_id, kind, created_at, updated_at) VALUES ('r', 'n', 'blob', 1, 1);
      INSERT INTO blob_resources (resource_id, object_key, original_filename, media_type, byte_size, sha256, etag, availability, created_at, updated_at)
        VALUES ('r', 'published-object', 'Page.univer.html', 'text/plain', 3, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'etag', 'ready', 1, 1);
      INSERT INTO operations (id, kind, actor_user_id, step, state, payload_json, attempt_count, next_attempt_at, created_at, updated_at)
        VALUES ('op', 'create_resource', 'u', 'reserve', 'pending', '{}', 2, 3, 1, 2);
      INSERT INTO object_deletion_jobs (id, object_key, reason, next_attempt_at, created_at, updated_at)
        VALUES ('job', 'abandoned-object', 'blob_upload_abandoned', 3, 1, 2);
      INSERT INTO html_view_drafts (id, author_user_id, idempotency_key, kind, space_id, name, object_key, byte_size, sha256, media_type, stored_etag, state, expires_at, created_at, updated_at)
        VALUES ('html', 'u', 'html-key', 'create', 's', 'Draft.univer.html', 'html-object', 3, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'text/plain', 'e', 'pending', 999, 1, 1);
      INSERT INTO blob_upload_sessions (id, operation_id, actor_user_id, target_space_id, node_id, resource_id, object_key, node_name, original_filename, byte_size, state, expires_at, created_at, updated_at)
        VALUES ('upload', 'op', 'u', 's', 'reserved-node', 'reserved-resource', 'reserved-object', 'File', 'File', 3, 'waiting_for_upload', 999, 1, 1);
    `);
    return db;
  };
  const rows = (db: DatabaseSync) =>
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('skill_drafts', 'agents', 'node_reports', 'executor_access', 'forks', 'issue_verdicts', 'worktree_checks', 'source_rate_events', 'sign_in_codes') ORDER BY name",
      )
      .all()
      .map(({ name }) => [name, withoutV24Columns(String(name), db.prepare(`SELECT ${name === "users" ? USER_COLUMNS : "*"} FROM ${name}`).all())]);
  try {
    for (const seeded of [false, true]) {
      const filename = join(root, `case-${seeded}.sqlite`);
      const old = fixture(filename, seeded);
      const before = rows(old);
      old.close();
      const migrated = open(filename);
      assert.deepEqual(rows(migrated.connection), before);
      assert.equal(migrated.connection.prepare("PRAGMA user_version").get()?.user_version, CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION);
      assert.equal(
        migrated.connection.prepare("SELECT count(*) AS n FROM skill_drafts").get()?.n,
        0,
      );
      if (seeded) {
        migrated.connection
          .prepare(`INSERT INTO skill_drafts (id, author_user_id, idempotency_key, intent_sha256, space_id, name, files, base, keep, scan, review, unverified_review_count, state, expires_at, created_at, updated_at)
          VALUES ('d', 'u', 'key', ?, 'missing-space', 'weekly-report', '[]', NULL, '[]', '[]', '[]', 0, 'receiving', 2, 1, 1)`)
          .run("a".repeat(64));
        migrated.connection.exec("UPDATE skill_drafts SET state = 'expired' WHERE id = 'd'");
        assert.throws(
          () =>
            migrated.connection.exec("UPDATE skill_drafts SET state = 'published' WHERE id = 'd'"),
          /CHECK/,
        );
        assert.throws(
          () =>
            migrated.connection.exec(
              "UPDATE skill_drafts SET files = 'invalid-json' WHERE id = 'd'",
            ),
          /CHECK/,
        );
        assert.throws(
          () =>
            migrated.connection.exec("UPDATE skill_drafts SET state = 'unknown' WHERE id = 'd'"),
          /CHECK/,
        );
      }
      assert.deepEqual(migrated.connection.prepare("PRAGMA foreign_key_check").all(), []);
      assert.equal(
        migrated.connection.prepare("PRAGMA integrity_check").get()?.integrity_check,
        "ok",
      );
      migrated.close();
      const backups = () =>
        readdirSync(root).filter((name) => name.startsWith(`case-${seeded}.sqlite.v19-backup-`));
      assert.equal(backups().length, 1);
      const backup = new DatabaseSync(join(root, backups()[0]!), { readOnly: true });
      assert.equal(backup.prepare("PRAGMA user_version").get()?.user_version, 19);
      assert.deepEqual(rows(backup), before);
      assert.equal(backup.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      backup.close();
      open(filename).close();
      assert.equal(backups().length, 1);
    }
    const filename = join(root, "rollback.sqlite");
    const broken = fixture(filename, false);
    broken.exec(
      "PRAGMA foreign_keys = OFF; INSERT INTO spaces (id, type, name, owner_user_id, created_at, updated_at) VALUES ('orphan', 'team', 'Orphan', 'missing', 1, 1)",
    );
    broken.close();
    assert.throws(() => open(filename), new RegExp(`V19 to V${CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION} migration failed.*rolled back.*backup`));
    for (const name of [
      "rollback.sqlite",
      readdirSync(root).find((name) => name.startsWith("rollback.sqlite.v19-backup-"))!,
    ]) {
      const preserved = new DatabaseSync(join(root, name), { readOnly: true });
      assert.equal(preserved.prepare("PRAGMA user_version").get()?.user_version, 19);
      assert.equal(
        preserved.prepare("SELECT name FROM sqlite_master WHERE name = 'skill_drafts'").get(),
        undefined,
      );
      assert.equal(preserved.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      preserved.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
