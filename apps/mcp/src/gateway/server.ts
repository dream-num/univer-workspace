import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import {
  createMcpHandler,
  McpServer,
  CLIENT_INFO_META_KEY,
  TRACEPARENT_META_KEY,
} from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import {
  sessionIdentity,
  WorkspaceApplicationError,
  workspaceError,
  WorkspaceHttp,
  type WorkspaceSubject,
} from "@univerjs/univer-workspace-client-core/product";
import { pino, type Logger } from "pino";
import { Counter, Histogram, Registry } from "prom-client";
import { z } from "zod";
import type { ResourceLibrary } from "@univer-cli/resource-library";
import { createBearerCheck } from "../shared/bearer.js";
import { credentialRedactions, safeErrorFields, isClientAbort } from "../shared/logging.js";
import { ToolJobs } from "./jobs/store.js";
import { LocalStagingStore } from "./staging/local.js";
import { UsageAccumulator } from "../shared/usage.js";
import { ExecutorCapabilities } from "./executor/capabilities.js";
import { createEpochStore } from "./executor/epochs.js";
import type { OpName } from "../shared/executor-protocol.js";
import { createExecutorLinks } from "./tools/executor-tool.js";
import { allowsExecutor, type GatewayConfig } from "../shared/config.js";
import { allScopes, createAuthenticator, type Authentication } from "./auth.js";
import { createHandoffStore } from "./handoff.js";
import { buildServerInstructions } from "./instructions.js";
import { openResourceLibrary } from "./resources.js";
import { truncateCommittedExecute } from "../shared/execute-result.js";
import { truncateHtmlViewDraft } from "./html-view-result.js";
import { RESULT_LIMIT } from "./paging.js";
import { loadWorkspaceSkills } from "./skill-catalog.js";
import { translateToolError } from "./tool-error.js";
import {
  TOOL_SCOPE_META,
  toolPrincipal,
  type ToolContext,
  type ToolDefinition,
  type ToolScope,
  type ToolResult,
} from "./tools/definition.js";
import { selectTools, toolsets } from "./tools/registry.js";

const callEnvelope = z.object({
  method: z.literal("tools/call"),
  params: z.object({ name: z.string(), _meta: z.record(z.string(), z.unknown()).optional() }),
});
const clientInfoSchema = z.object({ name: z.string(), version: z.string() });
type Outcome = "ok" | "tool_error" | "auth_error" | "rate_limited" | "timeout" | "internal_error";
interface RequestState {
  readonly context: ToolContext;
  readonly auth: Authentication;
  readonly usage: UsageAccumulator;
  readonly selected: readonly ToolDefinition[];
  readonly operations: ReadonlySet<OpName>;
  readonly executorRestricted: boolean;
  outcome: Outcome;
  errorCode: string | null;
  repo: string | null;
  nodeId: string | undefined;
  modern: boolean;
  jobUsage?: { completion: Promise<ToolResult> | undefined };
}

interface PublicMcpEndpoint {
  /** Exact configured URL; it is the RFC 8707 resource and the staging link base. */
  readonly href: string;
  readonly url: URL;
}

// The SDK would reject invalid arguments with plain text before the callback runs. Keep the precise schema for
// tools/list and let the callback validate, so every tool returns the same structured argument error.
function advertiseOnly(schema: z.ZodObject): z.ZodObject {
  return {
    "~standard": {
      ...schema["~standard"],
      validate: (value: unknown) => ({ value: value ?? {} }),
    },
  } as unknown as z.ZodObject;
}

