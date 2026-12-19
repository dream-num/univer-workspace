import { createServer } from "node:http";
import type { WorkspaceContentRuntime } from "@univerjs/univer-workspace-client-core";
import { pino, type Logger } from "pino";
import { createBearerCheck } from "../shared/bearer.js";
import type { ExecutorConfig } from "../shared/config-executor.js";
import {
  AFFINITY_HEADER,
  PROTOCOL_VERSION,
  isOpName,
  opSpecs,
  requestHeaderSchema,
  type OpSpec,
} from "../shared/executor-protocol.js";
import { decodeFrame, encodeFrame, FRAME_CONTENT_TYPE } from "../shared/frame.js";
import { truncateCommittedExecute } from "../shared/execute-result.js";
import { credentialRedactions } from "../shared/logging.js";
import { createDispatcher } from "./dispatch.js";
import { createExecutorRuntime } from "./runtime.js";
import { RendererCapabilities } from "./renderer-capabilities.js";
import {
  createBundledUniverLicenseSource,
  type UniverLicenseSource,
} from "./univer-license-source.js";
import type { RendererOpName } from "../shared/renderer-protocol.js";

const renderOperations = new Map<string, RendererOpName>([
  ["render.screenshot", "screenshot"],
  ["render.printPdf", "printPdf"],
  ["render.lint", "lint"],
]);

export function createExecutor(
  config: ExecutorConfig,
  options: {
    runtime?: WorkspaceContentRuntime;
    logger?: Logger;
    licenseSource?: UniverLicenseSource;
  } = {},
) {
  const licenseSource =
    options.licenseSource ?? createBundledUniverLicenseSource(config.UNIVER_LICENSE);
  const runtime = options.runtime ?? createExecutorRuntime(config, licenseSource);
  const logger = options.logger ?? pino({ level: config.LOG_LEVEL, redact: credentialRedactions });
  const capabilities = new RendererCapabilities(config, logger);
  const dispatch = createDispatcher(
    config,
    runtime,
    logger,
    () => capabilities.operations,
    licenseSource,
  );
  const authorized = createBearerCheck(config.MCP_EXECUTOR_TOKEN);
  let draining = false;
  const server = createServer((request, response) => {
    const receivedAt = Date.now();
    const reject = (status: number, code: string) => {
      if (!request.complete) {
        response.setHeader("connection", "close");
        request.resume();
      }
      response
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify({ error: { code, message: code, detail: null } }));
    };
    // Logged under the literal header name: pino redacts any field called `session`, and the
    // value is a routing hash, not a credential. Absent for gateways talking to a resident executor.
    const affinityHeader = request.headers[AFFINITY_HEADER];
    const affinity = Array.isArray(affinityHeader) ? affinityHeader[0] : affinityHeader;
    void (async () => {
      if (request.method === "GET" && request.url === "/healthz") {
        response.end("ok");
        return;
      }
      if (!authorized(request.headers.authorization ?? null)) {
        reject(401, "workspace-executor-unauthorized");
        return;
      }
      if (request.method === "GET" && request.url === "/metrics") {
        response
          .writeHead(200, { "content-type": dispatch.metrics.contentType })
          .end(await dispatch.metrics.metrics());
        return;
      }
      if (draining) {
        reject(503, "workspace-executor-unavailable");
        return;
      }
      if (request.method === "GET" && request.url === "/rpc/v1/capabilities") {
        await capabilities.ready;
        // A renderer that started after this executor shows up here instead of after the next refresh.
        if (config.MCP_RENDERER_URL && capabilities.operations.size === 0) await capabilities.refresh();
        response.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({
            v: PROTOCOL_VERSION,
            operations: Object.keys(opSpecs).filter((name) => {
              const operation = renderOperations.get(name);
              return operation === undefined || capabilities.operations.has(operation);
            }),
            ...(config.EXECUTOR_AFFINITY === undefined ? {} : { affinity: config.EXECUTOR_AFFINITY }),
          }),
        );
        return;
      }
      const name = request.url?.slice("/rpc/v1/".length) ?? "";
      if (request.method !== "POST" || !request.url?.startsWith("/rpc/v1/") || !isOpName(name)) {
        reject(404, "workspace-executor-operation-unknown");
        return;
      }
      if (request.headers["x-mcp-rpc-version"] !== "1") {
        reject(426, "workspace-executor-version-mismatch");
        return;
      }
      if (request.headers["content-type"] !== FRAME_CONTENT_TYPE) {
        reject(415, "workspace-executor-frame-invalid");
        return;
      }
      const spec: OpSpec = opSpecs[name];
      const limits = spec.limits;
      if (Number(request.headers["content-length"]) > limits.requestBytes) {
        reject(413, "workspace-request-too-large");
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.length;
        if (size > limits.requestBytes) {
          reject(413, "workspace-request-too-large");
          return;
        }
        chunks.push(bytes);
      }
      let header;
      let payload: Uint8Array;
      try {
        const frame = decodeFrame(Buffer.concat(chunks));
        const parsed = requestHeaderSchema.safeParse(frame.header);
        if (!parsed.success) {
          reject(
            parsed.error.issues.some((issue) => issue.path[0] === "v") ? 426 : 400,
            parsed.error.issues.some((issue) => issue.path[0] === "v")
              ? "workspace-executor-version-mismatch"
              : "workspace-executor-frame-invalid",
          );
          return;
        }
        header = parsed.data;
        payload = frame.payload;
        if (header.op !== name || (spec.payload !== "request" && frame.payload.length !== 0))
          throw new Error("Unexpected operation or payload");
      } catch {
        reject(400, "workspace-executor-frame-invalid");
        return;
      }
      const result = await dispatch(name, header, payload, receivedAt);
      let frame = encodeFrame(result.header, result.payload);
      if (frame.length > limits.responseBytes) {
        const committed =
          result.header.ok &&
          (spec.effectFor?.(spec.input.parse(header.input)) ?? spec.effect) === "write";
        const output =
          name === "content.execute" && result.header.ok
            ? truncateCommittedExecute(result.header.output)
            : undefined;
        frame = encodeFrame(
          output
            ? { ok: true, output, meta: result.header.meta }
            : {
                ok: false,
                meta: result.header.meta,
                error: {
                  code: "workspace-result-too-large",
                  message: committed
                    ? "The write succeeded but its result exceeds the byte limit. Read the current state instead of repeating the write."
                    : "Narrow the request; the executor result exceeds its byte limit.",
                  detail: committed ? { committed: true, retryable: false } : null,
                  outcome: "tool_error",
                },
              },
        );
      }
      response.writeHead(200, { "content-type": FRAME_CONTENT_TYPE }).end(frame);
      logger.info(
        { request_id: header.requestId, op: name, [AFFINITY_HEADER]: affinity },
        "Executor request completed",
      );
    })().catch(() => {
      if (!response.headersSent) reject(500, "workspace-internal-error");
      else response.destroy();
    });
  });
  return {
    server,
    async close() {
      draining = true;
      capabilities.close();
      licenseSource.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.close();
    },
  };
}
