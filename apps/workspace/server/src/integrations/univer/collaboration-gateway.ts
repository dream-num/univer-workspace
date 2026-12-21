import type { SessionSockets } from "../realtime/session-sockets.js";
import type { ContentPermissions } from "./content-permissions.js";
import type { Server } from "node:http";
import {
  MemorySessionTicketStore,
  UniverCollabEndpoint,
} from "@univerjs-pro/collaboration-endpoint";
import { UniverCommentEndpoint } from "@univerjs-pro/collaboration-comment-endpoint";
import { UniverHistoryEndpoint } from "@univerjs-pro/collaboration-history-endpoint";
import type {
  DeleteCommentMiddlewareContext,
  IUniverCommentService,
} from "@univerjs-pro/collaboration-comment-service";
import type { IUniverHistoryService } from "@univerjs-pro/collaboration-history-service";
import { RevertRevisionMutation, transformSnapshotToSlideData } from "@univerjs-pro/collaboration";
import {
  type CommitChangesetMiddlewareContext,
  type CustomData,
  type IUnitSnapshotMaterializer,
  CollabError,
  isCommentOnlyChangeset,
  type RequiredUnitPermission,
  type UniverCollabService,
} from "@univerjs-pro/collaboration-service";
import {
  createNodeTransport,
  type NodeHttpTransportContext,
  type NodeTransportConnection,
  type NodeTransportEndpoint,
  type NodeWebSocketHandler,
} from "@univerjs-pro/collaboration-transport-node";
import {
  ErrorCode,
  type IChangeset,
  UnitAction,
  UnitObject,
  UniverType,
} from "@univerjs/protocol";
import { UniverCollabWorktreeEndpoint } from "@univerjs-pro/collaboration-worktree-endpoint";
import type { UniverCollabWorktreeService } from "@univerjs-pro/collaboration-worktree-service";
import type {
  ApplyWorktreeChangesetMiddlewareContext,
  BaseWorktreeMiddlewareContext,
  CommitWorktreeChangesetMiddlewareContext,
  SubmitWorktreeChangesetMiddlewareContext,
  WorktreeMiddlewareNext,
} from "@univerjs-pro/collaboration-worktree-service";
import { Router, type RequestHandler } from "express";
import { assertCeiling, type AccessResolver, type ResourceContentAccess, type UnitType } from "../../modules/access/index.js";
import type { IdentityModule } from "../../modules/identity/index.js";
import type { WorktreesModule, WorktreeUnit } from "../../modules/worktrees/index.js";
import {
  WORKTREE_CHANGE_FEED_PATH,
  type WorktreeChangeFeed,
} from "../realtime/worktree-change-feed.js";
import {
  anonymousProtocolUser,
  protocolUser,
} from "./protocol-user.js";
import { setFinalMutationSize } from "./changeset-observation.js";
import { ApplicationError } from "../../middleware/errors.js";
import { createCollaborationMetricsMiddleware } from "../../middleware/metrics.js";
import { createWorkspaceUnitComparison } from "./unit-comparison.js";

const OK_ERROR = { code: ErrorCode.OK, message: "" };
// Unit resources that bind protection objects, with the object type of their bindings. null: each binding names its own.
const PROTECTION_RESOURCES = new Map<string, UnitObject | null>([
  ["SHEET_WORKSHEET_PROTECTION_PLUGIN", UnitObject.Worksheet],
  ["SHEET_RANGE_PROTECTION_PLUGIN", UnitObject.SelectRange],
  ["DOC_OBJECT_PERMISSION_PLUGIN", null],
  ["SLIDE_OBJECT_PERMISSION_PLUGIN", null],
  ["BOARD_OBJECT_PERMISSION_PLUGIN", null],
  ["BASE_OBJECT_PERMISSION_PLUGIN", null],
]);
// Transport middleware runs before route matching. Allow only these SDK read paths.
const ANONYMOUS_READ_PATHS = [
  /^\/universer-api\/user\/session-ticket$/,
  /^\/universer-api\/snapshot\/(?:block\/)?[^/]+\/unit\/[^/]+\/(?:rev\/[^/]+|block\/[^/]+|fetchmissing)$/,
  /^\/universer-api\/comment\/unit\/[^/]+\/list$/,
  /^\/universer-api\/history\/[^/]+\/(?:list|creators|cs)$/,
];

