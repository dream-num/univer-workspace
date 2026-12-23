import { it } from "vitest";
import { openWorkspaceDatabase } from "../../server/src/db/sqlite/initialize.js";
import { verifyV36Migration } from "../support/v36-migration-checks.js";

it("adds metric indexes without rewriting rows, rolls back failures and restarts without another backup", () => {
  verifyV36Migration(openWorkspaceDatabase);
});
