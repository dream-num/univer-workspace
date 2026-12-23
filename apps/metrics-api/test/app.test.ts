import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Express } from "express";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createMetricsApplication } from "../src/app.js";
import { openSqliteMetricsStore } from "../src/sqlite-store.js";

interface Fixture {
  readonly directory: string;
  readonly filename: string;
  readonly collaborationFilename: string;
  dispose(): void;
}

function createFixture(): Fixture {
  const directory = mkdtempSync(join(tmpdir(), "metrics-api-"));
  const filename = join(directory, "workspace.sqlite");
  const collaborationFilename = join(directory, "univer-collaboration.sqlite");
  const product = new DatabaseSync(filename);
  try {
    product.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE nodes (
        id TEXT PRIMARY KEY,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE resources (
        id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE worktree_node_intents (
        worktree_id TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE operations (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        state TEXT NOT NULL,
        actor_user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
    const insertUser = product.prepare("INSERT INTO users (id, kind, created_at) VALUES (?, ?, ?)");
    insertUser.run("human-1", "human", Date.parse("2026-01-01T10:00:00.000Z"));
    for (const id of ["human-2", "human-3", "human-4", "human-5", "human-6", "human-7"]) {
      insertUser.run(id, "human", Date.parse("2026-01-02T01:00:00.000Z"));
    }
    insertUser.run("agent-1", "agent", Date.parse("2026-01-01T11:00:00.000Z"));
    insertUser.run("human-before", "human", Date.parse("2025-12-31T23:59:59.999Z"));
    const insertNode = product.prepare(
      "INSERT INTO nodes (id, created_by, created_at) VALUES (?, ?, ?)",
    );
    insertNode.run("node-1", "human-1", Date.parse("2026-01-01T11:00:00.000Z"));
    insertNode.run("node-2", "human-2", Date.parse("2026-01-02T23:59:59.999Z"));
    insertNode.run("node-3", "human-1", Date.parse("2026-01-03T00:00:00.000Z"));
    const insertResource = product.prepare(
      "INSERT INTO resources (id, node_id, created_at) VALUES (?, ?, ?)",
    );
    insertResource.run("resource-1", "node-1", Date.parse("2026-01-01T11:00:00.000Z"));
    insertResource.run("resource-2", "node-2", Date.parse("2026-01-02T23:59:59.999Z"));
    insertResource.run("resource-3", "node-3", Date.parse("2026-01-03T00:00:00.000Z"));
    product
      .prepare(
        "INSERT INTO worktree_node_intents (worktree_id, unit_id, created_by, created_at) VALUES (?, ?, ?, ?)",
      )
      .run("worktree-7", "unit-7", "human-7", Date.parse("2026-01-02T12:00:00.000Z"));
    const insertOperation = product.prepare(
      "INSERT INTO operations (id, kind, state, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?)",
    );
    insertOperation.run(
      "operation-completed",
      "replace_blob_content",
      "completed",
      "human-6",
      Date.parse("2026-01-02T12:00:00.000Z"),
    );
    insertOperation.run(
      "operation-pending",
      "replace_blob_content",
      "pending",
      "human-3",
      Date.parse("2026-01-02T12:00:00.000Z"),
    );
  } finally {
    product.close();
  }
  const collaboration = new DatabaseSync(collaborationFilename);
  try {
    collaboration.exec(`
      CREATE TABLE collaboration_history_records (
        unit_id TEXT NOT NULL,
        start_revision INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        origin INTEGER NOT NULL,
        additional_fields TEXT,
        PRIMARY KEY (unit_id, start_revision)
      );
      CREATE TABLE collaboration_worktree_changesets (
        worktree_id TEXT NOT NULL,
        unit_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        base_revision INTEGER NOT NULL,
        sid TEXT NOT NULL,
        req_id INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        PRIMARY KEY (worktree_id, unit_id, revision)
      );
    `);
    collaboration
      .prepare(
        "INSERT INTO collaboration_history_records (unit_id, start_revision, user_id, created_at_ms, origin) VALUES (?, ?, ?, ?, ?)",
      )
      .run("unit-4", 2, "human-4", Date.parse("2026-01-02T12:00:00.000Z"), 1);
    collaboration
      .prepare(
        "INSERT INTO collaboration_worktree_changesets (worktree_id, unit_id, revision, base_revision, sid, req_id, created_at_ms, payload_json, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        "worktree-5",
        "unit-5",
        2,
        1,
        "sid-5",
        1,
        Date.parse("2026-01-02T12:00:00.000Z"),
        JSON.stringify({ userID: "human-5" }),
        "{}",
      );
  } finally {
    collaboration.close();
  }
  return {
    directory,
    filename,
    collaborationFilename,
    dispose: () => rmSync(directory, { recursive: true, force: true }),
  };
}

async function withApplication<T>(app: Express, run: (origin: string) => Promise<T>): Promise<T> {
  const server = createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Test server did not bind a TCP port");
  }
  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
}

describe("metrics API", () => {
  it("serves daily user registrations and new documents from the workspace database", async () => {
    const fixture = createFixture();
    const store = openSqliteMetricsStore(fixture.filename, fixture.collaborationFilename);
    try {
      const app = createMetricsApplication({
        store,
        logger: pino({ level: "silent" }),
      });
      await withApplication(app, async (origin) => {
        const usersResponse = await fetch(
          `${origin}/metrics-api/users/registrations?from=2026-01-01&to=2026-01-03`,
        );
        expect(usersResponse.status).toBe(200);
        expect(await usersResponse.json()).toEqual({
          metric: "users.registrations",
          from: "2026-01-01T00:00:00.000Z",
          to: "2026-01-04T00:00:00.000Z",
          timezone: "UTC",
          total: 7,
          buckets: [
            { date: "2026-01-01", count: 1 },
            { date: "2026-01-02", count: 6 },
            { date: "2026-01-03", count: 0 },
          ],
        });

        const documentsResponse = await fetch(
          `${origin}/metrics-api/documents/created?from=2026-01-01&to=2026-01-03`,
        );
        expect(documentsResponse.status).toBe(200);
        expect(await documentsResponse.json()).toEqual({
          metric: "documents.created",
          from: "2026-01-01T00:00:00.000Z",
          to: "2026-01-04T00:00:00.000Z",
          timezone: "UTC",
          total: 3,
          buckets: [
            { date: "2026-01-01", count: 1 },
            { date: "2026-01-02", count: 1 },
            { date: "2026-01-03", count: 1 },
          ],
        });
      });
    } finally {
      await store.close();
      fixture.dispose();
    }
  });

  it("serves new-user activation by registration day and activation source", async () => {
    const fixture = createFixture();
    const store = openSqliteMetricsStore(fixture.filename, fixture.collaborationFilename);
    try {
      const app = createMetricsApplication({
        store,
        logger: pino({ level: "silent" }),
      });
      await withApplication(app, async (origin) => {
        const response = await fetch(
          `${origin}/metrics-api/users/activation?from=2026-01-01&to=2026-01-03`,
        );
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
          metric: "users.activation",
          from: "2026-01-01T00:00:00.000Z",
          to: "2026-01-04T00:00:00.000Z",
          timezone: "UTC",
          windowDays: 1,
          summary: {
            newUsers: 7,
            activatedUsers: 6,
            activationRate: 6 / 7,
          },
          buckets: [
            {
              date: "2026-01-01",
              newUsers: 1,
              activatedUsers: 1,
              activationRate: 1,
            },
            {
              date: "2026-01-02",
              newUsers: 6,
              activatedUsers: 5,
              activationRate: 5 / 6,
            },
            {
              date: "2026-01-03",
              newUsers: 0,
              activatedUsers: 0,
              activationRate: null,
            },
          ],
        });
      });
    } finally {
      await store.close();
      fixture.dispose();
    }
  });

  it("lists endpoints, reports health, and rejects unknown routes and invalid ranges", async () => {
    const fixture = createFixture();
    const store = openSqliteMetricsStore(fixture.filename, fixture.collaborationFilename);
    try {
      const app = createMetricsApplication({
        store,
        logger: pino({ level: "silent" }),
      });
      await withApplication(app, async (origin) => {
        const listing = await fetch(`${origin}/metrics-api`);
        expect(listing.status).toBe(200);
        expect(await listing.json()).toEqual({
          metrics: [
            {
              metric: "users.registrations",
              path: "/metrics-api/users/registrations",
              description: "Daily count of human user registrations (users.kind = 'human').",
            },
            {
              metric: "documents.created",
              path: "/metrics-api/documents/created",
              description:
                "Daily count of new document resources. Every resources row is counted, including uploaded Blob files; pure folder Nodes have no Resource and are excluded.",
            },
            {
              metric: "users.activation",
              path: "/metrics-api/users/activation",
              description:
                "Daily share of new human user registrations that created or edited a file within the activation window.",
            },
          ],
        });

        const health = await fetch(`${origin}/metrics-api/health`);
        expect(health.status).toBe(200);
        expect(await health.json()).toEqual({ status: "ok" });

        const unknown = await fetch(`${origin}/metrics-api/unknown`);
        expect(unknown.status).toBe(404);

        const missingTo = await fetch(`${origin}/metrics-api/users/registrations?from=2026-01-01`);
        expect(missingTo.status).toBe(400);
        expect(await missingTo.json()).toMatchObject({
          error: { code: "INVALID_TIME_RANGE" },
        });

        const reversed = await fetch(
          `${origin}/metrics-api/users/registrations?from=2026-01-02&to=2026-01-01`,
        );
        expect(reversed.status).toBe(400);
        expect(await reversed.json()).toMatchObject({
          error: { code: "INVALID_TIME_RANGE" },
        });

        const invalidWindow = await fetch(
          `${origin}/metrics-api/users/activation?from=2026-01-01&to=2026-01-02&windowDays=0`,
        );
        expect(invalidWindow.status).toBe(400);
        expect(await invalidWindow.json()).toMatchObject({
          error: { code: "INVALID_ACTIVATION_WINDOW" },
        });
      });
    } finally {
      await store.close();
      fixture.dispose();
    }
  });

  it("requires the bearer token when METRICS_API_TOKEN is configured", async () => {
    const fixture = createFixture();
    const store = openSqliteMetricsStore(fixture.filename, fixture.collaborationFilename);
    const token = "metrics-api-test-token-0000000000000000";
    try {
      const app = createMetricsApplication({
        store,
        logger: pino({ level: "silent" }),
        token,
      });
      await withApplication(app, async (origin) => {
        const missing = await fetch(
          `${origin}/metrics-api/users/registrations?from=2026-01-01&to=2026-01-02`,
        );
        expect(missing.status).toBe(401);
        expect(missing.headers.get("www-authenticate")).toBe('Bearer realm="metrics-api"');

        const wrong = await fetch(
          `${origin}/metrics-api/users/registrations?from=2026-01-01&to=2026-01-02`,
          {
            headers: { authorization: "Bearer wrong" },
          },
        );
        expect(wrong.status).toBe(401);

        const authorized = await fetch(
          `${origin}/metrics-api/users/registrations?from=2026-01-01&to=2026-01-02`,
          {
            headers: { authorization: `Bearer ${token}` },
          },
        );
        expect(authorized.status).toBe(200);
      });
    } finally {
      await store.close();
      fixture.dispose();
    }
  });
});