export function createGateway(
  config: GatewayConfig,
  options: {
    readonly logger?: Logger;
    readonly fetcher?: typeof fetch;
    readonly scopes?: ReadonlySet<ToolScope>;
    // The build assembles MCP core and shared domain Skills; tests assemble the same sources.
    readonly skillDataRoot?: string;
    // Tests inject a library with a fake downloader; production opens the catalog lazily on first use.
    readonly resourceLibrary?: ResourceLibrary;
  } = {},
) {
  const logger =
    options.logger ??
    pino({
      level: config.LOG_LEVEL,
      redact: credentialRedactions,
    });
  const publicEndpoints: readonly PublicMcpEndpoint[] = config.MCP_PUBLIC_URLS.map((href) => ({
    href,
    url: new URL(href),
  }));
  const canonicalEndpoint = publicEndpoints[0]!;
  const endpointByHost = new Map(
    publicEndpoints.map((endpoint) => [endpoint.url.host, endpoint]),
  );
  const endpointForHost = (host: string | null | undefined) =>
    host ? (endpointByHost.get(host.toLowerCase()) ?? null) : null;
  const endpointForRequest = (request: Request) => endpointForHost(request.headers.get("host"));
  // The first endpoint keeps WORKSPACE_ORIGIN for deployments where the gateway and Workspace use
  // different addresses. Additional endpoints are Workspace origins in their own right, so browser
  // links built for those requests stay on the host the user reached.
  const workspaceOriginFor = (endpoint: PublicMcpEndpoint) =>
    endpoint === canonicalEndpoint ? config.WORKSPACE_ORIGIN : endpoint.url.origin;
  const staging = new LocalStagingStore(config.MCP_STAGING_DIRECTORY, canonicalEndpoint.href, {
    limits: config.uploadLimits,
    maxUserBytes: config.MCP_STAGING_USER_MAX_BYTES,
    maxPendingUploads: config.MCP_STAGING_USER_MAX_PENDING_UPLOADS,
    onError: (error, id) =>
      logger.error({ ...safeErrorFields(error), object_id: id }, "Staging cleanup failed"),
  });
  const jobs = new ToolJobs(staging, config.MCP_SYNC_BUDGET_MS);
  const registry = new Registry();
  const calls = new Counter({
    name: "mcp_tool_calls_total",
    help: "Authenticated MCP tool calls",
    labelNames: ["tool", "client", "outcome"],
    registers: [registry],
  });
  const duration = new Histogram({
    name: "mcp_tool_duration_seconds",
    help: "MCP tool call duration in seconds",
    labelNames: ["tool"],
    registers: [registry],
    buckets: [0.01, 0.05, 0.1, 0.3, 1, 3, 10, 30],
  });
  const skillDataRoot =
    options.skillDataRoot ?? fileURLToPath(new URL("../skill-data", import.meta.url));
  const skills = loadWorkspaceSkills(skillDataRoot);
  let resourceLibrary = options.resourceLibrary;
  const resources = () =>
    (resourceLibrary ??= openResourceLibrary(config.MCP_RESOURCE_CACHE_DIRECTORY));
  const unauthorized = (endpoint: PublicMcpEndpoint, invalidToken = false) =>
    new Response("Authentication required", {
      status: 401,
      headers: {
        "WWW-Authenticate":
          `Bearer resource_metadata="${endpoint.url.origin}/.well-known/oauth-protected-resource/mcp"` +
          (invalidToken ? ', error="invalid_token"' : ""),
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "WWW-Authenticate",
      },
    });
  const protectedResource = (endpoint: PublicMcpEndpoint) =>
    JSON.stringify({
      resource: endpoint.href,
      authorization_servers: [config.WORKSPACE_ORIGIN],
      scopes_supported: [...allScopes],
      bearer_methods_supported: ["header"],
    });
  const expectedMetricsToken = config.METRICS_TOKEN
    ? createBearerCheck(config.METRICS_TOKEN)
    : null;
  const epochs = config.executor ? createEpochStore(config.executor.epochs) : null;
  if (epochs !== null)
    void epochs.ready.catch((error: unknown) => {
      // Do not block startup: only calls to executors that advertise affinity need the store, and
      // the next call retries the connection instead of failing fast on a transient outage.
      logger.warn(
        { ...safeErrorFields(error) },
        "Executor epoch store is unavailable; affinity executor calls fail until it recovers",
      );
    });
  const capabilities = new ExecutorCapabilities(config.executor, logger, epochs?.store);
  const executorLink = createExecutorLinks(
    config.executor,
    capabilities.router,
    epochs?.store,
    logger,
  );
  const upstream = (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    (options.fetcher ?? fetch)(input, init);
  const authenticator = createAuthenticator(config, logger, upstream);
  const handoff = createHandoffStore();
  const requests = new AsyncLocalStorage<RequestState>();
  const mcp = createMcpHandler(async ({ era }) => {
    const state = requests.getStore();
    if (!state) throw new Error("Missing authenticated request context");
    state.modern = era === "modern";
    const server = new McpServer(
      { name: "univer-workspace", version: "0.0.0" },
      {
        instructions: buildServerInstructions(
          state.selected,
          state.operations,
          state.executorRestricted,
          toolPrincipal(state.context.user),
          state.context.scopes,
          state.context.owner,
        ),
      },
    );
    (await skills).catalog.attach(server);
    for (const tool of state.selected) {
      server.registerTool(
        tool.name,
        { ...tool, _meta: { [TOOL_SCOPE_META]: tool.scope }, inputSchema: advertiseOnly(tool.inputSchema) },
        async (args) => {
          try {
            if (!state.context.scopes.has(tool.scope)) {
              throw workspaceError(
                "workspace-scope-required",
                `This connection is not authorized for ${tool.scope} access.${tool.scope === "write" ? " In the Workspace Agent's Ask mode, switch to Auto and try again." : ""}`,
                { required: tool.scope },
              );
            }
            const result = await tool.run(state.context, tool.inputSchema.parse(args));
            const delivered = result.waiting ?? { output: result.output, content: [] };
            const json = z.json().safeParse(delivered.output);
            if (!json.success || !tool.outputSchema.safeParse(json.data).success) {
              throw new Error(`Tool ${tool.name} returned output that violates its output schema.`);
            }
            let structuredContent = json.data;
            if (JSON.stringify(structuredContent).length > RESULT_LIMIT) {
              const truncated =
                tool.name === "execute" ? truncateCommittedExecute(structuredContent)
                  : tool.name === "html_view_save"
                    ? truncateHtmlViewDraft(structuredContent) : undefined;
              if (truncated) structuredContent = z.json().parse(truncated);
              else
                throw workspaceError(
                  "workspace-result-too-large",
                  `${tool.name} would return more than ${String(RESULT_LIMIT)} characters. Narrow the request (for example a smaller limit, fewer symbols or terms, or a more specific query) and call again.`,
                );
            }
            let text = result.text ?? JSON.stringify(structuredContent);
            if (result.text === undefined && typeof structuredContent === "object" && structuredContent !== null) {
              if (["outline", "read", "find"].includes(tool.name) &&
                  "text" in structuredContent && typeof structuredContent.text === "string") {
                text = structuredContent.text + ("json" in structuredContent
                  ? `\n${JSON.stringify(structuredContent.json)}` : "");
              } else if (tool.name === "execute" && "valueTruncated" in structuredContent &&
                         structuredContent.valueTruncated === true) {
                text = `The write committed; its value was too large to return.\n${text}`;
              } else if ("job_id" in structuredContent && "status" in structuredContent &&
                         structuredContent.status === "running") {
                text = `${tool.name} is running. Poll job_get with job_id.\n${text}`;
              }
            }
            state.repo = result.repo;
            state.nodeId = result.nodeId;
            state.outcome = "ok";
            return {
              content: [
                { type: "text", text },
                ...delivered.content,
              ],
              structuredContent,
              ...(state.jobUsage && state.jobUsage.completion === undefined
                ? { _meta: { "univer.workspace.deduplicated": true } }
                : {}),
            };
          } catch (error) {
            const { outcome, code, message, detail } = translateToolError(error);
            if (outcome === "internal_error") {
              logger.error(
                {
                  request_id: state.context.requestId,
                  tool: tool.name,
                  error_code: code,
                  ...safeErrorFields(error),
                },
                "Tool failed internally",
              );
            }
            state.outcome = outcome;
            state.errorCode = outcome === "tool_error" || outcome === "timeout" ? code : null;
            return {
              isError: true,
              content: [{ type: "text", text: JSON.stringify({ code, message, detail: detail ?? undefined }) }],
              ...(state.jobUsage && state.jobUsage.completion === undefined
                ? { _meta: { "univer.workspace.deduplicated": true } }
                : {}),
            };
          }
        },
      );
    }
    return server;
  });

  const handler = {
    async fetch(request: Request, url = new URL(request.url), raw = false): Promise<Response> {
      const started = performance.now();
      const incomingId = request.headers.get("x-request-id");
      const requestId =
        incomingId !== null && /^[a-zA-Z0-9._-]{1,128}$/.test(incomingId)
          ? incomingId
          : randomUUID();
      let response: Response;
      try {
        response = await route(request, url, requestId, started);
      } catch (error) {
        if (raw) throw error;
        logger[isClientAbort(error) || request.signal.aborted ? "info" : "error"](
          { request_id: requestId, ...safeErrorFields(error) },
          "Gateway request failed",
        );
        response = new Response("Internal server error", { status: 500 });
      }
      response.headers.set("x-request-id", requestId);
      logger.info(
        {
          req: { id: requestId, method: request.method, url: url.pathname },
          res: { statusCode: response.status },
          duration_ms: performance.now() - started,
        },
        "Request completed",
      );
      return response;
    },
  };

  async function route(
    request: Request,
    url: URL,
    requestId: string,
    started: number,
  ): Promise<Response> {
    if (request.method === "GET" && url.pathname === "/healthz") return new Response("ok");
    if (request.method === "GET" && url.pathname === "/readyz") {
      const passes = async (
        path: string,
        expect: (status: number, body: string) => boolean,
        init?: RequestInit,
      ): Promise<"ok" | "failed"> => {
        try {
          const response = await upstream(`${config.WORKSPACE_TRANSPORT_URL}${path}`, {
            ...init,
            signal: AbortSignal.timeout(2_000),
            redirect: "error",
          });
          return expect(response.status, await response.text()) ? "ok" : "failed";
        } catch {
          return "failed";
        }
      };
      const exchange = config.auth.exchange;
      const [workspace, tokenExchange] = await Promise.all([
        passes("/healthz", (status) => status === 200),
        // An empty subject token gets invalid_request only after Workspace has accepted
        // this client's credentials and its token-exchange permission, and before any lookup.
        exchange
          ? passes(
              "/api/auth/token",
              (status, body) => status === 400 && body.includes('"invalid_request"'),
              {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({
                  grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
                  client_id: exchange.clientId,
                  client_secret: exchange.clientSecret,
                }),
              },
            )
          : undefined,
        config.executor && !capabilities.available ? capabilities.refresh() : undefined,
      ]);
      const checks = {
        workspace,
        ...(tokenExchange === undefined ? {} : { token_exchange: tokenExchange }),
        ...(config.executor ? { executor: capabilities.available ? "ok" : "failed" } : {}),
      };
      const status = Object.values(checks).every((check) => check === "ok") ? "ok" : "failed";
      return Response.json(
        { status, checks },
        {
          status: status === "ok" ? 200 : 503,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }
    if (request.method === "GET" && url.pathname === "/metrics") {
      const headers = { "Cache-Control": "no-store" };
      if (!expectedMetricsToken) return new Response("Not found", { status: 404, headers });
      if (!expectedMetricsToken(request.headers.get("authorization"))) {
        return new Response("Unauthorized", {
          status: 401,
          headers: { ...headers, "WWW-Authenticate": "Bearer" },
        });
      }
      return new Response(await registry.metrics(), {
        headers: { ...headers, "Content-Type": registry.contentType },
      });
    }
    if (
      request.method === "GET" &&
      (url.pathname === "/.well-known/oauth-protected-resource" ||
        url.pathname === "/.well-known/oauth-protected-resource/mcp")
    ) {
      const endpoint = endpointForRequest(request);
      if (!endpoint) return new Response("Forbidden", { status: 403 });
      return new Response(protectedResource(endpoint), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=300",
          "Access-Control-Allow-Origin": "*",
        },
      });
    }
    if (url.pathname.startsWith("/mcp/files/")) {
      if (!endpointForRequest(request)) return new Response("Forbidden", { status: 403 });
      return staging.handle(request, url);
    }
    if (url.pathname !== "/mcp") return new Response("Not found", { status: 404 });
    const endpoint = endpointForRequest(request);
    if (
      !endpoint ||
      (request.headers.has("origin") && request.headers.get("origin") !== endpoint.url.origin)
    ) {
      return new Response("Forbidden", { status: 403 });
    }
    const resource = endpoint.href;
    const bearer = /^Bearer ([^\s;,]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!bearer) return unauthorized(endpoint);
    const requestStartedAt = Date.now();
    const authentication = await authenticator.authenticate(bearer, requestId, resource);
    if (!authentication) return unauthorized(endpoint, true);
    const fetcher: typeof fetch = (input, init) => {
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      );
      headers.set("x-request-id", requestId);
      return upstream(input, { ...init, headers });
    };
    const http = new WorkspaceHttp({
      cookie: `workspace_session=${authentication.session}`,
      origin: workspaceOriginFor(endpoint),
      transportOrigin: config.WORKSPACE_TRANSPORT_URL,
      role: "client",
      fetcher,
    });
    const sessionEnded = async () => {
      authenticator.evict(bearer, authentication, resource);
      if (requestStartedAt - authentication.obtainedAt < 5_000) return unauthorized(endpoint, true);
      const refreshed = await authenticator.authenticate(bearer, requestId, resource);
      return unauthorized(endpoint, refreshed === null);
    };
    let user: WorkspaceSubject;
    let executorAccess: boolean;
    try {
      ({ subject: user, executorAccess } = authentication.identity ?? (await sessionIdentity(http)));
    } catch (error) {
      if (
        error instanceof WorkspaceApplicationError &&
        error.code === "workspace-authentication-required"
      )
        return await sessionEnded();
      throw error;
    }
    await capabilities.ready;
    const executorRestricted =
      config.executor !== null &&
      !allowsExecutor(config.MCP_EXECUTOR_ALLOWED_USER_IDS, { id: user.id, executorAccess });
    const operations = executorRestricted ? new Set<OpName>() : capabilities.operations;
    const selected = selectTools(url.searchParams.get("toolsets"), operations, toolPrincipal(user));
    if (!selected)
      return Response.json({ message: "Unknown toolset", valid: toolsets }, { status: 400 });
    let body: unknown;
    if (request.method === "POST") {
      try {
        body = await request.clone().json();
      } catch {
        /* The SDK returns the protocol parse error. */
      }
    }
    const call = callEnvelope.safeParse(body);
    const usage = new UsageAccumulator();
    const state: RequestState = {
      usage,
      context: {
        http,
        user,
        requestId,
        identityOrigin: workspaceOriginFor(endpoint),
        mcpPublicUrl: endpoint.href,
        skills,
        resources,
        staging,
        jobs,
        onDeferredJob: (completion) => {
          state.jobUsage = { completion };
        },
        usage,
        executor: executorLink(authentication, user, requestId, requestStartedAt + 30_000, usage),
        scopes: authentication.scopes ?? options.scopes ?? allScopes,
        ...(authentication.identity?.owner ? { owner: authentication.identity.owner } : {}),
        handoff,
      },
      auth: authentication,
      selected,
      operations,
      executorRestricted,
      outcome: "tool_error",
      errorCode: null,
      repo: null,
      nodeId: undefined,
      modern: false,
    };
    return requests.run(state, async () => {
      try {
        const response = await mcp.fetch(
          request,
          body === undefined ? undefined : { parsedBody: body },
        );
        if (!call.success) return response;
        // Consume the finite call response before logging or translating an expired downstream session to HTTP 401.
        const text = await response.text();
        if (state.outcome === "auth_error") return await sessionEnded();
        return new Response(text, { status: response.status, headers: response.headers });
      } finally {
        if (call.success) {
          const tool = selected.find((tool) => tool.name === call.data.params.name);
          const meta = call.data.params._meta;
          const client = state.modern
            ? clientInfoSchema.safeParse(meta?.[CLIENT_INFO_META_KEY])
            : undefined;
          const emitUsage = () => {
            const elapsed = performance.now() - started;
            const usage = state.usage.snapshot();
            logger.info({
              event: "mcp.tool_call",
              schema_version: 1,
              ts: new Date().toISOString(),
              request_id: requestId,
              trace_id:
                typeof meta?.[TRACEPARENT_META_KEY] === "string"
                  ? meta[TRACEPARENT_META_KEY]
                  : null,
              user_id: user.id,
              principal_kind: user.kind ?? "human",
              principal_category: toolPrincipal(user),
              auth_kind: authentication.authKind,
              client_id: authentication.clientId,
              client_name: client?.success ? client.data.name : null,
              client_version: client?.success ? client.data.version : null,
              tool: tool?.name ?? "unknown",
              toolset: tool?.toolset ?? "core",
              repo: state.repo,
              ...(state.nodeId === undefined ? {} : { node_id: state.nodeId }),
              unit_type: usage.unitType ?? null,
              outcome: state.outcome,
              error_code: state.errorCode,
              duration_ms: elapsed,
              executor: usage.executor,
              cost: usage.cost,
              ...(usage.cache === undefined ? {} : { cache: usage.cache }),
              ...(usage.timings === undefined ? {} : { timings: usage.timings }),
            });
            calls.inc({
              tool: tool?.name ?? "unknown",
              client: authentication.authKind,
              outcome: state.outcome,
            });
            duration.observe({ tool: tool?.name ?? "unknown" }, elapsed / 1000);
          };
          if (state.jobUsage) {
            void state.jobUsage.completion?.then(
              (result) => {
                state.repo = result.repo;
                state.outcome = "ok";
                state.errorCode = null;
                emitUsage();
              },
              (error: unknown) => {
                const translated = translateToolError(error);
                state.outcome = translated.outcome;
                state.errorCode =
                  translated.outcome === "tool_error" || translated.outcome === "timeout"
                    ? translated.code
                    : null;
                if (translated.outcome === "internal_error")
                  logger.error(
                    { ...safeErrorFields(error), request_id: requestId, tool: tool?.name },
                    "Background tool failed",
                  );
                emitUsage();
              },
            );
          } else emitUsage();
        }
      }
    });
  }
  // The SDK adapter excludes undefined optional fields under exactOptionalPropertyTypes.
  const server = createServer((request, response) => {
    let url: URL;
    try {
      const endpoint = endpointForHost(request.headers.host);
      url = new URL(request.url ?? "/", endpoint?.url ?? canonicalEndpoint.url);
    } catch {
      response.writeHead(400, { Connection: "close" });
      response.end(() => request.destroy());
      return;
    }
    if (url.pathname.startsWith("/mcp/files/")) {
      const incomingId = request.headers["x-request-id"];
      const requestId =
        typeof incomingId === "string" && /^[a-zA-Z0-9._-]{1,128}$/.test(incomingId)
          ? incomingId
          : randomUUID();
      response.setHeader("x-request-id", requestId);
      const closeUnreadBody = () => {
        if (!request.complete) {
          response.setHeader("Connection", "close");
          response.once("finish", () => request.destroy());
        }
      };
      void (async () => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(request.headers)) {
          if (Array.isArray(value)) for (const entry of value) headers.append(name, entry);
          else if (value !== undefined) headers.set(name, value);
        }
        headers.set("x-request-id", requestId);
        const method = request.method ?? "GET";
        // File capabilities bypass the MCP adapter's UTF-8 decoding and JSON body limit.
        const init = {
          method,
          headers,
          ...(method === "GET" || method === "HEAD"
            ? {}
            : { body: Readable.toWeb(request) as ReadableStream<Uint8Array>, duplex: "half" }),
        };
        const result = await handler.fetch(new Request(url, init), url, true);
        closeUnreadBody();
        response.writeHead(result.status, Object.fromEntries(result.headers));
        if (result.body) await pipeline(Readable.from(result.body), response);
        else response.end();
      })().catch((error: unknown) => {
        logger[request.aborted || isClientAbort(error) ? "info" : "error"](
          { request_id: requestId, ...safeErrorFields(error) },
          "File transfer failed",
        );
        if (!response.headersSent) {
          closeUnreadBody();
          response.writeHead(500);
        }
        response.end();
      });
      return;
    }
    const nodeHandler = toNodeHandler(
      { fetch: (adapted) => handler.fetch(adapted, url) },
      {
        onerror: (error) =>
          logger[request.aborted || isClientAbort(error) ? "info" : "error"](
            safeErrorFields(error),
            "MCP Node adapter failed",
          ),
      },
    );
    void nodeHandler(
      {
        method: request.method ?? "GET",
        url: url.pathname + url.search,
        headers: request.headers,
        [Symbol.asyncIterator]: () => request[Symbol.asyncIterator](),
      },
      response,
    );
  });
  server.requestTimeout = 30 * 60_000;
  server.headersTimeout = 60_000;
  server.maxConnections = config.MCP_MAX_CONNECTIONS;
  return {
    server,
    registry,
    close: async () => {
      capabilities.close();
      await epochs?.close();
      await staging.close();
      await mcp.close();
    },
  };
}
