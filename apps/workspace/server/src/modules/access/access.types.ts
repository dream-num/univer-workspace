export type SpaceType = "personal" | "team";
/** How a Team Space takes changes from agents: by review alone, or only by a merge whose declared checks all passed. */
export const SPACE_LANDINGS = ["review", "checks"] as const;
export type SpaceLanding = (typeof SPACE_LANDINGS)[number];
/** Maximum Link Sharing level allowed for Nodes in a Space. */
export const SPACE_LINK_SHARINGS = ["off", "viewer", "editor"] as const;
export type SpaceLinkSharing = (typeof SPACE_LINK_SHARINGS)[number];
export type AccessRole = "owner" | "admin" | "editor" | "viewer";
export type UnitType = "sheet" | "doc" | "slide" | "board" | "base" | "pdf";
export type ResourceKind = "univer" | "blob";
export type BlobAvailability = "ready" | "quarantined";

export interface SpaceCapabilities {
  readonly browseRoot: boolean;
  readonly createAtRoot: boolean;
  readonly renameSpace: boolean;
  readonly deleteSpace: boolean;
  readonly manageMembers: boolean;
  readonly viewTrash: boolean;
  readonly createIssue: boolean;
  readonly triageIssues: boolean;
  readonly manageIssueLabels: boolean;
  readonly propose: boolean;
}

export interface NodeCapabilities {
  readonly browseChildren: boolean;
  readonly createChildren: boolean;
  readonly rename: boolean;
  readonly move: boolean;
  readonly trash: boolean;
  readonly share: boolean;
}

export interface ResourceCapabilities {
  readonly openContent: boolean;
  readonly editContent: boolean;
  readonly downloadContent: boolean;
}

export interface SpaceAccess {
  readonly id: string;
  readonly type: SpaceType;
  readonly name: string;
  readonly ownerUserId: string;
  readonly publicRead: boolean;
  readonly landing: SpaceLanding;
  readonly linkSharing: SpaceLinkSharing;
  /** True for the owner and Space Members; false for public-read viewers. */
  readonly member: boolean;
  readonly role: AccessRole;
  readonly capabilities: SpaceCapabilities;
}

export interface NodeAccess {
  readonly id: string;
  readonly spaceId: string;
  readonly spaceType: SpaceType;
  readonly spaceName: string;
  readonly parentNodeId: string | null;
  readonly name: string;
  readonly resourceId: string | null;
  readonly resourceKind: ResourceKind | null;
  readonly unitId: string | null;
  readonly unitType: UnitType | null;
  readonly blobMediaType: string | null;
  readonly blobByteSize: number | null;
  readonly blobAvailability: BlobAvailability | null;
  readonly hasChildren: boolean;
  readonly updatedAt: number;
  readonly role: AccessRole;
  readonly capabilities: NodeCapabilities;
  readonly navigationRootNodeId: string | null;
  readonly spaceLinkSharing: SpaceLinkSharing;
  /** Effective Link Sharing role for signed-in visitors after ancestor inheritance and Space ceiling clipping. */
  readonly effectiveLinkRole: "editor" | "viewer" | null;
  /** True when the requester has Space-level read access (owner, Team Space member, public-read or handoff preview). */
  readonly hasSpaceAccess: boolean;
}

interface ResourceAccessBase {
  readonly id: string;
  readonly node: NodeAccess;
  readonly capabilities: ResourceCapabilities;
}

export interface UniverResourceAccess extends ResourceAccessBase {
  readonly kind: "univer";
  readonly unitId: string;
  readonly unitType: UnitType;
}

export interface BlobResourceAccess extends ResourceAccessBase {
  readonly kind: "blob";
  readonly objectKey: string;
  readonly originalFilename: string;
  readonly mediaType: string;
  readonly byteSize: number;
  readonly sha256: string;
  readonly etag: string;
  readonly availability: BlobAvailability;
}

export type ResourceAccess = UniverResourceAccess | BlobResourceAccess;

// Content authorization deliberately carries no directory/navigation metadata.
export interface ResourceContentAccess {
  readonly id: string;
  readonly kind: ResourceKind;
  readonly role: AccessRole;
  readonly unitId: string | null;
  readonly unitType: UnitType | null;
  readonly capabilities: ResourceCapabilities;
  /** The requester changes this content on Trunk only through a merge whose declared checks all passed. */
  readonly landsByChecks: boolean;
}