export interface CollaborationGateway {
  readonly router: Router;
  attachWebSocket(server: Server): void;
  invalidateNodeAccess(): void;
  dispose(): Promise<void>;
}

export function createCollaborationGateway(options: {
  readonly contentPermissions: ContentPermissions;
  readonly service: UniverCollabService;
  readonly commentService: IUniverCommentService;
  readonly historyService: IUniverHistoryService;
  readonly identity: IdentityModule;
  readonly access: AccessResolver;
  readonly worktreeService: UniverCollabWorktreeService;
  readonly snapshotMaterializer: Pick<IUnitSnapshotMaterializer, "materializeSnapshot">;
  readonly worktrees: WorktreesModule;
  readonly worktreeChangeFeed: WorktreeChangeFeed;
  readonly sessionSockets: SessionSockets;
}): CollaborationGateway {
  const {
    contentPermissions,
    service,
    commentService,
    historyService,
    identity,
    access,
    worktreeService,
    worktrees,
    worktreeChangeFeed,
  } = options;
  const ticketStore = new MemorySessionTicketStore();
  const endpoint = new UniverCollabEndpoint(service, { ticketStore });
  const commentEndpoint = new UniverCommentEndpoint({
    service: commentService,
    roomHost: endpoint,
  });
  const historyEndpoint = new UniverHistoryEndpoint(historyService);
  const worktreeEndpoint = new UniverCollabWorktreeEndpoint(
    worktreeService,
    { ticketStore }
  );
  const transport = createNodeTransport();
  const nodeAccessConnections = new Set<NodeTransportConnection>();

  service.use("createUnit", async (context, next) => {
    if (context.customData.source !== "product-api") {
      throw new CollabError(
        "PERMISSION_DENIED",
        "Units must be created through the product API."
      );
    }
    await next();
  });
  service.use("readUnitData", async (context, next) => {
    if (context.customData.source === "product-api") {
      await next();
      return;
    }
    await requireUnitAccess(access, context.userID, context.request.unitID, previewUserIdOf(context.customData));
    await next();
  });
  // The SDK serves these routes to any signed-in caller; only the product removes Units, when it abandons a copy.
  service.use("deleteUnits", requireProductUnitLifecycle);
  service.use("recoverUnits", requireProductUnitLifecycle);
  service.use("submitChangeset", async (context, next) => {
    await requireTrunkChangeset(access, context);
    await next();
  });
  service.use("applyChangeset", async (context, next) => {
    await requireTrunkChangeset(access, context);
    await next();
  });
  service.use("commitChangeset", async (context, next) => {
    await requireTrunkChangeset(access, context);
    for (const requirement of [
      ...context.requiredUnitPermissions,
      ...(await protectionReplacedByRestore(context)),
    ]) {
      if (!(await contentPermissions.allowed(context.userID, requirement))) {
        throw new CollabError("PERMISSION_DENIED", "Content permission denied.");
      }
    }
    setFinalMutationSize(context.changeset);
    await next();
  });

  // Workaround: SDK 1.6.1 analyzes a RevertRevisionMutation as Edit on the Unit only, so an editor could
  // restore over content protected from them and drop its rule. Require Edit on every protection object
  // bound at head, as the SDK History UI does before it offers restore. A rule bound only at the target
  // comes back with the restore and narrows access. Remove once the SDK lists the objects a restore replaces
  // (dream-num/univer-collaboration-sdk#217).
  async function protectionReplacedByRestore(
    context: CommitChangesetMiddlewareContext
  ): Promise<RequiredUnitPermission[]> {
    const { unitID, mutations } = context.request.changeset;
    if (!mutations.some(({ id }) => id === RevertRevisionMutation.id)) return [];
    const { snapshot } = await options.snapshotMaterializer.materializeSnapshot(
      await service.getUnitLoadDataWithBlocks(
        { unitID, type: context.unit.type, revision: context.expectedHeadRevision },
        { userID: context.userID, customData: context.customData }
      )
    );
    // A Slide snapshot keeps its resources in originalMeta. A PDF has no protection objects.
    const resources = snapshot.slide
      ? transformSnapshotToSlideData(snapshot).resources
      : (snapshot.workbook ?? snapshot.doc ?? snapshot.board)?.resources;
    return (resources ?? []).flatMap(({ name, data }) => {
      const objectType = PROTECTION_RESOURCES.get(name);
      if (objectType === undefined) return [];
      return protectionBindings(JSON.parse(data || "null")).map((binding) => ({
        unitID,
        objectID: binding.permissionId,
        objectType: objectType ?? binding.objectType!,
        action: UnitAction.Edit,
      }));
    });
  }

  commentService.use("listComments", async (context, next) => {
    await requireCommentAccess(access, context.userID, context.request.unitID, previewUserIdOf(context.customData));
    await next();
  });
  const authorizeCommentWrite = async (
    context: {
      readonly userID: string;
      readonly request: { readonly unitID: string };
    },
    next: () => Promise<void>
  ) => {
    await requireCommentAccess(access, context.userID, context.request.unitID);
    await next();
  };
  // Workspace does not validate comment attachment ownership or delivery yet, so reject attachment IDs at write boundaries.
  const authorizeCommentContentWrite = async (
    context: {
      readonly userID: string;
      readonly request: {
        readonly unitID: string;
        readonly attachments?: readonly string[];
      };
    },
    next: () => Promise<void>
  ) => {
    await requireCommentAccess(access, context.userID, context.request.unitID);
    if (context.request.attachments && context.request.attachments.length > 0) {
      throw new CollabError("INVALID_REQUEST", "Comment attachments are not supported.");
    }
    await next();
  };
  commentService.use("addComment", authorizeCommentContentWrite);
  commentService.use("replyComment", authorizeCommentContentWrite);
  commentService.use("setThreadSolved", authorizeCommentWrite);
  commentService.use("editComment", authorizeCommentContentWrite);
  commentService.use("setCommentReaction", authorizeCommentWrite);
  commentService.use("deleteComment", async (context, next) => {
    await authorizeCommentDelete(access, context);
    await next();
  });

  const authorizeHistoryRead = async (
    context: {
      readonly userID: string;
      readonly customData?: CustomData;
      readonly request: { readonly unitID: string };
    },
    next: () => Promise<void>
  ) => {
    await requireUnitAccess(access, context.userID, context.request.unitID, previewUserIdOf(context.customData));
    await next();
  };
  historyService.use("getHistoryList", authorizeHistoryRead);
  historyService.use("listHistoryCreators", authorizeHistoryRead);
  historyService.use("getHistoryChangesets", authorizeHistoryRead);

  endpoint.use("connect", async (context, next) => {
    if (!(await options.sessionSockets.track(context.session, context.connection))) {
      throw new CollabError("PERMISSION_DENIED", "Workspace session ended.");
    }
    const user = context.session.customData.user as
      | ReturnType<typeof protocolUser>
      | undefined;
    context.member.name = user?.name ?? context.session.userID;
    context.member.avatar = user?.avatar ?? "";
    await next();
  });
  endpoint.use("joinUnit", async (context, next) => {
    const resource = await requireUnitAccess(
      access,
      context.session.userID,
      context.unitID,
      previewUserIdOf(context.session.customData as CustomData | undefined),
    );
    if (resource.kind !== "univer") {
      throw new CollabError("INVALID_REQUEST", "Unknown Unit Resource.");
    }
    await service.getUnitLoadData(
      {
        unitID: context.unitID,
        type: protocolUnitType(resource.unitType),
        revision: 0,
      },
      {
        userID: context.session.userID,
        customData: context.session.customData,
      }
    );
    await next();
  });

  for (const action of [
    "createWorktree",
    "addWorktreeUnit",
    "createWorktreeUnit",
    "setWorktreeUnitRemoved",
    "markWorktreeReady",
    "reopenWorktree",
    "discardWorktree",
    "mergeWorktree",
  ] as const) {
    worktreeService.use(action, requireProductWorktreeManagement);
  }
  worktreeService.use("readWorktreeData", async (context, next) => {
    if (context.customData.source === "product-api") {
      await next();
      return;
    }
    await requireWorktreeProtocolAccess(worktrees, {
      userId: context.userID,
      worktreeId: context.request.worktreeID,
      write: false,
    });
    await next();
  });
  worktreeService.use("readUnitData", async (context, next) => {
    if (context.customData.source === "product-api") {
      await next();
      return;
    }
    await requireWorktreeProtocolAccess(worktrees, {
      userId: context.userID,
      worktreeId: context.request.worktreeID,
      unitId: context.request.unitID,
      write: false,
    });
    await next();
  });
  for (const action of [
    "submitChangeset",
    "applyChangeset",
    "commitChangeset",
  ] as const) {
    worktreeService.use(action, asyncWorktreeWriteAuthorization);
  }
  worktreeService.use("commitChangeset", async (context, next) => {
    // asyncWorktreeWriteAuthorization let a comment-only changeset in for review and any other for writing.
    const draft = isCommentOnlyChangeset(context.request.changeset) ? "review" : "write";
    for (const requirement of context.requiredUnitPermissions) {
      if (!(await contentPermissions.allowed(context.userID, requirement, draft))) {
        throw new CollabError("PERMISSION_DENIED", "Draft content permission denied; manage protection on Trunk.");
      }
    }
    setFinalMutationSize(context.changeset);
    await next();
  });

  async function asyncWorktreeWriteAuthorization(
    context:
      | SubmitWorktreeChangesetMiddlewareContext
      | ApplyWorktreeChangesetMiddlewareContext
      | CommitWorktreeChangesetMiddlewareContext,
    next: WorktreeMiddlewareNext
  ) {
    // Comment anchors on a draft need review access only, like Unit Comment on Trunk.
    await requireWorktreeProtocolAccess(worktrees, {
      userId: context.userID,
      worktreeId: context.request.worktreeID,
      unitId: context.request.changeset.unitID,
      write: !isCommentOnlyChangeset(context.request.changeset),
    });
    await next();
  }
  worktreeEndpoint.use("connect", async (context, next) => {
    if (!(await options.sessionSockets.track(context.session, context.connection))) {
      throw new CollabError("PERMISSION_DENIED", "Workspace session ended.");
    }
    await requireWorktreeProtocolAccess(worktrees, {
      userId: context.session.userID,
      worktreeId: context.worktreeID,
      write: false,
    });
    if (!options.sessionSockets.isActive(context.connection)) {
      throw new CollabError("PERMISSION_DENIED", "Workspace session ended.");
    }
    const user = context.session.customData.user as
      | ReturnType<typeof protocolUser>
      | undefined;
    context.member.name = user?.name ?? context.session.userID;
    context.member.avatar = user?.avatar ?? "";
    await next();
  });
  worktreeEndpoint.use("joinUnit", async (context, next) => {
    await requireWorktreeProtocolAccess(worktrees, {
      userId: context.session.userID,
      worktreeId: context.worktreeID,
      unitId: context.unitID,
      write: false,
    });
    await next();
  });

  transport.use(createCollaborationMetricsMiddleware());
  transport.use(async (context, next) => {
    const session = await identity.getRealtimeSession(cookieHeader(context));
    if (!session) {
      const { pathname } = new URL(context.incomingMessage.url ?? "/", "http://localhost");
      if (
        context.incomingMessage.method !== "GET" ||
        !ANONYMOUS_READ_PATHS.some((path) => path.test(pathname))
      ) {
        unauthenticated(context);
        return;
      }
    }
    const reader = await identity.getReader(cookieHeader(context));
    context.userID = session ? session.user.id : reader.userId;
    if (session) {
      context.customData.sessionId = session.sessionId;
      context.customData.sessionExpiresAt = session.expiresAt;
      if (reader.previewUserId !== undefined) {
        context.customData.previewUserId = reader.previewUserId;
      }
    }
    context.customData.user = session
      ? protocolUser(session.user)
      : anonymousProtocolUser;
    context.response.setHeader("Cache-Control", "private, no-store");
    await next();
  });
  transport.register(historyEndpoint);
  transport.register(commentEndpoint);
  transport.register(trackConnections(worktreeEndpoint, null, options.sessionSockets));
  transport.register(worktreeChangeFeed.endpoint(ticketStore));
  transport.register(trackConnections(endpoint, nodeAccessConnections, options.sessionSockets));

  const router = Router();
  router.use(async (request, response, next) => {
    try {
      response.locals.session = await identity.getSession(request.headers.cookie);
      response.setHeader("Cache-Control", "private, no-store");
      next();
    } catch (error) {
      next(error);
    }
  });
  router.get("/user", (_request, response) => {
    response.json({
      error: OK_ERROR,
      user: response.locals.session.authenticated
        ? protocolUser(response.locals.session.user)
        : anonymousProtocolUser,
    });
  });
  // The formal Comment datasource resolves authors through this SDK route,
  // including authors who are no longer present in the collaboration room.
  // Reuse the existing Identity repository and protocol projection only.
  router.get("/user/list", async (request, response) => {
    await identity.requireSession(request.headers.cookie);
    const raw = request.query.userIDs ?? request.query["userIDs[]"];
    const ids = typeof raw === "string" ? [raw] : raw;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100 ||
        ids.some((id) => typeof id !== "string" || !id || id.length > 100)) {
      response.status(400).json({ message: "Provide between 1 and 100 user IDs." });
      return;
    }
    response.json({ error: OK_ERROR, users: (await identity.findUsers([...new Set(ids as string[])])).map(protocolUser) });
  });
  router.use("/authz", contentPermissions.router);
  router.use("/worktrees/:worktreeId/authz", contentPermissions.router);
  router.get(
    "/worktrees/:worktreeId/units/:unitId/comparison",
    async (request, response) => {
      const baseMode = request.query.baseMode ?? "trunk";
      const view = request.query.view ?? "draft";
      if ((baseMode !== "trunk" && baseMode !== "base" && baseMode !== "parent") ||
          (view !== "draft" && view !== "merged" && view !== "preview") ||
          (baseMode === "parent" && view !== "merged")) {
        response.status(400).json({ message: "Invalid comparison mode." });
        return;
      }
      const userId = (await identity.requireSession(request.headers.cookie)).user.id;
      const detail = await worktrees.get(userId, request.params.worktreeId);
      const unit = detail.worktree.units.find(
        (candidate) => candidate.unitId === request.params.unitId
      );
      if (!unit) {
        response.status(404).json({ message: "Worktree Unit not found." });
        return;
      }
      response.json(
        await createWorkspaceUnitComparison({
          service,
          worktreeService,
          materializer: options.snapshotMaterializer,
          userId,
          worktreeId: request.params.worktreeId,
          unitId: unit.unitId,
          unitName: unit.name,
          unitType: unit.unitType,
          source: unit.source,
          change: unit.change,
          baseMode,
          view,
        }).catch((error: unknown) => comparisonRefused(error, unit.fileState))
      );
    }
  );
  router.use(((request, response) => {
    request.url = request.originalUrl;
    transport.handleRequest(request, response);
  }) satisfies RequestHandler);

  let attachedServer: Server | undefined;
  let disposed = false;
  const handleUpgrade: NonNullable<Parameters<Server["on"]>[1]> = (
    request,
    socket,
    head
  ) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (
      url.pathname !== "/universer-api/comb/connect" &&
      !url.pathname.startsWith("/universer-api/worktrees/") &&
      url.pathname !== WORKTREE_CHANGE_FEED_PATH
    ) {
      return;
    }
    transport.handleUpgrade(request, socket, head);
  };

  return {
    router,
    attachWebSocket(server) {
      if (attachedServer) {
        throw new Error("Collaboration WebSocket is already attached.");
      }
      attachedServer = server;
      server.on("upgrade", handleUpgrade);
    },
    invalidateNodeAccess() {
      for (const connection of nodeAccessConnections) {
        options.sessionSockets.untrack(connection);
        connection.close(1008, "Node access policy changed");
      }
      nodeAccessConnections.clear();
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      attachedServer?.off("upgrade", handleUpgrade);
      attachedServer = undefined;
      await transport.dispose();
    },
  };
}

