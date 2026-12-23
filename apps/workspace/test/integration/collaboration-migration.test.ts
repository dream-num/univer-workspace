import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openSqliteCollaborationDatabase } from "../../server/src/integrations/univer/collaboration-database/sqlite/open.js";
import { createSqliteUnitCreationFactsReader } from "../../server/src/db/sqlite/unit-creation-facts.js";
import { expect, it } from "vitest";
import { prepareCollaborationDatabase } from "../../server/src/integrations/univer/collaboration-database/sqlite/migrations/prepare-collaboration-database.js";
import { createCollaborationRuntime } from "../../server/src/integrations/univer/unit-store.js";
import { verifyCollaborationMigration } from "../support/collaboration-migration-checks.js";

// The fixture migrates a full database copy with an app startup inside one
// test; 5 s machine-speed variance already exceeded Vitest's default locally.
it("migrates RC collaboration data atomically and preserves history and pending work", { timeout: 30_000 }, async () => {
  await verifyCollaborationMigration(prepareCollaborationDatabase, createCollaborationRuntime, openSqliteCollaborationDatabase, createSqliteUnitCreationFactsReader);
});

it("ensures metric indexes when opening a file collaboration database", async () => {
  const directory = mkdtempSync(join(tmpdir(), "collaboration-metrics-"));
  try {
    const filename = join(directory, "collaboration.sqlite");
    const database = await openSqliteCollaborationDatabase(filename, {
      async read() {
        return { units: [], worktreeUnits: [] };
      },
    });
    await database.close();
    const reader = new DatabaseSync(filename, { readOnly: true });
    try {
      expect(
        reader.prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN (?, ?) ORDER BY name",
        ).all("collaboration_history_records_created_at", "collaboration_worktree_changesets_created_at"),
      ).toEqual([
        { name: "collaboration_history_records_created_at" },
        { name: "collaboration_worktree_changesets_created_at" },
      ]);
    } finally {
      reader.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
