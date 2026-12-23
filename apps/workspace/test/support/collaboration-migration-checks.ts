import type { openSqliteCollaborationDatabase } from "../../server/src/integrations/univer/collaboration-database/sqlite/open.js";
import assert from "node:assert/strict";
import { CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION } from "../../server/src/db/sqlite/schema-version.js";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { decode } from "@msgpack/msgpack";
import type { UnitCreationFactsReader } from "../../server/src/db/index.js";
import type { prepareCollaborationDatabase } from "../../server/src/integrations/univer/collaboration-database/sqlite/migrations/prepare-collaboration-database.js";
import type { createCollaborationRuntime } from "../../server/src/integrations/univer/unit-store.js";

export async function verifyCollaborationMigration(
  prepare: typeof prepareCollaborationDatabase,
  createRuntime: typeof createCollaborationRuntime,
  openDatabase: typeof openSqliteCollaborationDatabase,
  createProductFactsReader: (db: DatabaseSync) => UnitCreationFactsReader,
): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "workspace-sdk-migration-"));
  const schema = readFileSync(
    new URL("../fixtures/collaboration-rc/schema.sql", import.meta.url),
    "utf8",
  );
  const data = readFileSync(
    new URL("../fixtures/collaboration-rc/data.sql", import.meta.url),
    "utf8",
  );
  const versions = (db: DatabaseSync) =>
    Object.fromEntries(
      db
        .prepare("SELECT component, version FROM collaboration_schema_versions")
        .all()
        .map((row) => [row.component, row.version]),
    );
  const createLegacy = (name: string, populated = false) => {
    const filename = join(directory, name);
    const db = new DatabaseSync(filename);
    db.exec(schema);
    if (populated) db.exec(data);
    return { filename, db };
  };
  const productFilename = createProductDatabase(join(directory, "product.sqlite"));
  const product = new DatabaseSync(productFilename, { readOnly: true });
  const prepareWithProduct = (filename: string) => prepare(filename, createProductFactsReader(product));
  try {
    assert.deepEqual(await prepareWithProduct(join(directory, "fresh.sqlite")), {
      status: "fresh",
    });
    assert.deepEqual(await prepareWithProduct(":memory:"), { status: "fresh" });
    for (const populated of [false, true]) {
      const { filename, db } = createLegacy(`${populated}.sqlite`, populated);
      // Leave committed data in WAL, exercising a consistent backup of it.
      db.exec("PRAGMA journal_mode = WAL");
      if (populated) {
        const changeset = {
          unitID: "legacy-doc",
          type: 1,
          revision: 2,
          baseRev: 1,
          sid: "legacy-session",
          reqId: 1,
          userID: "legacy-owner",
          memberID: "legacy-member",
          createTime: 1700000001,
          mutations: [],
        };
        db.prepare("INSERT INTO collaboration_changesets VALUES (?, 2, 1, ?, 1, ?)").run(
          "legacy-doc",
          changeset.sid,
          JSON.stringify(changeset),
        );
        db.exec("UPDATE collaboration_units SET head_revision = 2 WHERE unit_id = 'legacy-doc'");
        db.prepare(
          "INSERT INTO collaboration_worktree_changesets VALUES ('pending-worktree', 'legacy-doc', 2, 1, 'draft-session', 1, ?)",
        ).run(JSON.stringify({ ...changeset, sid: "draft-session" }));
        db.exec(
          "UPDATE collaboration_worktree_units SET draft_head_revision = 2, ready_draft_head_revision = 2, removed = 1",
        );
        // A v2 tombstone becomes a hard-deleted marker row in Core v3.
        db.exec("INSERT INTO collaboration_unit_tombstones VALUES ('purged-doc', 1700000002000)");
        // Units without a History creation record take product creation facts.
        db.exec(`
          INSERT INTO collaboration_units VALUES ('product-doc', 1, 1, NULL);
          INSERT INTO collaboration_worktree_units
            (removed, worktree_id, unit_id, unit_order, type, source,
             baseline_trunk_revision, draft_head_revision)
          VALUES (0, 'pending-worktree', 'draft-doc', 1, 1, 'worktree', 1, 1);
        `);
      }
      const before = populated
        ? db.prepare("SELECT payload_json FROM collaboration_snapshots ORDER BY unit_id").all()
        : [];
      db.close();
      const result = await prepareWithProduct(filename);
      assert.equal(result.status, "migrated");
      if (result.status !== "migrated") throw new Error("Expected backup");
      const backup = new DatabaseSync(result.backupFilename);
      assert.deepEqual(versions(backup), { core: 1, worktree: 2, history: 1 });
      assert.equal(backup.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      if (populated)
        assert.equal(
          backup.prepare("SELECT COUNT(*) AS n FROM collaboration_changesets").get()?.n,
          1,
        );
      backup.close();
      const migrated = new DatabaseSync(filename);
      assert.deepEqual(versions(migrated), { core: 4, worktree: 4, history: 2, comment: 2 });
      assert.deepEqual(migrated.prepare("PRAGMA foreign_key_check").all(), []);
      assert.equal(migrated.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      assert.equal(migrated.prepare("PRAGMA journal_mode").get()?.journal_mode, "wal");
      if (populated) {
        for (const [table, column] of metadataColumns) {
          const rows = migrated.prepare(`SELECT DISTINCT ${column} AS value FROM ${table}`).all();
          assert.deepEqual(rows.map((row) => JSON.parse(String(row.value))), [{}]);
        }
        const unitCreation = (unitId: string) =>
          migrated
            .prepare(
              "SELECT creator_id, created_at_ms FROM collaboration_units WHERE unit_id = ?",
            )
            .get(unitId);
        const worktreeUnitCreation = (unitId: string) =>
          migrated
            .prepare(
              "SELECT creator_id, created_at_ms FROM collaboration_worktree_units WHERE unit_id = ?",
            )
            .get(unitId);
        // History remains the first source even when the product record differs.
        assert.deepEqual(
          { ...unitCreation("legacy-doc") },
          { creator_id: "legacy-owner", created_at_ms: 1700000000000 },
        );
        assert.deepEqual(
          { ...unitCreation("product-doc") },
          { creator_id: "product-owner", created_at_ms: 1690000000000 },
        );
        assert.deepEqual(
          { ...worktreeUnitCreation("legacy-doc") },
          { creator_id: "legacy-owner", created_at_ms: 1700000000000 },
        );
        assert.deepEqual(
          { ...worktreeUnitCreation("draft-doc") },
          { creator_id: "draft-owner", created_at_ms: 1695000000000 },
        );
        // Core v3 stores the same protocol objects as MessagePack; v2 tagged binary fields in JSON.
        assert.deepEqual(
          migrated
            .prepare("SELECT payload FROM collaboration_snapshots ORDER BY unit_id")
            .all()
            .map((row) => decode(row.payload as Uint8Array)),
          before.map((row) => decodeV2Payload(row.payload_json as string)),
        );
        assert.equal(
          migrated
            .prepare("SELECT creator_id FROM collaboration_units WHERE unit_id = 'legacy-doc'")
            .get()?.creator_id,
          "legacy-owner",
        );
        assert.equal(
          migrated
            .prepare("SELECT created_at_ms FROM collaboration_units WHERE unit_id = 'legacy-doc'")
            .get()?.created_at_ms,
          1700000000000,
        );
        assert.equal(
          migrated.prepare("SELECT created_at_ms FROM collaboration_changesets").get()
            ?.created_at_ms,
          1700000001000,
        );
        assert.equal(
          migrated.prepare("SELECT created_at_ms FROM collaboration_worktree_changesets").get()
            ?.created_at_ms,
          1700000001000,
        );
        assert.deepEqual(
          {
            ...migrated
              .prepare(
                "SELECT deleted_at_ms, deleted_status FROM collaboration_units WHERE unit_id = 'deleted-doc'",
              )
              .get(),
          },
          { deleted_at_ms: 1790218210299, deleted_status: "soft" },
        );
        assert.deepEqual(
          {
            ...migrated
              .prepare(
                "SELECT deleted_at_ms, deleted_status FROM collaboration_units WHERE unit_id = 'purged-doc'",
              )
              .get(),
          },
          { deleted_at_ms: 1700000002000, deleted_status: "hard" },
        );
        assert.equal(
          migrated
            .prepare("SELECT 1 FROM sqlite_schema WHERE name = 'collaboration_unit_tombstones'")
            .get(),
          undefined,
        );
        assert.equal(
          migrated.prepare("SELECT status FROM collaboration_worktrees").get()?.status,
          "merging",
        );
        assert.equal(
          migrated
            .prepare("SELECT removed FROM collaboration_worktree_units WHERE unit_id = 'legacy-doc'")
            .get()?.removed,
          1,
        );
      }
      const v3Filename = join(directory, `v3-${populated}.sqlite`);
      migrated.prepare("VACUUM INTO ?").run(v3Filename);
      const commentV1Filename = join(directory, `comment-v1-${populated}.sqlite`);
      migrated.prepare("VACUUM INTO ?").run(commentV1Filename);
      migrated.close();
      await verifyV3Upgrade(v3Filename, prepare, populated);
      await verifyCommentV1Upgrade(commentV1Filename, prepare, populated);
      const files = readdirSync(directory).sort();
      assert.deepEqual(await prepareWithProduct(filename), { status: "current" });
      assert.deepEqual(readdirSync(directory).sort(), files);
      if (populated) {
        // A current database only needs its component versions read at startup.
        const current = new DatabaseSync(filename);
        current.exec("PRAGMA foreign_keys = OFF");
        current.exec(
          "INSERT INTO collaboration_resources (unit_id, resource_id, payload_json) VALUES ('missing-unit', 'orphan', '{}')",
        );
        assert.notDeepEqual(current.prepare("PRAGMA foreign_key_check").all(), []);
        current.close();
        assert.deepEqual(await prepareWithProduct(filename), { status: "current" });
        const cleanup = new DatabaseSync(filename);
        cleanup.exec("DELETE FROM collaboration_resources WHERE resource_id = 'orphan'");
        cleanup.close();
      }
      const adapters = await openDatabase(filename, createProductFactsReader(product));
      const runtime = createRuntime(adapters);
      try {
        if (populated) {
          const history = await runtime.historyService.getHistoryList(
            { unitID: "legacy-doc", length: 20 },
            { userID: "legacy-owner", customData: {} },
          );
          assert.ok(history.historyIds.length > 0);
          const loaded = await runtime.service.getUnitLoadData(
            { unitID: "legacy-doc", type: 1, revision: 0 },
            { userID: "legacy-owner", customData: {} },
          );
          assert.equal(loaded.targetRevision, 2);
        }
      } finally {
        await runtime.dispose();
        await adapters.close();
      }
    }

    // Older deployments may have no History yet, or Worktree V1.
    for (const variant of ["no-history", "worktree-v1"] as const) {
      const legacy = createLegacy(`${variant}.sqlite`);
      if (variant === "no-history") {
        legacy.db.exec(
          "DROP TABLE collaboration_history_revisions; DELETE FROM collaboration_schema_versions WHERE component = 'history'",
        );
      } else {
        legacy.db.exec(
          "ALTER TABLE collaboration_worktree_units DROP COLUMN removed; UPDATE collaboration_schema_versions SET version = 1 WHERE component = 'worktree'",
        );
      }
      legacy.db.close();
      assert.equal((await prepareWithProduct(legacy.filename)).status, "migrated");
      const adapters = await openDatabase(legacy.filename, createProductFactsReader(product));
      const runtime = createRuntime(adapters);
      await runtime.dispose();
      await adapters.close();
      assert.equal((await prepareWithProduct(legacy.filename)).status, "current");
    }

    // A connection left open by an old instance blocks the upgrade before backup.
    const busy = createLegacy("busy.sqlite", true);
    busy.db.exec("PRAGMA journal_mode = WAL");
    busy.db.prepare("SELECT 1 FROM collaboration_units").get();
    await assert.rejects(prepareWithProduct(busy.filename), /database is in use/);
    assert.equal(busy.db.prepare("PRAGMA journal_mode").get()?.journal_mode, "wal");
    assert.deepEqual(versions(busy.db), { core: 1, worktree: 2, history: 1 });
    busy.db.close();
    assert.equal(
      readdirSync(directory).some((name) => name.startsWith("busy.sqlite.pre-")),
      false,
    );

    const unpreparedProduct = join(directory, "product-v6.sqlite");
    const v6 = new DatabaseSync(unpreparedProduct);
    v6.exec("CREATE TABLE nodes (id TEXT); PRAGMA user_version = 6");
    const needsProduct = createLegacy("needs-product.sqlite", true);
    needsProduct.db.close();
    try {
      await assert.rejects(
        prepare(needsProduct.filename, createProductFactsReader(v6)),
        new RegExp(`Prepare the product database to V${CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION}`),
      );
    } finally {
      v6.close();
    }
    assert.equal(
      readdirSync(directory).some((name) => name.startsWith("needs-product.sqlite.pre-")),
      false,
    );

    const future = createLegacy("future.sqlite");
    future.db.exec(
      "UPDATE collaboration_schema_versions SET version = 99 WHERE component = 'core'",
    );
    future.db.close();
    await assert.rejects(
      prepareWithProduct(future.filename),
      /Unsupported Collaboration core schema 99/,
    );
    assert.equal(
      readdirSync(directory).some((name) => name.startsWith("future.sqlite.pre-")),
      false,
    );

    // A source that needs migration is still checked before a backup is made.
    const invalid = createLegacy("invalid-source.sqlite");
    invalid.db.exec("PRAGMA foreign_keys = OFF");
    invalid.db.exec(
      "INSERT INTO collaboration_resources (unit_id, resource_id, payload_json) VALUES ('missing-unit', 'orphan', '{}')",
    );
    assert.notDeepEqual(invalid.db.prepare("PRAGMA foreign_key_check").all(), []);
    invalid.db.close();
    await assert.rejects(prepareWithProduct(invalid.filename), /foreign-key validation/);
    assert.equal(
      readdirSync(directory).some((name) => name.startsWith("invalid-source.sqlite.pre-")),
      false,
    );

    // Failure in the final component must not publish Core/Worktree upgrades.
    const failed = createLegacy("failed.sqlite", true);
    failed.db.exec("DROP TABLE collaboration_history_revisions");
    failed.db.close();
    const original = readFileSync(failed.filename);
    await assert.rejects(prepareWithProduct(failed.filename), /original database is unchanged/);
    assert.deepEqual(readFileSync(failed.filename), original);
    const old = new DatabaseSync(failed.filename);
    assert.deepEqual(versions(old), { core: 1, worktree: 2, history: 1 });
    old.close();
    const failedBackup = readdirSync(directory).find(
      (name) => name.startsWith("failed.sqlite.pre-") && name.endsWith(".bak"),
    );
    assert.ok(failedBackup);
    const backup = new DatabaseSync(join(directory, failedBackup));
    assert.equal(backup.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
    backup.close();
    assert.equal(
      readdirSync(directory).some((name) => name.includes(".migrating")),
      false,
    );
  } finally {
    product.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

// V4 adds exactly one metadata column to each of these V3 tables.
const metadataColumns = [
  ["collaboration_units", "metadata"],
  ["collaboration_changesets", "metadata"],
  ["collaboration_worktree_units", "metadata_json"],
  ["collaboration_worktree_changesets", "metadata_json"],
] as const;

async function verifyV3Upgrade(
  filename: string,
  prepare: typeof prepareCollaborationDatabase,
  populated: boolean,
): Promise<void> {
  const db = new DatabaseSync(filename);
  for (const [table, column] of metadataColumns) {
    db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
  }
  db.exec("UPDATE collaboration_schema_versions SET version = 3 WHERE component IN ('core', 'worktree')");
  const trunkPayloads = (connection: DatabaseSync) =>
    connection.prepare("SELECT payload FROM collaboration_changesets ORDER BY unit_id, revision").all();
  const original = trunkPayloads(db);
  const upgrade = () =>
    prepare(filename, { read: async () => assert.fail("V3 already has creation facts") });
  if (populated) {
    // Fail Worktree V3→V4 after Core's migration has run on the staged copy.
    db.exec("ALTER TABLE collaboration_worktree_changesets RENAME TO unavailable_changesets");
    db.close();
    await assert.rejects(upgrade(), /original database is unchanged/);
    const retry = new DatabaseSync(filename);
    assert.deepEqual(
      retry
        .prepare("SELECT version FROM collaboration_schema_versions WHERE component IN ('core', 'worktree')")
        .all()
        .map((row) => row.version),
      [3, 3],
    );
    retry.exec("ALTER TABLE unavailable_changesets RENAME TO collaboration_worktree_changesets");
    retry.close();
  } else {
    db.close();
  }

  const result = await upgrade();
  if (result.status !== "migrated") assert.fail("Expected a V3 backup");
  const backup = new DatabaseSync(result.backupFilename, { readOnly: true });
  const current = new DatabaseSync(filename, { readOnly: true });
  try {
    for (const [table, column] of metadataColumns) {
      assert.equal(
        backup.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(table, column),
        undefined,
      );
      const rows = current.prepare(`SELECT DISTINCT ${column} AS value FROM ${table}`).all();
      assert.deepEqual(rows.map((row) => JSON.parse(String(row.value))), populated ? [{}] : []);
    }
    assert.deepEqual(trunkPayloads(backup), original);
    assert.deepEqual(trunkPayloads(current), original);
  } finally {
    backup.close();
    current.close();
  }
  assert.deepEqual(await upgrade(), { status: "current" });
}

async function verifyCommentV1Upgrade(
  filename: string,
  prepare: typeof prepareCollaborationDatabase,
  populated: boolean,
): Promise<void> {
  const db = new DatabaseSync(filename);
  db.exec(`
    DROP TABLE collaboration_comment_reactions;
    ALTER TABLE collaboration_comments DROP COLUMN reply_to_comment_id;
    ALTER TABLE collaboration_comments DROP COLUMN attachments_json;
    UPDATE collaboration_schema_versions SET version = 1 WHERE component = 'comment';
  `);
  if (populated) {
    db.prepare(
      `INSERT INTO collaboration_comments
        (unit_id, thread_id, reply_id, author_user_id, content, mentions_json, solved, created_at, updated_at, generation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "legacy-doc",
      "legacy-thread",
      "legacy-reply",
      "legacy-owner",
      "Legacy V1 comment",
      JSON.stringify(["viewer"]),
      0,
      1700000000000,
      1700000000000,
      "00000000-0000-4000-8000-000000000001",
    );
  }
  const upgrade = () =>
    prepare(filename, { read: async () => assert.fail("Comment V1 upgrade does not need creation facts") });
  if (populated) {
    db.exec("ALTER TABLE collaboration_comments RENAME TO unavailable_comments");
    db.close();
    await assert.rejects(upgrade(), /original database is unchanged/);
    const retry = new DatabaseSync(filename);
    assert.equal(
      retry
        .prepare("SELECT version FROM collaboration_schema_versions WHERE component = 'comment'")
        .get()?.version,
      1,
    );
    retry.exec("ALTER TABLE unavailable_comments RENAME TO collaboration_comments");
    retry.close();
  } else {
    db.close();
  }

  const result = await upgrade();
  if (result.status !== "migrated") assert.fail("Expected a Comment V1 backup");
  const backup = new DatabaseSync(result.backupFilename, { readOnly: true });
  const current = new DatabaseSync(filename, { readOnly: true });
  try {
    assert.equal(
      backup.prepare("SELECT version FROM collaboration_schema_versions WHERE component = 'comment'").get()
        ?.version,
      1,
    );
    assert.equal(
      current.prepare("SELECT version FROM collaboration_schema_versions WHERE component = 'comment'").get()
        ?.version,
      2,
    );
    assert.ok(
      current.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'collaboration_comment_reactions'").get(),
    );
    assert.ok(current.prepare("SELECT 1 FROM pragma_table_info('collaboration_comments') WHERE name = 'reply_to_comment_id'").get());
    assert.ok(current.prepare("SELECT 1 FROM pragma_table_info('collaboration_comments') WHERE name = 'attachments_json'").get());
    if (populated) {
      assert.deepEqual(
        {
          ...current
            .prepare(
              "SELECT content, mentions_json, reply_to_comment_id, attachments_json FROM collaboration_comments WHERE reply_id = 'legacy-reply'",
            )
            .get(),
        },
        {
          content: "Legacy V1 comment",
          mentions_json: JSON.stringify(["viewer"]),
          reply_to_comment_id: null,
          attachments_json: null,
        },
      );
    }
  } finally {
    backup.close();
    current.close();
  }
  assert.deepEqual(await upgrade(), { status: "current" });
}

function createProductDatabase(filename: string): string {
  const db = new DatabaseSync(filename);
  try {
    db.exec(readFileSync(new URL("../../server/src/db/sqlite/schema.sql", import.meta.url), "utf8"));
    db.exec(`
      INSERT INTO users
        (id, username, display_name, avatar_url, created_at, updated_at)
      VALUES
        ('product-owner', 'product-owner', 'Product Owner', NULL, 1, 1),
        ('product-legacy-owner', 'product-legacy-owner', 'Product Legacy Owner', NULL, 1, 1),
        ('draft-owner', 'draft-owner', 'Draft Owner', NULL, 1, 1);
      INSERT INTO spaces (id, type, name, owner_user_id, created_at, updated_at)
      VALUES ('space', 'personal', 'Space', 'product-owner', 1, 1);
      INSERT INTO nodes (id, space_id, parent_id, name, created_by, trash_batch_id, created_at, updated_at) VALUES
        ('legacy-node', 'space', NULL, 'Legacy', 'product-legacy-owner', NULL, 1680000000000, 1680000000000),
        ('product-node', 'space', NULL, 'Product', 'product-owner', NULL, 1690000000000, 1690000000000);
      INSERT INTO resources VALUES
        ('legacy-resource', 'legacy-node', 'univer', 1680000000000, 1680000000000),
        ('product-resource', 'product-node', 'univer', 1690000000000, 1690000000000);
      INSERT INTO univer_resources VALUES
        ('legacy-resource', 'legacy-doc', 'doc'),
        ('product-resource', 'product-doc', 'doc');
      INSERT INTO worktrees
        (id, name, creator_user_id, kind, visibility, created_at, updated_at)
      VALUES ('pending-worktree', 'Pending', 'product-owner', 'user', 'private', 1, 1);
      INSERT INTO worktree_units VALUES
        ('pending-worktree', 'draft-doc', 'draft-resource', 'worktree', 0, 1695000000000);
      INSERT INTO worktree_node_intents
        (worktree_id, unit_id, node_id, target_space_id, target_parent_node_id,
         name, unit_type, created_by, created_at, updated_at)
      VALUES ('pending-worktree', 'draft-doc', 'draft-node', 'space', NULL,
              'Draft', 'doc', 'draft-owner', 1695000000000, 1695000000000);
    `);
  } finally {
    db.close();
  }
  return filename;
}

// Core v2 stored binary fields inside JSON text under this tag; v3 holds them as MessagePack bin.
function decodeV2Payload(json: string): unknown {
  return JSON.parse(json, (_key, value: unknown) => {
    if (
      typeof value === "object" &&
      value !== null &&
      Object.keys(value).length === 1 &&
      typeof (value as Record<string, unknown>).__univerCollaborationBinary === "string"
    ) {
      return Uint8Array.from(
        Buffer.from((value as Record<string, string>).__univerCollaborationBinary!, "base64"),
      );
    }
    return value;
  });
}
