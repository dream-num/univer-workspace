import { ApplicationError } from "../../middleware/errors.js";
import type { NodeAccess, SpaceAccess, SpaceLinkSharing } from "../access/index.js";

export function requireTeam(space: SpaceAccess | null): SpaceAccess {
  if (!space || space.type !== "team") throw notFound();
  return space;
}

export function requireManageMembers(space: SpaceAccess | null): SpaceAccess {
  const team = requireTeam(space);
  if (!team.capabilities.manageMembers) throw forbidden();
  return team;
}

export function requireNodeGrants(node: NodeAccess | null): NodeAccess {
  if (!node || node.spaceType !== "personal") throw notFound();
  if (!node.capabilities.share) throw forbidden();
  return node;
}

export function requireLinkSharing(node: NodeAccess | null): NodeAccess {
  if (!node) throw notFound();
  if (!node.capabilities.share) throw forbidden();
  return node;
}

export function assertWithinLinkSharingPolicy(
  policy: SpaceLinkSharing,
  enabled: boolean,
  role: "editor" | "viewer",
): void {
  if (!enabled) return;
  if (policy === "off") {
    throw new ApplicationError(
      "LINK_SHARING_POLICY_EXCEEDED",
      403,
      "This Team Space has Link Sharing turned off. Raise the Space's Link Sharing setting first.",
    );
  }
  if (policy === "viewer" && role === "editor") {
    throw new ApplicationError(
      "LINK_SHARING_POLICY_EXCEEDED",
      403,
      "This Team Space only allows viewer Link Sharing. Raise the Space's Link Sharing setting to editor first.",
    );
  }
}

export function forbidden(): ApplicationError {
  return new ApplicationError(
    "FORBIDDEN",
    403,
    "The current user cannot perform this action."
  );
}

export function notFound(): ApplicationError {
  return new ApplicationError(
    "NOT_FOUND",
    404,
    "The resource was not found."
  );
}

export function conflict(message: string): ApplicationError {
  return new ApplicationError("CONFLICT", 409, message);
}