function trackConnections(
  endpoint: NodeTransportEndpoint,
  connections: Set<NodeTransportConnection> | null,
  sessionSockets: SessionSockets,
): NodeTransportEndpoint {
  return {
    register(router) {
      endpoint.register({
        get: (path, handler) => router.get(path, handler),
        post: (path, handler) => router.post(path, handler),
        delete: (path, handler) => router.delete(path, handler),
        upgrade(path, handler) {
          router.upgrade(path, (context) =>
            handler({
              ...context,
              accept(socketHandler) {
                context.accept(trackConnectionLifecycle(socketHandler, connections, sessionSockets));
              },
            }),
          );
        },
      });
    },
    async dispose() {
      await endpoint.dispose?.();
    },
  };
}

function trackConnectionLifecycle(
  handler: NodeWebSocketHandler,
  connections: Set<NodeTransportConnection> | null,
  sessionSockets: SessionSockets
): NodeWebSocketHandler {
  return {
    async open(context) {
      connections?.add(context.connection);
      await handler.open?.(context);
    },
    async message(context) {
      if (sessionSockets.isActive(context.connection)) await handler.message?.(context);
    },
    async close(context) {
      sessionSockets.untrack(context.connection);
      connections?.delete(context.connection);
      await handler.close?.(context);
    },
  };
}

