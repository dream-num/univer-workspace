import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { createContentPermissions } from "../../server/src/integrations/univer/content-permissions.js";
import { createSpacesModule } from "../../server/src/modules/spaces/index.js";
import { createNodesModule } from "../../server/src/modules/nodes/index.js";
import { createAccessResolver } from "../../server/src/modules/access/index.js";
import { ANONYMOUS_USER_ID } from "../../server/src/modules/identity/anonymous-user.js";
import type { Principal } from "../../server/src/modules/identity/index.js";
import { agentPrincipal, interactivePrincipal } from "../fixtures/principal.js";
import { createSqliteTestApplication, type SqliteTestApplication } from "../support/sqlite/test-application.js";

const applications: SqliteTestApplication[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(applications.splice(0).map((application) => application.close()));
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

async function createApp(): Promise<SqliteTestApplication> {
  const blobDirectory = mkdtempSync(join(tmpdir(), "workspace-team-link-sharing-"));
  directories.push(blobDirectory);
  const worktrees = new Map<
    string,
    {
      id: string;
      status: "draft" | "ready" | "merged" | "discarded";
      units: Array<{
        unitId: string;
        unitType: string;
        name: string;
        source: "trunk" | "worktree";
        change: "added" | "modified" | "deleted" | "unchanged";
        removed?: boolean;
        baseRevision: number;
        draftHeadRevision: number;
        trunkHeadRevision: number;
      }>;
      createdAt: number;
      updatedAt: number;
    }
  >();
  const getWt = (worktreeId: string) => {
    const existing = worktrees.get(worktreeId);
    if (existing) return existing;
    const now = Date.now();
    const created = { id: worktreeId, status: "draft" as const, units: [], createdAt: now, updatedAt: now };
    worktrees.set(worktreeId, created);
    return created;
  };
  const application = await createSqliteTestApplication(
    {
      host: "127.0.0.1",
      port: 0,
      database: { provider: "sqlite", filename: ":memory:", collaborationFilename: ":memory:" },
      blobDirectory,
      secureCookies: false,
      sessionTtlMs: 60_000,
      passwordAuthEnabled: true,
    },
    {
      unitStore: {
        createUnit: async (input) => ({ unitId: input.unitId, headRevision: 1 }),
      },
      worktreeBackend: {
        createWorktree: async (worktreeId) => getWt(worktreeId),
        getWorktree: async (worktreeId) => getWt(worktreeId),
        addUnit: async (worktreeId, unitId) => {
          const wt = getWt(worktreeId);
          const unit = {
            unitId,
            unitType: "sheet",
            name: "Sheet",
            source: "trunk" as const,
            change: "unchanged" as const,
            baseRevision: 1,
            draftHeadRevision: 1,
            trunkHeadRevision: 1,
          };
          wt.units.push(unit);
          return unit;
        },
        createUnit: async () => {
          throw new Error("unexpected createUnit");
        },
        markReady: async (worktreeId) => {
          const wt = getWt(worktreeId);
          wt.status = "ready";
          wt.updatedAt = Date.now();
          return wt;
        },
        setUnitRemoved: async (worktreeId, unitId, removed) => {
          const wt = getWt(worktreeId);
          const unit = wt.units.find((entry) => entry.unitId === unitId);
          if (!unit) throw new Error(`Missing unit ${unitId}`);
          unit.change = removed ? "deleted" : "unchanged";
          unit.removed = removed;
          wt.updatedAt = Date.now();
          return wt;
        },
        reopen: async () => {
          throw new Error("unexpected reopen");
        },
        merge: async () => {
          throw new Error("merge should have been blocked by checks gate");
        },
        discard: async () => {
          throw new Error("unexpected discard");
        },
        submitChangeset: async () => {
          throw new Error("unexpected submitChangeset");
        },
        trunkRevision: async () => 1,
        trunkChangesets: async () => [],
        restoreTrunk: async () => {
          throw new Error("unexpected restoreTrunk");
        },
      },
    },
  );
  applications.push(application);
  return application;
}

async function registerHuman(application: SqliteTestApplication, username: string) {
  const registered = await application.identity.registerWithPassword({
    username,
    displayName: username,
    password: "correct horse battery staple",
  });
  return {
    id: registered.view.user.id,
    cookie: `${application.identity.cookieName}=${registered.cookieValue}`,
    browser: interactivePrincipal(registered.view.user.id),
    cli: {
      user: { ...registered.view.user, kind: "human" as const },
      writeSource: "agent" as const,
      tokenIssued: false,
    } satisfies Principal,
  };
}

async function createClaimedAgent(application: SqliteTestApplication, ownerUserId: string) {
  const created = await application.identity.createAgent({});
  application.database.connection
    .prepare("UPDATE agents SET owner_user_id = ?, claimed_at = 1 WHERE user_id = ?")
    .run(ownerUserId, created.user.id);
  return {
    id: created.user.id,
    principal: agentPrincipal(created.user.id, true),
  };
}

async function invokeCollaborators(
  application: SqliteTestApplication,
  cookie: string | null,
  unitId: string,
): Promise<Array<{ subject?: { userID?: string } }>> {
  const permissions = createContentPermissions({
    repository: application.repositories.contentPermissions,
    access: application.access,
    identity: application.identity,
    worktrees: application.worktrees,
  });
  return await new Promise((resolve, reject) => {
    const req = {
      method: "GET",
      url: `/collaborator?unitID=${encodeURIComponent(unitId)}&objectID=${encodeURIComponent(unitId)}`,
      path: "/collaborator",
      query: { unitID: unitId, objectID: unitId },
      headers: cookie ? { cookie } : {},
      body: undefined,
    } as never;
    const res = {
      statusCode: 200,
      locals: {},
      setHeader() {
        return this;
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: { collaborators?: Array<{ subject?: { userID?: string } }> }) {
        if (this.statusCode >= 400) {
          reject(new Error(`Unexpected status ${this.statusCode} (cookie=${Boolean(cookie)}, locals=${JSON.stringify(this.locals)}, unitId=${unitId}): ${JSON.stringify(payload)}`));
          return this;
        }
        resolve(payload.collaborators ?? []);
        return this;
      },
    } as never;
    permissions.router(req, res, (error: unknown) => {
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

describe("Team Space Link Sharing (L2)", () => {
  it("defaults Team Spaces to linkSharing='off', projects Personal Space as 'editor', and rejects PATCH on Personal Space", async () => {
    const app = await createApp();
    const owner = await registerHuman(app, "owner-defaults");
    const personal = (await app.spaces.list(owner.id)).spaces[0]!;
    expect(personal.type).toBe("personal");
    expect(personal.linkSharing).toBe("editor");

    await expect(
      app.spaces.update(owner.browser, personal.id, { linkSharing: "off" }),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_INPUT" });

    const team = await app.spaces.createTeamSpace(owner.browser, { name: "Default Team" });
    expect(team.linkSharing).toBe("off");
    expect((await app.spaces.get(owner.id, team.id)).linkSharing).toBe("off");
  });

  it("enforces Team role matrix (owner/admin vs editor/viewer) and keeps node_grants personal-only", async () => {
    const app = await createApp();
    const owner = await registerHuman(app, "ts-owner");
    const admin = await registerHuman(app, "ts-admin");
    const editor = await registerHuman(app, "ts-editor");
    const viewer = await registerHuman(app, "ts-viewer");

    const team = await app.spaces.createTeamSpace(owner.browser, { name: "Role Team" });
    await app.permissions.upsertTeamMember(owner.browser, team.id, admin.id, { role: "admin" });
    await app.permissions.upsertTeamMember(owner.browser, team.id, editor.id, { role: "editor" });
    await app.permissions.upsertTeamMember(owner.browser, team.id, viewer.id, { role: "viewer" });

    const doc = await app.nodes.create(owner.id, { spaceId: team.id, parentNodeId: null, name: "Handbook" });

    expect((await app.access.resolveNode(owner.id, doc.id))?.capabilities.share).toBe(true);
    expect((await app.access.resolveNode(admin.id, doc.id))?.capabilities.share).toBe(true);
    expect((await app.access.resolveNode(editor.id, doc.id))?.capabilities.share).toBe(false);
    expect((await app.access.resolveNode(viewer.id, doc.id))?.capabilities.share).toBe(false);

    // Editor and viewer cannot change space linkSharing or node link-sharing
    for (const actor of [editor, viewer]) {
      await expect(
        app.spaces.update(actor.browser, team.id, { linkSharing: "viewer" }),
      ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
      await expect(app.permissions.getNodeLinkSharing(actor.id, doc.id)).rejects.toMatchObject({
        status: 403,
        code: "FORBIDDEN",
      });
      await expect(
        app.permissions.updateNodeLinkSharing(actor.browser, doc.id, { enabled: true, role: "viewer" }),
      ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    }

    // Admin can raise Space ceiling and manage node link-sharing
    const updatedSpace = await app.spaces.update(admin.browser, team.id, { linkSharing: "editor" });
    expect(updatedSpace.linkSharing).toBe("editor");

    const shared = await app.permissions.updateNodeLinkSharing(admin.browser, doc.id, {
      enabled: true,
      role: "viewer",
    });
    expect(shared).toMatchObject({
      enabled: true,
      role: "viewer",
      spacePolicy: "editor",
      effectiveLinkRole: "viewer",
    });

    // node_grants remains strictly personal-space only
    await expect(app.permissions.listNodeGrants(owner.id, doc.id)).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    });
    await expect(
      app.permissions.upsertNodeGrant(owner.browser, doc.id, viewer.id, { role: "editor" }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  });

  it("clips access by Team Space ceiling, preserves stored node_link_sharing rows, enforces LINK_SHARING_POLICY_EXCEEDED, and reports inherited effectiveLinkRole", async () => {
    const app = await createApp();
    const owner = await registerHuman(app, "ceil-owner");
    const visitor = await registerHuman(app, "ceil-visitor");

    const team = await app.spaces.createTeamSpace(owner.browser, { name: "Ceiling Team" });
    const folder = await app.nodes.create(owner.id, { spaceId: team.id, parentNodeId: null, name: "Public Docs" });
    const created = await app.resources.create(owner.id, "create-spec-key-0001", {
      kind: "univer",
      spaceId: team.id,
      parentNodeId: folder.id,
      name: "Spec",
      unitType: "sheet",
    });
    if (created.status === 202) throw new Error("Unexpected pending creation");
    const docNodeId = created.body.node.id;
    const resourceId = created.body.node.resource!.id;

    // While Space ceiling is off, enabling link sharing fails with 403 LINK_SHARING_POLICY_EXCEEDED
    await expect(
      app.permissions.updateNodeLinkSharing(owner.browser, folder.id, { enabled: true, role: "viewer" }),
    ).rejects.toMatchObject({ status: 403, code: "LINK_SHARING_POLICY_EXCEEDED" });
    // Turning off always succeeds even when ceiling is off
    expect(
      await app.permissions.updateNodeLinkSharing(owner.browser, folder.id, { enabled: false, role: "viewer" }),
    ).toMatchObject({ enabled: false, spacePolicy: "off", effectiveLinkRole: null });

    // Raise ceiling to viewer: viewer succeeds, editor fails
    await app.spaces.update(owner.browser, team.id, { linkSharing: "viewer" });
    await expect(
      app.permissions.updateNodeLinkSharing(owner.browser, folder.id, { enabled: true, role: "editor" }),
    ).rejects.toMatchObject({ status: 403, code: "LINK_SHARING_POLICY_EXCEEDED" });

    // Raise ceiling to editor and enable editor on folder
    await app.spaces.update(owner.browser, team.id, { linkSharing: "editor" });
    await app.permissions.updateNodeLinkSharing(owner.browser, folder.id, { enabled: true, role: "editor" });

    // Child has own enabled=false, but inherits effectiveLinkRole='editor'
    expect(await app.permissions.getNodeLinkSharing(owner.id, docNodeId)).toMatchObject({
      enabled: false,
      role: "viewer",
      spacePolicy: "editor",
      effectiveLinkRole: "editor",
    });
    expect(await app.resources.open(visitor.id, resourceId)).toMatchObject({
      resource: { accessRole: "editor", editorMode: "edit" },
    });
    expect(await app.resources.open(ANONYMOUS_USER_ID, resourceId)).toMatchObject({
      resource: { accessRole: "viewer", editorMode: "readOnly" },
    });

    // Lower ceiling to viewer: clips visitor to viewer while preserving folder's stored enabled=true, role=editor
    await app.spaces.update(owner.browser, team.id, { linkSharing: "viewer" });
    expect(await app.permissions.getNodeLinkSharing(owner.id, folder.id)).toMatchObject({
      enabled: true,
      role: "editor",
      spacePolicy: "viewer",
      effectiveLinkRole: "viewer",
    });
    expect(await app.permissions.getNodeLinkSharing(owner.id, docNodeId)).toMatchObject({
      enabled: false,
      spacePolicy: "viewer",
      effectiveLinkRole: "viewer",
    });
    expect(await app.resources.open(visitor.id, resourceId)).toMatchObject({
      resource: { accessRole: "viewer", editorMode: "readOnly" },
    });

    // Lower ceiling to off: revokes visitor access while preserving stored row
    await app.spaces.update(owner.browser, team.id, { linkSharing: "off" });
    expect(await app.permissions.getNodeLinkSharing(owner.id, folder.id)).toMatchObject({
      enabled: true,
      role: "editor",
      spacePolicy: "off",
      effectiveLinkRole: null,
    });
    expect(await app.access.resolveNode(visitor.id, folder.id)).toBeNull();
    expect(await app.access.resolveNode(visitor.id, docNodeId)).toBeNull();
    expect(await app.access.resolveResource(ANONYMOUS_USER_ID, resourceId)).toBeNull();

    // Raise ceiling back to editor: stored row automatically takes effect again
    await app.spaces.update(owner.browser, team.id, { linkSharing: "editor" });
    expect(await app.resources.open(visitor.id, resourceId)).toMatchObject({
      resource: { accessRole: "editor", editorMode: "edit" },
    });
  });

  it("enforces exposure guard on spaces.linkSharing widening, allows narrowing, and rolls back mixed patches atomically", async () => {
    const app = await createApp();
    const owner = await registerHuman(app, "exp-owner");
    const team = await app.spaces.createTeamSpace(owner.browser, { name: "Exposure Team", publicRead: true });

    // Non-browser session cannot widen off -> viewer or off -> editor
    await expect(
      app.spaces.update(owner.cli, team.id, { linkSharing: "viewer" }),
    ).rejects.toMatchObject({
      status: 403,
      code: "INTERACTIVE_SESSION_REQUIRED",
      url: `/confirm/space-link-sharing?space=${team.id}&role=viewer`,
    });
    await expect(
      app.spaces.update(owner.cli, team.id, { linkSharing: "editor" }),
    ).rejects.toMatchObject({
      status: 403,
      code: "INTERACTIVE_SESSION_REQUIRED",
      url: `/confirm/space-link-sharing?space=${team.id}&role=editor`,
    });

    // Atomic rollback: publicRead: false + linkSharing: editor must NOT apply publicRead: false when linkSharing fails
    await expect(
      app.spaces.update(owner.cli, team.id, { publicRead: false, linkSharing: "editor" }),
    ).rejects.toMatchObject({ status: 403, code: "INTERACTIVE_SESSION_REQUIRED" });
    expect(await app.spaces.get(owner.id, team.id)).toMatchObject({
      publicRead: true,
      linkSharing: "off",
    });

    // Browser raises to viewer; CLI still cannot widen viewer -> editor
    await app.spaces.update(owner.browser, team.id, { linkSharing: "viewer" });
    await expect(
      app.spaces.update(owner.cli, team.id, { linkSharing: "editor" }),
    ).rejects.toMatchObject({
      status: 403,
      code: "INTERACTIVE_SESSION_REQUIRED",
      url: `/confirm/space-link-sharing?space=${team.id}&role=editor`,
    });

    // Browser raises to editor; CLI CAN repeat editor and narrow editor -> viewer -> off
    await app.spaces.update(owner.browser, team.id, { linkSharing: "editor" });
    expect((await app.spaces.update(owner.cli, team.id, { linkSharing: "editor" })).linkSharing).toBe("editor");
    expect((await app.spaces.update(owner.cli, team.id, { linkSharing: "viewer" })).linkSharing).toBe("viewer");
    expect((await app.spaces.update(owner.cli, team.id, { linkSharing: "off" })).linkSharing).toBe("off");

    // Unclaimed agent owning a Team Space gets AGENT_NOT_ALLOWED (no confirm URL) on widening
    const unclaimed = await app.identity.createAgent({});
    const unclaimedPrincipal = agentPrincipal(unclaimed.user.id, false);
    const agentTeam = await app.spaces.createTeamSpace(unclaimedPrincipal, { name: "Agent Team" });
    await expect(
      app.spaces.update(unclaimedPrincipal, agentTeam.id, { linkSharing: "viewer" }),
    ).rejects.toMatchObject({ status: 403, code: "AGENT_NOT_ALLOWED" });
  });

  it("isolates navigation root, space metadata, and collaborator roster for private Team Space non-member link visitors", async () => {
    const app = await createApp();
    const owner = await registerHuman(app, "iso-owner");
    const member = await registerHuman(app, "iso-member");
    const visitor = await registerHuman(app, "iso-visitor");

    const team = await app.spaces.createTeamSpace(owner.browser, { name: "Private Team" });
    await app.permissions.upsertTeamMember(owner.browser, team.id, member.id, { role: "editor" });
    await app.spaces.update(owner.browser, team.id, { linkSharing: "viewer" });

    const privateParent = await app.nodes.create(owner.id, { spaceId: team.id, parentNodeId: null, name: "Secret Folder" });
    const sharedFolder = await app.nodes.create(owner.id, { spaceId: team.id, parentNodeId: privateParent.id, name: "Shared Subtree" });
    const created = await app.resources.create(owner.id, "create-shared-sheet-0001", {
      kind: "univer",
      spaceId: team.id,
      parentNodeId: sharedFolder.id,
      name: "Shared Sheet",
      unitType: "sheet",
    });
    if (created.status === 202) throw new Error("Unexpected pending creation");
    const childNode = created.body.node;
    const unitId = childNode.resource!.kind === "univer" ? childNode.resource!.unitId : "";

    await app.permissions.updateNodeLinkSharing(owner.browser, sharedFolder.id, { enabled: true, role: "viewer" });

    // Non-member link visitor (both signed-in and anonymous) has hasSpaceAccess = false and truncated navigation root
    for (const readerId of [visitor.id, ANONYMOUS_USER_ID]) {
      const folderAccess = await app.access.resolveNode(readerId, sharedFolder.id);
      expect(folderAccess).toMatchObject({
        hasSpaceAccess: false,
        navigationRootNodeId: sharedFolder.id,
      });
      const childAccess = await app.access.resolveNode(readerId, childNode.id);
      expect(childAccess).toMatchObject({
        hasSpaceAccess: false,
        navigationRootNodeId: sharedFolder.id,
      });
      const folderDetail = await app.nodes.get(readerId, sharedFolder.id);
      expect(folderDetail.node.parentNodeId).toBeNull();
      expect(folderDetail.breadcrumbs.map((b) => b.id)).toEqual([sharedFolder.id]);

      const childDetail = await app.nodes.get(readerId, childNode.id);
      expect(childDetail.breadcrumbs.map((b) => b.id)).toEqual([sharedFolder.id, childNode.id]);

      // Cannot read parent folder or Team Space metadata
      expect(await app.access.resolveNode(readerId, privateParent.id)).toBeNull();
      await expect(app.spaces.get(readerId, team.id)).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    }

    // Collaborator roster must NOT leak Team Space owner/member IDs to non-member link visitors
    const anonAccess = await app.access.resolveUnitContent(ANONYMOUS_USER_ID, unitId);
    expect(anonAccess?.capabilities.openContent).toBe(true);
    await expect(invokeCollaborators(app, null, unitId)).rejects.toThrow(/Unexpected status 403/);

    const visitorCollaborators = await invokeCollaborators(app, visitor.cookie, unitId);
    expect(visitorCollaborators.map((c) => c.subject?.userID)).toEqual([visitor.id]);
    expect(visitorCollaborators.map((c) => c.subject?.userID)).not.toContain(owner.id);
    expect(visitorCollaborators.map((c) => c.subject?.userID)).not.toContain(member.id);

    // Team Space members DO still see the Team Space owner and member roster
    const memberCollaborators = await invokeCollaborators(app, member.cookie, unitId);
    expect(memberCollaborators.map((c) => c.subject?.userID)).toEqual(
      expect.arrayContaining([owner.id, member.id]),
    );
  });

  it("blocks claimed non-member agents from trunk edits, Blob replacement, and User Worktree writes when Team Space landing='checks'", async () => {
    const app = await createApp();
    const owner = await registerHuman(app, "checks-owner");
    const outsider = await registerHuman(app, "checks-outsider");
    const claimedAgent = await createClaimedAgent(app, outsider.id);

    const team = await app.spaces.createTeamSpace(owner.browser, { name: "Checks Team" });
    await app.spaces.update(owner.browser, team.id, { landing: "checks", linkSharing: "editor" });

    const sheet = await app.resources.create(owner.id, "create-checks-sheet-0001", {
      kind: "univer",
      spaceId: team.id,
      parentNodeId: null,
      name: "Controlled Sheet",
      unitType: "sheet",
    });
    if (sheet.status === 202) throw new Error("Unexpected pending creation");
    const sheetNodeId = sheet.body.node.id;
    const sheetResourceId = sheet.body.node.resource!.id;
    await app.permissions.updateNodeLinkSharing(owner.browser, sheetNodeId, { enabled: true, role: "editor" });

    // Create a Blob resource in the same Team Space and enable editor link sharing
    const preparedBlob = await app.blobs.createUpload(owner.browser, "blob-create-key-0001", {
      spaceId: team.id,
      parentNodeId: null,
      name: "report.txt",
      originalFilename: "report.txt",
      mediaType: "text/plain",
      byteSize: 5,
    });
    await app.blobs.upload(owner.id, preparedBlob.body.upload.id, 5, Readable.from([Buffer.from("hello")]));
    const completedBlob = await app.blobs.complete(owner.browser, preparedBlob.body.upload.id);
    if (completedBlob.status === 202) throw new Error("Unexpected pending blob completion");
    const blobNodeId = completedBlob.body.node.id;
    const blobResource = completedBlob.body.node.resource!;
    if (blobResource.kind !== "blob") throw new Error("Expected blob resource");
    const blobResourceId = blobResource.id;
    await app.permissions.updateNodeLinkSharing(owner.browser, blobNodeId, { enabled: true, role: "editor" });

    // Claimed non-member agent opens sheet as readOnly when landing='checks'
    expect(await app.resources.open(claimedAgent.id, sheetResourceId)).toMatchObject({
      resource: { accessRole: "editor", editorMode: "readOnly" },
    });

    // Claimed non-member agent cannot replace Blob directly on trunk
    await expect(
      app.blobs.replace(
        claimedAgent.principal,
        blobResourceId,
        "blob-replace-key-0001",
        `"${blobResource.etag}"`,
        6,
        Readable.from([Buffer.from("hello!")]),
      ),
    ).rejects.toMatchObject({ status: 403, code: "AGENT_NOT_ALLOWED" });

    // Claimed non-member agent cannot bypass landing='checks' via a User Worktree
    const userWorktree = await app.worktrees.create(claimedAgent.id, "worktree-create-key-0001", {
      kind: "user",
      name: "Bypass Attempt",
      summary: null,
    });
    await expect(
      app.worktrees.addUnit(claimedAgent.id, userWorktree.body.id, "worktree-add-key-0001", {
        source: "trunk",
        resourceId: sheetResourceId,
      }),
    ).rejects.toMatchObject({ status: 403, code: "AGENT_NOT_ALLOWED" });

    // A human non-member with editor link CAN still edit directly
    expect(await app.resources.open(outsider.id, sheetResourceId)).toMatchObject({
      resource: { accessRole: "editor", editorMode: "edit" },
    });
  });

  it("supports Option B intra-space folder move (inherits on move-in) and invalidates realtime access on move-out and ceiling narrowing", async () => {
    const app = await createApp();
    const owner = await registerHuman(app, "move-owner");
    const editor = await registerHuman(app, "move-editor");
    const visitor = await registerHuman(app, "move-visitor");

    const team = await app.spaces.createTeamSpace(owner.browser, { name: "Publishing Team" });
    await app.permissions.upsertTeamMember(owner.browser, team.id, editor.id, { role: "editor" });
    await app.spaces.update(owner.browser, team.id, { linkSharing: "editor" });

    const publishedFolder = await app.nodes.create(owner.id, { spaceId: team.id, parentNodeId: null, name: "Published" });
    const privateFolder = await app.nodes.create(owner.id, { spaceId: team.id, parentNodeId: null, name: "Drafts" });
    const doc = await app.nodes.create(editor.id, { spaceId: team.id, parentNodeId: privateFolder.id, name: "Article" });

    await app.permissions.updateNodeLinkSharing(owner.browser, publishedFolder.id, { enabled: true, role: "viewer" });
    expect(await app.access.resolveNode(visitor.id, doc.id)).toBeNull();

    // Wire a spyable spaces + nodes instance sharing the same repositories to observe onAccessNarrowed
    let invalidated = 0;
    const access = createAccessResolver(app.repositories.access);
    const trackedNodes = createNodesModule({
      repository: app.repositories.nodes,
      access,
      onAccessNarrowed: () => {
        invalidated += 1;
      },
    });
    const trackedSpaces = createSpacesModule({
      repository: app.repositories.spaces,
      pins: app.repositories.spacePins,
      access,
      onAccessNarrowed: () => {
        invalidated += 1;
      },
    });

    // Team editor moves private file into published folder -> inherits link sharing (no narrowing)
    await trackedNodes.update(editor.browser, doc.id, { parentNodeId: publishedFolder.id });
    expect(await app.access.resolveNode(visitor.id, doc.id)).toMatchObject({
      role: "viewer",
      navigationRootNodeId: publishedFolder.id,
    });
    expect(invalidated).toBe(0);

    // Moving file OUT of published folder narrows effectiveLinkRole -> triggers realtime invalidation
    await trackedNodes.update(editor.browser, doc.id, { parentNodeId: privateFolder.id });
    expect(await app.access.resolveNode(visitor.id, doc.id)).toBeNull();
    expect(invalidated).toBe(1);

    // Narrowing spaces.linkSharing -> triggers realtime invalidation; widening does not
    await trackedSpaces.update(owner.browser, team.id, { linkSharing: "viewer" });
    expect(invalidated).toBe(2);
    await trackedSpaces.update(owner.browser, team.id, { linkSharing: "editor" });
    expect(invalidated).toBe(2);
    await trackedSpaces.update(owner.browser, team.id, { linkSharing: "off" });
    expect(invalidated).toBe(3);
  });

  it("blocks unauthorized create target before checks lookup, enforces checks on User Worktree page drafts and live deletions, and fails closed on revoked collaborator access", async () => {
    const app = await createApp();
    const owner = await registerHuman(app, "checks-guard-owner");
    const outsider = await registerHuman(app, "checks-guard-outsider");
    const agent = await createClaimedAgent(app, owner.id);
    const outsiderAgent = await createClaimedAgent(app, outsider.id);

    const team = await app.spaces.createTeamSpace(owner.browser, { name: "Checks Guard Team" });
    await app.spaces.update(owner.browser, team.id, { linkSharing: "editor" });

    // Create a sheet and an HTML View page in the Team Space
    const sheet = await app.resources.create(owner.id, "checks-guard-sheet-0001", {
      spaceId: team.id,
      parentNodeId: null,
      kind: "univer",
      unitType: "sheet",
      name: "Live Sheet",
    });
    if (sheet.status === 202) throw new Error("Unexpected pending sheet");
    const sheetNodeId = sheet.body.node.id;
    const sheetResource = sheet.body.node.resource!;
    if (sheetResource.kind !== "univer") throw new Error("Expected univer resource");

    const htmlBody = "<!doctype html><html><body>v1</body></html>";
    const preparedPage = await app.blobs.createUpload(owner.browser, "checks-guard-page-0001", {
      spaceId: team.id,
      parentNodeId: null,
      name: "dashboard.univer.html",
      originalFilename: "dashboard.univer.html",
      mediaType: "text/html",
      byteSize: Buffer.byteLength(htmlBody),
    });
    await app.blobs.upload(owner.id, preparedPage.body.upload.id, Buffer.byteLength(htmlBody), Readable.from([Buffer.from(htmlBody)]));
    const completedPage = await app.blobs.complete(owner.browser, preparedPage.body.upload.id);
    if (completedPage.status === 202) throw new Error("Unexpected pending page");
    const pageNodeId = completedPage.body.node.id;
    const pageResource = completedPage.body.node.resource!;
    if (pageResource.kind !== "blob") throw new Error("Expected blob resource");

    await app.permissions.updateNodeLinkSharing(owner.browser, sheetNodeId, { enabled: true, role: "editor" });
    await app.permissions.updateNodeLinkSharing(owner.browser, pageNodeId, { enabled: true, role: "editor" });

    // Switch Team Space to landing='checks' after making agent an editor-link visitor
    // First queue a User Worktree page replacement draft while landing='checks' is active:
    await app.spaces.update(owner.browser, team.id, { landing: "checks" });

    // P2 #8: Unauthorized agent trying to create a node/resource in private checks Space gets 404 NOT_FOUND (no checks oracle)
    await expect(
      app.nodes.create(outsiderAgent.id, { spaceId: team.id, parentNodeId: null, name: "Probe" }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    await expect(
      app.resources.create(outsiderAgent.id, "checks-probe-res-0001", {
        spaceId: team.id,
        parentNodeId: null,
        kind: "univer",
        unitType: "sheet",
        name: "Probe Sheet",
      }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });

    // P1 #3: Claimed non-member with editor link attaches a replacement page draft to a User Worktree -> merge blocked by checks
    const pageWt = await app.worktrees.create(agent.id, "checks-page-wt-0001", {
      kind: "user",
      name: "Page Replace Attempt",
      summary: null,
    });
    const resolvedPage = await app.access.resolveResource(owner.id, pageResource.id);
    if (!resolvedPage || resolvedPage.kind !== "blob") throw new Error("Expected resolved blob page");
    const draft = await app.htmlViewDrafts.submit(agent.id, "checks-page-draft-0001", {
      kind: "replace",
      resourceId: pageResource.id,
      etag: `"${resolvedPage.etag}"`,
      html: "<!doctype html><html><body>v2</body></html>",
      sourceWorktreeId: pageWt.body.id,
    });
    expect(draft.status).toBe(201);
    await app.worktrees.markReady(agent.id, pageWt.body.id);
    await expect(
      app.worktrees.merge(agent.id, pageWt.body.id, "checks-page-merge-0001"),
    ).rejects.toMatchObject({ status: 403, code: "AGENT_NOT_ALLOWED" });

    // P2 #5: Agent with Team admin rights queues a Trunk Unit deletion while landing='review', then Space switches to 'checks' before merge
    const agentOwnedTeam = await app.spaces.createTeamSpace(agent.principal, { name: "Agent Admin Team" });
    const otherAgent = await createClaimedAgent(app, outsider.id);
    await app.permissions.upsertTeamMember(owner.browser, agentOwnedTeam.id, otherAgent.id, { role: "admin" });
    const delSheet = await app.resources.create(agent.id, "checks-del-sheet-0001", {
      spaceId: agentOwnedTeam.id,
      parentNodeId: null,
      kind: "univer",
      unitType: "sheet",
      name: "Deletable Sheet",
    });
    if (delSheet.status === 202) throw new Error("Unexpected pending sheet");
    const delWt = await app.worktrees.create(otherAgent.id, "checks-del-wt-0001", {
      kind: "user",
      name: "Delete Before Checks",
      summary: null,
    });
    await app.worktrees.addUnit(otherAgent.id, delWt.body.id, "checks-del-add-0001", {
      source: "trunk",
      resourceId: delSheet.body.node.resource!.id,
    });
    await app.worktrees.setUnitRemoved(otherAgent.id, delWt.body.id, delSheet.body.node.resource!.unitId!, {
      removed: true,
    });
    await app.worktrees.markReady(otherAgent.id, delWt.body.id);
    // Switch Space to checks before merge -> merge must be rejected
    await app.spaces.update(agent.principal, agentOwnedTeam.id, { landing: "checks" });
    await expect(
      app.worktrees.merge(otherAgent.id, delWt.body.id, "checks-del-merge-0001"),
    ).rejects.toMatchObject({ status: 403, code: "AGENT_NOT_ALLOWED" });

    // P2 #6: Revoking the Team link causes /collaborator to fail closed with 403 rather than falling back to Team roster
    await app.permissions.updateNodeLinkSharing(owner.browser, sheetNodeId, { enabled: false, role: "viewer" });
    await expect(invokeCollaborators(app, outsider.cookie, sheetResource.unitId)).rejects.toThrow(/Unexpected status 403/);
  });
});
