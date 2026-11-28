import { WorkspaceApplicationError, workspaceError } from "./errors.js";
import { isWorkspaceRecord } from "./http.js";
import type { WorkspaceSpaceFeature } from "./space.js";
import type { WorkspaceNode } from "./space-model.js";

/** A repository reference as typed by a user, before any server lookup. */
export type WorkspaceRepoReference =
  | { readonly kind: "full-name"; readonly owner: string; readonly slug: string }
  | { readonly kind: "id"; readonly spaceId: string }
  | {
      readonly kind: "url";
      readonly spaceId: string;
      /** Set by `/issues/<n>` and `/pulls/<n>` URLs. */
      readonly item?: { readonly kind: "issue" | "pr"; readonly number: number };
    }
  | { readonly kind: "worktree-url"; readonly worktreeId: string };

export interface ResolvedWorkspaceRepo {
  readonly item?: { readonly kind: "issue" | "pr"; readonly number: number };
  readonly spaceId: string;
  /** Set when the reference named a Worktree by ID (legacy `/worktrees?worktree=<id>` link). */
  readonly worktreeId?: string;
}

export type ItemTarget =
  | { readonly kind: "number"; readonly number: number; readonly spaceId: string }
  | { readonly kind: "id"; readonly id: string };

const ITEM_ROUTES = { issues: "issue", pulls: "pr" } as const;

/**
 * Accepts `owner/slug`, `owner/personal`, a bare slug, a Space ID, or a Browser URL:
 * `/spaces/<id>[/issues|/pulls[/<n>]]` and the legacy `/worktrees?worktree=<id>`.
 */
export function parseRepoReference(text: string): WorkspaceRepoReference {
  const value = text.trim();
  if (value === "") throw invalid("Repository reference must not be empty.");
  if (/^https?:\/\//i.test(value)) return parseBrowserUrl(value);
  const parts = value.split("/");
  if (parts.length === 1) return { kind: "id", spaceId: value };
  if (parts.length === 2 && parts[0] !== "" && parts[1] !== "") {
    return { kind: "full-name", owner: parts[0]!, slug: parts[1]! };
  }
  throw invalid(`"${value}" is not owner/slug, a bare slug, a Space ID, or a Workspace URL.`);
}

/** Accepts `12`, `#12`, or an issue/pull Browser URL; returns undefined for anything else (e.g. an ID). */
export function parseItemNumber(text: string): number | undefined {
  const value = text.trim();
  const plain = /^#?([1-9]\d{0,9})$/.exec(value);
  if (plain) return Number(plain[1]);
  if (!/^https?:\/\//i.test(value)) return undefined;
  const reference = parseBrowserUrl(value);
  return reference.kind === "url" ? reference.item?.number : undefined;
}

/**
 * Turns a reference into a Space ID. `origin`, when given, rejects URLs of another Workspace.
 * The lookup asks the server, which also decides visibility: hidden and missing are both 404.
 */
export async function resolveRepoReference(
  spaces: Pick<WorkspaceSpaceFeature, "lookup" | "get" | "list">,
  reference: string | WorkspaceRepoReference,
  origin?: string,
): Promise<ResolvedWorkspaceRepo> {
  const parsed = typeof reference === "string" ? parseRepoReference(reference) : reference;
  if (origin !== undefined && typeof reference === "string" && /^https?:\/\//i.test(reference.trim())) {
    if (new URL(reference.trim()).origin !== new URL(origin).origin) {
      throw workspaceError(
        "workspace-origin-mismatch",
        "The URL belongs to a different Workspace than the configured origin.",
      );
    }
  }
  switch (parsed.kind) {
    case "id": {
      // Current Space IDs are UUIDs; older databases do not enforce an ID shape.
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parsed.spaceId)) {
        return { spaceId: parsed.spaceId };
      }
      try {
        await spaces.get(parsed.spaceId);
        return { spaceId: parsed.spaceId };
      } catch (error) {
        if (!(error instanceof WorkspaceApplicationError) || !isWorkspaceRecord(error.detail) || error.detail["status"] !== 404) {
          throw error;
        }
      }
      const listed = await spaces.list();
      const matches = listed.filter(
        (space) => space.slug?.toLowerCase() === parsed.spaceId.toLowerCase(),
      );
      if (matches.length === 1) return { spaceId: matches[0]!.id };
      const candidates = matches.flatMap((space) => space.fullName
        ? [space.fullName]
        : space.owner === undefined ? [] : [`${space.owner.username}/${space.slug}`]);
      const personal = listed.find((space) => space.type === "personal" && space.fullName);
      const hint = candidates.length === 0
        ? matches.length === 0 && personal?.fullName
          ? `Use owner/slug, or ${personal.fullName} for your Personal Space.` : "Use owner/slug."
        : `Use owner/slug, such as ${candidates.join(", ")}.`;
      throw invalid(`Repository "${parsed.spaceId}" ${matches.length === 0 ? "was not found" : "is ambiguous"}. ${hint}`);
    }
    case "url":
      return { spaceId: parsed.spaceId, ...(parsed.item === undefined ? {} : { item: parsed.item }) };
    case "worktree-url":
      throw workspaceError(
        "workspace-argument-invalid",
        "A Worktree link does not name a repository; pass it where a pull request is expected.",
        { worktreeId: parsed.worktreeId },
      );
    case "full-name":
      return { spaceId: (await spaces.lookup(parsed.owner, parsed.slug)).id };
  }
}