async function requireProductUnitLifecycle(context: { readonly customData: CustomData }, next: () => Promise<void>): Promise<void> {
  if (context.customData.source !== "product-api") {
    throw new CollabError("PERMISSION_DENIED", "Units are removed and recovered through the product API.");
  }
  await next();
}

async function requireProductWorktreeManagement(
  context: BaseWorktreeMiddlewareContext,
  next: WorktreeMiddlewareNext
): Promise<void> {
  if (context.customData.source !== "product-api") {
    throw new CollabError(
      "PERMISSION_DENIED",
      "Worktrees must be managed through the product API."
    );
  }
  await next();
}

async function requireWorktreeProtocolAccess(
  worktrees: WorktreesModule,
  input: {
    readonly userId: string;
    readonly worktreeId: string;
    readonly unitId?: string;
    readonly write: boolean;
  }
): Promise<void> {
  if (!(await worktrees.authorizeProtocol(input))) {
    throw new CollabError(
      "PERMISSION_DENIED",
      "Cannot access this Worktree Unit."
    );
  }
}

// Review does not require reading removed files, so a removed file's Trunk copy may be in Trash or gone.
// A reader who cannot see the file's name reads a null fileState, so gets 403 whatever became of the file.
function comparisonRefused(error: unknown, fileState: WorktreeUnit["fileState"]): never {
  if (!(error instanceof CollabError) || error.code !== "PERMISSION_DENIED") throw error;
  if (fileState === "inTrash" || fileState === "deleted") {
    throw new ApplicationError("CONFLICT", 409, "This file is in Trash or deleted, so there is nothing to compare.");
  }
  throw new ApplicationError("FORBIDDEN", 403, "You cannot open this file.");
}

