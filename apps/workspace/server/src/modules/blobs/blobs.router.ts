import { json, Router } from "express";
import { contentDisposition, pipeBlobContent } from "../../integrations/blob/blob-http.js";
import { readWithPreviewFallback, type IdentityModule } from "../identity/index.js";
import type { BlobsModule } from "./blobs.service.js";

export function createBlobsRouter(options: {
  readonly identity: IdentityModule;
  readonly blobs: BlobsModule;
}): Router {
  const router = Router();
  const session = async (cookie: string | undefined) => (await options.identity.requireSession(cookie)).user.id;

  router.put("/blob-resources/:resourceId/content", async (request, response) => {
    const result = await options.blobs.replace(
      await options.identity.requireSession(request.headers.cookie),
      required(request.params.resourceId),
      request.headers["idempotency-key"],
      request.headers["if-match"],
      request.headers["content-length"],
      request,
    );
    response.setHeader("ETag", result.etag);
    response.json(result);
  });

  router.post(
    "/blob-upload-sessions",
    json({ limit: "1mb" }),
    async (request, response) => {
      const result = await options.blobs.createUpload(
        await options.identity.requireSession(request.headers.cookie),
        request.headers["idempotency-key"],
        request.body
      );
      response.status(result.status).json(result.body);
    }
  );
  router.get("/blob-upload-sessions/:uploadId", async (request, response) => {
    response.json(
      await options.blobs.getUpload(
        await session(request.headers.cookie),
        required(request.params.uploadId)
      )
    );
  });
  router.put(
    "/blob-upload-sessions/:uploadId/content",
    async (request, response) => {
      await options.blobs.upload(
        await session(request.headers.cookie),
        required(request.params.uploadId),
        request.headers["content-length"],
        request
      );
      response.status(204).end();
    }
  );
  router.post(
    "/blob-upload-sessions/:uploadId/complete",
    async (request, response) => {
      const result = await options.blobs.complete(
        await options.identity.requireSession(request.headers.cookie),
        required(request.params.uploadId)
      );
      response.status(result.status).json(result.body);
    }
  );
  router.delete("/blob-upload-sessions/:uploadId", async (request, response) => {
    await options.blobs.abort(
      await session(request.headers.cookie),
      required(request.params.uploadId)
    );
    response.status(204).end();
  });

  for (const disposition of ["content", "download"] as const) {
    router.get(
      `/blob-resources/:resourceId/${disposition}`,
      async (request, response) => {
        const reader = await options.identity.getReader(request.headers.cookie);
        const resourceId = required(request.params.resourceId);
        response.setHeader("Cache-Control", "private, no-store");
        const opened = await readWithPreviewFallback(reader, (uid) =>
          options.blobs.openContent(
            uid,
            resourceId,
            request.headers.range
          )
        );
        const etag = `"${opened.access.etag}"`;
        if (request.headers["if-none-match"] === etag) {
          response.status(304).setHeader("ETag", etag).end();
          opened.stream.destroy();
          return;
        }
        const length =
          opened.totalByteSize === 0 ? 0 : opened.end - opened.start + 1;
        response.status(opened.partial ? 206 : 200);
        response.setHeader("Content-Type", opened.access.mediaType);
        response.setHeader("Content-Length", String(length));
        response.setHeader("Accept-Ranges", "bytes");
        response.setHeader("ETag", etag);
        response.setHeader(
          "Content-Disposition",
          contentDisposition(
            disposition === "download" ? "attachment" : "inline",
            opened.access.originalFilename
          )
        );
        response.setHeader("X-Content-Type-Options", "nosniff");
        if (opened.partial) {
          response.setHeader(
            "Content-Range",
            `bytes ${opened.start}-${opened.end}/${opened.totalByteSize}`
          );
        }
        pipeBlobContent(opened.stream, response);
      }
    );
  }
  return router;
}

function required(value: string | undefined): string {
  if (!value) throw new Error("Express route parameter is missing.");
  return value;
}
