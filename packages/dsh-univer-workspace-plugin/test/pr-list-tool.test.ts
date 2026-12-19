import type { Context } from "@deepseek-ai/cordis";
import type { ToolDefinition } from "@deepseek-ai/dsh-tools";
import { describe, expect, it, vi } from "vitest";
import { listRepositoryPullRequests } from "../src/provider/service-provider.ts";
import { registerPrListTool } from "../src/tools/pr-list.ts";
import { registerWorktreeTools } from "../src/tools/worktree.ts";
import { conversation } from "./conversation-exec.ts";

const me = { id: "u-me", username: "me" };
const other = { id: "u-other", username: "other" };
const team = { id: "team", name: "Finance", type: "team" };
const personal = { id: "home", name: "Home", type: "personal", owner: me };
const origin = "https://workspace.test";

function fixture(...responses: unknown[]) {
  const request = vi.fn(async (path: string, init?: RequestInit) => {
    expect(init?.method ?? "GET").toBe("GET");
    const body = responses.shift();
    if (!body) throw new Error(`Unexpected request ${path}`);
    return body instanceof Response ? body : Response.json(body);
  });
  const client = { origin, sessionToken: "session", request };
  const service = {
    resolveSpaceForSession: async () => ({ userId: me.id, spaceId: "home" }),
    getWorktreeFileState: vi.fn(),
    markWorktreeReady: vi.fn(),
    listPullRequests: vi.fn(listRepositoryPullRequests.bind(null, client)),
  };
  const tools = new Map<string, ToolDefinition>();
  const on = vi.fn();
  const ctx = {
    on,
    get: (name: string) => (name === "univerWorkspace" ? service : undefined),
    tools: {
      register(definition: ToolDefinition) {
        tools.set(definition.name, definition);
        return () => undefined;
      },
    },
  } as unknown as Context;
  registerPrListTool(ctx);
  registerWorktreeTools(ctx);
  const session = conversation("/linked");
  return {
    run: (args: Record<string, unknown> = {}) => session.call(tools.get("univer_pr_list")!, args),
    ready: (worktreeId: string) =>
      session.call(tools.get("univer_worktree")!, { action: "ready", worktreeId }),
    on,
    paths: () => request.mock.calls.map(([path]) => path),
    service,
  };
}

function pr(number: number, name: string, state: string, change = "modified") {
  const added = change === "added";
  return {
    number,
    id: `wt-${number}`,
    name,
    state,
    creator: other,
    visibility: "space",
    units: [
      {
        name: added ? "Notes" : "Budget",
        unitType: added ? "doc" : "sheet",
        unitId: `unit-${number}`,
        resourceId: added ? "new" : "sheet",
        nodeId: added ? null : "node",
        source: added ? "worktree" : "trunk",
        target: added ? { spaceId: team.id, parentNodeId: null } : null,
        change,
        draftHeadRevision: 1,
        activationState: added ? "waitingForMerge" : "notApplicable",
        mergeResult: "pending",
      },
    ],
  };
}

describe("univer_pr_list", () => {
  it("reads the requested Team Space in server order, including added-only PRs on later pages", async () => {
    const first = [pr(8, "Fix A1", "draft"), pr(7, "Update B2", "ready")];
    const added = pr(6, "Add notes", "ready", "added");
    const { run, paths, service } = fixture(
      team,
      { items: first, nextCursor: "a+b" },
      { items: [added] },
    );
    await expect(run({ spaceId: " team " })).resolves.toEqual({
      spaceId: "team",
      prs: [...first, added].map(({ number, id, name, state, creator, visibility }) => ({
        number,
        worktreeId: id,
        name,
        state,
        creator,
        visibility,
        url: `${origin}/spaces/team/pulls/${number}`,
      })),
    });
    expect(service.listPullRequests).toHaveBeenCalledWith(me.id, team.id, "open");
    const page = "/api/worktrees?scope=active&kind=team&teamSpaceId=team&limit=100";
    expect(paths()).toEqual(["/api/spaces/team", page, `${page}&cursor=a%2Bb`]);
  });

  it("includes merging deletion-only Worktrees and keeps legacy links", async () => {
    const deleted = { ...pr(5, "Remove budget", "merging", "deleted"), number: null };
    const { run } = fixture(team, { items: [deleted] });
    await expect(run({ spaceId: team.id, state: "open" })).resolves.toMatchObject({
      prs: [{ number: null, state: "merging", url: `${origin}/worktrees?worktree=wt-5` }],
    });
  });

  it.each([
    ["merged", "processed", "&state=merged"],
    ["discarded", "processed", "&state=discarded"],
    ["all", "all", ""],
  ])("requests %s from the server and handles empty results", async (state, view, filter) => {
    const { run, paths } = fixture(team, { items: [] });
    await expect(run({ spaceId: team.id, state })).resolves.toEqual({ spaceId: team.id, prs: [] });
    expect(paths()).toEqual([
      "/api/spaces/team",
      `/api/worktrees?scope=${view}&kind=team&teamSpaceId=team${filter}&limit=100`,
    ]);
  });

  it("defaults to the session Space and filters User Worktrees by owner across pages", async () => {
    const mine = { ...pr(3, "Mine", "draft"), creator: me, visibility: "private" };
    const { run, paths } = fixture(
      personal,
      { items: [pr(4, "Other", "ready")], nextCursor: "more" },
      { items: [mine] },
    );
    await expect(run()).resolves.toMatchObject({
      prs: [{ creator: me, visibility: "private", url: `${origin}/spaces/home/pulls/3` }],
    });
    expect(paths()[1]).toBe("/api/worktrees?scope=active&kind=user&limit=100");
  });

  it("lists a claimed Personal Space by its original owner", async () => {
    const theirs = pr(4, "Claimed", "ready");
    const mine = { ...pr(3, "Mine", "draft"), creator: me };
    const { run } = fixture(
      { ...personal, owner: other, affiliation: "owner" },
      { items: [mine, theirs] },
    );
    await expect(run()).resolves.toMatchObject({ prs: [{ creator: other }] });
  });

  it("rejects an unowned Personal Space before listing", async () => {
    const { run, paths } = fixture({ ...personal, owner: other, affiliation: "member" });
    await expect(run()).rejects.toThrow();
    expect(paths()).toEqual(["/api/spaces/home"]);
  });

  it("propagates access denial without falling back to another repository", async () => {
    const { run, paths } = fixture(Response.json({}, { status: 403 }));
    await expect(run({ spaceId: "blocked" })).rejects.toMatchObject({
      code: "WORKSPACE_ACCESS_DENIED",
    });
    expect(paths()).toEqual(["/api/spaces/blocked"]);
  });

  it("passes the approval hook and leaves listed Worktrees read-only in this conversation", async () => {
    const draft = { ...pr(8, "Fix A1", "draft"), creator: me };
    const { run, ready, on, service } = fixture(team, { items: [draft] });
    const next = vi.fn();
    const hook = on.mock.calls.find(([event]) => event === "tools/pre-execute")![1];
    await hook({ name: "univer_pr_list", arguments: { spaceId: team.id } }, next);
    expect(next).toHaveBeenCalledOnce();
    await run({ spaceId: team.id });
    expect(service.getWorktreeFileState).not.toHaveBeenCalled();
    await expect(ready(draft.id)).rejects.toMatchObject({ code: "WORKTREE_NOT_IN_CONVERSATION" });
    expect(service.markWorktreeReady).not.toHaveBeenCalled();
  });
});