function previewUserIdOf(customData: CustomData | undefined): string | undefined {
  return typeof customData?.previewUserId === "string" ? customData.previewUserId : undefined;
}

async function requireUnitAccess(
  access: AccessResolver,
  userId: string,
  unitId: string,
  previewUserId?: string,
): Promise<ResourceContentAccess> {
  const resource =
    await access.resolveUnitContent(userId, unitId) ??
    (previewUserId !== undefined ? await access.resolveUnitContent(previewUserId, unitId) : null);
  if (!resource?.capabilities.openContent) {
    throw new CollabError("PERMISSION_DENIED", "Cannot read this unit.");
  }
  return resource;
}

async function requireUnitEdit(
  access: AccessResolver,
  userId: string,
  unitId: string
): Promise<ResourceContentAccess> {
  const resource = await requireUnitAccess(access, userId, unitId);
  if (!resource.capabilities.editContent) {
    throw new CollabError("PERMISSION_DENIED", "Unit is read-only.");
  }
  return resource;
}

/** Changeset access, and for an agent that lands by checks, no Trunk change but a comment or its merge's own. */
async function requireTrunkChangeset(
  access: AccessResolver,
  context: {
    readonly userID: string;
    readonly customData: CustomData;
    readonly request: { readonly changeset: Readonly<IChangeset> };
  },
): Promise<void> {
  const { changeset } = context.request;
  const resource = await requireChangesetAccess(access, context.userID, changeset);
  if (!resource.landsByChecks || isCommentOnlyChangeset(changeset)) return;
  // Clients cannot set customData; only the product merge call marks it.
  if (context.customData.source === "product-api" && context.customData.merge === true) return;
  try {
    assertCeiling(await access.principalCategory(context.userID), "changeTrunk", { landing: "checks", owns: false });
  } catch (error) {
    throw new CollabError("PERMISSION_DENIED", error instanceof Error ? error.message : "Trunk changes need a merge.");
  }
}

