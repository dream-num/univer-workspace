import { it } from "vitest";
import { openWorkspaceDatabase } from "../../server/src/db/sqlite/initialize.js";
import { verifyV36Migration } from "../support/v36-migration-checks.js";

it("adds Team Space Link Sharing to V36 with backups, rollback and idempotent restart", () => {
  verifyV36Migration(openWorkspaceDatabase);
});
