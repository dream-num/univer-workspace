import { Router, type Request } from "express";
import type { Readable } from "node:stream";
import { contentDisposition } from "../../integrations/blob/blob-http.js";
import { receiveSingleMultipartFile } from "../../integrations/blob/multipart.js";
import { ApplicationError } from "../../middleware/errors.js";
import type { IdentityModule } from "../identity/index.js";
import { MAX_EXCHANGE_FILE_BYTES, type ExchangeModule } from "./exchange.service.js";

/** Synchronous product-API Office import and export routes for Worktrees, Forks, and Trunk. */
export function createOfficeExchangeRouter(options: {
  readonly identity: IdentityModule;
  readonly exchange: ExchangeModule;
}): Router {
  const router = Router();

  router.post("/worktrees/:worktreeId/office-import", async (request, response) => {
    const { user } = await options.identity.requireSession(request.headers.cookie);
    const result = await receiveSingleMultipartFile(
      request,
      MAX_EXCHANGE_FILE_BYTES,
      async (file) =>
        options.exchange.importToWorktree(
          user.id,
          required(request.params.worktreeId),
          request.headers["idempotency-key"],
          {
            bytes: await readFileStream(file.stream, MAX_EXCHANGE_FILE_BYTES),
            filename: file.filename,
            mediaType: file.mediaType,
            spaceId: request.query.spaceId,
            parentNodeId: request.query.parentNodeId,
            name: request.query.name,
            unitType: request.query.unitType,
          }
        )
    );
    response.status(result.status).json(result.body);
  });

  router.post("/forks/:forkId/office-import", async (request, response) => {
    const { user, writeSource } = await options.identity.requireSession(request.headers.cookie);
    const result = await receiveSingleMultipartFile(
      request,
      MAX_EXCHANGE_FILE_BYTES,
      async (file) =>
        options.exchange.importToFork(
          user.id,
          required(request.params.forkId),
          request.headers["idempotency-key"],
          {
            bytes: await readFileStream(file.stream, MAX_EXCHANGE_FILE_BYTES),
            filename: file.filename,
            mediaType: file.mediaType,
            spaceId: request.query.spaceId,
            parentNodeId: request.query.parentNodeId,
            name: request.query.name,
            unitType: request.query.unitType,
          },
          writeSource
        )
    );
    response.status(result.status).json(result.body);
  });

  router.post("/resources/office-import", async (request, response) => {
    const { user } = await options.identity.requireSession(request.headers.cookie);
    const result = await receiveSingleMultipartFile(
      request,
      MAX_EXCHANGE_FILE_BYTES,
      async (file) =>
        options.exchange.importToTrunk(user.id, request.headers["idempotency-key"], {
          bytes: await readFileStream(file.stream, MAX_EXCHANGE_FILE_BYTES),
          filename: file.filename,
          mediaType: file.mediaType,
          spaceId: request.query.spaceId,
          parentNodeId: request.query.parentNodeId,
          name: request.query.name,
          unitType: request.query.unitType,
        })
    );
    if (result.status === 202) {
      response
        .status(202)
        .location(`/api/operations/${encodeURIComponent(result.body.operation.id)}`)
        .json(result.body);
      return;
    }
    response.status(result.status).json(result.body);
  });

  router.get("/worktrees/:worktreeId/units/:unitId/export", async (request, response) => {
    const userId = await authenticatedUserId(options.identity, request);
    const exported = await options.exchange.exportDirect(userId, {
      unitId: required(request.params.unitId),
      worktreeId: required(request.params.worktreeId),
      format: request.query.format,
      worksheetId: request.query.worksheetId,
      tableId: request.query.tableId,
      revision: request.query.revision,
    });
    sendExportedFile(response, exported);
  });

  router.get("/units/:unitId/export", async (request, response) => {
    const userId = await authenticatedUserId(options.identity, request);
    const exported = await options.exchange.exportDirect(userId, {
      unitId: required(request.params.unitId),
      format: request.query.format,
      worksheetId: request.query.worksheetId,
      tableId: request.query.tableId,
      revision: request.query.revision,
    });
    sendExportedFile(response, exported);
  });

  return router;
}

async function authenticatedUserId(identity: IdentityModule, request: Request): Promise<string> {
  return (await identity.requireSession(request.headers.cookie)).user.id;
}

function sendExportedFile(
  response: Parameters<Parameters<Router["get"]>[1]>[1],
  exported: {
    readonly bytes: Buffer;
    readonly filename: string;
    readonly mediaType: string;
    readonly unitType: string;
  }
): void {
  response.setHeader("Content-Type", exported.mediaType);
  response.setHeader("Content-Length", String(exported.bytes.byteLength));
  response.setHeader("Content-Disposition", contentDisposition("attachment", exported.filename));
  response.setHeader("X-Univer-Unit-Type", exported.unitType);
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.status(200).send(exported.bytes);
}

async function readFileStream(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const value of stream) {
    const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
    total += chunk.byteLength;
    if (total > maxBytes) {
      throw new ApplicationError(
        "PAYLOAD_TOO_LARGE",
        413,
        `The exchange file exceeds the ${maxBytes} byte limit.`,
        "file"
      );
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

function required(value: string | undefined): string {
  if (!value) throw new Error("Express route parameter is missing.");
  return value;
}
