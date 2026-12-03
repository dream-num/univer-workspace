import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agentPrincipal, interactivePrincipal } from "../fixtures/principal.js";
import {
  createSqliteTestApplication,
  type SqliteTestApplication,
} from "../support/sqlite/test-application.js";

const applications: SqliteTestApplication[] = [];
const servers: Server[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
  await Promise.all(applications.splice(0).map((application) => application.close()));
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const SHA256_A = "a".repeat(64);
const SHA256_B = "b".repeat(64);
const SHA256_C = "c".repeat(64);

function createApp(
  overrides: {
    readonly deleteUnit?: (input: { readonly unitId: string; readonly userId: string }) => Promise<void>;
    readonly discardWorktree?: (worktreeId: string, actorUserId: string) => Promise<void>;
  } = {},
) {
  const root = mkdtempSync(join(tmpdir(), "workspace-space-delete-"));
  tempDirs.push(root);
  return createSqliteTestApplication(
    {
      host: "127.0.0.1",
      port: 0,
      database: {
        provider: "sqlite",
        filename: join(root, "product.sqlite"),
        collaborationFilename: ":memory:",
      },
      blobDirectory: join(root, "blobs"),
      secureCookies: false,
      sessionTtlMs: 60_000,
      passwordAuthEnabled: true,
      oauthClients: null,
    },
    {
      unitStore: {
        createUnit: async (input) => ({ unitId: input.unitId, headRevision: 1 }),
        ...(overrides.deleteUnit ? { deleteUnit: overrides.deleteUnit } : {}),
      },
      ...(overrides.discardWorktree
        ? {
            worktreeBackend: {
              createWorktree: async () => { throw new Error("unused"); },
              getWorktree: async () => { throw new Error("unused"); },
              addUnit: async () => { throw new Error("unused"); },
              createUnit: async () => { throw new Error("unused"); },
              markReady: async () => { throw new Error("unused"); },
              setUnitRemoved: async () => { throw new Error("unused"); },
              reopen: async () => { throw new Error("unused"); },
              merge: async () => { throw new Error("unused"); },
              discard: overrides.discardWorktree,
              submitChangeset: async () => { throw new Error("unused"); },
              trunkRevision: async () => { throw new Error("unused"); },
              trunkChangesets: async () => { throw new Error("unused"); },
              restoreTrunk: async () => { throw new Error("unused"); },
            },
          }
        : {}),
    },
  );
}

describe("Team Space hard deletion", () => {
  it("permanently deletes a Team Space, all associated records, and enqueues blob/unit/worktree cleanup", async () => {
    const deletedUnits: Array<{ readonly unitId: string; readonly userId: string }> = [];
    const discardedWorktrees: Array<{ readonly worktreeId: string; readonly actorUserId: string }> = [];
    const application = await createApp({
      deleteUnit: async (input) => {
        deletedUnits.push(input);
      },
      discardWorktree: async (worktreeId, actorUserId) => {
        discardedWorktrees.push({ worktreeId, actorUserId });
      },
    });
    applications.push(application);

    const owner = (
      await application.identity.registerWithPassword({
        username: "owner",
        displayName: "Owner",
        password: "correct horse battery staple",
      })
    ).view.user.id;
    const member = (
      await application.identity.registerWithPassword({
        username: "member",
        displayName: "Member",
        password: "correct horse battery staple",
      })
    ).view.user.id;

    const team = await application.spaces.createTeamSpace(interactivePrincipal(owner), {
      name: "Finance Team",
      slug: "finance",
      publicRead: true,
    });
    expect(team.capabilities.deleteSpace).toBe(true);

    await application.permissions.upsertTeamMember(interactivePrincipal(owner), team.id, member, {
      role: "admin",
    });
    await application.spaces.setStar(member, team.id, true);
    await application.spaces.setPins(member, [team.id]);

    // Multi-level tree: folder -> nested folder -> sheet + blob + trashed sheet
    const folder = await application.nodes.create(owner, {
      spaceId: team.id,
      parentNodeId: null,
      name: "Reports",
    });
    const subFolder = await application.nodes.create(owner, {
      spaceId: team.id,
      parentNodeId: folder.id,
      name: "2026",
    });
    const sheetResult = await application.resources.create(owner, "op-create-sheet-0001", {
      kind: "univer",
      spaceId: team.id,
      parentNodeId: subFolder.id,
      name: "Budget",
      unitType: "sheet",
    });
    if (sheetResult.status === 202) throw new Error("Expected synchronous sheet creation");
    const sheet = sheetResult.body;
    const trashedDocResult = await application.resources.create(owner, "op-create-doc-000001", {
      kind: "univer",
      spaceId: team.id,
      parentNodeId: folder.id,
      name: "Old Draft",
      unitType: "doc",
    });
    if (trashedDocResult.status === 202) throw new Error("Expected synchronous doc creation");
    const trashedDoc = trashedDocResult.body;
    await application.trash.trashNode(owner, trashedDoc.node.id);

    const db = application.database.connection;
    const sheetResourceId = sheet.node.resource!.id;
    const trashedResourceId = trashedDoc.node.resource!.id;
    const sheetUnitId = (
      db
        .prepare("SELECT unit_id FROM univer_resources WHERE resource_id = ?")
        .get(sheetResourceId) as { unit_id: string }
    ).unit_id;
    const trashedUnitId = (
      db
        .prepare("SELECT unit_id FROM univer_resources WHERE resource_id = ?")
        .get(trashedResourceId) as { unit_id: string }
    ).unit_id;

    // Seed blob resource, pending upload session, trunk & worktree assets/uploads,
    // issues, forks, team worktrees (active + merged), external personal worktree
    // referencing the space, html_view_drafts, and skill_drafts.
    db.exec(`
      INSERT INTO nodes (id, space_id, parent_id, name, created_by, trash_batch_id, created_at, updated_at)
        VALUES ('node-blob', '${team.id}', '${subFolder.id}', 'notes.txt', '${owner}', NULL, 100, 100);
      INSERT INTO resources (id, node_id, kind, created_at, updated_at)
        VALUES ('res-blob', 'node-blob', 'blob', 100, 100);
      INSERT INTO blob_resources (resource_id, object_key, original_filename, media_type, byte_size, sha256, etag, availability, created_at, updated_at)
        VALUES ('res-blob', 'blobs/space-blob.txt', 'notes.txt', 'text/plain', 5, '${SHA256_A}', 'etag-blob', 'ready', 100, 100);

      INSERT INTO operations (id, kind, actor_user_id, step, state, payload_json, next_attempt_at, created_at, updated_at)
        VALUES ('op-upload-1', 'create_blob_resource', '${owner}', 'waiting_for_upload', 'pending', '{}', 100, 100, 100);

      INSERT INTO blob_upload_sessions (
        id, operation_id, actor_user_id, target_space_id, target_parent_node_id,
        node_id, resource_id, object_key, node_name, original_filename,
        declared_media_type, detected_media_type, byte_size, received_size, sha256, etag,
        state, created_at, updated_at, expires_at
      ) VALUES (
        'upload-1', 'op-upload-1', '${owner}', '${team.id}', '${folder.id}',
        'node-upload-1', 'res-upload-1', 'blobs/pending-upload.bin', 'pending.bin', 'pending.bin',
        'application/octet-stream', NULL, 10, NULL, NULL, NULL,
        'waiting_for_upload', 100, 100, 999999999999
      );

      INSERT INTO univer_assets (
        id, unit_id, worktree_id, object_key, original_filename, media_type,
        byte_size, sha256, etag, created_by, created_at
      ) VALUES (
        'asset-trunk', '${sheetUnitId}', NULL, 'assets/trunk-img.png', 'img.png', 'image/png',
        12, '${SHA256_A}', 'etag-a1', '${owner}', 100
      );

      INSERT INTO univer_asset_uploads (
        id, asset_id, unit_id, worktree_id, object_key, actor_user_id, original_filename,
        declared_media_type, expected_size, received_size, sha256, etag, state,
        created_at, updated_at, expires_at
      ) VALUES (
        'au-trunk', 'asset-trunk-pending', '${sheetUnitId}', NULL, 'assets/trunk-upload.png', '${owner}', 'up.png',
        'image/png', 12, NULL, NULL, NULL, 'receiving',
        100, 100, 999999999999
      );

      INSERT INTO forks (id, owner_user_id, upstream_space_id, name, created_at)
        VALUES ('fork-1', '${member}', '${team.id}', 'finance-fork', 100);

      INSERT INTO issues (id, space_id, number, title, body, state, author_user_id, created_at, updated_at)
        VALUES ('issue-1', '${team.id}', 1, 'Check numbers', 'Please review', 'open', '${owner}', 100, 100);
      INSERT INTO issue_comments (id, issue_id, author_user_id, body, created_at, updated_at)
        VALUES ('comment-1', 'issue-1', '${member}', 'On it', 101, 101);

      INSERT INTO worktrees (id, name, summary, creator_user_id, kind, team_space_id, visibility, processed_at, created_at, updated_at, number, fork_id, issue_id) VALUES
        ('wt-team-active', 'Active PR', NULL, '${owner}', 'team', '${team.id}', 'space', NULL, 100, 100, 1, 'fork-1', 'issue-1'),
        ('wt-team-merged', 'Merged PR', NULL, '${owner}', 'team', '${team.id}', 'space', 150, 100, 150, 2, NULL, NULL),
        ('wt-user-ext', 'Personal WT', NULL, '${member}', 'user', NULL, 'private', NULL, 100, 100, NULL, NULL, NULL);

      INSERT INTO worktree_units (worktree_id, unit_id, resource_id, source, ordinal, added_at) VALUES
        ('wt-team-active', '${sheetUnitId}', '${sheetResourceId}', 'trunk', 0, 100),
        ('wt-user-ext', '${sheetUnitId}', '${sheetResourceId}', 'trunk', 0, 100),
        ('wt-user-ext', 'unit-intent-1', 'res-intent-1', 'worktree', 1, 100);

      INSERT INTO worktree_node_intents (
        worktree_id, unit_id, node_id, target_space_id, target_parent_node_id,
        name, unit_type, created_by, activated_at, discarded_at, created_at, updated_at
      ) VALUES (
        'wt-user-ext', 'unit-intent-1', 'node-intent-1', '${team.id}', '${folder.id}',
        'Proposed Sheet', 'sheet', '${member}', NULL, NULL, 100, 100
      );

      INSERT INTO univer_assets (
        id, unit_id, worktree_id, object_key, original_filename, media_type,
        byte_size, sha256, etag, created_by, created_at
      ) VALUES
        ('asset-wt-team', '${sheetUnitId}', 'wt-team-active', 'assets/wt-team-img.png', 'w1.png', 'image/png', 12, '${SHA256_B}', 'etag-w1', '${owner}', 100),
        ('asset-wt-ext', '${sheetUnitId}', 'wt-user-ext', 'assets/wt-ext-img.png', 'w2.png', 'image/png', 12, '${SHA256_C}', 'etag-w2', '${member}', 100);

      INSERT INTO univer_asset_uploads (
        id, asset_id, unit_id, worktree_id, object_key, actor_user_id, original_filename,
        declared_media_type, expected_size, received_size, sha256, etag, state,
        created_at, updated_at, expires_at
      ) VALUES (
        'au-wt-ext', 'asset-wt-ext-up', 'unit-intent-1', 'wt-user-ext', 'assets/wt-ext-upload.png', '${member}', 'w3.png',
        'image/png', 12, NULL, NULL, NULL, 'receiving',
        100, 100, 999999999999
      );

      INSERT INTO html_view_drafts (
        id, author_user_id, idempotency_key, kind, space_id, parent_node_id, name,
        object_key, byte_size, sha256, media_type, stored_etag, state, expires_at, created_at, updated_at
      ) VALUES (
        'hv-draft-1', '${owner}', 'hv-key-1', 'create', '${team.id}', '${folder.id}', 'Dashboard',
        'drafts/hv-pending.html', 20, '${SHA256_A}', 'text/html', 'etag-hv', 'pending', 999999999999, 100, 100
      );

      INSERT INTO skill_drafts (
        id, author_user_id, idempotency_key, intent_sha256, space_id, name,
        target_folder_node_id, files, base, keep, scan, review, source,
        unverified_review_count, state, expires_at, created_at, updated_at
      ) VALUES (
        'skill-draft-1', '${owner}', 'skill-key-1', '${SHA256_A}', '${team.id}', 'budget-skill',
        NULL, '[{"path":"SKILL.md","objectKey":"drafts/skill-pending.md"}]', NULL, '[]', '{}', '{}', NULL,
        0, 'pending', 999999999999, 100, 100
      );
    `);

    await application.spaces.deleteTeamSpace(interactivePrincipal(owner), team.id);

    // Space and all space-scoped tables are empty for this space.
    expect(await application.access.resolveSpace(owner, team.id)).toBeNull();
    await expect(application.spaces.get(owner, team.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
    const count = (sql: string, ...args: string[]) =>
      (db.prepare(sql).get(...args) as { total: number }).total;

    expect(count("SELECT COUNT(*) AS total FROM spaces WHERE id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM space_members WHERE space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM space_stars WHERE space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM space_pins WHERE space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM nodes WHERE space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM trash_batches WHERE space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM issues WHERE space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM issue_comments WHERE issue_id = 'issue-1'")).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM forks WHERE upstream_space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM worktrees WHERE team_space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM worktree_node_intents WHERE target_space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM blob_upload_sessions WHERE target_space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM html_view_drafts WHERE space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM skill_drafts WHERE space_id = ?", team.id)).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM univer_assets")).toBe(0);
    expect(count("SELECT COUNT(*) AS total FROM univer_asset_uploads")).toBe(0);

    // External personal worktree row survives, while its references to the deleted space are cleaned up.
    expect(count("SELECT COUNT(*) AS total FROM worktrees WHERE id = 'wt-user-ext'")).toBe(1);
    expect(count("SELECT COUNT(*) AS total FROM worktree_units WHERE worktree_id = 'wt-user-ext'")).toBe(0);

    // Every BlobStore object key from resources, uploads, assets, and pending drafts was queued.
    const queuedKeys = (
      db.prepare("SELECT object_key, reason FROM object_deletion_jobs").all() as Array<{
        object_key: string;
        reason: string;
      }>
    ).map((row) => [row.object_key, row.reason]);
    expect(queuedKeys).toEqual(
      expect.arrayContaining([
        ["blobs/space-blob.txt", "blob_resource_deleted"],
        ["blobs/pending-upload.bin", "blob_upload_abandoned"],
        ["drafts/hv-pending.html", "blob_upload_abandoned"],
        ["drafts/skill-pending.md", "blob_upload_abandoned"],
        ["assets/trunk-img.png", "univer_unit_deleted"],
        ["assets/wt-team-img.png", "worktree_asset_expired"],
        ["assets/wt-ext-img.png", "worktree_asset_expired"],
        ["assets/trunk-upload.png", "univer_asset_upload_abandoned"],
        ["assets/wt-ext-upload.png", "univer_asset_upload_abandoned"],
      ]),
    );

    // Unit cleanup invoked for every Univer unit in the space (including trashed ones).
    expect(deletedUnits.map((item) => item.unitId).sort()).toEqual([sheetUnitId, trashedUnitId].sort());
    expect(deletedUnits.every((item) => item.userId === owner)).toBe(true);

    // Active team worktree discarded in collaboration backend; already-merged one skipped.
    expect(discardedWorktrees).toEqual([{ worktreeId: "wt-team-active", actorUserId: owner }]);

    // The deleted space's slug is immediately reusable.
    const recreated = await application.spaces.createTeamSpace(interactivePrincipal(owner), {
      name: "Finance Team v2",
      slug: "finance",
      publicRead: false,
    });
    expect(recreated.slug).toBe("finance");
  });

  it("enforces owner-only, team-only, and interactive-session rules on service and HTTP layers", async () => {
    const application = await createApp();
    applications.push(application);

    const owner = await application.identity.registerWithPassword({
      username: "owner",
      displayName: "Owner",
      password: "correct horse battery staple",
    });
    const admin = await application.identity.registerWithPassword({
      username: "admin",
      displayName: "Admin",
      password: "correct horse battery staple",
    });
    const outsider = await application.identity.registerWithPassword({
      username: "outsider",
      displayName: "Outsider",
      password: "correct horse battery staple",
    });

    const ownerPersonal = (await application.spaces.list(owner.view.user.id)).spaces[0]!;
    expect(ownerPersonal.type).toBe("personal");
    expect(ownerPersonal.capabilities.deleteSpace).toBe(false);

    const team = await application.spaces.createTeamSpace(interactivePrincipal(owner.view.user.id), {
      name: "Core",
    });
    await application.permissions.upsertTeamMember(
      interactivePrincipal(owner.view.user.id),
      team.id,
      admin.view.user.id,
      { role: "admin" },
    );
    expect((await application.spaces.get(admin.view.user.id, team.id))?.capabilities.deleteSpace).toBe(false);

    // Service-level guards
    await expect(
      application.spaces.deleteTeamSpace(
        { ...interactivePrincipal(owner.view.user.id), writeSource: "agent" },
        team.id,
      ),
    ).rejects.toMatchObject({ code: "INTERACTIVE_SESSION_REQUIRED", status: 403 });
    await expect(
      application.spaces.deleteTeamSpace(
        { ...interactivePrincipal(owner.view.user.id), tokenIssued: true },
        team.id,
      ),
    ).rejects.toMatchObject({ code: "INTERACTIVE_SESSION_REQUIRED", status: 403 });
    await expect(
      application.spaces.deleteTeamSpace(agentPrincipal(owner.view.user.id, true), team.id),
    ).rejects.toMatchObject({ code: "INTERACTIVE_SESSION_REQUIRED", status: 403 });
    await expect(
      application.spaces.deleteTeamSpace(interactivePrincipal(owner.view.user.id), ownerPersonal.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await expect(
      application.spaces.deleteTeamSpace(interactivePrincipal(admin.view.user.id), team.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await expect(
      application.spaces.deleteTeamSpace(interactivePrincipal(outsider.view.user.id), team.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });

    // HTTP-level guards via DELETE /api/spaces/:spaceId
    const server = createServer(application.app);
    servers.push(server);
    const origin = await new Promise<string>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") {
          reject(new Error("Missing server address"));
          return;
        }
        resolve(`http://127.0.0.1:${address.port}`);
      });
    });

    const callDelete = (spaceId: string, headers: Record<string, string> = {}) =>
      fetch(`${origin}/api/spaces/${spaceId}`, { method: "DELETE", headers });

    const unauth = await callDelete(team.id);
    expect(unauth.status).toBe(401);

    // Owner's own CLI-authorized session (writeSource: "agent") is rejected as non-interactive.
    const cliStart = await application.identity.startCliAuthorization("http://127.0.0.1");
    await application.identity.approveCliAuthorization(
      `${application.identity.cookieName}=${owner.cookieValue}`,
      cliStart.userCode,
    );
    const cliExchanged = await application.identity.exchangeCliAuthorization(cliStart.deviceCode);
    if (cliExchanged.status !== "authorized") throw new Error("Expected CLI session to be authorized");
    const viaCli = await callDelete(team.id, {
      cookie: `${application.identity.cookieName}=${cliExchanged.issuedSession.cookieValue}`,
    });
    expect(viaCli.status).toBe(403);
    expect(await viaCli.json()).toMatchObject({ error: { code: "INTERACTIVE_SESSION_REQUIRED" } });

    const byAdmin = await callDelete(team.id, {
      cookie: `${application.identity.cookieName}=${admin.cookieValue}`,
    });
    expect(byAdmin.status).toBe(403);

    const personalAttempt = await callDelete(ownerPersonal.id, {
      cookie: `${application.identity.cookieName}=${owner.cookieValue}`,
    });
    expect(personalAttempt.status).toBe(403);

    const byOwner = await callDelete(team.id, {
      cookie: `${application.identity.cookieName}=${owner.cookieValue}`,
    });
    expect(byOwner.status).toBe(204);
    await expect(application.spaces.get(owner.view.user.id, team.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    });
  });
});
