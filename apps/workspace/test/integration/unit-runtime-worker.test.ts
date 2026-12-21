import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { UniverType } from "@univerjs/protocol";
import { afterEach, expect, it } from "vitest";
import { createWorkspaceApplication, type WorkspaceApplication } from "../../server/src/app.js";
import { loadConfig } from "../../server/src/config.js";
import { openWorkspaceDatabase } from "../../server/src/db/sqlite/initialize.js";
import { createSqliteRepositories } from "../../server/src/db/sqlite/open.js";
import { createSqliteUnitCreationFactsReader } from "../../server/src/db/sqlite/unit-creation-facts.js";
import { openCollaborationDatabase } from "../../server/src/integrations/univer/collaboration-database/open-collaboration-database.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) {
    await close();
  }
});

// Integration fixtures default to `in-process` Unit runtime execution to avoid
// paying worker-pool SDK cold-boot latency in every test case. This test keeps
// the production default (`worker` mode) exercised across trunk, worktree, and
// snapshot materialization.
it(
  "executes trunk writes, worktree comparison/merge, and snapshot materialization in default worker mode",
  async () => {
    const config = {
      ...loadConfig({}),
      univerDerivativeLicense: null,
      host: "127.0.0.1",
      port: 0,
      database: {
        provider: "sqlite" as const,
        filename: ":memory:",
        collaborationFilename: ":memory:",
      },
      secureCookies: false,
      passwordAuthEnabled: true,
    };
    const database = openWorkspaceDatabase(config.database.filename);
    cleanups.push(async () => database.close());
    const repositories = createSqliteRepositories(database);
    const collaboration = await openCollaborationDatabase(
      config,
      createSqliteUnitCreationFactsReader(database.connection),
    );
    cleanups.push(() => collaboration.close());

    // No unitRuntimeExecutionMode override: exercises the production "worker" default.
    const application: WorkspaceApplication = createWorkspaceApplication(
      config,
      repositories,
      collaboration,
    );
    cleanups.push(() => application.close());
    await application.initialize();

    const server: Server = createServer(application.app);
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing TCP address");
    const origin = `http://127.0.0.1:${address.port}`;

    const registered = await fetch(`${origin}/api/auth/password/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: "worker-owner",
        displayName: "Worker Owner",
        password: "correct horse battery staple",
      }),
    });
    expect(registered.status).toBe(201);
    const cookie = registered.headers.get("set-cookie")!.split(";")[0]!;

    const spacesResponse = await fetch(`${origin}/api/spaces`, { headers: { cookie } });
    const { spaces } = (await spacesResponse.json()) as {
      spaces: Array<{ id: string; type: string }>;
    };
    const spaceId = spaces.find((space) => space.type === "personal")!.id;

    const createdResource = await fetch(`${origin}/api/resources`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        "idempotency-key": randomUUID(),
      },
      body: JSON.stringify({
        kind: "univer",
        spaceId,
        parentNodeId: null,
        name: "Worker Sheet",
        unitType: "sheet",
      }),
    });
    expect(createdResource.status).toBe(201);
    const { node } = (await createdResource.json()) as {
      node: { resource: { id: string; unitId: string } };
    };
    const resourceId = node.resource.id;
    const unitId = node.resource.unitId;

    // Create a worktree, attach the trunk Sheet, write a draft changeset, compare, and merge.
    const createdPull = await fetch(`${origin}/api/worktrees`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        "idempotency-key": randomUUID(),
      },
      body: JSON.stringify({ kind: "user", name: "Worker check", summary: null }),
    });
    expect(createdPull.status).toBe(201);
    const { id: worktreeId } = (await createdPull.json()) as { id: string };

    const addedUnit = await fetch(`${origin}/api/worktrees/${worktreeId}/units`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        "idempotency-key": randomUUID(),
      },
      body: JSON.stringify({ source: "trunk", resourceId }),
    });
    expect(addedUnit.status).toBe(201);

    const beforeComparison = await fetch(
      `${origin}/universer-api/worktrees/${worktreeId}/units/${unitId}/comparison`,
      { headers: { cookie } },
    );
    expect(beforeComparison.status).toBe(200);
    const before = (await beforeComparison.json()) as {
      right: {
        revision: number;
        unitData: { sheetOrder: string[] };
      };
    };
    const sheetId = before.right.unitData.sheetOrder[0]!;

    const appliedDraft = await fetch(
      `${origin}/api/worktrees/${worktreeId}/units/${unitId}/changesets`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie,
          "idempotency-key": randomUUID(),
        },
        body: JSON.stringify({
          changeset: {
            unitID: unitId,
            type: UniverType.UNIVER_SHEET,
            baseRev: before.right.revision,
            revision: before.right.revision + 1,
            sid: randomUUID(),
            reqId: 1,
            mutations: [
              {
                id: "sheet.mutation.set-range-values",
                data: JSON.stringify({
                  unitId,
                  subUnitId: sheetId,
                  cellValue: { 0: { 0: { v: "from-worker" } } },
                }),
              },
            ],
          },
        }),
      },
    );
    expect(appliedDraft.status).toBe(200);

    const ready = await fetch(`${origin}/api/worktrees/${worktreeId}/ready`, {
      method: "POST",
      headers: { cookie, "idempotency-key": randomUUID() },
    });
    expect(ready.status).toBe(200);

    const merged = await fetch(`${origin}/api/worktrees/${worktreeId}/merge`, {
      method: "POST",
      headers: { cookie, "idempotency-key": randomUUID() },
    });
    expect(merged.status).toBe(200);

    // Read the merged trunk content through a fresh comparison (exercises snapshot materialization).
    const verifyPull = await fetch(`${origin}/api/worktrees`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        "idempotency-key": randomUUID(),
      },
      body: JSON.stringify({ kind: "user", name: "Verify trunk", summary: null }),
    });
    const { id: verifyId } = (await verifyPull.json()) as { id: string };
    await fetch(`${origin}/api/worktrees/${verifyId}/units`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        "idempotency-key": randomUUID(),
      },
      body: JSON.stringify({ source: "trunk", resourceId }),
    });
    const afterComparison = await fetch(
      `${origin}/universer-api/worktrees/${verifyId}/units/${unitId}/comparison`,
      { headers: { cookie } },
    );
    expect(afterComparison.status).toBe(200);
    const after = (await afterComparison.json()) as {
      left: {
        unitData: {
          sheets: Record<string, { cellData?: Record<string, Record<string, { v?: unknown }>> }>;
        };
      };
    };
    expect(after.left.unitData.sheets[sheetId]?.cellData?.[0]?.[0]?.v).toBe("from-worker");
  },
  30_000,
);
