import {
  buildClaimUrl,
  createClaimLink,
  WorkspaceSpaceFeature,
  wrapHandoffUrl,
  type WorkspaceClaimLink,
} from "@univerjs/univer-workspace-client-core/product";
import { toolPrincipal, type ToolContext } from "./tools/definition.js";

const MAX_CACHED_AGENTS = 2048;
const CLAIM_REFRESH_MARGIN_MS = 60 * 60 * 1000;

interface CachedClaim {
  readonly claimPath: string;
  readonly expiresAtMs: number;
}

interface AgentHandoffEntry {
  claim?: CachedClaim;
  pendingClaim?: Promise<CachedClaim>;
  ownedSpaces?: Set<string>;
  pendingSpaces?: Promise<Set<string>>;
}

export interface HandoffStore {
  claim(context: Pick<ToolContext, "http" | "user" | "identityOrigin" | "scopes">): Promise<WorkspaceClaimLink | undefined>;
  browserUrl(
    context: Pick<ToolContext, "http" | "user" | "identityOrigin" | "scopes">,
    rawUrl: string,
    options?: { readonly spaceId?: string | undefined; readonly owned?: boolean | undefined },
  ): Promise<string>;
  recordOwnedSpace(agentUserId: string, spaceId: string): void;
}

export function createHandoffStore(now: () => number = () => Date.now()): HandoffStore {
  const entries = new Map<string, AgentHandoffEntry>();

  function getEntry(agentUserId: string): AgentHandoffEntry {
    let entry = entries.get(agentUserId);
    if (entry !== undefined) {
      entries.delete(agentUserId);
      entries.set(agentUserId, entry);
      return entry;
    }
    if (entries.size >= MAX_CACHED_AGENTS) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey !== undefined) entries.delete(oldestKey);
    }
    entry = {};
    entries.set(agentUserId, entry);
    return entry;
  }

  function isUnclaimedWithPublish(context: Pick<ToolContext, "user" | "scopes">): boolean {
    if (context.user.kind === "agent" && context.user.claimed === true) {
      entries.delete(context.user.id);
    }
    return toolPrincipal(context.user) === "agent_unclaimed" && context.scopes.has("publish");
  }

  async function mintClaim(
    context: Pick<ToolContext, "http" | "user" | "identityOrigin" | "scopes">,
    entry: AgentHandoffEntry,
  ): Promise<CachedClaim> {
    if (entry.claim !== undefined && entry.claim.expiresAtMs - now() > CLAIM_REFRESH_MARGIN_MS) {
      return entry.claim;
    }
    if (entry.pendingClaim === undefined) {
      entry.pendingClaim = new WorkspaceSpaceFeature(async () => context.http)
        .createAgentClaimCode()
        .then(({ claimUrl, expiresIn }) => {
          const cached: CachedClaim = {
            claimPath: claimUrl,
            expiresAtMs: now() + expiresIn * 1000,
          };
          entry.claim = cached;
          return cached;
        })
        .finally(() => {
          delete entry.pendingClaim;
        });
    }
    return await entry.pendingClaim;
  }

  async function isOwnedSpace(
    context: Pick<ToolContext, "http" | "user">,
    spaceId: string,
    entry: AgentHandoffEntry,
  ): Promise<boolean> {
    if (entry.ownedSpaces?.has(spaceId)) return true;
    if (entry.ownedSpaces === undefined) {
      if (entry.pendingSpaces === undefined) {
        entry.pendingSpaces = new WorkspaceSpaceFeature(async () => context.http)
          .list()
          .then((spaces) => {
            const owned = new Set<string>(
              spaces.filter((space) => space.owner?.id === context.user.id).map((space) => space.id),
            );
            entry.ownedSpaces = owned;
            return owned;
          })
          .finally(() => {
            delete entry.pendingSpaces;
          });
      }
      try {
        const owned = await entry.pendingSpaces;
        if (owned.has(spaceId)) return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  return {
    async claim(context) {
      if (!isUnclaimedWithPublish(context)) return undefined;
      const entry = getEntry(context.user.id);
      const cached = await mintClaim(context, entry);
      return {
        claimUrl: buildClaimUrl(cached.claimPath, context.identityOrigin),
        expiresAt: new Date(cached.expiresAtMs).toISOString(),
      };
    },

    async browserUrl(context, rawUrl, options) {
      if (!isUnclaimedWithPublish(context)) return rawUrl;
      const entry = getEntry(context.user.id);
      if (options?.owned === false) return rawUrl;
      if (options?.owned !== true && options?.spaceId !== undefined) {
        if (!(await isOwnedSpace(context, options.spaceId, entry))) return rawUrl;
      }
      const cached = await mintClaim(context, entry);
      return wrapHandoffUrl(cached.claimPath, context.identityOrigin, rawUrl);
    },

    recordOwnedSpace(agentUserId, spaceId) {
      const entry = entries.get(agentUserId);
      if (entry?.ownedSpaces !== undefined) entry.ownedSpaces.add(spaceId);
    },
  };
}

export async function handoffClaimFor(
  context: Pick<ToolContext, "http" | "user" | "identityOrigin" | "scopes" | "handoff">,
): Promise<WorkspaceClaimLink | undefined> {
  if (toolPrincipal(context.user) !== "agent_unclaimed" || !context.scopes.has("publish")) {
    return undefined;
  }
  if (context.handoff !== undefined) {
    return await context.handoff.claim(context);
  }
  return await createClaimLink(
    new WorkspaceSpaceFeature(async () => context.http),
    context.identityOrigin,
  );
}

export async function handoffBrowserUrl(
  context: Pick<ToolContext, "http" | "user" | "identityOrigin" | "scopes" | "handoff">,
  rawUrl: string,
  options?: { readonly spaceId?: string | undefined; readonly owned?: boolean | undefined },
): Promise<string> {
  if (toolPrincipal(context.user) !== "agent_unclaimed" || !context.scopes.has("publish")) {
    return rawUrl;
  }
  if (context.handoff !== undefined) {
    return await context.handoff.browserUrl(context, rawUrl, options);
  }
  if (options?.owned === false) return rawUrl;
  if (options?.owned !== true && options?.spaceId !== undefined) {
    try {
      const spaces = await new WorkspaceSpaceFeature(async () => context.http).list();
      if (!spaces.some((space) => space.id === options.spaceId && space.owner?.id === context.user.id)) {
        return rawUrl;
      }
    } catch {
      return rawUrl;
    }
  }
  const claim = await createClaimLink(
    new WorkspaceSpaceFeature(async () => context.http),
    context.identityOrigin,
  );
  return wrapHandoffUrl(claim.claimUrl, context.identityOrigin, rawUrl);
}
