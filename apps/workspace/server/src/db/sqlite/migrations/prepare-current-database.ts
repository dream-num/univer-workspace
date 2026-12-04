import { migrateV36ToV37 } from "./v36-to-v37/migrate.js";
import { migrateV35ToV36 } from "./v35-to-v36/migrate.js";
import { migrateV34ToV35 } from "./v34-to-v35/migrate.js";
import { migrateV33ToV34 } from "./v33-to-v34/migrate.js";
import { migrateV32ToV33 } from "./v32-to-v33/migrate.js";
import { migrateV31ToV32 } from "./v31-to-v32/migrate.js";
import { migrateV30ToV31 } from "./v30-to-v31/migrate.js";
import { migrateV29ToV30 } from "./v29-to-v30/migrate.js";
import { migrateV28ToV29 } from "./v28-to-v29/migrate.js";
import { migrateV27ToV28 } from "./v27-to-v28/migrate.js";
import { migrateV26ToV27 } from "./v26-to-v27/migrate.js";
import { migrateV25ToV26 } from "./v25-to-v26/migrate.js";
import { migrateV19ToV20 } from "./v19-to-v20/migrate.js";
import { migrateV20ToV21 } from "./v20-to-v21/migrate.js";
import { migrateV21ToV22 } from "./v21-to-v22/migrate.js";
import { migrateV22ToV23 } from "./v22-to-v23/migrate.js";
import { migrateV23ToV24 } from "./v23-to-v24/migrate.js";
import { migrateV24ToV25 } from "./v24-to-v25/migrate.js";
import { startupStage } from "../../../logging/startup.js";
import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { dirname, basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrateLegacyV0 } from "../legacy-v0/migrate.js";
import { migrateV1ToV2 } from "./v1-to-v2/migrate.js";
import { migrateV2ToV3 } from "./v2-to-v3/migrate.js";
import { migrateV3ToV4 } from "./v3-to-v4/migrate.js";
import { migrateV4ToV5 } from "./v4-to-v5/migrate.js";
import { migrateV6ToV7 } from "./v6-to-v7/migrate.js";
import { migrateV5ToV6 } from "./v5-to-v6/migrate.js";

import { migrateV7ToV8 } from "./v7-to-v8/migrate.js";
import { migrateV8ToV9 } from "./v8-to-v9/migrate.js";
import { migrateV9ToV10 } from "./v9-to-v10/migrate.js";
import { migrateV10ToV11 } from "./v10-to-v11/migrate.js";
import { migrateV11ToV12 } from "./v11-to-v12/migrate.js";
import { migrateV12ToV13 } from "./v12-to-v13/migrate.js";
import { migrateV13ToV14 } from "./v13-to-v14/migrate.js";
import { migrateV14ToV15 } from "./v14-to-v15/migrate.js";
import { migrateV15ToV16 } from "./v15-to-v16/migrate.js";
import { migrateV16ToV17 } from "./v16-to-v17/migrate.js";
import { migrateV18ToV19 } from "./v18-to-v19/migrate.js";
import { migrateV17ToV18 } from "./v17-to-v18/migrate.js";

const TARGET_VERSION = 37;

const V1_TABLES = [
  "users",
  "password_credentials",
  "external_identities",
  "login_sessions",
  "spaces",
  "space_members",
  "trash_batches",
  "nodes",
  "resources",
  "univer_resources",
  "node_link_sharing",
  "node_grants",
  "recent_resources",
  "worktrees",
  "worktree_units",
  "worktree_node_intents",
  "operations",
] as const;
const V1_INDEXES = [
  "login_sessions_user",
  "login_sessions_expiry",
  "spaces_personal_owner",
  "space_members_user",
  "nodes_parent",
  "nodes_trash",
  "node_grants_user",
  "recent_resources_user_opened",
  "worktrees_creator",
  "worktrees_team_space",
  "operations_due",
  "operations_actor",
] as const;
const V1_TRIGGERS = [
  "trash_batches_root_node_delete",
  "nodes_parent_insert",
  "nodes_parent_update",
  "space_members_team_only_insert",
  "node_grants_personal_only_insert",
  "node_link_sharing_personal_only_insert",
] as const;
const V2_TABLES = [
  ...V1_TABLES,
  "blob_resources",
  "blob_upload_sessions",
  "blob_deletion_jobs",
] as const;
const V2_INDEXES = [
  ...V1_INDEXES,
  "blob_upload_sessions_actor",
  "blob_upload_sessions_recovery",
  "blob_deletion_jobs_due",
] as const;
const V2_TRIGGERS = [
  ...V1_TRIGGERS,
  "resources_kind_immutable",
  "univer_resources_kind_guard",
  "blob_resources_kind_guard",
] as const;
const V3_TABLES = [
  ...V2_TABLES.filter((name) => name !== "blob_deletion_jobs"),
  "univer_assets",
  "univer_asset_uploads",
  "object_deletion_jobs",
] as const;
const V3_INDEXES = [
  ...V2_INDEXES.filter((name) => name !== "blob_deletion_jobs_due"),
  "univer_assets_trunk_unit",
  "univer_assets_worktree_unit",
  "univer_asset_uploads_recovery",
  "object_deletion_jobs_due",
] as const;
const V3_TRIGGERS = [
  ...V2_TRIGGERS,
  "univer_assets_trunk_unit_insert",
  "univer_assets_trunk_unit_update",
  "univer_asset_uploads_trunk_unit_insert",
  "univer_asset_uploads_scope_update",
] as const;
const V4_TABLES = V3_TABLES;
const V4_INDEXES = V3_INDEXES;
const V4_TRIGGERS = V3_TRIGGERS;
const V5_TABLES = V4_TABLES;
const V5_INDEXES = V4_INDEXES;
const V5_TRIGGERS = V4_TRIGGERS;
const V6_TABLES = V5_TABLES;
const V6_INDEXES = V5_INDEXES;
const V6_TRIGGERS = V5_TRIGGERS;

type DatabasePreparation =
  | { readonly status: "fresh" | "current" }
  | { readonly status: "migrated"; readonly backupFilename: string };

/**
 * Temporary rollout boundary for the supported legacy schemas.
 *
 * Delete this migrations directory and the initialization call after every deployed database is on V36. Business repositories never
 * import it.
 */
