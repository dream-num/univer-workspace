import { timingSafeEqual } from "node:crypto";
import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import type { Logger } from "pino";
import { HttpError } from "./http-error.js";
import {
  activationActivityRange,
  ACTIVATION_METRIC,
  buildActivationResult,
  buildDailyBuckets,
  METRICS,
  parseActivationWindow,
  parseTimeRange,
  type MetricKey,
} from "./metrics.js";
import type { MetricsStore } from "./store.js";

export interface MetricsApplicationOptions {
  readonly store: MetricsStore;
  readonly logger: Pick<Logger, "error">;
  readonly token?: string;
}

export function createMetricsApplication(options: MetricsApplicationOptions): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.use("/metrics-api", createBearerAuth(options.token));
  app.get("/metrics-api", (_request, response) => {
    response.json({
      metrics: [
        ...(Object.keys(METRICS) as MetricKey[]).map((metric) => ({
          metric,
          path: METRICS[metric].path,
          description: METRICS[metric].description,
        })),
        {
          metric: ACTIVATION_METRIC.name,
          path: ACTIVATION_METRIC.path,
          description: ACTIVATION_METRIC.description,
        },
      ],
    });
  });
  app.get("/metrics-api/health", async (_request, response, next) => {
    try {
      await options.store.check();
      response.json({ status: "ok" });
    } catch (error) {
      next(error);
    }
  });
  for (const metric of Object.keys(METRICS) as MetricKey[]) {
    const definition = METRICS[metric];
    app.get(definition.path, async (request, response, next) => {
      try {
        const range = parseTimeRange(request.query as Record<string, unknown>);
        const counts = await options.store.dailyCounts(metric, range);
        const result = buildDailyBuckets(range, counts);
        response.json({
          metric,
          from: new Date(range.from).toISOString(),
          to: new Date(range.to).toISOString(),
          timezone: "UTC",
          total: result.total,
          buckets: result.buckets,
        });
      } catch (error) {
        next(error);
      }
    });
  }
  app.get(ACTIVATION_METRIC.path, async (request, response, next) => {
    try {
      const query = request.query as Record<string, unknown>;
      const range = parseTimeRange(query);
      const windowDays = parseActivationWindow(query);
      const activityRange = activationActivityRange(range, windowDays);
      const [users, events] = await Promise.all([
        options.store.newUsers(range),
        options.store.activationEvents(activityRange),
      ]);
      const result = buildActivationResult(range, windowDays, users, events);
      response.json({
        metric: ACTIVATION_METRIC.name,
        from: new Date(range.from).toISOString(),
        to: new Date(range.to).toISOString(),
        timezone: "UTC",
        windowDays,
        summary: {
          newUsers: result.totalNewUsers,
          activatedUsers: result.totalActivatedUsers,
          activationRate: result.activationRate,
        },
        buckets: result.buckets,
      });
    } catch (error) {
      next(error);
    }
  });
  app.use((_request, response) => {
    response.status(404).json({
      error: { code: "NOT_FOUND", message: "Unknown metrics API endpoint" },
    });
  });
  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    if (error instanceof HttpError) {
      response.status(error.statusCode).json({
        error: { code: error.code, message: error.message },
      });
      return;
    }
    options.logger.error({ err: error }, "Metrics API request failed");
    response.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Metrics query failed" },
    });
  };
  app.use(handleError);
  return app;
}

function createBearerAuth(token: string | undefined): RequestHandler {
  if (token === undefined) {
    return (_request, _response, next) => next();
  }
  const expected = Buffer.from(`Bearer ${token}`);
  return (request, response, next) => {
    const authorization = request.get("authorization");
    const actual = Buffer.from(authorization ?? "");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      response.set("WWW-Authenticate", 'Bearer realm="metrics-api"');
      response.status(401).json({
        error: { code: "UNAUTHORIZED", message: "A valid bearer token is required" },
      });
      return;
    }
    next();
  };
}