// Comment anchors need Unit Comment, which every reader holds; every other changeset needs Edit.
async function requireChangesetAccess(
  access: AccessResolver,
  userId: string,
  changeset: Readonly<IChangeset>
): Promise<ResourceContentAccess> {
  return isCommentOnlyChangeset(changeset)
    ? await requireUnitAccess(access, userId, changeset.unitID)
    : await requireUnitEdit(access, userId, changeset.unitID);
}

// Sheet rules nest by sheet or by Unit and object rules form a list. Each binding names its permissionId.
function protectionBindings(
  value: unknown
): { readonly permissionId: string; readonly objectType?: UnitObject }[] {
  if (!value || typeof value !== "object") return [];
  return typeof (value as { permissionId?: unknown }).permissionId === "string"
    ? [value as { permissionId: string; objectType?: UnitObject }]
    : Object.values(value).flatMap(protectionBindings);
}

function protocolUnitType(unitType: UnitType | null): UniverType {
  switch (unitType) {
    case "sheet":
      return UniverType.UNIVER_SHEET;
    case "doc":
      return UniverType.UNIVER_DOC;
    case "slide":
      return UniverType.UNIVER_SLIDE;
    case "board":
      return UniverType.UNIVER_BOARD;
    case "base":
      return UniverType.UNIVER_BASE;
    case "pdf":
      return UniverType.UNIVER_PDF;
    default:
      throw new CollabError("INVALID_REQUEST", "Unknown unit type.");
  }
}