export async function resolveItemTarget(
  argument: string,
  kind: "issue" | "pr",
  origin: () => Promise<string>,
  repo: () => Promise<ResolvedWorkspaceRepo>,
): Promise<ItemTarget> {
  const text = argument.trim();
  if (/^https?:\/\//i.test(text)) {
    if (new URL(text).origin !== new URL(await origin()).origin) {
      throw workspaceError(
        "workspace-origin-mismatch",
        "The URL belongs to a different Workspace than the configured origin.",
      );
    }
    const parsed = parseRepoReference(text);
    if (parsed.kind === "worktree-url" && kind === "pr") return { kind: "id", id: parsed.worktreeId };
    if (parsed.kind === "url" && parsed.item?.kind === kind) {
      return { kind: "number", number: parsed.item.number, spaceId: parsed.spaceId };
    }
    throw invalid(`"${text}" does not point at ${kind === "pr" ? "a pull request" : "an issue"}.`);
  }
  const number = parseItemNumber(text);
  if (number !== undefined) return { kind: "number", number, spaceId: (await repo()).spaceId };
  if (kind === "pr") return { kind: "id", id: text };
  throw invalid(`Issue number must look like 12 or #12, got "${argument}".`);
}

/** Accepts a file link `<origin>/nodes/<nodeId>` or handoff link `<origin>/claim/<code>?to=/nodes/<nodeId>`, or a Node ID, and returns the Node ID. */
export function parseNodeReference(text: string, origin: string): string {
  const value = text.trim();
  if (value === "") throw invalid("Node reference must not be empty.");
  if (!/^https?:\/\//i.test(value)) return value;
  const parsed = browserUrl(value);
  if (parsed.url.origin !== new URL(origin).origin) {
    throw workspaceError(
      "workspace-origin-mismatch",
      "The URL belongs to a different Workspace than the configured origin.",
    );
  }
  const unwrapped = unwrapClaimUrl(parsed.url);
  const segments = urlSegments(unwrapped);
  if (segments[0] === "nodes" && segments[1] !== undefined) return segments[1];
  throw invalid(`"${value}" is not a file link of this Workspace.`);
}

/**
 * Reads the Node a file link or Node ID names: its Space in `spaceId`, and its Unit in `resource`
 * when the file is one. The server decides visibility: hidden and missing are both 404.
 */
export async function resolveNodeReference(
  spaces: Pick<WorkspaceSpaceFeature, "getNode">,
  reference: string,
  origin: string,
): Promise<WorkspaceNode> {
  return await spaces.getNode(parseNodeReference(reference, origin));
}

/** Lets a Unit be named by its file link: returns the Unit ID the link names, and any other text as given. */
export async function resolveUnitReference(
  spaces: Pick<WorkspaceSpaceFeature, "getNode">,
  unit: string,
  origin: string,
): Promise<string> {
  if (!/^\s*https?:\/\//i.test(unit)) return unit;
  const node = await resolveNodeReference(spaces, unit, origin);
  if (node.resource?.kind !== "univer") {
    throw workspaceError(
      "workspace-argument-invalid",
      `The link names "${node.name}", which is not a Unit, so this tool cannot read it.`,
      { nodeId: node.nodeId },
    );
  }
  return node.resource.unitId;
}

function urlSegments(url: URL): readonly string[] {
  try {
    return url.pathname.split("/").filter((segment) => segment !== "").map(decodeURIComponent);
  } catch {
    throw invalid("The URL path contains invalid percent encoding.");
  }
}

function unwrapClaimUrl(url: URL): URL {
  const segments = urlSegments(url);
  if (segments[0] !== "claim" || segments.length < 2) return url;
  const to = url.searchParams.get("to");
  if (to === null || (!to.startsWith("/nodes/") && !to.startsWith("/spaces/"))) return url;
  try {
    const resolved = new URL(to, url.origin);
    if (
      resolved.origin !== url.origin ||
      resolved.username !== "" ||
      resolved.password !== "" ||
      (!resolved.pathname.startsWith("/nodes/") && !resolved.pathname.startsWith("/spaces/"))
    ) {
      return url;
    }
    return resolved;
  } catch {
    return url;
  }
}

function browserUrl(value: string): { readonly url: URL; readonly segments: readonly string[] } {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid(`"${value}" is not a valid URL.`);
  }
  return { url, segments: urlSegments(url) };
}

function parseBrowserUrl(value: string): WorkspaceRepoReference {
  const initial = browserUrl(value);
  const url = unwrapClaimUrl(initial.url);
  const segments = url === initial.url ? initial.segments : urlSegments(url);
  if (segments[0] === "spaces" && segments[1] !== undefined) {
    const route = segments[2] as keyof typeof ITEM_ROUTES | undefined;
    const number = segments[3] !== undefined && /^[1-9]\d{0,9}$/.test(segments[3]) ? Number(segments[3]) : undefined;
    return {
      kind: "url",
      spaceId: segments[1],
      ...(route !== undefined && route in ITEM_ROUTES && number !== undefined
        ? { item: { kind: ITEM_ROUTES[route], number } }
        : {}),
    };
  }
  const worktreeId = segments[0] === "worktrees" ? url.searchParams.get("worktree") : null;
  if (worktreeId) return { kind: "worktree-url", worktreeId };
  throw invalid(`"${value}" is not a repository, issue, or pull request URL of this Workspace.`);
}

function invalid(message: string): Error {
  return workspaceError("workspace-argument-invalid", message);
}
