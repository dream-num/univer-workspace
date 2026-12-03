import { interactivePrincipal } from "../fixtures/principal.js";
import { ANONYMOUS_USER_ID } from "../../server/src/modules/identity/anonymous-user.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  createSqliteTestApplication,
  type SqliteTestApplication,
} from "../support/sqlite/test-application.js";

const applications: SqliteTestApplication[] = [];

afterEach(async () => {
  await Promise.all(
    applications.splice(0).map((application) => application.close())
  );
});

describe("permissions", () => {
  it("keeps exact username and opaque ID matches ahead of twenty fuzzy matches", async () => {
    const application = await createTestApplication();
    const actor = await register(application, "search-actor");
    const insertUser = application.database.connection.prepare(
      "INSERT INTO users (id, username, display_name, avatar_url, created_at, updated_at) VALUES (?, ?, ?, NULL, 0, 0)"
    );
    for (let index = 0; index < 25; index += 1) {
      insertUser.run(`fuzzy-${index}`, `aaa-${String(index).padStart(2, "0")}`, "target-user opaque-target-id");
    }
    insertUser.run("opaque-target-id", "target-user", "Target");

    const byUsername = (await application.permissions.searchUsers(actor, "TARGET-USER")).users;
    expect(byUsername).toHaveLength(20);
    expect(byUsername[0]).toMatchObject({ id: "opaque-target-id", username: "target-user" });
    const byId = (await application.permissions.searchUsers(actor, "opaque-target-id")).users;
    expect(byId).toHaveLength(20);
    expect(byId[0]).toMatchObject({ id: "opaque-target-id", username: "target-user" });
    expect((await application.permissions.searchUsers(actor, "search-actor")).users).toEqual([]);
  });

  it("accepts one-character user searches and still rejects empty or excessive queries", async () => {
    const application = await createTestApplication();
    const actor = await register(application, "search-actor");
    const target = await register(application, "中");
    expect((await application.permissions.searchUsers(actor, "中")).users).toMatchObject([{ id: target, username: "中" }]);
    for (const query of ["", " ", "x".repeat(101)]) {
      await expect(application.permissions.searchUsers(actor, query)).rejects.toThrowError(
        expect.objectContaining({ code: "INVALID_INPUT", status: 400 })
      );
    }
  });

  it("keeps Unicode case-distinct usernames separate while matching ASCII case", async () => {
    const application = await createTestApplication();
    const actor = await register(application, "search-actor");
    const upper = await register(application, "Älpha");
    const lower = await register(application, "älpha");
    expect((await application.permissions.searchUsers(actor, "ÄLPHA")).users).toMatchObject([{ id: upper, username: "Älpha" }]);
    expect((await application.permissions.searchUsers(actor, "äLPHA")).users).toMatchObject([{ id: lower, username: "älpha" }]);
  });

  it("combines anonymous public-read policies without inheriting edit grants", async () => {
    const application = await createTestApplication();
    const owner = await register(application, "anonymous-policy-owner");
    const space = (await application.spaces.list(owner)).spaces[0]!;
    const root = await application.nodes.create(owner, {
      spaceId: space.id,
      parentNodeId: null,
      name: "Shared root",
    });
    const child = await application.nodes.create(owner, {
      spaceId: space.id,
      parentNodeId: root.id,
      name: "Child",
    });
    const sibling = await application.nodes.create(owner, {
      spaceId: space.id,
      parentNodeId: null,
      name: "Private sibling",
    });
    await application.permissions.updateNodeLinkSharing(interactivePrincipal(owner), root.id, {
      enabled: true,
      role: "editor",
    });
    expect(await application.access.resolveNode(ANONYMOUS_USER_ID, child.id)).toMatchObject({
      role: "viewer",
      navigationRootNodeId: root.id,
      capabilities: {
        createChildren: false,
        rename: false,
        move: false,
        trash: false,
        share: false,
      },
    });
    expect(await application.access.resolveNode(ANONYMOUS_USER_ID, sibling.id)).toBeNull();
    await application.spaces.update(interactivePrincipal(owner), space.id, { publicRead: true });
    await application.permissions.updateNodeLinkSharing(interactivePrincipal(owner), root.id, {
      enabled: false,
      role: "editor",
    });
    expect(await application.access.resolveNode(ANONYMOUS_USER_ID, child.id)).toMatchObject({
      role: "viewer",
      navigationRootNodeId: null,
    });
    expect((await application.access.resolveNode(ANONYMOUS_USER_ID, sibling.id))?.role).toBe("viewer");
    await application.spaces.update(interactivePrincipal(owner), space.id, { publicRead: false });
    expect(await application.access.resolveNode(ANONYMOUS_USER_ID, child.id)).toBeNull();

    await application.permissions.updateNodeLinkSharing(interactivePrincipal(owner), root.id, {
      enabled: true,
      role: "editor",
    });
    await application.nodes.update(interactivePrincipal(owner), child.id, { parentNodeId: null });
    expect(await application.access.resolveNode(ANONYMOUS_USER_ID, child.id)).toBeNull();
    const trash = await application.trash.trashNode(owner, root.id);
    expect(await application.access.resolveNode(ANONYMOUS_USER_ID, root.id)).toBeNull();
    await application.trash.restore(owner, trash.id);
    expect((await application.access.resolveNode(ANONYMOUS_USER_ID, root.id))?.role).toBe("viewer");

    const team = await application.spaces.createTeamSpace(interactivePrincipal(owner), {
      name: "Public team",
      publicRead: true,
    });
    const teamNode = await application.nodes.create(owner, {
      spaceId: team.id,
      parentNodeId: null,
      name: "Team document",
    });
    expect((await application.access.resolveSpace(ANONYMOUS_USER_ID, team.id))?.role).toBe("viewer");
    expect((await application.access.resolveNode(ANONYMOUS_USER_ID, teamNode.id))?.role).toBe("viewer");
    await application.spaces.update(interactivePrincipal(owner), team.id, { publicRead: false });
    expect(await application.access.resolveSpace(ANONYMOUS_USER_ID, team.id)).toBeNull();
    expect(await application.access.resolveNode(ANONYMOUS_USER_ID, teamNode.id)).toBeNull();
  });

  it("can enable public read while creating a Team Space", async () => {
    const application = await createTestApplication();
    const owner = await register(application, "public-team-owner");
    const visitor = await register(application, "public-team-visitor");

    const team = await application.spaces.createTeamSpace(interactivePrincipal(owner), {
      name: "Public team",
      publicRead: true,
    });

    expect(team).toMatchObject({ publicRead: true, accessRole: "owner" });
    expect(await application.access.resolveSpace(visitor, team.id)).toMatchObject({
      publicRead: true,
      role: "viewer",
    });
  });

  it("lets every signed-in user read an opted-in Space without an invitation", async () => {
    const application = await createTestApplication();
    const owner = await register(application, "public-owner");
    const visitor = await register(application, "public-visitor");
    const space = (await application.spaces.list(owner)).spaces[0];
    if (!space) throw new Error("Personal space is missing");
    const created = await application.resources.create(
      owner,
      "public-read-create-resource-0001",
      {
        kind: "univer",
        spaceId: space.id,
        parentNodeId: null,
        name: "Public sheet",
        unitType: "sheet",
      }
    );
    if (created.status === 202) throw new Error("Resource creation is pending");
    const resourceId = created.body.node.resource?.id;
    if (!resourceId) throw new Error("Created Resource is missing");

    expect(await application.access.resolveSpace(visitor, space.id)).toBeNull();
    expect(await application.access.resolveResource(visitor, resourceId)).toBeNull();

    expect(
      await application.spaces.update(interactivePrincipal(owner), space.id, { publicRead: true })
    ).toMatchObject({ publicRead: true });
    expect((await application.spaces.list(visitor)).spaces).not.toContainEqual(
      expect.objectContaining({
        id: space.id,
        publicRead: true,
        accessRole: "viewer",
        capabilities: expect.objectContaining({
          createAtRoot: false,
          renameSpace: false,
        }),
      })
    );
    expect(await application.access.resolveResource(visitor, resourceId)).toMatchObject({
      node: {
        role: "viewer",
        navigationRootNodeId: null,
        capabilities: { createChildren: false, rename: false, trash: false },
      },
      capabilities: { openContent: true, editContent: false },
    });
    expect(await application.resources.open(visitor, resourceId)).toMatchObject({
      resource: { accessRole: "viewer", editorMode: "readOnly" },
    });
    await expect(application.spaces.update(interactivePrincipal(visitor), space.id, { publicRead: false })).rejects.toThrowError(
      expect.objectContaining({ code: "FORBIDDEN", status: 403 })
    );

    await application.spaces.update(interactivePrincipal(owner), space.id, { publicRead: false });
    expect(await application.access.resolveResource(visitor, resourceId)).toBeNull();
  });

  it("manages team membership through the same space access resolver", async () => {
    const application = await createTestApplication();
    const owner = await register(application, "owner");
    const member = await register(application, "member");
    const other = await register(application, "other");
    const contributor = await register(application, "contributor");
    const team = await application.spaces.createTeamSpace(interactivePrincipal(owner), {
      name: "Product",
    });

    expect(
      await application.permissions.searchUsers(owner, "mem")
    ).toMatchObject({
      users: [{ id: member, username: "member" }],
    });
    expect(
      await application.permissions.upsertTeamMember(
        interactivePrincipal(owner),
        team.id,
        member,
        { role: "viewer" }
      )
    ).toMatchObject({
      user: { id: member },
      role: "viewer",
      grantedBy: { id: owner },
    });
    expect((await application.access.resolveSpace(member, team.id))?.role).toBe(
      "viewer"
    );
    expect(
      await application.permissions.listTeamMembers(member, team.id)
    ).toMatchObject({
      owner: { id: owner },
      members: [{ user: { id: member }, role: "viewer" }],
    });
    await expect(application.permissions.upsertTeamMember(
        interactivePrincipal(member),
        team.id,
        other,
        { role: "editor" }
      )
    ).rejects.toThrowError(
      expect.objectContaining({
        code: "FORBIDDEN",
        status: 403,
      })
    );

    await application.permissions.upsertTeamMember(
      interactivePrincipal(owner),
      team.id,
      member,
      { role: "admin" }
    );
    await application.permissions.upsertTeamMember(
      interactivePrincipal(owner),
      team.id,
      other,
      { role: "admin" }
    );
    await expect(application.permissions.upsertTeamMember(
        interactivePrincipal(member),
        team.id,
        other,
        { role: "viewer" }
      )
    ).rejects.toThrowError(
      expect.objectContaining({ code: "FORBIDDEN" })
    );
    await expect(application.permissions.upsertTeamMember(
        interactivePrincipal(member),
        team.id,
        contributor,
        { role: "admin" }
      )
    ).rejects.toThrowError(
      expect.objectContaining({ code: "FORBIDDEN" })
    );
    expect(
      (await application.permissions.upsertTeamMember(
        interactivePrincipal(member),
        team.id,
        contributor,
        { role: "editor" }
      )).role
    ).toBe("editor");

    await application.permissions.removeTeamMember(member, team.id, member);
    expect(await application.access.resolveSpace(member, team.id)).toBeNull();
  });

  it("returns each concurrent membership write and rechecks the acting admin at commit", async () => {
    const app = await createTestApplication();
    const owner = await register(app, "owner");
    const admin = await register(app, "admin");
    const member = await register(app, "member");
    const team = await app.spaces.createTeamSpace(interactivePrincipal(owner), { name: "Members" });
    const writes = await Promise.all([
      app.permissions.upsertTeamMember(interactivePrincipal(owner), team.id, member, { role: "viewer" }),
      app.permissions.upsertTeamMember(interactivePrincipal(owner), team.id, member, { role: "editor" }),
    ]);
    expect(writes.map((write) => write.role)).toEqual(["viewer", "editor"]);

    await app.permissions.upsertTeamMember(interactivePrincipal(owner), team.id, admin, { role: "admin" });
    const change = app.permissions.upsertTeamMember(interactivePrincipal(admin), team.id, member, { role: "viewer" });
    await app.permissions.removeTeamMember(owner, team.id, admin);
    await expect(change).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await app.access.resolveSpace(member, team.id))?.role).toBe("editor");
  });

  it("returns the direct grant and link settings from each concurrent write", async () => {
    const app = await createTestApplication();
    const owner = await register(app, "owner");
    const member = await register(app, "member");
    const [space] = (await app.spaces.list(owner)).spaces;
    if (!space) throw new Error("Personal space is missing");
    const group = await app.nodes.create(owner, { spaceId: space.id, parentNodeId: null, name: "Shared" });
    const grants = await Promise.all([
      app.permissions.upsertNodeGrant(interactivePrincipal(owner), group.id, member, { role: "viewer" }),
      app.permissions.upsertNodeGrant(interactivePrincipal(owner), group.id, member, { role: "editor" }),
    ]);
    expect(grants.map(({ role, effectiveRole }) => [role, effectiveRole])).toEqual([
      ["viewer", "viewer"], ["editor", "editor"],
    ]);
    const links = await Promise.all([
      app.permissions.updateNodeLinkSharing(interactivePrincipal(owner), group.id, { enabled: true, role: "viewer" }),
      app.permissions.updateNodeLinkSharing(interactivePrincipal(owner), group.id, { enabled: false, role: "editor" }),
    ]);
    expect(links.map(({ enabled, role }) => [enabled, role])).toEqual([[true, "viewer"], [false, "editor"]]);
  });

  it("applies direct group Node grants to Resource access and editor mode", async () => {
    const application = await createTestApplication();
    const owner = await register(application, "alice");
    const recipient = await register(application, "bob");
    const space = (await application.spaces.list(owner)).spaces[0];
    if (!space) throw new Error("Personal space is missing");
    const groupNode = await application.nodes.create(owner, {
      spaceId: space.id,
      parentNodeId: null,
      name: "Shared group",
    });
    const created = await application.resources.create(
      owner,
      "permission-create-resource-0001",
      {
        kind: "univer",
        spaceId: space.id,
        parentNodeId: groupNode.id,
        name: "Shared sheet",
        unitType: "sheet",
      }
    );
    if (created.status === 202) throw new Error("Resource creation is pending");
    const resourceId = created.body.node.resource?.id;
    if (!resourceId) throw new Error("Created Resource is missing");

    expect(
      await application.permissions.upsertNodeGrant(
        interactivePrincipal(owner),
        groupNode.id,
        recipient,
        { role: "viewer" }
      )
    ).toMatchObject({
      user: { id: recipient },
      role: "viewer",
      effectiveRole: "viewer",
    });
    expect(
      await application.views.listShared(recipient, {
        cursor: undefined,
        limit: undefined,
      })
    ).toMatchObject({
      items: [
        {
          node: { id: groupNode.id, name: "Shared group" },
          sharedBy: { id: owner },
        },
      ],
      nextCursor: null,
    });
    expect(
      await application.resources.open(recipient, resourceId)
    ).toMatchObject({
      resource: {
        accessRole: "viewer",
        editorMode: "readOnly",
      },
    });

    expect(
      await application.permissions.upsertNodeGrant(
        interactivePrincipal(owner),
        created.body.node.id,
        recipient,
        { role: "editor" }
      )
    ).toMatchObject({
      role: "editor",
      effectiveRole: "editor",
    });
    expect((await application.resources.open(recipient, resourceId)).resource).toMatchObject({
      kind: "univer", editorMode: "edit",
    });
    expect(
      await application.permissions.removeNodeGrant(
        owner,
        created.body.node.id,
        recipient
      )
    ).toEqual({ effectiveRole: "viewer" });
    expect((await application.resources.open(recipient, resourceId)).resource).toMatchObject({
      kind: "univer", editorMode: "readOnly",
    });

    expect(
      await application.permissions.removeNodeGrant(
        owner,
        groupNode.id,
        recipient
      )
    ).toEqual({ effectiveRole: null });
    expect(
      await application.access.resolveNode(recipient, groupNode.id)
    ).toBeNull();
    expect(
      (await application.views.listShared(recipient, {
        cursor: undefined,
        limit: undefined,
      })).items
    ).toEqual([]);
  });

  it("applies one mutable Link Sharing policy to a personal Node subtree", async () => {
    const application = await createTestApplication();
    const owner = await register(application, "link-owner");
    const visitor = await register(application, "link-visitor");
    const space = (await application.spaces.list(owner)).spaces[0];
    if (!space) throw new Error("Personal space is missing");
    const groupNode = await application.nodes.create(owner, {
      spaceId: space.id,
      parentNodeId: null,
      name: "Linked group",
    });
    const created = await application.resources.create(
      owner,
      "link-sharing-create-resource-0001",
      {
        kind: "univer",
        spaceId: space.id,
        parentNodeId: groupNode.id,
        name: "Linked sheet",
        unitType: "sheet",
      }
    );
    if (created.status === 202) throw new Error("Resource creation is pending");
    const resourceId = created.body.node.resource?.id;
    if (!resourceId) throw new Error("Created Resource is missing");

    expect(
      await application.permissions.getNodeLinkSharing(owner, groupNode.id)
    ).toEqual({
      enabled: false,
      role: "viewer",
      spacePolicy: "editor",
      effectiveLinkRole: null,
      createdBy: null,
      updatedBy: null,
      createdAt: null,
      updatedAt: null,
      owner: { username: "link-owner", kind: "human" },
      expiresAt: null,
    });
    expect(await application.access.resolveNode(visitor, groupNode.id)).toBeNull();

    expect(
      await application.permissions.updateNodeLinkSharing(
        interactivePrincipal(owner),
        groupNode.id,
        { enabled: true, role: "viewer" }
      )
    ).toMatchObject({
      enabled: true,
      role: "viewer",
      createdBy: { id: owner },
      updatedBy: { id: owner },
    });
    expect(
      await application.access.resolveNode(visitor, groupNode.id)
    ).toMatchObject({
      role: "viewer",
      navigationRootNodeId: groupNode.id,
      capabilities: {
        browseChildren: true,
        createChildren: false,
        rename: false,
        move: false,
        trash: false,
        share: false,
      },
    });
    expect(await application.resources.open(visitor, resourceId)).toMatchObject({
      resource: { accessRole: "viewer", editorMode: "readOnly" },
    });
    expect(
      (await application.views.listRecent(visitor, {
        cursor: undefined,
        limit: undefined,
      })).items
    ).toMatchObject([{ resource: { id: resourceId } }]);
    expect(
      (await application.views.listShared(visitor, {
        cursor: undefined,
        limit: undefined,
      })).items
    ).toEqual([]);
    expect(
      (await application.views.listOwned(visitor, {
        cursor: undefined,
        limit: undefined,
      })).items
    ).toEqual([]);

    await application.permissions.updateNodeLinkSharing(interactivePrincipal(owner), groupNode.id, {
      enabled: true,
      role: "editor",
    });
    expect(await application.access.resolveResource(visitor, resourceId)).toMatchObject({
      node: {
        role: "editor",
        navigationRootNodeId: groupNode.id,
      },
      capabilities: {
        openContent: true,
        editContent: true,
      },
    });
    expect((await application.resources.open(visitor, resourceId)).resource).toMatchObject({
      kind: "univer", editorMode: "edit",
    });

    await application.permissions.updateNodeLinkSharing(interactivePrincipal(owner), groupNode.id, {
      enabled: false,
      role: "editor",
    });
    expect(await application.access.resolveResource(visitor, resourceId)).toBeNull();
    expect(
      (await application.views.listRecent(visitor, {
        cursor: undefined,
        limit: undefined,
      })).items
    ).toEqual([]);
  });
});

async function createTestApplication(): Promise<SqliteTestApplication> {
  const application = await createSqliteTestApplication(
    {
      host: "127.0.0.1",
      port: 3020,
      database: { provider: "sqlite", filename: ":memory:", collaborationFilename: ":memory:" },
      secureCookies: false,
      sessionTtlMs: 60_000,
    },
    {
      unitStore: {
        createUnit: async (input) => ({
          unitId: input.unitId,
          headRevision: 1,
        }),
      },
    }
  );
  applications.push(application);
  return application;
}

async function register(
  application: SqliteTestApplication,
  username: string
): Promise<string> {
  return (
    await application.identity.registerWithPassword({
      username,
      displayName: username,
      password: "correct horse battery staple",
    })
  ).view.user.id;
}