export function prepareCurrentDatabase(filename: string): DatabasePreparation {
  if (
    filename === ":memory:" ||
    !existsSync(filename) ||
    statSync(filename).size === 0
  ) {
    return { status: "fresh" };
  }

  const database = new DatabaseSync(filename);
  try {
    database.exec("PRAGMA busy_timeout = 5000");
    const version = pragmaNumber(database, "user_version");
    if (version === TARGET_VERSION) {
      assertV37Fingerprint(database);
      return { status: "current" };
    }
    if (version === 36) {
      assertV36Fingerprint(database);
      const backupFilename = createBackup(filename, database, 36);
      try {
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V36 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 35) {
      assertV35Fingerprint(database);
      const backupFilename = createBackup(filename, database, 35);
      try {
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V35 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 34) {
      assertV34Fingerprint(database);
      const backupFilename = createBackup(filename, database, 34);
      try {
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V34 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 33) {
      assertV33Fingerprint(database);
      const backupFilename = createBackup(filename, database, 33);
      try {
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V33 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 32) {
      assertV32Fingerprint(database);
      const backupFilename = createBackup(filename, database, 32);
      try {
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V32 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 31) {
      assertV31Fingerprint(database);
      const backupFilename = createBackup(filename, database, 31);
      try {
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V31 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 30) {
      assertV30Fingerprint(database);
      const backupFilename = createBackup(filename, database, 30);
      try {
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V30 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 29) {
      assertV29Fingerprint(database);
      const backupFilename = createBackup(filename, database, 29);
      try {
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V29 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 28) {
      assertV28Fingerprint(database);
      const backupFilename = createBackup(filename, database, 28);
      try {
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V28 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 27) {
      assertV27Fingerprint(database);
      const backupFilename = createBackup(filename, database, 27);
      try {
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V27 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 26) {
      assertV26Fingerprint(database);
      const backupFilename = createBackup(filename, database, 26);
      try {
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V26 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 25) {
      assertV25Fingerprint(database);
      const backupFilename = createBackup(filename, database, 25);
      try {
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V25 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 24) {
      assertV24Fingerprint(database);
      const backupFilename = createBackup(filename, database, 24);
      try {
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V24 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 23) {
      assertV23Fingerprint(database);
      const backupFilename = createBackup(filename, database, 23);
      try {
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V23 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 22) {
      assertV22Fingerprint(database);
      const backupFilename = createBackup(filename, database, 22);
      try {
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V22 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 21) {
      assertV21Fingerprint(database);
      const backupFilename = createBackup(filename, database, 21);
      try {
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V21 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 20) {
      assertV20Fingerprint(database);
      const backupFilename = createBackup(filename, database, 20);
      try {
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V20 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 19) {
      assertV19Fingerprint(database);
      const backupFilename = createBackup(filename, database, 19);
      try {
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V19 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 18) {
      assertV18Fingerprint(database);
      const backupFilename = createBackup(filename, database, 18);
      try {
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V18 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 17) {
      assertV17Fingerprint(database);
      const backupFilename = createBackup(filename, database, 17);
      try {
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V17 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 16) {
      assertV16Fingerprint(database);
      const backupFilename = createBackup(filename, database, 16);
      try {
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V16 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 15) {
      assertV15Fingerprint(database);
      const backupFilename = createBackup(filename, database, 15);
      try {
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V15 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 14) {
      assertV14Fingerprint(database);
      const backupFilename = createBackup(filename, database, 14);
      try {
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V14 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 12) {
      assertV12Fingerprint(database);
      const backupFilename = createBackup(filename, database, 12);
      try {
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V12 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 13) {
      assertV13Fingerprint(database);
      const backupFilename = createBackup(filename, database, 13);
      try {
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V13 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 11) {
      assertV11Fingerprint(database);
      const backupFilename = createBackup(filename, database, 11);
      try {
        startupStage("product.v11-to-v12", () => migrateV11ToV12(database));
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V11 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 10) {
      assertV10Fingerprint(database);
      const backupFilename = createBackup(filename, database, 10);
      try {
        startupStage("product.v10-to-v11", () => migrateV10ToV11(database));
        startupStage("product.v11-to-v12", () => migrateV11ToV12(database));
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V10 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 9) {
      assertV9Fingerprint(database);
      const backupFilename = createBackup(filename, database, 9);
      try {
        startupStage("product.v9-to-v10", () => migrateV9ToV10(database));
        startupStage("product.v10-to-v11", () => migrateV10ToV11(database));
        startupStage("product.v11-to-v12", () => migrateV11ToV12(database));
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V9 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 8) {
      assertV8Fingerprint(database);
      const backupFilename = createBackup(filename, database, 8);
      try {
        startupStage("product.v8-to-v9", () => migrateV8ToV9(database));
        startupStage("product.v9-to-v10", () => migrateV9ToV10(database));
        startupStage("product.v10-to-v11", () => migrateV10ToV11(database));
        startupStage("product.v11-to-v12", () => migrateV11ToV12(database));
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V8 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 7) {
      assertV7Fingerprint(database);
      const backupFilename = createBackup(filename, database, 7);
      try {
        startupStage("product.v7-to-v8", () => migrateV7ToV8(database));
        startupStage("product.v8-to-v9", () => migrateV8ToV9(database));
        startupStage("product.v9-to-v10", () => migrateV9ToV10(database));
        startupStage("product.v10-to-v11", () => migrateV10ToV11(database));
        startupStage("product.v11-to-v12", () => migrateV11ToV12(database));
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V7 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 6) {
      assertV6Fingerprint(database);
      if (objectSql(database, "table", "operations").includes("replace_blob_content")) {
        throw new Error("Product database V6 fingerprint mismatch (operations already accepts Blob replacement).");
      }
      const backupFilename = createBackup(filename, database, 6);
      try {
        startupStage("product.v6-to-v7", () => migrateV6ToV7(database));
        startupStage("product.v7-to-v8", () => migrateV7ToV8(database));
        startupStage("product.v8-to-v9", () => migrateV8ToV9(database));
        startupStage("product.v9-to-v10", () => migrateV9ToV10(database));
        startupStage("product.v10-to-v11", () => migrateV10ToV11(database));
        startupStage("product.v11-to-v12", () => migrateV11ToV12(database));
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(`Workspace V6 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`, { cause: error });
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 5) {
      if (hasColumn(database, "spaces", "public_read")) {
        throw new Error("Product database V5 fingerprint mismatch (Space already has public_read)." );
      }
      assertV5Fingerprint(database);
      const backupFilename = createBackup(filename, database, 5);
      try {
        startupStage("product.v5-to-v6", () => migrateV5ToV6(database));
        startupStage("product.v6-to-v7", () => migrateV6ToV7(database));
        startupStage("product.v7-to-v8", () => migrateV7ToV8(database));
        startupStage("product.v8-to-v9", () => migrateV8ToV9(database));
        startupStage("product.v9-to-v10", () => migrateV9ToV10(database));
        startupStage("product.v10-to-v11", () => migrateV10ToV11(database));
        startupStage("product.v11-to-v12", () => migrateV11ToV12(database));
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(
          `Workspace V5 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`,
          { cause: error }
        );
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 4) {
      const preAssetMigration = hasColumn(
        database,
        "univer_asset_uploads",
        "detected_media_type"
      );
      if (preAssetMigration) {
        assertV3Fingerprint(database);
      } else {
        assertV4Fingerprint(database);
      }
      const backupFilename = createBackup(filename, database, 4);
      try {
        if (preAssetMigration) {
          startupStage("product.v3-to-v4", () => migrateV3ToV4(database));
        }
        startupStage("product.v4-to-v5", () => migrateV4ToV5(database));
        startupStage("product.v5-to-v6", () => migrateV5ToV6(database));
        startupStage("product.v6-to-v7", () => migrateV6ToV7(database));
        startupStage("product.v7-to-v8", () => migrateV7ToV8(database));
        startupStage("product.v8-to-v9", () => migrateV8ToV9(database));
        startupStage("product.v9-to-v10", () => migrateV9ToV10(database));
        startupStage("product.v10-to-v11", () => migrateV10ToV11(database));
        startupStage("product.v11-to-v12", () => migrateV11ToV12(database));
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(
          `Workspace V4 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`,
          { cause: error }
        );
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 3) {
      assertV3Fingerprint(database);
      const backupFilename = createBackup(filename, database, 3);
      try {
        startupStage("product.v3-to-v4", () => migrateV3ToV4(database));
        startupStage("product.v4-to-v5", () => migrateV4ToV5(database));
        startupStage("product.v5-to-v6", () => migrateV5ToV6(database));
        startupStage("product.v6-to-v7", () => migrateV6ToV7(database));
        startupStage("product.v7-to-v8", () => migrateV7ToV8(database));
        startupStage("product.v8-to-v9", () => migrateV8ToV9(database));
        startupStage("product.v9-to-v10", () => migrateV9ToV10(database));
        startupStage("product.v10-to-v11", () => migrateV10ToV11(database));
        startupStage("product.v11-to-v12", () => migrateV11ToV12(database));
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(
          `Workspace V3 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`,
          { cause: error }
        );
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 2) {
      assertV2Fingerprint(database);
      const backupFilename = createBackup(filename, database, 2);
      try {
        startupStage("product.v2-to-v3", () => migrateV2ToV3(database));
        startupStage("product.v3-to-v4", () => migrateV3ToV4(database));
        startupStage("product.v4-to-v5", () => migrateV4ToV5(database));
        startupStage("product.v5-to-v6", () => migrateV5ToV6(database));
        startupStage("product.v6-to-v7", () => migrateV6ToV7(database));
        startupStage("product.v7-to-v8", () => migrateV7ToV8(database));
        startupStage("product.v8-to-v9", () => migrateV8ToV9(database));
        startupStage("product.v9-to-v10", () => migrateV9ToV10(database));
        startupStage("product.v10-to-v11", () => migrateV10ToV11(database));
        startupStage("product.v11-to-v12", () => migrateV11ToV12(database));
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(
          `Workspace V2 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`,
          { cause: error }
        );
      }
      return { status: "migrated", backupFilename };
    }
    if (version === 1) {
      assertV1Fingerprint(database);
      const backupFilename = createBackup(filename, database, 1);
      try {
        startupStage("product.v1-to-v2", () => migrateV1ToV2(database));
        startupStage("product.v2-to-v3", () => migrateV2ToV3(database));
        startupStage("product.v3-to-v4", () => migrateV3ToV4(database));
        startupStage("product.v4-to-v5", () => migrateV4ToV5(database));
        startupStage("product.v5-to-v6", () => migrateV5ToV6(database));
        startupStage("product.v6-to-v7", () => migrateV6ToV7(database));
        startupStage("product.v7-to-v8", () => migrateV7ToV8(database));
        startupStage("product.v8-to-v9", () => migrateV8ToV9(database));
        startupStage("product.v9-to-v10", () => migrateV9ToV10(database));
        startupStage("product.v10-to-v11", () => migrateV10ToV11(database));
        startupStage("product.v11-to-v12", () => migrateV11ToV12(database));
        startupStage("product.v12-to-v13", () => migrateV12ToV13(database));
        startupStage("product.v13-to-v14", () => migrateV13ToV14(database));
        startupStage("product.v14-to-v15", () => migrateV14ToV15(database));
        startupStage("product.v15-to-v16", () => migrateV15ToV16(database));
        startupStage("product.v16-to-v17", () => migrateV16ToV17(database));
        startupStage("product.v17-to-v18", () => migrateV17ToV18(database));
        startupStage("product.v18-to-v19", () => migrateV18ToV19(database));
        startupStage("product.v19-to-v20", () => migrateV19ToV20(database));
        startupStage("product.v20-to-v21", () => migrateV20ToV21(database));
        startupStage("product.v21-to-v22", () => migrateV21ToV22(database));
        startupStage("product.v22-to-v23", () => migrateV22ToV23(database));
        startupStage("product.v23-to-v24", () => migrateV23ToV24(database));
        startupStage("product.v24-to-v25", () => migrateV24ToV25(database));
        startupStage("product.v25-to-v26", () => migrateV25ToV26(database));
        startupStage("product.v26-to-v27", () => migrateV26ToV27(database));
        startupStage("product.v27-to-v28", () => migrateV27ToV28(database));
        startupStage("product.v28-to-v29", () => migrateV28ToV29(database));
        startupStage("product.v29-to-v30", () => migrateV29ToV30(database));
        startupStage("product.v30-to-v31", () => migrateV30ToV31(database));
        startupStage("product.v31-to-v32", () => migrateV31ToV32(database));
        startupStage("product.v32-to-v33", () => migrateV32ToV33(database));
        startupStage("product.v33-to-v34", () => migrateV33ToV34(database));
        startupStage("product.v34-to-v35", () => migrateV34ToV35(database));
        startupStage("product.v35-to-v36", () => migrateV35ToV36(database));
        startupStage("product.v36-to-v37", () => migrateV36ToV37(database));
        assertV37Fingerprint(database);
        database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch (error) {
        throw new Error(
          `Workspace V1 to V37 migration failed. The failing transaction was rolled back and a consistent backup is at ${backupFilename}.`,
          { cause: error }
        );
      }
      return { status: "migrated", backupFilename };
    }
    if (version !== 0) {
      throw new Error(
        `Unsupported product database version ${version}; expected 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, or ${TARGET_VERSION}.`
      );
    }
    if (!hasTable(database, "catalog_entries") && !hasTable(database, "files")) {
      throw new Error(
        "The unversioned product database is not the supported Workspace V0 schema."
      );
    }

    const backupFilename = createBackup(filename, database, 0);

    try {
      startupStage("product.v0-to-v37", () => migrateLegacyV0(database));
    } catch (error) {
      throw new Error(
        `Legacy Workspace database migration failed. The original V0 database was preserved by the transaction and its consistent backup is at ${backupFilename}.`,
        { cause: error }
      );
    }
    try {
      assertV37Fingerprint(database);
      database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch (error) {
      throw new Error(
        `Workspace database migration committed, but startup finalization failed. Restore or inspect the consistent V0 backup at ${backupFilename} before retrying.`,
        { cause: error }
      );
    }
    return { status: "migrated", backupFilename };
  } finally {
    database.close();
  }
}

function createBackup(
  filename: string,
  database: DatabaseSync,
  version: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 32 | 33 | 34 | 35 | 36
): string {
  const backupFilename = uniqueBackupFilename(filename, version);
  try {
    startupStage("product.backup", () => database.prepare("VACUUM INTO ?").run(backupFilename));
    startupStage("product.backup.validate", () => verifyBackup(backupFilename, version));
    return backupFilename;
  } catch (error) {
    throw new Error(
      `Could not create and verify a consistent V${version} backup at ${backupFilename}. The product database was not migrated.`,
      { cause: error }
    );
  }
}

function uniqueBackupFilename(filename: string, version: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 32 | 33 | 34 | 35 | 36): string {
  const timestamp = new Date()
    .toISOString()
    .replaceAll(":", "")
    .replaceAll("-", "")
    .replace(".", "");
  const directory = dirname(filename);
  const name = basename(filename);
  return join(
    directory,
    `${name}.v${version}-backup-${timestamp}-${randomUUID()}.sqlite`
  );
}

function verifyBackup(filename: string, version: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 32 | 33 | 34 | 35 | 36): void {
  const backup = new DatabaseSync(filename, { readOnly: true });
  try {
    const integrity = backup.prepare("PRAGMA integrity_check").get() as
      | { readonly integrity_check?: unknown }
      | undefined;
    if (integrity?.integrity_check !== "ok") {
      throw new Error(`The V${version} backup failed integrity_check: ${String(integrity?.integrity_check)}`);
    }
    if (pragmaNumber(backup, "user_version") !== version) {
      throw new Error(`The V${version} backup has an unexpected schema version.`);
    }
    if (version === 0) {
      if (!hasTable(backup, "catalog_entries") || !hasTable(backup, "files")) {
        throw new Error("The V0 backup is missing legacy catalog tables.");
      }
    } else if (version === 1) {
      assertV1Fingerprint(backup);
    } else if (version === 2) {
      assertV2Fingerprint(backup);
    } else if (version === 3) {
      assertV3Fingerprint(backup);
    } else if (version === 36) {
      assertV36Fingerprint(backup);
    } else if (version === 35) {
      assertV35Fingerprint(backup);
    } else if (version === 26) {
      assertV26Fingerprint(backup);
    } else if (version === 25) {
      assertV25Fingerprint(backup);
    } else if (version === 24) {
      assertV24Fingerprint(backup);
    } else if (version === 23) {
      assertV23Fingerprint(backup);
    } else if (version === 22) {
      assertV22Fingerprint(backup);
    } else if (version === 21) {
      assertV21Fingerprint(backup);
    } else if (version === 20) {
      assertV20Fingerprint(backup);
    } else if (version === 19) {
      assertV19Fingerprint(backup);
    } else if (version === 18) {
      assertV18Fingerprint(backup);
    } else if (version === 17) {
      assertV17Fingerprint(backup);
    } else if (version === 16) {
      assertV16Fingerprint(backup);
    } else if (version === 15) {
      assertV15Fingerprint(backup);
    } else if (version === 14) {
      assertV14Fingerprint(backup);
    } else if (version === 13) {
      assertV13Fingerprint(backup);
    } else if (version === 12) {
      assertV12Fingerprint(backup);
    } else if (version === 11) {
      assertV11Fingerprint(backup);
    } else if (version === 10) {
      assertV10Fingerprint(backup);
    } else if (version === 9) {
      assertV9Fingerprint(backup);
    } else if (version === 8) {
      assertV8Fingerprint(backup);
    } else if (version === 7) {
      assertV7Fingerprint(backup);
    } else if (version === 6) {
      assertV6Fingerprint(backup);
    } else if (version === 5) {
      assertV5Fingerprint(backup);
    } else if (
      hasColumn(backup, "univer_asset_uploads", "detected_media_type")
    ) {
      assertV3Fingerprint(backup);
    } else {
      assertV4Fingerprint(backup);
    }
  } finally {
    backup.close();
  }
}

function assertV1Fingerprint(database: DatabaseSync): void {
  const missing = [
    ...V1_TABLES.filter((name) => !hasObject(database, "table", name)),
    ...V1_INDEXES.filter((name) => !hasObject(database, "index", name)),
    ...V1_TRIGGERS.filter((name) => !hasObject(database, "trigger", name)),
  ];
  const legacy = ["catalog_entries", "files", "worktree_new_files"].filter(
    (table) => hasTable(database, table)
  );
  if (missing.length > 0 || legacy.length > 0) {
    throw new Error(
      `Product database V1 fingerprint mismatch (missing: ${missing.join(", ") || "none"}; legacy: ${legacy.join(", ") || "none"}).`
    );
  }
  assertColumns(database, "resources", [
    "id",
    "node_id",
    "created_at",
    "updated_at",
  ], 1);
  assertColumns(database, "operations", [
    "id", "kind", "actor_user_id", "step", "state", "payload_json",
    "result_json", "attempt_count", "next_attempt_at", "last_error_code",
    "last_error_message", "lease_owner", "lease_expires_at", "created_at",
    "updated_at", "completed_at",
  ], 1);
  const operationSql = objectSql(database, "table", "operations");
  if (operationSql.includes("create_blob_resource")) {
    throw new Error("Product database V1 fingerprint mismatch (operations already accepts Blob kind)." );
  }
}

function assertV2Fingerprint(database: DatabaseSync): void {
  const missing = [
    ...V2_TABLES.filter((name) => !hasObject(database, "table", name)),
    ...V2_INDEXES.filter((name) => !hasObject(database, "index", name)),
    ...V2_TRIGGERS.filter((name) => !hasObject(database, "trigger", name)),
  ];
  const legacy = ["catalog_entries", "files", "worktree_new_files"].filter(
    (table) => hasTable(database, table)
  );
  if (missing.length > 0 || legacy.length > 0) {
    throw new Error(
      `Product database V2 fingerprint mismatch (missing: ${missing.join(", ") || "none"}; legacy: ${legacy.join(", ") || "none"}).`
    );
  }
  assertColumns(database, "resources", [
    "id",
    "node_id",
    "kind",
    "created_at",
    "updated_at",
  ], 2);
  assertColumns(database, "blob_resources", [
    "resource_id", "object_key", "original_filename", "media_type",
    "byte_size", "sha256", "etag", "availability", "created_at", "updated_at",
  ], 2);
  assertColumns(database, "blob_upload_sessions", [
    "id", "operation_id", "actor_user_id", "target_space_id",
    "target_parent_node_id", "node_id", "resource_id", "object_key",
    "node_name", "original_filename", "declared_media_type",
    "detected_media_type", "byte_size", "received_size", "sha256", "etag",
    "state", "expires_at", "created_at", "updated_at", "completed_at",
    "last_error_code", "last_error_message",
  ], 2);
  assertColumns(database, "blob_deletion_jobs", [
    "id", "object_key", "reason", "attempt_count", "next_attempt_at",
    "lease_owner", "lease_expires_at", "last_error_code",
    "last_error_message", "created_at", "updated_at",
  ], 2);
  if (!objectSql(database, "table", "operations").includes("create_blob_resource")) {
    throw new Error("Product database V2 fingerprint mismatch (operations lacks Blob kind)." );
  }
}

function assertV3Fingerprint(database: DatabaseSync): void {
  const missing = [
    ...V3_TABLES.filter((name) => !hasObject(database, "table", name)),
    ...V3_INDEXES.filter((name) => !hasObject(database, "index", name)),
    ...V3_TRIGGERS.filter((name) => !hasObject(database, "trigger", name)),
  ];
  const legacy = [
    "catalog_entries",
    "files",
    "worktree_new_files",
    "blob_deletion_jobs",
  ].filter((table) => hasTable(database, table));
  if (missing.length > 0 || legacy.length > 0) {
    throw new Error(
      `Product database V3 fingerprint mismatch (missing: ${missing.join(", ") || "none"}; legacy: ${legacy.join(", ") || "none"}).`
    );
  }
  assertColumns(database, "univer_assets", [
    "id", "unit_id", "worktree_id", "object_key", "original_filename",
    "media_type", "byte_size", "sha256", "etag", "created_by", "created_at",
  ], 3);
  assertColumns(database, "univer_asset_uploads", [
    "id", "asset_id", "unit_id", "worktree_id", "object_key",
    "actor_user_id", "original_filename", "declared_media_type",
    "detected_media_type", "expected_size", "received_size", "sha256",
    "etag", "state", "created_at", "updated_at", "expires_at",
  ], 3);
  assertColumns(database, "object_deletion_jobs", [
    "id", "object_key", "reason", "attempt_count", "next_attempt_at",
    "lease_owner", "lease_expires_at", "last_error_code",
    "last_error_message", "created_at", "updated_at",
  ], 3);
  const deletionJobsSql = objectSql(database, "table", "object_deletion_jobs");
  if (
    ![
      "blob_resource_deleted",
      "blob_upload_abandoned",
      "univer_unit_deleted",
      "univer_asset_upload_abandoned",
      "worktree_asset_expired",
    ].every((reason) => deletionJobsSql.includes(reason))
  ) {
    throw new Error("Product database V3 fingerprint mismatch (Object Deletion reasons differ)." );
  }
}

function assertV4Fingerprint(database: DatabaseSync): void {
  const missing = [
    ...V4_TABLES.filter((name) => !hasObject(database, "table", name)),
    ...V4_INDEXES.filter((name) => !hasObject(database, "index", name)),
    ...V4_TRIGGERS.filter((name) => !hasObject(database, "trigger", name)),
  ];
  const legacy = [
    "catalog_entries",
    "files",
    "worktree_new_files",
    "blob_deletion_jobs",
    "univer_asset_uploads_v3",
  ].filter((table) => hasTable(database, table));
  if (missing.length > 0 || legacy.length > 0) {
    throw new Error(
      `Product database V4 fingerprint mismatch (missing: ${missing.join(", ") || "none"}; legacy: ${legacy.join(", ") || "none"}).`
    );
  }
  assertColumns(database, "univer_assets", [
    "id", "unit_id", "worktree_id", "object_key", "original_filename",
    "media_type", "byte_size", "sha256", "etag", "created_by", "created_at",
  ], 4);
  assertColumns(database, "univer_asset_uploads", [
    "id", "asset_id", "unit_id", "worktree_id", "object_key",
    "actor_user_id", "original_filename", "declared_media_type",
    "expected_size", "received_size", "sha256", "etag", "state",
    "created_at", "updated_at", "expires_at",
  ], 4);
  assertColumns(database, "object_deletion_jobs", [
    "id", "object_key", "reason", "attempt_count", "next_attempt_at",
    "lease_owner", "lease_expires_at", "last_error_code",
    "last_error_message", "created_at", "updated_at",
  ], 4);
  const deletionJobsSql = objectSql(database, "table", "object_deletion_jobs");
  if (
    ![
      "blob_resource_deleted",
      "blob_upload_abandoned",
      "univer_unit_deleted",
      "univer_asset_upload_abandoned",
      "worktree_asset_expired",
    ].every((reason) => deletionJobsSql.includes(reason))
  ) {
    throw new Error("Product database V4 fingerprint mismatch (Object Deletion reasons differ)." );
  }
}

function requiredLegacyTriggers(database: DatabaseSync, triggers: readonly string[]): readonly string[] {
  return pragmaNumber(database, "user_version") >= 37
    ? triggers.filter((name) => name !== "node_link_sharing_personal_only_insert")
    : triggers;
}

function assertV5Fingerprint(database: DatabaseSync): void {
  const missing = [
    ...V5_TABLES.filter((name) => !hasObject(database, "table", name)),
    ...V5_INDEXES.filter((name) => !hasObject(database, "index", name)),
    ...requiredLegacyTriggers(database, V5_TRIGGERS).filter((name) => !hasObject(database, "trigger", name)),
  ];
  const legacy = [
    "catalog_entries",
    "files",
    "worktree_new_files",
    "blob_deletion_jobs",
    "univer_asset_uploads_v3",
    "external_identities_v4",
  ].filter((table) => hasTable(database, table));
  if (missing.length > 0 || legacy.length > 0) {
    throw new Error(
      `Product database V5 fingerprint mismatch (missing: ${missing.join(", ") || "none"}; legacy: ${legacy.join(", ") || "none"}).`
    );
  }
  const identitySql = objectSql(database, "table", "external_identities");
  if (!identitySql.includes("github") || !identitySql.includes("discord")) {
    throw new Error("Product database V5 fingerprint mismatch (External Identity Providers differ).");
  }
  assertColumns(database, "external_identities", [
    "provider", "provider_subject", "user_id", "provider_username",
    "created_at", "updated_at",
  ], 5);
  assertColumns(database, "univer_assets", [
    "id", "unit_id", "worktree_id", "object_key", "original_filename",
    "media_type", "byte_size", "sha256", "etag", "created_by", "created_at",
  ], 5);
  assertColumns(database, "univer_asset_uploads", [
    "id", "asset_id", "unit_id", "worktree_id", "object_key",
    "actor_user_id", "original_filename", "declared_media_type",
    "expected_size", "received_size", "sha256", "etag", "state",
    "created_at", "updated_at", "expires_at",
  ], 5);
  assertColumns(database, "object_deletion_jobs", [
    "id", "object_key", "reason", "attempt_count", "next_attempt_at",
    "lease_owner", "lease_expires_at", "last_error_code",
    "last_error_message", "created_at", "updated_at",
  ], 5);
  const deletionJobsSql = objectSql(database, "table", "object_deletion_jobs");
  if (
    ![
      "blob_resource_deleted",
      "blob_upload_abandoned",
      "univer_unit_deleted",
      "univer_asset_upload_abandoned",
      "worktree_asset_expired",
    ].every((reason) => deletionJobsSql.includes(reason))
  ) {
    throw new Error("Product database V5 fingerprint mismatch (Object Deletion reasons differ)." );
  }
}

const SPACE_COLUMNS = [
  "id", "type", "name", "owner_user_id", "created_at", "updated_at",
  "public_read",
] as const;

function assertV6Fingerprint(database: DatabaseSync, spaceColumns: readonly string[] = SPACE_COLUMNS): void {
  const missing = [
    ...V6_TABLES.filter((name) => !hasObject(database, "table", name)),
    ...V6_INDEXES.filter((name) => !hasObject(database, "index", name)),
    ...requiredLegacyTriggers(database, V6_TRIGGERS).filter((name) => !hasObject(database, "trigger", name)),
  ];
  if (missing.length > 0) {
    throw new Error(
      `Product database V6 fingerprint mismatch (missing: ${missing.join(", ")}).`
    );
  }
  assertV5Fingerprint(database);
  assertColumns(database, "spaces", spaceColumns, 6);
  const spacesSql = objectSql(database, "table", "spaces");
  if (!spacesSql.includes("public_read") || !spacesSql.includes("public_read IN (0, 1)")) {
    throw new Error("Product database V6 fingerprint mismatch (Space public-read policy differs).");
  }
}

function assertV7Fingerprint(database: DatabaseSync, spaceColumns?: readonly string[]): void {
  assertV6Fingerprint(database, spaceColumns);
  if (!objectSql(database, "table", "operations").includes("replace_blob_content") ||
      !objectSql(database, "table", "object_deletion_jobs").includes("blob_content_replaced")) {
    throw new Error("Product database V7 fingerprint mismatch (Blob replacement schema differs).");
  }
}

function assertV8Fingerprint(database: DatabaseSync, spaceColumns?: readonly string[]): void {
  assertV7Fingerprint(database, spaceColumns);
  assertColumns(database, "content_permission_objects", [
    "id", "unit_id", "object_type", "creator_user_id", "name", "strategies_json",
    "read_scope", "edit_scope", "created_at", "updated_at",
  ], 8);
  assertColumns(database, "content_permission_collaborators", ["object_id", "user_id", "role"], 8);
  if (!hasObject(database, "index", "content_permission_objects_unit") ||
      !objectSql(database, "table", "content_permission_objects").includes("REFERENCES univer_resources(unit_id) ON DELETE CASCADE") ||
      !objectSql(database, "table", "content_permission_collaborators").includes("role IN (0, 1)")) {
    throw new Error("Product database V8 fingerprint mismatch (content permissions).");
  }
}

const ISSUE_COLUMNS = [
  "id", "space_id", "number", "title", "body", "state", "state_reason",
  "author_user_id", "closed_by_user_id", "closed_at", "created_at", "updated_at",
] as const;

function assertV9Fingerprint(database: DatabaseSync, spaceColumns?: readonly string[], issueColumns: readonly string[] = ISSUE_COLUMNS): void {
  assertV8Fingerprint(database, spaceColumns);
  assertColumns(database, "issues", issueColumns, 9);
  assertColumns(database, "issue_comments", ["id", "issue_id", "author_user_id", "body", "created_at", "updated_at"], 9);
  assertColumns(database, "issue_events", ["id", "issue_id", "actor_user_id", "kind", "payload_json", "created_at"], 9);
  assertColumns(database, "issue_labels", ["id", "space_id", "name", "color", "description", "created_at", "updated_at"], 9);
  assertColumns(database, "issue_label_links", ["issue_id", "label_id"], 9);
  assertColumns(database, "issue_assignees", ["issue_id", "user_id"], 9);
  assertColumns(database, "issue_node_refs", ["issue_id", "node_id", "created_at"], 9);
  const missing = [
    "issues_space_state_created", "issues_space_state_updated", "issue_comments_issue",
    "issue_events_issue", "issue_labels_space_name", "issue_label_links_label",
    "issue_assignees_user", "issue_node_refs_node",
  ].filter((name) => !hasObject(database, "index", name));
  if (missing.length > 0 || !objectSql(database, "table", "issues").includes("state_reason IN ('completed', 'not_planned')")) {
    throw new Error(`Product database V9 fingerprint mismatch (issues: ${missing.join(", ") || "schema differs"}).`);
  }
}

function assertV10Fingerprint(database: DatabaseSync, spaceColumns?: readonly string[], issueColumns: readonly string[] = ISSUE_COLUMNS): void {
  assertV9Fingerprint(database, spaceColumns, issueColumns);
  assertColumns(database, "space_stars", ["space_id", "user_id", "created_at"], 10);
  const sql = objectSql(database, "table", "space_stars");
  if (!["PRIMARY KEY (space_id, user_id)", "REFERENCES spaces(id) ON DELETE CASCADE", "REFERENCES users(id) ON DELETE CASCADE"].every((constraint) => sql.includes(constraint))) {
    throw new Error("Product database V10 fingerprint mismatch (Space stars constraints differ).");
  }
}

function assertV11Fingerprint(database: DatabaseSync, spaceColumns: readonly string[] = [...SPACE_COLUMNS, "description"], issueColumns: readonly string[] = ISSUE_COLUMNS): void {
  assertV10Fingerprint(database, spaceColumns, issueColumns);
  const sql = objectSql(database, "table", "spaces");
  if (!sql.includes("description TEXT NOT NULL DEFAULT ''")) {
    throw new Error("Product database V11 fingerprint mismatch (Space description differs).");
  }
}

function assertV12Fingerprint(database: DatabaseSync, issueColumns: readonly string[] = ISSUE_COLUMNS, spaceColumns: readonly string[] = [...SPACE_COLUMNS, "description", "slug"]): void {
  assertV11Fingerprint(database, spaceColumns, issueColumns);
  const missing = [
    ...["spaces_owner_slug", "worktrees_team_number", "worktrees_user_number"].filter((name) => !hasObject(database, "index", name)),
    ...["spaces_slug_insert", "spaces_slug_update"].filter((name) => !hasObject(database, "trigger", name)),
  ];
  if (missing.length > 0 || !objectSql(database, "table", "spaces").includes("slug TEXT COLLATE NOCASE")) {
    throw new Error(`Product database V12 fingerprint mismatch (slug and number: ${missing.join(", ") || "schema differs"}).`);
  }
  if (!hasColumn(database, "worktrees", "number")) {
    throw new Error("Product database V12 fingerprint mismatch (worktrees.number missing).");
  }
}

function assertV13Fingerprint(database: DatabaseSync, issueColumns: readonly string[] = ISSUE_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV12Fingerprint(database, issueColumns, spaceColumns);
  const identitySql = objectSql(database, "table", "external_identities");
  if (!identitySql.includes("google")) {
    throw new Error("Product database V13 fingerprint mismatch (External Identity Providers differ).");
  }
  assertColumns(database, "external_identities", [
    "provider", "provider_subject", "user_id", "provider_username",
    "created_at", "updated_at",
  ], 13);
}

const USER_COLUMNS = [
  "id", "username", "display_name", "avatar_url", "created_at",
  "updated_at", "email",
];

function assertV14Fingerprint(database: DatabaseSync, issueColumns: readonly string[] = ISSUE_COLUMNS, userColumns: readonly string[] = USER_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV13Fingerprint(database, issueColumns, spaceColumns);
  assertColumns(database, "users", userColumns, 14);
  const emailColumn = (
    database.prepare("PRAGMA table_info(users)").all() as unknown as Array<{
      readonly name: string;
      readonly notnull: number;
    }>
  ).find((column) => column.name === "email");
  if (emailColumn?.notnull !== 0) {
    throw new Error(
      "Product database V14 fingerprint mismatch (users.email must be nullable)."
    );
  }
  const emailIndexSql = objectSql(database, "index", "users_email");
  if (
    !emailIndexSql.includes("UNIQUE") ||
    !emailIndexSql.includes("email") ||
    !emailIndexSql.includes("WHERE email IS NOT NULL")
  ) {
    throw new Error(
      "Product database V14 fingerprint mismatch (users_email partial unique index differs)."
    );
  }
  if (!hasTable(database, "email_login_codes")) {
    throw new Error(
      "Product database V14 fingerprint mismatch (email_login_codes missing)."
    );
  }
  assertColumns(database, "email_login_codes", [
    "id", "email", "code_hash", "attempts", "created_at", "expires_at",
    "consumed_at",
  ], 14);
  if (
    !hasObject(database, "index", "email_login_codes_email") ||
    !hasObject(database, "index", "email_login_codes_expiry")
  ) {
    throw new Error(
      "Product database V14 fingerprint mismatch (Email login code indexes missing)."
    );
  }
}

function assertV15Fingerprint(database: DatabaseSync, issueColumns: readonly string[] = ISSUE_COLUMNS, userColumns: readonly string[] = USER_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV14Fingerprint(database, issueColumns, userColumns, spaceColumns);
  assertColumns(database, "space_pins", ["user_id", "space_id", "position", "created_at"], 15);
  const sql = objectSql(database, "table", "space_pins");
  if (![
    "user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE",
    "space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE",
    "position INTEGER NOT NULL", "created_at INTEGER NOT NULL",
    "PRIMARY KEY (user_id, space_id)", "UNIQUE (user_id, position)",
  ].every((constraint) => sql.includes(constraint)) ||
      !objectSql(database, "index", "space_stars_user").includes("ON space_stars(user_id, created_at)")) {
    throw new Error("Product database V15 fingerprint mismatch (Space pins or stars index differ).");
  }
}

function assertV16Fingerprint(database: DatabaseSync, userColumns: readonly string[] = USER_COLUMNS, spaceColumns?: readonly string[]): void {
  for (const [table, column] of [
    ["login_sessions", "write_source"],
    ["worktrees", "created_via"],
    ["issues", "created_via"],
  ] as const) {
    if (!hasColumn(database, table, column) ||
        !objectSql(database, "table", table).includes(`${column} TEXT CHECK (${column} IN ('browser', 'agent'))`)) {
      throw new Error(`Product database V16 fingerprint mismatch (${table}.${column} differs).`);
    }
  }
  assertV15Fingerprint(database, [...ISSUE_COLUMNS, "created_via"], userColumns, spaceColumns);
}

const INTENT_COLUMNS = [
  "worktree_id", "unit_id", "node_id", "target_space_id", "target_parent_node_id",
  "name", "unit_type", "created_by", "activated_at", "discarded_at", "created_at",
  "updated_at",
];

function assertV17Fingerprint(database: DatabaseSync, userColumns: readonly string[] = USER_COLUMNS, intentColumns: readonly string[] = INTENT_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV16Fingerprint(database, userColumns, spaceColumns);
  assertColumns(database, "univer_resources", ["resource_id", "unit_id", "unit_type"], 17);
  assertColumns(database, "worktree_node_intents", intentColumns, 17);
  const unitTypeCheck = "unit_type IN ('sheet', 'doc', 'slide', 'board', 'base', 'pdf')";
  if (
    !objectSql(database, "table", "univer_resources").includes(unitTypeCheck) ||
    !objectSql(database, "table", "worktree_node_intents").includes(unitTypeCheck) ||
    !["univer_resources_kind_guard", "univer_assets_trunk_unit_insert",
      "univer_assets_trunk_unit_update", "univer_asset_uploads_trunk_unit_insert"]
      .every((name) => hasObject(database, "trigger", name))
  ) {
    throw new Error("Product database V17 fingerprint mismatch (PDF Unit type CHECK or Univer Resource triggers differ).");
  }
}

function assertV18Fingerprint(database: DatabaseSync, userColumns: readonly string[] = USER_COLUMNS, intentColumns: readonly string[] = INTENT_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV17Fingerprint(database, userColumns, intentColumns, spaceColumns);
  assertColumns(database, "login_sessions", [
    "id", "secret_hash", "user_id", "created_at", "expires_at", "write_source",
    "issued_for_pat_id", "issued_for_grant_id",
  ], 18);
  assertColumns(database, "oauth_clients", ["client_id", "client_name", "redirect_uris", "created_at", "last_used_at"], 18);
  assertColumns(database, "oauth_grants", [
    "id", "user_id", "client_id", "scopes", "resource", "access_token_hash", "access_expires_at",
    "refresh_token_hash", "refresh_expires_at", "created_at",
    "last_used_at", "revoked_at",
  ], 18);
  assertColumns(database, "oauth_refresh_history", ["refresh_token_hash", "grant_id", "retired_at"], 18);
  assertColumns(database, "personal_access_tokens", [
    "id", "user_id", "name", "token_hash", "scopes", "created_at", "expires_at", "last_used_at", "revoked_at",
  ], 18);
  const sessions = objectSql(database, "table", "login_sessions");
  if (
    !sessions.includes("issued_for_pat_id TEXT REFERENCES personal_access_tokens(id) ON DELETE CASCADE") ||
    !sessions.includes("issued_for_grant_id TEXT REFERENCES oauth_grants(id) ON DELETE CASCADE") ||
    !sessions.includes("CHECK (issued_for_pat_id IS NULL OR issued_for_grant_id IS NULL)") ||
    !objectSql(database, "table", "oauth_grants").includes("access_token_hash TEXT NOT NULL UNIQUE") ||
    !objectSql(database, "table", "personal_access_tokens").includes("token_hash TEXT NOT NULL UNIQUE") ||
    !objectSql(database, "table", "oauth_refresh_history").includes("grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE") ||
    !["oauth_grants_user", "oauth_refresh_history_grant", "personal_access_tokens_user", "login_sessions_pat", "login_sessions_grant"]
      .every((name) => hasObject(database, "index", name))
  ) {
    throw new Error("Product database V18 fingerprint mismatch (MCP token tables or login_sessions token columns differ).");
  }
}

function assertColumns(
  database: DatabaseSync,
  table: string,
  expected: readonly string[],
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 23 | 35 | 36
): void {
  const actual = database.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{
    readonly name: string;
  }>;
  const names = actual.map((column) => column.name);
  if (JSON.stringify(names) !== JSON.stringify(expected)) {
    throw new Error(
      `Product database V${version} fingerprint mismatch (${table} columns: ${names.join(", ")}).`
    );
  }
}

function objectSql(
  database: DatabaseSync,
  type: "table" | "index" | "trigger",
  name: string
): string {
  const row = database.prepare(
    "SELECT sql FROM sqlite_master WHERE type = ? AND name = ?"
  ).get(type, name) as { readonly sql: string | null } | undefined;
  return row?.sql ?? "";
}

function pragmaNumber(database: DatabaseSync, name: string): number {
  const row = database.prepare(`PRAGMA ${name}`).get() as
    | Record<string, unknown>
    | undefined;
  const value = row?.[name];
  if (typeof value !== "number") {
    throw new Error(`PRAGMA ${name} did not return a number.`);
  }
  return value;
}

function hasTable(database: DatabaseSync, name: string): boolean {
  return hasObject(database, "table", name);
}

function hasColumn(
  database: DatabaseSync,
  table: string,
  column: string
): boolean {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{
    readonly name: string;
  }>;
  return columns.some((candidate) => candidate.name === column);
}

function hasObject(
  database: DatabaseSync,
  type: "table" | "index" | "trigger",
  name: string
): boolean {
  return Boolean(
    database
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?"
      )
      .get(type, name)
  );
}

const DRAFT_COLUMNS = ["id", "author_user_id", "idempotency_key", "kind", "space_id", "parent_node_id", "name", "target_resource_id", "base_etag", "object_key", "byte_size", "sha256", "media_type", "stored_etag", "state", "result_node_id", "result_resource_id", "result_etag", "decided_by", "decided_at", "expires_at", "created_at", "updated_at"] as const;

function assertV19Fingerprint(database: DatabaseSync, userColumns: readonly string[] = USER_COLUMNS, intentColumns: readonly string[] = INTENT_COLUMNS, draftColumns: readonly string[] = DRAFT_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV18Fingerprint(database, userColumns, intentColumns, spaceColumns);
  assertColumns(database, "html_view_drafts", draftColumns, 19);
  if (!hasObject(database, "index", "html_view_drafts_due") || !objectSql(database, "table", "html_view_drafts").includes("UNIQUE (author_user_id, idempotency_key)")) throw new Error("Product database V19 fingerprint mismatch (HTML View drafts).");
}

function assertV20Fingerprint(database: DatabaseSync, userColumns: readonly string[] = USER_COLUMNS, intentColumns: readonly string[] = INTENT_COLUMNS, draftColumns: readonly string[] = DRAFT_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV19Fingerprint(database, userColumns, intentColumns, draftColumns, spaceColumns);
  assertColumns(database, "skill_drafts", ["id", "author_user_id", "idempotency_key", "intent_sha256", "space_id", "name", "target_folder_node_id", "files", "base", "keep", "scan", "review", "source", "unverified_review_count", "state", "result_folder_node_id", "decided_by", "decided_at", "expires_at", "created_at", "updated_at"], 20);
  const sql = objectSql(database, "table", "skill_drafts");
  if (!hasObject(database, "index", "skill_drafts_due") || !sql.includes("UNIQUE (author_user_id, idempotency_key)") || !sql.includes("json_valid(files)") || !sql.includes("(state = 'published') = (result_folder_node_id IS NOT NULL)")) throw new Error("Product database V20 fingerprint mismatch (Skill drafts).");
}

export function assertV21Fingerprint(database: DatabaseSync, intentColumns: readonly string[] = INTENT_COLUMNS, draftColumns: readonly string[] = DRAFT_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV20Fingerprint(database, [...USER_COLUMNS, "kind"], intentColumns, draftColumns, spaceColumns);
  assertColumns(database, "agents", ["user_id", "owner_user_id", "claimed_at", "origin_label", "created_at", "last_active_at", "expires_at", "banned_at"], 21);
  assertColumns(database, "node_reports", ["id", "node_id", "reporter_user_id", "reason", "created_at"], 21);
  if (!objectSql(database, "table", "users").includes("kind TEXT NOT NULL DEFAULT 'human' CHECK (kind IN ('human', 'agent'))") || !objectSql(database, "table", "agents").includes("CHECK ((owner_user_id IS NULL) = (claimed_at IS NULL))")) throw new Error("Product database V21 fingerprint mismatch (User kind or Agents).");
}

export function assertV22Fingerprint(database: DatabaseSync, intentColumns: readonly string[] = INTENT_COLUMNS, draftColumns: readonly string[] = DRAFT_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV21Fingerprint(database, intentColumns, draftColumns, spaceColumns);
}

export function assertV23Fingerprint(database: DatabaseSync, intentColumns: readonly string[] = INTENT_COLUMNS, draftColumns: readonly string[] = DRAFT_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV22Fingerprint(database, intentColumns, draftColumns, spaceColumns);
  assertColumns(database, "executor_access", ["user_id", "granted_at"], 23);
  if (!objectSql(database, "table", "executor_access").includes("user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE")) throw new Error("Product database V23 fingerprint mismatch (executor access).");
}

export function assertV24Fingerprint(database: DatabaseSync, draftColumns: readonly string[] = DRAFT_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV23Fingerprint(database, [...INTENT_COLUMNS, "copied_from_node_id"], draftColumns, spaceColumns);
  if (
    !objectSql(database, "table", "nodes").includes("copied_from_node_id TEXT REFERENCES nodes(id) ON DELETE SET NULL") ||
    !hasObject(database, "index", "nodes_copied_from") ||
    !objectSql(database, "table", "node_link_sharing").includes("unverified_role TEXT NOT NULL DEFAULT 'viewer' CHECK (unverified_role IN ('editor', 'viewer'))") ||
    !hasColumn(database, "node_link_sharing", "making_of_note") ||
    !objectSql(database, "table", "operations").includes("'copy_node'")
  ) throw new Error("Product database V24 fingerprint mismatch (copy source, Link Sharing columns or the copy Operation kind differ).");
}

export function assertV25Fingerprint(database: DatabaseSync, draftColumns: readonly string[] = DRAFT_COLUMNS, spaceColumns?: readonly string[]): void {
  assertV24Fingerprint(database, draftColumns, spaceColumns);
}

export function assertV26Fingerprint(database: DatabaseSync, draftColumns: readonly string[] = [...DRAFT_COLUMNS, "source_worktree_id"], spaceColumns?: readonly string[]): void {
  assertV25Fingerprint(database, draftColumns, spaceColumns);
  if (!hasObject(database, "index", "html_view_drafts_source_worktree") ||
      !objectSql(database, "table", "html_view_drafts").includes("source_worktree_id TEXT"))
    throw new Error("Product database V26 fingerprint mismatch (HTML View draft source Worktree).");
}

export function assertV27Fingerprint(database: DatabaseSync, spaceColumns?: readonly string[]): void {
  assertV26Fingerprint(database, [...DRAFT_COLUMNS, "source_worktree_id", "superseded_by", "revises_draft_id"], spaceColumns);
  if (!objectSql(database, "table", "html_view_drafts").includes("'superseded'"))
    throw new Error("Product database V27 fingerprint mismatch (superseded HTML View drafts).");
}

export function assertV28Fingerprint(database: DatabaseSync, spaceColumns?: readonly string[]): void {
  assertV27Fingerprint(database, spaceColumns);
  if (!objectSql(database, "table", "forks").includes("UNIQUE (owner_user_id, name)") ||
      !objectSql(database, "table", "worktrees").includes("fork_id TEXT REFERENCES forks(id) ON DELETE SET NULL CHECK (fork_id IS NULL OR kind = 'team')") ||
      !hasObject(database, "index", "worktrees_open_fork"))
    throw new Error("Product database V28 fingerprint mismatch (forks).");
}

export function assertV29Fingerprint(database: DatabaseSync, spaceColumns: readonly string[] = [...SPACE_COLUMNS, "description", "slug", "proposals"]): void {
  assertV28Fingerprint(database, spaceColumns);
  if (!objectSql(database, "table", "spaces").includes("proposals TEXT NOT NULL DEFAULT 'members' CHECK (proposals IN ('members', 'accountable', 'anyone'))"))
    throw new Error("Product database V29 fingerprint mismatch (proposals setting).");
}

export function assertV30Fingerprint(database: DatabaseSync, spaceColumns?: readonly string[]): void {
  assertV29Fingerprint(database, spaceColumns);
  if (!objectSql(database, "table", "worktrees").includes("issue_id TEXT REFERENCES issues(id) ON DELETE SET NULL CHECK (issue_id IS NULL OR kind = 'team')") ||
      !hasObject(database, "index", "worktrees_issue"))
    throw new Error("Product database V30 fingerprint mismatch (pull request Issue link).");
}

export function assertV31Fingerprint(database: DatabaseSync, spaceColumns: readonly string[] = [...SPACE_COLUMNS, "description", "slug", "proposals", "accept_after_hours"]): void {
  assertV30Fingerprint(database, spaceColumns);
  if (!objectSql(database, "table", "spaces").includes("accept_after_hours INTEGER CHECK (accept_after_hours > 0)") ||
      !objectSql(database, "table", "issue_verdicts").includes("CHECK (operation_id IS NULL OR kind = 'reverted')") ||
      !hasObject(database, "index", "issue_verdicts_issue"))
    throw new Error("Product database V31 fingerprint mismatch (Issue verdicts).");
}

export function assertV32Fingerprint(database: DatabaseSync, spaceColumns?: readonly string[]): void {
  assertV31Fingerprint(database, spaceColumns);
  if (!objectSql(database, "table", "worktree_checks").includes("PRIMARY KEY (worktree_id, content_key, name, reporter_user_id)"))
    throw new Error("Product database V32 fingerprint mismatch (pull request check results).");
}

export function assertV33Fingerprint(database: DatabaseSync, spaceColumns: readonly string[] = [...SPACE_COLUMNS, "description", "slug", "proposals", "accept_after_hours", "landing"]): void {
  assertV32Fingerprint(database, spaceColumns);
  if (!objectSql(database, "table", "spaces").includes("landing TEXT NOT NULL DEFAULT 'review' CHECK (landing IN ('review', 'checks'))"))
    throw new Error("Product database V33 fingerprint mismatch (landing setting).");
}

export function assertV34Fingerprint(database: DatabaseSync, spaceColumns?: readonly string[]): void {
  assertV33Fingerprint(database, spaceColumns);
  if (!objectSql(database, "table", "operations").includes("'revert_worktrees'"))
    throw new Error("Product database V34 fingerprint mismatch (revert Operation kind).");
}

export function assertV35Fingerprint(database: DatabaseSync, spaceColumns?: readonly string[]): void {
  assertV34Fingerprint(database, spaceColumns);
  assertColumns(database, "source_rate_events", ["id", "action", "source", "created_at"], 35);
  if (!hasObject(database, "index", "source_rate_events_source") || !hasObject(database, "index", "source_rate_events_expiry"))
    throw new Error("Product database V35 fingerprint mismatch (source rate events).");
}

export function assertV36Fingerprint(database: DatabaseSync, spaceColumns?: readonly string[]): void {
  assertV35Fingerprint(database, spaceColumns);
  assertColumns(database, "sign_in_codes", ["kind", "code_hash", "user_code_hash", "subject_user_id", "payload_json", "state", "grant_id", "created_at", "expires_at"], 36);
  if (!hasObject(database, "index", "sign_in_codes_expiry") || !hasObject(database, "index", "sign_in_codes_subject"))
    throw new Error("Product database V36 fingerprint mismatch (sign-in codes).");
}

export function assertV37Fingerprint(database: DatabaseSync): void {
  assertV36Fingerprint(database, [...SPACE_COLUMNS, "description", "slug", "proposals", "accept_after_hours", "landing", "link_sharing"]);
  if (
    !objectSql(database, "table", "spaces").includes("link_sharing TEXT NOT NULL DEFAULT 'off' CHECK (link_sharing IN ('off', 'viewer', 'editor'))") ||
    hasObject(database, "trigger", "node_link_sharing_personal_only_insert")
  ) {
    throw new Error("Product database V37 fingerprint mismatch (Team Space Link Sharing).");
  }
}
