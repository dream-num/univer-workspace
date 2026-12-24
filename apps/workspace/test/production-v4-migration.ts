import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION } from "../dist/server/db/sqlite/initialize.js";
import { createProductionTestApplication } from "./support/sqlite/production-application.js";
import { DROP_V12_SQL } from "./support/v12-downgrade.js";
import { DROP_V14_SQL } from "./support/v14-downgrade.js";

const directory = mkdtempSync(join(tmpdir(), "workspace-production-v4-migration-"));
const databaseFilename = join(directory, "workspace.sqlite");
const config = {
  host: "127.0.0.1",
  port: 0,
  database: { provider: "sqlite", filename: databaseFilename, collaborationFilename: join(directory, "collaboration.sqlite") },
  secureCookies: false,
  sessionTtlMs: 60_000,
} as const;
const dependencies = {
  unitStore: {
    createUnit: async (input: { readonly unitId: string }) => ({
      unitId: input.unitId,
      headRevision: 1,
    }),
  },
};

try {
  const fresh = await createProductionTestApplication(config, dependencies);
  fresh.connection.exec(`
    INSERT INTO users (id, username, display_name, created_at, updated_at)
    VALUES ('owner', 'owner', 'Owner', 1, 1);
    INSERT INTO external_identities
      (provider, provider_subject, user_id, provider_username, created_at, updated_at)
    VALUES ('github', 'github-owner', 'owner', 'ownerhub', 1, 1);
  `);
  await fresh.close();

  const v4 = new DatabaseSync(databaseFilename);
  v4.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN IMMEDIATE;
    ${DROP_V14_SQL}
    ALTER TABLE external_identities RENAME TO external_identities_v5;
    CREATE TABLE external_identities (
      provider TEXT NOT NULL CHECK (provider IN ('github')),
      provider_subject TEXT NOT NULL,
      user_id TEXT NOT NULL,
      provider_username TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (provider, provider_subject),
      UNIQUE (user_id, provider),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    INSERT INTO external_identities SELECT * FROM external_identities_v5;
    DROP TABLE external_identities_v5;
    ${DROP_V12_SQL}
    ALTER TABLE spaces DROP COLUMN description;
    DROP TABLE IF EXISTS space_stars;
    DROP TABLE IF EXISTS issue_node_refs;
    DROP TABLE IF EXISTS issue_assignees;
    DROP TABLE IF EXISTS issue_label_links;
    DROP TABLE IF EXISTS issue_labels;
    DROP TABLE IF EXISTS issue_events;
    DROP TABLE IF EXISTS issue_comments;
    DROP TABLE IF EXISTS issues;
    DROP TABLE IF EXISTS content_permission_collaborators;
    DROP TABLE IF EXISTS content_permission_objects;
    PRAGMA user_version = 4;
    COMMIT;
    PRAGMA foreign_keys = ON;
  `);
  v4.close();

  const migrated = await createProductionTestApplication(config, dependencies);
  try {
    const version = migrated.connection
      .prepare("PRAGMA user_version")
      .get() as { readonly user_version: number };
    assert.equal(version.user_version, CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION);
    const identity = migrated.connection
      .prepare(
        "SELECT provider, provider_subject, user_id FROM external_identities"
      )
      .get() as Record<string, unknown>;
    assert.deepEqual(
      { ...identity },
      { provider: "github", provider_subject: "github-owner", user_id: "owner" }
    );
    assert.equal(
      readdirSync(directory).filter((name) => name.includes(".v4-backup-")).length,
      1
    );
  } finally {
    await migrated.close();
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}

console.log("Production build migrated and opened a V4 database.");
