import { json, Router } from "express";
import { readWithPreviewFallback, type IdentityModule } from "../identity/index.js";
import type { SpacesModule } from "./spaces.service.js";

export function createSpacesRouter(options: {
  readonly identity: IdentityModule;
  readonly spaces: SpacesModule;
}): Router {
  const router = Router();
  router.use(json({ limit: "1mb" }));

  router.get("/spaces", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(await options.spaces.list(session.user.id));
  });

  router.post("/team-spaces", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response
      .status(201)
      .json(
        await options.spaces.createTeamSpace(session, {
          name: request.body?.name,
          slug: request.body?.slug,
          publicRead: request.body?.publicRead,
          proposals: request.body?.proposals,
        })
      );
  });

  router.get("/spaces/lookup", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(await options.spaces.lookup(session.user.id, request.query.owner, request.query.slug));
  });

  router.get("/spaces/starred", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(await options.spaces.listStarred(session.user.id));
  });

  router.get("/spaces/explore", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(await options.spaces.explore(session.user.id));
  });

  router.get("/spaces/pins", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(await options.spaces.getPins(session.user.id));
  });

  router.put("/spaces/pins", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(await options.spaces.setPins(session.user.id, request.body?.spaceIds));
  });

  router.delete("/spaces/pins", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(await options.spaces.resetPins(session.user.id));
  });

  router.get("/spaces/:spaceId", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    const reader = await options.identity.getReader(request.headers.cookie);
    const spaceId = requiredParameter(request.params.spaceId);
    response.setHeader("Cache-Control", "private, no-store");
    response.json(
      await readWithPreviewFallback(
        {
          userId: session.user.id,
          ...(reader.previewUserId === undefined ? {} : { previewUserId: reader.previewUserId }),
        },
        (userId) => options.spaces.get(userId, spaceId)
      )
    );
  });

  router.patch("/spaces/:spaceId", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(
      await options.spaces.update(
        session,
        requiredParameter(request.params.spaceId),
        {
          name: request.body?.name,
          slug: request.body?.slug,
          publicRead: request.body?.publicRead,
          proposals: request.body?.proposals,
          acceptAfterHours: request.body?.acceptAfterHours,
          landing: request.body?.landing,
          linkSharing: request.body?.linkSharing,
          description: request.body?.description,
        }
      )
    );
  });

  router.delete("/spaces/:spaceId", async (request, response) => {
    const session = await options.identity.requireInteractiveSession(request.headers.cookie);
    await options.spaces.deleteTeamSpace(session, requiredParameter(request.params.spaceId));
    response.status(204).end();
  });

  router.get("/spaces/:spaceId/star", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(await options.spaces.getStar(session.user.id, requiredParameter(request.params.spaceId)));
  });

  router.put("/spaces/:spaceId/star", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(await options.spaces.setStar(session.user.id, requiredParameter(request.params.spaceId), true));
  });

  router.delete("/spaces/:spaceId/star", async (request, response) => {
    const session = await options.identity.requireSession(request.headers.cookie);
    response.json(await options.spaces.setStar(session.user.id, requiredParameter(request.params.spaceId), false));
  });

  return router;
}

function requiredParameter(value: string | undefined): string {
  if (value === undefined) throw new Error("Express route parameter is missing");
  return value;
}