async function requireCommentAccess(
  access: AccessResolver,
  userId: string,
  unitId: string,
  previewUserId?: string,
): Promise<ResourceContentAccess> {
  const resource = await requireUnitAccess(access, userId, unitId, previewUserId);
  if (resource.kind !== "univer" || resource.unitType === null) {
    throw new CollabError(
      "INVALID_REQUEST",
      "Thread Comments are available only for Univer Units."
    );
  }
  return resource;
}

async function authorizeCommentDelete(
  access: AccessResolver,
  context: DeleteCommentMiddlewareContext
): Promise<void> {
  const resource = await requireCommentAccess(
    access,
    context.userID,
    context.request.unitID
  );
  if (
    context.target.authorUserID !== context.userID &&
    resource.role !== "owner" &&
    resource.role !== "admin"
  ) {
    throw new CollabError(
      "PERMISSION_DENIED",
      "Only the comment author or a Resource administrator can delete it."
    );
  }
}

function cookieHeader(context: NodeHttpTransportContext) {
  const value = context.incomingMessage.headers.cookie;
  return Array.isArray(value) ? value.join("; ") : value;
}

function unauthenticated(context: NodeHttpTransportContext): void {
  context.response.statusCode = 401;
  context.response.setHeader(
    "content-type",
    "application/json; charset=utf-8"
  );
  context.response.end(
    JSON.stringify({
      error: {
        code: ErrorCode.UNAUTHENTICATED,
        message: "Authentication required.",
      },
    })
  );
}
